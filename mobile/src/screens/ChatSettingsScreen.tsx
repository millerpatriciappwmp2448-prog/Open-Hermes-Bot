import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  KeyboardAvoidingView,
  LayoutAnimation,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BotAvatar } from '../components/BotAvatar';
import { DescriptionEditor, JobsPage } from '../components/BotAutomation';
import { ImeTextInput } from '../components/ImeTextInput';
import {
  BackIcon,
  BellIcon,
  CheckIcon,
  ChevronIcon,
  ExportIcon,
  MonitorIcon,
  PinIcon,
  StarIcon,
} from '../components/Icons';
import { PlatformIconTile, PlatformTagPill } from '../components/PlatformIcons';
import { Sheet } from '../components/Sheet';
import { ThemeBackdrop } from '../components/ThemeBackdrop';
import { ConfirmBlock, Row, SheetHeader } from '../components/UI';
import { BotSheet } from './BotSheet';
import { ChatMediaSearchSheet } from '../components/ChatMediaSearchSheet';
import {
  departmentAccent,
  normalizeDepartmentName,
  readDepartments,
  sameDepartmentName,
} from '../departments';
import { t, useTranslation } from '../i18n';
import { nativeQuotaLabel, nativeQuotaRemainingPercent } from '../nativeAgents';
import type { RootStackParamList } from '../nav';
import { useStore } from '../store';
import { themedStyles } from '../theme';
import { notificationAccess, type NotificationAccess } from '../notificationDevice';

type Props = NativeStackScreenProps<RootStackParamList, 'ChatSettings'>;

/** The real reason a switch could not be saved, without technical noise. */
function saveError(error: unknown): string {
  const code = (error as { code?: string } | null)?.code;
  if (code === 'not_found') return t('服务器上的桥接服务版本过旧，请更新后重试。');
  const message = error instanceof Error ? error.message.trim() : '';
  return message ? t('设置未保存：{0}', { '0': message }) : t('设置未保存，请重试。');
}

function animateLayout() {
  if (Platform.OS !== 'web' && LayoutAnimation?.configureNext && LayoutAnimation?.Presets?.easeInEaseOut) {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
  }
}

export function ChatSettingsScreen({ route, navigation }: Props) {
  useTranslation();
  const { styles, C, INK, scheme } = useStyles();
  const insets = useSafeAreaInsets();
  const store = useStore();
  const {
    threadById,
    botById,
    messages,
    togglePin,
    clearThread,
    removeBot,
    connection,
    updateBot,
    setBotPermissions,
    autoTagBot,
    chatPreferences,
    saveChatPreferences,
    listNativeBotTargets,
    refreshNativeBotTargets,
    setNativeBotTarget,
    createNativeBotSession,
    deleteNativeBotSession,
  } = store;
  const bots = store.bots ?? [];

  const [tagDraft, setTagDraft] = useState<string | null>(null);
  const [tagBusy, setTagBusy] = useState(false);
  const [tagError, setTagError] = useState('');
  const [savingPermissions, setSavingPermissions] = useState(false);
  const [permissionsError, setPermissionsError] = useState('');
  const [savingPreferences, setSavingPreferences] = useState(false);
  const [preferencesError, setPreferencesError] = useState('');
  const [access, setAccess] = useState<NotificationAccess>('undetermined');
  const [requesting, setRequesting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [jobsOpen, setJobsOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [editBotOpen, setEditBotOpen] = useState(false);
  const [mediaSearchOpen, setMediaSearchOpen] = useState(false);
  const [deptPickerOpen, setDeptPickerOpen] = useState(false);
  const [departmentChoices, setDepartmentChoices] = useState<string[]>([]);
  const [assigningDept, setAssigningDept] = useState(false);
  const [avatarReaction, setAvatarReaction] = useState(0);
  const [targets, setTargets] = useState<Array<{ id: string; name: string; sessionId: string; isPrimary?: boolean; description?: string }>>([]);
  const [targetBusy, setTargetBusy] = useState(false);
  const [targetError, setTargetError] = useState('');
  const [confirming, setConfirming] = useState<'clear' | 'delete' | null>(null);
  const afterDismiss = useRef<'back' | 'home' | null>(null);
  const [exportError, setExportError] = useState('');

  const thread = threadById(route.params.threadId);
  const bot = thread ? botById(thread.botId) : undefined;
  const nativeBinding = bot?.nativeBinding;
  const nativeBot = Boolean(nativeBinding);
  const serverBot = Boolean(thread?.id.startsWith('bot:') && !nativeBot);
  // Usable as soon as this phone is paired; a failed write reports its own error.
  const online = connection.status === 'connected' || Boolean(connection.device && connection.url);
  const unreachable = connection.status === 'error' && !connection.device;
  const closeConfirm = () => { if (!deleting) { setConfirming(null); setDeleteError(''); } };
  const tapbacks = thread ? chatPreferences[thread.botId]?.tapbacks !== false : true;
  const notifications = thread ? chatPreferences[thread.botId]?.notifications !== false : true;
  const readAloud = thread ? chatPreferences[thread.botId]?.readAloud === true : false;
  const crossSpace = bot?.permissions?.crossSpace === true;
  const manageCreated = bot?.permissions?.manageCreated === true;
  const coordinator = bot?.permissions?.coordinator === true;
  const tagValue = tagDraft ?? bot?.tag ?? thread?.tag ?? '';
  const currentDepartment = normalizeDepartmentName(bot?.section || thread?.section || '');
  const isPrimaryBot = Boolean(bot?.primary || nativeBinding?.isPrimary);
  const messageCount = thread ? (messages[thread.id]?.length ?? 0) : 0;

  useEffect(() => {
    let mounted = true;
    const update = () => { void notificationAccess().then(value => { if (mounted) setAccess(value); }); };
    update();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') update(); });
    return () => { mounted = false; subscription.remove(); };
  }, []);

  useEffect(() => {
    if (!deptPickerOpen) return;
    let active = true;
    void readDepartments(bots)
      .then(list => { if (active) setDepartmentChoices(list); })
      .catch(() => { if (active) setDepartmentChoices([]); });
    return () => { active = false; };
  }, [bots, deptPickerOpen]);

  useEffect(() => {
    if (!bot?.id || !nativeBinding || typeof listNativeBotTargets !== 'function') {
      setTargets([]);
      return;
    }
    let active = true;
    void listNativeBotTargets(bot.id)
      .then(list => { if (active) setTargets(list); })
      .catch(() => { if (active) setTargets([]); });
    return () => { active = false; };
  }, [bot?.id, nativeBinding?.sessionId, listNativeBotTargets]);

  async function saveTag() {
    if (!thread || tagDraft === null || tagBusy) return;
    const wanted = tagDraft.trim().slice(0, 24);
    if (wanted === (bot?.tag ?? thread.tag ?? '')) { setTagDraft(null); return; }
    setTagBusy(true); setTagError('');
    try { await updateBot(thread.botId, { tag: wanted }); setTagDraft(null); }
    catch { setTagError(t('设置未保存，请重试。')); }
    finally { setTagBusy(false); }
  }

  async function generateTag() {
    if (!thread || tagBusy) return;
    setTagBusy(true); setTagError('');
    try { await autoTagBot(thread.botId); setTagDraft(null); }
    catch (error) { setTagError(error instanceof Error && error.message ? error.message : t('操作失败，请重试。')); }
    finally { setTagBusy(false); }
  }

  async function assignDepartment(section: string) {
    if (!thread || thread.kind !== 'bot' || assigningDept) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setAssigningDept(true);
    try {
      await updateBot(thread.botId, { section });
      setDeptPickerOpen(false);
    } catch (error) {
      Alert.alert(error instanceof Error ? error.message : t('部门分配失败，请重试。'));
    } finally {
      setAssigningDept(false);
    }
  }

  async function refreshTargets() {
    if (!bot || !nativeBinding || targetBusy || typeof refreshNativeBotTargets !== 'function') return;
    setTargetBusy(true); setTargetError('');
    try {
      await refreshNativeBotTargets(bot.id);
      if (typeof listNativeBotTargets === 'function') {
        setTargets(await listNativeBotTargets(bot.id));
      }
    } catch (error) {
      setTargetError(error instanceof Error ? error.message : t('无法刷新账号会话。'));
    } finally {
      setTargetBusy(false);
    }
  }

  async function selectNativeTarget(targetId: string) {
    if (!bot || !nativeBinding || targetBusy || targetId === nativeBinding.agentId || typeof setNativeBotTarget !== 'function') return;
    void Haptics.selectionAsync().catch(() => undefined);
    setTargetBusy(true); setTargetError('');
    try {
      await setNativeBotTarget(bot.id, targetId);
    } catch (error) {
      setTargetError(error instanceof Error ? error.message : t('无法切换账号会话。'));
    } finally {
      setTargetBusy(false);
    }
  }

  async function createMuseSideSession() {
    if (!bot || nativeBinding?.provider !== 'muse' || targetBusy || typeof createNativeBotSession !== 'function') return;
    void Haptics.selectionAsync().catch(() => undefined);
    setTargetBusy(true); setTargetError('');
    try {
      await createNativeBotSession(bot.id);
      if (typeof listNativeBotTargets === 'function') {
        setTargets(await listNativeBotTargets(bot.id));
      }
    } catch (error) {
      setTargetError(error instanceof Error ? error.message : t('无法创建 Muse 分会话。'));
    } finally {
      setTargetBusy(false);
    }
  }

  function confirmDeleteMuseSideSession(target: { id: string; name: string }) {
    if (!bot || nativeBinding?.provider !== 'muse' || targetBusy || typeof deleteNativeBotSession !== 'function') return;
    Alert.alert(
      t('删除 Muse 分会话'),
      t('确定删除分会话「{0}」吗？该分会话在 Muse 云端的聊天记录也会被移除。', { '0': target.name }),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('删除'),
          style: 'destructive',
          onPress: () => {
            setTargetBusy(true); setTargetError('');
            void deleteNativeBotSession(bot.id, target.id)
              .then(() => typeof listNativeBotTargets === 'function' ? listNativeBotTargets(bot.id).then(setTargets) : undefined)
              .catch(error => setTargetError(error instanceof Error ? error.message : t('无法删除 Muse 分会话。')))
              .finally(() => setTargetBusy(false));
          },
        },
      ],
    );
  }

  async function changePermission(key: 'crossSpace' | 'manageCreated' | 'coordinator', value: boolean) {
    if (!thread || savingPermissions) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setSavingPermissions(true); setPermissionsError('');
    try { await setBotPermissions(thread.botId, { [key]: value }); }
    catch (error) { setPermissionsError(saveError(error)); }
    finally { setSavingPermissions(false); }
  }

  async function changePin() {
    if (!thread || savingPreferences) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setSavingPreferences(true);
    setPreferencesError('');
    try { await togglePin(thread.id); }
    catch (error) { setPreferencesError(saveError(error)); }
    finally { setSavingPreferences(false); }
  }

  async function changePreference(key: 'tapbacks' | 'notifications' | 'readAloud', value: boolean) {
    if (!thread || savingPreferences) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setSavingPreferences(true);
    setPreferencesError('');
    try {
      await saveChatPreferences(thread.botId, { [key]: value });
      if (key === 'notifications' && value && access === 'undetermined') {
        void allowNotifications();
      }
    }
    catch (error) { setPreferencesError(saveError(error)); }
    finally { setSavingPreferences(false); }
  }

  async function allowNotifications() {
    if (requesting) return;
    setRequesting(true);
    try {
      if (access === 'denied') await Linking.openSettings();
      else setAccess(await notificationAccess(true));
    } catch { setAccess('unavailable'); }
    finally { setRequesting(false); }
  }

  async function exportChat() {
    if (!thread) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setExportError('');
    const transcript = (messages[thread.id] ?? []).map(message => {
      const name = message.from === 'user' ? t('我') : botById(message.from)?.name ?? thread.name;
      return `${name}\n${message.text || message.attachment?.name || t('语音消息')}`;
    }).join('\n\n');
    try { await Share.share({ title: thread.name, message: `${thread.name}\n\n${transcript}` }); }
    catch { setExportError(t('无法导出，请重试。')); }
  }

  const platformLabel = nativeBot
    ? (nativeBinding?.provider === 'cue' ? t('Cue 原生账号') : t('Muse 原生账号'))
    : serverBot ? t('Hermes 服务器') : t('演示模式');

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <ThemeBackdrop />
        <View style={styles.nav}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('返回')}
            onPress={() => navigation.goBack()}
            style={({ pressed }) => [styles.navButton, pressed && styles.navPressed]}
          >
            <BackIcon size={17} color={C.text} />
          </Pressable>
          <Text accessibilityRole="header" style={styles.title}>{t('聊天设置')}</Text>
          <View style={styles.navSpacer} />
        </View>

        {!thread ? <Text style={styles.missing}>{t('此会话已不存在')}</Text> : (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets
            keyboardDismissMode="interactive"
            contentContainerStyle={[styles.body, { paddingBottom: Math.max(insets.bottom, 28) }]}
          >
            {/* Grok Bot Centered Hero */}
            <View style={styles.hero}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={thread.name}
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
                  setAvatarReaction(n => n + 1);
                }}
                style={({ pressed }) => [styles.heroPedestal, pressed && styles.heroPedestalPressed]}
              >
                <BotAvatar
                  shape={bot?.shape}
                  color={bot?.color ?? C.green}
                  provider={nativeBinding?.provider}
                  accountId={nativeBinding?.accountId}
                  avatarStyle={bot?.avatarStyle || nativeBinding?.avatarStyle || (nativeBinding?.provider === 'muse' ? 'muse-live' : undefined)}
                  size={66}
                  animated
                  reactionKey={avatarReaction}
                  ringColor={C.cardRaised}
                />
                {isPrimaryBot ? (
                  <View style={styles.heroStarBadge}>
                    <StarIcon size={10} color="#ffffff" />
                  </View>
                ) : null}
              </Pressable>

              <Text style={styles.heroName} numberOfLines={2}>{thread.name}</Text>

              <View style={styles.heroPills}>
                <View style={styles.heroPill}>
                  <Text style={styles.heroPillText}>{platformLabel}</Text>
                </View>
                {currentDepartment ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('所属部门')}
                    onPress={() => setDeptPickerOpen(true)}
                    style={({ pressed }) => [
                      styles.heroPill,
                      { backgroundColor: `${departmentAccent(currentDepartment)}1a` },
                      pressed && styles.pressed,
                    ]}
                  >
                    <View style={[styles.deptDot, { backgroundColor: departmentAccent(currentDepartment) }]} />
                    <Text style={[styles.heroPillText, { color: departmentAccent(currentDepartment), fontWeight: '600' }]}>
                      {currentDepartment}
                    </Text>
                  </Pressable>
                ) : null}
                {isPrimaryBot ? (
                  <View style={[styles.heroPill, styles.heroPrimaryPill]}>
                    <StarIcon size={9} color="#d97706" />
                    <Text style={[styles.heroPillText, styles.heroPrimaryText]}>{t('主智能体')}</Text>
                  </View>
                ) : null}
              </View>

              {thread.kind === 'bot' ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('编辑形象与资料')}
                  onPress={() => setEditBotOpen(true)}
                  style={({ pressed }) => [styles.editProfileBtn, pressed && styles.navPressed]}
                >
                  <Text style={styles.editProfileText}>{t('编辑形象与资料')}</Text>
                </Pressable>
              ) : null}
            </View>

            {/* Quick Action Bar */}
            <View style={styles.quickGrid}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={thread.pinned ? t('取消置顶') : t('置顶会话')}
                disabled={savingPreferences}
                onPress={() => void changePin()}
                style={({ pressed }) => [
                  styles.quickTile,
                  thread.pinned && styles.quickTileActive,
                  pressed && styles.navPressed,
                ]}
              >
                <PinIcon size={17} color={thread.pinned ? C.blue : C.text} />
                <Text numberOfLines={1} style={[styles.quickLabel, thread.pinned && styles.quickLabelActive]}>
                  {thread.pinned ? t('已置顶') : t('置顶')}
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={notifications ? t('静音通知') : t('开启通知')}
                disabled={savingPreferences || (serverBot && !online)}
                onPress={() => void changePreference('notifications', !notifications)}
                style={({ pressed }) => [
                  styles.quickTile,
                  notifications && styles.quickTileActive,
                  pressed && styles.navPressed,
                ]}
              >
                <BellIcon size={17} color={notifications ? C.green : C.text2} />
                <Text numberOfLines={1} style={[styles.quickLabel, !notifications && styles.quickLabelMuted]}>
                  {notifications ? t('通知') : t('已静音')}
                </Text>
              </Pressable>

              {thread.kind === 'bot' ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={nativeBinding?.provider === 'muse' ? t('Muse 云端主机控制台') : t('查看远程电脑画面')}
                  onPress={() => navigation.navigate('ComputerViewer', { threadId: thread.id })}
                  style={({ pressed }) => [styles.quickTile, pressed && styles.navPressed]}
                >
                  <MonitorIcon size={17} color={C.text} />
                  <Text numberOfLines={1} style={styles.quickLabel}>
                    {nativeBinding?.provider === 'muse' ? t('云端工作台') : t('远程画面')}
                  </Text>
                </Pressable>
              ) : null}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('导出对话记录')}
                onPress={() => void exportChat()}
                style={({ pressed }) => [styles.quickTile, pressed && styles.navPressed]}
              >
                <ExportIcon size={17} color={C.text} />
                <Text numberOfLines={1} style={styles.quickLabel}>{t('导出')}</Text>
              </Pressable>
            </View>

            {exportError ? <Text accessibilityRole="alert" style={styles.dangerSmall}>{exportError}</Text> : null}
            {serverBot && unreachable ? (
              <Text accessibilityRole="alert" style={styles.offlineNote}>{t('无法连接服务器')}</Text>
            ) : null}

            {/* Native Account & Quota Card (Cue / Muse only) */}
            {nativeBinding ? (
              <View style={styles.section}>
                <Text style={styles.label}>{t('账号会话')}</Text>
                <View style={styles.nativeCard}>
                  <View style={styles.nativeTop}>
                    {nativeBinding.provider === 'muse' && (bot?.avatarStyle || nativeBinding.avatarStyle) !== 'bloub' ? (
                      <BotAvatar
                        shape={bot?.shape}
                        color={bot?.color ?? '#2563eb'}
                        provider="muse"
                        accountId={nativeBinding.accountId}
                        avatarStyle="muse-live"
                        size={40}
                        animated
                        ringColor={C.cardRaised}
                      />
                    ) : (
                      <PlatformIconTile kind={nativeBinding.provider} size={40} status="online" ringColor={C.cardRaised} />
                    )}
                    <View style={styles.flex}>
                      <View style={styles.nativeTitleRow}>
                        <Text numberOfLines={1} style={styles.nativeTitle}>
                          {nativeBinding.accountName && nativeBinding.accountName !== 'Cue' && nativeBinding.accountName !== 'Muse'
                            ? nativeBinding.accountName
                            : (nativeBinding.provider === 'cue' ? 'Cue (Manus)' : 'Meta Muse')}
                        </Text>
                        <PlatformTagPill kind={nativeBinding.provider} label={nativeBinding.provider === 'cue' ? 'Cue' : 'Muse'} />
                      </View>
                      <Text numberOfLines={1} style={styles.meta}>
                        {nativeBinding.accountEmail || (nativeBinding.provider === 'cue' ? 'cue.im' : 'muse.ai')}
                        {nativeQuotaLabel(nativeBinding.quota)
                          ? ` · ${nativeQuotaLabel(nativeBinding.quota)}`
                          : ` · ${t('额度暂未同步')}`}
                      </Text>
                    </View>
                  </View>

                  {(() => {
                    const pct = nativeQuotaRemainingPercent(nativeBinding.quota);
                    if (pct == null) return null;
                    return (
                      <View style={styles.quotaTrack}>
                        <View
                          style={[
                            styles.quotaFill,
                            {
                              width: `${Math.max(4, pct)}%`,
                              backgroundColor: pct < 15 ? C.red : nativeBinding.provider === 'cue' ? '#2563eb' : '#1d4ed8',
                            },
                          ]}
                        />
                      </View>
                    );
                  })()}
                  {nativeBinding.quota?.detail ? (
                    <Text style={styles.metaHint}>{nativeBinding.quota.detail}</Text>
                  ) : null}

                  {targets.length > 0 ? (
                    <View style={styles.nativeTargetList}>
                      <Text style={styles.nativeSubLabel}>{t('当前会话')}</Text>
                      {targets.map(target => {
                        const activeTarget = target.id === nativeBinding.agentId;
                        return (
                          <View key={target.id} style={styles.nativeTargetWrap}>
                            <Pressable
                              disabled={targetBusy}
                              onPress={() => void selectNativeTarget(target.id)}
                              style={({ pressed }) => [
                                styles.nativeTargetRow,
                                activeTarget && styles.nativeTargetRowActive,
                                pressed && styles.pressed,
                              ]}
                            >
                              <View style={[styles.nativeTargetDot, activeTarget && styles.nativeTargetDotActive]} />
                              <Text numberOfLines={1} style={[styles.nativeTargetName, activeTarget && styles.nativeTargetNameActive]}>
                                {target.name}
                              </Text>
                              {activeTarget ? <CheckIcon size={14} color={C.green} /> : null}
                            </Pressable>
                            {nativeBinding.provider === 'muse' && targets.length > 1 ? (
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t('删除分会话')}
                                disabled={targetBusy}
                                onPress={() => confirmDeleteMuseSideSession(target)}
                                style={({ pressed }) => [styles.nativeTargetDeleteBtn, pressed && styles.pressed]}
                              >
                                <Text style={styles.nativeTargetDeleteText}>×</Text>
                              </Pressable>
                            ) : null}
                          </View>
                        );
                      })}
                    </View>
                  ) : null}

                  {nativeBinding.provider === 'muse' ? (
                    <Pressable
                      testID="chat-settings-new-muse-session"
                      accessibilityRole="button"
                      disabled={targetBusy}
                      onPress={() => void createMuseSideSession()}
                      style={({ pressed }) => [styles.newMuseSessionBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.newMuseSessionText}>
                        {targetBusy ? t('正在创建…') : `+ ${t('新建 Muse 分会话')}`}
                      </Text>
                    </Pressable>
                  ) : null}

                  <View style={styles.nativeFooter}>
                    <Pressable
                      accessibilityRole="button"
                      disabled={targetBusy}
                      onPress={() => void refreshTargets()}
                      style={({ pressed }) => [styles.nativeFooterBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.link}>{targetBusy ? t('正在刷新…') : t('刷新会话与额度')}</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => navigation.navigate('NativeAccounts')}
                      style={({ pressed }) => [styles.nativeFooterBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.nativeFooterLink}>{t('管理原生账号')}</Text>
                    </Pressable>
                  </View>
                  {targetError ? <Text accessibilityRole="alert" style={styles.dangerSmall}>{targetError}</Text> : null}
                </View>
              </View>
            ) : null}

            {/* Promoted Core Capabilities & Model Card */}
            {thread.kind === 'bot' ? (
              <View style={styles.section}>
                <Text style={styles.label}>{t('能力与工作区')}</Text>
                <View style={styles.card}>
                  {!nativeBot ? (
                    <>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('选择模型')}
                        onPress={() => navigation.navigate('ChatModel', { threadId: thread.id })}
                        style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                      >
                        <Text style={styles.rowText}>{t('模型')}</Text>
                        <Text style={styles.rowValue} numberOfLines={1}>
                          {thread.threadModel || t('跟随服务器')}
                        </Text>
                        <ChevronIcon size={12} color={C.text2} />
                      </Pressable>
                      <View style={styles.divider} />
                    </>
                  ) : null}

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('所属部门')}
                    onPress={() => setDeptPickerOpen(true)}
                    style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                  >
                    <Text style={styles.rowText}>{t('所属部门')}</Text>
                    <View style={styles.deptValueWrap}>
                      {currentDepartment ? (
                        <View style={[styles.deptDot, { backgroundColor: departmentAccent(currentDepartment) }]} />
                      ) : null}
                      <Text style={styles.rowValue} numberOfLines={1}>
                        {currentDepartment || t('未分配部门')}
                      </Text>
                    </View>
                    <ChevronIcon size={12} color={C.text2} />
                  </Pressable>

                  <View style={styles.divider} />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('查找聊天记录与媒体')}
                    onPress={() => {
                      void Haptics.selectionAsync?.().catch(() => undefined);
                      setMediaSearchOpen(true);
                    }}
                    style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                  >
                    <Text style={[styles.rowText, styles.flex]}>{t('查找聊天记录与媒体')}</Text>
                    <Text style={styles.rowValue}>{t('{0} 条', { '0': messageCount })}</Text>
                    <ChevronIcon size={12} color={C.text2} />
                  </Pressable>

                  <View style={styles.divider} />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={nativeBinding?.provider === 'muse' ? t('Muse 云端主机与文件') : t('远程电脑画面')}
                    onPress={() => navigation.navigate('ComputerViewer', { threadId: thread.id })}
                    style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                  >
                    <Text style={[styles.rowText, styles.flex]}>
                      {nativeBinding?.provider === 'muse' ? t('Muse 云端主机与文件') : t('远程电脑画面')}
                    </Text>
                    <ChevronIcon size={12} color={C.text2} />
                  </Pressable>

                  {!nativeBot ? (
                    <>
                      <View style={styles.divider} />
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('工具与插件')}
                        onPress={() => navigation.navigate('Tools', { botId: thread.botId })}
                        style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                      >
                        <Text style={[styles.rowText, styles.flex]}>{t('工具与插件')}</Text>
                        <ChevronIcon size={12} color={C.text2} />
                      </Pressable>
                    </>
                  ) : null}

                  {!nativeBot || nativeBinding?.provider === 'muse' ? (
                    <>
                      <View style={styles.divider} />
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('查看定时任务')}
                        accessibilityState={{ expanded: jobsOpen, disabled: serverBot && !online }}
                        disabled={serverBot && !online}
                        onPress={() => {
                          if (serverBot || nativeBinding?.provider === 'muse') {
                            animateLayout();
                            setJobsOpen(value => !value);
                          } else {
                            navigation.navigate('Connection');
                          }
                        }}
                        style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                      >
                        <Text style={[styles.rowText, styles.flex]}>{t('任务与运行记录')}</Text>
                        <View style={jobsOpen ? styles.expanded : undefined}>
                          <ChevronIcon size={12} color={C.text2} />
                        </View>
                      </Pressable>
                    </>
                  ) : nativeBinding?.provider === 'cue' ? (
                    <>
                      <View style={styles.divider} />
                      <View style={styles.row}>
                        <Text style={[styles.rowText, styles.flex]}>{t('定时任务')}</Text>
                        <Text style={styles.rowValue}>{t('云端运行 · 结果回传聊天')}</Text>
                      </View>
                    </>
                  ) : null}
                </View>

                {((!nativeBot && online) || nativeBinding?.provider === 'muse') && jobsOpen ? (
                  <JobsPage
                    key={thread.botId}
                    botId={thread.botId}
                    onOpenRun={run => navigation.navigate('SessionTranscript', { botId: thread.botId, sessionId: run.id, title: run.title })}
                    embedded
                  />
                ) : null}
              </View>
            ) : null}

            {/* Unified Preferences Card */}
            <View style={styles.section}>
              <Text style={styles.label}>{t('对话偏好')}</Text>
              <View style={styles.card}>
                {serverBot ? (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('会话记录')}
                      disabled={!online}
                      onPress={() => navigation.navigate('SessionHistory', { botId: thread.botId })}
                      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                    >
                      <Text style={[styles.rowText, styles.flex]}>{t('会话记录')}</Text>
                      {messageCount > 0 ? (
                        <Text style={styles.rowValue}>{t('{0} 条消息', { '0': messageCount })}</Text>
                      ) : null}
                      <ChevronIcon size={12} color={C.text2} />
                    </Pressable>
                    <View style={styles.divider} />
                  </>
                ) : null}

                <View style={styles.row}>
                  <Text style={[styles.rowText, styles.flex]}>{t('已置顶')}</Text>
                  <Switch
                    accessibilityLabel={t('已置顶')}
                    value={Boolean(thread.pinned)}
                    disabled={savingPreferences}
                    onValueChange={() => void changePin()}
                    trackColor={{ false: C.field2, true: C.green }}
                    ios_backgroundColor={C.field2}
                  />
                </View>

                <View style={styles.divider} />
                <View style={styles.row}>
                  <Text style={[styles.rowText, styles.flex]}>{t('朗读回复')}</Text>
                  <Switch
                    accessibilityLabel={t('朗读回复')}
                    value={readAloud}
                    disabled={savingPreferences || (serverBot && !online)}
                    onValueChange={value => void changePreference('readAloud', value)}
                    trackColor={{ false: C.field2, true: C.green }}
                    ios_backgroundColor={C.field2}
                  />
                </View>

                <View style={styles.divider} />
                <View style={styles.row}>
                  <Text style={[styles.rowText, styles.flex]}>{t('表情回应')}</Text>
                  <Switch
                    accessibilityLabel={t('表情回应')}
                    value={tapbacks}
                    disabled={savingPreferences || (serverBot && !online)}
                    onValueChange={value => void changePreference('tapbacks', value)}
                    trackColor={{ false: C.field2, true: C.green }}
                    ios_backgroundColor={C.field2}
                  />
                </View>

                <View style={styles.divider} />
                <View style={styles.row}>
                  <Text style={[styles.rowText, styles.flex]}>{t('通知')}</Text>
                  <Switch
                    accessibilityLabel={t('通知')}
                    value={notifications}
                    disabled={savingPreferences || (serverBot && !online)}
                    onValueChange={value => void changePreference('notifications', value)}
                    trackColor={{ false: C.field2, true: C.green }}
                    ios_backgroundColor={C.field2}
                  />
                </View>
              </View>

              {notifications && access !== 'allowed' ? (
                <View style={styles.notificationAccess}>
                  <Text style={[styles.meta, styles.flex]}>
                    {access === 'denied'
                      ? t('系统通知已关闭')
                      : access === 'unsupported'
                        ? t('请在手机上授权通知')
                        : access === 'unavailable'
                          ? t('无法读取通知权限')
                          : t('尚未授权系统通知')}
                  </Text>
                  {access !== 'unsupported' ? (
                    <Pressable accessibilityRole="button" disabled={requesting} onPress={() => void allowNotifications()} hitSlop={8}>
                      <Text style={styles.link}>{access === 'denied' ? t('打开系统设置') : t('允许通知')}</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
              {preferencesError ? <Text accessibilityRole="alert" style={styles.dangerSmall}>{preferencesError}</Text> : null}
            </View>

            {/* Role Persona Section (Tag + Hermes-only SOUL.md Description) */}
            {thread.kind === 'bot' ? (
              <View style={styles.section}>
                <Text style={styles.label}>{t('角色设定')}</Text>
                <View style={styles.card}>
                  <View style={styles.row}>
                    <ImeTextInput
                      value={tagValue}
                      onChangeText={setTagDraft}
                      onBlur={() => void saveTag()}
                      onSubmitEditing={() => void saveTag()}
                      returnKeyType="done"
                      editable={!tagBusy && (!serverBot || online)}
                      placeholder={t('添加标签')}
                      placeholderTextColor={C.text2}
                      keyboardAppearance={scheme}
                      accessibilityLabel={t('标签')}
                      style={[styles.rowText, styles.flex, styles.input]}
                    />
                    {!nativeBot ? (
                      <Pressable
                        accessibilityRole="button"
                        disabled={tagBusy || !serverBot || !online}
                        onPress={() => void generateTag()}
                        hitSlop={8}
                        style={({ pressed }) => [styles.tagPillBtn, pressed && styles.pressed]}
                      >
                        <Text style={[styles.link, (tagBusy || !serverBot || !online) && styles.meta]}>
                          {tagBusy ? t('生成中…') : t('自动生成')}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
                {tagError ? <Text accessibilityRole="alert" style={styles.dangerSmall}>{tagError}</Text> : null}
                {!nativeBot ? (
                  <View style={styles.descriptionWrap}>
                    <Text style={styles.subLabel}>{t('描述')}</Text>
                    <DescriptionEditor key={thread.botId} botId={thread.botId} embedded />
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* Collapsible Advanced Permissions */}
            <View style={styles.section}>
              <View style={styles.card}>
                <Pressable
                  testID="chat-settings-advanced-toggle"
                  accessibilityRole="button"
                  accessibilityLabel={t('高级')}
                  accessibilityState={{ expanded: advancedOpen }}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    animateLayout();
                    setAdvancedOpen(value => !value);
                  }}
                  style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                >
                  <Text style={[styles.rowText, styles.flex]}>{t('高级')}</Text>
                  <View style={advancedOpen ? styles.expanded : undefined}>
                    <ChevronIcon size={12} color={C.text2} />
                  </View>
                </Pressable>

                {advancedOpen && thread.kind === 'bot' ? (
                  <>
                    <View style={styles.divider} />
                    <View style={styles.row}>
                      <Text style={[styles.rowText, styles.flex]}>{t('允许跨空间智能体通信')}</Text>
                      <Switch
                        accessibilityLabel={t('允许跨空间智能体通信')}
                        value={crossSpace}
                        disabled={savingPermissions || (!nativeBot && (!serverBot || !online))}
                        onValueChange={value => void changePermission('crossSpace', value)}
                        trackColor={{ false: C.field2, true: C.green }}
                        ios_backgroundColor={C.field2}
                      />
                    </View>
                    {!nativeBot ? (
                      <>
                        <View style={styles.divider} />
                        <View style={styles.row}>
                          <Text style={[styles.rowText, styles.flex]}>{t('管理它创建的智能体')}</Text>
                          <Switch
                            accessibilityLabel={t('管理它创建的智能体')}
                            value={manageCreated}
                            disabled={savingPermissions || !serverBot || !online}
                            onValueChange={value => void changePermission('manageCreated', value)}
                            trackColor={{ false: C.field2, true: C.green }}
                            ios_backgroundColor={C.field2}
                          />
                        </View>
                        {!bot?.capabilities?.includes('codex-supervisor') ? (
                          <>
                            <View style={styles.divider} />
                            <View style={styles.row}>
                              <Text style={[styles.rowText, styles.flex]}>{t('设为总协调机器人（最高权限）')}</Text>
                              <Switch
                                testID="coordinator-permission-switch"
                                accessibilityLabel={t('设为总协调机器人（最高权限）')}
                                value={coordinator}
                                disabled={savingPermissions || !serverBot || !online}
                                onValueChange={value => void changePermission('coordinator', value)}
                                trackColor={{ false: C.field2, true: C.green }}
                                ios_backgroundColor={C.field2}
                              />
                            </View>
                          </>
                        ) : null}
                      </>
                    ) : null}
                  </>
                ) : null}
              </View>
              {advancedOpen && thread.kind === 'bot' ? (
                permissionsError ? (
                  <Text accessibilityRole="alert" style={styles.dangerSmall}>{permissionsError}</Text>
                ) : (
                  <Text style={styles.metaHint}>
                    {nativeBot
                      ? t('开启后，连接 Hermes 时可自动响应 Hermes 跨空间消息，并支持在对话内 @Hermes名称 跨空间呼叫。')
                      : !bot?.capabilities?.includes('codex-supervisor')
                        ? t('总协调机器人拥有跨空间调度与管理除主智能体外所有机器人的最高权限，在群聊未 @ 指定成员时由其统筹拆解与汇总（全局唯一）。')
                        : t('新对话生效')}
                  </Text>
                )
              ) : null}
            </View>

            {/* Isolated Danger Zone */}
            <View style={styles.section}>
              <Text style={styles.label}>{t('危险操作')}</Text>
              <View style={[styles.card, styles.dangerCard]}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setConfirming('clear')}
                  style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                >
                  <Text style={[styles.rowText, styles.danger]}>{t('清除对话')}</Text>
                </Pressable>
                {thread.kind === 'bot' ? (
                  <>
                    <View style={styles.divider} />
                    <Pressable
                      accessibilityRole="button"
                      disabled={Boolean(bot?.primary) || (serverBot && !online)}
                      onPress={() => { setDeleteError(''); setConfirming('delete'); }}
                      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                    >
                      <Text style={[styles.rowText, bot?.primary ? styles.meta : styles.danger]}>
                        {bot?.primary ? t('主智能体不能删除。') : t('删除智能体')}
                      </Text>
                    </Pressable>
                  </>
                ) : null}
              </View>
            </View>
          </ScrollView>
        )}
      </View>

      {/* Edit Profile & Appearance Sheet */}
      {thread?.kind === 'bot' ? (
        <BotSheet
          visible={editBotOpen}
          onClose={() => setEditBotOpen(false)}
          botId={thread.botId}
          onOpen={() => setEditBotOpen(false)}
          onDeleted={() => navigation.popToTop()}
        />
      ) : null}

      {/* Department Picker Sheet */}
      <Sheet visible={deptPickerOpen} onClose={() => { if (!assigningDept) setDeptPickerOpen(false); }}>
        <SheetHeader
          title={t('调整部门')}
          sub={thread?.name}
          onClose={() => { if (!assigningDept) setDeptPickerOpen(false); }}
        />
        <View style={styles.sheetBody}>
          <View style={styles.card}>
            {[{ id: '', label: t('未分配部门') }, ...departmentChoices.map(name => ({ id: name, label: name }))].map((choice, idx) => {
              const selected = choice.id ? sameDepartmentName(currentDepartment, choice.id) : !currentDepartment;
              const accent = choice.id ? departmentAccent(choice.id) : '';
              return (
                <View key={choice.id || 'unassigned'}>
                  {idx > 0 ? <View style={styles.divider} /> : null}
                  <Pressable
                    disabled={assigningDept || selected}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => void assignDepartment(choice.id)}
                    style={({ pressed }) => [styles.row, pressed && !selected && styles.rowPressed]}
                  >
                    <View
                      style={[
                        styles.deptDot,
                        choice.id ? { backgroundColor: accent } : { backgroundColor: INK.quiet, opacity: 0.45 },
                      ]}
                    />
                    <Text style={[styles.rowText, styles.flex, selected && styles.deptSelectedText]}>
                      {choice.label}
                    </Text>
                    {selected ? <CheckIcon size={15} color={choice.id ? accent : C.text} /> : null}
                  </Pressable>
                </View>
              );
            })}
            <View style={styles.divider} />
            <Row
              name={t('管理部门…')}
              onPress={() => {
                setDeptPickerOpen(false);
                navigation.navigate('Departments');
              }}
            />
          </View>
        </View>
      </Sheet>

      {thread ? (
        <ChatMediaSearchSheet
          visible={mediaSearchOpen}
          onClose={() => setMediaSearchOpen(false)}
          threadName={thread.name}
          messages={messages[thread.id] ?? []}
        />
      ) : null}

      {/* Clear / Delete Confirmation Sheet */}
      <Sheet
        visible={confirming !== null}
        onClose={closeConfirm}
        onDismiss={() => {
          const destination = afterDismiss.current;
          afterDismiss.current = null;
          if (destination === 'back') navigation.goBack();
          if (destination === 'home') navigation.popToTop();
        }}
      >
        {thread ? (
          <ConfirmBlock
            title={confirming === 'clear' ? t('清空此会话？') : t('删除此智能体？')}
            message={confirming === 'clear'
              ? t('将删除该会话，智能体及其记忆仍会保留。')
              : nativeBot
                ? t('将移除该原生智能体及其本地绑定，不会退出你的平台账号。')
                : serverBot
                  ? t('将移除该智能体及其会话，服务器会保留配置备份。其他智能体不受影响。')
                  : t('将移除该演示智能体及其会话。')}
            confirmLabel={confirming === 'clear' ? t('清空') : t('删除')}
            onCancel={closeConfirm}
            busy={deleting}
            error={deleteError}
            onConfirm={() => {
              if (deleting) return;
              setDeleting(true); setDeleteError('');
              const clearing = confirming === 'clear';
              void (clearing ? clearThread(thread.id) : removeBot(thread.botId))
                .then(() => { afterDismiss.current = clearing ? 'back' : 'home'; setConfirming(null); })
                .catch(error => setDeleteError(error instanceof Error ? error.message : t('操作失败，请重试。')))
                .finally(() => setDeleting(false));
            }}
          />
        ) : null}
      </Sheet>
    </KeyboardAvoidingView>
  );
}

const useStyles = themedStyles(({ C, INK, atmosphere }) => ({
  root: { flex: 1, backgroundColor: C.bg },
  nav: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  navButton: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 19,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.hairline,
    shadowColor: '#0f172a',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  navSpacer: { width: 38 },
  navPressed: { opacity: 0.72, transform: [{ scale: 0.96 }] },
  title: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '600', letterSpacing: -0.2, color: C.text },

  body: { paddingHorizontal: 16, paddingTop: 6, gap: 18 },
  missing: { padding: 24, color: C.text2, fontSize: 14 },

  hero: { alignItems: 'center', paddingTop: 4, paddingBottom: 2, gap: 10 },
  heroPedestal: {
    width: 88,
    height: 88,
    borderRadius: 44,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.hairline,
    shadowColor: '#0f172a',
    shadowOpacity: 0.06,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
  },
  heroPedestalPressed: { transform: [{ scale: 0.94 }], opacity: 0.88 },
  heroStarBadge: {
    position: 'absolute',
    bottom: 2,
    right: 2,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: C.bg,
    backgroundColor: '#f59e0b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroName: { color: C.text, fontSize: 20, fontWeight: '700', letterSpacing: -0.35, textAlign: 'center' },
  heroPills: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6 },
  heroPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.field,
  },
  heroPillText: { color: INK.quiet, fontSize: 11.5, fontWeight: '500' },
  heroPrimaryPill: { backgroundColor: '#f59e0b1a' },
  heroPrimaryText: { color: '#d97706', fontWeight: '600' },
  editProfileBtn: {
    marginTop: 2,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  editProfileText: { color: C.text, fontSize: 12.5, fontWeight: '600' },

  quickGrid: { flexDirection: 'row', gap: 9 },
  quickTile: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: 6,
    borderRadius: 16,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.hairline,
    shadowColor: '#0f172a',
    shadowOpacity: 0.035,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  quickTileActive: { borderColor: C.line },
  quickLabel: { color: C.text, fontSize: 11.5, fontWeight: '500' },
  quickLabelActive: { color: C.blue, fontWeight: '600' },
  quickLabelMuted: { color: INK.quiet },

  nativeCard: {
    padding: 14,
    borderRadius: 16,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.hairline,
    shadowColor: '#0f172a',
    shadowOpacity: 0.035,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    gap: 10,
  },
  nativeTop: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  nativeTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  nativeTitle: { color: C.text, fontSize: 14.5, fontWeight: '700', flexShrink: 1 },
  quotaTrack: { height: 4.5, borderRadius: 99, backgroundColor: C.field, overflow: 'hidden' },
  quotaFill: { height: 4.5, borderRadius: 99 },
  nativeTargetList: { gap: 6, paddingTop: 2 },
  nativeTargetWrap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  nativeSubLabel: { color: INK.quiet, fontSize: 11, fontWeight: '600' },
  nativeTargetRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 11,
    backgroundColor: C.field,
  },
  nativeTargetDeleteBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
  },
  nativeTargetDeleteText: { color: INK.quiet, fontSize: 16, fontWeight: '600', lineHeight: 18 },
  newMuseSessionBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 11,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  newMuseSessionText: { color: C.text, fontSize: 12.5, fontWeight: '600' },
  nativeTargetRowActive: { backgroundColor: C.selected, borderWidth: 1, borderColor: C.selectedBorder },
  nativeTargetDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: INK.quiet, opacity: 0.45 },
  nativeTargetDotActive: { backgroundColor: C.green, opacity: 1 },
  nativeTargetName: { flex: 1, color: C.text, fontSize: 13 },
  nativeTargetNameActive: { fontWeight: '600' },
  nativeFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 2 },
  nativeFooterBtn: { paddingVertical: 4 },
  nativeFooterLink: { color: INK.quiet, fontSize: 12, fontWeight: '500' },

  flex: { flex: 1, minWidth: 0 },
  section: { gap: 8 },
  label: {
    color: INK.label,
    fontSize: 11.5,
    fontWeight: '600',
    letterSpacing: 0.4,
    paddingHorizontal: 4,
  },
  subLabel: { color: INK.quiet, fontSize: 12, fontWeight: '500', paddingHorizontal: 4, marginBottom: 4 },
  card: {
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.hairline,
    overflow: 'hidden',
    shadowColor: '#0f172a',
    shadowOpacity: 0.03,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  dangerCard: { borderColor: `${C.red}28` },
  row: {
    minHeight: 50,
    paddingHorizontal: 15,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  rowPressed: { backgroundColor: C.field },
  rowText: { color: C.text, fontSize: 14.5, lineHeight: 20, fontWeight: '500' },
  rowValue: { marginLeft: 'auto', color: INK.quiet, fontSize: 13, maxWidth: '52%' },
  deptValueWrap: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '55%' },
  deptDot: { width: 8, height: 8, borderRadius: 4 },
  deptSelectedText: { fontWeight: '700' },
  meta: { color: C.text2, fontSize: 12, lineHeight: 17 },
  metaHint: { color: INK.quiet, fontSize: 11.5, lineHeight: 16.5, paddingHorizontal: 4 },
  offlineNote: { color: C.red, fontSize: 13, lineHeight: 18, paddingHorizontal: 4 },
  input: { paddingVertical: 0 },
  tagPillBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.field,
  },
  descriptionWrap: { marginTop: 4 },
  dangerSmall: { color: C.red, fontSize: 12, lineHeight: 18, paddingHorizontal: 4 },
  expanded: { transform: [{ rotate: '90deg' }] },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: C.hairline, marginLeft: 15 },
  notificationAccess: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 4 },
  link: { color: C.green, fontSize: 12.5, lineHeight: 18, fontWeight: '600' },
  danger: { color: C.red, fontSize: 14.5, lineHeight: 20, fontWeight: '500' },
  pressed: { opacity: 0.68 },
  sheetBody: { paddingTop: 14, paddingHorizontal: 14, paddingBottom: 8 },
}), false);
