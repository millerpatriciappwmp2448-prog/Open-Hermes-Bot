import { Platform } from 'react-native';
import * as Speech from 'expo-speech';
import { addMuseVoiceSpeechListener, museNative } from './museNative';
import type { SpeechCallbacks } from './replySpeech';

export const maxSpeechLength = Speech.maxSpeechInputLength;

function detectSpeechLanguage(text: string): string {
  return /[\u4e00-\u9fff]/.test(text) ? 'zh-CN' : 'en-US';
}

export function extractSpeakableSentences(
  fullText: string,
  consumedLength: number,
  flushAll: boolean,
): { sentences: string[]; nextConsumed: number } {
  const source = fullText || '';
  const start = Math.max(0, Math.min(consumedLength, source.length));
  const pending = source.slice(start);
  if (!pending) return { sentences: [], nextConsumed: start };

  const sentences: string[] = [];
  let cursor = 0;
  const boundaryRe = /[。！？!?；;\n]+/g;
  let match: RegExpExecArray | null;
  while ((match = boundaryRe.exec(pending)) !== null) {
    const endIdx = match.index + match[0].length;
    const candidate = pending.slice(cursor, endIdx).trim();
    if (flushAll ? candidate.length > 0 : candidate.replace(/\s+/g, '').length >= 6) {
      sentences.push(candidate);
      cursor = endIdx;
    }
  }

  if (flushAll) {
    const tail = pending.slice(cursor).trim();
    if (tail) {
      sentences.push(tail);
    }
    return { sentences, nextConsumed: source.length };
  }

  return { sentences, nextConsumed: start + cursor };
}

export function speakReply(
  text: string,
  callbacks: SpeechCallbacks,
  options?: { language?: string; useApplicationAudioSession?: boolean; rate?: number; pitch?: number },
) {
  const language = options?.language ?? detectSpeechLanguage(text);
  Speech.speak(text, {
    rate: options?.rate ?? 1,
    pitch: options?.pitch ?? 1,
    language,
    useApplicationAudioSession: options?.useApplicationAudioSession ?? false,
    ...callbacks,
  });
}

export async function prepareCallVoiceAudio(
  mode: 'playback' | 'record' | 'idle',
  loudspeaker = true,
): Promise<void> {
  if (Platform.OS !== 'ios' || typeof museNative.prepareVoiceAudio !== 'function') return;
  try {
    await museNative.prepareVoiceAudio(mode, loudspeaker);
  } catch { /* ignore on unsupported OS */ }
}

let voiceUtteranceSeq = 0;

export function speakCallReply(
  text: string,
  callbacks: SpeechCallbacks,
  options?: {
    language?: string;
    loudspeaker?: boolean;
    rate?: number;
    pitch?: number;
    accountId?: string;
    voiceId?: string;
    allowLocalFallback?: boolean;
  },
) {
  const language = options?.language ?? detectSpeechLanguage(text);
  const loudspeaker = options?.loudspeaker ?? true;
  const rate = options?.rate ?? 1.02;
  const pitch = options?.pitch ?? 1.0;
  const allowLocalFallback = options?.allowLocalFallback !== false;

  if (Platform.OS === 'ios' && (typeof museNative.speakMuseCloudVoice === 'function' || typeof museNative.speakVoice === 'function')) {
    const utteranceId = `mv-${++voiceUtteranceSeq}`;
    let settled = false;
    let sub: { remove(): void } = { remove() {} };
    const finishOnce = (kind: 'done' | 'stopped' | 'error', err?: Error) => {
      if (settled) return;
      settled = true;
      sub.remove();
      if (kind === 'done') callbacks.onDone();
      else if (kind === 'stopped') callbacks.onStopped();
      else callbacks.onError(err ?? new Error('Voice synthesis failed'));
    };
    sub = addMuseVoiceSpeechListener(event => {
      if (event.utteranceId !== utteranceId) return;
      if (event.status === 'done') finishOnce('done');
      else if (event.status === 'stopped') finishOnce('stopped');
      else if (event.status === 'error') finishOnce('error');
    });

    const fallbackLocalVoice = () => {
      if (settled) return;
      if (!allowLocalFallback) {
        finishOnce('error', new Error('Muse cloud voice unavailable'));
        return;
      }
      if (typeof museNative.speakVoice === 'function') {
        void museNative.speakVoice(utteranceId, text, language, rate, pitch, loudspeaker).catch(() => {
          if (settled) return;
          sub.remove();
          try {
            speakReply(text, {
              onDone: () => finishOnce('done'),
              onStopped: () => finishOnce('stopped'),
              onError: error => finishOnce('error', error),
            }, { language, useApplicationAudioSession: true, rate, pitch });
          } catch (err) {
            finishOnce('error', err instanceof Error ? err : new Error('Voice synthesis failed'));
          }
        });
        return;
      }
      sub.remove();
      speakReply(text, {
        onDone: () => finishOnce('done'),
        onStopped: () => finishOnce('stopped'),
        onError: error => finishOnce('error', error),
      }, { language, useApplicationAudioSession: true, rate, pitch });
    };

    if (options?.accountId && typeof museNative.speakMuseCloudVoice === 'function') {
      void museNative.speakMuseCloudVoice(options.accountId, utteranceId, text, options.voiceId ?? null, loudspeaker)
        .then(ok => {
          if (ok !== true) {
            if (!allowLocalFallback) finishOnce('error', new Error('Muse cloud voice unavailable'));
            else fallbackLocalVoice();
          }
        })
        .catch(() => {
          if (!allowLocalFallback) finishOnce('error', new Error('Muse cloud voice unavailable'));
          else fallbackLocalVoice();
        });
      return;
    }

    fallbackLocalVoice();
    return;
  }

  if (!allowLocalFallback) {
    callbacks.onError(new Error('Muse cloud voice unavailable'));
    return;
  }

  speakReply(text, callbacks, { language, useApplicationAudioSession: true, rate, pitch });
}

export async function stopReplySpeech() {
  await Promise.allSettled([
    Platform.OS === 'ios' && typeof museNative.stopVoice === 'function'
      ? museNative.stopVoice()
      : Promise.resolve(),
    Speech.stop(),
  ]);
}
