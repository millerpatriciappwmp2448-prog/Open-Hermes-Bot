import { t, useTranslation } from "../i18n";
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Sheet } from '../components/Sheet';
import { Bloub } from '../components/Bloub';
import { ConfirmBlock, PrimaryButton, Field, SectionLabel, SheetHeader } from '../components/UI';
import { COLORS, SHAPES } from '../data';
import type { BloubShape } from '../bloubFrames';
import { useStore } from '../store';
import { useAppNavigation } from '../nav';
import { themedStyles } from '../theme';
import { nativeQuotaLabel, nativeQuotaRemainingPercent } from '../nativeAgents';

/**
 * One bot, as the host keeps it: a name, a shape, a colour — and the two
 * things a hand can do with it here: open its conversation, or let it go.
 */
export function BotSheet({
  visible,
  onClose,
  botId,
  onOpen,
  onDeleted,
}: {
  visible: boolean;
  onClose: () => void;
  botId: string | null;
  onOpen: (threadId: string) => void;
  onDeleted: () => void;
}) {
  const { styles, C } = useStyles();
  useTranslation();
  const navigation = useAppNavigation();
  const { botById, threads, updateBot, removeBot, setNativeBotTarget, createNativeBotSession, refreshNativeBotTargets, listNativeBotTargets } = useStore();
  const bot = botId ? botById(botId) : undefined;
  const [name, setName] = useState(bot?.name ?? '');
  const [tag, setTag] = useState(bot?.tag ?? '');
  const [section, setSection] = useState(bot?.section ?? '');
  const [shape, setShape] = useState<BloubShape>(bot?.shape ?? 'cercle');
  const [color, setColor] = useState(bot?.color ?? COLORS[0]);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [targets, setTargets] = useState<Array<{ id: string; name: string; sessionId: string }>>([]);
  const [targetBusy, setTargetBusy] = useState(false);
  const busy = saving || deleting;

  // A different bot is a different face: the sheet is reused, the fields are not.
  useEffect(() => {
    if (!bot || !visible) return;
    setName(bot.name);
    setTag(bot.tag ?? '');
    setSection(bot.section ?? '');
    setShape(bot.shape);
    setColor(bot.color);
    // A question asked about another bot is not asked about this one.
    setConfirming(false);
    setDeleteError('');
    setSaveError('');
  }, [bot?.id, visible]);

  useEffect(() => {
    if (!bot?.nativeBinding || !visible) { setTargets([]); return; }
    void listNativeBotTargets(bot.id).then(setTargets).catch(() => setTargets([]));
  }, [bot?.id, bot?.nativeBinding?.sessionId, listNativeBotTargets, visible]);

  if (!bot) return null;

  const thread = threads.find((entry) => entry.kind === 'bot' && entry.botId === bot.id);
  const nativeBinding = bot.nativeBinding;

  async function refreshTargets() {
    if (!nativeBinding || targetBusy) return;
    setTargetBusy(true); setSaveError('');
    try {
      await refreshNativeBotTargets(bot!.id);
      setTargets(await listNativeBotTargets(bot!.id));
    } catch (error) { setSaveError(error instanceof Error ? error.message : t('无法刷新账号会话。')); }
    finally { setTargetBusy(false); }
  }

  async function selectTarget(targetId: string) {
    if (!nativeBinding || targetBusy || targetId === nativeBinding.agentId) return;
    setTargetBusy(true); setSaveError('');
    try { await setNativeBotTarget(bot!.id, targetId); }
    catch (error) { setSaveError(error instanceof Error ? error.message : t('无法切换账号会话。')); }
    finally { setTargetBusy(false); }
  }

  async function save() {
    if (busy) return;
    setSaving(true); setSaveError('');
    try {
      await updateBot(bot!.id, { name: name.trim() || bot!.name, tag: tag.trim(), section: section.trim(), shape, color });
      onClose();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : t('无法保存智能体。'));
    } finally { setSaving(false); }
  }

  return (
    <Sheet visible={visible} onClose={() => { if (!busy) onClose(); }}>
      <SheetHeader
        title={bot.name}
        sub={t("{0} · 会话 {1}", {"0": bot.role, "1": bot.session})}
        onClose={() => { if (!busy) onClose(); }}
      />

      {confirming ? (
        <ConfirmBlock
          title={t("删除 {0}？", {"0": bot.name})}
          message={t("该智能体的会话也将移除，其他智能体及其会话不受影响。")}
          confirmLabel={t("删除此智能体")}
          onCancel={() => setConfirming(false)}
          busy={deleting} error={deleteError}
          onConfirm={() => {
            if (deleting) return;
            setDeleting(true); setDeleteError('');
            void removeBot(bot.id).then(() => { onClose(); onDeleted(); })
              .catch(error => setDeleteError(error instanceof Error ? error.message : t('无法删除智能体。')))
              .finally(() => setDeleting(false));
          }}
        />
      ) : (
      <ScrollView style={styles.scroll} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={styles.face}>
          <Bloub shape={shape} color={color} size={72} />
        </View>

        <Field label={t("名称")} value={name} onChange={setName} placeholder={t("智能体名称")} editable={!busy} />
        <Field label={t("角色标签")} value={tag} onChange={setTag} placeholder={t("例如：研究助理")} editable={!busy} />
        <Field label={t("部门 / 分组")} value={section} onChange={setSection} placeholder={t("留空表示最近")} editable={!busy} />
        {nativeBinding ? <View style={styles.nativeCard}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ width: 28, height: 28, borderRadius: 9, backgroundColor: nativeBinding.provider === 'cue' ? '#8b5cf622' : '#2563eb22', alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: nativeBinding.provider === 'cue' ? '#9b87f5' : '#5796ff', fontWeight: '800', fontSize: 13 }}>{nativeBinding.provider === 'cue' ? 'C' : 'M'}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.nativeTitle}>{nativeBinding.provider === 'cue' ? 'Cue (Manus)' : 'Meta Muse'} · {nativeBinding.accountName || nativeBinding.accountId}</Text>
              <Text style={styles.nativeMeta}>{nativeQuotaLabel(nativeBinding.quota) || t('额度暂未同步')}</Text>
            </View>
          </View>
          {(() => {
            const pct = nativeQuotaRemainingPercent(nativeBinding.quota);
            if (pct == null) return null;
            return <View style={{ height: 4, borderRadius: 2, backgroundColor: C.line, overflow: 'hidden', marginTop: 8 }}>
              <View style={{ height: 4, width: `${Math.max(4, pct)}%`, borderRadius: 2, backgroundColor: pct < 15 ? C.red : nativeBinding.provider === 'cue' ? '#8b5cf6' : '#2563eb' }} />
            </View>;
          })()}
          <SectionLabel>{t('账号会话')}</SectionLabel>
          {targets.map(target => <Pressable key={target.id} disabled={targetBusy} onPress={() => void selectTarget(target.id)} style={styles.nativeTarget}>
            <Text style={styles.nativeMeta}>{target.id === nativeBinding.agentId ? '✓ ' : ''}{target.name}</Text>
          </Pressable>)}
          {nativeBinding.provider === 'muse' ? <PrimaryButton tone="quiet" label={t('新建 Muse 会话')} disabled={busy || targetBusy} onPress={() => {
            setTargetBusy(true); setSaveError('');
            void createNativeBotSession(bot!.id).then(() => listNativeBotTargets(bot!.id).then(setTargets))
              .catch(error => setSaveError(error instanceof Error ? error.message : t('无法创建 Muse 会话。')))
              .finally(() => setTargetBusy(false));
          }} /> : null}
          <PrimaryButton tone="quiet" label={targetBusy ? t('正在同步…') : t('刷新会话列表')} disabled={busy || targetBusy} onPress={() => void refreshTargets()} />
          <PrimaryButton tone="quiet" label={t('管理关联账号 / 重新授权')} disabled={busy} onPress={() => {
            onClose();
            if (nativeBinding.provider === 'cue') {
              navigation.navigate('CueAgents', { accountId: nativeBinding.accountId });
            } else {
              navigation.navigate('MuseAgents', { accountId: nativeBinding.accountId });
            }
          }} />
        </View> : null}

        <SectionLabel>{t("形状")}</SectionLabel>
        <View style={styles.shapeGrid}>
          {SHAPES.map((option) => (
            <Pressable
              key={option.id}
              disabled={busy}
              style={[styles.shapeOption, shape === option.id && styles.shapeOn]}
              onPress={() => setShape(option.id)}
              accessibilityLabel={t(option.label)}
            >
              <Bloub shape={option.id} color="#9a9aa2" size={22} />
            </Pressable>
          ))}
        </View>

        <SectionLabel>{t("颜色")}</SectionLabel>
        <View style={styles.colorGrid}>
          {COLORS.map((dot) => (
            <Pressable
              key={dot}
              disabled={busy}
              onPress={() => setColor(dot)}
              style={[styles.dot, { backgroundColor: dot }, color === dot && styles.dotOn]}
              accessibilityLabel={t("颜色 {0}", {"0": dot})}
            />
          ))}
        </View>

        <View style={styles.buttons}>
          {saveError ? <Text accessibilityRole="alert" style={styles.error}>{saveError}</Text> : null}
          <PrimaryButton label={saving ? t('正在保存…') : t("保存更改")} disabled={busy} onPress={() => void save()} />
          <View style={styles.gap} />
          <PrimaryButton
            label={t("打开会话")}
            tone="quiet"
            disabled={busy}
            onPress={() => {
              onClose();
              if (thread) onOpen(thread.id);
            }}
          />
          <View style={styles.gap} />
          <PrimaryButton label={bot.primary ? t("主智能体不能删除。") : t("删除此智能体")} disabled={busy || Boolean(bot.primary)} tone="danger" onPress={() => setConfirming(true)} />
        </View>
        <Text style={styles.note}>
          {t("记忆保存在服务器上，此处仅修改智能体的名称和外观。")}
        </Text>
      </ScrollView>
      )}
    </Sheet>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  scroll: { flexShrink: 1 },
  body: { paddingTop: 6, paddingHorizontal: 12, paddingBottom: 18 },
  face: { alignItems: 'center', paddingVertical: 10 },
  shapeGrid: { flexDirection: 'row', gap: 4 },
  shapeOption: {
    flex: 1,
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    backgroundColor: C.card,
  },
  shapeOn: { backgroundColor: C.field2, borderWidth: 1, borderColor: C.strongBorder },
  colorGrid: { flexDirection: 'row', gap: 8, paddingHorizontal: 2 },
  dot: { width: 22, height: 22, borderRadius: 11, borderWidth: 1, borderColor: C.border },
  dotOn: { borderWidth: 2, borderColor: C.paper },
  buttons: { marginTop: 16 },
  error: { color: C.red, fontSize: 11, lineHeight: 16, marginBottom: 8 },
  gap: { height: 8 },
  note: { marginTop: 12, color: INK.quiet, fontSize: 10, lineHeight: 14 },
  nativeCard: { marginTop: 10, padding: 10, borderRadius: 10, backgroundColor: C.card },
  nativeTitle: { color: C.text, fontSize: 11, fontWeight: '600' },
  nativeMeta: { marginTop: 4, color: INK.quiet, fontSize: 10 },
  nativeTarget: { minHeight: 34, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 8, backgroundColor: C.field, marginTop: 4 },
}));
