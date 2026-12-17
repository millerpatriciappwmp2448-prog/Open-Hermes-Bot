import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Text, TextInput, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { t, useTranslation } from '../i18n';
import {
  createMuseGoalFromPrompt,
  decideMuseGoalSuggestion,
  deleteMuseGoal,
  getMuseGoalDetail,
  listMuseGoals,
  updateMuseGoal,
  type MuseGoal,
  type MuseGoalDetail,
  type MuseGoalMomentumStatus,
  type MuseGoalStatus,
} from '../museGoals';
import { themedStyles } from '../theme';
import { CheckIcon, ClockIcon, LightbulbIcon, PlusIcon, RefreshIcon, TrashIcon } from './Icons';

type GoalFilter = 'all' | 'active' | 'completed' | 'paused';

function statusBadge(status: MuseGoalStatus): { label: string; color: string; bg: string } {
  switch (status) {
    case 'completed':
      return { label: t('已完成'), color: '#10b981', bg: '#10b98118' };
    case 'paused':
      return { label: t('已暂停'), color: '#d97706', bg: '#d9770618' };
    case 'retired':
      return { label: t('已归档'), color: '#64748b', bg: '#64748b18' };
    default:
      return { label: t('进行中'), color: '#2563eb', bg: '#2563eb18' };
  }
}

function momentumBadge(status?: MuseGoalMomentumStatus): { label: string; color: string } | null {
  switch (status) {
    case 'on_track':
      return { label: t('正常推进'), color: '#10b981' };
    case 'at_risk':
      return { label: t('存在风险'), color: '#d97706' };
    case 'behind':
      return { label: t('进度落后'), color: '#dc2626' };
    default:
      return null;
  }
}

export function MuseGoalsPanel({
  accountId,
  refreshNonce = 0,
  onSendPrompt,
}: {
  accountId: string;
  refreshNonce?: number;
  onSendPrompt: (text: string) => void;
}) {
  useTranslation();
  const { styles, C, INK } = useStyles();
  const [filter, setFilter] = useState<GoalFilter>('active');
  const [goals, setGoals] = useState<MuseGoal[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [unsupported, setUnsupported] = useState(false);
  const [draftPrompt, setDraftPrompt] = useState('');
  const [creating, setCreating] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detailById, setDetailById] = useState<Record<string, MuseGoalDetail>>({});
  const [detailLoadingId, setDetailLoadingId] = useState('');

  const load = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);
    setError('');
    try {
      const list = await listMuseGoals(accountId);
      setUnsupported(false);
      setGoals(list);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/404|405|501|not found|unsupported|暂不支持/i.test(msg)) {
        setUnsupported(true);
        setGoals([]);
        setError('');
      } else {
        setError(msg || t('读取 Muse 目标失败。'));
      }
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    void load();
  }, [load, refreshNonce]);

  const handleToggleExpand = async (goalId: string) => {
    if (expandedId === goalId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(goalId);
    if (!detailById[goalId]) {
      setDetailLoadingId(goalId);
      try {
        const detail = await getMuseGoalDetail(accountId, goalId);
        if (detail) {
          setDetailById(curr => ({ ...curr, [goalId]: detail }));
        }
      } catch {
        // Detail enrichment is optional; keep card summary usable.
      } finally {
        setDetailLoadingId(curr => (curr === goalId ? '' : curr));
      }
    }
  };

  const handleCreateGoal = async () => {
    const clean = draftPrompt.trim();
    if (!clean || creating) return;
    void Haptics.selectionAsync?.().catch(() => undefined);
    setCreating(true);
    setError('');
    try {
      const created = await createMuseGoalFromPrompt(accountId, clean);
      setDraftPrompt('');
      if (created?.goal) {
        setGoals(curr => [created.goal, ...curr.filter(item => item.id !== created.goal.id)]);
        setDetailById(curr => ({ ...curr, [created.goal.id]: created }));
      } else {
        await load();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('创建目标失败，请重试。'));
    } finally {
      setCreating(false);
    }
  };

  const handleStatusChange = async (goal: MuseGoal, nextStatus: MuseGoalStatus) => {
    if (busyId) return;
    void Haptics.selectionAsync?.().catch(() => undefined);
    setBusyId(goal.id);
    setError('');
    try {
      const updated = await updateMuseGoal(accountId, goal.id, { status: nextStatus });
      setGoals(curr => curr.map(item => (item.id === goal.id ? (updated?.goal || { ...item, status: nextStatus }) : item)));
      if (updated) {
        setDetailById(curr => ({ ...curr, [goal.id]: updated }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('更新目标状态失败。'));
    } finally {
      setBusyId('');
    }
  };

  const handleDeleteGoal = (goal: MuseGoal) => {
    Alert.alert(
      t('删除 Muse 目标'),
      t('确定删除目标「{0}」吗？', { '0': goal.title }),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('删除'),
          style: 'destructive',
          onPress: () => {
            setBusyId(goal.id);
            void deleteMuseGoal(accountId, goal.id)
              .then(() => {
                setGoals(curr => curr.filter(item => item.id !== goal.id));
              })
              .catch(err => setError(err instanceof Error ? err.message : t('删除目标失败。')))
              .finally(() => setBusyId(''));
          },
        },
      ],
    );
  };

  const handleDecideSuggestion = async (goalId: string, suggestionId: string, decision: 'accepted' | 'dismissed') => {
    if (busyId) return;
    setBusyId(suggestionId);
    setError('');
    try {
      await decideMuseGoalSuggestion(accountId, goalId, suggestionId, decision);
      setDetailById(curr => {
        const prev = curr[goalId];
        if (!prev) return curr;
        return {
          ...curr,
          [goalId]: {
            ...prev,
            suggestions: prev.suggestions.map(s => (s.id === suggestionId ? { ...s, status: decision } : s)),
          },
        };
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('处理建议失败。'));
    } finally {
      setBusyId('');
    }
  };

  const visibleGoals = goals.filter(g => filter === 'all' || g.status === filter);
  const filters: Array<{ id: GoalFilter; label: string }> = [
    { id: 'active', label: t('进行中') },
    { id: 'completed', label: t('已完成') },
    { id: 'paused', label: t('已暂停') },
    { id: 'all', label: t('全部') },
  ];

  return (
    <View testID="muse-goals-panel" style={styles.root}>
      <View style={styles.headerRow}>
        <Text style={styles.sectionTitle}>{t('Muse 长期目标')}</Text>
        <Pressable
          testID="muse-goals-refresh-btn"
          onPress={() => void load()}
          disabled={loading}
          style={({ pressed }) => [styles.refreshBtn, pressed && styles.pressed]}
        >
          {loading ? <ActivityIndicator size="small" color={C.text} /> : <RefreshIcon size={13} color={C.text} />}
        </Pressable>
      </View>

      {!unsupported ? (
        <>
          <View style={styles.createRow}>
            <TextInput
              testID="muse-goal-create-input"
              value={draftPrompt}
              onChangeText={setDraftPrompt}
              placeholder={t('输入想长期推进的目标，例如：每周练 3 次英语口语')}
              placeholderTextColor={INK.meta}
              style={styles.createInput}
              returnKeyType="done"
              onSubmitEditing={() => void handleCreateGoal()}
            />
            <Pressable
              testID="muse-goal-create-submit"
              disabled={!draftPrompt.trim() || creating}
              onPress={() => void handleCreateGoal()}
              style={({ pressed }) => [
                styles.createBtn,
                (!draftPrompt.trim() || creating) && { opacity: 0.45 },
                pressed && styles.pressed,
              ]}
            >
              {creating ? (
                <ActivityIndicator size="small" color={INK.onPaper} />
              ) : (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <PlusIcon size={12} color={INK.onPaper} />
                  <Text style={styles.createBtnText}>{t('新建')}</Text>
                </View>
              )}
            </Pressable>
          </View>

          <View style={styles.filterRow}>
            {filters.map(item => {
              const active = filter === item.id;
              return (
                <Pressable
                  key={item.id}
                  testID={`muse-goal-filter-${item.id}`}
                  onPress={() => setFilter(item.id)}
                  style={[styles.filterPill, active && styles.filterPillActive]}
                >
                  <Text style={[styles.filterText, active && styles.filterTextActive]}>{item.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </>
      ) : null}

      {error ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable onPress={() => void load()} style={styles.retryBtn}>
            <Text style={styles.retryText}>{t('重试')}</Text>
          </Pressable>
        </View>
      ) : null}

      {loading && goals.length === 0 ? (
        <View style={styles.emptyCard}>
          <ActivityIndicator size="small" color={C.text} />
          <Text style={styles.mutedText}>{t('正在读取 Muse 目标…')}</Text>
        </View>
      ) : unsupported ? (
        <View style={styles.emptyCard}>
          <ClockIcon size={20} color={INK.quiet} />
          <Text style={styles.mutedText}>{t('当前 Muse 服务端暂未开放目标管理接口，可直接在对话中让 Muse 协助制定和追踪长期目标。')}</Text>
          <Pressable
            onPress={() => onSendPrompt(t('请帮我规划一个近期长期目标并定期跟进进度。'))}
            style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
          >
            <Text style={styles.retryText}>{t('在对话中规划目标')}</Text>
          </Pressable>
        </View>
      ) : visibleGoals.length === 0 ? (
        <View style={styles.emptyCard}>
          <ClockIcon size={20} color={INK.quiet} />
          <Text style={styles.mutedText}>{t('当前分类暂无目标，可以在上方快速新建一个长期目标。')}</Text>
        </View>
      ) : (
        visibleGoals.map(goal => {
          const st = statusBadge(goal.status);
          const mom = momentumBadge(goal.momentumStatus);
          const isExpanded = expandedId === goal.id;
          const detail = detailById[goal.id];
          const busy = busyId === goal.id;
          return (
            <View key={goal.id} testID={`muse-goal-card-${goal.id}`} style={styles.goalCard}>
              <Pressable onPress={() => void handleToggleExpand(goal.id)} style={styles.goalTop}>
                <Text style={styles.goalEmoji}>{goal.emoji || '🎯'}</Text>
                <View style={styles.goalBody}>
                  <Text style={styles.goalTitle}>{goal.title}</Text>
                  <View style={styles.badgeRow}>
                    <View style={[styles.badgePill, { backgroundColor: st.bg }]}>
                      <Text style={[styles.badgeText, { color: st.color }]}>{st.label}</Text>
                    </View>
                    {mom ? (
                      <View style={[styles.badgePill, { backgroundColor: `${mom.color}16` }]}>
                        <Text style={[styles.badgeText, { color: mom.color }]}>{mom.label}</Text>
                      </View>
                    ) : null}
                  </View>
                  {(goal.summary || goal.description || goal.momentum) ? (
                    <Text numberOfLines={isExpanded ? undefined : 2} style={styles.goalSummary}>
                      {goal.summary || goal.description || goal.momentum}
                    </Text>
                  ) : null}
                </View>
              </Pressable>

              {goal.subGoals.length > 0 ? (
                <View style={styles.subGoalList}>
                  {goal.subGoals.slice(0, 4).map(sub => (
                    <View key={sub.id} style={styles.subGoalRow}>
                      <CheckIcon size={11} color={sub.status === 'completed' ? '#10b981' : INK.meta} />
                      <Text numberOfLines={1} style={styles.subGoalText}>{sub.title}</Text>
                    </View>
                  ))}
                </View>
              ) : null}

              <View style={styles.goalActions}>
                <Pressable
                  testID={`muse-goal-complete-${goal.id}`}
                  disabled={busy}
                  onPress={() => void handleStatusChange(goal, goal.status === 'completed' ? 'active' : 'completed')}
                  style={({ pressed }) => [styles.actionChip, pressed && styles.pressed]}
                >
                  <Text style={styles.actionChipText}>
                    {goal.status === 'completed' ? t('恢复进行') : t('标记完成')}
                  </Text>
                </Pressable>
                {goal.status !== 'completed' ? (
                  <Pressable
                    disabled={busy}
                    onPress={() => void handleStatusChange(goal, goal.status === 'paused' ? 'active' : 'paused')}
                    style={({ pressed }) => [styles.actionChip, pressed && styles.pressed]}
                  >
                    <Text style={styles.actionChipText}>
                      {goal.status === 'paused' ? t('继续推进') : t('暂停')}
                    </Text>
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() => onSendPrompt(t('请帮我跟进目标「{0}」的最新进展', { '0': goal.title }))}
                  style={({ pressed }) => [styles.actionChip, pressed && styles.pressed]}
                >
                  <Text style={styles.actionChipText}>{t('对话跟进')}</Text>
                </Pressable>
                <Pressable
                  disabled={busy}
                  onPress={() => handleDeleteGoal(goal)}
                  accessibilityLabel={t('删除目标')}
                  style={({ pressed }) => [styles.deleteChip, pressed && styles.pressed]}
                >
                  <TrashIcon size={12} color="#dc2626" />
                </Pressable>
              </View>

              {isExpanded ? (
                <View style={styles.detailBox}>
                  {detailLoadingId === goal.id ? (
                    <ActivityIndicator size="small" color={C.text} />
                  ) : (
                    <>
                      {detail?.updates?.length ? (
                        <View style={styles.detailSection}>
                          <Text style={styles.detailHeading}>{t('近期进展')}</Text>
                          {detail.updates.slice(0, 3).map(upd => (
                            <Text key={upd.id} style={styles.detailLine}>
                              • {upd.title || upd.summary || upd.description}
                            </Text>
                          ))}
                        </View>
                      ) : null}
                      {detail?.suggestions?.filter(s => s.status === 'suggested').length ? (
                        <View style={styles.detailSection}>
                          <Text style={styles.detailHeading}>{t('AI 下一步建议')}</Text>
                          {detail.suggestions.filter(s => s.status === 'suggested').slice(0, 3).map(sug => (
                            <View key={sug.id} style={styles.sugCard}>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                                <LightbulbIcon size={12} color="#d97706" />
                                <Text style={styles.sugTitle}>{sug.title}</Text>
                              </View>
                              {sug.summary ? <Text style={styles.sugSummary}>{sug.summary}</Text> : null}
                              <View style={styles.sugActions}>
                                <Pressable
                                  testID={`muse-goal-sug-accept-${sug.id}`}
                                  onPress={() => void handleDecideSuggestion(goal.id, sug.id, 'accepted')}
                                  style={styles.sugAcceptBtn}
                                >
                                  <Text style={styles.sugAcceptText}>{t('采纳')}</Text>
                                </Pressable>
                                <Pressable
                                  onPress={() => void handleDecideSuggestion(goal.id, sug.id, 'dismissed')}
                                  style={styles.sugDismissBtn}
                                >
                                  <Text style={styles.sugDismissText}>{t('忽略')}</Text>
                                </Pressable>
                              </View>
                            </View>
                          ))}
                        </View>
                      ) : null}
                    </>
                  )}
                </View>
              ) : null}
            </View>
          );
        })
      )}
    </View>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  root: { gap: 10 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionTitle: { color: C.text, fontSize: 13.5, fontWeight: '700' },
  refreshBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  createRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 6,
    borderRadius: 14,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  createInput: {
    flex: 1,
    color: C.text,
    fontSize: 12.5,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  createBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6.5,
    borderRadius: 99,
    backgroundColor: C.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  createBtnText: { color: INK.onPaper, fontSize: 11.5, fontWeight: '700' },
  filterRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  filterPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  filterPillActive: { backgroundColor: '#2563eb18', borderColor: '#2563eb' },
  filterText: { color: INK.quiet, fontSize: 11.5, fontWeight: '600' },
  filterTextActive: { color: '#2563eb', fontWeight: '700' },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    padding: 10,
    borderRadius: 12,
    backgroundColor: '#dc262612',
    borderWidth: 1,
    borderColor: '#dc262633',
  },
  errorText: { flex: 1, color: '#dc2626', fontSize: 11.5 },
  retryBtn: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 99, backgroundColor: C.cardRaised },
  retryText: { color: C.text, fontSize: 11, fontWeight: '600' },
  emptyCard: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 20,
    borderRadius: 14,
    backgroundColor: C.field,
  },
  mutedText: { color: INK.quiet, fontSize: 12, textAlign: 'center' },
  goalCard: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: 8,
  },
  goalTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  goalEmoji: { fontSize: 20, lineHeight: 24 },
  goalBody: { flex: 1, minWidth: 0, gap: 4 },
  goalTitle: { color: C.text, fontSize: 13.5, fontWeight: '700' },
  badgeRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  badgePill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 99 },
  badgeText: { fontSize: 10.5, fontWeight: '700' },
  goalSummary: { color: INK.quiet, fontSize: 12, lineHeight: 17 },
  subGoalList: {
    paddingLeft: 6,
    gap: 4,
    borderLeftWidth: 2,
    borderLeftColor: C.line,
  },
  subGoalRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  subGoalText: { flex: 1, color: C.text2, fontSize: 11.5 },
  goalActions: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  actionChip: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  actionChipText: { color: C.text, fontSize: 11, fontWeight: '600' },
  deleteChip: {
    marginLeft: 'auto',
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#dc262612',
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailBox: {
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
    gap: 8,
  },
  detailSection: { gap: 4 },
  detailHeading: { color: INK.quiet, fontSize: 11, fontWeight: '700' },
  detailLine: { color: C.text2, fontSize: 11.5, lineHeight: 16 },
  sugCard: {
    padding: 9,
    borderRadius: 11,
    backgroundColor: C.field,
    gap: 5,
  },
  sugTitle: { flex: 1, color: C.text, fontSize: 12, fontWeight: '600' },
  sugSummary: { color: INK.quiet, fontSize: 11, lineHeight: 15 },
  sugActions: { flexDirection: 'row', gap: 6 },
  sugAcceptBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: '#2563eb',
  },
  sugAcceptText: { color: '#ffffff', fontSize: 11, fontWeight: '600' },
  sugDismissBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
  },
  sugDismissText: { color: INK.quiet, fontSize: 11, fontWeight: '600' },
  pressed: { opacity: 0.72 },
}));
