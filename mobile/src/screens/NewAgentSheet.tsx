import { t, useTranslation } from "../i18n";
import { useEffect, useRef, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import {
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Sheet } from '../components/Sheet';
import { Bloub } from '../components/Bloub';
import { BotAvatar, GroupAvatar } from '../components/BotAvatar';
import { ImeTextInput } from '../components/ImeTextInput';
import { PlatformIconTile, PlatformTagPill } from '../components/PlatformIcons';
import { resolveBotAvatarProps, resolveNativeBindingAvatar } from '../utils/groupAvatar';
import { BackIcon, ChevronIcon, CloseIcon } from '../components/Icons';
import { ModelList } from '../components/ModelList';
import { ServerModelPicker } from '../components/ServerModelPicker';
import type { ModelRef } from '../modelSelection';
import { COLORS, DEFAULT_MODEL, SHAPES } from '../data';
import type { BloubShape } from '../bloubFrames';
import { useStore } from '../store';
import { useAppNavigation, type RootStackParamList } from '../nav';
import { themedStyles } from '../theme';
import { hasNativeSession, nativeQuotaLabel, readNativeGroupCandidates, readNativePickerAgents, type NativeBinding } from '../nativeAgents';
import { departmentAccent, readDepartments, sameDepartmentName } from '../departments';
import { interconnectMuseGroupAccounts, type MuseGroupInterconnectProgress, type MuseGroupInterconnectSummary, type MuseTrustPreset } from '../museConnections';

/**
 * The create sheet. A bot keeps its own memory, its own session, and the
 * face picked here; a group brings a few of them into one conversation,
 * each with its session untouched.
 */
export function NewAgentSheet({
  visible,
  onClose,
  onCreated,
  onReopen,
}: {
  visible: boolean;
  onClose: () => void;
  onCreated?: (threadId: string) => void;
  onReopen?: () => void;
}) {
  const { styles, C, INK, scheme } = useStyles();
  useTranslation();
  const navigation = useAppNavigation();
  const screenFocused = useIsFocused();
  const { bots, prefs, connection, modelOptions, modelPicks, addBot, addGroup } = useStore();
  const online = connection.status === 'connected';
  const window = useWindowDimensions();
  const [tab, setTab] = useState<'bot' | 'group' | 'native'>('bot');
  const [name, setName] = useState('Atlas');
  const [shape, setShape] = useState<BloubShape>('capsule');
  const [color, setColor] = useState(COLORS[0]);
  const [section, setSection] = useState('');
  const [model, setModel] = useState(prefs.defaultModel);
  const [selectedModel, setSelectedModel] = useState<ModelRef | null>(null);
  const [pickingModel, setPickingModel] = useState(false);
  const [members, setMembers] = useState<string[]>([]);
  const [nativeAgents, setNativeAgents] = useState<NativeBinding[]>([]);
  const [nativeGroupBots, setNativeGroupBots] = useState<NativeBinding[]>([]);
  const [departmentOptions, setDepartmentOptions] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [musePreset, setMusePreset] = useState<MuseTrustPreset>('collaborator');
  const [museInterconnecting, setMuseInterconnecting] = useState(false);
  const [museProgress, setMuseProgress] = useState<MuseGroupInterconnectProgress | null>(null);
  const [museSummary, setMuseSummary] = useState<MuseGroupInterconnectSummary | null>(null);
  const [museInterconnectError, setMuseInterconnectError] = useState('');
  const museInterconnectingRef = useRef(false);
  const [previewReaction, setPreviewReaction] = useState(0);
  const creating = useRef(false);
  const pendingNativeRoute = useRef<
    | { screen: 'NativeAccounts'; params: RootStackParamList['NativeAccounts'] }
    | { screen: 'CueAgents'; params: RootStackParamList['CueAgents'] }
    | { screen: 'MuseAgents'; params: RootStackParamList['MuseAgents'] }
    | { screen: 'Chat'; params: RootStackParamList['Chat'] }
    | null
  >(null);
  const waitingForNativeLoginReturn = useRef(false);
  const nativeLoginScreenBlurred = useRef(false);
  const memberSource = useRef<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const hermesBots = bots.filter(bot => !bot.nativeBinding);
  useEffect(() => {
    if (!visible) { memberSource.current = null; return; }
    const source = connection.url || '';
    if (memberSource.current !== source && hermesBots.length) {
      memberSource.current = source;
      setMembers(hermesBots.slice(0, 20).map(bot => bot.id));
    } else {
      setMembers(current => current.filter(id => hermesBots.some(bot => bot.id === id) || nativeGroupBots.some(bot => bot.id === id)));
    }
  }, [visible, bots, nativeGroupBots, connection.url]);
  useEffect(() => {
    if (!visible || !screenFocused) return;
    let current = true;
    void readNativePickerAgents().then(rows => { if (current) setNativeAgents(rows); }).catch(() => { if (current) setNativeAgents([]); });
    void readNativeGroupCandidates().then(rows => { if (current) setNativeGroupBots(rows); }).catch(() => { if (current) setNativeGroupBots([]); });
    void readDepartments(bots).then(rows => { if (current) setDepartmentOptions(rows); }).catch(() => { if (current) setDepartmentOptions([]); });
    return () => { current = false; };
  }, [bots, visible, screenFocused]);

  useEffect(() => {
    if (!waitingForNativeLoginReturn.current) return;
    if (!screenFocused) {
      nativeLoginScreenBlurred.current = true;
      return;
    }
    if (!nativeLoginScreenBlurred.current) return;
    waitingForNativeLoginReturn.current = false;
    nativeLoginScreenBlurred.current = false;
    onReopen?.();
  }, [screenFocused, onReopen]);

  function openNativeAccount(params?: RootStackParamList['NativeAccounts'], threadId?: string) {
    pendingNativeRoute.current = threadId ? { screen: 'Chat', params: { threadId } } : { screen: 'NativeAccounts', params };
    waitingForNativeLoginReturn.current = !threadId;
    onClose();
  }

  function openDirectPlatformLogin(provider: 'cue' | 'muse') {
    pendingNativeRoute.current = provider === 'cue'
      ? { screen: 'CueAgents', params: { addAccount: true, loginMethod: 'web' } }
      : { screen: 'MuseAgents', params: { addAccount: true, loginMethod: 'web' } };
    waitingForNativeLoginReturn.current = true;
    onClose();
  }

  function finishPendingNativeRoute() {
    const destination = pendingNativeRoute.current;
    if (!destination) return;
    pendingNativeRoute.current = null;
    if (destination.screen === 'Chat') navigation.navigate('Chat', destination.params);
    else if (destination.screen === 'CueAgents') navigation.navigate('CueAgents', destination.params);
    else if (destination.screen === 'MuseAgents') navigation.navigate('MuseAgents', destination.params);
    else navigation.navigate('NativeAccounts', destination.params);
  }

  useEffect(() => {
    if (!visible) {
      setSelectedModel(null);
      setModel(prefs.defaultModel);
      setSection('');
      setError('');
      setMuseProgress(null);
      setMuseSummary(null);
      setMuseInterconnectError('');
    }
  }, [visible, prefs.defaultModel]);

  const selectedHermes = members.filter(id => hermesBots.some(bot => bot.id === id));
  const selectedNative = nativeGroupBots.filter(bot => members.includes(bot.id));
  const selectedMuseAccounts = (() => {
    const seen = new Set<string>();
    const out: Array<{ accountId: string; name: string }> = [];
    for (const agent of selectedNative) {
      if (agent.provider !== 'muse' || !agent.accountId || seen.has(agent.accountId)) continue;
      seen.add(agent.accountId);
      out.push({ accountId: agent.accountId, name: agent.name || agent.accountName || agent.accountId });
    }
    return out;
  })();
  const ready = tab !== 'native' && name.trim().length > 0 && (tab !== 'group' || selectedHermes.length + selectedNative.length > 1);

  async function runMuseInterconnect() {
    if (museInterconnectingRef.current || selectedMuseAccounts.length < 2) return;
    museInterconnectingRef.current = true;
    setMuseInterconnecting(true);
    setMuseSummary(null);
    setMuseInterconnectError('');
    setMuseProgress({ completed: 0, total: (selectedMuseAccounts.length * (selectedMuseAccounts.length - 1)) / 2, currentLabel: '', status: 'running' });
    try {
      const result = await interconnectMuseGroupAccounts(selectedMuseAccounts, {
        preset: musePreset,
        onProgress: progress => { if (mounted.current) setMuseProgress(progress); },
      });
      if (mounted.current) setMuseSummary(result);
    } catch (e) {
      if (mounted.current) setMuseInterconnectError(e instanceof Error ? e.message : t('云端互连失败，请重试。'));
    } finally {
      museInterconnectingRef.current = false;
      if (mounted.current) setMuseInterconnecting(false);
    }
  }

  async function create() {
    if (!ready || creating.current) return;
    creating.current = true; setBusy(true); setError('');
    try {
      const id = tab === 'group'
        ? await addGroup({
            name,
            members: selectedHermes,
            nativeMembers: selectedNative,
            model,
          })
        : await addBot({ name, shape, color, model, section: section.trim(), selectedModel });
      if (!mounted.current) return;
      onClose(); onCreated?.(id); setTab('bot');
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : t('操作失败，请重试。'));
    } finally {
      creating.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <Sheet
      visible={visible}
      avoidKeyboard
      onClose={() => { if (!creating.current) onClose(); }}
      onDismiss={finishPendingNativeRoute}
    >
      <View style={styles.head}>
        <View style={styles.headCopy}>
          <Text style={styles.title}>{pickingModel ? t("模型") : t("新建智能体")}</Text>
          <Text style={styles.sub}>
            {pickingModel
              ? t("仅用于当前会话，智能体的记忆保持不变。")
              : tab === 'group'
                ? t("让多个智能体加入同一会话。")
              : tab === 'native' ? t("一个账号对应一个 Bot；账号中心负责授权和 Bot 外观，群组负责跨平台任务交接。") : t("创建智能体，或将多个智能体组成群组。")}
          </Text>
        </View>
        <Pressable
          style={styles.close}
          disabled={busy}
          onPress={() => (pickingModel ? setPickingModel(false) : onClose())}
          accessibilityLabel={pickingModel ? t("返回") : t("关闭")}
        >
          {pickingModel ? <BackIcon size={15} color={INK.quiet} /> : <CloseIcon />}
        </Pressable>
      </View>

      {pickingModel ? (
        <View style={[styles.picker, { height: Math.round(window.height * 0.45) }]}>
          {online ? (
            <ServerModelPicker
              botId={bots.find((bot) => bot.primary)?.id || 'default'}
              draftPick={selectedModel}
              onDraftPick={setSelectedModel}
              onPicked={() => setPickingModel(false)}
            />
          ) : (
            <ModelList
              selected={model}
              onPick={(picked) => {
                setModel(picked);
                setPickingModel(false);
              }}
            />
          )}
        </View>
      ) : (
        <>
          <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} keyboardShouldPersistTaps="handled">
            <View style={styles.segmented}>
              {(['bot', 'native', 'group'] as const).map((entry) => (
                <Pressable
                  key={entry}
                  disabled={busy}
                  style={[styles.segment, tab === entry && styles.segmentActive]}
                  onPress={() => setTab(entry)}
                >
                  <Text style={[styles.segmentText, tab === entry && styles.segmentTextActive]}>
                    {entry === 'bot' ? t("智能体") : entry === 'native' ? t("原生账号") : t("群组")}
                  </Text>
                </Pressable>
              ))}
            </View>

            {tab === 'native' ? <View style={styles.section}>
              <Text style={styles.label}>{t('独立直连平台')}</Text>
              <View style={styles.platformGrid}>
                <Pressable testID="quick-login-cue" disabled={busy} style={({ pressed }) => [styles.platformCard, pressed && { opacity: 0.72 }]} onPress={() => openDirectPlatformLogin('cue')}>
                  <View style={styles.platformCardTop}>
                    <PlatformIconTile kind="cue" size={38} ringColor={C.cardRaised} />
                    <PlatformTagPill kind="cue" label={t('Safari · 隔离')} />
                  </View>
                  <Text style={styles.platformTitle}>Cue (Manus)</Text>
                  <Text style={styles.platformSub} numberOfLines={1}>{t('直连登录或导入凭据')}</Text>
                </Pressable>
                <Pressable testID="quick-login-muse" disabled={busy} style={({ pressed }) => [styles.platformCard, pressed && { opacity: 0.72 }]} onPress={() => openDirectPlatformLogin('muse')}>
                  <View style={styles.platformCardTop}>
                    <PlatformIconTile kind="muse" size={38} ringColor={C.cardRaised} />
                    <PlatformTagPill kind="muse" label={t('Noise · 独立')} />
                  </View>
                  <Text style={styles.platformTitle}>Meta Muse</Text>
                  <Text style={styles.platformSub} numberOfLines={1}>{t('隔离分区原生直连')}</Text>
                </Pressable>
              </View>
              <Text style={[styles.label, { marginTop: 12 }]}>{t('Cue / Muse 账号 Bot')}</Text>
              <View style={styles.card}>
                <Pressable testID="open-native-account-center" disabled={busy} style={({ pressed }) => [styles.row, pressed && { opacity: 0.72 }]} onPress={() => openNativeAccount()}>
                  <View style={styles.rowCopy}><Text style={styles.rowName}>{t('打开 Cue / Muse 账号中心')}</Text><Text style={styles.rowMeta}>{t('一个账号只对应一个 Bot；名称、头像和会话在账号中心管理')}</Text></View>
                  <ChevronIcon />
                </Pressable>
              </View>
              <View style={styles.card}>
                {nativeAgents.length === 0 ? <Text style={[styles.hint, { padding: 10, marginTop: 0 }]}>{t('请在账号中心登录账号并创建 Bot。已创建且有真实会话的账号 Bot 可在群组成员中选择。')}</Text> : nativeAgents.map((agent, index) => {
                  const bot = nativeGroupBots.find(row => row.id === agent.id);
                  const canCreate = hasNativeSession(agent);
                  return <Pressable key={agent.id} accessibilityRole="button" disabled={busy || !bot && !canCreate} testID={`native-account-bot-${agent.id}`} accessibilityLabel={bot ? bot.name : agent.accountName || agent.name} onPress={() => bot ? openNativeAccount(undefined, `bot:${bot.id}`) : openNativeAccount({ provider: agent.provider, accountId: agent.accountId })} style={({ pressed }) => [styles.row, index > 0 && styles.rowLine, { opacity: !bot && !canCreate ? 0.5 : pressed ? 0.72 : 1 }]}>
                  <PlatformIconTile kind={agent.provider} size={32} status={bot ? 'online' : undefined} ringColor={C.cardRaised} />
                  <View style={styles.rowCopy}><Text style={styles.rowName}>{bot ? bot.name : agent.accountName || agent.name}{agent.provider === 'cue' && agent.isPrimary ? ` · ${t('主 Bot')}` : ''}{bot ? ` · ${t('已绑定')}` : ''}</Text><Text style={styles.rowMeta}>{agent.provider === 'cue' ? 'Cue' : 'Muse'} · {agent.accountEmail || (bot ? agent.name : canCreate ? t('已登录，可创建 Bot') : t('暂无可用会话'))}{nativeQuotaLabel(agent.quota) ? ` · ${nativeQuotaLabel(agent.quota)}` : ''}</Text></View>
                  <ChevronIcon />
                  </Pressable>;
                })}
              </View>
            </View> : null}
            {tab === 'bot' ? (
              <View style={styles.botHero}>
                <Pressable
                  onPress={() => setPreviewReaction((n) => n + 1)}
                  accessibilityRole="button"
                  accessibilityLabel={name.trim() || t("智能体")}
                  hitSlop={8}
                  style={({ pressed }) => [styles.botHeroStage, pressed && { transform: [{ scale: 0.94 }], opacity: 0.88 }]}
                >
                  <Bloub shape={shape} color={color} size={74} animated reactionKey={previewReaction} />
                </Pressable>
                <ImeTextInput keyboardAppearance={scheme}
                  value={name}
                  editable={!busy}
                  onChangeText={setName}
                  style={styles.heroNameInput}
                  placeholder={t("名称")}
                  placeholderTextColor={INK.quiet}
                  autoCorrect={false}
                  returnKeyType="done"
                />
                <View style={styles.presetRow}>
                  {([
                    { name: t('总助'), shape: 'cercle' as BloubShape, color: '#111315', dept: t('工作') },
                    { name: t('研究助理'), shape: 'galet' as BloubShape, color: '#f97316', dept: t('研究组') },
                    { name: t('代码助手'), shape: 'hexagone' as BloubShape, color: '#3f6fd1', dept: t('开发组') },
                    { name: t('写作编辑'), shape: 'nuage' as BloubShape, color: '#e152b0', dept: t('日常') },
                    { name: t('日程管家'), shape: 'goutte' as BloubShape, color: '#2fbfa0', dept: t('工作') },
                  ]).map(preset => {
                    const activePreset = name.trim() === preset.name && shape === preset.shape && color === preset.color;
                    return (
                    <Pressable
                      key={preset.name}
                      disabled={busy}
                      accessibilityRole="button"
                      accessibilityState={{ selected: activePreset }}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        setName(preset.name);
                        setShape(preset.shape);
                        setColor(preset.color);
                        if (!section.trim()) setSection(preset.dept);
                        setPreviewReaction(n => n + 1);
                      }}
                      style={({ pressed }) => [
                        styles.presetChip,
                        activePreset && { backgroundColor: `${preset.color}20`, borderColor: preset.color },
                        pressed && { opacity: 0.72 },
                      ]}
                    >
                      <View style={[styles.departmentChipDot, { backgroundColor: preset.color }]} />
                      <Text style={[styles.presetChipText, activePreset && { color: C.text, fontWeight: '700' }]}>{preset.name}</Text>
                    </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : tab === 'group' ? (
              <View style={styles.preview}>
                <Pressable
                  onPress={() => setPreviewReaction((n) => n + 1)}
                  accessibilityRole="button"
                  accessibilityLabel={name.trim() || t("智能体")}
                  hitSlop={8}
                >
                  <GroupAvatar
                    members={
                      members.length > 0
                        ? members
                            .map(memberId => {
                              const hb = hermesBots.find(item => item.id === memberId);
                              if (hb) return resolveBotAvatarProps(hb);
                              const nb = nativeGroupBots.find(item => item.id === memberId);
                              if (nb) return resolveNativeBindingAvatar(nb, bots);
                              return null;
                            })
                            .filter((item): item is NonNullable<typeof item> => Boolean(item))
                        : [{ shape, color }]
                    }
                    size={56}
                    ringColor={C.sheet}
                  />
                </Pressable>
                <View style={styles.nameField}>
                  <Text style={styles.fieldLabel}>{t("群组名称")}</Text>
                  <ImeTextInput keyboardAppearance={scheme}
                    value={name}
                    editable={!busy}
                    onChangeText={setName}
                    style={styles.fieldValue}
                    placeholder={t("名称")}
                    placeholderTextColor={INK.quiet}
                    autoCorrect={false}
                    returnKeyType="done"
                  />
                </View>
              </View>
            ) : null}

            {tab === 'bot' ? <View style={styles.section}>
              <Text style={styles.label}>{t('部门 / 分组')}</Text>
              <ImeTextInput keyboardAppearance={scheme}
                value={section}
                editable={!busy}
                onChangeText={setSection}
                style={styles.fieldValue}
                placeholder={t('输入新部门，或填写已有部门名称')}
                placeholderTextColor={INK.quiet}
                autoCorrect={false}
                returnKeyType="done"
              />
              {departmentOptions.length > 0 ? (
                <View style={styles.departmentChips}>
                  {departmentOptions.map(dept => {
                    const active = sameDepartmentName(section, dept);
                    const accent = departmentAccent(dept);
                    return (
                      <Pressable
                        key={dept}
                        disabled={busy}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => setSection(active ? '' : dept)}
                        style={({ pressed }) => [
                          styles.departmentChip,
                          active && { backgroundColor: `${accent}20`, borderColor: accent },
                          pressed && { opacity: 0.72 },
                        ]}
                      >
                        <View style={[styles.departmentChipDot, { backgroundColor: accent }]} />
                        <Text style={[styles.departmentChipText, active && { color: accent, fontWeight: '700' }]}>
                          {dept}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
            </View> : null}
            <Text style={styles.hint}>
              {tab === 'bot'
                ? online ? t("将在 {0} 上创建“{1}”的 Hermes 配置。", {"0": prefs.host, "1": name.trim() || t("智能体")}) : t('当前未连接服务器，仅创建演示智能体。')
                : tab === 'native' ? t('账号 Bot 使用该账号自己的会话；不调用平台模型 API，可在普通群组中与其他成员协作。')
                : t("每个成员独立回复，也可通过 @ 提及其他成员并交接任务。")}
            </Text>

            {tab === 'bot' ? (
              <>
                <View style={styles.section}>
                  <Text style={styles.label}>{t("形状")}</Text>
                  <View style={styles.shapeGrid}>
                    {SHAPES.map((option) => (
                      <Pressable
                        key={option.id}
                        style={[styles.shapeOption, shape === option.id && styles.shapeActive]}
                        onPress={() => {
                          void Haptics.selectionAsync().catch(() => undefined);
                          setShape(option.id);
                        }}
                        accessibilityLabel={t(option.label)}
                      >
                        <Bloub shape={option.id} color={color} size={28} animated={false} />
                      </Pressable>
                    ))}
                  </View>
                </View>

                <View style={styles.section}>
                  <Text style={styles.label}>{t("颜色")}</Text>
                  <View style={styles.colorGrid}>
                    {COLORS.map((dot) => (
                      <Pressable
                        key={dot}
                        onPress={() => {
                          void Haptics.selectionAsync().catch(() => undefined);
                          setColor(dot);
                        }}
                        style={[
                          styles.dot,
                          { backgroundColor: dot, borderColor: dot === '#111315' ? C.strongBorder : C.border },
                          color === dot && styles.dotActive,
                        ]}
                        accessibilityLabel={t("颜色 {0}", {"0": dot})}
                      />
                    ))}
                  </View>
                </View>
              </>
            ) : (
              <View style={styles.section}>
                <Text style={styles.label}>{t("成员")}</Text>
                <View style={styles.card}>
                  {[...hermesBots.map(bot => ({ kind: 'hermes' as const, bot })), ...nativeGroupBots.map(agent => ({ kind: 'native' as const, agent }))].map((entry, index) => {
                    const bot = entry.kind === 'hermes' ? entry.bot : undefined;
                    const agent = entry.kind === 'native' ? entry.agent : undefined;
                    const id = bot?.id || agent?.id || '';
                    const on = members.includes(id);
                    return (
                      <Pressable
                        key={id}
                        disabled={busy || (!on && members.length >= 20)}
                        style={[styles.row, index > 0 && styles.rowLine]}
                        onPress={() =>
                          setMembers((current) =>
                            current.includes(id)
                              ? current.filter((memberId) => memberId !== id)
                              : [...current, id],
                          )
                        }
                      >
                        {agent ? (() => {
                          const avatar = resolveNativeBindingAvatar(agent, bots);
                          return (
                            <BotAvatar
                              shape={avatar.shape}
                              color={avatar.color}
                              provider={avatar.provider}
                              accountId={avatar.accountId}
                              avatarStyle={avatar.avatarStyle}
                              size={28}
                              animated={false}
                              ringColor={C.cardRaised}
                            />
                          );
                        })() : (() => {
                          const avatar = bot ? resolveBotAvatarProps(bot) : { shape, color };
                          return (
                            <BotAvatar
                              shape={avatar.shape}
                              color={avatar.color}
                              size={26}
                              animated={false}
                              ringColor={C.cardRaised}
                            />
                          );
                        })()}
                        <View style={styles.rowCopy}>
                          <Text style={styles.rowName}>{bot?.name || agent?.name}</Text>
                          <Text style={styles.rowMeta} numberOfLines={1}>{agent ? `${agent.provider === 'cue' ? 'Cue' : 'Muse'} · ${agent.accountName || agent.accountId}${nativeQuotaLabel(agent.quota) ? ` · ${nativeQuotaLabel(agent.quota)}` : ''}` : modelPicks?.[id]?.model || modelOptions[id]?.current || t('跟随服务器')}</Text>
                        </View>
                        <View style={[styles.check, on && styles.checkOn]}>
                          {on ? <Text style={styles.checkMark}>✓</Text> : null}
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}

            {tab === 'group' && selectedMuseAccounts.length >= 2 ? (
              <View style={styles.section} testID="group-create-muse-interconnect-card">
                <View style={styles.card}>
                  <View style={styles.museInterconnectBody}>
                    <Text style={styles.museInterconnectTitle}>{t('Muse 成员云端互联（可选）')}</Text>
                    <Text style={styles.museInterconnectHint}>
                      {t('默认群聊由手机本地编排，不依赖云端互连也能用；云端互连用于 Muse 之间共享 Space 与云端直连协作。')}
                    </Text>
                    <View style={styles.musePresetRow}>
                      <Text style={styles.musePresetLabel}>{t('信任等级')}</Text>
                      {(['collaborator', 'trusted'] as const).map(option => {
                        const active = musePreset === option;
                        return (
                          <Pressable
                            key={option}
                            testID={`group-muse-preset-${option}`}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                            disabled={museInterconnecting}
                            style={[styles.musePresetChip, active && styles.musePresetChipActive]}
                            onPress={() => setMusePreset(option)}
                          >
                            <Text style={[styles.musePresetChipText, active && styles.musePresetChipTextActive]}>
                              {option === 'collaborator' ? t('协作') : t('信任')}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    <Pressable
                      testID="group-create-muse-interconnect-btn"
                      accessibilityRole="button"
                      accessibilityLabel={t('一键云端互连')}
                      disabled={museInterconnecting}
                      style={({ pressed }) => [styles.museInterconnectBtn, museInterconnecting && styles.museInterconnectBtnOff, pressed && !museInterconnecting && { opacity: 0.78 }]}
                      onPress={() => void runMuseInterconnect()}
                    >
                      <Text style={styles.museInterconnectBtnText}>
                        {museInterconnecting ? t('正在云端互连…') : t('一键云端互连')}
                      </Text>
                    </Pressable>
                    {museInterconnecting ? (
                      <View style={styles.museProgressBox}>
                        <Text style={styles.museProgressText}>
                          {t('已完成 {0}/{1}', { 0: String(museProgress?.completed ?? 0), 1: String(museProgress?.total ?? 0) })}
                        </Text>
                        {museProgress?.currentLabel ? (
                          <Text style={styles.museProgressCurrent}>
                            {t('当前配对：{0}', { 0: museProgress.currentLabel })}
                          </Text>
                        ) : null}
                      </View>
                    ) : null}
                    {!museInterconnecting && museSummary ? (
                      <View style={styles.museProgressBox}>
                        <Text style={styles.museSummaryText}>
                          {t('成功 {0} 对、已在互联 {1} 对、待确认 SAS {2} 对、失败 {3} 对', {
                            0: String(museSummary.paired),
                            1: String(museSummary.alreadyPaired),
                            2: String(museSummary.pending),
                            3: String(museSummary.errors.length),
                          })}
                        </Text>
                        {museSummary.pending > 0 ? (
                          <Text style={styles.museInterconnectHint}>
                            {t('有 {0} 对待确认安全码，可稍后在「Muse 工作台 → 互联」确认安全码。', { 0: String(museSummary.pending) })}
                          </Text>
                        ) : null}
                      </View>
                    ) : null}
                    {museInterconnectError ? (
                      <Text style={styles.museInterconnectError}>{museInterconnectError}</Text>
                    ) : null}
                  </View>
                </View>
              </View>
            ) : null}

            {tab === 'bot' ? <View style={styles.section}>
              <Text style={styles.label}>{t("模型")}</Text>
              <View style={styles.card}>
                <Pressable style={styles.row} onPress={() => setPickingModel(true)}>
                  <View style={styles.rowCopy}>
                    <Text style={styles.rowName}>
                      {online
                        ? selectedModel?.model || modelOptions[bots.find((bot) => bot.primary)?.id || 'default']?.current || t('跟随服务器')
                        : model || DEFAULT_MODEL}
                    </Text>
                    <Text style={styles.rowMeta}>{online ? t('从服务器可用模型中选择') : t('演示模型')}</Text>
                  </View>
                  <ChevronIcon />
                </Pressable>
              </View>
            </View> : null}

            <Text style={styles.hint}>
              {t("每个智能体都有独立的记忆、会话和你选择的外观。")}
            </Text>
          </ScrollView>

          <View style={styles.foot}>
            {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
            <Pressable
              style={[styles.primary, (!ready || busy) && styles.primaryOff]}
              onPress={() => void create()}
              disabled={!ready || busy}
            >
              <Text style={styles.primaryText}>{busy ? t('正在处理…') : tab === 'group' ? t("创建群组") : t("创建智能体")}</Text>
            </Pressable>
          </View>
        </>
      )}
    </Sheet>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  head: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, paddingTop: 12, paddingHorizontal: 16 },
  headCopy: { flex: 1 },
  title: { color: C.text, fontSize: 17, fontWeight: '600', letterSpacing: -0.3 },
  sub: { marginTop: 3, color: INK.quiet, fontSize: 11, lineHeight: 15 },
  close: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center', borderRadius: 13, backgroundColor: C.field2 },

  body: { flexShrink: 1 },
  picker: { flexShrink: 1 },
  bodyContent: { paddingTop: 12, paddingHorizontal: 16, paddingBottom: 8 },

  segmented: { flexDirection: 'row', gap: 2, padding: 2, borderRadius: 9, backgroundColor: C.field },
  segment: { flex: 1, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 7 },
  segmentActive: { backgroundColor: C.field2 },
  segmentText: { color: INK.quiet, fontSize: 12, fontWeight: '500' },
  segmentTextActive: { color: C.text },

  preview: { flexDirection: 'row', alignItems: 'center', gap: 13, marginTop: 14 },
  nameField: { flex: 1 },
  fieldLabel: { color: INK.quiet, fontSize: 9, fontWeight: '500' },
  fieldValue: {
    minHeight: 42,
    marginTop: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    backgroundColor: C.card,
    color: C.text,
    fontSize: 15,
    fontWeight: '500',
  },
  hint: { marginTop: 7, color: INK.quiet, fontSize: 10, lineHeight: 14 },

  section: { marginTop: 14 },
  departmentChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  departmentChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  departmentChipDot: { width: 6, height: 6, borderRadius: 3 },
  departmentChipText: { color: C.text2, fontSize: 11.5, fontWeight: '500' },
  rowUnavailable: { opacity: 0.55 },
  label: { marginBottom: 7, color: INK.quiet, fontSize: 9, fontWeight: '600', letterSpacing: 0.9, textTransform: 'uppercase' },
  botHero: { alignItems: 'center', gap: 10, paddingTop: 4, paddingBottom: 4 },
  botHeroStage: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  heroNameInput: {
    width: '100%',
    height: 44,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.line,
    color: C.text,
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6 },
  presetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  presetChipText: { color: C.text2, fontSize: 11.5, fontWeight: '500' },
  shapeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  shapeOption: { width: '23%', height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: C.card, borderWidth: 1, borderColor: 'transparent' },
  shapeActive: { backgroundColor: C.field2, borderWidth: 1.5, borderColor: C.strongBorder },
  colorGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingVertical: 2 },
  dot: { width: 26, height: 26, borderRadius: 13, borderWidth: 1, borderColor: C.border },
  dotActive: { borderWidth: 2.5, borderColor: C.paper, transform: [{ scale: 1.12 }] },

  card: { overflow: 'hidden', borderRadius: 13, backgroundColor: C.cardRaised, borderWidth: 1, borderColor: C.line },
  museInterconnectBody: { padding: 12, gap: 8 },
  museInterconnectTitle: { color: C.text, fontSize: 13, fontWeight: '600' },
  museInterconnectHint: { color: INK.quiet, fontSize: 11, lineHeight: 16 },
  musePresetRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  musePresetLabel: { color: INK.quiet, fontSize: 11, marginRight: 4 },
  musePresetChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  musePresetChipActive: { backgroundColor: C.field2, borderColor: C.strongBorder },
  musePresetChipText: { color: C.text2, fontSize: 11.5, fontWeight: '500' },
  musePresetChipTextActive: { color: C.text, fontWeight: '600' },
  museInterconnectBtn: {
    minHeight: 38,
    marginTop: 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: C.paper,
    borderWidth: 1,
    borderColor: C.paper,
  },
  museInterconnectBtnOff: { opacity: 0.55 },
  museInterconnectBtnText: { color: INK.onPaper, fontSize: 12.5, fontWeight: '600' },
  museProgressBox: { paddingTop: 4, gap: 3 },
  museProgressText: { color: C.blue, fontSize: 11.5, fontWeight: '600' },
  museProgressCurrent: { color: INK.quiet, fontSize: 11 },
  museSummaryText: { color: C.text, fontSize: 11.5, fontWeight: '500', lineHeight: 16 },
  museInterconnectError: { color: C.red, fontSize: 11, lineHeight: 15 },
  platformGrid: { flexDirection: 'row', gap: 9 },
  platformCard: {
    flex: 1,
    padding: 12,
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    gap: 7,
    shadowColor: '#0f172a',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  platformCardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  platformEmblem: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  platformLetter: { fontSize: 15, fontWeight: '800' },
  platformTag: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 99 },
  platformTagText: { fontSize: 9, fontWeight: '700' },
  platformTitle: { color: C.text, fontSize: 13, fontWeight: '700' },
  platformSub: { color: INK.quiet, fontSize: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 7, paddingHorizontal: 10 },
  rowLine: { borderTopWidth: 1, borderTopColor: C.hairline },
  rowCopy: { flex: 1 },
  rowName: { color: C.text, fontSize: 12, fontWeight: '500' },
  rowMeta: { color: INK.quiet, fontSize: 9 },
  check: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: C.strongBorder },
  checkOn: { backgroundColor: C.paper, borderColor: C.paper },
  checkMark: { color: INK.onPaper, fontSize: 11, fontWeight: '700' },

  foot: { paddingTop: 12, paddingHorizontal: 16, paddingBottom: 10 },
  error: { color: C.red, fontSize: 11, lineHeight: 16, marginBottom: 8 },
  primary: { height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 999, backgroundColor: C.paper },
  primaryOff: { opacity: 0.4 },
  primaryText: { color: INK.onPaper, fontSize: 14, fontWeight: '600' },
}));
