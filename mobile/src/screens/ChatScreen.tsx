import { t, useTranslation } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BloubGroup } from '../components/Bloub';
import { BotAvatar } from '../components/BotAvatar';
import { PlatformIconTile, PlatformTagPill } from '../components/PlatformIcons';
import { BackIcon, FileIcon, MicIcon, MoreIcon, PhotoIcon } from '../components/Icons';
import { Composer, type Outgoing } from '../components/Composer';
import { TaskDock } from '../components/TaskDock';
import { TypingDots } from '../components/TypingDots';
import { SupervisorChatStatus } from '../components/SupervisorChatStatus';
import { BotSheet } from './BotSheet';
import { GroupDetailsSheet } from './GroupDetailsSheet';
import { MessageSheet } from './MessageSheet';
import { CHAT_EVENTS, type Bot, type Message } from '../data';
import { useStore } from '../store';
import type { RootStackParamList } from '../nav';
import { themedStyles } from '../theme';

type Props = NativeStackScreenProps<RootStackParamList, 'Chat'>;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isNativeAuthFailure(text?: string): boolean {
  if (!text) return false;
  return /401|403|sign in|unauthorized|session not found|no cue website session|no active muse|credential|cookie|过期|重新登录|重新授权|未登录/i.test(text);
}

/** The @ that names a bot of the round, in the bubble's own colour. */
function MessageText({ text, users, style }: { text: string; users: Bot[]; style: object }) {
  const { styles } = useStyles();
  const names = users.map((bot) => bot.name).sort((a, b) => b.length - a.length);
  if (names.length === 0 || !text.includes('@')) {
    return <Text style={style}>{text}</Text>;
  }
  const pattern = new RegExp(`(@(?:${names.map(escapeRegExp).join('|')}))`, 'g');
  const parts = text.split(pattern);
  return (
    <Text style={style}>
      {parts.map((part, index) =>
        part.startsWith('@') && names.includes(part.slice(1)) ? (
          <Text key={index} style={styles.mention}>
            {part}
          </Text>
        ) : (
          part
        ),
      )}
    </Text>
  );
}

export function ChatScreen({ route, navigation }: Props) {
  const { styles, C } = useStyles();
  useTranslation();
  const insets = useSafeAreaInsets();
  const {
    messages,
    bots,
    botById,
    chatPreferences,
    send,
    markRead,
    threadById,
    loadTodos,
    loadNativeHistory,
    connection,
    setViewingThread,
  } = useStore();

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [botOpen, setBotOpen] = useState(false);
  const [active, setActive] = useState<Message | null>(null);
  const [avatarReaction, setAvatarReaction] = useState(0);
  const [keyboardVisible, setKeyboardVisible] = useState(() => Keyboard.isVisible());
  const scroll = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboardVisible(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboardVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);

  const thread = threadById(route.params.threadId);
  const threadId = route.params.threadId;
  const focused = useIsFocused();
  useEffect(() => {
    if (!focused) return;
    setViewingThread(threadId);
    return () => setViewingThread(null);
  }, [focused, setViewingThread, threadId]);

  // Opening a conversation reads it: the dot is the app's, not the bot's.
  useEffect(() => {
    markRead(threadId);
  }, [markRead, threadId]);

  // The agent's own task list for this session, read from Hermes.
  const sessionId = thread?.sessionId;
  useEffect(() => {
    void loadTodos(threadId);
  }, [loadTodos, threadId, sessionId, connection.status]);

  useEffect(() => {
    if (thread?.kind === 'bot' && thread.botId && ['muse', 'cue'].includes(botById(thread.botId)?.nativeBinding?.provider || '')) {
      void loadNativeHistory(threadId).catch(() => undefined);
    }
  }, [botById, loadNativeHistory, thread?.botId, thread?.kind, threadId]);

  if (!thread) {
    return (
      <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={styles.nav} testID="chat-header">
          <Pressable style={styles.navIcon} onPress={() => navigation.goBack()} accessibilityLabel={t("返回")}>
            <BackIcon size={17} color={C.text} />
          </Pressable>
          <View style={styles.navCenter}>
            <View style={styles.chatId}>
              <Text style={styles.chatName} numberOfLines={1}>{t("此会话已不存在")}</Text>
            </View>
          </View>
          <View style={styles.navPlaceholder} />
        </View>
        <Text style={styles.missing}>{t("此会话已删除，可返回会话列表查看其他会话。")}</Text>
      </View>
    );
  }

  const bot = botById(thread.botId);
  const tapbacks = chatPreferences[thread.botId]?.tapbacks !== false;
  const members = (thread.members ?? [])
    .map((id) => botById(id))
    .filter(Boolean) as Bot[];
  const groupMembers = [
    ...members,
    ...(thread.nativeMembers || []).map(member => ({
      id: member.id,
      name: member.name,
      shape: member.avatarShape || 'cercle' as const,
      color: member.avatarColor || '#8b5cf6',
      avatarStyle: member.avatarStyle,
      role: member.provider === 'cue' ? 'Cue' : 'Muse',
      nativeBinding: member,
    } as Bot)),
  ];
  const faces =
    thread.kind === 'group' ? [
      ...members.map((entry) => ({ shape: entry.shape, color: entry.color })),
      ...(thread.nativeMembers || []).map(member => ({ shape: member.avatarShape || 'cercle' as const, color: member.avatarColor || '#8b5cf6' })),
    ] : [];
  const turns = messages[thread.id] ?? [];
  const meta = CHAT_EVENTS[thread.id];
  const isGroup = thread.kind === 'group';
  const nativeBinding = !isGroup ? bot?.nativeBinding : undefined;
  const lastTurn = turns.length > 0 ? turns[turns.length - 1] : undefined;
  const showAuthCheckpoint = Boolean(
    nativeBinding &&
    lastTurn &&
    lastTurn.from !== 'user' &&
    !lastTurn.notice &&
    lastTurn.failed &&
    isNativeAuthFailure(lastTurn.text),
  );
  const lastUserPrompt = (() => {
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i].from === 'user' && turns[i].text.trim()) return turns[i].text.trim();
    }
    return '';
  })();
  const sameAccountCueCount = nativeBinding?.provider === 'cue'
    ? bots.filter(item => item.nativeBinding?.provider === 'cue' && item.nativeBinding.accountId === nativeBinding.accountId).length
    : 0;
  const headerBadge = nativeBinding?.provider === 'cue'
    ? { kind: 'cue' as const, label: nativeBinding.isPrimary && sameAccountCueCount > 1 ? t('Cue · 主') : 'Cue' }
    : nativeBinding?.provider === 'muse'
      ? { kind: 'muse' as const, label: 'Muse' }
      : bot?.capabilities?.includes('codex-supervisor')
        ? { kind: 'codex' as const, label: 'Codex' }
        : null;
  const starterPrompts = bot?.capabilities?.includes('codex-supervisor')
    ? [t('查看当前监督进度'), t('总结最近一次改动')]
    : nativeBinding
      ? [t('帮我整理今天的工作重点'), t('调研一个主题并输出结构化结论'), t('帮我审阅一段文案或代码')]
      : [t('帮我拆解今天最重要的 3 件事'), t('针对一个想法做利弊分析'), t('总结最近的工作进展')];
  // In a group, each agent's newest message keeps a live face; older ones stay
  // still so a long history does not redraw dozens of faces every frame.
  const liveFaces = new Set<string>();
  if (isGroup) {
    const seen = new Set<string>();
    for (let index = turns.length - 1; index >= 0; index--) {
      const turn = turns[index];
      if (turn.from === 'user' || turn.notice || seen.has(turn.from)) continue;
      seen.add(turn.from);
      liveFaces.add(turn.id);
    }
  }

  function delivery(payload: Outgoing) {
    send(threadId, payload);
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 40);
  }

  function renderMessage(message: Message) {
    if (message.notice) return <View key={message.id} testID="group-notice" style={styles.notice}>
      <Text style={[styles.noticeText, message.failed && { color: C.red }]}>
        {message.noticeKind === 'silent' ? t('{0} 未发言', { 0: botById(message.from)?.name || t('智能体') }) : message.text}
      </Text>
    </View>;
    const mine = message.from === 'user';
    const author = mine ? null : groupMembers.find(member => member.id === message.from) || botById(message.from);
    const failed = !mine && message.failed;
    const ink = mine ? styles.bubbleUserText : failed ? styles.bubbleFailedText : styles.bubbleBotText;

    return (
      <View
        key={message.id}
        style={[styles.msg, mine ? styles.msgUser : isGroup ? styles.msgGroup : styles.msgBot]}
      >
        {isGroup && !mine && author ? (
          <View style={styles.msgAvatar}>
            <BotAvatar
              shape={author.shape}
              color={author.color}
              provider={author.nativeBinding?.provider}
              avatarStyle={author.avatarStyle || author.nativeBinding?.avatarStyle}
              size={24}
              animated={liveFaces.has(message.id)}
              ringColor={C.bg}
            />
          </View>
        ) : null}

        <View style={[styles.bubbleWrap, mine && styles.bubbleWrapUser]}>
          {isGroup && !mine && author ? <Text style={styles.author}>{author.name}</Text> : null}

          <Pressable
            onLongPress={() => setActive(message)}
            delayLongPress={260}
            style={[
              styles.bubble,
              mine ? styles.bubbleUser : styles.bubbleBot,
              isGroup && styles.bubbleGroup,
              failed && styles.bubbleFailed,
            ]}
            accessibilityHint={tapbacks ? t("长按可添加表情回应、复制或删除") : t('长按可复制或删除')}
          >
            {failed ? <Text style={styles.failedLabel}>{t("回复失败")}</Text> : null}
            {message.kind === 'attachment' && message.attachment ? (
              <View style={styles.attachment}>
                {message.attachment.name.endsWith('.HEIC') || message.attachment.name.endsWith('.jpg') ? (
                  <PhotoIcon color={mine ? C.bg : C.text} />
                ) : (
                  <FileIcon color={mine ? C.bg : C.text} />
                )}
                <View style={styles.attachmentCopy}>
                  <Text style={ink} numberOfLines={1}>
                    {message.attachment.name}
                  </Text>
                  <Text style={[styles.attachmentSize, mine ? styles.onPaperQuiet : null]}>
                    {message.attachment.size}
                  </Text>
                </View>
              </View>
            ) : message.kind === 'voice' ? (
              <View style={styles.voice}>
                <MicIcon size={14} color={mine ? C.bg : C.text} />
                <Text style={ink}>{t("语音消息")}</Text>
                <Text style={[styles.voiceTime, mine ? styles.onPaperQuiet : null]}>
                  {message.duration ?? '0:07'}
                </Text>
              </View>
            ) : (
              <MessageText text={message.text} users={groupMembers} style={ink} />
            )}
          </Pressable>

          {message.reaction && tapbacks ? (
            <Pressable
              style={styles.tapback}
              onPress={() => setActive(message)}
              accessibilityLabel={t("更改表情回应")}
            >
              <Text style={styles.tapbackEmoji}>{message.reaction.emoji}</Text>
              <Text style={styles.tapbackCount}>{message.reaction.count}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <View style={styles.nav} testID="chat-header">
          <Pressable style={({ pressed }) => [styles.navIcon, pressed && styles.navPressed]} onPress={() => navigation.goBack()} accessibilityLabel={t("返回")}>
            <BackIcon size={17} color={C.text} />
          </Pressable>

          <View style={styles.navCenter}>
            <Pressable
              style={({ pressed }) => [styles.chatId, pressed && styles.navPressed]}
              onPress={() => (isGroup ? setDetailsOpen(true) : setBotOpen(true))}
              accessibilityRole="button"
              accessibilityLabel={t("打开 {0}", {"0": thread.name})}
              testID="chat-identity"
            >
              {isGroup ? (
                <BloubGroup members={faces} size={23} active={thread.typing} />
              ) : (
                <BotAvatar
                  shape={bot?.shape}
                  color={bot?.color ?? '#8b5cf6'}
                  provider={nativeBinding?.provider}
                  avatarStyle={bot?.avatarStyle || nativeBinding?.avatarStyle}
                  size={23}
                  animated
                  active={thread.typing}
                  ringColor={C.bg}
                />
              )}
              <View style={styles.chatTitles}>
                <Text style={styles.chatName} numberOfLines={1}>
                  {thread.name}
                </Text>
                {headerBadge ? <PlatformTagPill kind={headerBadge.kind} label={headerBadge.label} /> : null}
              </View>
            </Pressable>
          </View>

          <Pressable
            style={({ pressed }) => [styles.navIcon, pressed && styles.navPressed]}
            onPress={() => (isGroup ? setDetailsOpen(true) : navigation.navigate('ChatSettings', { threadId: thread.id }))}
            accessibilityLabel={isGroup ? t("群组详情") : t("会话详情")}
          >
            <MoreIcon size={18} color={C.text} />
          </Pressable>
        </View>

        <ScrollView
          ref={scroll}
          style={styles.body}
          contentContainerStyle={styles.bodyContent}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: !thread.typing })}
        >
          {meta ? (
            <>
              <Text style={styles.event}>{t(meta.event)}</Text>
              <Text style={styles.time}>{t(meta.time)}</Text>
            </>
          ) : null}

          {bot?.capabilities?.includes('codex-supervisor') ? (
            <SupervisorChatStatus botId={bot.id} onDetails={() => navigation.navigate('CodexSupervisor')}
              revision={`${thread.sessionId || ''}:${turns.length}:${!!thread.typing}`} />
          ) : null}

          {turns.length === 0 ? (
            <View testID="chat-starter-prompts" style={styles.emptyHero}>
              {isGroup ? (
                <BloubGroup members={faces} size={64} active={false} />
              ) : (
                <Pressable
                  onPress={() => setAvatarReaction((n) => n + 1)}
                  accessibilityRole="button"
                  accessibilityLabel={thread.name}
                  hitSlop={8}
                  style={({ pressed }) => [styles.emptyHeroStage, pressed && styles.emptyHeroStagePressed]}
                >
                  <BotAvatar
                    shape={bot?.shape}
                    color={bot?.color ?? '#8b5cf6'}
                    provider={nativeBinding?.provider}
                    avatarStyle={bot?.avatarStyle || nativeBinding?.avatarStyle}
                    size={66}
                    animated
                    active={thread.typing}
                    reactionKey={avatarReaction}
                    ringColor={C.cardRaised}
                  />
                </Pressable>
              )}
              <Text style={styles.emptyTitle}>{thread.name}</Text>
              {nativeBinding ? (
                <Text style={styles.emptySub}>
                  {t('手机独立直连')} · {nativeBinding.accountEmail || (nativeBinding.provider === 'cue' ? 'cue.im' : 'muse.ai')}
                </Text>
              ) : null}
              <Text style={styles.empty}>
                {bot?.capabilities?.includes('codex-supervisor')
                  ? t('告诉我需要监督的 Codex 会话和目标，我会持续跟进、自动续做并检查工作。')
                  : nativeBinding
                    ? t('已绑定手机独立原生会话，直接发送任务即可开始协作。')
                    : t("还没有消息，发送第一条消息开始聊天。智能体的记忆保存在服务器上。")}
              </Text>
              <View style={styles.starterList}>
                {starterPrompts.map((promptText) => (
                  <Pressable
                    key={promptText}
                    accessibilityRole="button"
                    onPress={() => delivery({ text: promptText })}
                    style={({ pressed }) => [styles.starterChip, pressed && { opacity: 0.68, transform: [{ scale: 0.99 }] }]}
                  >
                    <Text style={styles.starterChipText}>{promptText}</Text>
                    <Text style={styles.starterChipArrow}>›</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}

          {turns.map(renderMessage)}

          {showAuthCheckpoint && nativeBinding ? (
            <View testID="native-auth-checkpoint" style={styles.checkpointCard}>
              <View style={styles.checkpointHeader}>
                <PlatformIconTile kind={nativeBinding.provider} size={38} status="warning" ringColor={C.cardRaised} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.checkpointTitle}>
                    {t('{0} 会话需要重新验证', { '0': nativeBinding.provider === 'cue' ? 'Cue' : 'Muse' })}
                  </Text>
                  <Text style={styles.checkpointCopy}>
                    {t('完成验证后返回此页，点「重试发送」即可续发上一条消息。')}
                  </Text>
                </View>
              </View>
              <View style={styles.checkpointActions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    if (nativeBinding.provider === 'cue') {
                      navigation.navigate('CueAgents', { accountId: nativeBinding.accountId });
                    } else {
                      navigation.navigate('MuseAgents', { accountId: nativeBinding.accountId });
                    }
                  }}
                  style={styles.checkpointPrimary}
                >
                  <Text style={styles.checkpointPrimaryText}>{t('重新验证账号')}</Text>
                </Pressable>
                {nativeBinding.provider === 'cue' ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => navigation.navigate('CueAgents', { accountId: nativeBinding.accountId, loginMethod: 'safari' })}
                    style={styles.checkpointSecondary}
                  >
                    <Text style={styles.checkpointSecondaryText}>{t('Safari 登录')}</Text>
                  </Pressable>
                ) : null}
                {lastUserPrompt ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => delivery({ text: lastUserPrompt })}
                    style={styles.checkpointSecondary}
                  >
                    <Text style={styles.checkpointSecondaryText}>{t('重试发送')}</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : null}

          {meta?.typing || thread.typing ? (
            <View style={styles.typing}>
              <BotAvatar
                shape={bot?.shape ?? 'capsule'}
                color={bot?.color ?? '#4f9d8f'}
                provider={nativeBinding?.provider}
                avatarStyle={bot?.avatarStyle || nativeBinding?.avatarStyle}
                size={18}
                animated
                active
                ringColor={C.bg}
              />
              <Text style={styles.typingLabel} numberOfLines={1}>
                {thread.tool
                  ? toolLabel(thread.tool)
                  : `${thread.name} ${t("正在思考")}`}
              </Text>
              <TypingDots />
            </View>
          ) : null}
        </ScrollView>

        {!isGroup ? <TaskDock todos={thread.todos} running={!!thread.typing} /> : null}
        <Composer thread={thread} bots={bots} onSend={delivery} bottomInset={keyboardVisible ? 0 : insets.bottom} />
      </View>

      {/* The bot itself, from its face at the top of the conversation. */}
      <BotSheet
        visible={botOpen}
        botId={isGroup ? null : (bot?.id ?? null)}
        onClose={() => setBotOpen(false)}
        onOpen={() => setBotOpen(false)}
        onDeleted={() => {
          setBotOpen(false);
          navigation.goBack();
        }}
      />

      <GroupDetailsSheet
        visible={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        threadId={thread.id}
        onLeave={() => navigation.goBack()}
        onModel={() => navigation.navigate('ChatModel', { threadId: thread.id })}
        onUpdated={id => navigation.setParams({ threadId: id })}
      />
      <MessageSheet
        visible={active !== null}
        onClose={() => setActive(null)}
        threadId={thread.id}
        message={active}
      />
    </KeyboardAvoidingView>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  root: { flex: 1, backgroundColor: C.bg },
  missing: { color: INK.quiet, padding: 20, fontSize: 12 },

  nav: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: C.bg,
  },
  navIcon: {
    width: 40, height: 40, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderRadius: 20,
    backgroundColor: C.cardRaised, borderWidth: 1, borderColor: C.hairline,
    boxShadow: '0px 3px 12px rgba(0,0,0,0.04)',
  },
  navPressed: { opacity: 0.72, transform: [{ scale: 0.96 }] },
  chatId: {
    flexShrink: 1, minWidth: 0, maxWidth: '100%', minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 7,
    paddingHorizontal: 11, paddingVertical: 6, borderRadius: 22,
    backgroundColor: C.cardRaised, borderWidth: 1, borderColor: C.hairline,
    boxShadow: '0px 3px 12px rgba(0,0,0,0.04)',
  },
  chatTitles: { flexShrink: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 5 },
  chatName: { color: C.text, fontSize: 15, fontWeight: '600', letterSpacing: -0.2, flexShrink: 1 },
  headerBadge: { paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 99, flexShrink: 0 },
  headerBadgeText: { fontSize: 9.5, fontWeight: '700' },
  navCenter: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center' },
  navPlaceholder: { width: 40, flexShrink: 0 },

  body: { flex: 1 },
  bodyContent: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12 },
  event: { marginBottom: 6, color: INK.faint, fontSize: 12, textAlign: 'center' },
  time: { marginBottom: 20, color: INK.meta, fontSize: 12, textAlign: 'center' },
  emptyHero: { alignItems: 'center', paddingTop: 28, paddingBottom: 12, paddingHorizontal: 14, gap: 8 },
  emptyHeroStage: {
    width: 90,
    height: 90,
    borderRadius: 45,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    boxShadow: '0px 6px 18px rgba(15,23,42,0.06)',
  },
  emptyHeroStagePressed: { transform: [{ scale: 0.94 }], opacity: 0.88 },
  emptyTitle: { color: C.text, fontSize: 18, fontWeight: '700', letterSpacing: -0.3, marginTop: 4 },
  emptySub: { color: INK.quiet, fontSize: 12.5, fontWeight: '500', marginTop: -2 },
  empty: { color: INK.quiet, fontSize: 12.5, lineHeight: 18.5, textAlign: 'center', maxWidth: 270 },
  starterList: { width: '100%', gap: 8, marginTop: 12 },
  starterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    boxShadow: '0px 2px 8px rgba(15,23,42,0.03)',
  },
  starterChipText: { flex: 1, color: C.text, fontSize: 13, fontWeight: '500' },
  starterChipArrow: { color: INK.quiet, fontSize: 16, fontWeight: '500' },
  checkpointCard: {
    marginTop: 4,
    marginBottom: 12,
    padding: 13,
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: '#f59e0b55',
    gap: 10,
  },
  checkpointHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  checkpointEmblem: { width: 34, height: 34, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  checkpointLetter: { fontSize: 15, fontWeight: '800' },
  checkpointTitle: { color: C.text, fontSize: 13.5, fontWeight: '700' },
  checkpointCopy: { color: INK.quiet, fontSize: 11.5, lineHeight: 16 },
  checkpointActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  checkpointPrimary: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 99, backgroundColor: C.text },
  checkpointPrimaryText: { color: C.bg, fontSize: 12, fontWeight: '600' },
  checkpointSecondary: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 99, backgroundColor: C.field, borderWidth: 1, borderColor: C.line },
  checkpointSecondaryText: { color: C.text, fontSize: 12, fontWeight: '600' },

  msg: { width: '100%', marginBottom: 12 },
  msgUser: { alignItems: 'flex-end' },
  msgBot: { alignItems: 'flex-start' },
  msgGroup: { flexDirection: 'row', alignItems: 'flex-start', gap: 7 },
  msgAvatar: { marginTop: 20 },
  notice: { alignItems: 'center', paddingHorizontal: 18, paddingVertical: 5 },
  noticeText: { color: C.text2, fontSize: 12, lineHeight: 18, textAlign: 'center' },
  bubbleWrap: { flexShrink: 1, maxWidth: '92%', alignItems: 'flex-start' },
  bubbleWrapUser: { alignItems: 'flex-end', maxWidth: '82%' },

  bubble: { maxWidth: '100%', paddingVertical: 11.5, paddingHorizontal: 14, borderRadius: 20 },
  bubbleBot: {
    borderBottomLeftRadius: 6,
    backgroundColor: C.cardRaised, borderWidth: 1, borderColor: C.line,
    boxShadow: '0px 2px 8px rgba(15,23,42,0.035)',
  },
  bubbleUser: {
    borderBottomRightRadius: 6,
    backgroundColor: C.text,
    boxShadow: '0px 2px 8px rgba(15,23,42,0.08)',
  },
  bubbleGroup: { maxWidth: '100%' },
  bubbleBotText: { color: C.text, fontSize: 16, lineHeight: 23 },
  bubbleUserText: { color: C.bg, fontSize: 16, lineHeight: 23 },
  bubbleFailed: { borderWidth: 1, borderColor: C.border, backgroundColor: C.recording },
  bubbleFailedText: { color: C.recordingInk, fontSize: 16, lineHeight: 23 },
  failedLabel: { marginBottom: 2, color: C.recordingInk, fontSize: 12, fontWeight: '600' },
  mention: { backgroundColor: C.mention, borderRadius: 4, fontWeight: '500' },

  attachment: { flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 150 },
  attachmentCopy: { flexShrink: 1 },
  attachmentSize: { color: INK.quiet, fontSize: 11, marginTop: 1 },
  onPaperQuiet: { color: C.bg, opacity: 0.8 },
  voice: { flexDirection: 'row', alignItems: 'center', gap: 7, minWidth: 130 },
  voiceTime: { color: INK.quiet, fontSize: 11, fontVariant: ['tabular-nums'] },

  author: { marginLeft: 3, marginBottom: 5, color: INK.quiet, fontSize: 12, fontWeight: '500' },
  tapback: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 21,
    marginTop: 4,
    paddingHorizontal: 7,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 11,
    backgroundColor: C.bean,
  },
  tapbackEmoji: { fontSize: 11 },
  tapbackCount: { color: INK.quiet, fontSize: 10 },

  typing: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginBottom: 8,
    paddingHorizontal: 11,
    paddingVertical: 6.5,
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    boxShadow: '0px 2px 6px rgba(15,23,42,0.03)',
  },
  typingLabel: { flexShrink: 1, color: INK.quiet, fontSize: 12, fontWeight: '500' },
}), false);
/** Friendly label for the tool a bot is running, without raw MCP names. */
function toolLabel(tool: string): string {
  const name = tool.startsWith('mcp__') ? tool.split('__').slice(2).join('__') || tool : tool;
  if (tool.startsWith('mcp__hermes_agents__')) {
    if (name === 'message_agent') return t('正在联系其他智能体');
    if (name === 'list_agents' || name === 'list_created') return t('正在查看其他智能体');
    return t('正在管理智能体');
  }
  return t("正在使用工具：{0}", {"0": name});
}

