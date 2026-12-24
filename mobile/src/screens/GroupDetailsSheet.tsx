import { t, useTranslation } from "../i18n";
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Sheet } from '../components/Sheet';
import { BotAvatar, GroupAvatar } from '../components/BotAvatar';
import { ImeTextInput } from '../components/ImeTextInput';
import { ChevronIcon, CloseIcon } from '../components/Icons';
import { ConfirmBlock, PrimaryButton, Segmented } from '../components/UI';
import { useStore } from '../store';
import { themedStyles } from '../theme';
import { hasNativeSession, nativeQuotaLabel, readNativeGroupCandidates, type NativeBinding } from '../nativeAgents';
import { interconnectMuseGroupAccounts } from '../museConnections';
import { resolveBotAvatarProps, resolveGroupAvatarMembers, resolveNativeBindingAvatar } from '../utils/groupAvatar';

/**
 * What a group is: its members, each on its own session, and the two things
 * the round is allowed to make noise with — tapbacks and notifications.
 */
export function GroupDetailsSheet({
  visible,
  onClose,
  threadId,
  onLeave,
  onModel,
  onUpdated,
}: {
  visible: boolean;
  onClose: () => void;
  threadId: string;
  onLeave: () => void;
  onModel: () => void;
  onUpdated?: (id: string) => void;
}) {
  const { styles, C, scheme } = useStyles();
  useTranslation();
  const { bots, threadById, botById, updateGroup, leaveGroup, clearGroupMessages, reloadNativeBindings } = useStore();
  const afterClose = useRef<'model' | 'leave' | null>(null);
  const changing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<'name' | 'members' | null>(null);
  const [name, setName] = useState('');
  const [groupMode, setGroupMode] = useState<'auto' | 'manual'>('auto');
  const [editingMode, setEditingMode] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [nativeAgents, setNativeAgents] = useState<NativeBinding[]>([]);
  const [interconnecting, setInterconnecting] = useState(false);
  const [interconnectNote, setInterconnectNote] = useState('');
  const [pending, setPending] = useState<
    { kind: 'leave' } | { kind: 'remove'; id: string; name: string } | { kind: 'clear' } | null
  >(null);
  const thread = threadById(threadId);
  // Read once: the callbacks below run later, when the narrowing is gone.
  const memberIds = [...(thread?.members ?? []), ...(thread?.nativeMembers ?? []).map(member => member.id)];
  const museGroupAccounts = (() => {
    const seen = new Set<string>();
    const out: Array<{ accountId: string; name: string }> = [];
    for (const member of thread?.nativeMembers ?? []) {
      if (member.provider !== 'muse' || !member.accountId || seen.has(member.accountId)) continue;
      seen.add(member.accountId);
      out.push({ accountId: member.accountId, name: member.name || member.accountName || member.accountId });
    }
    return out;
  })();

  const members = (thread?.members ?? []).map((id) => botById(id)).filter(bot => Boolean(bot) && !bot!.nativeBinding);
  const faces = resolveGroupAvatarMembers(thread, bots, botById);
  useEffect(() => {
    if (!visible) { setEditing(null); setEditingMode(false); setPending(null); setError(''); setInterconnectNote(''); }
    if (!visible) return;
    let current = true;
    const existing = thread?.nativeMembers || [];
    setNativeAgents(existing);
    void reloadNativeBindings().then(readNativeGroupCandidates).then(rows => {
      if (!current) return;
      const availableById = new Map([...existing, ...rows].map(row => [row.id, row]));
      setNativeAgents([...availableById.values()]);
    }).catch(() => undefined);
    return () => { current = false; };
  }, [visible, threadId]);

  useEffect(() => {
    if (visible) setGroupMode(thread?.nativeGroupMode || 'auto');
  }, [visible, thread?.nativeGroupMode, threadId]);

  function edit(kind: 'name' | 'members') {
    setError(''); setName(thread?.name || ''); setSelected([...memberIds]); setEditing(kind);
  }

  async function save() {
    if ((!editing && !editingMode) || (!editing && editingMode && groupMode === (thread?.nativeGroupMode || 'auto')) || changing.current || (editing === 'name' ? !name.trim() : editing === 'members' ? !selected.length : false)) return;
    changing.current = true; setBusy(true); setError('');
    try {
      const patch = editing === 'name' ? { name: name.trim() }
        : editing === 'members' ? {
          members: selected.filter(id => !nativeAgents.some(agent => agent.id === id)),
          nativeMembers: nativeAgents.filter(agent => selected.includes(agent.id)),
        }
        : { nativeGroupMode: groupMode };
      const id = await updateGroup(threadId, patch);
      onUpdated?.(id); setEditing(null); setEditingMode(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('操作失败，请重试。'));
    } finally { changing.current = false; setBusy(false); }
  }

  async function runGroupInterconnect() {
    if (interconnecting || museGroupAccounts.length < 2) return;
    setInterconnecting(true);
    setError('');
    setInterconnectNote(t('正在检查 Muse 成员互联状态…'));
    try {
      const res = await interconnectMuseGroupAccounts(museGroupAccounts, {
        preset: 'trusted',
        onProgress: progress => setInterconnectNote(
          progress.status === 'done'
            ? t('正在整理互连结果…')
            : t('正在互连（{0}/{1}）：{2}', { 0: progress.completed, 1: progress.total, 2: progress.currentLabel }),
        ),
      });
      if (res.errors.length > 0 && res.paired === 0 && res.alreadyPaired === 0 && res.pending === 0) {
        setInterconnectNote('');
        setError(res.errors[0]);
      } else {
        const parts: string[] = [];
        if (res.paired > 0) parts.push(t('新配对 {0} 组', { 0: String(res.paired) }));
        if (res.alreadyPaired > 0) parts.push(t('已互连 {0} 组', { 0: String(res.alreadyPaired) }));
        if (res.pending > 0) parts.push(t('待确认 {0} 组', { 0: String(res.pending) }));
        if (res.errors.length > 0) parts.push(t('失败 {0} 组', { 0: String(res.errors.length) }));
        setInterconnectNote(parts.join(' · ') || t('已完成检查'));
      }
    } catch (e) {
      setInterconnectNote('');
      setError(e instanceof Error ? e.message : t('云端互连失败，请重试。'));
    } finally {
      setInterconnecting(false);
    }
  }

  async function confirm() {
    if (!pending || changing.current) return;
    changing.current = true; setBusy(true); setError('');
    try {
      if (pending.kind === 'leave') {
        await leaveGroup(threadId);
        afterClose.current = 'leave'; onClose();
      } else if (pending.kind === 'clear') {
        await clearGroupMessages?.(threadId);
        setPending(null);
      } else {
        const id = await updateGroup(threadId, {
          members: (thread?.members || []).filter(id => id !== pending.id),
          nativeMembers: (thread?.nativeMembers || []).filter(member => member.id !== pending.id),
        });
        onUpdated?.(id);
        setPending(null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t('操作失败，请重试。'));
    } finally { changing.current = false; setBusy(false); }
  }

  return (
    <Sheet visible={visible} avoidKeyboard onClose={() => { if (!changing.current) onClose(); }} onDismiss={() => {
      const action = afterClose.current;
      afterClose.current = null;
      setPending(null);
      setError('');
      if (action === 'model') onModel();
      if (action === 'leave') onLeave();
    }}>
        <>
          {editing === 'name' ? (
            <View style={styles.compactHead}>
              <Text style={styles.compactTitle}>{t('群组名称')}</Text>
              <Pressable disabled={busy} style={styles.compactClose} onPress={onClose} accessibilityLabel={t("关闭")}>
                <CloseIcon />
              </Pressable>
            </View>
          ) : (
            <View style={styles.top}>
              <Pressable disabled={busy} style={styles.close} onPress={onClose} accessibilityLabel={t("关闭")}>
                <CloseIcon />
              </Pressable>
              <GroupAvatar members={faces} size={58} ringColor={C.sheet} />
              <Text style={styles.name}>{thread?.name ?? t("群组")}</Text>
              <Text style={styles.sub}>{thread?.subtitle ?? ''}</Text>
            </View>
          )}

          {pending ? (
            <ConfirmBlock
              title={
                pending.kind === 'leave'
                  ? t("退出此群组？")
                  : pending.kind === 'clear'
                    ? t("清空群聊天记录？")
                    : t("移除 {0}？", {"0": pending.name})
              }
              message={
                pending.kind === 'leave'
                  ? t("群组会话将被移除，每个智能体的独立会话仍会保留。")
                  : pending.kind === 'clear'
                    ? t("将清空该群内的聊天记录并重置主页消息预览，各成员独立会话和群共享记忆仍会保留。")
                    : t("该智能体将退出群组，其独立会话和记忆仍会保留。")
              }
              confirmLabel={pending.kind === 'leave' ? t("退出") : pending.kind === 'clear' ? t("清空") : t("移除")}
              busy={busy}
              error={error}
              onCancel={() => { if (!changing.current) { setPending(null); setError(''); } }}
              onConfirm={() => void confirm()}
            />
          ) : editing ? <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} keyboardShouldPersistTaps="handled">
            {editing === 'name' ? null : <Text style={styles.label}>{t('成员')}</Text>}
            {editing === 'name' ? <ImeTextInput autoFocus accessibilityLabel={t('群组名称')} value={name} onChangeText={setName}
              maxLength={80} editable={!busy} keyboardAppearance={scheme} placeholder={t('群组名称')} placeholderTextColor={C.text2} style={styles.input} />
              : <View style={styles.card}>{[
                ...bots.filter(bot => !bot.nativeBinding).map(bot => {
                  const avatar = resolveBotAvatarProps(bot);
                  return { id: bot.id, name: bot.name, shape: avatar.shape, color: avatar.color, provider: avatar.provider, accountId: avatar.accountId, avatarStyle: avatar.avatarStyle, meta: bot.tag || bot.role };
                }),
                ...nativeAgents.filter(agent => hasNativeSession(agent) || memberIds.includes(agent.id)).map(agent => {
                  const avatar = resolveNativeBindingAvatar(agent, bots, botById);
                  return { id: agent.id, name: agent.name, shape: avatar.shape, color: avatar.color, provider: avatar.provider, accountId: avatar.accountId, avatarStyle: avatar.avatarStyle, meta: `${agent.provider === 'cue' ? 'Cue' : 'Muse'} · ${agent.accountName || agent.accountId}${nativeQuotaLabel(agent.quota) ? ` · ${nativeQuotaLabel(agent.quota)}` : ''}${!hasNativeSession(agent) ? ` · ${t('会话不可用，无法重新加入')}` : ''}` };
                }),
              ].map((bot, index) => {
                const checked = selected.includes(bot.id);
                return <Pressable key={bot.id} accessibilityRole="checkbox" accessibilityLabel={bot.name}
                  accessibilityState={{ checked }} disabled={busy || (checked ? selected.length <= 2 : selected.length >= 20 || nativeAgents.some(agent => agent.id === bot.id && !hasNativeSession(agent)))}
                  onPress={() => setSelected(current => current.includes(bot.id) ? current.filter(id => id !== bot.id) : [...current, bot.id])}
                  style={[styles.row, index > 0 && styles.line]}>
                  <BotAvatar shape={bot.shape} color={bot.color} provider={bot.provider} accountId={bot.accountId} avatarStyle={bot.avatarStyle} size={26} ringColor={C.card} />
                  <View style={styles.copy}><Text style={styles.rowName}>{bot.name}</Text><Text style={styles.rowMeta}>{bot.meta}</Text></View>
                  <Text style={styles.value}>{checked ? '✓' : ''}</Text>
                </Pressable>;
              })}</View>}
            {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
            <View style={[styles.actions, editing === 'name' && styles.actionsRow]}>
              <View style={editing === 'name' ? styles.actionFlex : undefined}>
                <PrimaryButton tone="quiet" label={t('取消')} disabled={busy} onPress={() => { setEditing(null); setError(''); }} />
              </View>
              <View style={editing === 'name' ? styles.actionFlex : undefined}>
                <PrimaryButton label={busy ? t('保存中…') : t('保存更改')} disabled={busy || (editing === 'name' ? !name.trim() : !selected.length)} onPress={() => void save()} />
              </View>
            </View>
          </ScrollView> : (
          <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
            <View style={styles.card}>
              <Pressable accessibilityRole="button" accessibilityLabel={t('群组名称')} style={styles.row} onPress={() => edit('name')}>
                <Text style={[styles.rowName, styles.copy]}>{t('群组名称')}</Text>
                <Text style={styles.value} numberOfLines={1}>{thread?.name}</Text><ChevronIcon />
              </Pressable>
            </View>
            {(thread?.localGroup || thread?.nativeMembers?.length) ? <>
              <Text style={styles.label}>{t('派发模式')}</Text>
              <View style={styles.card}>
                <View style={styles.modeControl}>
                  <Segmented options={[{ id: 'auto' as const, label: t('自动圆桌') }, { id: 'manual' as const, label: t('手动 @派发') }]} value={groupMode} onChange={value => { setGroupMode(value); setEditingMode(true); }} />
                </View>
                <Text style={styles.modeHint}>{t(groupMode === 'auto' ? '自动圆桌说明' : '手动派发说明')}</Text>
                {editingMode ? <View style={styles.modeAction}>
                  <PrimaryButton tone="quiet" label={t('取消')} disabled={busy} onPress={() => { setEditingMode(false); setGroupMode(thread?.nativeGroupMode || 'auto'); setError(''); }} />
                  <PrimaryButton label={busy ? t('正在保存…') : t('保存群组模式')} disabled={busy || groupMode === (thread?.nativeGroupMode || 'auto')} onPress={() => void save()} />
                  {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
                </View> : null}
              </View>
            </> : null}

            <Text style={styles.label}>{t("成员")}</Text>
            <View style={styles.card}>
                {[
                  ...members.map(bot => {
                    const avatar = resolveBotAvatarProps(bot!);
                    return { id: bot!.id, name: bot!.name, shape: avatar.shape, color: avatar.color, provider: avatar.provider, accountId: avatar.accountId, avatarStyle: avatar.avatarStyle, meta: bot!.tag || bot!.role };
                  }),
                  ...(thread?.nativeMembers || []).map(agent => {
                    const avatar = resolveNativeBindingAvatar(agent, bots, botById);
                    return { id: agent.id, name: agent.name, shape: avatar.shape, color: avatar.color, provider: avatar.provider, accountId: avatar.accountId, avatarStyle: avatar.avatarStyle, meta: `${agent.provider === 'cue' ? 'Cue' : 'Muse'} · ${agent.accountName || agent.accountId}${nativeQuotaLabel(agent.quota) ? ` · ${nativeQuotaLabel(agent.quota)}` : ''}` };
                  }),
                ].map((bot, index) => (
                <Pressable
                  key={bot.id}
                  accessibilityRole="button"
                  disabled={memberIds.length <= 1}
                  style={[styles.row, index > 0 && styles.line]}
                  onPress={() =>
                    setPending({ kind: 'remove', id: bot.id, name: bot.name })
                  }
                >
                  <BotAvatar shape={bot.shape} color={bot.color} provider={bot.provider} accountId={bot.accountId} avatarStyle={bot.avatarStyle} size={26} ringColor={C.card} />
                  <View style={styles.copy}>
                    <Text style={styles.rowName}>{bot.name}</Text>
                    <Text style={styles.rowMeta}>
                      {bot.meta}
                    </Text>
                  </View>
                  <ChevronIcon />
                </Pressable>
              ))}
              <Pressable accessibilityRole="button" accessibilityLabel={t('添加成员')} style={[styles.row, styles.line]} onPress={() => edit('members')}>
                <Text style={[styles.rowName, styles.copy]}>{t('添加成员')}</Text><ChevronIcon />
              </Pressable>
              {museGroupAccounts.length >= 2 ? (
                <Pressable
                  testID="group-muse-interconnect-btn"
                  accessibilityRole="button"
                  accessibilityLabel={t('一键云端互连 Muse 成员')}
                  disabled={busy || interconnecting}
                  style={[styles.row, styles.line]}
                  onPress={() => void runGroupInterconnect()}
                >
                  <View style={styles.copy}>
                    <Text style={[styles.rowName, { color: C.blue }]}>
                      {interconnecting ? t('正在云端互连…') : t('一键云端互连 Muse 成员')}
                    </Text>
                    <Text style={styles.rowMeta}>
                      {interconnectNote || t('让群内 {0} 个 Muse 账号在云端建立原生点对点互连', { 0: String(museGroupAccounts.length) })}
                    </Text>
                  </View>
                  <ChevronIcon />
                </Pressable>
              ) : null}
            </View>
            {!editing && error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
            <Text style={styles.hint}>
              {t("每个成员独立回复，也可通过 @ 提及其他成员并交接任务。")}
            </Text>

            <Text style={styles.label}>{t("会话")}</Text>
            <View style={styles.card}>
              <Pressable accessibilityRole="button" accessibilityLabel={t('选择模型')} style={styles.row}
                onPress={() => { afterClose.current = 'model'; onClose(); }}>
                <View style={styles.copy}>
                  <Text style={styles.rowName}>{t("模型")}</Text>
                </View>
                <Text style={styles.value}>{t('成员')}</Text>
                <ChevronIcon />
              </Pressable>
              <View style={[styles.row, styles.line]}>
                <View style={styles.copy}>
                  <Text style={styles.rowName}>{t("会话数")}</Text>
                </View>
                <Text style={styles.value}>{members.length + (thread?.nativeMembers?.length || 0)} {t("个独立会话")}</Text>
              </View>
              {clearGroupMessages ? (
                <Pressable
                  testID="group-clear-messages-btn"
                  accessibilityRole="button"
                  accessibilityLabel={t('清空聊天记录')}
                  style={[styles.row, styles.line]}
                  onPress={() => setPending({ kind: 'clear' })}
                >
                  <View style={styles.copy}>
                    <Text style={[styles.rowName, { color: C.red }]}>{t("清空聊天记录")}</Text>
                  </View>
                  <ChevronIcon />
                </Pressable>
              ) : null}
            </View>

            <Pressable style={styles.danger} onPress={() => setPending({ kind: 'leave' })}>
              <Text style={styles.dangerText}>{t("退出群组")}</Text>
            </Pressable>
          </ScrollView>
          )}
        </>
    </Sheet>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  top: { alignItems: 'center', paddingTop: 14, paddingHorizontal: 16 },
  compactHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
    paddingBottom: 4,
    paddingHorizontal: 16,
  },
  compactTitle: { color: C.text, fontSize: 16, fontWeight: '700' },
  compactClose: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    backgroundColor: C.field2,
  },
  close: {
    position: 'absolute',
    top: 12,
    right: 14,
    width: 26,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 13,
    backgroundColor: C.field2,
  },
  name: { marginTop: 8, color: C.text, fontSize: 17, fontWeight: '600', letterSpacing: -0.3 },
  sub: { marginTop: 3, color: INK.quiet, fontSize: 10 },

  body: { flexShrink: 1 },
  bodyContent: { paddingTop: 12, paddingHorizontal: 10, paddingBottom: 20 },
  label: {
    paddingTop: 8,
    paddingHorizontal: 8,
    paddingBottom: 4,
    color: INK.label,
    fontSize: 8,
    fontWeight: '600',
    letterSpacing: 1.04,
    textTransform: 'uppercase',
  },
  card: { overflow: 'hidden', borderRadius: 11, backgroundColor: C.card },
  row: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 7, paddingHorizontal: 10 },
  line: { borderTopWidth: 1, borderTopColor: C.hairline },
  copy: { flex: 1 },
  rowName: { color: C.text, fontSize: 12, fontWeight: '500' },
  rowMeta: { color: INK.quiet, fontSize: 9 },
  value: { color: INK.quiet, fontSize: 11 },
  hint: { marginTop: 7, color: INK.quiet, fontSize: 10, lineHeight: 14 },
  modeControl: { padding: 8 },
  modeHint: { color: INK.quiet, fontSize: 10, lineHeight: 14, paddingHorizontal: 10 },
  modeAction: { padding: 8 },
  input: {
    color: C.text,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.strongBorder,
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    minHeight: 46,
  },
  actions: { marginTop: 12, gap: 8 },
  actionsRow: { flexDirection: 'row', gap: 10 },
  actionFlex: { flex: 1 },
  error: { color: C.red, fontSize: 11, lineHeight: 16, marginTop: 8 },
  danger: {
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
    borderRadius: 11,
    backgroundColor: C.card,
  },
  dangerText: { color: C.red, fontSize: 12, fontWeight: '500' },

}));
