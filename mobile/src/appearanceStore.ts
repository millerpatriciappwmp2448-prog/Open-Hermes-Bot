export type ColorScheme = 'light' | 'dark';
export type ThemeName = ColorScheme | 'ivory' | 'mist' | 'tide' | 'sakura' | 'dusk' | 'amber' | 'aurora' | 'celadon' | 'lavender';
export type AppearancePreference = ThemeName | 'system';
type Snapshot = { preference: AppearancePreference; scheme: ColorScheme; saveError: boolean; ready: boolean };

function resolveScheme(preference: AppearancePreference, system: ColorScheme): ColorScheme {
  if (preference === 'system') return system;
  if (preference === 'dark' || preference === 'dusk' || preference === 'aurora') return 'dark';
  return 'light';
}

function normalizeAppearancePreference(value: string | null): AppearancePreference | null {
  if (value === 'jade') return 'sakura';
  if (
    value === 'system'
    || value === 'light'
    || value === 'dark'
    || value === 'ivory'
    || value === 'mist'
    || value === 'tide'
    || value === 'sakura'
    || value === 'dusk'
    || value === 'amber'
    || value === 'aurora'
    || value === 'celadon'
    || value === 'lavender'
  ) {
    return value;
  }
  return null;
}

/** Device appearance is independent of the server's conversation preferences. */
export function createAppearanceStore(storage: {
  read: () => Promise<string | null>;
  write: (value: AppearancePreference) => Promise<void>;
}, initialScheme: ColorScheme) {
  let system = initialScheme;
  let revision = 0;
  let writes = Promise.resolve();
  let snapshot: Snapshot = { preference: 'system', scheme: system, saveError: false, ready: false };
  const listeners = new Set<() => void>();
  function publish(next: Partial<Snapshot>) {
    const preference = next.preference ?? snapshot.preference;
    snapshot = { ...snapshot, ...next, preference, scheme: resolveScheme(preference, system) };
    listeners.forEach(listener => listener());
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async restore() {
      const initialRevision = revision;
      try {
        const saved = normalizeAppearancePreference(await storage.read());
        if (revision === initialRevision && saved) {
          publish({ preference: saved });
        }
      } finally { publish({ ready: true }); }
    },
    updateSystem(scheme: ColorScheme) {
      if (system !== scheme) { system = scheme; publish({}); }
    },
    setPreference(preference: AppearancePreference) {
      const writeRevision = ++revision;
      publish({ preference, saveError: false });
      // Serialize writes so rapid taps cannot restore an older choice on launch.
      writes = writes.then(async () => {
        try { await storage.write(preference); }
        catch { if (revision === writeRevision) publish({ saveError: true }); }
      });
      return writes;
    },
  };
}
