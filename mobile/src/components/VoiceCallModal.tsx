import { useCallback, useEffect, useId, useRef, useState, type ComponentRef } from 'react';
import {
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { createDictation, type DictationError, type DictationStartOptions, type DictationState } from '../dictation';
import { getDictationRecognizer } from '../dictationDevice';
import { localeTag, t, useTranslation } from '../i18n';
import { addCueOfficialVoiceListener, cueNative } from '../cueNative';
import { addMuseGatewayListener, addMuseOfficialVoiceListener, museJson, museNative } from '../museNative';
import {
  museEventMessageId,
  museEventName,
  museEventPayload,
  museEventSessionId,
  museEventText,
  museEventTimestampMs,
} from '../museEvents';
import { getProviderForBot, resolveOfficialVoiceForBot } from '../providers';
import {
  extractSpeakableSentences,
  prepareCallVoiceAudio,
  speakCallReply,
  stopReplySpeech,
} from '../speechDevice';
import type { Bot, Message, Thread } from '../data';
import { BotAvatar } from './BotAvatar';
import { isNativeNebulaAvailable, NativeNebulaBackdrop } from './NativeNebulaBackdrop';
import { AdaptiveVoiceActivityDetector } from '../adaptiveVad';
import { useVoiceCallStyle } from '../voiceStyleStore';
import { ArrowUpIcon, ChatBubbleIcon, ChevronDownIcon, ChevronIcon, HangUpIcon, KeyboardIcon, MicIcon, MicOffIcon, SparklesIcon, StopIcon, VolumeIcon } from './Icons';

type VoicePhase = 'listening' | 'thinking' | 'speaking' | 'muted' | 'error';
type CallVoiceMode = 'official' | 'local';

const IDLE_DICTATION: DictationState = { phase: 'idle', transcript: '', volume: 0 };

const VOICE_CALL_IOS_CATEGORY: DictationStartOptions['iosCategory'] = {
  category: 'playAndRecord',
  categoryOptions: ['defaultToSpeaker', 'allowBluetooth', 'mixWithOthers'],
  mode: 'voiceChat',
};

const WAVE_HEIGHTS = [10, 18, 25, 30, 25, 18, 10];
const WAVE_BAND_MAP = [0, 1, 2, 3, 2, 1, 0];

function isNonSpeechCallCaption(raw: string): boolean {
  const s = (raw || '').trim();
  if (!s) return true;
  // Pure time: 12:34, 12:34:56, 12:34:56.78
  if (/^\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?$/.test(s)) return true;
  // Label + time: "01:12", "Voice 12:34"
  if (/^[\w\s()（）·.\-]{1,28}\s+\d{1,2}:\d{2}(?::\d{2})?$/.test(s)) return true;
  // Date + time: "2026-12-20 01:12", "2026/12/20 01:12:35", "12月20日 01:12", "Dec 20, 2026 1:12 AM", "今天 01:12", "昨天 23:40"
  if (/^\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?(?:[T\s,]+(?:\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:\s*[APap][Mm])?)(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(s)) return true;
  if (/^\d{1,2}[-/.月]\d{1,2}日?(?:\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?)?$/.test(s)) return true;
  if (/^(?:今天|昨天|前天|刚刚|Today|Yesterday)\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?$/i.test(s)) return true;
  if (/^[A-Za-z]{3,9}\s+\d{1,2}(?:,\s*\d{4})?(?:\s+(?:at\s+)?\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?)?$/i.test(s)) return true;
  // Synthetic call-state markers emitted by Muse / WebRTC upon connect/disconnect (e.g. "call in", "[call in]", "Call connected")
  const stripped = s.replace(/^[\[\(\{<「【\s]+|[\]\)\}>」】.!！。·…\s]+$/g, '').trim();
  if (/^(?:call[\s_-]*in(?:\s+progress)?|calling[\s_-]*in|call[\s_-]*out|in[\s_-]*call|voice[\s_-]*call|call[\s_-]*(?:started|connected|ended)|joined[\s_-]*call|通话已接通|通话开始|语音通话)$/i.test(stripped)) {
    return true;
  }
  return false;
}

function normalizeCallCaptionCompare(raw: string): string {
  return String(raw || '')
    .replace(/\s+/g, '')
    .replace(/[，。！？、,.!?;；:："'“”‘’()（）]/g, '')
    .trim()
    .toLowerCase();
}

function cleanForSpeech(raw: string): string {
  return (raw || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_~#>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1200);
}

function formatCallDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function voiceErrorLabel(err: DictationError): string {
  switch (err) {
    case 'permission': return t('请在系统设置中允许 Hermes Bot 使用麦克风和语音识别。');
    case 'unavailable': return t('请在 iPhone 设置中开启 Siri 与听写，或点右上角键盘输入。');
    case 'network': return t('语音识别网络波动，可点重试或切换键盘输入。');
    case 'unsupported-language': return t('当前系统语言暂不支持语音识别，可切换键盘输入。');
    case 'busy': return t('音频会话正忙，请轻点重试。');
    default: return t('语音输入失败，请重试或改用键盘输入。');
  }
}

/**
 * Full-screen live voice conversation mode:
 * defaults to Muse's headless Official Cloud Voice on iOS for Muse bots (with live captions),
 * and switches seamlessly to local streaming TTS + dictation + inline keyboard fallback.
 */
export function VoiceCallModal({
  visible,
  expandNonce = 0,
  incomingReminder,
  onClose,
  onCallEnded,
  onOpenChat,
  thread,
  bot,
  messages,
  onSend,
  onStop,
}: {
  visible: boolean;
  expandNonce?: number;
  incomingReminder?: string;
  onClose: () => void;
  onCallEnded?: (summary?: {
    durationSec: number;
    turns: Array<{ role: 'user' | 'assistant'; text: string }>;
    startedAt?: number;
    endedAt?: number;
  }) => void;
  onOpenChat?: () => void;
  thread: Thread;
  bot?: Bot;
  messages: Message[];
  onSend: (text: string) => void;
  onStop: () => void;
}) {
  useTranslation();
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const provider = getProviderForBot(bot);
  const voiceCopy = provider.voiceCopy;
  const isMuse = provider.id === 'muse';
  const isOfficialCloudBot = provider.capabilities.supportsOfficialVoiceCall;
  const museAccountId = isMuse ? (bot?.nativeBinding?.accountId || '') : '';
  const officialAccountId = bot?.nativeBinding?.accountId || '';
  const officialSessionId = isMuse
    ? thread.sessionId
    : (thread.sessionId || bot?.nativeBinding?.sessionId || '');
  const officialVoice = resolveOfficialVoiceForBot(bot, {
    museNative,
    addMuseOfficialVoiceListener,
    cueNative,
    addCueOfficialVoiceListener,
  });
  const canOfficialVoice = Boolean(
    officialVoice?.isAvailable({
      accountId: officialAccountId,
      sessionId: officialSessionId,
    }),
  );
  const preferOfficialMode = canOfficialVoice || isOfficialCloudBot;
  const needsOfficialSession = Boolean(voiceCopy?.missingSession);
  const hasOfficialSession = !needsOfficialSession || Boolean(officialSessionId);

  const [voiceMode, setVoiceMode] = useState<CallVoiceMode>(() => (preferOfficialMode ? 'official' : 'local'));
  const [officialConnected, setOfficialConnected] = useState(false);
  const [officialRetryNonce, setOfficialRetryNonce] = useState(0);
  const [officialStageText, setOfficialStageText] = useState('');
  const [phase, setPhase] = useState<VoicePhase>('listening');
  const [muted, setMuted] = useState(false);
  const [speakerEnabled, setSpeakerEnabled] = useState(true);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [textDraft, setTextDraft] = useState('');
  const [dictation, setDictation] = useState<DictationState>(IDLE_DICTATION);
  const [captionText, setCaptionText] = useState('');
  const [captionRole, setCaptionRole] = useState<'user' | 'assistant' | null>(null);
  const [userCaptionText, setUserCaptionText] = useState('');
  const [userCaptionFinal, setUserCaptionFinal] = useState(true);
  const [assistantCaptionText, setAssistantCaptionText] = useState('');
  const userCaptionTextRef = useRef('');
  userCaptionTextRef.current = userCaptionText;
  const assistantCaptionTextRef = useRef('');
  assistantCaptionTextRef.current = assistantCaptionText;
  const [statusHint, setStatusHint] = useState('');
  const [errorText, setErrorText] = useState('');
  const [avatarReactionKey, setAvatarReactionKey] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [minimized, setMinimized] = useState(false);
  const [miniDocked, setMiniDocked] = useState(false);
  const [miniSide, setMiniSide] = useState<'left' | 'right'>('right');
  const [officialAudioLevel, setOfficialAudioLevel] = useState<{ input: number; output: number }>({ input: 0, output: 0 });
  const [micRecovering, setMicRecovering] = useState(false);
  const { voiceStyle, setVoiceStyle } = useVoiceCallStyle();
  const [fireworksBurstNonce, setFireworksBurstNonce] = useState(0);
  const isFireworksStyle = voiceStyle === 'fireworks';
  const isSkyWheelStyle = voiceStyle === 'skywheel';
  const isStardustStyle = voiceStyle === 'nebula';
  const orbCoreSize = keyboardOpen ? 116 : 198;
  const orbTouchSize = keyboardOpen ? 136 : 254;
  const orbTouchRef = useRef<ComponentRef<typeof Pressable> | null>(null);
  const [hubLayout, setHubLayout] = useState<{ x: number; y: number; r: number }>(() => ({
    x: 0.5,
    y: keyboardOpen ? 0.27 : 0.38,
    r: orbCoreSize / (2 * Math.max(1, winHeight)),
  }));

  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const officialSessionIdRef = useRef(officialSessionId);
  officialSessionIdRef.current = officialSessionId;
  const officialVoiceRef = useRef(officialVoice);
  officialVoiceRef.current = officialVoice;
  const clearTimerRef = useRef<typeof clearTimer | null>(null);
  const flashStatusHintRef = useRef<typeof flashStatusHint | null>(null);
  const voiceModeRef = useRef(voiceMode);
  voiceModeRef.current = voiceMode;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const speakerRef = useRef(speakerEnabled);
  speakerRef.current = speakerEnabled;
  const keyboardOpenRef = useRef(keyboardOpen);
  keyboardOpenRef.current = keyboardOpen;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const onSendRef = useRef(onSend);
  onSendRef.current = onSend;
  const onCallEndedRef = useRef(onCallEnded);
  onCallEndedRef.current = onCallEnded;
  const displayNameRef = useRef(bot?.name || thread.name);
  displayNameRef.current = bot?.name || thread.name;
  const incomingReminderRef = useRef('');
  incomingReminderRef.current = (incomingReminder || '').trim();
  const incomingReminderSpokenRef = useRef(false);

  const controllerRef = useRef<ReturnType<typeof createDictation> | null>(null);
  const adaptiveVadRef = useRef<AdaptiveVoiceActivityDetector | null>(null);
  if (!adaptiveVadRef.current) adaptiveVadRef.current = new AdaptiveVoiceActivityDetector();
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speakWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const awaitingReplyRef = useRef(false);
  const sawTypingRef = useRef(false);
  const seenMsgIdsRef = useRef<Set<string>>(new Set());
  const lastSpokenIdRef = useRef<string>('');
  const autoRetryCountRef = useRef(0);
  const onDeviceFallbackRef = useRef(false);
  const localeFallbackIndexRef = useRef(0);
  const officialClosedByUserRef = useRef(false);
  const officialHadConnectedRef = useRef(false);
  const officialConnectedRef = useRef(false);
  const officialAutoReconnectRef = useRef(0);
  const initialConnectRetryRef = useRef(0);
  const officialBaselineIdsRef = useRef<Set<string>>(new Set());
  const officialMirroredTextRef = useRef<{ userId: string; userLen: number; assistantId: string; assistantLen: number }>({
    userId: '',
    userLen: 0,
    assistantId: '',
    assistantLen: 0,
  });
  const lastWebRtcUserCaptionAtRef = useRef(0);
  const lastWebRtcAssistantCaptionAtRef = useRef(0);
  const captionRoleRef = useRef<'user' | 'assistant' | null>(null);
  captionRoleRef.current = captionRole;
  const officialStreamBufRef = useRef<Record<string, string>>({});
  const captionScrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const userCaptionScrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const elapsedSecRef = useRef(0);
  elapsedSecRef.current = elapsedSec;
  const callStartedAtRef = useRef(0);
  const hangUpEmittedRef = useRef(false);
  const callTranscriptRef = useRef<Array<{ role: 'user' | 'assistant'; text: string; final?: boolean }>>([]);
  const recordTranscriptTurn = useCallback((role: 'user' | 'assistant', rawText: string, isFinal = false) => {
    const clean = String(rawText || '').trim();
    if (!clean || isNonSpeechCallCaption(clean)) return;
    const list = callTranscriptRef.current;
    const last = list[list.length - 1];
    if (last && last.role === role) {
      if (last.text === clean) {
        if (isFinal) last.final = true;
        return;
      }
      if (!last.final || clean.startsWith(last.text) || last.text.startsWith(clean)) {
        if (!(last.final && last.text.startsWith(clean))) {
          last.text = clean;
        }
        last.final = Boolean(last.final || isFinal);
        return;
      }
    }
    list.push({ role, text: clean, final: Boolean(isFinal) });
    if (list.length > 80) list.splice(0, list.length - 80);
  }, []);
  const buildCallSummarySnapshot = useCallback(() => {
    const endedAt = Date.now();
    const startedAt = callStartedAtRef.current || endedAt;
    const wallSec = callStartedAtRef.current > 0
      ? Math.max(0, Math.round((endedAt - callStartedAtRef.current) / 1000))
      : 0;
    const rawDuration = Math.max(elapsedSecRef.current, wallSec);
    const turns = callTranscriptRef.current.map(({ role, text }) => ({ role, text }));
    const durationSec = rawDuration === 0 && (officialHadConnectedRef.current || turns.length > 0)
      ? 1
      : rawDuration;
    return {
      durationSec,
      turns,
      startedAt,
      endedAt,
    };
  }, []);

  const speakGenRef = useRef(0);
  const speechQueueRef = useRef<string[]>([]);
  const isSpeakingChunkRef = useRef(false);
  const activeReplyIdRef = useRef('');
  const consumedCharsRef = useRef(0);
  const replyFinishedRef = useRef(false);

  const coreBreathAnim = useRef(new Animated.Value(1)).current;
  const orbPressAnim = useRef(new Animated.Value(1)).current;
  const stageEntryAnim = useRef(new Animated.Value(1)).current;
  const orbitSpinAnim = useRef(new Animated.Value(0)).current;
  const liveDotPulseAnim = useRef(new Animated.Value(0)).current;
  const drift1Anim = useRef(new Animated.Value(0)).current;
  const drift2Anim = useRef(new Animated.Value(0)).current;
  const drift3Anim = useRef(new Animated.Value(0)).current;
  const statusEntryAnim = useRef(new Animated.Value(1)).current;
  const captionEntryAnim = useRef(new Animated.Value(1)).current;
  const ripple1Anim = useRef(new Animated.Value(0)).current;
  const ripple2Anim = useRef(new Animated.Value(0)).current;
  const ripple3Anim = useRef(new Animated.Value(0)).current;
  const waveBands = useRef([
    new Animated.Value(0.42),
    new Animated.Value(0.55),
    new Animated.Value(0.68),
    new Animated.Value(0.52),
  ]).current;

  const pillWidth = Math.min(Math.max(240, winWidth - 28), 344);
  const dockWidth = 58;
  const miniHeight = 64;
  const minFloatY = Math.max(54, insets.top + 12);
  const maxFloatY = Math.max(minFloatY + 40, winHeight - insets.bottom - miniHeight - 16);
  const defaultFloatX = Math.max(14, Math.round((winWidth - pillWidth) / 2));
  const defaultFloatY = Math.min(maxFloatY, Math.max(minFloatY, insets.top + 66));

  const miniX = useRef(new Animated.Value(defaultFloatX)).current;
  const miniY = useRef(new Animated.Value(defaultFloatY)).current;
  const miniPosRef = useRef({ x: defaultFloatX, y: defaultFloatY });
  const miniDragOriginRef = useRef({ x: defaultFloatX, y: defaultFloatY });
  const miniDraggedRef = useRef(false);
  const miniDockedRef = useRef(miniDocked);
  miniDockedRef.current = miniDocked;
  const miniSideRef = useRef(miniSide);
  miniSideRef.current = miniSide;
  const floatBoundsRef = useRef({
    winWidth,
    pillWidth,
    dockWidth,
    minFloatY,
    maxFloatY,
  });
  floatBoundsRef.current = { winWidth, pillWidth, dockWidth, minFloatY, maxFloatY };

  const animateMiniTo = useCallback((targetX: number, targetY: number) => {
    miniPosRef.current = { x: targetX, y: targetY };
    Animated.parallel([
      Animated.spring(miniX, {
        toValue: targetX,
        tension: 110,
        friction: 14,
        useNativeDriver: true,
      }),
      Animated.spring(miniY, {
        toValue: targetY,
        tension: 110,
        friction: 14,
        useNativeDriver: true,
      }),
    ]).start();
  }, [miniX, miniY]);

  const handleDockToSide = useCallback((preferredSide?: 'left' | 'right') => {
    const b = floatBoundsRef.current;
    const currentCenter = miniPosRef.current.x + b.pillWidth / 2;
    const side: 'left' | 'right' = preferredSide ?? (currentCenter < b.winWidth / 2 ? 'left' : 'right');
    const targetX = side === 'left' ? 0 : Math.max(0, b.winWidth - b.dockWidth);
    const targetY = Math.min(b.maxFloatY, Math.max(b.minFloatY, miniPosRef.current.y));
    void Haptics.selectionAsync?.().catch(() => undefined);
    setMiniSide(side);
    setMiniDocked(true);
    animateMiniTo(targetX, targetY);
  }, [animateMiniTo]);

  const handleUndockFromSide = useCallback(() => {
    const b = floatBoundsRef.current;
    const side = miniSideRef.current;
    const targetX = side === 'left' ? 14 : Math.max(14, b.winWidth - b.pillWidth - 14);
    const targetY = Math.min(b.maxFloatY, Math.max(b.minFloatY, miniPosRef.current.y));
    void Haptics.selectionAsync?.().catch(() => undefined);
    setMiniDocked(false);
    animateMiniTo(targetX, targetY);
  }, [animateMiniTo]);

  const miniPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_evt, gesture) =>
        Math.abs(gesture.dx) > 6 || Math.abs(gesture.dy) > 6,
      onPanResponderGrant: () => {
        miniDragOriginRef.current = { ...miniPosRef.current };
        miniDraggedRef.current = false;
      },
      onPanResponderMove: (_evt, gesture) => {
        miniDraggedRef.current = true;
        const b = floatBoundsRef.current;
        const nextX = miniDragOriginRef.current.x + gesture.dx;
        const nextY = Math.min(b.maxFloatY, Math.max(b.minFloatY, miniDragOriginRef.current.y + gesture.dy));
        miniPosRef.current = { x: nextX, y: nextY };
        miniX.setValue(nextX);
        miniY.setValue(nextY);
      },
      onPanResponderRelease: (_evt, gesture) => {
        const b = floatBoundsRef.current;
        const rawX = miniDragOriginRef.current.x + gesture.dx;
        const clampedY = Math.min(b.maxFloatY, Math.max(b.minFloatY, miniDragOriginRef.current.y + gesture.dy));
        if (miniDockedRef.current) {
          const dockedLeft = miniSideRef.current === 'left';
          if ((dockedLeft && rawX > 44) || (!dockedLeft && rawX + b.dockWidth < b.winWidth - 44)) {
            const side: 'left' | 'right' = rawX + b.dockWidth / 2 < b.winWidth / 2 ? 'left' : 'right';
            const targetX = side === 'left' ? 14 : Math.max(14, b.winWidth - b.pillWidth - 14);
            setMiniSide(side);
            setMiniDocked(false);
            animateMiniTo(targetX, clampedY);
          } else {
            const side: 'left' | 'right' = rawX + b.dockWidth / 2 < b.winWidth / 2 ? 'left' : 'right';
            const targetX = side === 'left' ? 0 : Math.max(0, b.winWidth - b.dockWidth);
            setMiniSide(side);
            animateMiniTo(targetX, clampedY);
          }
        } else if (rawX < -b.pillWidth * 0.22) {
          setMiniSide('left');
          setMiniDocked(true);
          animateMiniTo(0, clampedY);
        } else if (rawX + b.pillWidth > b.winWidth + b.pillWidth * 0.22) {
          setMiniSide('right');
          setMiniDocked(true);
          animateMiniTo(Math.max(0, b.winWidth - b.dockWidth), clampedY);
        } else {
          const side: 'left' | 'right' = rawX + b.pillWidth / 2 < b.winWidth / 2 ? 'left' : 'right';
          const targetX = side === 'left' ? 14 : Math.max(14, b.winWidth - b.pillWidth - 14);
          setMiniSide(side);
          animateMiniTo(targetX, clampedY);
        }
        setTimeout(() => {
          miniDraggedRef.current = false;
        }, 120);
      },
      onPanResponderTerminate: () => {
        const b = floatBoundsRef.current;
        const clampedY = Math.min(b.maxFloatY, Math.max(b.minFloatY, miniPosRef.current.y));
        const widthForState = miniDockedRef.current ? b.dockWidth : b.pillWidth;
        const pad = miniDockedRef.current ? 0 : 14;
        const side: 'left' | 'right' = miniPosRef.current.x + widthForState / 2 < b.winWidth / 2 ? 'left' : 'right';
        const targetX = side === 'left' ? pad : Math.max(pad, b.winWidth - widthForState - pad);
        setMiniSide(side);
        animateMiniTo(targetX, clampedY);
        setTimeout(() => {
          miniDraggedRef.current = false;
        }, 120);
      },
    }),
  ).current;

  useEffect(() => {
    if (!minimized) return;
    const x = Math.max(14, Math.round((winWidth - pillWidth) / 2));
    const y = Math.min(maxFloatY, Math.max(minFloatY, insets.top + 66));
    miniPosRef.current = { x, y };
    miniX.setValue(x);
    miniY.setValue(y);
  }, [minimized, winWidth, pillWidth, minFloatY, maxFloatY, insets.top, miniX, miniY]);

  const rawSvgId = useId();
  const svgPrefix = `vcall-${rawSvgId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const baseBgId = `${svgPrefix}-base`;
  const topGlowId = `${svgPrefix}-top`;
  const sideGlowId = `${svgPrefix}-side`;
  const bottomGlowId = `${svgPrefix}-btm`;
  const drift1GlowId = `${svgPrefix}-d1`;
  const drift2GlowId = `${svgPrefix}-d2`;
  const drift3GlowId = `${svgPrefix}-d3`;

  const clearTimer = useCallback((ref: { current: ReturnType<typeof setTimeout> | null }) => {
    if (ref.current) {
      clearTimeout(ref.current);
      ref.current = null;
    }
  }, []);
  clearTimerRef.current = clearTimer;

  const flashStatusHint = useCallback((hint: string) => {
    clearTimer(hintTimerRef);
    setStatusHint(hint);
    hintTimerRef.current = setTimeout(() => {
      if (visibleRef.current) setStatusHint('');
    }, 2800);
  }, [clearTimer]);
  flashStatusHintRef.current = flashStatusHint;

  const snapshotSeenMessages = useCallback(() => {
    const next = new Set<string>();
    for (const msg of messagesRef.current) {
      if (msg.id) next.add(msg.id);
    }
    seenMsgIdsRef.current = next;
  }, []);

  const stopSpeechSafely = useCallback(() => {
    speakGenRef.current += 1;
    speechQueueRef.current = [];
    isSpeakingChunkRef.current = false;
    clearTimer(speakWatchdogRef);
    void stopReplySpeech().catch(() => undefined);
  }, [clearTimer]);

  const beginListening = useCallback((opts?: { forceCancel?: boolean; onDevice?: boolean; locale?: string }) => {
    if (
      !visibleRef.current ||
      voiceModeRef.current !== 'local' ||
      mutedRef.current ||
      awaitingReplyRef.current ||
      keyboardOpenRef.current
    ) {
      return;
    }
    clearTimer(silenceTimerRef);
    clearTimer(retryTimerRef);
    stopSpeechSafely();
    setErrorText('');
    setPhase('listening');

    const startOptions: DictationStartOptions = {
      iosCategory: VOICE_CALL_IOS_CATEGORY,
      ...((opts?.onDevice ?? onDeviceFallbackRef.current) ? { requiresOnDeviceRecognition: true } : {}),
    };
    const localeCandidates = Array.from(new Set([localeTag(), 'zh-Hans-CN', 'en-US']));
    const targetLocale = opts?.locale || localeCandidates[Math.min(localeFallbackIndexRef.current, localeCandidates.length - 1)] || localeTag();

    const attemptStart = (attempt: number) => {
      if (
        !visibleRef.current ||
        voiceModeRef.current !== 'local' ||
        mutedRef.current ||
        awaitingReplyRef.current ||
        keyboardOpenRef.current
      ) {
        return;
      }
      const ctrl = controllerRef.current;
      if (!ctrl) return;
      if (ctrl.isBusy?.()) {
        if (attempt < 12) {
          retryTimerRef.current = setTimeout(() => attemptStart(attempt + 1), 180);
        } else {
          setErrorText(voiceErrorLabel('busy'));
          setPhase('error');
        }
        return;
      }
      void prepareCallVoiceAudio('record', true).finally(() => {
        if (
          !visibleRef.current ||
          voiceModeRef.current !== 'local' ||
          mutedRef.current ||
          awaitingReplyRef.current ||
          keyboardOpenRef.current
        ) {
          return;
        }
        void ctrl.start(targetLocale, startOptions);
      });
    };

    if (opts?.forceCancel) {
      controllerRef.current?.cancel();
      retryTimerRef.current = setTimeout(() => attemptStart(0), 220);
      return;
    }
    attemptStart(0);
  }, [clearTimer, stopSpeechSafely]);

  const pumpSpeechQueue = useCallback(() => {
    if (!visibleRef.current || voiceModeRef.current !== 'local' || !speakerRef.current) {
      isSpeakingChunkRef.current = false;
      speechQueueRef.current = [];
      return;
    }
    if (isSpeakingChunkRef.current) return;

    const nextChunk = speechQueueRef.current.shift();
    if (!nextChunk) {
      isSpeakingChunkRef.current = false;
      if (replyFinishedRef.current && !awaitingReplyRef.current && phaseRef.current === 'speaking') {
        void prepareCallVoiceAudio('record', true).finally(() => {
          if (!visibleRef.current || voiceModeRef.current !== 'local' || awaitingReplyRef.current) return;
          if (!mutedRef.current && !keyboardOpenRef.current) {
            retryTimerRef.current = setTimeout(() => beginListening(), 280);
          } else {
            setPhase(mutedRef.current ? 'muted' : 'listening');
          }
        });
      }
      return;
    }

    isSpeakingChunkRef.current = true;
    if (controllerRef.current?.isBusy?.()) {
      controllerRef.current.cancel();
    }
    const gen = ++speakGenRef.current;
    clearTimer(speakWatchdogRef);
    setPhase('speaking');
    speakWatchdogRef.current = setTimeout(() => {
      if (!visibleRef.current || gen !== speakGenRef.current) return;
      isSpeakingChunkRef.current = false;
      pumpSpeechQueue();
    }, Math.max(12_000, nextChunk.length * 380));

    speakCallReply(
      nextChunk,
      {
        onDone: () => {
          if (!visibleRef.current || gen !== speakGenRef.current) return;
          clearTimer(speakWatchdogRef);
          isSpeakingChunkRef.current = false;
          pumpSpeechQueue();
        },
        onStopped: () => {
          if (gen !== speakGenRef.current) return;
          clearTimer(speakWatchdogRef);
          isSpeakingChunkRef.current = false;
        },
        onError: () => {
          if (!visibleRef.current || gen !== speakGenRef.current) return;
          clearTimer(speakWatchdogRef);
          isSpeakingChunkRef.current = false;
          pumpSpeechQueue();
        },
      },
      { loudspeaker: true, accountId: museAccountId || undefined, allowLocalFallback: !isMuse },
    );
  }, [beginListening, clearTimer, isMuse, museAccountId]);

  const enqueueSpeechChunks = useCallback((rawChunks: string[]) => {
    if (!visibleRef.current || voiceModeRef.current !== 'local' || !speakerRef.current || rawChunks.length === 0) return;
    let added = 0;
    for (const raw of rawChunks) {
      const cleaned = cleanForSpeech(raw);
      if (cleaned) {
        speechQueueRef.current.push(cleaned);
        added += 1;
      }
    }
    if (added > 0 && !isSpeakingChunkRef.current) {
      pumpSpeechQueue();
    }
  }, [pumpSpeechQueue]);

  const dispatchUserPrompt = useCallback((rawText: string) => {
    const clean = rawText.trim();
    if (!visibleRef.current || !clean) return;
    clearTimer(silenceTimerRef);
    clearTimer(retryTimerRef);
    stopSpeechSafely();
    activeReplyIdRef.current = '';
    consumedCharsRef.current = 0;
    replyFinishedRef.current = false;
    autoRetryCountRef.current = 0;
    snapshotSeenMessages();
    void Haptics.selectionAsync?.().catch(() => undefined);
    setErrorText('');
    setCaptionRole('user');
    setCaptionText(clean);
    setUserCaptionText(clean);
    setUserCaptionFinal(true);
    setAssistantCaptionText('');
    recordTranscriptTurn('user', clean, true);
    awaitingReplyRef.current = true;
    sawTypingRef.current = false;
    setPhase('thinking');
    onSendRef.current(clean);
  }, [clearTimer, recordTranscriptTurn, snapshotSeenMessages, stopSpeechSafely]);

  // Re-expand full-screen modal when caller triggers voice call again while minimized
  useEffect(() => {
    if (expandNonce > 0 && visible) {
      setMinimized(false);
      setMiniDocked(false);
    }
  }, [expandNonce, visible]);

  // Reset modal session state whenever visibility flips
  useEffect(() => {
    if (!visible) {
      clearTimer(silenceTimerRef);
      clearTimer(retryTimerRef);
      clearTimer(hintTimerRef);
      officialClosedByUserRef.current = true;
      officialHadConnectedRef.current = false;
      officialConnectedRef.current = false;
      officialAutoReconnectRef.current = 0;
      setMinimized(false);
      setMiniDocked(false);
      setElapsedSec(0);
      elapsedSecRef.current = 0;
      callStartedAtRef.current = 0;
      callTranscriptRef.current = [];
      setOfficialConnected(false);
      setKeyboardOpen(false);
      setTextDraft('');
      setDictation(IDLE_DICTATION);
      setCaptionText('');
      setCaptionRole(null);
      setUserCaptionText('');
      setUserCaptionFinal(true);
      setAssistantCaptionText('');
      setStatusHint('');
      setErrorText('');
      setOfficialAudioLevel({ input: 0, output: 0 });
      setMicRecovering(false);
      incomingReminderSpokenRef.current = false;
      lastWebRtcUserCaptionAtRef.current = 0;
      lastWebRtcAssistantCaptionAtRef.current = 0;
      officialStreamBufRef.current = {};
      officialBaselineIdsRef.current = new Set();
      officialMirroredTextRef.current = { userId: '', userLen: 0, assistantId: '', assistantLen: 0 };
      return;
    }

    const baseIds = new Set<string>();
    for (const msg of messagesRef.current) {
      if (msg.id) baseIds.add(msg.id);
    }
    officialBaselineIdsRef.current = baseIds;
    officialMirroredTextRef.current = { userId: '', userLen: 0, assistantId: '', assistantLen: 0 };
    lastWebRtcUserCaptionAtRef.current = 0;
    lastWebRtcAssistantCaptionAtRef.current = 0;
    officialStreamBufRef.current = {};
    officialClosedByUserRef.current = false;
    officialHadConnectedRef.current = false;
    officialConnectedRef.current = false;
    officialAutoReconnectRef.current = 0;
    initialConnectRetryRef.current = 0;
    hangUpEmittedRef.current = false;
    callTranscriptRef.current = [];
    incomingReminderSpokenRef.current = false;
    callStartedAtRef.current = Date.now();
    elapsedSecRef.current = 0;
    setElapsedSec(0);
    setMinimized(false);
    setMiniDocked(false);
    const initialMode: CallVoiceMode = preferOfficialMode ? 'official' : 'local';
    setVoiceMode(initialMode);
    voiceModeRef.current = initialMode;
    setOfficialConnected(false);
    setOfficialStageText('');
    setKeyboardOpen(false);
    keyboardOpenRef.current = false;
    setMuted(false);
    mutedRef.current = false;
    setSpeakerEnabled(true);
    speakerRef.current = true;
    const initialReminder = incomingReminderRef.current;
    if (initialReminder) {
      setCaptionText(initialReminder);
      setCaptionRole('assistant');
      setUserCaptionText('');
      setUserCaptionFinal(true);
      setAssistantCaptionText(initialReminder);
      recordTranscriptTurn('assistant', initialReminder, true);
    } else {
      setCaptionText('');
      setCaptionRole(null);
      setUserCaptionText('');
      setUserCaptionFinal(true);
      setAssistantCaptionText('');
    }
    setStatusHint('');
    setErrorText('');
    setOfficialAudioLevel({ input: 0, output: 0 });
    setMicRecovering(false);

    const timer = setInterval(() => {
      setElapsedSec(s => {
        const next = s + 1;
        elapsedSecRef.current = next;
        return next;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [visible, preferOfficialMode, clearTimer]);

  // Flush call summary if an active call modal is unmounted directly (e.g., switching to another thread's call)
  useEffect(() => {
    return () => {
      if (hangUpEmittedRef.current) return;
      if (!officialHadConnectedRef.current && callTranscriptRef.current.length === 0) return;
      hangUpEmittedRef.current = true;
      const snapshot = buildCallSummarySnapshot();
      callTranscriptRef.current = [];
      if (snapshot.durationSec > 0 || snapshot.turns.length > 0) {
        onCallEndedRef.current?.(snapshot);
      }
    };
  }, [buildCallSummarySnapshot]);

  // E16 Blur-scale spring entry when opening or expanding full-screen voice modal
  useEffect(() => {
    if (!visible || minimized) return;
    stageEntryAnim.setValue(0);
    Animated.spring(stageEntryAnim, {
      toValue: 1,
      tension: 180,
      friction: 14,
      useNativeDriver: true,
    }).start();
  }, [visible, minimized, stageEntryAnim]);

  // E16 3-layer async ambient aurora drift (13s / 16s / 19s) + orbital spin + E17 live dot pulse
  useEffect(() => {
    if (!visible) return;
    const easeInOut = typeof Easing?.inOut === 'function' ? Easing.inOut(Easing.ease) : undefined;
    const easeOut = typeof Easing?.out === 'function' ? Easing.out(Easing.ease) : undefined;
    const linear = typeof Easing?.linear === 'function' ? Easing.linear : undefined;

    const makeDrift = (val: Animated.Value, ms: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.timing(val, { toValue: 1, duration: ms, ...(easeInOut ? { easing: easeInOut } : {}), useNativeDriver: true }),
          Animated.timing(val, { toValue: 0, duration: ms, ...(easeInOut ? { easing: easeInOut } : {}), useNativeDriver: true }),
        ]),
      );

    const d1 = makeDrift(drift1Anim, 13000);
    const d2 = makeDrift(drift2Anim, 16000);
    const d3 = makeDrift(drift3Anim, 19000);
    d1.start();
    d2.start();
    d3.start();

    orbitSpinAnim.setValue(0);
    const orbitLoop = Animated.loop(
      Animated.timing(orbitSpinAnim, {
        toValue: 1,
        duration: 28000,
        ...(linear ? { easing: linear } : {}),
        useNativeDriver: true,
      }),
    );
    orbitLoop.start();

    liveDotPulseAnim.setValue(0);
    const dotPulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(liveDotPulseAnim, { toValue: 1, duration: 1300, ...(easeOut ? { easing: easeOut } : {}), useNativeDriver: true }),
        Animated.timing(liveDotPulseAnim, { toValue: 0, duration: 0, useNativeDriver: true }),
      ]),
    );
    dotPulseLoop.start();

    return () => {
      d1.stop();
      d2.stop();
      d3.stop();
      orbitLoop.stop();
      dotPulseLoop.stop();
    };
  }, [visible, drift1Anim, drift2Anim, drift3Anim, orbitSpinAnim, liveDotPulseAnim]);

  // E17 / B03 subtle glide-in whenever caption role or error/muted surface switches
  useEffect(() => {
    if (!visible) return;
    const easeOut = typeof Easing?.out === 'function' && (Easing.cubic || Easing.ease)
      ? Easing.out(Easing.cubic || Easing.ease)
      : undefined;
    captionEntryAnim.setValue(0);
    Animated.timing(captionEntryAnim, {
      toValue: 1,
      duration: 280,
      ...(easeOut ? { easing: easeOut } : {}),
      useNativeDriver: true,
    }).start();
  }, [visible, captionRole, Boolean(captionText), Boolean(errorText), muted, captionEntryAnim]);

  // Ambient stage animations: gentle core breath, triple staggered sonar ripples, and 4-band waveform
  useEffect(() => {
    if (!visible) return;
    if (phase === 'speaking' || phase === 'thinking') {
      setAvatarReactionKey(k => k + 1);
    }
    const easeOut = typeof Easing?.out === 'function' ? Easing.out(Easing.ease) : undefined;
    statusEntryAnim.setValue(0);
    Animated.timing(statusEntryAnim, {
      toValue: 1,
      duration: 260,
      ...(easeOut ? { easing: easeOut } : {}),
      useNativeDriver: true,
    }).start();
  }, [visible, phase, statusEntryAnim]);

  useEffect(() => {
    if (!visible) return;
    const easeInOut = typeof Easing?.inOut === 'function' ? Easing.inOut(Easing.ease) : undefined;
    const easeOut = typeof Easing?.out === 'function' ? Easing.out(Easing.ease) : undefined;

    // 1. Subtle container breathing (decoupled from 220ms audio_level ticks so ripples never reset mid-cycle)
    const targetBreath = phase === 'speaking' ? 1.032 : phase === 'thinking' ? 1.018 : 1.012;
    const breathLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(coreBreathAnim, {
          toValue: targetBreath,
          duration: phase === 'speaking' ? 740 : 1450,
          ...(easeInOut ? { easing: easeInOut } : {}),
          useNativeDriver: true,
        }),
        Animated.timing(coreBreathAnim, {
          toValue: 1,
          duration: phase === 'speaking' ? 740 : 1450,
          ...(easeInOut ? { easing: easeInOut } : {}),
          useNativeDriver: true,
        }),
      ]),
    );
    breathLoop.start();

    // 2. Triple staggered sonar ripple rings during active call states (W3_23 / W2_24)
    let ripple1Loop: Animated.CompositeAnimation | null = null;
    let ripple2Loop: Animated.CompositeAnimation | null = null;
    let ripple3Loop: Animated.CompositeAnimation | null = null;
    let ripple2DelayTimer: ReturnType<typeof setTimeout> | null = null;
    let ripple3DelayTimer: ReturnType<typeof setTimeout> | null = null;
    const ripplesActive = phase === 'listening' || phase === 'speaking' || phase === 'thinking';
    if (ripplesActive) {
      const rippleMs = phase === 'speaking' ? 1800 : 2400;
      const makeRippleLoop = (val: Animated.Value) =>
        Animated.loop(
          Animated.sequence([
            Animated.timing(val, {
              toValue: 0,
              duration: 0,
              useNativeDriver: true,
            }),
            Animated.timing(val, {
              toValue: 1,
              duration: rippleMs,
              ...(easeOut ? { easing: easeOut } : {}),
              useNativeDriver: true,
            }),
          ]),
        );
      ripple1Anim.setValue(0);
      ripple1Loop = makeRippleLoop(ripple1Anim);
      ripple1Loop.start();

      ripple2Anim.setValue(0);
      ripple2DelayTimer = setTimeout(() => {
        if (!visibleRef.current) return;
        ripple2Loop = makeRippleLoop(ripple2Anim);
        ripple2Loop.start();
      }, Math.round(rippleMs / 3));

      ripple3Anim.setValue(0);
      ripple3DelayTimer = setTimeout(() => {
        if (!visibleRef.current) return;
        ripple3Loop = makeRippleLoop(ripple3Anim);
        ripple3Loop.start();
      }, Math.round((rippleMs * 2) / 3));
    } else {
      ripple1Anim.setValue(0);
      ripple2Anim.setValue(0);
      ripple3Anim.setValue(0);
    }

    return () => {
      breathLoop.stop();
      ripple1Loop?.stop();
      ripple2Loop?.stop();
      ripple3Loop?.stop();
      if (ripple2DelayTimer) clearTimeout(ripple2DelayTimer);
      if (ripple3DelayTimer) clearTimeout(ripple3DelayTimer);
    };
  }, [visible, phase, coreBreathAnim, ripple1Anim, ripple2Anim, ripple3Anim]);

  useEffect(() => {
    if (!visible) return;
    const easeInOut = typeof Easing?.inOut === 'function' ? Easing.inOut(Easing.ease) : undefined;

    // 3. Staggered 4-band audio equalizer driven by live mic/speaker levels when available
    let waveLoops: Animated.CompositeAnimation[] = [];
    const activeOfficialLevel = voiceMode === 'official'
      ? (phase === 'speaking' ? officialAudioLevel.output : officialAudioLevel.input)
      : 0;
    if (phase === 'listening' && voiceMode === 'local') {
      const normVol = Math.min(1, Math.max(0, dictation.volume));
      const factors = [0.62, 0.78, 0.92, 1.05];
      waveBands.forEach((band, idx) => {
        Animated.timing(band, {
          toValue: 0.36 + normVol * (factors[idx] ?? 0.8),
          duration: 110,
          useNativeDriver: true,
        }).start();
      });
    } else if (voiceMode === 'official' && (phase === 'listening' || phase === 'speaking') && activeOfficialLevel > 0.02) {
      const scaled = Math.min(1, Math.pow(activeOfficialLevel, 0.65));
      const factors = phase === 'speaking' ? [0.64, 0.88, 1.05, 1.24] : [0.58, 0.78, 0.96, 1.12];
      waveBands.forEach((band, idx) => {
        Animated.timing(band, {
          toValue: Math.min(1.42, 0.34 + scaled * (factors[idx] ?? 0.85)),
          duration: 120,
          useNativeDriver: true,
        }).start();
      });
    } else if (phase === 'speaking' || phase === 'listening' || phase === 'thinking') {
      const durations = phase === 'speaking'
        ? [380, 490, 340, 440]
        : phase === 'thinking'
          ? [860, 1020, 780, 940]
          : [760, 920, 700, 840];
      const peaks = phase === 'speaking'
        ? [0.95, 1.15, 1.28, 1.38]
        : phase === 'thinking'
          ? [0.46, 0.58, 0.7, 0.82]
          : [0.54, 0.64, 0.72, 0.78];
      const lows = phase === 'thinking'
        ? [0.24, 0.28, 0.32, 0.26]
        : [0.32, 0.38, 0.44, 0.36];
      waveLoops = waveBands.map((band, idx) => {
        const l = Animated.loop(
          Animated.sequence([
            Animated.timing(band, {
              toValue: peaks[idx] ?? 1.0,
              duration: durations[idx] ?? 420,
              ...(easeInOut ? { easing: easeInOut } : {}),
              useNativeDriver: true,
            }),
            Animated.timing(band, {
              toValue: lows[idx] ?? 0.4,
              duration: Math.round((durations[idx] ?? 420) * 1.05),
              ...(easeInOut ? { easing: easeInOut } : {}),
              useNativeDriver: true,
            }),
          ]),
        );
        l.start();
        return l;
      });
    } else {
      waveBands.forEach(band => band.setValue(0.36));
    }

    return () => {
      waveLoops.forEach(l => l.stop());
    };
  }, [visible, voiceMode, phase, dictation.volume, officialAudioLevel.input, officialAudioLevel.output, waveBands]);

  // Official Cloud Voice WebRTC / LiveKit headless lifecycle + live captions (never falls back to Apple local TTS)
  useEffect(() => {
    const activeOfficialVoice = officialVoiceRef.current;
    if (!visible || voiceMode !== 'official') return;
    if (!activeOfficialVoice || !isOfficialCloudBot) return;
    if (!hasOfficialSession) {
      setOfficialConnected(false);
      setOfficialStageText('');
      setErrorText(voiceCopy?.missingSession?.() ?? '');
      setPhase('error');
      return;
    }
    if (!officialAccountId) return;

    let active = true;
    officialClosedByUserRef.current = false;
    officialConnectedRef.current = false;
    setOfficialConnected(false);
    setOfficialStageText(voiceCopy?.loading() ?? t('正在加载 Muse 通话环境…'));
    setPhase('thinking');
    setErrorText('');

    const stageLabel = (stage?: string) => {
      switch (stage) {
        case 'waiting_button':
          return voiceCopy?.waitingButton() ?? t('正在查找 Muse 通话入口…');
        case 'clicking_call':
          return voiceCopy?.clickingCall() ?? t('正在发起 Muse 通话…');
        case 'joining_rtc':
          return t('正在建立 WebRTC 实时音频连接…');
        case 'reconnecting':
          return voiceCopy?.reconnecting() ?? t('网络波动，正在自动重连 Muse…');
        case 'loading_page':
        default:
          return voiceCopy?.loading() ?? t('正在加载 Muse 通话环境…');
      }
    };

    const stopNativeCall = () => activeOfficialVoice.stop();

    const tryAutoReconnectOfficial = (eventCode?: string) => {
      if (!active || !visibleRef.current || voiceModeRef.current !== 'official' || officialClosedByUserRef.current) {
        return false;
      }
      let delayMs = 0;
      if (officialHadConnectedRef.current) {
        if (officialAutoReconnectRef.current >= 3) return false;
        officialAutoReconnectRef.current += 1;
        delayMs = officialAutoReconnectRef.current === 1 ? 650 : officialAutoReconnectRef.current === 2 ? 1400 : 2400;
      } else if ((eventCode === 'network' || eventCode === 'timeout') && initialConnectRetryRef.current < 1) {
        initialConnectRetryRef.current += 1;
        delayMs = 900;
      } else {
        return false;
      }
      officialConnectedRef.current = false;
      clearTimerRef.current?.(hintTimerRef);
      setStatusHint('');
      setOfficialConnected(false);
      setOfficialStageText(voiceCopy?.reconnecting() ?? t('网络波动，正在自动重连 Muse…'));
      setErrorText('');
      setPhase('thinking');
      clearTimerRef.current?.(retryTimerRef);
      retryTimerRef.current = setTimeout(() => {
        if (!active || !visibleRef.current || voiceModeRef.current !== 'official' || officialClosedByUserRef.current) return;
        setOfficialRetryNonce(n => n + 1);
      }, delayMs);
      return true;
    };

    const handleOfficialEvent = (event: {
      type: string;
      state?: string;
      stage?: string;
      phase?: 'listening' | 'thinking' | 'speaking';
      role?: string;
      text?: string;
      isFinal?: boolean;
      inputLevel?: number;
      outputLevel?: number;
      status?: string;
      reason?: string;
      code?: string;
      message?: string;
    }) => {
      if (!active || !visibleRef.current || voiceModeRef.current !== 'official') return;
      if (event.type === 'audio_level') {
        const nextIn = typeof event.inputLevel === 'number' && Number.isFinite(event.inputLevel)
          ? Math.min(1, Math.max(0, event.inputLevel))
          : 0;
        const nextOut = typeof event.outputLevel === 'number' && Number.isFinite(event.outputLevel)
          ? Math.min(1, Math.max(0, event.outputLevel))
          : 0;
        setOfficialAudioLevel({ input: nextIn, output: nextOut });
        return;
      }
      if (event.type === 'mic_status') {
        if (event.status === 'recovering') {
          setMicRecovering(true);
        } else if (event.status === 'recovered') {
          setMicRecovering(false);
          flashStatusHintRef.current?.(t('麦克风已恢复'));
        }
        return;
      }
      if (event.type === 'state') {
        if (event.state === 'connecting') {
          officialConnectedRef.current = false;
          setMicRecovering(false);
          setOfficialAudioLevel({ input: 0, output: 0 });
          clearTimerRef.current?.(hintTimerRef);
          setStatusHint('');
          setOfficialConnected(false);
          setOfficialStageText(stageLabel(event.stage));
          setPhase('thinking');
        } else if (event.state === 'connected' || event.state === 'ready') {
          const justConnected = !officialConnectedRef.current;
          const wasPreviouslyConnected = officialHadConnectedRef.current;
          officialConnectedRef.current = true;
          officialHadConnectedRef.current = true;
          officialAutoReconnectRef.current = 0;
          initialConnectRetryRef.current = 0;
          setMicRecovering(false);
          setOfficialConnected(true);
          setOfficialStageText('');
          setErrorText('');
          setPhase(mutedRef.current ? 'muted' : 'listening');
          if (justConnected) {
            if (!wasPreviouslyConnected) {
              if (Haptics.notificationAsync && Haptics.NotificationFeedbackType?.Success) {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
              } else {
                void Haptics.selectionAsync?.().catch(() => undefined);
              }
            }
            flashStatusHintRef.current?.(wasPreviouslyConnected ? t('通话已恢复连接') : t('通话已接通'));
            if (!wasPreviouslyConnected && incomingReminderRef.current && !incomingReminderSpokenRef.current && isMuse && museAccountId) {
              incomingReminderSpokenRef.current = true;
              setPhase('speaking');
              speakCallReply(
                incomingReminderRef.current,
                {
                  onDone: () => {
                    if (!visibleRef.current) return;
                    setPhase(!officialConnectedRef.current && !keyboardOpenRef.current ? 'error' : (mutedRef.current ? 'muted' : 'listening'));
                  },
                  onStopped: () => undefined,
                  onError: () => {
                    if (!visibleRef.current) return;
                    setPhase(!officialConnectedRef.current && !keyboardOpenRef.current ? 'error' : (mutedRef.current ? 'muted' : 'listening'));
                  },
                },
                { loudspeaker: true, accountId: museAccountId, allowLocalFallback: false },
              );
            }
          }
        } else if (event.state === 'ended' && !officialClosedByUserRef.current) {
          officialConnectedRef.current = false;
          setMicRecovering(false);
          setOfficialAudioLevel({ input: 0, output: 0 });
          if (tryAutoReconnectOfficial()) return;
          clearTimerRef.current?.(hintTimerRef);
          setStatusHint('');
          setOfficialConnected(false);
          setOfficialStageText('');
          setErrorText(voiceCopy?.disconnected() ?? t('Muse 通话已断开，请点击下方按钮重新接通。'));
          setPhase('error');
        }
        return;
      }
      if (event.type === 'phase' && event.phase) {
        if (event.phase === 'listening' && mutedRef.current) {
          setPhase('muted');
        } else {
          setPhase(event.phase);
        }
        return;
      }
      if ((event.type === 'transcript' || event.type === 'caption') && event.text?.trim()) {
        const cleanTranscript = event.text.trim();
        if (isNonSpeechCallCaption(cleanTranscript)) {
          return;
        }
        if (event.role === 'user') {
          lastWebRtcUserCaptionAtRef.current = Date.now();
          setCaptionRole('user');
          setCaptionText(cleanTranscript);
          setUserCaptionText(cleanTranscript);
          setUserCaptionFinal(Boolean(event.isFinal));
          setAssistantCaptionText('');
          recordTranscriptTurn('user', cleanTranscript, Boolean(event.isFinal));
        } else {
          lastWebRtcAssistantCaptionAtRef.current = Date.now();
          setCaptionRole('assistant');
          setCaptionText(cleanTranscript);
          setAssistantCaptionText(cleanTranscript);
          recordTranscriptTurn('assistant', cleanTranscript, Boolean(event.isFinal));
        }
        return;
      }
      if (event.type === 'error') {
        officialConnectedRef.current = false;
        setMicRecovering(false);
        setOfficialAudioLevel({ input: 0, output: 0 });
        void stopNativeCall().catch(() => undefined);
        if (event.code !== 'permission' && event.code !== 'auth_required' && tryAutoReconnectOfficial(event.code)) return;
        clearTimerRef.current?.(hintTimerRef);
        setStatusHint('');
        setOfficialConnected(false);
        setOfficialStageText('');
        if (event.code === 'permission') {
          setErrorText(voiceErrorLabel('permission'));
        } else {
          setErrorText(
            event.message?.trim() ||
              (voiceCopy?.restricted() ?? t('Muse 通话连接受限，请确认代理支持 UDP 并放行 facebook.com / meta.ai 后重试。')),
          );
        }
        setPhase('error');
      }
    };

    const unsubscribe = activeOfficialVoice.subscribe(handleOfficialEvent);

    const startPromise = activeOfficialVoice.start({
      accountId: officialAccountId,
      sessionId: officialSessionIdRef.current,
      displayName: displayNameRef.current,
      languageTag: localeTag(),
      threadId: thread.id,
    });

    void Promise.resolve(startPromise).catch(err => {
      if (!active || !visibleRef.current || voiceModeRef.current !== 'official') return;
      officialConnectedRef.current = false;
      if (tryAutoReconnectOfficial()) return;
      setOfficialConnected(false);
      setOfficialStageText('');
      setErrorText(
        err instanceof Error && err.message
          ? err.message
          : (voiceCopy?.restricted() ?? t('Muse 通话连接受限，请确认代理支持 UDP 并放行 facebook.com / meta.ai 后重试。')),
      );
      setPhase('error');
    });

    return () => {
      active = false;
      clearTimerRef.current?.(retryTimerRef);
      unsubscribe();
      void stopNativeCall().catch(() => undefined);
    };
  }, [visible, voiceMode, isOfficialCloudBot, officialAccountId, hasOfficialSession, thread.id, officialRetryNonce]);

  // Live Muse Gateway streaming fallback during official voice calls when WebRTC omits assistant captions
  useEffect(() => {
    if (!visible || voiceMode !== 'official' || !isMuse || !officialAccountId) return;
    if (typeof addMuseGatewayListener !== 'function') return;
    const subscription = addMuseGatewayListener(event => {
      if (!visibleRef.current || voiceModeRef.current !== 'official' || awaitingReplyRef.current) return;
      if (String(event.requestId || '').startsWith('pilot-')) return;
      let row: Record<string, any> = {};
      if (typeof museJson === 'function') {
        row = museJson(event.line);
      } else {
        try {
          const parsed = JSON.parse(event.line);
          row = parsed && typeof parsed === 'object' ? parsed : {};
        } catch {
          row = {};
        }
      }
      if (String(row.type || '') !== 'event') return;
      const eventAcc = String(event.accountId || '').trim();
      if (eventAcc && eventAcc !== officialAccountId) return;
      const sessionId = museEventSessionId(row);
      const currentSid = officialSessionIdRef.current;
      if (sessionId && currentSid && !currentSid.startsWith('muse:') && sessionId !== currentSid) return;
      const eventTs = museEventTimestampMs(row);
      if (eventTs && callStartedAtRef.current > 0 && eventTs < callStartedAtRef.current - 5000) return;

      const name = museEventName(row);
      const payload = museEventPayload(row);
      const msgId = museEventMessageId(row) || '__voice_live__';
      const buf = officialStreamBufRef.current;
      if (name === 'delta.message_start') {
        buf[msgId] = '';
        return;
      }
      if (name === 'delta.text_append') {
        const chunk = museEventText(name, { ...row, ...payload });
        if (!chunk) return;
        buf[msgId] = `${buf[msgId] || ''}${chunk}`;
      } else if (name === 'delta.message_done' || name === 'message.assistant') {
        const fullText = museEventText(name, { ...row, ...payload });
        if (fullText && (!buf[msgId] || fullText.length >= buf[msgId].length)) {
          buf[msgId] = fullText;
        }
      } else {
        return;
      }

      const nextText = (buf[msgId] || '').trim();
      if (!nextText || isNonSpeechCallCaption(nextText)) return;
      if (!assistantCaptionTextRef.current || Date.now() - lastWebRtcAssistantCaptionAtRef.current >= 2500) {
        setAssistantCaptionText(nextText);
        setCaptionRole('assistant');
        setCaptionText(nextText);
        recordTranscriptTurn('assistant', nextText, name !== 'delta.text_append');
      }
    });
    return () => {
      subscription.remove();
    };
  }, [visible, voiceMode, isMuse, officialAccountId, recordTranscriptTurn]);

  // Mirror newly arriving chat-stream transcripts during official voice calls when WebRTC data channel omits or lags captions
  useEffect(() => {
    if (!visible || voiceMode !== 'official' || awaitingReplyRef.current) return;
    const baseIds = officialBaselineIdsRef.current;
    let newestUser: Message | undefined;
    let newestUserIdx = -1;
    let newestAssistant: Message | undefined;
    let newestAssistantIdx = -1;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (!m || m.notice) continue;
      if (m.id && baseIds.has(m.id)) continue;
      if (typeof m.createdAt === 'number' && m.createdAt > 0 && callStartedAtRef.current > 0 && m.createdAt < callStartedAtRef.current - 10_000) {
        continue;
      }
      const clean = (m.text || '').trim();
      if (!clean) continue;
      if (m.from === 'user') {
        if (!newestUser) {
          newestUser = m;
          newestUserIdx = i;
        }
      } else if (!newestAssistant) {
        newestAssistant = m;
        newestAssistantIdx = i;
      }
      if (newestUser && newestAssistant) break;
    }

    const mirrored = officialMirroredTextRef.current;
    const now = Date.now();
    const recentWebRtcUser = now - lastWebRtcUserCaptionAtRef.current < 8000;
    const recentWebRtcAssistant = now - lastWebRtcAssistantCaptionAtRef.current < 8000;
    const assistantIsLatestInMessages = Boolean(newestAssistant) && newestAssistantIdx > newestUserIdx;

    if (newestUser) {
      const uText = newestUser.text.trim();
      if (newestUser.id !== mirrored.userId || uText.length > mirrored.userLen) {
        mirrored.userId = newestUser.id;
        mirrored.userLen = uText.length;
        if (!recentWebRtcUser && !isNonSpeechCallCaption(uText)) {
          const isSameAsCurrentUser = Boolean(userCaptionTextRef.current)
            && normalizeCallCaptionCompare(uText) === normalizeCallCaptionCompare(userCaptionTextRef.current);
          setUserCaptionText(uText);
          setUserCaptionFinal(true);
          recordTranscriptTurn('user', uText, true);
          if (!assistantIsLatestInMessages && !isSameAsCurrentUser) {
            setAssistantCaptionText('');
            setCaptionRole('user');
            setCaptionText(uText);
          }
        }
      }
    }
    if (newestAssistant) {
      const aText = newestAssistant.text.trim();
      if (newestAssistant.id !== mirrored.assistantId || aText.length > mirrored.assistantLen) {
        mirrored.assistantId = newestAssistant.id;
        mirrored.assistantLen = aText.length;
        if (newestUser && newestAssistantIdx < newestUserIdx) {
          return;
        }
        let isRecordedBeforeLatestUser = false;
        if (captionRoleRef.current === 'user' && lastWebRtcUserCaptionAtRef.current > lastWebRtcAssistantCaptionAtRef.current) {
          const turns = callTranscriptRef.current;
          let lastUserTurnIdx = -1;
          for (let tIdx = turns.length - 1; tIdx >= 0; tIdx -= 1) {
            if (turns[tIdx].role === 'user') {
              lastUserTurnIdx = tIdx;
              break;
            }
          }
          const normAssistant = normalizeCallCaptionCompare(aText);
          if (lastUserTurnIdx > 0 && normAssistant) {
            for (let tIdx = 0; tIdx < lastUserTurnIdx; tIdx += 1) {
              if (turns[tIdx].role !== 'assistant') continue;
              const normPrev = normalizeCallCaptionCompare(turns[tIdx].text);
              if (!normPrev) continue;
              if (
                normPrev === normAssistant ||
                (normAssistant.length >= 6 && normPrev.length >= 6 && (normPrev.includes(normAssistant) || normAssistant.includes(normPrev)))
              ) {
                isRecordedBeforeLatestUser = true;
                break;
              }
            }
          }
        }
        if (!isRecordedBeforeLatestUser && (!recentWebRtcAssistant || !assistantCaptionTextRef.current) && !isNonSpeechCallCaption(aText)) {
          setAssistantCaptionText(aText);
          setCaptionRole('assistant');
          setCaptionText(aText);
          recordTranscriptTurn('assistant', aText, true);
        }
      }
    }
  }, [visible, voiceMode, officialConnected, messages, recordTranscriptTurn]);

  // Local speech recognizer & native MuseVoiceSpeaker lifecycle
  useEffect(() => {
    if (!visible || voiceMode !== 'local') {
      clearTimer(silenceTimerRef);
      clearTimer(retryTimerRef);
      stopSpeechSafely();
      controllerRef.current?.dispose();
      controllerRef.current = null;
      if (!visible || voiceMode !== 'official') {
        void prepareCallVoiceAudio('idle', true);
      }
      awaitingReplyRef.current = false;
      sawTypingRef.current = false;
      activeReplyIdRef.current = '';
      consumedCharsRef.current = 0;
      replyFinishedRef.current = false;
      autoRetryCountRef.current = 0;
      onDeviceFallbackRef.current = false;
      localeFallbackIndexRef.current = 0;
      setDictation(IDLE_DICTATION);
      return;
    }

    snapshotSeenMessages();
    lastSpokenIdRef.current = '';
    for (let i = messagesRef.current.length - 1; i >= 0; i -= 1) {
      const m = messagesRef.current[i];
      if (m.from !== 'user' && !m.notice && m.text.trim()) {
        lastSpokenIdRef.current = m.id;
        break;
      }
    }
    activeReplyIdRef.current = '';
    consumedCharsRef.current = 0;
    replyFinishedRef.current = false;
    autoRetryCountRef.current = 0;
    onDeviceFallbackRef.current = false;
    localeFallbackIndexRef.current = 0;

    const dictator = createDictation({
      getRecognizer: getDictationRecognizer,
      onState: next => {
        if (!visibleRef.current || voiceModeRef.current !== 'local') return;
        setDictation(next);
        if (next.phase === 'listening') {
          autoRetryCountRef.current = 0;
        } else {
          adaptiveVadRef.current?.reset();
        }
        const vadDecision = next.phase === 'listening'
          ? adaptiveVadRef.current?.evaluate(next.volume, Date.now(), phaseRef.current === 'speaking')
          : null;
        if (next.transcript.trim()) {
          const cleanSpeech = next.transcript.trim();
          autoRetryCountRef.current = 0;
          setCaptionRole('user');
          setCaptionText(cleanSpeech);
          setUserCaptionText(cleanSpeech);
          setUserCaptionFinal(false);
          setAssistantCaptionText('');
          clearTimer(silenceTimerRef);
          const commitDelayMs = vadDecision?.event === 'speech_end'
            ? 520
            : vadDecision?.speaking
              ? 1850
              : 1350;
          silenceTimerRef.current = setTimeout(() => {
            if (visibleRef.current && voiceModeRef.current === 'local' && phaseRef.current === 'listening') {
              dictator.finish();
            }
          }, commitDelayMs);
        }
      },
      onText: text => {
        clearTimer(silenceTimerRef);
        const clean = text.trim();
        if (!visibleRef.current || voiceModeRef.current !== 'local' || !clean) {
          if (
            visibleRef.current &&
            voiceModeRef.current === 'local' &&
            !mutedRef.current &&
            !awaitingReplyRef.current &&
            !keyboardOpenRef.current &&
            phaseRef.current === 'listening'
          ) {
            retryTimerRef.current = setTimeout(() => beginListening(), 350);
          }
          return;
        }
        dispatchUserPrompt(clean);
      },
      onError: err => {
        clearTimer(silenceTimerRef);
        clearTimer(retryTimerRef);
        if (!visibleRef.current || voiceModeRef.current !== 'local') return;
        if (awaitingReplyRef.current || isSpeakingChunkRef.current || phaseRef.current === 'speaking') return;

        if (err === 'network' && !onDeviceFallbackRef.current) {
          onDeviceFallbackRef.current = true;
          flashStatusHint(t('已切换本机离线语音识别'));
          retryTimerRef.current = setTimeout(() => beginListening({ forceCancel: true, onDevice: true }), 320);
          return;
        }

        if (err === 'unsupported-language') {
          const candidates = Array.from(new Set([localeTag(), 'zh-Hans-CN', 'en-US']));
          if (localeFallbackIndexRef.current + 1 < candidates.length) {
            localeFallbackIndexRef.current += 1;
            retryTimerRef.current = setTimeout(
              () => beginListening({ forceCancel: true, locale: candidates[localeFallbackIndexRef.current] }),
              280,
            );
            return;
          }
        }

        if (err === 'no-speech' || err === 'interrupted' || err === 'busy') {
          autoRetryCountRef.current += 1;
          if (autoRetryCountRef.current <= 4 && !mutedRef.current && !keyboardOpenRef.current) {
            retryTimerRef.current = setTimeout(() => beginListening(), err === 'busy' ? 480 : 380);
            return;
          }
        }

        setErrorText(voiceErrorLabel(err));
        setPhase('error');
      },
    });
    controllerRef.current = dictator;
    const bootTimer = keyboardOpenRef.current ? null : setTimeout(() => beginListening(), 220);

    return () => {
      if (bootTimer) clearTimeout(bootTimer);
      clearTimer(silenceTimerRef);
      clearTimer(retryTimerRef);
      stopSpeechSafely();
      dictator.dispose();
      controllerRef.current = null;
      void prepareCallVoiceAudio('idle', true);
    };
  }, [visible, voiceMode, beginListening, clearTimer, dispatchUserPrompt, flashStatusHint, snapshotSeenMessages, stopSpeechSafely]);

  // Watch assistant reply streaming + completion (for local mode and official keyboard fallback captions/notices)
  useEffect(() => {
    if (!visible || !awaitingReplyRef.current) return;
    if (voiceMode !== 'local' && voiceMode !== 'official') return;

    let newestAssistant: Message | undefined;
    let newestNotice: Message | undefined;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m.from === 'user' || !m.text.trim()) continue;
      if (seenMsgIdsRef.current.has(m.id)) continue;
      if (m.notice) {
        if (!newestNotice) newestNotice = m;
      } else if (!newestAssistant) {
        newestAssistant = m;
      }
      if (newestAssistant && newestNotice) break;
    }

    if (thread.typing) {
      sawTypingRef.current = true;
      if (newestAssistant && newestAssistant.id !== lastSpokenIdRef.current) {
        if (activeReplyIdRef.current !== newestAssistant.id) {
          activeReplyIdRef.current = newestAssistant.id;
          consumedCharsRef.current = 0;
          replyFinishedRef.current = false;
        }
        const partialReply = newestAssistant.text.trim();
        if (!isNonSpeechCallCaption(partialReply)) {
          setCaptionRole('assistant');
          setCaptionText(partialReply);
          setAssistantCaptionText(partialReply);
          recordTranscriptTurn('assistant', partialReply, false);
        }
        if (voiceMode === 'local' && speakerRef.current) {
          const { sentences, nextConsumed } = extractSpeakableSentences(
            newestAssistant.text,
            consumedCharsRef.current,
            false,
          );
          if (sentences.length > 0) {
            consumedCharsRef.current = nextConsumed;
            enqueueSpeechChunks(sentences);
          }
        }
      }
      return;
    }

    if (newestAssistant) {
      awaitingReplyRef.current = false;
      sawTypingRef.current = false;
      seenMsgIdsRef.current.add(newestAssistant.id);
      lastSpokenIdRef.current = newestAssistant.id;
      if (activeReplyIdRef.current !== newestAssistant.id) {
        activeReplyIdRef.current = newestAssistant.id;
        consumedCharsRef.current = 0;
      }
      replyFinishedRef.current = true;
      const finalReply = newestAssistant.text.trim();
      if (!isNonSpeechCallCaption(finalReply)) {
        setCaptionRole('assistant');
        setCaptionText(finalReply);
        setAssistantCaptionText(finalReply);
        recordTranscriptTurn('assistant', finalReply, true);
      }

      if (!speakerRef.current || (voiceMode === 'official' && !isMuse)) {
        if (voiceMode === 'official' && provider.id === 'cue') {
          setPhase(mutedRef.current ? 'muted' : 'listening');
          return;
        }
        if (!mutedRef.current && !keyboardOpenRef.current) {
          retryTimerRef.current = setTimeout(() => beginListening(), 300);
        } else {
          setPhase(mutedRef.current ? 'muted' : 'listening');
        }
        return;
      }

      if (voiceMode === 'official' && isMuse) {
        // Play via Muse Cloud MP3 voice when sending keyboard text inside official mode; never use Apple TTS
        speakCallReply(
          newestAssistant.text.trim(),
          {
            onDone: () => {
              if (!visibleRef.current) return;
              setPhase(!officialConnected && !keyboardOpenRef.current ? 'error' : (mutedRef.current ? 'muted' : 'listening'));
            },
            onStopped: () => undefined,
            onError: () => {
              if (!visibleRef.current) return;
              setPhase(!officialConnected && !keyboardOpenRef.current ? 'error' : (mutedRef.current ? 'muted' : 'listening'));
            },
          },
          { loudspeaker: true, accountId: museAccountId || undefined, allowLocalFallback: false },
        );
        return;
      }

      const { sentences, nextConsumed } = extractSpeakableSentences(
        newestAssistant.text,
        consumedCharsRef.current,
        true,
      );
      consumedCharsRef.current = nextConsumed;
      if (sentences.length > 0) {
        enqueueSpeechChunks(sentences);
      }
      if (!isSpeakingChunkRef.current && speechQueueRef.current.length === 0) {
        if (!mutedRef.current && !keyboardOpenRef.current) {
          retryTimerRef.current = setTimeout(() => beginListening(), 300);
        } else {
          setPhase(mutedRef.current ? 'muted' : 'listening');
        }
      }
      return;
    }

    if (newestNotice) {
      awaitingReplyRef.current = false;
      sawTypingRef.current = false;
      seenMsgIdsRef.current.add(newestNotice.id);
      stopSpeechSafely();
      setCaptionRole(null);
      setCaptionText('');
      setErrorText(newestNotice.text.trim());
      setPhase('error');
      return;
    }

    if (sawTypingRef.current) {
      awaitingReplyRef.current = false;
      sawTypingRef.current = false;
      if (!mutedRef.current && !keyboardOpenRef.current) {
        retryTimerRef.current = setTimeout(() => beginListening(), 280);
      } else {
        setPhase(mutedRef.current ? 'muted' : 'listening');
      }
    }
  }, [visible, voiceMode, thread.typing, messages, beginListening, enqueueSpeechChunks, recordTranscriptTurn, stopSpeechSafely]);

  function handleReplayReply() {
    const replayText = (assistantCaptionText || captionText).trim();
    if (!replayText || !speakerRef.current) return;
    void Haptics.selectionAsync?.().catch(() => undefined);
    clearTimer(silenceTimerRef);
    clearTimer(retryTimerRef);
    stopSpeechSafely();
    if (isMuse) {
      speakCallReply(
        replayText,
        {
          onDone: () => undefined,
          onStopped: () => undefined,
          onError: () => undefined,
        },
        { loudspeaker: true, accountId: museAccountId || undefined, allowLocalFallback: false },
      );
      return;
    }
    replyFinishedRef.current = true;
    const { sentences } = extractSpeakableSentences(replayText, 0, true);
    enqueueSpeechChunks(sentences);
  }

  function handleToggleVoiceMode() {
    void Haptics.selectionAsync?.().catch(() => undefined);
    if (isOfficialCloudBot && canOfficialVoice) {
      officialClosedByUserRef.current = false;
      officialAutoReconnectRef.current = 0;
      setVoiceMode('official');
      voiceModeRef.current = 'official';
      setOfficialRetryNonce(n => n + 1);
    }
  }

  function handleInterruptOrPrimary() {
    void Haptics.selectionAsync?.().catch(() => undefined);
    setAvatarReactionKey(k => k + 1);
    if (voiceMode === 'official') {
      if (phase === 'error' || !officialConnected) {
        officialClosedByUserRef.current = false;
        officialAutoReconnectRef.current = 0;
        initialConnectRetryRef.current = 0;
        setErrorText('');
        setPhase('thinking');
        setOfficialRetryNonce(n => n + 1);
        return;
      }
      handleToggleMute();
      return;
    }

    if (phase === 'speaking') {
      stopSpeechSafely();
      setMuted(false);
      mutedRef.current = false;
      setKeyboardOpen(false);
      keyboardOpenRef.current = false;
      beginListening();
      return;
    }
    if (phase === 'thinking') {
      awaitingReplyRef.current = false;
      sawTypingRef.current = false;
      stopSpeechSafely();
      onStop();
      setMuted(false);
      mutedRef.current = false;
      retryTimerRef.current = setTimeout(() => beginListening({ forceCancel: true }), 220);
      return;
    }
    if (phase === 'listening' && dictation.transcript.trim()) {
      clearTimer(silenceTimerRef);
      controllerRef.current?.finish();
      return;
    }
    autoRetryCountRef.current = 0;
    setMuted(false);
    mutedRef.current = false;
    setKeyboardOpen(false);
    keyboardOpenRef.current = false;
    beginListening({ forceCancel: phase === 'error' });
  }

  function handleToggleMute() {
    void Haptics.selectionAsync?.().catch(() => undefined);
    const nextMuted = !muted;
    setMuted(nextMuted);
    mutedRef.current = nextMuted;
    if (voiceMode === 'official') {
      void officialVoice?.setMuted(nextMuted).catch(() => undefined);
      setPhase(nextMuted ? 'muted' : (officialConnected ? 'listening' : 'thinking'));
      return;
    }
    if (nextMuted) {
      clearTimer(silenceTimerRef);
      clearTimer(retryTimerRef);
      controllerRef.current?.cancel();
      if (phase === 'listening' || phase === 'error') setPhase('muted');
    } else {
      setKeyboardOpen(false);
      keyboardOpenRef.current = false;
      if (phase === 'muted' || phase === 'error') beginListening({ forceCancel: true });
    }
  }

  function handleToggleKeyboard() {
    void Haptics.selectionAsync?.().catch(() => undefined);
    if (voiceMode === 'official') {
      const next = !keyboardOpen;
      setKeyboardOpen(next);
      keyboardOpenRef.current = next;
      return;
    }
    const next = !keyboardOpen;
    setKeyboardOpen(next);
    keyboardOpenRef.current = next;
    if (next) {
      clearTimer(silenceTimerRef);
      clearTimer(retryTimerRef);
      controllerRef.current?.cancel();
      if (phase === 'listening') setPhase(mutedRef.current ? 'muted' : 'listening');
    } else if (!mutedRef.current && !awaitingReplyRef.current && !isSpeakingChunkRef.current && phaseRef.current !== 'speaking') {
      beginListening({ forceCancel: true });
    }
  }

  function handleSubmitText() {
    const clean = textDraft.trim();
    if (!clean || awaitingReplyRef.current) return;
    setTextDraft('');
    dispatchUserPrompt(clean);
  }

  function handleMinimize() {
    void Haptics.selectionAsync?.().catch(() => undefined);
    setMiniDocked(false);
    setMinimized(true);
  }

  function handleExpand() {
    void Haptics.selectionAsync?.().catch(() => undefined);
    setMiniDocked(false);
    setMinimized(false);
  }

  function handleHangUp() {
    void Haptics.selectionAsync?.().catch(() => undefined);
    officialClosedByUserRef.current = true;
    setMinimized(false);
    setMiniDocked(false);
    clearTimer(silenceTimerRef);
    clearTimer(retryTimerRef);
    clearTimer(hintTimerRef);
    awaitingReplyRef.current = false;
    sawTypingRef.current = false;
    controllerRef.current?.cancel();
    stopSpeechSafely();
    void officialVoice?.stop().catch(() => undefined);
    void prepareCallVoiceAudio('idle', true);
    const snapshot = buildCallSummarySnapshot();
    hangUpEmittedRef.current = true;
    callTranscriptRef.current = [];
    onCallEndedRef.current?.(snapshot);
    onClose();
  }

  function handleToggleSpeaker() {
    void Haptics.selectionAsync?.().catch(() => undefined);
    const next = !speakerEnabled;
    setSpeakerEnabled(next);
    speakerRef.current = next;
    if (voiceMode === 'official') {
      void officialVoice?.setSpeaker(next).catch(() => undefined);
      return;
    }
    if (!next) {
      stopSpeechSafely();
      if (phase === 'speaking') {
        if (!mutedRef.current && !keyboardOpenRef.current) beginListening();
        else setPhase(mutedRef.current ? 'muted' : 'listening');
      }
    }
  }

  const accent = bot?.color || provider.defaultAccent;
  const statusLabel =
    micRecovering && voiceMode === 'official'
      ? t('正在重新连接麦克风…')
      : statusHint
        ? statusHint
        : voiceMode === 'official'
          ? (phase === 'error'
            ? t('通话需要处理')
            : !officialConnected
              ? (officialStageText || (voiceCopy?.connecting() ?? t('正在接通 Muse…')))
              : phase === 'speaking'
                ? (voiceCopy?.speaking() ?? t('Muse 回答中 · 说话可打断'))
                : phase === 'thinking'
                  ? (voiceCopy?.thinking() ?? t('Muse 正在思考…'))
                  : muted
                    ? t('麦克风已静音')
                    : t('已接通 · 请说话'))
          : phase === 'listening'
            ? (keyboardOpen ? t('键盘输入中') : t('正在聆听…'))
            : phase === 'thinking'
              ? (thread.tool ? thread.tool : t('正在思考…'))
              : phase === 'speaking'
                ? t('正在语音回答 · 轻点打断')
                : phase === 'muted'
                  ? t('麦克风已静音')
                  : t('通话需要处理');

  const primaryButtonLabel =
    voiceMode === 'official'
      ? (phase === 'error'
        ? t('重试通话')
        : !officialConnected
          ? t('重新连接')
          : muted
            ? t('恢复通话麦克风')
            : t('说话中 · 点此静音'))
      : phase === 'speaking'
        ? t('打断说话')
        : phase === 'thinking'
          ? t('停止生成')
          : dictation.transcript.trim()
            ? t('立即发送')
            : t('重新聆听');

  const showWaveform =
    (voiceMode !== 'official' || officialConnected) &&
    (phase === 'listening' || phase === 'speaking' || phase === 'thinking');

  const liveDotColor = phase === 'muted' ? '#94a3b8' : phase === 'error' ? '#fcad54' : phase === 'speaking' ? '#4dccff' : phase === 'thinking' ? '#b366c7' : '#34d399';
  const phaseGlow = isStardustStyle
    ? (phase === 'speaking'
      ? { primary: '#ff6f91', secondary: '#ffb36b', bottom: '#8f2754', opacity: 0.40, ring: 'rgba(255,158,128,0.50)' }
      : phase === 'thinking'
        ? { primary: '#a855f7', secondary: '#f472b6', bottom: '#4a1d7a', opacity: 0.32, ring: 'rgba(216,140,255,0.46)' }
        : phase === 'error'
          ? { primary: '#fcad54', secondary: '#e67385', bottom: '#b4422a', opacity: 0.28, ring: 'rgba(252,173,84,0.46)' }
          : phase === 'muted'
            ? { primary: '#6b5b78', secondary: '#3d314a', bottom: '#1e1626', opacity: 0.20, ring: 'rgba(148,163,184,0.28)' }
            : { primary: '#f43f5e', secondary: '#c026d3', bottom: '#5e1b4a', opacity: 0.30, ring: 'rgba(244,114,182,0.44)' })
    : phase === 'speaking'
      ? { primary: '#1a73f2', secondary: '#4dccff', bottom: '#1438b3', opacity: 0.36, ring: 'rgba(77,204,255,0.48)' }
      : phase === 'listening'
        ? { primary: '#34d399', secondary: '#1a73f2', bottom: '#0d7a53', opacity: 0.28, ring: 'rgba(52,211,153,0.44)' }
        : phase === 'thinking'
          ? { primary: '#704dcc', secondary: '#b366c7', bottom: '#212e7a', opacity: 0.30, ring: 'rgba(179,102,199,0.46)' }
          : phase === 'error'
            ? { primary: '#fcad54', secondary: '#e67385', bottom: '#b4422a', opacity: 0.26, ring: 'rgba(252,173,84,0.46)' }
            : { primary: '#5a6078', secondary: '#272a36', bottom: '#15171e', opacity: 0.20, ring: 'rgba(148,163,184,0.28)' };

  const isConnectedHint = statusHint === t('通话已接通') || statusHint === t('麦克风已恢复');
  const activeBarColor = isStardustStyle
    ? (phase === 'speaking' ? '#ffb36b' : phase === 'thinking' ? '#d8b4fe' : '#fb7185')
    : (phase === 'speaking' ? '#4dccff' : phase === 'thinking' ? '#b366c7' : '#34d399');
  const handleOrbPressIn = () => {
    Animated.timing(orbPressAnim, {
      toValue: 0.935,
      duration: 90,
      useNativeDriver: true,
    }).start();
  };
  const handleOrbPressOut = () => {
    Animated.spring(orbPressAnim, {
      toValue: 1,
      tension: 260,
      friction: 7,
      useNativeDriver: true,
    }).start();
  };
  const measureHubLayout = useCallback(() => {
    const node = orbTouchRef.current as unknown as {
      measureInWindow?: (cb: (x: number, y: number, width: number, height: number) => void) => void;
    } | null;
    if (!node || typeof node.measureInWindow !== 'function') return;
    node.measureInWindow((x, y, width, height) => {
      if (winWidth <= 0 || winHeight <= 0 || width <= 0 || height <= 0) return;
      const nextX = Math.max(0.1, Math.min(0.9, (x + width / 2) / winWidth));
      const nextY = Math.max(0.1, Math.min(0.85, (y + height / 2) / winHeight));
      const nextR = (orbCoreSize * 0.54) / winHeight;
      setHubLayout(prev => (
        Math.abs(prev.x - nextX) < 0.0015 && Math.abs(prev.y - nextY) < 0.0015 && Math.abs(prev.r - nextR) < 0.0015
          ? prev
          : { x: nextX, y: nextY, r: nextR }
      ));
    });
  }, [winWidth, winHeight, orbCoreSize]);

  useEffect(() => {
    if (!visible || minimized) return undefined;
    measureHubLayout();
    const timer = setTimeout(measureHubLayout, 120);
    return () => clearTimeout(timer);
  }, [visible, minimized, keyboardOpen, voiceStyle, winWidth, winHeight, measureHubLayout]);

  const topSideWidth = voiceMode === 'local' ? 92 : onOpenChat ? 84 : 44;
  const orbHaloSvgSize = keyboardOpen ? 182 : 306;
  const avatarRenderSize = isMuse ? (keyboardOpen ? 102 : 176) : (keyboardOpen ? 86 : 138);
  const miniBorderColor = phase === 'error'
    ? 'rgba(245,158,11,0.42)'
    : muted
      ? 'rgba(248,113,113,0.36)'
      : phase === 'speaking'
        ? 'rgba(56,189,248,0.38)'
        : (officialConnected || voiceMode === 'local')
          ? 'rgba(52,211,153,0.34)'
          : 'rgba(255,255,255,0.16)';

  const displayUserCaption = userCaptionText || (captionRole === 'user' ? captionText : '');
  const displayAssistantCaption = assistantCaptionText || (captionRole === 'assistant' ? captionText : '');
  const hasAnyCaption = Boolean(displayUserCaption || displayAssistantCaption);

  return (
    <>
      {visible && !minimized ? (
      <Modal
        visible
        animationType="fade"
        statusBarTranslucent
        transparent={false}
        onRequestClose={handleMinimize}
      >
      {StatusBar && visible && !minimized ? <StatusBar barStyle="light-content" /> : null}
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View
          style={[
            styles.root,
            { paddingTop: Math.max(18, insets.top + 8), paddingBottom: Math.max(24, insets.bottom + 12) },
          ]}
          testID="voice-call-modal"
        >
          {/* Deep plum / sapphire SVG base + native Metal scene + soft fallback ambient glows */}
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
              <Defs>
                <LinearGradient id={baseBgId} x1="0%" y1="0%" x2="0%" y2="100%">
                  <Stop offset="0%" stopColor={isFireworksStyle ? '#030411' : isSkyWheelStyle ? '#020612' : '#0b0512'} stopOpacity="1" />
                  <Stop offset="52%" stopColor={isFireworksStyle ? '#151034' : isSkyWheelStyle ? '#091c38' : '#1d0b2c'} stopOpacity="1" />
                  <Stop offset="100%" stopColor={isFireworksStyle ? '#050614' : isSkyWheelStyle ? '#040b18' : '#090412'} stopOpacity="1" />
                </LinearGradient>
                <RadialGradient id={topGlowId} cx="50%" cy="32%" r="60%" fx="50%" fy="32%">
                  <Stop offset="0%" stopColor={isFireworksStyle ? '#ffcf78' : isSkyWheelStyle ? '#8eb8ff' : isStardustStyle ? '#ff8f6b' : phaseGlow.primary} stopOpacity={String(Number((phaseGlow.opacity * (isFireworksStyle ? 0.32 : isSkyWheelStyle ? 0.36 : isStardustStyle ? 0.72 : 0.92)).toFixed(2)))} />
                  <Stop offset="48%" stopColor={isFireworksStyle ? '#49e8ce' : isSkyWheelStyle ? '#3b6ca8' : isStardustStyle ? '#b438a8' : phaseGlow.secondary} stopOpacity={String(Number((phaseGlow.opacity * (isFireworksStyle ? 0.14 : isSkyWheelStyle ? 0.18 : isStardustStyle ? 0.34 : 0.32)).toFixed(2)))} />
                  <Stop offset="100%" stopColor="#05070e" stopOpacity="0" />
                </RadialGradient>
                <RadialGradient id={sideGlowId} cx="78%" cy="22%" r="44%" fx="78%" fy="22%">
                  <Stop offset="0%" stopColor={isFireworksStyle ? '#b48aff' : isSkyWheelStyle ? '#fff4de' : isStardustStyle ? '#ff6f91' : phaseGlow.secondary} stopOpacity={String(Number((phaseGlow.opacity * (isSkyWheelStyle ? 0.24 : isStardustStyle ? 0.22 : 0.30)).toFixed(2)))} />
                  <Stop offset="100%" stopColor="#05070e" stopOpacity="0" />
                </RadialGradient>
                <RadialGradient id={bottomGlowId} cx="50%" cy="96%" r="58%" fx="50%" fy="96%">
                  <Stop offset="0%" stopColor={isFireworksStyle ? '#3f2856' : isSkyWheelStyle ? '#1c335c' : isStardustStyle ? '#7a244e' : phaseGlow.primary} stopOpacity={String(Number((phaseGlow.opacity * (isFireworksStyle ? 0.45 : isSkyWheelStyle ? 0.20 : isStardustStyle ? 0.36 : 0.72)).toFixed(2)))} />
                  <Stop offset="55%" stopColor={isFireworksStyle ? '#1c1636' : isSkyWheelStyle ? '#0d1d38' : isStardustStyle ? '#2a1238' : phaseGlow.bottom} stopOpacity="0.14" />
                  <Stop offset="100%" stopColor="#05070e" stopOpacity="0" />
                </RadialGradient>
              </Defs>
              <Rect x="0" y="0" width="100" height="100" fill={`url(#${baseBgId})`} />
              <Rect x="0" y="0" width="100" height="100" fill={`url(#${topGlowId})`} />
              <Rect x="0" y="0" width="100" height="100" fill={`url(#${sideGlowId})`} />
              <Rect x="0" y="0" width="100" height="100" fill={`url(#${bottomGlowId})`} />
            </Svg>
            {/* Native iOS 17 Metal/CoreGraphics backdrop: Stardust Voice Ring / Fireworks / Ivory Orrery */}
            <NativeNebulaBackdrop
              active={visible && !minimized}
              audioLevel={
                voiceMode === 'official'
                  ? (phase === 'speaking' ? officialAudioLevel.output : officialAudioLevel.input)
                  : Math.min(1, Math.max(0, dictation.volume))
              }
              phase={voiceMode === 'official' && !officialConnected ? 'connecting' : phase}
              accentHex={phaseGlow.primary}
              visualStyle={voiceStyle}
              burstNonce={fireworksBurstNonce}
              hubX={hubLayout.x}
              hubY={hubLayout.y}
              avatarRadius={hubLayout.r}
            />
            {/* Fallback SVG ambient glow ONLY when native backdrop is unavailable (web/test) */}
            {!isFireworksStyle && !isNativeNebulaAvailable() ? (
            <>
            <Animated.View
              style={[
                styles.ambientDriftOrb,
                {
                  top: '4%',
                  left: -110,
                  width: 380,
                  height: 380,
                  transform: [
                    { translateX: drift1Anim.interpolate({ inputRange: [0, 1], outputRange: [-18, 28] }) },
                    { translateY: drift1Anim.interpolate({ inputRange: [0, 1], outputRange: [-14, 22] }) },
                    { scale: drift1Anim.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1.1] }) },
                  ],
                },
              ]}
            >
              <Svg width="100%" height="100%" viewBox="0 0 200 200">
                <Defs>
                  <RadialGradient id={drift1GlowId} cx="50%" cy="50%" r="50%" fx="50%" fy="50%">
                    <Stop offset="0%" stopColor={isStardustStyle ? '#ff6f91' : phaseGlow.primary} stopOpacity={String(Number((phaseGlow.opacity * 0.58).toFixed(2)))} />
                    <Stop offset="52%" stopColor={isStardustStyle ? '#ff8f6b' : phaseGlow.primary} stopOpacity={String(Number((phaseGlow.opacity * 0.16).toFixed(2)))} />
                    <Stop offset="100%" stopColor={isStardustStyle ? '#ff8f6b' : phaseGlow.primary} stopOpacity="0" />
                  </RadialGradient>
                </Defs>
                <Rect x="0" y="0" width="200" height="200" fill={`url(#${drift1GlowId})`} />
              </Svg>
            </Animated.View>
            <Animated.View
              style={[
                styles.ambientDriftOrb,
                {
                  top: '16%',
                  right: -120,
                  width: 360,
                  height: 360,
                  transform: [
                    { translateX: drift2Anim.interpolate({ inputRange: [0, 1], outputRange: [18, -26] }) },
                    { translateY: drift2Anim.interpolate({ inputRange: [0, 1], outputRange: [-18, 16] }) },
                    { scale: drift2Anim.interpolate({ inputRange: [0, 1], outputRange: [1.06, 0.94] }) },
                  ],
                },
              ]}
            >
              <Svg width="100%" height="100%" viewBox="0 0 200 200">
                <Defs>
                  <RadialGradient id={drift2GlowId} cx="50%" cy="50%" r="50%" fx="50%" fy="50%">
                    <Stop offset="0%" stopColor={phaseGlow.secondary} stopOpacity={String(Number((phaseGlow.opacity * 0.48).toFixed(2)))} />
                    <Stop offset="54%" stopColor={phaseGlow.secondary} stopOpacity={String(Number((phaseGlow.opacity * 0.12).toFixed(2)))} />
                    <Stop offset="100%" stopColor={phaseGlow.secondary} stopOpacity="0" />
                  </RadialGradient>
                </Defs>
                <Rect x="0" y="0" width="200" height="200" fill={`url(#${drift2GlowId})`} />
              </Svg>
            </Animated.View>
            <Animated.View
              style={[
                styles.bottomEdgeAurora,
                {
                  opacity: phase === 'muted' ? 0.35 : 0.95,
                  transform: [
                    { translateX: drift3Anim.interpolate({ inputRange: [0, 1], outputRange: [-20, 20] }) },
                    { scaleX: coreBreathAnim.interpolate({ inputRange: [1, 1.04], outputRange: [0.96, 1.12] }) },
                  ],
                },
              ]}
            >
              <Svg width="100%" height="100%" viewBox="0 0 320 200">
                <Defs>
                  <RadialGradient id={drift3GlowId} cx="50%" cy="88%" rx="50%" ry="52%" fx="50%" fy="88%">
                    <Stop offset="0%" stopColor={isStardustStyle ? '#c2418f' : isSkyWheelStyle ? '#1d3a66' : phaseGlow.primary} stopOpacity={String(Number((phaseGlow.opacity * 0.85).toFixed(2)))} />
                    <Stop offset="48%" stopColor={isStardustStyle ? '#ff8f6b' : isSkyWheelStyle ? '#12274d' : phaseGlow.secondary} stopOpacity={String(Number((phaseGlow.opacity * 0.25).toFixed(2)))} />
                    <Stop offset="100%" stopColor={isStardustStyle ? '#ff8f6b' : isSkyWheelStyle ? '#1d3a66' : phaseGlow.primary} stopOpacity="0" />
                  </RadialGradient>
                </Defs>
                <Rect x="0" y="0" width="320" height="200" fill={`url(#${drift3GlowId})`} />
              </Svg>
            </Animated.View>
            </>
            ) : null}
          </View>

          {/* Balanced 3-column iOS Header */}
          <View style={styles.topBar}>
            <View style={[styles.topSideLeft, { minWidth: topSideWidth }]}>
              <Pressable
                testID="voice-minimize-btn"
                accessibilityRole="button"
                accessibilityLabel={t('最小化通话')}
                onPress={handleMinimize}
                style={({ pressed }) => [styles.topCloseBtn, pressed && styles.pressed]}
              >
                <ChevronDownIcon size={17} color="#e5e7eb" />
              </Pressable>
            </View>

            <View style={styles.topCopy}>
              <Text style={styles.botTitle} numberOfLines={1}>{thread.name}</Text>
              <View style={styles.timerRow}>
                <View style={styles.liveDotWrap}>
                  {phase !== 'muted' ? (
                    <Animated.View
                      pointerEvents="none"
                      style={[
                        styles.liveDotRing,
                        {
                          borderColor: liveDotColor,
                          opacity: liveDotPulseAnim.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0.65, 0.45, 0] }),
                          transform: [{ scale: liveDotPulseAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 2.3] }) }],
                        },
                      ]}
                    />
                  ) : null}
                  <View style={[styles.liveDot, { backgroundColor: liveDotColor }]} />
                </View>
                <Text style={styles.timerText}>{formatCallDuration(elapsedSec)}</Text>
                {canOfficialVoice ? (
                  <Pressable
                    testID="voice-mode-toggle"
                    accessibilityRole="button"
                    accessibilityLabel={voiceCopy?.reconnectLabel() ?? t('重连 Muse 语音')}
                    onPress={handleToggleVoiceMode}
                    style={({ pressed }) => [
                      styles.modeBadge,
                      styles.modeBadgeOfficial,
                      pressed && styles.pressed,
                    ]}
                  >
                    <SparklesIcon size={10} color="#93c5fd" />
                    <Text style={[styles.modeBadgeText, styles.modeBadgeTextOfficial]}>
                      {t('实时语音')}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>

            <View style={[styles.topActions, { minWidth: topSideWidth }]}>
              {voiceMode === 'local' ? (
                <Pressable
                  testID="voice-toggle-speaker"
                  accessibilityRole="button"
                  accessibilityLabel={speakerEnabled ? t('静音播报') : t('开启播报')}
                  onPress={handleToggleSpeaker}
                  style={({ pressed }) => [
                    styles.speakerBtn,
                    !speakerEnabled && styles.speakerBtnOff,
                    pressed && styles.pressed,
                  ]}
                >
                  <VolumeIcon size={13} color={speakerEnabled ? '#93c5fd' : '#9ca3af'} />
                  <Text style={[styles.speakerBtnText, !speakerEnabled && styles.speakerBtnTextOff]}>
                    {speakerEnabled ? t('播报中') : t('静音播报')}
                  </Text>
                </Pressable>
              ) : null}
              <View style={styles.topCapsule}>
                <Pressable
                  testID="voice-toggle-keyboard"
                  accessibilityRole="button"
                  accessibilityLabel={keyboardOpen ? t('收起键盘输入') : t('键盘输入')}
                  onPress={handleToggleKeyboard}
                  style={({ pressed }) => [
                    styles.topCapsuleBtn,
                    keyboardOpen && styles.topIconBtnOn,
                    pressed && styles.pressed,
                  ]}
                >
                  <KeyboardIcon size={16} color={keyboardOpen ? '#93c5fd' : '#e5e7eb'} />
                </Pressable>
                {onOpenChat ? (
                  <>
                    <View style={styles.topCapsuleSep} />
                    <Pressable
                      testID="voice-open-chat-btn"
                      accessibilityRole="button"
                      accessibilityLabel={t('回到对话')}
                      onPress={() => {
                        void Haptics.selectionAsync?.().catch(() => undefined);
                        setMinimized(true);
                        onOpenChat();
                      }}
                      style={({ pressed }) => [styles.topCapsuleBtn, pressed && styles.pressed]}
                    >
                      <ChatBubbleIcon size={16} color="#e5e7eb" />
                    </Pressable>
                  </>
                ) : null}
              </View>
            </View>
          </View>

          {/* Compact frosted-glass 3-scene style switcher (Stardust Voice Ring · Midnight Fireworks · Midnight Sky Wheel) */}
          <View style={styles.sceneBar}>
            <View style={styles.sceneSegWrap}>
              {([
                { id: 'nebula', label: t('星尘声环'), accent: '#ffb36b' },
                { id: 'fireworks', label: t('午夜星城烟花'), accent: '#ffcf78' },
                { id: 'skywheel', label: t('午夜星轮'), accent: '#fff4de' },
              ] as const).map(opt => {
                const active = voiceStyle === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    testID={opt.id === 'nebula' ? 'voice-style-toggle' : `voice-style-${opt.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={opt.label}
                    onPress={() => {
                      void Haptics.selectionAsync?.().catch(() => undefined);
                      void setVoiceStyle(opt.id);
                    }}
                    style={({ pressed }) => [
                      styles.scenePill,
                      active && (opt.id === 'fireworks'
                        ? styles.scenePillFireworks
                        : opt.id === 'skywheel'
                          ? styles.scenePillSkyWheel
                          : styles.scenePillAurora),
                      pressed && styles.pressed,
                    ]}
                  >
                    <SparklesIcon size={10} color={active ? opt.accent : 'rgba(203,213,225,0.65)'} />
                    <Text
                      style={[
                        styles.scenePillText,
                        active && (opt.id === 'fireworks'
                          ? styles.scenePillTextFireworks
                          : opt.id === 'skywheel'
                            ? styles.scenePillTextSkyWheel
                            : styles.scenePillTextAurora),
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {isFireworksStyle ? (
              <Pressable
                testID="voice-fireworks-salvo"
                accessibilityRole="button"
                accessibilityLabel={t('燃放烟花')}
                onPress={() => {
                  void Haptics.impactAsync?.(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
                  setFireworksBurstNonce(n => n + 1);
                }}
                style={({ pressed }) => [styles.salvoPill, pressed && styles.pressed]}
              >
                <Text style={styles.salvoPillText}>{t('点亮夜空')}</Text>
              </Pressable>
            ) : null}
          </View>

          {/* Center living orb stage + stable caption zone */}
          <Animated.View
            style={[
              styles.stage,
              {
                opacity: stageEntryAnim.interpolate({ inputRange: [0, 1], outputRange: [0.25, 1] }),
                transform: [{ scale: stageEntryAnim.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) }],
              },
            ]}
          >
            <View style={[styles.heroZone, keyboardOpen && styles.heroZoneCompact]}>
              <Pressable
                ref={orbTouchRef}
                accessibilityRole="button"
                accessibilityLabel={statusLabel}
                onPress={handleInterruptOrPrimary}
                onPressIn={handleOrbPressIn}
                onPressOut={handleOrbPressOut}
                onLayout={measureHubLayout}
                style={[styles.orbTouch, { width: orbTouchSize, height: orbTouchSize }]}
              >
                {!isFireworksStyle && !isSkyWheelStyle ? (
                  <Animated.View
                    pointerEvents="none"
                    style={[
                      styles.orbHalosSvg,
                      {
                        transform: [
                          {
                            rotate: orbitSpinAnim.interpolate({
                              inputRange: [0, 1],
                              outputRange: ['0deg', '360deg'],
                            }),
                          },
                        ],
                      },
                    ]}
                  >
                    <Svg
                      width={orbHaloSvgSize}
                      height={orbHaloSvgSize}
                      viewBox="0 0 320 320"
                    >
                      <Circle cx="160" cy="160" r="118" fill="none" stroke="rgba(255,255,255,0.055)" strokeWidth="0.9" />
                      <Circle cx="160" cy="160" r="150" fill="none" stroke="rgba(255,255,255,0.032)" strokeWidth="0.8" strokeDasharray="3 7" />
                    </Svg>
                  </Animated.View>
                ) : null}
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.rippleRing,
                    {
                      width: orbCoreSize,
                      height: orbCoreSize,
                      borderRadius: orbCoreSize / 2,
                      borderColor: phaseGlow.ring,
                      opacity: ripple1Anim.interpolate({
                        inputRange: [0, 0.3, 1],
                        outputRange: [0, 0.48, 0],
                      }),
                      transform: [
                        {
                          scale: ripple1Anim.interpolate({
                            inputRange: [0, 1],
                            outputRange: [1, 1.46],
                          }),
                        },
                      ],
                    },
                  ]}
                />
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.rippleRing,
                    {
                      width: orbCoreSize,
                      height: orbCoreSize,
                      borderRadius: orbCoreSize / 2,
                      borderColor: phaseGlow.ring,
                      opacity: ripple2Anim.interpolate({
                        inputRange: [0, 0.3, 1],
                        outputRange: [0, 0.38, 0],
                      }),
                      transform: [
                        {
                          scale: ripple2Anim.interpolate({
                            inputRange: [0, 1],
                            outputRange: [1, 1.46],
                          }),
                        },
                      ],
                    },
                  ]}
                />
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.rippleRing,
                    {
                      width: orbCoreSize,
                      height: orbCoreSize,
                      borderRadius: orbCoreSize / 2,
                      borderColor: phaseGlow.ring,
                      opacity: ripple3Anim.interpolate({
                        inputRange: [0, 0.3, 1],
                        outputRange: [0, 0.32, 0],
                      }),
                      transform: [
                        {
                          scale: ripple3Anim.interpolate({
                            inputRange: [0, 1],
                            outputRange: [1, 1.46],
                          }),
                        },
                      ],
                    },
                  ]}
                />
                <Animated.View
                  style={[
                    styles.orbCore,
                    {
                      width: orbCoreSize,
                      height: orbCoreSize,
                      transform: [{ scale: coreBreathAnim }],
                    },
                  ]}
                >
                  <Animated.View style={{ transform: [{ scale: orbPressAnim }] }}>
                    <View style={[styles.orbRingOuter, { borderColor: phaseGlow.ring, shadowColor: phaseGlow.primary }]}>
                      <View style={styles.orbRing}>
                        <BotAvatar
                          shape={bot?.shape ?? 'cercle'}
                          color={accent}
                          provider={bot?.nativeBinding?.provider}
                          accountId={bot?.nativeBinding?.accountId}
                          avatarStyle={isMuse ? 'muse-live' : (bot?.avatarStyle || bot?.nativeBinding?.avatarStyle)}
                          surface="dark"
                          size={avatarRenderSize}
                          animated
                          active={phase === 'thinking' || phase === 'speaking'}
                          reactionKey={avatarReactionKey}
                          ringColor={isMuse ? 'transparent' : 'rgba(255,255,255,0.12)'}
                        />
                      </View>
                    </View>
                  </Animated.View>
                </Animated.View>
              </Pressable>

              {!keyboardOpen ? (
                showWaveform ? (
                  <View style={styles.waveRow} testID="voice-waveform">
                    {WAVE_HEIGHTS.map((barHeight, index) => {
                      const bandIdx = WAVE_BAND_MAP[index] ?? 0;
                      const bandVal = waveBands[bandIdx] ?? waveBands[0];
                      const distFromCenter = Math.abs(index - 3);
                      return (
                        <Animated.View
                          key={index}
                          style={[
                            styles.waveBar,
                            {
                              height: barHeight,
                              opacity: distFromCenter === 0 ? 1 : distFromCenter === 1 ? 0.88 : distFromCenter === 2 ? 0.74 : 0.56,
                              backgroundColor: activeBarColor,
                              shadowColor: activeBarColor,
                              shadowOpacity: 0.45,
                              shadowRadius: 6,
                              shadowOffset: { width: 0, height: 0 },
                              transform: [{ scaleY: bandVal }],
                            },
                          ]}
                        />
                      );
                    })}
                  </View>
                ) : voiceMode === 'official' && !officialConnected ? null : (
                  <View style={styles.waveSpacer} />
                )
              ) : null}

              <Animated.View
                style={[
                  styles.statusLine,
                  voiceMode === 'official' && !officialConnected && styles.statusLineConnecting,
                  keyboardOpen && { marginTop: 4 },
                  phase === 'error' && styles.statusPillError,
                  isConnectedHint && styles.statusPillSuccess,
                  micRecovering && styles.statusPillWarn,
                  {
                    opacity: statusEntryAnim.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }),
                    transform: [{ translateY: statusEntryAnim.interpolate({ inputRange: [0, 1], outputRange: [4, 0] }) }],
                  },
                ]}
              >
                <View style={[styles.statusPillDot, { backgroundColor: micRecovering ? '#f59e0b' : liveDotColor }]} />
                <Text
                  style={[
                    styles.statusPillText,
                    phase === 'error' && { color: '#fde68a' },
                    isConnectedHint && { color: '#6ee7b7' },
                    micRecovering && { color: '#fde68a' },
                  ]}
                >
                  {statusLabel}
                </Text>
              </Animated.View>
            </View>

            <Animated.View
              style={[
                styles.captionZone,
                keyboardOpen && styles.captionZoneCompact,
                {
                  opacity: captionEntryAnim.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] }),
                  transform: [{ translateY: captionEntryAnim.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }],
                },
              ]}
            >
              {errorText ? (
                <View style={styles.errorCard}>
                  <Text style={styles.errorText}>{errorText}</Text>
                  <View style={styles.errorActions}>
                    <Pressable
                      testID="voice-retry-btn"
                      accessibilityRole="button"
                      onPress={() => {
                        if (voiceMode === 'official') {
                          handleInterruptOrPrimary();
                          return;
                        }
                        autoRetryCountRef.current = 0;
                        setMuted(false);
                        mutedRef.current = false;
                        setKeyboardOpen(false);
                        keyboardOpenRef.current = false;
                        beginListening({ forceCancel: true });
                      }}
                      style={({ pressed }) => [styles.errorRetryBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.errorRetryText}>{t('重试语音')}</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={handleToggleKeyboard}
                      style={({ pressed }) => [styles.errorKeyboardBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.errorKeyboardText}>{t('改用文字')}</Text>
                    </Pressable>
                  </View>
                </View>
              ) : hasAnyCaption ? (
                <View style={styles.dualCaptionStack} testID="voice-dual-caption-stage">
                  {displayUserCaption ? (
                    <View style={styles.userBubbleRow}>
                      <View
                        style={[
                          styles.captionCard,
                          styles.userCaptionCard,
                          Boolean(displayAssistantCaption) && captionRole === 'assistant' && styles.captionCardInactive,
                        ]}
                        testID="voice-user-caption"
                      >
                        <View style={styles.userCaptionHeader}>
                          <Text style={styles.userSpeakerLabel}>{t('我')}</Text>
                          <View style={[styles.userSpeakerDot, { backgroundColor: userCaptionFinal ? '#6ee7b7' : '#34d399' }]} />
                        </View>
                        <ScrollView
                          ref={userCaptionScrollRef}
                          style={[styles.captionScroll, styles.userCaptionScroll, keyboardOpen && styles.userCaptionScrollCompact]}
                          contentContainerStyle={styles.userCaptionContent}
                          showsVerticalScrollIndicator={false}
                          onContentSizeChange={() => userCaptionScrollRef.current?.scrollToEnd?.({ animated: true })}
                        >
                          <Text style={styles.userCaptionText}>{displayUserCaption}</Text>
                        </ScrollView>
                      </View>
                    </View>
                  ) : null}
                  {displayAssistantCaption ? (
                    <View style={styles.assistantBubbleRow}>
                      <View
                        style={[
                          styles.captionCard,
                          styles.assistantCaptionCard,
                          Boolean(displayUserCaption) && captionRole === 'user' && styles.captionCardInactive,
                        ]}
                        testID="voice-assistant-caption"
                      >
                        <View style={styles.assistantBubbleHeader}>
                          <View style={[styles.userSpeakerDot, { backgroundColor: '#7dd3fc' }]} />
                          <Text style={styles.assistantSpeakerLabel} numberOfLines={1}>{displayNameRef.current}</Text>
                        </View>
                        <ScrollView
                          ref={captionScrollRef}
                          style={[styles.captionScroll, styles.assistantCaptionScroll, keyboardOpen && styles.assistantCaptionScrollCompact]}
                          contentContainerStyle={styles.assistantCaptionContent}
                          showsVerticalScrollIndicator={false}
                          onContentSizeChange={() => captionScrollRef.current?.scrollToEnd?.({ animated: true })}
                        >
                          <Text style={styles.captionText}>{displayAssistantCaption}</Text>
                        </ScrollView>
                        {voiceMode === 'local' && phase !== 'speaking' && phase !== 'thinking' && speakerEnabled ? (
                          <Pressable
                            testID="voice-replay-btn"
                            accessibilityRole="button"
                            onPress={handleReplayReply}
                            style={({ pressed }) => [styles.replayBtn, pressed && styles.pressed]}
                          >
                            <VolumeIcon size={12} color="#93c5fd" />
                            <Text style={styles.replayBtnText}>{t('重新朗读')}</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  ) : null}
                </View>
              ) : voiceMode === 'official' ? (
                officialConnected && !muted ? (
                  <View style={styles.officialIdleCaptionPill}>
                    <Text style={styles.officialIdleCaptionText}>
                      {t('直接开口说话，字幕将实时显示在这里')}
                    </Text>
                  </View>
                ) : muted ? (
                  <View style={styles.officialMutedCaptionPill} testID="voice-muted-hint">
                    <MicOffIcon size={13} color="#fca5a5" />
                    <Text style={styles.officialMutedCaptionText}>
                      {t('麦克风已静音，点击下方按钮恢复说话')}
                    </Text>
                  </View>
                ) : null
              ) : (
                <Text style={styles.captionHint}>
                  {t('直接说话即可自动发送，也可点右上角键盘打字交流，回复时轻点头像可打断。')}
                </Text>
              )}
            </Animated.View>
          </Animated.View>

          {keyboardOpen ? (
            <View style={styles.textInputBar}>
              <TextInput
                testID="voice-text-input"
                value={textDraft}
                onChangeText={setTextDraft}
                placeholder={t('在通话中发送文字消息…')}
                placeholderTextColor="#6b7280"
                style={styles.textInput}
                returnKeyType="send"
                onSubmitEditing={handleSubmitText}
              />
              <Pressable
                testID="voice-text-send"
                accessibilityRole="button"
                accessibilityLabel={t('发送')}
                disabled={!textDraft.trim() || phase === 'thinking'}
                onPress={handleSubmitText}
                style={({ pressed }) => [
                  styles.textSendBtn,
                  (!textDraft.trim() || phase === 'thinking') && { opacity: 0.45 },
                  pressed && styles.pressed,
                ]}
              >
                <ArrowUpIcon size={16} color="#0d0f14" />
              </Pressable>
            </View>
          ) : null}

          {/* Bottom 3-button voice dock */}
          <View style={styles.controlsDock}>
            <View style={[styles.controls, voiceMode === 'official' && styles.controlsEven]}>
              <View style={styles.ctrlCol}>
                <Pressable
                  testID="voice-mute-btn"
                  accessibilityRole="button"
                  accessibilityLabel={muted ? t('取消静音') : t('静音')}
                  onPress={handleToggleMute}
                  style={({ pressed }) => [
                    styles.ctrlCircleBtn,
                    muted && styles.ctrlBtnMuted,
                    pressed && styles.pressed,
                  ]}
                >
                  {muted ? (
                    <MicOffIcon size={22} color="#fca5a5" />
                  ) : (
                    <MicIcon size={22} color="#f9fafb" />
                  )}
                </Pressable>
                <Text style={[styles.ctrlLabel, muted && { color: '#fca5a5' }]}>
                  {muted ? t('已静音') : t('静音')}
                </Text>
              </View>

              {voiceMode === 'official' ? (
                <View style={styles.ctrlCol}>
                  <Pressable
                    testID="voice-toggle-speaker"
                    accessibilityRole="button"
                    accessibilityLabel={speakerEnabled ? t('免提') : t('听筒')}
                    onPress={handleToggleSpeaker}
                    style={({ pressed }) => [
                      styles.ctrlCircleBtn,
                      speakerEnabled && styles.ctrlCircleBtnActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    <VolumeIcon size={22} color={speakerEnabled ? '#0d0f14' : '#f9fafb'} />
                  </Pressable>
                  <Text style={[styles.ctrlLabel, speakerEnabled && { color: '#f9fafb' }]}>
                    {speakerEnabled ? t('免提') : t('听筒')}
                  </Text>
                </View>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={primaryButtonLabel}
                  onPress={handleInterruptOrPrimary}
                  style={({ pressed }) => [styles.ctrlBtnPrimary, pressed && styles.pressed]}
                >
                  {phase === 'thinking' ? (
                    <StopIcon size={18} color="#0d0f14" />
                  ) : phase === 'speaking' ? (
                    <VolumeIcon size={20} color="#0d0f14" />
                  ) : (
                    <MicIcon size={20} color="#0d0f14" />
                  )}
                  <Text style={styles.ctrlPrimaryLabel}>{primaryButtonLabel}</Text>
                </Pressable>
              )}

              <View style={styles.ctrlCol}>
                <Pressable
                  testID="voice-hangup-btn"
                  accessibilityRole="button"
                  accessibilityLabel={t('挂断')}
                  onPress={handleHangUp}
                  style={({ pressed }) => [styles.hangUpBtn, pressed && styles.pressed]}
                >
                  <HangUpIcon size={28} color="#ffffff" />
                </Pressable>
                <Text style={styles.hangUpLabel}>{t('挂断')}</Text>
              </View>
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
    ) : null}
    {visible && minimized ? (
      <Animated.View
        pointerEvents="box-none"
        testID="voice-minimized-bar"
        {...miniPanResponder.panHandlers}
        style={[
          styles.miniFloatWrap,
          {
            width: miniDocked ? dockWidth : pillWidth,
            transform: [{ translateX: miniX }, { translateY: miniY }],
          },
        ]}
      >
        {miniDocked ? (
          <View
            testID="voice-docked-tab"
            style={[
              styles.miniDockedTab,
              miniSide === 'left' ? styles.miniDockedLeft : styles.miniDockedRight,
              { borderColor: miniBorderColor },
            ]}
          >
            <Pressable
              testID="voice-undock-btn"
              accessibilityRole="button"
              accessibilityLabel={t('展开通话条')}
              onPress={() => {
                if (!miniDraggedRef.current) handleUndockFromSide();
              }}
              style={({ pressed }) => [styles.miniDockedPress, pressed && styles.pressed]}
            >
              <View style={styles.miniDockedAvatarWrap}>
                <BotAvatar
                  shape={bot?.shape ?? 'cercle'}
                  color={accent}
                  provider={bot?.nativeBinding?.provider}
                  accountId={bot?.nativeBinding?.accountId}
                  avatarStyle={isMuse ? 'muse-live' : (bot?.avatarStyle || bot?.nativeBinding?.avatarStyle)}
                  surface="dark"
                  size={30}
                  animated
                  active={phase === 'thinking' || phase === 'speaking'}
                  reactionKey={avatarReactionKey}
                  ringColor="#141822"
                />
                <View style={[styles.miniDockedDotBadge, { backgroundColor: liveDotColor }]} />
              </View>
              <Text style={[styles.miniDockedTimer, { color: liveDotColor }]}>{formatCallDuration(elapsedSec)}</Text>
              <View style={styles.miniDockedGrip} />
            </Pressable>
          </View>
        ) : (
          <View style={[styles.miniBar, { borderColor: miniBorderColor }]}>
            <Pressable
              testID="voice-expand-btn"
              accessibilityRole="button"
              accessibilityLabel={t('通话中 · 点击返回')}
              onPress={() => {
                if (!miniDraggedRef.current) handleExpand();
              }}
              style={({ pressed }) => [styles.miniMainTap, pressed && styles.pressed]}
            >
              <BotAvatar
                shape={bot?.shape ?? 'cercle'}
                color={accent}
                provider={bot?.nativeBinding?.provider}
                accountId={bot?.nativeBinding?.accountId}
                avatarStyle={isMuse ? 'muse-live' : (bot?.avatarStyle || bot?.nativeBinding?.avatarStyle)}
                surface="dark"
                size={34}
                animated
                active={phase === 'thinking' || phase === 'speaking'}
                reactionKey={avatarReactionKey}
                ringColor="#141822"
              />
              <View style={styles.miniCopy}>
                <View style={styles.miniTitleRow}>
                  <View style={styles.miniEqRow} pointerEvents="none">
                    {[0, 1, 2].map(idx => (
                      <Animated.View
                        key={idx}
                        style={[
                          styles.miniEqBar,
                          {
                            backgroundColor: liveDotColor,
                            transform: [{ scaleY: waveBands[idx] ?? waveBands[0] }],
                          },
                        ]}
                      />
                    ))}
                  </View>
                  <Text style={styles.miniSub} numberOfLines={1}>
                    {captionText || statusLabel || t('通话中 · 点击返回')}
                  </Text>
                </View>
              </View>
            </Pressable>
            <View style={styles.miniActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={muted ? t('取消静音') : t('静音')}
                onPress={handleToggleMute}
                style={({ pressed }) => [
                  styles.miniIconBtn,
                  muted && styles.miniMuteBtnOn,
                  pressed && styles.pressed,
                ]}
              >
                {muted ? (
                  <MicOffIcon size={15} color="#fca5a5" />
                ) : (
                  <MicIcon size={15} color="#f9fafb" />
                )}
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('挂断')}
                onPress={handleHangUp}
                style={({ pressed }) => [styles.miniHangUpBtn, pressed && styles.pressed]}
              >
                <HangUpIcon size={18} color="#ffffff" />
              </Pressable>
              <Pressable
                testID="voice-dock-side-btn"
                accessibilityRole="button"
                accessibilityLabel={t('收起到侧边')}
                onPress={() => handleDockToSide()}
                style={({ pressed }) => [styles.miniDockBtn, pressed && styles.pressed]}
              >
                <View style={miniSide === 'left' ? { transform: [{ rotate: '180deg' }] } : undefined}>
                  <ChevronIcon size={12} color="#cbd5e1" />
                </View>
              </Pressable>
            </View>
          </View>
        )}
      </Animated.View>
    ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#08080a',
    paddingHorizontal: 22,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  topSideLeft: {
    minWidth: 44,
    alignItems: 'flex-start',
  },
  topCopy: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    gap: 4,
  },
  botTitle: {
    color: '#f8fafc',
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.3,
    textAlign: 'center',
  },
  timerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  liveDotWrap: {
    width: 10,
    height: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  liveDotRing: {
    position: 'absolute',
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.2,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  ambientDriftOrb: {
    position: 'absolute',
  },
  bottomEdgeAurora: {
    position: 'absolute',
    left: -40,
    right: -40,
    bottom: -30,
    height: 230,
  },
  timerText: {
    color: '#cbd5e1',
    fontSize: 12.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  modeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  modeBadgeOfficial: {
    backgroundColor: 'rgba(37,99,235,0.22)',
    borderColor: 'rgba(96,165,250,0.42)',
  },
  modeBadgeText: { color: '#9ca3af', fontSize: 10.5, fontWeight: '700' },
  modeBadgeTextOfficial: { color: '#93c5fd' },
  topActions: {
    minWidth: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
    flexShrink: 0,
  },
  topCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(22,22,26,0.74)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    overflow: 'hidden',
  },
  topCapsuleBtn: {
    width: 40,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCapsuleSep: {
    width: 1,
    height: 18,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  topIconBtnOn: {
    backgroundColor: 'rgba(59,130,246,0.26)',
  },
  speakerBtn: {
    height: 38,
    paddingHorizontal: 11,
    borderRadius: 19,
    flexDirection: 'row',
    gap: 5,
    backgroundColor: 'rgba(59,130,246,0.18)',
    borderWidth: 1,
    borderColor: 'rgba(96,165,250,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  speakerBtnOff: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderColor: 'rgba(255,255,255,0.16)',
  },
  speakerBtnText: {
    color: '#93c5fd',
    fontSize: 12,
    fontWeight: '600',
  },
  speakerBtnTextOff: {
    color: '#9ca3af',
  },
  topCloseBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(22,22,26,0.74)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sceneBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
    marginBottom: 2,
  },
  sceneSegWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    padding: 3,
    borderRadius: 99,
    backgroundColor: 'rgba(12,16,32,0.52)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.10)',
  },
  scenePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4.5,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  scenePillAurora: {
    backgroundColor: 'rgba(52,20,48,0.72)',
    borderColor: 'rgba(255,165,120,0.44)',
  },
  scenePillFireworks: {
    backgroundColor: 'rgba(38,20,68,0.72)',
    borderColor: 'rgba(255,207,120,0.42)',
  },
  scenePillSkyWheel: {
    backgroundColor: 'rgba(18,40,74,0.76)',
    borderColor: 'rgba(255,244,222,0.42)',
  },
  scenePillText: {
    color: 'rgba(203,213,225,0.78)',
    fontSize: 10.5,
    fontWeight: '600',
    letterSpacing: 0.15,
  },
  scenePillTextAurora: {
    color: '#ffd2a8',
  },
  scenePillTextFireworks: {
    color: '#fde68a',
  },
  scenePillTextSkyWheel: {
    color: '#fff4de',
  },
  salvoPill: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: 'rgba(255,207,120,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255,207,120,0.42)',
  },
  salvoPillText: {
    color: '#ffdf9e',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  stage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    paddingBottom: 10,
  },
  heroZone: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 270,
  },
  heroZoneCompact: {
    flex: 0,
    minHeight: 0,
    paddingVertical: 4,
  },
  captionZone: {
    width: '100%',
    minHeight: 152,
    justifyContent: 'flex-end',
    alignItems: 'stretch',
    paddingBottom: 6,
  },
  captionZoneCompact: {
    minHeight: 68,
    flexShrink: 1,
    paddingBottom: 4,
  },
  orbTouch: {
    width: 254,
    height: 254,
    alignItems: 'center',
    justifyContent: 'center',
  },
  orbHalosSvg: {
    position: 'absolute',
  },
  rippleRing: {
    position: 'absolute',
    width: 198,
    height: 198,
    borderRadius: 99,
    borderWidth: 1.4,
  },
  orbCore: {
    width: 198,
    height: 198,
    alignItems: 'center',
    justifyContent: 'center',
  },
  orbRingOuter: {
    padding: 5,
    borderRadius: 999,
    borderWidth: 1,
    backgroundColor: 'rgba(255,255,255,0.025)',
    shadowOpacity: 0.36,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 0 },
    alignItems: 'center',
    justifyContent: 'center',
  },
  orbRing: {
    padding: 2,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    backgroundColor: 'rgba(7,11,22,0.52)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  waveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6.5,
    height: 36,
    marginTop: 8,
  },
  waveSpacer: {
    height: 36,
    marginTop: 8,
  },
  waveBar: {
    width: 3.5,
    height: 16,
    borderRadius: 99,
  },
  statusLine: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 6.5,
    borderRadius: 999,
    backgroundColor: 'rgba(14,11,24,0.46)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.11)',
  },
  statusLineConnecting: {
    marginTop: 2,
  },
  statusPillDot: {
    width: 6.5,
    height: 6.5,
    borderRadius: 3.5,
  },
  statusPillError: {
    backgroundColor: 'rgba(245,158,11,0.15)',
    borderWidth: 1,
    borderColor: 'rgba(245,158,11,0.36)',
  },
  statusPillWarn: {
    backgroundColor: 'rgba(245,158,11,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(251,191,36,0.34)',
  },
  statusPillSuccess: {
    backgroundColor: 'rgba(16,185,129,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.4)',
  },
  statusPillText: { color: '#e2e8f0', fontSize: 13.5, fontWeight: '600', letterSpacing: -0.1 },
  transcriptStack: {
    width: '100%',
    gap: 8,
  },
  userQuoteChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.11)',
    alignSelf: 'flex-end',
    maxWidth: '88%',
  },
  userQuoteDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#34d399',
    flexShrink: 0,
  },
  userQuotePrefix: {
    color: 'rgba(167, 243, 208, 0.85)',
    fontSize: 11.5,
    fontWeight: '700',
    flexShrink: 0,
  },
  userQuoteText: {
    color: 'rgba(226, 232, 240, 0.88)',
    fontSize: 13,
    lineHeight: 18,
    flexShrink: 1,
  },
  dualCaptionStack: {
    width: '100%',
    gap: 10,
  },
  userBubbleRow: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  assistantBubbleRow: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'flex-start',
  },
  captionCardInactive: {
    opacity: 0.72,
  },
  captionCard: {
    flexShrink: 1,
    minWidth: 108,
    borderRadius: 18,
    backgroundColor: 'rgba(12,9,22,0.52)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.10)',
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  userCaptionCard: {
    maxWidth: '82%',
    gap: 4,
    borderBottomRightRadius: 6,
    backgroundColor: 'rgba(10,28,25,0.56)',
    borderColor: 'rgba(52,211,153,0.28)',
    alignItems: 'flex-end',
  },
  userCaptionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
  },
  assistantBubbleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 6,
  },
  userSpeakerDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  userSpeakerLabel: {
    color: 'rgba(167, 243, 208, 0.90)',
    fontSize: 12,
    fontWeight: '600',
    textShadowColor: 'rgba(0,0,0,0.65)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },
  assistantSpeakerLabel: {
    color: 'rgba(186, 230, 253, 0.90)',
    fontSize: 12,
    fontWeight: '600',
    textShadowColor: 'rgba(0,0,0,0.65)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },
  userCaptionScroll: {
    maxHeight: 68,
  },
  userCaptionScrollCompact: {
    maxHeight: 42,
  },
  assistantCaptionScroll: {
    maxHeight: 112,
  },
  assistantCaptionScrollCompact: {
    maxHeight: 62,
  },
  userCaptionContent: {
    paddingBottom: 2,
    alignItems: 'flex-start',
  },
  userCaptionText: {
    color: '#ecfdf5',
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '500',
    letterSpacing: -0.15,
    textAlign: 'left',
    textShadowColor: 'rgba(0,0,0,0.68)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 8,
  },
  assistantCaptionCard: {
    maxWidth: '86%',
    gap: 5,
    borderBottomLeftRadius: 6,
    backgroundColor: 'rgba(11,18,36,0.58)',
    borderColor: 'rgba(125,211,252,0.28)',
    alignItems: 'flex-start',
  },
  assistantCaptionContent: {
    alignItems: 'flex-start',
    paddingBottom: 2,
  },
  captionScroll: {
    flexGrow: 0,
  },
  captionText: {
    color: '#f8fafc',
    fontSize: 16,
    lineHeight: 24,
    fontWeight: '500',
    letterSpacing: -0.2,
    textAlign: 'left',
    textShadowColor: 'rgba(0,0,0,0.74)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 10,
  },
  officialIdleCaptionPill: {
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.045)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  officialIdleCaptionText: {
    color: 'rgba(203, 213, 225, 0.72)',
    fontSize: 13,
    fontWeight: '500',
    textAlign: 'center',
  },
  officialMutedCaptionPill: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 15,
    paddingVertical: 9.5,
    borderRadius: 999,
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.28)',
  },
  officialMutedCaptionText: {
    color: 'rgba(254, 202, 202, 0.9)',
    fontSize: 12.5,
    fontWeight: '600',
    textAlign: 'center',
  },
  replayBtn: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: 'rgba(59,130,246,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(96,165,250,0.35)',
  },
  replayBtnText: {
    color: '#93c5fd',
    fontSize: 12,
    fontWeight: '600',
  },
  captionHint: {
    alignSelf: 'center',
    color: 'rgba(203, 213, 225, 0.76)',
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
    paddingHorizontal: 14,
  },
  errorCard: {
    width: '100%',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 22,
    backgroundColor: 'rgba(239,68,68,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(248,113,113,0.34)',
    alignItems: 'center',
    gap: 12,
  },
  errorText: {
    color: '#fecaca',
    fontSize: 13.5,
    lineHeight: 19.5,
    textAlign: 'center',
  },
  errorActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  errorRetryBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 99,
    backgroundColor: '#f8fafc',
  },
  errorRetryText: { color: '#0d0f14', fontSize: 12.5, fontWeight: '700' },
  errorKeyboardBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  errorKeyboardText: { color: '#e5e7eb', fontSize: 12.5, fontWeight: '600' },
  textInputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(22, 22, 26, 0.84)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.13)',
    marginBottom: 10,
  },
  textInput: {
    flex: 1,
    color: '#f9fafb',
    fontSize: 14.5,
    paddingVertical: 6,
  },
  textSendBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#f9fafb',
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlsDock: {
    paddingTop: 10,
    paddingBottom: 6,
    paddingHorizontal: 14,
    backgroundColor: 'transparent',
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 16,
    paddingTop: 0,
  },
  controlsEven: {
    justifyContent: 'space-evenly',
  },
  ctrlCol: {
    alignItems: 'center',
    gap: 8,
    width: 76,
  },
  ctrlCircleBtn: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    borderTopColor: 'rgba(255,255,255,0.28)',
    shadowColor: '#000000',
    shadowOpacity: 0.28,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctrlCircleBtnActive: {
    backgroundColor: 'rgba(248, 250, 252, 0.96)',
    borderColor: '#ffffff',
    borderTopColor: '#ffffff',
    shadowColor: '#ffffff',
    shadowOpacity: 0.24,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 3 },
  },
  ctrlBtnMuted: {
    backgroundColor: 'rgba(239, 68, 68, 0.24)',
    borderColor: 'rgba(248, 113, 113, 0.45)',
    borderTopColor: 'rgba(254, 202, 202, 0.45)',
  },
  ctrlLabel: { color: 'rgba(226, 232, 240, 0.88)', fontSize: 12, fontWeight: '600', letterSpacing: 0.1 },
  ctrlBtnPrimary: {
    flex: 1,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#f8fafc',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    shadowColor: '#000000',
    shadowOpacity: 0.28,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  ctrlPrimaryLabel: { color: '#0d0f14', fontSize: 15, fontWeight: '700' },
  hangUpBtn: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#ef3340',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    borderTopColor: 'rgba(255,255,255,0.34)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#ef3340',
    shadowOpacity: 0.52,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  hangUpLabel: { color: 'rgba(226, 232, 240, 0.86)', fontSize: 12, fontWeight: '600' },
  miniFloatWrap: {
    position: 'absolute',
    left: 0,
    top: 0,
    zIndex: 50,
  },
  miniBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 9,
    paddingLeft: 12,
    paddingRight: 10,
    borderRadius: 30,
    backgroundColor: 'rgba(11, 16, 28, 0.96)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    shadowColor: '#000000',
    shadowOpacity: 0.4,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 10,
  },
  miniDockedTab: {
    backgroundColor: 'rgba(11, 16, 28, 0.96)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    shadowColor: '#000000',
    shadowOpacity: 0.36,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
    overflow: 'hidden',
  },
  miniDockedLeft: {
    borderTopRightRadius: 22,
    borderBottomRightRadius: 22,
    borderTopLeftRadius: 0,
    borderBottomLeftRadius: 0,
    borderLeftWidth: 0,
  },
  miniDockedRight: {
    borderTopLeftRadius: 22,
    borderBottomLeftRadius: 22,
    borderTopRightRadius: 0,
    borderBottomRightRadius: 0,
    borderRightWidth: 0,
  },
  miniDockedPress: {
    paddingVertical: 8,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  miniDockedAvatarWrap: {
    position: 'relative',
  },
  miniDockedDotBadge: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    borderWidth: 1.5,
    borderColor: '#0d111c',
  },
  miniDockedTimer: {
    color: '#34d399',
    fontSize: 10.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  miniDockedGrip: {
    width: 18,
    height: 3,
    borderRadius: 1.5,
    backgroundColor: 'rgba(255,255,255,0.28)',
  },
  miniMainTap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    minWidth: 0,
  },
  miniCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  miniTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  miniEqRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2.5,
    height: 12,
  },
  miniEqBar: {
    width: 2.5,
    height: 10,
    borderRadius: 2,
  },
  miniTitle: {
    color: '#f9fafb',
    fontSize: 13.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  miniTimer: {
    color: '#34d399',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  miniSub: {
    color: '#9ca3af',
    fontSize: 11.5,
  },
  miniActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  miniIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniMuteBtnOn: {
    backgroundColor: 'rgba(239, 68, 68, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.45)',
  },
  miniHangUpBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#ef3340',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniDockBtn: {
    width: 26,
    height: 34,
    borderRadius: 13,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.8, transform: [{ scale: 0.94 }] },
});
