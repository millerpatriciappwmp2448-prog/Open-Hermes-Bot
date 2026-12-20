import { Platform } from 'react-native';
import { requireNativeModule } from 'expo-modules-core';

export type AdaptiveVadDecision = {
  speaking: boolean;
  event: 'none' | 'speech_start' | 'speech_end';
  bargeIn: boolean;
  level: number;
  noiseFloor: number;
  threshold: number;
  snr: number;
  speechMs: number;
  silenceMs: number;
};

type PilotVadNative = {
  evaluateVoiceVad?: (level: number, timestampMs: number, isBotSpeaking: boolean) => Promise<AdaptiveVadDecision>;
  resetVoiceVad?: () => Promise<boolean>;
};

let nativeVadMod: PilotVadNative | null = null;
function getNativeVad(): PilotVadNative | null {
  if (Platform.OS !== 'ios') return null;
  if (nativeVadMod) return nativeVadMod;
  try {
    nativeVadMod = requireNativeModule<PilotVadNative>('HermesPilot');
  } catch {
    nativeVadMod = null;
  }
  return nativeVadMod;
}

/**
 * Deterministic JS mirror of HermesCore's Accelerate Adaptive DSP VAD.
 * Runs synchronously for zero-latency dictation volume callbacks and tests,
 * and can also sync/evaluate via the native Swift VAD engine on iOS.
 */
export class AdaptiveVoiceActivityDetector {
  private noiseFloor = 0.04;
  private isSpeaking = false;
  private consecutiveAbove = 0;
  private speechStartedAtMs = 0;
  private lastSpeechAtMs = 0;
  private lastEvalAtMs = 0;

  reset(): void {
    this.noiseFloor = 0.04;
    this.isSpeaking = false;
    this.consecutiveAbove = 0;
    this.speechStartedAtMs = 0;
    this.lastSpeechAtMs = 0;
    this.lastEvalAtMs = 0;
    void getNativeVad()?.resetVoiceVad?.().catch(() => false);
  }

  evaluate(rawLevel: number, timestampMs = Date.now(), isBotSpeaking = false): AdaptiveVadDecision {
    const level = Math.max(0, Math.min(1, Number.isFinite(rawLevel) ? rawLevel : 0));
    const now = Number.isFinite(timestampMs) && timestampMs > 0 ? timestampMs : Date.now();

    if (this.lastEvalAtMs > 0 && now - this.lastEvalAtMs > 8000) {
      this.noiseFloor = Math.min(0.08, Math.max(0.02, level));
      this.isSpeaking = false;
      this.consecutiveAbove = 0;
      this.speechStartedAtMs = 0;
      this.lastSpeechAtMs = 0;
    }
    this.lastEvalAtMs = now;

    if (!this.isSpeaking) {
      const alpha = level < this.noiseFloor ? 0.18 : 0.04;
      this.noiseFloor = Math.max(0.015, Math.min(0.32, this.noiseFloor + (level - this.noiseFloor) * alpha));
    }

    const baseMargin = isBotSpeaking ? 0.16 : 0.075;
    const ratioFactor = isBotSpeaking ? 2.4 : 1.75;
    const onsetThreshold = Math.min(0.75, Math.max(this.noiseFloor * ratioFactor, this.noiseFloor + baseMargin));
    const sustainThreshold = Math.max(this.noiseFloor * 1.35, this.noiseFloor + 0.045);
    const requiredOnsetFrames = isBotSpeaking ? 3 : 2;
    const hangoverMs = 680;

    let event: AdaptiveVadDecision['event'] = 'none';
    let bargeIn = false;

    if (!this.isSpeaking) {
      if (level >= onsetThreshold) {
        this.consecutiveAbove += 1;
        if (this.consecutiveAbove >= requiredOnsetFrames) {
          this.isSpeaking = true;
          this.speechStartedAtMs = now;
          this.lastSpeechAtMs = now;
          event = 'speech_start';
          if (isBotSpeaking) bargeIn = true;
        }
      } else {
        this.consecutiveAbove = 0;
      }
    } else if (level >= sustainThreshold) {
      this.lastSpeechAtMs = now;
    } else if (now - this.lastSpeechAtMs >= hangoverMs) {
      this.isSpeaking = false;
      this.consecutiveAbove = 0;
      event = 'speech_end';
    }

    const silenceMs = this.isSpeaking ? Math.max(0, now - this.lastSpeechAtMs) : 0;
    const speechMs = this.isSpeaking ? Math.max(0, now - this.speechStartedAtMs) : 0;
    const snr = level / Math.max(0.01, this.noiseFloor);

    return {
      speaking: this.isSpeaking,
      event,
      bargeIn,
      level: Math.round(level * 1000) / 1000,
      noiseFloor: Math.round(this.noiseFloor * 1000) / 1000,
      threshold: Math.round(onsetThreshold * 1000) / 1000,
      snr: Math.round(snr * 100) / 100,
      speechMs: Math.round(speechMs),
      silenceMs: Math.round(silenceMs),
    };
  }
}

export async function evaluateNativeVoiceVad(
  level: number,
  timestampMs = Date.now(),
  isBotSpeaking = false,
): Promise<AdaptiveVadDecision | null> {
  const mod = getNativeVad();
  if (!mod?.evaluateVoiceVad) return null;
  try {
    return await mod.evaluateVoiceVad(level, timestampMs, isBotSpeaking);
  } catch {
    return null;
  }
}
