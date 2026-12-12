import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { BotAvatar } from '../components/BotAvatar';
import { ChevronIcon } from '../components/Icons';
import { Page } from '../components/Page';
import { Card, Field, Hint, PrimaryButton, SectionLabel } from '../components/UI';
import type { BridgeSession, PushRelayConfig } from '../api';
import { DEFAULT_PUSH_RELAY, normalizePushRelayUrl } from '../pushRelay';
import type { Schedule } from '../schedules';
import type { Bot } from '../data';
import { t, useTranslation } from '../i18n';
import { useAppNavigation } from '../nav';
import { useStore } from '../store';
import { themedStyles } from '../theme';

type BotJobItem = { bot: Bot; job: Schedule };
type BotRunItem = { bot: Bot; run: BridgeSession };

export function AutomationsScreen() {
  useTranslation();
  const { styles, C, INK } = useStyles();
  const navigation = useAppNavigation();
  const {
    bots,
    threads,
    connection,
    loadJobs,
    jobAction,
    loadRuns,
    send,
    loadPushRelay,
    savePushRelay,
    testPushRelay,
  } = useStore();
  const hermesBots = useMemo(() => bots.filter(bot => !bot.nativeBinding), [bots]);
  const museAccountBots = useMemo(() => {
    const seen = new Set<string>();
    const out: Bot[] = [];
    for (const bot of bots) {
      if (bot.nativeBinding?.provider !== 'muse') continue;
      if (seen.has(bot.nativeBinding.accountId)) continue;
      seen.add(bot.nativeBinding.accountId);
      out.push(bot);
    }
    return out;
  }, [bots]);
  const hasCueBots = useMemo(() => bots.some(bot => bot.nativeBinding?.provider === 'cue'), [bots]);
  const online = connection.status === 'connected';
  const canLoadSchedules = (online && hermesBots.length > 0) || museAccountBots.length > 0;

  const [relay, setRelay] = useState<PushRelayConfig>(DEFAULT_PUSH_RELAY);
  const [savingRelay, setSavingRelay] = useState(false);
  const [testingRelay, setTestingRelay] = useState(false);
  const [relayFeedback, setRelayFeedback] = useState('');
  const [relayError, setRelayError] = useState('');

  const [jobs, setJobs] = useState<BotJobItem[]>([]);
  const [runs, setRuns] = useState<BotRunItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [actionKey, setActionKey] = useState('');
  const [jobsError, setJobsError] = useState('');
  const [museCreateOpen, setMuseCreateOpen] = useState(false);
  const [museTargetBotId, setMuseTargetBotId] = useState('');
  const [museFreq, setMuseFreq] = useState<'daily' | 'weekly' | 'hourly' | 'once'>('daily');
  const [museTime, setMuseTime] = useState('09:00');
  const [musePrompt, setMusePrompt] = useState('');
  const [museCreateFeedback, setMuseCreateFeedback] = useState<{ text: string; threadId: string } | null>(null);
  const selectedMuseBot = museAccountBots.find(b => b.id === museTargetBotId) || museAccountBots[0];
  const selectedMuseThread = selectedMuseBot
    ? (threads || []).find(row => row.kind === 'bot' && row.botId === selectedMuseBot.id)
    : undefined;

  useEffect(() => {
    let active = true;
    void loadPushRelay()
      .then(saved => { if (active) setRelay(saved); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [loadPushRelay]);

  const refreshAutomations = useCallback(async () => {
    const targetBots: Bot[] = [
      ...(online ? hermesBots : []),
      ...museAccountBots,
    ];
    if (targetBots.length === 0) {
      setJobs([]);
      setRuns([]);
      return;
    }
    setLoading(true);
    setJobsError('');
    try {
      const results = await Promise.all(
        targetBots.map(async bot => {
          const [botJobs, botRuns] = await Promise.all([
            loadJobs(bot.id).catch(() => [] as Schedule[]),
            loadRuns(bot.id).catch(() => [] as BridgeSession[]),
          ]);
          return {
            jobs: botJobs.map(job => ({ bot, job })),
            runs: botRuns.map(run => ({ bot, run })),
          };
        }),
      );
      setJobs(results.flatMap(item => item.jobs));
      setRuns(
        results
          .flatMap(item => item.runs)
          .sort((a, b) => (b.run.lastActive || 0) - (a.run.lastActive || 0))
          .slice(0, 15),
      );
    } catch (failure) {
      setJobsError(failure instanceof Error ? failure.message : t('无法读取定时任务列表。'));
    } finally {
      setLoading(false);
    }
  }, [hermesBots, loadJobs, loadRuns, museAccountBots, online]);

  useEffect(() => {
    void refreshAutomations();
  }, [refreshAutomations]);

  const activeJobsCount = jobs.filter(item => item.job.state !== 'paused').length;
  const pausedJobsCount = jobs.length - activeJobsCount;

  async function handleSaveRelay() {
    if (savingRelay) return;
    if (relay.enabled && !normalizePushRelayUrl(relay.url)) {
      setRelayError(t('请填写有效的 http:// 或 https:// 推送地址。'));
      return;
    }
    setSavingRelay(true);
    setRelayError('');
    setRelayFeedback('');
    void Haptics.selectionAsync().catch(() => undefined);
    try {
      const saved = await savePushRelay(relay);
      setRelay(saved);
      setRelayFeedback(
        saved.enabled
          ? t('离线推送已保存并同步，后台完成任务时将自动推送到手机。')
          : t('推送配置已保存（当前已关闭）。'),
      );
    } catch (failure) {
      setRelayError(failure instanceof Error ? failure.message : t('推送设置保存失败，请重试。'));
    } finally {
      setSavingRelay(false);
    }
  }

  async function handleTestRelay() {
    if (testingRelay) return;
    if (!normalizePushRelayUrl(relay.url)) {
      setRelayError(t('请先填写有效的推送地址再测试。'));
      return;
    }
    setTestingRelay(true);
    setRelayError('');
    setRelayFeedback('');
    try {
      const res = await testPushRelay({ ...relay, enabled: true });
      if (res.ok) {
        setRelayFeedback(t('测试推送已发送，请查看手机通知栏。'));
      } else {
        setRelayError(res.error ? t('推送测试失败：{0}', { '0': res.error }) : t('推送测试失败，请检查地址与网络。'));
      }
    } catch (failure) {
      setRelayError(failure instanceof Error ? failure.message : t('推送测试失败，请检查地址与网络。'));
    } finally {
      setTestingRelay(false);
    }
  }

  async function triggerJobAction(item: BotJobItem, action: 'pause' | 'resume' | 'run' | 'delete') {
    const key = `${item.bot.id}:${item.job.id}:${action}`;
    if (actionKey) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setActionKey(key);
    setJobsError('');
    try {
      await jobAction(item.bot.id, item.job.id, action);
      await refreshAutomations();
    } catch (failure) {
      setJobsError(failure instanceof Error ? failure.message : t('任务操作失败，请重试。'));
    } finally {
      setActionKey('');
    }
  }

  function handleCreateMuseSchedule() {
    if (!selectedMuseBot || !selectedMuseThread || !musePrompt.trim() || selectedMuseThread.typing) return;
    const whenText = museFreq === 'hourly'
      ? t('每小时')
      : museFreq === 'weekly'
        ? t('每周一 {0}', { '0': museTime.trim() || '09:00' })
        : museFreq === 'once'
          ? t('今天 {0} 执行一次', { '0': museTime.trim() || '09:00' })
          : t('每天 {0}', { '0': museTime.trim() || '09:00' });
    const instruction = t('请为我创建一个定时任务：{0}，执行内容：{1}。创建完成后请确认任务名称和下次执行时间。', {
      '0': whenText,
      '1': musePrompt.trim(),
    });
    void Haptics.selectionAsync?.().catch(() => undefined);
    send(selectedMuseThread.id, { text: instruction });
    setMusePrompt('');
    setMuseCreateOpen(false);
    setMuseCreateFeedback({
      text: t('已发送给「{0}」创建定时任务，可进入对话查看确认或稍后点「刷新」。', { '0': selectedMuseBot.name }),
      threadId: selectedMuseThread.id,
    });
  }

  const urlPlaceholder =
    relay.kind === 'bark'
      ? 'https://api.day.app/YOUR_BARK_KEY/'
      : relay.kind === 'ntfy'
        ? 'https://ntfy.sh/your-hermes-topic'
        : 'https://your-server.example/webhook';

  return (
    <Page title={t('自动化与离线推送')}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
        <View style={styles.summaryCard}>
          <View style={styles.summaryCell}>
            <Text style={styles.summaryValue}>{activeJobsCount}</Text>
            <Text style={styles.summaryLabel}>{t('运行中任务')}</Text>
          </View>
          <View style={styles.summaryDivider} />
          <View style={styles.summaryCell}>
            <Text style={styles.summaryValue}>{pausedJobsCount}</Text>
            <Text style={styles.summaryLabel}>{t('已暂停')}</Text>
          </View>
          <View style={styles.summaryDivider} />
          <View style={styles.summaryCell}>
            <Text style={[styles.summaryValue, relay.enabled && { color: C.green }]}>
              {relay.enabled ? t('已开启') : t('未开启')}
            </Text>
            <Text style={styles.summaryLabel}>{t('离线推送')}</Text>
          </View>
        </View>

        <SectionLabel>{t('离线推送通道（杀后台仍可收到通知）')}</SectionLabel>
        <Card>
          <View style={styles.cardBody}>
            <View style={styles.switchRow}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.rowTitle}>{t('开启后台离线推送')}</Text>
                <Text style={styles.rowMeta}>
                  {t('通过 Bark / ntfy / Webhook 在 Hermes 回复或定时任务完成时推送到 iPhone。')}
                </Text>
              </View>
              <Switch
                value={relay.enabled}
                onValueChange={enabled => setRelay(prev => ({ ...prev, enabled }))}
                trackColor={{ false: C.line, true: C.green }}
              />
            </View>

            <View style={styles.kindRow}>
              {([
                { id: 'bark' as const, label: t('Bark (推荐)') },
                { id: 'ntfy' as const, label: 'ntfy' },
                { id: 'webhook' as const, label: 'Webhook' },
              ]).map(option => {
                const active = relay.kind === option.id;
                return (
                  <Pressable
                    key={option.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => setRelay(prev => ({ ...prev, kind: option.id }))}
                    style={[styles.kindPill, active && styles.kindPillActive]}
                  >
                    <Text style={[styles.kindText, active && styles.kindTextActive]}>{option.label}</Text>
                  </Pressable>
                );
              })}
            </View>

            <Field
              label={t('推送地址 URL')}
              value={relay.url}
              onChange={url => setRelay(prev => ({ ...prev, url }))}
              placeholder={urlPlaceholder}
              editable={!savingRelay && !testingRelay}
            />

            <Field
              label={t('鉴权 Token（可选）')}
              value={relay.token || ''}
              onChange={token => setRelay(prev => ({ ...prev, token }))}
              placeholder={t('需要 Bearer Token 时填写')}
              editable={!savingRelay && !testingRelay}
            />

            {relayFeedback ? (
              <View style={styles.okBanner}>
                <Text style={styles.okText}>{relayFeedback}</Text>
              </View>
            ) : null}
            {relayError ? (
              <View style={styles.errorBanner}>
                <Text accessibilityRole="alert" style={styles.errorText}>{relayError}</Text>
              </View>
            ) : null}

            <View style={styles.btnRow}>
              <View style={{ flex: 1 }}>
                <PrimaryButton
                  label={savingRelay ? t('正在保存…') : t('保存推送设置')}
                  disabled={savingRelay || testingRelay}
                  onPress={() => void handleSaveRelay()}
                />
              </View>
              <View style={{ flex: 1 }}>
                <PrimaryButton
                  tone="quiet"
                  label={testingRelay ? t('发送中…') : t('发送测试推送')}
                  disabled={savingRelay || testingRelay || !relay.url.trim()}
                  onPress={() => void handleTestRelay()}
                />
              </View>
            </View>
          </View>
        </Card>

        <View style={styles.sectionHeaderRow}>
          <SectionLabel>{t('全部智能体定时任务')}</SectionLabel>
          <View style={styles.headerActionGroup}>
            {selectedMuseThread ? (
              <Pressable
                testID="automations-muse-create-toggle"
                accessibilityRole="button"
                accessibilityLabel={t('新建任务')}
                onPress={() => {
                  void Haptics.selectionAsync?.().catch(() => undefined);
                  setMuseCreateOpen(v => !v);
                  setMuseCreateFeedback(null);
                }}
                style={({ pressed }) => [styles.refreshPill, pressed && styles.pressed]}
              >
                <Text style={styles.refreshPillText}>{museCreateOpen ? t('收起') : t('+ 新建 Muse 任务')}</Text>
              </Pressable>
            ) : null}
            {canLoadSchedules ? (
              <Pressable
                disabled={loading}
                accessibilityRole="button"
                accessibilityLabel={t('刷新')}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  void refreshAutomations();
                }}
                style={({ pressed }) => [styles.refreshPill, pressed && styles.pressed, loading && { opacity: 0.45 }]}
              >
                <Text style={styles.refreshPillText}>↻ {t('刷新')}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
        {museCreateOpen && selectedMuseThread && selectedMuseBot ? (
          <Card>
            <View style={styles.cardBody} testID="automations-muse-creator">
              <Text style={styles.rowTitle}>{t('新建 Muse 云端定时任务')}</Text>
              <Text style={styles.rowMeta}>{t('通过自然语言指令让 Muse 在云端自动创建定时任务，无需手动写 Cron。')}</Text>
              {museAccountBots.length > 1 ? (
                <View style={styles.kindRow}>
                  {museAccountBots.map(candidate => {
                    const active = candidate.id === selectedMuseBot.id;
                    return (
                      <Pressable
                        key={candidate.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => setMuseTargetBotId(candidate.id)}
                        style={[styles.kindPill, active && styles.kindPillActive]}
                      >
                        <Text numberOfLines={1} style={[styles.kindText, active && styles.kindTextActive]}>{candidate.name}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
              <View style={styles.kindRow}>
                {([
                  { id: 'daily' as const, label: t('每天') },
                  { id: 'weekly' as const, label: t('每周') },
                  { id: 'hourly' as const, label: t('每小时') },
                  { id: 'once' as const, label: t('单次') },
                ]).map(opt => {
                  const active = museFreq === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => setMuseFreq(opt.id)}
                      style={[styles.kindPill, active && styles.kindPillActive]}
                    >
                      <Text style={[styles.kindText, active && styles.kindTextActive]}>{opt.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
              {museFreq !== 'hourly' ? (
                <Field
                  label={t('执行时间，例如 09:00')}
                  value={museTime}
                  onChange={setMuseTime}
                  placeholder="09:00"
                />
              ) : null}
              <Field
                label={t('要让 Muse 定时做什么？例如：整理今日 AI 与科技要闻')}
                value={musePrompt}
                onChange={setMusePrompt}
                placeholder={t('例如：每天整理科技新闻，用中文写成 5 条要点。')}
              />
              <PrimaryButton
                label={selectedMuseThread.typing ? t('Muse 正在回复中…') : t('发送给 Muse 创建')}
                disabled={!musePrompt.trim() || Boolean(selectedMuseThread.typing)}
                onPress={handleCreateMuseSchedule}
              />
            </View>
          </Card>
        ) : null}
        {museCreateFeedback ? (
          <View style={[styles.okBanner, styles.feedbackRow]}>
            <Text style={[styles.okText, { flex: 1 }]}>{museCreateFeedback.text}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => navigation.navigate('Chat', { threadId: museCreateFeedback.threadId })}
              style={({ pressed }) => [styles.refreshPill, pressed && styles.pressed]}
            >
              <Text style={styles.refreshPillText}>{t('去对话查看')}</Text>
            </Pressable>
          </View>
        ) : null}
        {!canLoadSchedules ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>{t('连接 Hermes 服务器或登录 Muse 原生账号后，这里会汇总智能体的定时任务与自动执行记录。')}</Text>
          </View>
        ) : loading ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator size="small" color={C.blue} />
            <Text style={styles.loadingText}>{t('正在汇总定时任务…')}</Text>
          </View>
        ) : jobs.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>{t('暂无定时任务。你可以在 Hermes 详情页或直接发消息给 Muse 创建定时任务，创建后会自动同步显示在这里。')}</Text>
          </View>
        ) : (
          <View style={styles.listGap}>
            {jobs.map(item => {
              const paused = item.job.state === 'paused';
              const isMuseJob = item.job.source === 'muse' || item.bot.nativeBinding?.provider === 'muse';
              return (
                <Card key={`${item.bot.id}:${item.job.id}`}>
                  <View style={styles.jobCard}>
                    <View style={styles.jobHeader}>
                      <BotAvatar
                        shape={item.bot.shape}
                        color={item.bot.color}
                        provider={item.bot.nativeBinding?.provider}
                        accountId={item.bot.nativeBinding?.accountId}
                        avatarStyle={item.bot.avatarStyle || item.bot.nativeBinding?.avatarStyle}
                        size={30}
                        animated={false}
                        ringColor={C.card}
                      />
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <View style={styles.jobTitleRow}>
                          <Text numberOfLines={1} style={[styles.rowTitle, { flexShrink: 1 }]}>{item.job.name}</Text>
                          {isMuseJob ? (
                            <View style={styles.sourceBadge}>
                              <Text style={styles.sourceBadgeText}>Muse</Text>
                            </View>
                          ) : null}
                        </View>
                        <Text numberOfLines={1} style={styles.rowMeta}>
                          {item.bot.name} · {item.job.when || item.job.expression || (item.job.nextRun ? new Date(item.job.nextRun).toLocaleString() : t('定时执行'))}
                        </Text>
                      </View>
                      <View style={[styles.statePill, !paused && styles.statePillOn]}>
                        <Text style={[styles.statePillText, !paused && styles.statePillTextOn]}>
                          {paused ? t('已暂停') : t('运行中')}
                        </Text>
                      </View>
                    </View>
                    <View style={styles.jobActions}>
                      <Pressable
                        disabled={Boolean(actionKey)}
                        accessibilityRole="button"
                        onPress={() => void triggerJobAction(item, 'run')}
                        style={({ pressed }) => [styles.jobBtn, pressed && styles.pressed]}
                      >
                        <Text style={styles.jobBtnText}>{t('立即运行')}</Text>
                      </Pressable>
                      {isMuseJob ? (
                        <Pressable
                          disabled={Boolean(actionKey)}
                          accessibilityRole="button"
                          onPress={() => void triggerJobAction(item, 'delete')}
                          style={({ pressed }) => [styles.jobBtn, styles.jobBtnDanger, pressed && styles.pressed]}
                        >
                          <Text style={[styles.jobBtnText, { color: C.red }]}>{t('删除')}</Text>
                        </Pressable>
                      ) : (
                        <Pressable
                          disabled={Boolean(actionKey)}
                          accessibilityRole="button"
                          onPress={() => void triggerJobAction(item, paused ? 'resume' : 'pause')}
                          style={({ pressed }) => [styles.jobBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.jobBtnText}>{paused ? t('恢复') : t('暂停')}</Text>
                        </Pressable>
                      )}
                    </View>
                  </View>
                </Card>
              );
            })}
          </View>
        )}

        {hasCueBots ? (
          <View style={styles.emptyCard} testID="cue-schedules-note">
            <Text style={styles.emptyText}>
              {t('关于 Cue 定时任务：Cue 目前未开放独立的定时任务列表接口，你在 Cue 创建的定时任务会在云端运行，触发后的回复消息会同步显示在手机对应的 Cue 聊天中；如需编辑任务规则请前往 cue.im。')}
            </Text>
          </View>
        ) : null}

        {jobsError ? (
          <View style={styles.errorBanner}>
            <Text accessibilityRole="alert" style={styles.errorText}>{jobsError}</Text>
          </View>
        ) : null}

        {canLoadSchedules && runs.length > 0 ? (
          <>
            <SectionLabel>{t('近期自动运行记录')}</SectionLabel>
            <Card>
              {runs.map((item, idx) => {
                const isMuseRun = item.bot.nativeBinding?.provider === 'muse' || item.run.source === 'muse';
                return (
                  <Pressable
                    key={`${item.bot.id}:${item.run.id}`}
                    disabled={isMuseRun}
                    onPress={() => {
                      if (isMuseRun) return;
                      navigation.navigate('SessionTranscript', {
                        botId: item.bot.id,
                        sessionId: item.run.id,
                        title: item.run.title || item.bot.name,
                      });
                    }}
                    style={({ pressed }) => [
                      styles.runRow,
                      idx > 0 && styles.runRowDivider,
                      pressed && !isMuseRun && styles.pressed,
                    ]}
                  >
                    <BotAvatar
                      shape={item.bot.shape}
                      color={item.bot.color}
                      provider={item.bot.nativeBinding?.provider}
                      accountId={item.bot.nativeBinding?.accountId}
                      avatarStyle={item.bot.avatarStyle || item.bot.nativeBinding?.avatarStyle}
                      size={26}
                      animated={false}
                      ringColor={C.card}
                    />
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text numberOfLines={1} style={styles.rowTitle}>{item.run.title || item.bot.name}</Text>
                      <Text numberOfLines={1} style={styles.rowMeta}>
                        {isMuseRun
                          ? `${item.bot.name} · ${item.run.lastActive ? new Date(item.run.lastActive * 1000).toLocaleString() : 'Muse'}`
                          : `${item.bot.name} · ${t('{0} 条消息', { '0': item.run.messageCount })}`}
                      </Text>
                    </View>
                    {!isMuseRun ? <ChevronIcon size={13} color={INK.quiet} /> : null}
                  </Pressable>
                );
              })}
            </Card>
          </>
        ) : null}

        <Hint>
          {t('Bark 可在 App Store 免费安装，复制你的专属推送链接粘贴到上方即可实现真正的锁屏离线推送。')}
        </Hint>
      </ScrollView>
      </KeyboardAvoidingView>
    </Page>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  body: { padding: 16, paddingBottom: 36, gap: 10 },
  summaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    paddingVertical: 12,
    paddingHorizontal: 8,
  },
  summaryCell: { flex: 1, alignItems: 'center', gap: 2 },
  summaryValue: { color: C.text, fontSize: 16.5, fontWeight: '700', fontVariant: ['tabular-nums'] },
  summaryLabel: { color: INK.quiet, fontSize: 11, fontWeight: '500' },
  summaryDivider: { width: StyleSheet.hairlineWidth, height: 26, backgroundColor: C.hairline },

  cardBody: { padding: 12, gap: 10 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowTitle: { color: C.text, fontSize: 13.5, fontWeight: '600' },
  rowMeta: { color: INK.quiet, fontSize: 11.5, lineHeight: 16 },
  kindRow: { flexDirection: 'row', gap: 7 },
  kindPill: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
    alignItems: 'center',
  },
  kindPillActive: { backgroundColor: `${C.blue}18`, borderColor: C.blue },
  kindText: { color: INK.quiet, fontSize: 11.5, fontWeight: '600' },
  kindTextActive: { color: C.blue },
  btnRow: { flexDirection: 'row', gap: 8 },

  okBanner: {
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
    backgroundColor: `${C.green}16`,
    borderWidth: 1,
    borderColor: `${C.green}44`,
  },
  okText: { color: C.green, fontSize: 12, lineHeight: 17 },
  errorBanner: {
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
    backgroundColor: `${C.red}14`,
    borderWidth: 1,
    borderColor: `${C.red}44`,
  },
  errorText: { color: C.red, fontSize: 12, lineHeight: 17 },

  emptyCard: {
    borderRadius: 14,
    padding: 14,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.line,
  },
  emptyText: { color: INK.quiet, fontSize: 12, lineHeight: 18 },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  loadingText: { color: INK.quiet, fontSize: 12 },

  listGap: { gap: 9 },
  jobCard: { padding: 12, gap: 10 },
  jobHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  jobTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sourceBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 99,
    backgroundColor: '#2563eb22',
  },
  sourceBadgeText: { color: '#5796ff', fontSize: 10, fontWeight: '700' },
  jobBtnDanger: { borderColor: `${C.red}44` },
  statePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 99,
    backgroundColor: C.field,
  },
  statePillOn: { backgroundColor: `${C.green}18` },
  statePillText: { color: INK.quiet, fontSize: 11, fontWeight: '600' },
  statePillTextOn: { color: C.green },
  jobActions: {
    flexDirection: 'row',
    gap: 8,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.hairline,
  },
  jobBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 9,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
    alignItems: 'center',
  },
  jobBtnText: { color: C.text, fontSize: 12, fontWeight: '600' },

  runRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  runRowDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.hairline,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerActionGroup: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  feedbackRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  refreshPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  refreshPillText: { color: C.text2, fontSize: 11, fontWeight: '600' },
  pressed: { opacity: 0.72 },
}));
