import { useEffect, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { resolveLanguage, translate, type Language, type LanguagePreference, type Params } from './core';

export type { LanguagePreference } from './core';
const STORAGE_KEY = 'hermes.interface.language';
const listeners = new Set<() => void>();
let preference: LanguagePreference = 'en';
let revision = 0;
let saving: Promise<void> = Promise.resolve();
let saveError = false;

function systemLocale(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().locale; }
  catch { return 'en'; }
}

let language = resolveLanguage(preference, systemLocale());
let snapshot: { language: Language; preference: LanguagePreference; saveError: boolean } = { language, preference, saveError };
function publish() {
  language = resolveLanguage(preference, systemLocale());
  snapshot = { language, preference, saveError };
  listeners.forEach((listener) => listener());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const getSnapshot = () => snapshot;

/** Also used by async bridge callbacks, in the currently selected language. */
export function t(key: string, params?: Params): string {
  return translate(language, key, params);
}

export function localeTag(): string { return language === 'zh' ? 'zh-CN' : 'en-US'; }

export function setLanguagePreference(next: LanguagePreference) { setPreference(next); }
export function getLanguagePreference(): LanguagePreference { return preference; }

function setPreference(next: LanguagePreference) {
  if (!next || (next !== 'zh' && next !== 'en')) return;
  preference = next;
  revision += 1;
  saveError = false;
  publish();
  // Web previews intentionally keep preferences in memory, with no localStorage.
  if (Platform.OS === 'web') return;
  const writeRevision = revision;
  saving = saving.then(async () => {
    try { await SecureStore.setItemAsync(STORAGE_KEY, next); }
    catch {
      if (revision === writeRevision) { saveError = true; publish(); }
    }
  });
}

export function useTranslation() {
  return { ...useSyncExternalStore(subscribe, getSnapshot, getSnapshot), t, setPreference };
}

/** Called at the app root; changing language never remounts conversations. */
export function useInitializeLanguage() {
  useEffect(() => {
    let active = true;
    const initialRevision = revision;
    if (Platform.OS !== 'web') {
      void SecureStore.getItemAsync(STORAGE_KEY).then((saved) => {
        if (!active || revision !== initialRevision) return;
        // Accept only 'zh' or 'en'; ignore legacy 'system' or invalid values
        if (saved === 'zh' || saved === 'en') {
          preference = saved;
          publish();
        } else if (saved) {
          // Legacy value: detect system locale once and save it
          const detected = /^zh(?:[-_]|$)/i.test(systemLocale()) ? 'zh' : 'en';
          preference = detected;
          publish();
          void SecureStore.setItemAsync(STORAGE_KEY, detected).catch(() => undefined);
        }
      }).catch(() => undefined);
    }
    // No longer react to AppState changes for system locale
    return () => { active = false; };
  }, []);
}