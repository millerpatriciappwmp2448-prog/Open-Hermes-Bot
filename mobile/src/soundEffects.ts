import * as Haptics from 'expo-haptics';
import * as SecureStore from 'expo-secure-store';

export const SOUND_EFFECTS_KEY = 'hermes.mobile.sound-effects';

let cachedEnabled: boolean | null = null;

export async function readSoundEffectsEnabled(): Promise<boolean> {
  if (cachedEnabled !== null) return cachedEnabled;
  try {
    const raw = await SecureStore.getItemAsync(SOUND_EFFECTS_KEY);
    cachedEnabled = raw !== '0';
  } catch {
    cachedEnabled = true;
  }
  return cachedEnabled;
}

export async function setSoundEffectsEnabled(enabled: boolean): Promise<void> {
  cachedEnabled = enabled;
  try {
    await SecureStore.setItemAsync(SOUND_EFFECTS_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage write failures in headless environments.
  }
}

export function playSendFeedback(): void {
  if (cachedEnabled === false) return;
  if (Haptics.impactAsync && Haptics.ImpactFeedbackStyle?.Light) {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
  } else {
    void Haptics.selectionAsync?.().catch(() => undefined);
  }
}

export function playReceiveFeedback(): void {
  if (cachedEnabled === false) return;
  if (Haptics.notificationAsync && Haptics.NotificationFeedbackType?.Success) {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
  } else {
    void Haptics.selectionAsync?.().catch(() => undefined);
  }
}
