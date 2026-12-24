import { localeTag, t, useTranslation } from "../i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Keyboard, Linking, Platform, Pressable, Text, TextInput, View, type TextInputInstance } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import * as Clipboard from 'expo-clipboard';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as SecureStore from 'expo-secure-store';
import type { Attachment, Bot, MessageKind, Thread } from '../data';
import { clearDraft, getDraft, hydrateDrafts, setDraftText } from '../drafts';
import { useStore } from '../store';
import { themedStyles } from '../theme';
import { createDictation, type DictationError, type DictationState } from '../dictation';
import { getDictationRecognizer } from '../dictationDevice';
import { buildEphemeralSecretPayload } from '../ephemeralSecret';
import { getCurrentMuseLocation } from '../museNative';
import { insertNativeGroupMention, nativeGroupMentionDraft } from '../nativeGroup';
import {
  ArrowUpIcon,
  CameraIcon,
  CheckIcon,
  ChevronIcon,
  ClipboardPasteIcon,
  CloseIcon,
  FileIcon,
  MicIcon,
  PhoneIcon,
  PhotoIcon,
  PlusIcon,
  ShieldIcon,
  StopIcon,
  VoiceWaveIcon,
} from './Icons';
import { Sheet } from './Sheet';
import { BotAvatar } from './BotAvatar';
import * as Haptics from 'expo-haptics';

/** The draft grows with its lines up to about five, then scrolls inside. */
const INPUT_MIN = 40;
const INPUT_MAX = 132;

/** Five level bars that follow the microphone volume while listening. */
const LEVELS = [8, 14, 20, 14, 8];
const IDLE_DICTATION: DictationState = { phase: 'idle', transcript: '', volume: 0 };

function dictationMessage(error: DictationError): string {
  switch (error) {
    case 'permission': return t('请在系统设置中允许 Hermes Bot 使用麦克风和语音识别。');
    case 'unavailable': return t('请在 iPhone 设置中开启 Siri 与听写后重试。');
    case 'network': return t('语音识别需要网络，请稍后重试。');
    case 'no-speech': return t('没有听到声音，请再试一次。');
    case 'unsupported-language': return t('当前语言不支持语音识别。');
    case 'interrupted': return t('语音输入被中断，请重试。');
    case 'busy': return t('语音识别正忙，请稍后重试。');
    default: return t('语音输入失败，请重试。');
  }
}

export type Outgoing = {
  text: string;
  kind?: MessageKind;
  attachment?: Attachment;
  duration?: string;
  wireText?: string;
  ephemeralSecret?: boolean;
  retryMessageId?: string;
  retryFailedMessageId?: string;
};

export type ReplyTarget = {
  author: string;
  text: string;
  accent?: string;
};

type ComposerProps = {
  thread: Thread;
  bots: Bot[];
  onSend: (payload: Outgoing) => void;
  bottomInset: number;
  replyTarget?: ReplyTarget | null;
  onClearReply?: () => void;
  onStartVoiceCall?: () => void;
  isMuse?: boolean;
  isCue?: boolean;
  pendingMention?: { id: number; name: string } | null;
  onConsumePendingMention?: () => void;
};

/**
 * What a person types into, attaches through, and dictates into. Everything
 * it offers answers: a file becomes a message, the microphone fills the draft
 * through the iPhone's speech recognizer, and an @ opens the roster.
 */
export function Composer({ thread, bots, onSend, bottomInset, replyTarget, onClearReply, onStartVoiceCall, isMuse = false, isCue = false, pendingMention, onConsumePendingMention }: ComposerProps) {
  const { styles, C, INK, scheme } = useStyles();
  useTranslation();
  const { stop } = useStore();
  const [draft, setDraftState] = useState(() => getDraft(thread.id));
  const threadIdRef = useRef(thread.id);
  const setDraft = useCallback((value: string | ((prev: string) => string)) => {
    setDraftState(prev => {
      const next = typeof value === 'function' ? value(prev) : value;
      setDraftText(threadIdRef.current, next);
      return next;
    });
  }, []);
  const [dictation, setDictation] = useState<DictationState>(IDLE_DICTATION);
  const [dictationSeconds, setDictationSeconds] = useState(0);
  const autoSendVoiceRef = useRef(false);
  const draftRef = useRef('');
  draftRef.current = draft;
  const onSendRef = useRef(onSend);
  onSendRef.current = onSend;
  const [attaching, setAttaching] = useState(false);
  const [secretOpen, setSecretOpen] = useState(false);
  const [secretLabel, setSecretLabel] = useState('登录密码');
  const [secretAccount, setSecretAccount] = useState('');
  const [secretValue, setSecretValue] = useState('');
  const [secretNote, setSecretNote] = useState('');
  const [secretVisible, setSecretVisible] = useState(false);
  const [pickerBusy, setPickerBusy] = useState(false);
  // iOS sizes a multiline field to its text by itself; the web preview does not.
  const [webHeight, setWebHeight] = useState(INPUT_MIN);
  const pickerLock = useRef(false);
  const pendingPicker = useRef<'photo' | 'file' | 'camera' | null>(null);
  const mounted = useRef(true);
  const typing = useRef(thread.typing);
  typing.current = thread.typing;
  const input = useRef<TextInputInstance>(null);
  const controller = useRef<ReturnType<typeof createDictation> | null>(null);
  const transcriptRef = useRef('');
  const focused = useIsFocused();
  const dockStyle = [styles.dock, { paddingBottom: Math.max(14, bottomInset) }];

  useEffect(() => {
    mounted.current = true;
    void SecureStore.getItemAsync('hermes.mobile.voice-auto-send')
      .then(raw => { autoSendVoiceRef.current = raw === '1'; })
      .catch(() => undefined);
    return () => { mounted.current = false; pendingPicker.current = null; };
  }, [focused]);

  useEffect(() => {
    threadIdRef.current = thread.id;
    setDraftState(getDraft(thread.id));
    void hydrateDrafts().then(() => {
      if (mounted.current && threadIdRef.current === thread.id) {
        const restored = getDraft(thread.id);
        if (restored) setDraftState(cur => (cur ? cur : restored));
      }
    });
  }, [thread.id]);

  useEffect(() => {
    if (!pendingMention?.name) return;
    const tag = `@${pendingMention.name.trim()} `;
    setDraft(prev => {
      if (!prev) return tag;
      return /\s$/.test(prev) ? `${prev}${tag}` : `${prev} ${tag}`;
    });
    setTimeout(() => {
      try { input.current?.focus(); } catch { /* ignore */ }
    }, 30);
    onConsumePendingMention?.();
  }, [pendingMention?.id, pendingMention?.name, onConsumePendingMention, setDraft]);

  useEffect(() => {
    if (dictation.phase === 'idle') {
      setDictationSeconds(0);
      return;
    }
    const timer = setInterval(() => setDictationSeconds(sec => sec + 1), 1000);
    return () => clearInterval(timer);
  }, [dictation.phase]);

  useEffect(() => {
    const dictator = createDictation({
      getRecognizer: getDictationRecognizer,
      onState: (state) => {
        transcriptRef.current = state.transcript;
        if (mounted.current) setDictation(state);
      },
      onText: (text) => {
        if (!mounted.current) return;
        if (autoSendVoiceRef.current && !draftRef.current.trim() && text.trim() && !typing.current) {
          onSendRef.current({ text: text.trim() });
          return;
        }
        setDraft((current) => {
          if (!current) return text;
          const separator = localeTag().startsWith('zh') || /\s$/.test(current) ? '' : ' ';
          return current + separator + text;
        });
      },
      onError: (error) => {
        if (!mounted.current) return;
        // Silence after some words is the normal way a sentence ends.
        if (error === 'no-speech' && transcriptRef.current) return;
        const buttons = error === 'permission'
          ? [
              { text: t('取消'), style: 'cancel' as const },
              { text: t('去设置'), onPress: () => { Linking.openSettings().catch(() => undefined); } },
            ]
          : undefined;
        Alert.alert(t('无法使用语音输入'), dictationMessage(error), buttons);
      },
    });
    controller.current = dictator;
    return () => {
      controller.current = null;
      dictator.dispose();
    };
  }, []);

  // Leaving the chat or the app keeps what was heard so far in the draft.
  useEffect(() => {
    if (!focused) controller.current?.background();
  }, [focused]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') controller.current?.background();
    });
    return () => subscription.remove();
  }, []);

  function startDictation() {
    if (typing.current || dictation.phase !== 'idle') return;
    input.current?.blur();
    Keyboard.dismiss();
    void controller.current?.start(localeTag());
  }

  function sendAttachment(attachment: Attachment) {
    if (!mounted.current || typing.current) return;
    input.current?.blur();
    Keyboard.dismiss();
    onSend({ text: attachment.name, kind: 'attachment', attachment });
  }

  async function pickPhoto() {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: false,
      quality: 0.8,
    });
    if (!result.canceled && result.assets[0]) {
      const asset = result.assets[0];
      const name = asset.fileName ?? asset.uri.split('/').pop() ?? 'image.jpg';
      const size = asset.fileSize ? `${(asset.fileSize / 1024 / 1024).toFixed(1)} MB` : '未知';
      sendAttachment({ kind: '照片', name, size, uri: asset.uri,
        bytes: asset.fileSize, mimeType: asset.mimeType, file: asset.file });
    }
  }

  async function pickFile() {
    const result = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
    if (!result.canceled && result.assets[0]) {
      const asset = result.assets[0];
      const size = asset.size ? `${(asset.size / 1024).toFixed(1)} KB` : '未知';
      sendAttachment({ kind: '文件', name: asset.name, size, uri: asset.uri,
        bytes: asset.size, mimeType: asset.mimeType, file: asset.file });
    }
  }

  async function takePhoto() {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(t('无法使用相机'), t('请在系统设置中允许访问相机。'));
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      allowsEditing: false,
      quality: 0.8,
    });
    if (!result.canceled && result.assets[0]) {
      const asset = result.assets[0];
      const name = asset.fileName ?? `照片-${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}.jpg`;
      const size = asset.fileSize ? `${(asset.fileSize / 1024 / 1024).toFixed(1)} MB` : '未知';
      sendAttachment({ kind: '相机', name, size, uri: asset.uri,
        bytes: asset.fileSize, mimeType: asset.mimeType, file: asset.file });
    }
  }

  const [locating, setLocating] = useState(false);

  async function insertCurrentLocationForRoute() {
    if (locating) return;
    setLocating(true);
    setAttaching(false);
    try {
      const snap = await getCurrentMuseLocation(true);
      if (!snap.ok || typeof snap.latitude !== 'number' || typeof snap.longitude !== 'number') {
        Alert.alert(t('无法获取当前位置'), snap.error || t('请确认已开启定位权限后重试。'));
        return;
      }
      void Haptics.selectionAsync?.().catch(() => undefined);
      const addrPart = snap.address ? `${snap.address} ` : '';
      const headingPart = snap.cardinalDirection
        ? t('，手机当前朝向：{0}（{1}°）', {
            '0': snap.cardinalDirection,
            '1': String(Math.round(snap.headingDeg || 0)),
          })
        : '';
      const prefix = t('[我的当前位置：{0}({1}, {2}){3}]\n请告诉我现在该往哪边走、路线怎么规划。我想去：', {
        '0': addrPart,
        '1': snap.latitude.toFixed(5),
        '2': snap.longitude.toFixed(5),
        '3': headingPart,
      });
      setDraft(current => (current.trim() ? `${prefix}${current.trim()}` : prefix));
      setTimeout(() => input.current?.focus(), 180);
    } finally {
      setLocating(false);
    }
  }

  async function pasteClipboard() {
    setAttaching(false);
    try {
      const text = (await Clipboard.getStringAsync()).trim();
      if (!text) {
        Alert.alert(t('剪贴板为空'), t('请先复制文本或链接后再粘贴。'));
        return;
      }
      void Haptics.selectionAsync?.().catch(() => undefined);
      setDraft(current => (current ? `${current}\n${text}` : text));
      setTimeout(() => input.current?.focus(), 180);
    } catch {
      Alert.alert(t('无法读取剪贴板'), t('请手动在输入框中粘贴。'));
    }
  }

  const activeBot = thread.kind === 'bot' ? bots.find(bot => bot.id === thread.botId) : undefined;
  const nativeAttachmentUnsupported = Boolean(
    thread.kind === 'group' && (thread.localGroup || thread.nativeMembers?.length),
  );
  const isMuseDirect = Boolean(isMuse || activeBot?.nativeBinding?.provider === 'muse');
  const isCueDirect = Boolean(isCue || activeBot?.nativeBinding?.provider === 'cue');
  const usePhoneIcon = isMuseDirect || isCueDirect;
  const shortPlaceholderName = (() => {
    const raw = thread.name?.trim() || '';
    if (!raw) return '';
    const stripped = raw.replace(/\s*\([^)]{1,24}\)\s*$/, '').trim() || raw;
    return stripped.length > 8 ? `${stripped.slice(0, 7)}…` : stripped;
  })();
  const inputPlaceholder = shortPlaceholderName
    ? t('给 {0} 发消息', { '0': shortPlaceholderName })
    : t('给 Hermes 发消息');

  function queuePicker(kind: 'photo' | 'file' | 'camera') {
    if (pickerLock.current || typing.current) return;
    if (nativeAttachmentUnsupported) {
      setAttaching(false);
      Alert.alert(
        t('暂不支持此附件'),
        t('当前本地群聊暂不支持发送图片或文件附件，可使用粘贴剪贴板或实时语音。'),
      );
      return;
    }
    pickerLock.current = true;
    setPickerBusy(true);
    pendingPicker.current = kind;
    setAttaching(false);
  }

  async function openPendingPicker() {
    const kind = pendingPicker.current;
    pendingPicker.current = null;
    if (!kind) return;
    try {
      if (!mounted.current || typing.current) return;
      if (kind === 'photo') await pickPhoto();
      else if (kind === 'file') await pickFile();
      else await takePhoto();
    } catch {
      if (mounted.current) Alert.alert(t('无法添加附件'), t('请选择其他文件或重试。'));
    } finally {
      pickerLock.current = false;
      if (mounted.current) setPickerBusy(false);
    }
  }

  const members = useMemo(
    () =>
      (thread.members ?? [])
        .map((id) => bots.find((bot) => bot.id === id))
        .filter(Boolean) as Bot[],
    [bots, thread.members],
  );
  const nativeMembers = useMemo(() => thread.kind === 'group'
    ? (thread.nativeMembers || []).map(member => ({
      id: member.id,
      name: member.name,
      shape: member.avatarShape || 'cercle' as const,
      color: member.avatarColor || '#8b5cf6',
      avatarStyle: member.avatarStyle,
      role: member.provider === 'cue' ? 'Cue' : 'Muse',
      nativeBinding: member,
    }))
    : [], [thread.kind, thread.nativeMembers]);

  // The roster opens on an @ that names nobody yet.
  const mentionDraft = nativeGroupMentionDraft(draft);
  const query = mentionDraft?.[1];
  const roster =
    query === undefined
      ? []
      : [...members, ...nativeMembers].filter((bot) => bot.name.toLowerCase().startsWith(query.toLowerCase()));

  function insert(bot: Pick<Bot, 'name'>) {
    setDraft((current) => insertNativeGroupMention(current, bot.name));
  }

  useEffect(() => {
    if (replyTarget) {
      const timer = setTimeout(() => input.current?.focus(), 60);
      return () => clearTimeout(timer);
    }
  }, [replyTarget]);

  function send() {
    // A reply is still being written: keep the draft for the next turn.
    if (!draft.trim() || thread.typing) return;
    const snippet = replyTarget?.text.replace(/\s+/g, ' ').trim().slice(0, 160);
    const outgoingText = snippet ? `> ${snippet}\n\n${draft}` : draft;
    onSend({ text: outgoingText });
    setDraft('');
    clearDraft(thread.id);
    setWebHeight(INPUT_MIN);
    if (replyTarget) onClearReply?.();
    input.current?.blur();
    Keyboard.dismiss();
  }

  const listening = dictation.phase !== 'idle';
  const level = 0.35 + 0.65 * dictation.volume;

  return (
    <View style={dockStyle}>
      {listening ? (
        <View style={styles.recorder} testID="dictation-dock">
          <Pressable
            style={[styles.round, styles.cancel]}
            onPress={() => controller.current?.cancel()}
            accessibilityRole="button"
            accessibilityLabel={t("取消语音输入")}
          >
            <CloseIcon size={15} color={C.recordingInk} />
          </Pressable>
          <Text
            style={[styles.transcript, !dictation.transcript && styles.transcriptHint]}
            numberOfLines={2}
          >
            {dictation.transcript || t("正在聆听")}
          </Text>
          <Text style={styles.recordTimer}>
            {`${Math.floor(dictationSeconds / 60)}:${String(dictationSeconds % 60).padStart(2, '0')}`}
          </Text>
          <View style={styles.waveform}>
            {LEVELS.map((height, index) => (
              <View key={index} style={[styles.bar, { height: Math.round(height * level) }]} />
            ))}
          </View>
          <Pressable
            style={[styles.round, styles.sendButton, dictation.phase === 'finishing' && { opacity: 0.5 }]}
            disabled={dictation.phase === 'finishing'}
            onPress={() => controller.current?.finish()}
            accessibilityRole="button"
            accessibilityLabel={t("完成语音输入")}
          >
            <CheckIcon size={17} color={INK.onPaper} />
          </Pressable>
        </View>
      ) : (
      <View>
        {roster.length > 0 ? (
          <View style={styles.roster}>
            {roster.map((bot, index) => (
              <Pressable
                key={bot.id}
                style={[styles.option, index === 0 && styles.optionActive]}
                onPress={() => insert(bot)}
              >
                <BotAvatar
                  shape={bot.shape}
                  color={bot.color}
                  provider={bot.nativeBinding?.provider}
                  accountId={bot.nativeBinding?.accountId}
                  avatarStyle={bot.avatarStyle || bot.nativeBinding?.avatarStyle}
                  size={18}
                  ringColor={C.card}
                />
                <Text style={styles.optionName}>{bot.name}</Text>
                <Text style={styles.optionRole}>{bot.role}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {replyTarget ? (
          <View style={styles.replyBar} testID="composer-reply-bar">
            <View style={[styles.replyAccent, replyTarget.accent ? { backgroundColor: replyTarget.accent } : null]} />
            <View style={styles.replyBody}>
              <Text style={styles.replyAuthor} numberOfLines={1}>
                {t('回复 {0}', { '0': replyTarget.author })}
              </Text>
              <Text style={styles.replySnippet} numberOfLines={1}>
                {replyTarget.text.replace(/\s+/g, ' ').trim()}
              </Text>
            </View>
            <Pressable
              style={styles.replyClose}
              onPress={onClearReply}
              accessibilityRole="button"
              accessibilityLabel={t('取消引用回复')}
            >
              <CloseIcon size={11} color={INK.quiet} />
            </Pressable>
          </View>
        ) : null}

        <View style={styles.composerRow} testID="chat-composer">
          <Pressable
            style={({ pressed }) => [
              styles.attach,
              (thread.typing || pickerBusy) && { opacity: 0.4 },
              pressed && !(thread.typing || pickerBusy) && styles.btnPressed,
            ]}
            disabled={thread.typing || pickerBusy}
            onPress={() => setAttaching(true)}
            accessibilityRole="button"
            accessibilityLabel={t("添加附件")}
          >
            <PlusIcon size={22} />
          </Pressable>
          <View style={styles.composer}>
            <TextInput keyboardAppearance={scheme}
              ref={input}
              value={draft}
              onChangeText={setDraft}
              placeholder={inputPlaceholder}
              placeholderTextColor={INK.meta}
              accessibilityLabel={inputPlaceholder}
              style={[
                styles.input,
                !draft && { maxHeight: INPUT_MIN },
                Platform.OS === 'web' && { height: webHeight },
              ]}
              multiline
              scrollEnabled
              onContentSizeChange={Platform.OS === 'web' ? (event) => {
                const height = Math.ceil(event.nativeEvent.contentSize.height);
                setWebHeight(Math.min(INPUT_MAX, Math.max(INPUT_MIN, height)));
              } : undefined}
            />
            {thread.typing ? (
              <Pressable
                style={({ pressed }) => [styles.button, styles.cream, pressed && styles.btnPressed]}
                onPress={() => stop(thread.id)}
                accessibilityRole="button"
                accessibilityLabel={t("停止")}
              >
                <StopIcon size={15} color={C.bg} />
              </Pressable>
            ) : (
              <>
                <Pressable
                  style={({ pressed }) => [styles.button, styles.microphone, pressed && styles.btnPressed]}
                  onPress={startDictation}
                  accessibilityRole="button"
                  accessibilityLabel={t("语音输入")}
                >
                  <MicIcon size={18} color={INK.quiet} />
                </Pressable>
                {draft.trim() ? (
                  <Pressable
                    style={({ pressed }) => [styles.button, styles.cream, pressed && styles.btnPressed]}
                    onPress={send}
                    accessibilityRole="button"
                    accessibilityLabel={t("发送")}
                  >
                    <ArrowUpIcon size={19} color={C.bg} />
                  </Pressable>
                ) : onStartVoiceCall ? (
                  <Pressable
                    testID="composer-call-btn"
                    style={({ pressed }) => [styles.button, styles.cream, pressed && styles.btnPressed]}
                    onPress={() => {
                      void Haptics.selectionAsync?.().catch(() => undefined);
                      input.current?.blur();
                      Keyboard.dismiss();
                      onStartVoiceCall();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={t("实时语音通话")}
                  >
                    {usePhoneIcon ? <PhoneIcon size={18} color={C.bg} /> : <VoiceWaveIcon size={18} color={C.bg} />}
                  </Pressable>
                ) : null}
              </>
            )}
          </View>
        </View>
      </View>
      )}

      <Sheet visible={attaching} onClose={() => setAttaching(false)} onDismiss={openPendingPicker}>
        <View style={styles.attachSheet} testID="composer-attach-grid">
          <View style={styles.attachHeader}>
            <View style={styles.attachHeaderCopy}>
              <Text style={styles.attachHeaderTitle}>{t("添加附件")}</Text>
              <Text style={styles.attachHeaderSub} numberOfLines={2}>
                {nativeAttachmentUnsupported
                  ? t('当前本地群聊暂不支持发送图片或文件，可使用粘贴剪贴板或实时语音')
                  : t("发送图片、拍照或文件给 {0}", { "0": thread.name })}
              </Text>
            </View>
            <Pressable
              style={({ pressed }) => [styles.attachCloseBtn, pressed && styles.attachTilePressed]}
              onPress={() => setAttaching(false)}
              accessibilityRole="button"
              accessibilityLabel={t("关闭")}
            >
              <CloseIcon size={12} color={INK.quiet} />
            </Pressable>
          </View>

          {/* Top 2-Column Hero Media Cards */}
          <View style={styles.attachHeroRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("照片")}
              style={({ pressed }) => [styles.attachHeroCard, styles.attachHeroBlue, nativeAttachmentUnsupported && styles.attachCardDisabled, pressed && styles.attachTilePressed]}
              onPress={() => {
                void Haptics.selectionAsync?.().catch(() => undefined);
                queuePicker('photo');
              }}
            >
              <View style={[styles.attachHeroIcon, { backgroundColor: '#3b82f6' }]}>
                <PhotoIcon size={21} color="#ffffff" />
              </View>
              <Text style={styles.attachHeroTitle}>{t("照片")}</Text>
              <Text style={styles.attachHeroSub} numberOfLines={1}>{t("从相册选择")}</Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("相机")}
              style={({ pressed }) => [styles.attachHeroCard, styles.attachHeroGreen, nativeAttachmentUnsupported && styles.attachCardDisabled, pressed && styles.attachTilePressed]}
              onPress={() => {
                void Haptics.selectionAsync?.().catch(() => undefined);
                queuePicker('camera');
              }}
            >
              <View style={[styles.attachHeroIcon, { backgroundColor: '#10b981' }]}>
                <CameraIcon size={21} color="#ffffff" />
              </View>
              <Text style={styles.attachHeroTitle}>{t("相机")}</Text>
              <Text style={styles.attachHeroSub} numberOfLines={1}>{t("拍摄照片")}</Text>
            </Pressable>
          </View>

          {/* Full-width Document Picker Card */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("文件")}
            style={({ pressed }) => [styles.attachFileCard, nativeAttachmentUnsupported && styles.attachCardDisabled, pressed && styles.attachTilePressed]}
            onPress={() => {
              void Haptics.selectionAsync?.().catch(() => undefined);
              queuePicker('file');
            }}
          >
            <View style={[styles.attachFileIcon, { backgroundColor: 'rgba(245, 158, 11, 0.16)' }]}>
              <FileIcon size={19} color="#d97706" />
            </View>
            <View style={styles.attachFileCopy}>
              <Text style={styles.attachFileTitle}>{t("文件")}</Text>
              <Text style={styles.attachFileSub} numberOfLines={1}>
                {isMuseDirect
                  ? t("支持图片与各类文档直传至 Muse 云端工作区（最大 20 MB）")
                  : isCueDirect
                    ? t("支持图片与各类文档直传至 Cue 云端会话（最大 25 MB）")
                    : t("支持 PDF、代码、文档与表格（最大 25 MB）")}
              </Text>
            </View>
            <ChevronIcon size={13} color={INK.meta} />
          </Pressable>

          {/* Full-width Ephemeral Secret Card */}
          <Pressable
            testID="composer-ephemeral-secret-tile"
            accessibilityRole="button"
            accessibilityLabel={t("阅后即焚密文投递")}
            disabled={Boolean(thread.typing)}
            style={({ pressed }) => [styles.attachFileCard, thread.typing && styles.attachCardDisabled, pressed && styles.attachTilePressed]}
            onPress={() => {
              if (thread.typing) return;
              void Haptics.selectionAsync?.().catch(() => undefined);
              setAttaching(false);
              setTimeout(() => {
                if (mounted.current) setSecretOpen(true);
              }, 160);
            }}
          >
            <View style={[styles.attachFileIcon, { backgroundColor: 'rgba(124, 58, 237, 0.14)' }]}>
              <ShieldIcon size={19} color="#7c3aed" />
            </View>
            <View style={styles.attachFileCopy}>
              <Text style={styles.attachFileTitle}>{t("密文投递（阅后即焚）")}</Text>
              <Text style={styles.attachFileSub} numberOfLines={1}>
                {t("账号密码、验证码或 API Key 仅内存直发，本地不落盘")}
              </Text>
            </View>
            <ChevronIcon size={13} color={INK.meta} />
          </Pressable>

          {/* Bottom Quick Utility Row */}
          <View style={styles.attachUtilRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("粘贴剪贴板")}
              style={({ pressed }) => [styles.attachUtilPill, pressed && styles.attachTilePressed]}
              onPress={() => void pasteClipboard()}
            >
              <ClipboardPasteIcon size={15} color={C.text} />
              <Text style={styles.attachUtilText} numberOfLines={1}>{t("粘贴剪贴板")}</Text>
            </Pressable>

            <Pressable
              testID="composer-location-btn"
              accessibilityRole="button"
              accessibilityLabel={t("发位置问路")}
              disabled={locating}
              style={({ pressed }) => [styles.attachUtilPill, pressed && styles.attachTilePressed]}
              onPress={() => void insertCurrentLocationForRoute()}
            >
              <Text style={styles.attachUtilText} numberOfLines={1}>
                {locating ? t("定位中…") : t("发位置问路")}
              </Text>
            </Pressable>

            {onStartVoiceCall ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("实时语音通话")}
                style={({ pressed }) => [styles.attachUtilPill, styles.attachUtilAccent, pressed && styles.attachTilePressed]}
                onPress={() => {
                  void Haptics.selectionAsync?.().catch(() => undefined);
                  setAttaching(false);
                  setTimeout(() => onStartVoiceCall(), 160);
                }}
              >
                {usePhoneIcon ? <PhoneIcon size={15} color={C.text} /> : <VoiceWaveIcon size={15} color={C.text} />}
                <Text style={styles.attachUtilText} numberOfLines={1}>{t("实时语音通话")}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </Sheet>

      <Sheet
        visible={secretOpen}
        onClose={() => {
          setSecretOpen(false);
          setSecretVisible(false);
        }}
      >
        <View style={styles.attachSheet} testID="composer-ephemeral-secret-sheet">
          <View style={styles.attachHeader}>
            <View style={styles.attachHeaderCopy}>
              <Text style={styles.attachHeaderTitle}>{t("阅后即焚密文投递")}</Text>
              <Text style={styles.attachHeaderSub} numberOfLines={2}>
                {t("敏感凭证仅在内存中直发给智能体，聊天记录与手机缓存只保留脱敏回执，绝不保存明文。")}
              </Text>
            </View>
            <Pressable
              style={({ pressed }) => [styles.attachCloseBtn, pressed && styles.attachTilePressed]}
              onPress={() => {
                setSecretOpen(false);
                setSecretVisible(false);
              }}
              accessibilityRole="button"
              accessibilityLabel={t("关闭")}
            >
              <CloseIcon size={12} color={INK.quiet} />
            </Pressable>
          </View>

          <View style={styles.secretChipRow}>
            {(['登录密码', '验证码', 'API Key', 'Cookie / Token'] as const).map(chip => {
              const selected = secretLabel === chip;
              return (
                <Pressable
                  key={chip}
                  accessibilityRole="button"
                  onPress={() => setSecretLabel(chip)}
                  style={[styles.secretChip, selected && styles.secretChipOn]}
                >
                  <Text style={[styles.secretChipText, selected && styles.secretChipTextOn]}>
                    {t(chip)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <TextInput
            keyboardAppearance={scheme}
            value={secretAccount}
            onChangeText={setSecretAccount}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={t("账号 / 用户名（可选，本地自动打码）")}
            placeholderTextColor={INK.meta}
            style={styles.secretInput}
          />

          <View style={styles.secretValueRow}>
            <TextInput
              testID="composer-ephemeral-secret-input"
              keyboardAppearance={scheme}
              value={secretValue}
              onChangeText={setSecretValue}
              secureTextEntry={!secretVisible}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder={t("密文内容（必填，发送后立即清空）")}
              placeholderTextColor={INK.meta}
              style={[styles.secretInput, { flex: 1, marginBottom: 0 }]}
            />
            <Pressable
              accessibilityRole="button"
              onPress={() => setSecretVisible(v => !v)}
              style={({ pressed }) => [styles.secretEyeBtn, pressed && styles.attachTilePressed]}
            >
              <Text style={styles.secretEyeText}>{secretVisible ? t("隐藏") : t("显示")}</Text>
            </Pressable>
          </View>

          <TextInput
            keyboardAppearance={scheme}
            value={secretNote}
            onChangeText={setSecretNote}
            placeholder={t("使用说明（可选，例如：用于登录某网站）")}
            placeholderTextColor={INK.meta}
            style={styles.secretInput}
          />

          <Pressable
            testID="composer-ephemeral-secret-send"
            accessibilityRole="button"
            disabled={!secretValue.trim() || Boolean(thread.typing)}
            style={({ pressed }) => [
              styles.secretSendBtn,
              (!secretValue.trim() || thread.typing) && styles.attachCardDisabled,
              pressed && styles.attachTilePressed,
            ]}
            onPress={() => {
              if (!secretValue.trim() || thread.typing) return;
              const payload = buildEphemeralSecretPayload({
                label: secretLabel,
                account: secretAccount,
                secret: secretValue,
                note: secretNote,
              });
              setSecretValue('');
              setSecretAccount('');
              setSecretNote('');
              setSecretVisible(false);
              setSecretOpen(false);
              void Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
              onSend({
                text: payload.receiptText,
                wireText: payload.wireText,
                ephemeralSecret: true,
              });
            }}
          >
            <Text style={styles.secretSendText}>{t("阅后即焚发送")}</Text>
          </Pressable>
        </View>
      </Sheet>
    </View>
  );
}

const useStyles = themedStyles(({ C, INK, atmosphere }) => ({
  dock: { paddingTop: 10, paddingHorizontal: 14, paddingBottom: 14 },
  replyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.hairline,
    backgroundColor: C.cardRaised,
    shadowColor: '#0f172a',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  replyAccent: {
    width: 3.5,
    alignSelf: 'stretch',
    borderRadius: 2,
    backgroundColor: C.paper,
  },
  replyBody: { flex: 1, minWidth: 0, gap: 1 },
  replyAuthor: { fontSize: 12, fontWeight: '600', color: C.text },
  replySnippet: { fontSize: 12.5, color: C.text2 },
  replyClose: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.hover,
  },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 9 },
  composer: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 6,
    minHeight: 50,
    padding: 5,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
    borderRadius: 27,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    shadowColor: '#0f172a',
    shadowOpacity: atmosphere ? 0.1 : 0.06,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
  },
  button: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 19 },
  btnPressed: { opacity: 0.78, transform: [{ scale: 0.93 }] },
  attach: {
    width: 50, height: 50, alignItems: 'center', justifyContent: 'center', borderRadius: 25,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised, borderWidth: 1, borderColor: atmosphere ? atmosphere.glassBorder : C.hairline,
    shadowColor: '#0f172a',
    shadowOpacity: atmosphere ? 0.1 : 0.06,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
  },
  cream: { backgroundColor: C.text },
  microphone: { backgroundColor: C.hover },
  input: {
    flex: 1, minWidth: 0, minHeight: INPUT_MIN, maxHeight: INPUT_MAX,
    paddingHorizontal: 11, paddingTop: 9, paddingBottom: 9,
    color: C.text, fontSize: 16, lineHeight: 22, textAlignVertical: 'top',
  },

  roster: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: '100%',
    marginBottom: 7,
    zIndex: 40,
    padding: 4,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 13,
    backgroundColor: C.field,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 6,
    paddingHorizontal: 7,
    borderRadius: 8,
  },
  optionActive: { backgroundColor: C.field2 },
  optionName: { color: C.text, fontSize: 12 },
  optionRole: {
    marginLeft: 'auto',
    color: INK.quiet,
    fontSize: 8,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },

  attachSheet: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 12, gap: 12 },
  attachHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  attachHeaderCopy: { flex: 1, minWidth: 0, gap: 2 },
  attachHeaderTitle: { fontSize: 17, fontWeight: '700', color: C.text, letterSpacing: -0.25 },
  attachHeaderSub: { fontSize: 12.5, color: INK.quiet },
  attachCloseBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: C.hover,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachHeroRow: { flexDirection: 'row', gap: 10 },
  attachHeroCard: {
    flex: 1,
    paddingVertical: 18,
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'flex-start',
    gap: 4,
  },
  attachHeroBlue: {
    backgroundColor: 'rgba(59, 130, 246, 0.08)',
    borderColor: 'rgba(59, 130, 246, 0.18)',
  },
  attachHeroGreen: {
    backgroundColor: 'rgba(16, 185, 129, 0.08)',
    borderColor: 'rgba(16, 185, 129, 0.18)',
  },
  attachHeroIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  attachHeroTitle: { fontSize: 15.5, fontWeight: '700', color: C.text },
  attachHeroSub: { fontSize: 12, color: INK.quiet },
  attachFileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 14,
    borderRadius: 18,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  attachFileIcon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachFileCopy: { flex: 1, minWidth: 0, gap: 2 },
  attachFileTitle: { fontSize: 15, fontWeight: '600', color: C.text },
  attachFileSub: { fontSize: 12, color: INK.quiet },
  attachUtilRow: { flexDirection: 'row', gap: 10 },
  attachUtilPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 15,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  attachUtilAccent: {
    backgroundColor: C.hover,
  },
  attachUtilText: { fontSize: 13.5, fontWeight: '600', color: C.text },
  attachCardDisabled: { opacity: 0.45 },
  attachTilePressed: { opacity: 0.72, transform: [{ scale: 0.97 }] },
  secretChipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  secretChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  secretChipOn: {
    backgroundColor: '#7c3aed',
    borderColor: '#7c3aed',
  },
  secretChipText: { fontSize: 12, fontWeight: '600', color: INK.quiet },
  secretChipTextOn: { color: '#ffffff' },
  secretInput: {
    minHeight: 42,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.cardRaised,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: C.text,
    fontSize: 14,
  },
  secretValueRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  secretEyeBtn: {
    minHeight: 42,
    paddingHorizontal: 12,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.cardRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secretEyeText: { fontSize: 12.5, fontWeight: '600', color: INK.quiet },
  secretSendBtn: {
    marginTop: 2,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
    borderRadius: 15,
    backgroundColor: '#7c3aed',
  },
  secretSendText: { fontSize: 14.5, fontWeight: '700', color: '#ffffff' },

  recorder: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 54,
    padding: 6,
    borderWidth: 1,
    borderColor: 'rgba(255,95,87,0.16)',
    borderRadius: 27,
    backgroundColor: C.recording,
  },
  round: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 20 },
  cancel: { backgroundColor: C.recordingButton },
  sendButton: { backgroundColor: C.paper },
  transcript: { flex: 1, minWidth: 0, color: C.recordingInk, fontSize: 15, lineHeight: 20 },
  transcriptHint: { opacity: 0.7 },
  recordTimer: { color: C.recordingInk, fontSize: 11.5, fontWeight: '600', fontVariant: ['tabular-nums'] },
  waveform: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    width: 31,
    height: 24,
    overflow: 'hidden',
  },
  bar: { width: 3.2, borderRadius: 2, backgroundColor: C.recordingInk },
}), false);
