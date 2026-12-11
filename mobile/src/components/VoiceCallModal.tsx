import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { createDictation, type DictationError, type DictationState } from '../dictation';
import { getDictationRecognizer } from '../dictationDevice';
import { localeTag, t, useTranslation } from '../i18n';
import { speakReply, stopReplySpeech } from '../speechDevice';
import type { Bot, Message, Thread } from '../data';
import { BotAvatar } from './BotAvatar';
import { CloseIcon, HangUpIcon, MicIcon, StopIcon, VolumeIcon } from './Icons';

type VoicePhase = 'listening' | 'thinking' | 'speaking' | 'muted' | 'error';

const IDLE_DICTATION: DictationState = { phase: 'idle', transcript: '', volume: 0 };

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
    case 'unavailable': return t('请在 iPhone 设置中开启 Siri 与听写后重试。');
    case 'network': return t('语音识别需要网络，请稍后重试。');
    default: return t('语音输入失败，请重试。');
  }
}

/**
 * Grok Bot style full-screen live voice conversation mode:
 * continuous auto-send listening -> thinking -> interruptible spoken reply loop.
 */
export function VoiceCallModal({
  visible,
  onClose,
  thread,
  bot,
  messages,
  onSend,
  onStop,
  onSwitchMuseOfficialCall,
}: {
  visible: boolean;
  onClose: () => void;
  thread: Thread;
  bot?: Bot;
  messages: Message[];
  onSend: (text: string) => void;
  onStop: () => void;
  onSwitchMuseOfficialCall?: () => void;
}) {
  useTranslation();
  const insets = useSafeAreaInsets();
  const [phase, setPhase] = useState<VoicePhase>('listening');
  const [muted, setMuted] = useState(false);
  const [dictation, setDictation] = useState<DictationState>(IDLE_DICTATION);
  const [captionText, setCaptionText] = useState('');
  const [errorText, setErrorText] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);

  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const onSendRef = useRef(onSend);
  onSendRef.current = onSend;
  const controllerRef = useRef<ReturnType<typeof createDictation> | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const awaitingReplyRef = useRef(false);
  const lastSpokenIdRef = useRef<string>('');
  const sawTypingRef = useRef(false);

  const pulseAnim = useRef(new Animated.Value(1)).current;
  const auraAnim = useRef(new Animated.Value(0.35)).current;

  const latestAssistant = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m.from !== 'user' && !m.notice && m.text.trim()) return m;
    }
    return undefined;
  }, [messages]);

  const clearSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  }, []);

  const beginListening = useCallback(() => {
    if (!visibleRef.current || mutedRef.current) return;
    clearSilenceTimer();
    setErrorText('');
    setPhase('listening');
    void stopReplySpeech().catch(() => undefined);
    void controllerRef.current?.start(localeTag());
  }, [clearSilenceTimer]);

  // Call duration timer
  useEffect(() => {
    if (!visible) {
      setElapsedSec(0);
      return;
    }
    const timer = setInterval(() => setElapsedSec(s => s + 1), 1000);
    return () => clearInterval(timer);
  }, [visible]);

  // Ambient aura & orb breathing animation
  useEffect(() => {
    if (!visible) return;
    if (phase === 'listening') {
      const targetScale = 1 + Math.min(0.28, dictation.volume * 0.34);
      Animated.spring(pulseAnim, {
        toValue: targetScale,
        useNativeDriver: true,
        speed: 18,
        bounciness: 6,
      }).start();
      Animated.timing(auraAnim, {
        toValue: 0.35 + Math.min(0.45, dictation.volume * 0.55),
        duration: 120,
        useNativeDriver: true,
      }).start();
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.parallel([
          Animated.timing(pulseAnim, {
            toValue: phase === 'speaking' ? 1.14 : 1.07,
            duration: phase === 'speaking' ? 620 : 1050,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(auraAnim, {
            toValue: phase === 'speaking' ? 0.68 : 0.48,
            duration: phase === 'speaking' ? 620 : 1050,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
        Animated.parallel([
          Animated.timing(pulseAnim, {
            toValue: 0.98,
            duration: phase === 'speaking' ? 620 : 1050,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(auraAnim, {
            toValue: 0.24,
            duration: phase === 'speaking' ? 620 : 1050,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [visible, phase, dictation.volume, pulseAnim, auraAnim]);

  // Lifecycle of speech recognizer inside modal
  useEffect(() => {
    if (!visible) {
      clearSilenceTimer();
      controllerRef.current?.dispose();
      controllerRef.current = null;
      void stopReplySpeech().catch(() => undefined);
      awaitingReplyRef.current = false;
      sawTypingRef.current = false;
      setDictation(IDLE_DICTATION);
      setCaptionText('');
      setErrorText('');
      return;
    }

    lastSpokenIdRef.current = latestAssistant?.id || '';
    setMuted(false);
    mutedRef.current = false;

    const dictator = createDictation({
      getRecognizer: getDictationRecognizer,
      onState: next => {
        if (!visibleRef.current) return;
        setDictation(next);
        if (next.transcript.trim()) {
          setCaptionText(next.transcript.trim());
          clearSilenceTimer();
          silenceTimerRef.current = setTimeout(() => {
            if (visibleRef.current && phaseRef.current === 'listening') {
              dictator.finish();
            }
          }, 1650);
        }
      },
      onText: text => {
        clearSilenceTimer();
        const clean = text.trim();
        if (!visibleRef.current || !clean) {
          if (visibleRef.current && !mutedRef.current && phaseRef.current === 'listening') {
            setTimeout(() => beginListening(), 350);
          }
          return;
        }
        void Haptics.selectionAsync?.().catch(() => undefined);
        setCaptionText(clean);
        awaitingReplyRef.current = true;
        sawTypingRef.current = false;
        setPhase('thinking');
        onSendRef.current(clean);
      },
      onError: err => {
        clearSilenceTimer();
        if (!visibleRef.current) return;
        if (err === 'no-speech' || err === 'interrupted') {
          if (!mutedRef.current && phaseRef.current === 'listening') {
            setTimeout(() => beginListening(), 450);
          }
          return;
        }
        setErrorText(voiceErrorLabel(err));
        setPhase('error');
      },
    });
    controllerRef.current = dictator;
    const bootTimer = setTimeout(() => beginListening(), 220);

    return () => {
      clearTimeout(bootTimer);
      clearSilenceTimer();
      dictator.dispose();
      controllerRef.current = null;
      void stopReplySpeech().catch(() => undefined);
    };
  }, [visible, beginListening, clearSilenceTimer]);

  // Watch assistant reply completion and speak it aloud
  useEffect(() => {
    if (!visible || !awaitingReplyRef.current) return;
    if (thread.typing) {
      sawTypingRef.current = true;
      if (latestAssistant?.text.trim() && latestAssistant.id !== lastSpokenIdRef.current) {
        setCaptionText(latestAssistant.text.trim());
      }
      return;
    }
    if (!latestAssistant || latestAssistant.id === lastSpokenIdRef.current) return;
    if (!sawTypingRef.current && !latestAssistant.text.trim()) return;

    awaitingReplyRef.current = false;
    sawTypingRef.current = false;
    lastSpokenIdRef.current = latestAssistant.id;
    const spoken = cleanForSpeech(latestAssistant.text);
    setCaptionText(latestAssistant.text.trim());
    if (!spoken) {
      if (!mutedRef.current) setTimeout(() => beginListening(), 300);
      return;
    }
    setPhase('speaking');
    speakReply(spoken, {
      onDone: () => {
        if (visibleRef.current && !mutedRef.current && phaseRef.current === 'speaking') {
          setTimeout(() => beginListening(), 320);
        }
      },
      onStopped: () => undefined,
      onError: () => {
        if (visibleRef.current && !mutedRef.current && phaseRef.current === 'speaking') {
          setTimeout(() => beginListening(), 350);
        }
      },
    });
  }, [visible, thread.typing, latestAssistant, beginListening]);

  function handleInterruptOrPrimary() {
    void Haptics.selectionAsync?.().catch(() => undefined);
    if (phase === 'speaking') {
      void stopReplySpeech().catch(() => undefined);
      setMuted(false);
      mutedRef.current = false;
      beginListening();
      return;
    }
    if (phase === 'thinking') {
      awaitingReplyRef.current = false;
      onStop();
      setMuted(false);
      mutedRef.current = false;
      setTimeout(() => beginListening(), 220);
      return;
    }
    if (phase === 'listening' && dictation.transcript.trim()) {
      clearSilenceTimer();
      controllerRef.current?.finish();
      return;
    }
    setMuted(false);
    mutedRef.current = false;
    beginListening();
  }

  function handleToggleMute() {
    void Haptics.selectionAsync?.().catch(() => undefined);
    if (!muted) {
      setMuted(true);
      mutedRef.current = true;
      clearSilenceTimer();
      controllerRef.current?.cancel();
      if (phase === 'listening') setPhase('muted');
    } else {
      setMuted(false);
      mutedRef.current = false;
      if (phase === 'muted' || phase === 'error') beginListening();
    }
  }

  function handleHangUp() {
    void Haptics.selectionAsync?.().catch(() => undefined);
    clearSilenceTimer();
    awaitingReplyRef.current = false;
    controllerRef.current?.cancel();
    void stopReplySpeech().catch(() => undefined);
    onClose();
  }

  const accent = bot?.color || '#4f9d8f';
  const statusLabel =
    phase === 'listening'
      ? t('正在聆听…')
      : phase === 'thinking'
        ? (thread.tool ? thread.tool : t('正在思考…'))
        : phase === 'speaking'
          ? t('正在回复 · 轻点打断')
          : phase === 'muted'
            ? t('麦克风已静音')
            : t('语音暂不可用');

  return (
    <Modal
      visible={visible}
      animationType="fade"
      statusBarTranslucent
      transparent={false}
      onRequestClose={handleHangUp}
    >
      <View
        style={[
          styles.root,
          { paddingTop: Math.max(20, insets.top + 10), paddingBottom: Math.max(28, insets.bottom + 14) },
        ]}
        testID="voice-call-modal"
      >
        {/* Top bar */}
        <View style={styles.topBar}>
          <View style={styles.topCopy}>
            <Text style={styles.botTitle} numberOfLines={1}>{thread.name}</Text>
            <View style={styles.timerRow}>
              <View style={[styles.liveDot, { backgroundColor: phase === 'muted' || phase === 'error' ? '#6b7280' : '#34d399' }]} />
              <Text style={styles.timerText}>{formatCallDuration(elapsedSec)}</Text>
            </View>
          </View>
          <View style={styles.topActions}>
            {onSwitchMuseOfficialCall ? (
              <Pressable
                testID="voice-switch-muse-live"
                accessibilityRole="button"
                accessibilityLabel={t('官方实时语音')}
                onPress={() => {
                  void Haptics.selectionAsync?.().catch(() => undefined);
                  clearSilenceTimer();
                  awaitingReplyRef.current = false;
                  controllerRef.current?.cancel();
                  void stopReplySpeech().catch(() => undefined);
                  onSwitchMuseOfficialCall();
                }}
                style={({ pressed }) => [styles.switchOfficialBtn, pressed && styles.pressed]}
              >
                <Text style={styles.switchOfficialText}>{t('官方实时语音')}</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('关闭')}
              onPress={handleHangUp}
              style={({ pressed }) => [styles.topCloseBtn, pressed && styles.pressed]}
            >
              <CloseIcon size={14} color="#e5e7eb" />
            </Pressable>
          </View>
        </View>

        {/* Center living orb stage */}
        <View style={styles.stage}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={statusLabel}
            onPress={handleInterruptOrPrimary}
            style={styles.orbTouch}
          >
            <Animated.View
              style={[
                styles.auraOuter,
                {
                  backgroundColor: accent,
                  opacity: auraAnim,
                  transform: [{ scale: pulseAnim }],
                },
              ]}
            />
            <Animated.View
              style={[
                styles.orbCore,
                {
                  borderColor: `${accent}88`,
                  transform: [{ scale: pulseAnim }],
                },
              ]}
            >
              <BotAvatar
                shape={bot?.shape ?? 'cercle'}
                color={accent}
                provider={bot?.nativeBinding?.provider}
                avatarStyle={bot?.avatarStyle || bot?.nativeBinding?.avatarStyle}
                size={104}
                animated
                active={phase === 'thinking' || phase === 'speaking'}
                ringColor="#151924"
              />
            </Animated.View>
          </Pressable>

          <View style={styles.statusPill}>
            <Text style={styles.statusPillText}>{statusLabel}</Text>
          </View>

          {errorText ? (
            <Text style={styles.errorText}>{errorText}</Text>
          ) : captionText ? (
            <ScrollView
              style={styles.captionScroll}
              contentContainerStyle={styles.captionContent}
              showsVerticalScrollIndicator={false}
            >
              <Text style={styles.captionText}>{captionText}</Text>
            </ScrollView>
          ) : (
            <Text style={styles.captionHint}>
              {t('直接说话即可自动发送，回复时轻点头像可随时打断。')}
            </Text>
          )}
        </View>

        {/* Bottom 3-button voice dock */}
        <View style={styles.controls}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={muted ? t('取消静音') : t('静音')}
            onPress={handleToggleMute}
            style={({ pressed }) => [
              styles.ctrlBtn,
              muted && styles.ctrlBtnMuted,
              pressed && styles.pressed,
            ]}
          >
            <MicIcon size={21} color={muted ? '#fca5a5' : '#f9fafb'} />
            <Text style={[styles.ctrlLabel, muted && { color: '#fca5a5' }]}>
              {muted ? t('已静音') : t('静音')}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={phase === 'speaking' ? t('打断') : phase === 'thinking' ? t('停止') : t('立即发送')}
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
            <Text style={styles.ctrlPrimaryLabel}>
              {phase === 'speaking'
                ? t('打断说话')
                : phase === 'thinking'
                  ? t('停止生成')
                  : dictation.transcript.trim()
                    ? t('立即发送')
                    : t('重新聆听')}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('挂断')}
            onPress={handleHangUp}
            style={({ pressed }) => [styles.hangUpBtn, pressed && styles.pressed]}
          >
            <HangUpIcon size={22} color="#ffffff" />
            <Text style={styles.hangUpLabel}>{t('挂断')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0d0f14',
    paddingHorizontal: 22,
    justifyContent: 'space-between',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  topCopy: { gap: 4, flex: 1, minWidth: 0 },
  botTitle: { color: '#f9fafb', fontSize: 19, fontWeight: '700', letterSpacing: -0.3 },
  timerRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveDot: { width: 7, height: 7, borderRadius: 3.5 },
  timerText: {
    color: '#9ca3af',
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  switchOfficialBtn: {
    height: 32,
    paddingHorizontal: 11,
    borderRadius: 16,
    backgroundColor: 'rgba(52,211,153,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.38)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  switchOfficialText: {
    color: '#6ee7b7',
    fontSize: 12,
    fontWeight: '600',
  },
  topCloseBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
  },
  orbTouch: {
    width: 210,
    height: 210,
    alignItems: 'center',
    justifyContent: 'center',
  },
  auraOuter: {
    position: 'absolute',
    width: 196,
    height: 196,
    borderRadius: 98,
  },
  orbCore: {
    width: 148,
    height: 148,
    borderRadius: 74,
    backgroundColor: '#151924',
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusPill: {
    marginTop: 22,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.09)',
  },
  statusPillText: { color: '#e5e7eb', fontSize: 13, fontWeight: '600' },
  captionScroll: {
    marginTop: 18,
    maxHeight: 150,
    width: '100%',
  },
  captionContent: {
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  captionText: {
    color: '#f3f4f6',
    fontSize: 16,
    lineHeight: 24,
    textAlign: 'center',
  },
  captionHint: {
    marginTop: 18,
    color: '#9ca3af',
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
    paddingHorizontal: 18,
  },
  errorText: {
    marginTop: 16,
    color: '#fca5a5',
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
    paddingHorizontal: 18,
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingTop: 12,
  },
  ctrlBtn: {
    width: 74,
    height: 68,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  ctrlBtnMuted: {
    backgroundColor: 'rgba(239, 68, 68, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.35)',
  },
  ctrlLabel: { color: '#e5e7eb', fontSize: 11.5, fontWeight: '600' },
  ctrlBtnPrimary: {
    flex: 1,
    height: 68,
    borderRadius: 24,
    backgroundColor: '#f9fafb',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  ctrlPrimaryLabel: { color: '#0d0f14', fontSize: 15, fontWeight: '700' },
  hangUpBtn: {
    width: 74,
    height: 68,
    borderRadius: 22,
    backgroundColor: '#ef4444',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  hangUpLabel: { color: '#ffffff', fontSize: 11.5, fontWeight: '700' },
  pressed: { opacity: 0.78, transform: [{ scale: 0.96 }] },
});
