import { Linking, Platform, Share } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { requireNativeModule } from 'expo-modules-core';
import * as SecureStore from 'expo-secure-store';
import { t } from './i18n';

const PREFS_KEY = 'hermes.hive.artifact-prefs';
const PENDING_CLEAN_KEY = 'hermes.hive.artifact-pending-clean';
const CACHE_FOLDER = 'hive-artifacts';
const INSTALLABLE_PACKAGE_RE = /\.(ipa|tipa|deb|dylib|zip|7z|rar)$/i;
const PREVIEWABLE_FILE_RE = /\.(pdf|ppt|pptx|key|doc|docx|pages|xls|xlsx|numbers|md|markdown|txt|csv|rtf|epub|html|htm|png|jpe?g|webp|gif|heic|bmp|svg|mp4|mov|m4v|mp3|m4a|wav)$/i;
const BINARY_DELIVERABLE_RE = /\.(ipa|tipa|deb|dylib|zip|7z|rar|pdf|ppt|pptx|key|doc|docx|pages|xls|xlsx|numbers|epub|png|jpe?g|webp|gif|heic|bmp|mp4|mov|m4v|mkv|mp3|m4a|wav|flac|aac|ogg)$/i;

export type HiveArtifactPrefs = {
  autoDeleteAfterExport: boolean;
  autoCleanHostAfterUse: boolean;
};

export const DEFAULT_HIVE_ARTIFACT_PREFS: HiveArtifactPrefs = {
  autoDeleteAfterExport: true,
  autoCleanHostAfterUse: false,
};

export type CachedHiveArtifactItem = {
  artifactId: string;
  name: string;
  uri: string;
  size: number;
  mtimeMs: number;
};

export type HiveArtifactCacheStats = {
  totalBytes: number;
  fileCount: number;
  items: CachedHiveArtifactItem[];
};

type HermesPilotExporterModule = {
  shareLocalFile?: (fileUri: string) => Promise<{
    ok?: boolean;
    completed?: boolean;
    activityType?: string;
    error?: string;
  }>;
  previewLocalFile?: (fileUri: string, title?: string) => Promise<{
    ok?: boolean;
    dismissed?: boolean;
    canPreview?: boolean;
    error?: string;
  }>;
};

let cachedPilotExporter: HermesPilotExporterModule | null | undefined;
function getPilotExporter(): HermesPilotExporterModule | null {
  if (cachedPilotExporter !== undefined) return cachedPilotExporter;
  if (Platform.OS !== 'ios' || typeof requireNativeModule !== 'function') {
    cachedPilotExporter = null;
    return null;
  }
  try {
    cachedPilotExporter = requireNativeModule<HermesPilotExporterModule>('HermesPilot');
  } catch {
    cachedPilotExporter = null;
  }
  return cachedPilotExporter;
}

const scheduledDeleteTimers = new Map<string, ReturnType<typeof setTimeout>>();

function sanitizeSegment(raw: string): string {
  const cleaned = String(raw || '').trim().replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 120);
  return cleaned || 'artifact';
}

function sanitizeFileNamePreservingExt(raw: string): string {
  const clean = String(raw || '').trim();
  const dotIdx = clean.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < clean.length - 1) {
    const ext = clean.slice(dotIdx).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 16);
    const base = clean.slice(0, dotIdx).replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '').replace(/_+$/g, '').slice(0, 100);
    return `${base || 'file'}${ext || ''}`;
  }
  return sanitizeSegment(clean);
}

function artifactsCacheDir(): Directory | null {
  if (typeof Directory !== 'function' || !Paths?.cache) return null;
  try {
    return new Directory(Paths.cache, CACHE_FOLDER);
  } catch {
    return null;
  }
}

export function isInstallablePackageFileName(name: string): boolean {
  return INSTALLABLE_PACKAGE_RE.test(String(name || '').trim());
}

export function isPreviewableFileName(name: string): boolean {
  return PREVIEWABLE_FILE_RE.test(String(name || '').trim());
}

export function isBinaryDeliverableFileName(name: string): boolean {
  return BINARY_DELIVERABLE_RE.test(String(name || '').trim());
}

export function isDeliverableFileName(name: string): boolean {
  return isBinaryDeliverableFileName(name);
}

export function isPreviewableArtifactKind(kind: string): boolean {
  return kind === 'pdf' || kind === 'doc' || kind === 'image' || kind === 'media';
}

export function workspacePreviewCacheId(cwd: string, relPath: string, size = 0, mtime = 0): string {
  const input = `${cwd}|${relPath}`.toLowerCase();
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  const safeSize = Math.max(0, Math.round(Number(size) || 0));
  const safeMtime = Math.max(0, Math.round(Number(mtime) || 0));
  return `ws-${hash.toString(16).padStart(8, '0')}-${safeSize}-${safeMtime}`;
}

export async function findCachedHiveArtifact(artifactId: string): Promise<CachedHiveArtifactItem | null> {
  const safeId = sanitizeSegment(artifactId);
  try {
    const root = artifactsCacheDir();
    if (!root) return null;
    const sub = new Directory(root, safeId);
    if (!sub.exists) return null;
    for (const child of sub.list()) {
      if (child instanceof File) {
        const info = child.info();
        const size = Math.max(0, Number(info.size ?? child.size ?? 0) || 0);
        const mtimeMs = Number(info.modificationTime ?? 0) || 0;
        if (size > 0) {
          return { artifactId: safeId, name: child.name, uri: child.uri, size, mtimeMs };
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function buildTrollStoreInstallUrl(downloadUrl: string): string {
  return `apple-magnifier://install?url=${encodeURIComponent(downloadUrl)}`;
}

export async function openTrollStoreInstallUrl(downloadUrl: string): Promise<void> {
  const clean = String(downloadUrl || '').trim();
  if (!clean) throw new Error(t('缺少有效的安装包直链。'));
  const trollUrl = buildTrollStoreInstallUrl(clean);
  if (Platform.OS === 'ios') {
    const supported = await Linking.canOpenURL(trollUrl).catch(() => true);
    if (!supported) {
      throw new Error(t('未检测到巨魔商店（TrollStore），请改用「下载导出」。'));
    }
  }
  await Linking.openURL(trollUrl);
}

export async function readHiveArtifactPrefs(): Promise<HiveArtifactPrefs> {
  try {
    const raw = await SecureStore.getItemAsync(PREFS_KEY);
    if (!raw) return { ...DEFAULT_HIVE_ARTIFACT_PREFS };
    const parsed = JSON.parse(raw) as Partial<HiveArtifactPrefs>;
    return {
      autoDeleteAfterExport: parsed.autoDeleteAfterExport !== false,
      autoCleanHostAfterUse: parsed.autoCleanHostAfterUse === true,
    };
  } catch {
    return { ...DEFAULT_HIVE_ARTIFACT_PREFS };
  }
}

export async function writeHiveArtifactPrefs(patch: Partial<HiveArtifactPrefs>): Promise<HiveArtifactPrefs> {
  const prev = await readHiveArtifactPrefs();
  const next: HiveArtifactPrefs = {
    autoDeleteAfterExport: typeof patch.autoDeleteAfterExport === 'boolean'
      ? patch.autoDeleteAfterExport
      : prev.autoDeleteAfterExport,
    autoCleanHostAfterUse: typeof patch.autoCleanHostAfterUse === 'boolean'
      ? patch.autoCleanHostAfterUse
      : prev.autoCleanHostAfterUse,
  };
  await SecureStore.setItemAsync(PREFS_KEY, JSON.stringify(next)).catch(() => undefined);
  return next;
}

async function readPendingCleanupIds(): Promise<string[]> {
  try {
    const raw = await SecureStore.getItemAsync(PENDING_CLEAN_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string' && Boolean(x.trim())) : [];
  } catch {
    return [];
  }
}

async function writePendingCleanupIds(ids: string[]): Promise<void> {
  try {
    if (!ids.length) {
      await SecureStore.deleteItemAsync(PENDING_CLEAN_KEY);
    } else {
      await SecureStore.setItemAsync(PENDING_CLEAN_KEY, JSON.stringify([...new Set(ids)].slice(-40)));
    }
  } catch {
    // Ignore secure store errors during best-effort cleanup.
  }
}

export async function getHiveArtifactCacheStats(): Promise<HiveArtifactCacheStats> {
  const items: CachedHiveArtifactItem[] = [];
  let totalBytes = 0;
  try {
    const root = artifactsCacheDir();
    if (!root || !root.exists) return { totalBytes: 0, fileCount: 0, items: [] };
    for (const entry of root.list()) {
      if (entry instanceof Directory) {
        const artifactId = entry.name;
        try {
          for (const child of entry.list()) {
            if (child instanceof File) {
              const info = child.info();
              const size = Math.max(0, Number(info.size ?? child.size ?? 0) || 0);
              const mtimeMs = Number(info.modificationTime ?? 0) || 0;
              totalBytes += size;
              items.push({ artifactId, name: child.name, uri: child.uri, size, mtimeMs });
            }
          }
        } catch {
          // Ignore unreadable subdir.
        }
      } else if (entry instanceof File) {
        const info = entry.info();
        const size = Math.max(0, Number(info.size ?? entry.size ?? 0) || 0);
        const mtimeMs = Number(info.modificationTime ?? 0) || 0;
        totalBytes += size;
        items.push({ artifactId: entry.name, name: entry.name, uri: entry.uri, size, mtimeMs });
      }
    }
  } catch {
    return { totalBytes: 0, fileCount: 0, items: [] };
  }
  return { totalBytes, fileCount: items.length, items };
}

export async function getHiveArtifactCacheBytes(): Promise<number> {
  const stats = await getHiveArtifactCacheStats();
  return stats.totalBytes;
}

export async function clearHiveArtifactCache(artifactId?: string): Promise<void> {
  const root = artifactsCacheDir();
  if (artifactId) {
    const safeId = sanitizeSegment(artifactId);
    const existingTimer = scheduledDeleteTimers.get(safeId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      scheduledDeleteTimers.delete(safeId);
    }
    if (root) {
      try {
        const sub = new Directory(root, safeId);
        if (sub.exists) sub.delete();
      } catch {
        // Ignore missing or already deleted folder.
      }
    }
    const pending = await readPendingCleanupIds();
    if (pending.includes(safeId)) {
      await writePendingCleanupIds(pending.filter(id => id !== safeId));
    }
    return;
  }
  for (const timer of scheduledDeleteTimers.values()) {
    clearTimeout(timer);
  }
  scheduledDeleteTimers.clear();
  if (root) {
    try {
      if (root.exists) root.delete();
    } catch {
      // Ignore missing cache folder.
    }
  }
  await writePendingCleanupIds([]);
}

export async function pruneStaleHiveArtifactCache(): Promise<void> {
  // Only flush deferred auto-deletes from exported plugins/packages;
  // previewed docs/media stay cached for repeat viewing until manually cleared.
  const pending = await readPendingCleanupIds();
  for (const id of pending) {
    await clearHiveArtifactCache(id);
  }
}

export async function downloadHiveArtifactToCache(
  downloadUrl: string,
  artifactId: string,
  fileName: string,
): Promise<{ uri: string; size: number; name: string }> {
  const root = artifactsCacheDir();
  if (!root) throw new Error(t('下载或导出失败。'));
  const safeId = sanitizeSegment(artifactId);
  const safeName = sanitizeFileNamePreservingExt(fileName);
  const subDir = new Directory(root, safeId);
  subDir.create({ intermediates: true, idempotent: true });
  const target = new File(subDir, safeName);
  const downloaded = await File.downloadFileAsync(downloadUrl, target, { idempotent: true });
  return {
    uri: downloaded.uri,
    size: Math.max(0, Number(downloaded.size ?? 0) || 0),
    name: safeName,
  };
}

async function scheduleAutoDeleteCachedArtifact(artifactId: string): Promise<void> {
  const safeId = sanitizeSegment(artifactId);
  const pending = await readPendingCleanupIds();
  if (!pending.includes(safeId)) {
    await writePendingCleanupIds([...pending, safeId]);
  }
  // Wait briefly so any handoff target app finishes copying the file.
  const prevTimer = scheduledDeleteTimers.get(safeId);
  if (prevTimer) clearTimeout(prevTimer);
  const timer = setTimeout(() => {
    scheduledDeleteTimers.delete(safeId);
    void clearHiveArtifactCache(safeId);
  }, 2500);
  scheduledDeleteTimers.set(safeId, timer);
}

export async function exportCachedHiveArtifact(
  localUri: string,
  artifactId: string,
  autoDelete = true,
): Promise<{ completed: boolean; activityType: string; autoDeleted: boolean; error: string }> {
  let completed = false;
  let activityType = '';
  let error = '';

  const exporter = getPilotExporter();
  if (Platform.OS === 'ios' && typeof exporter?.shareLocalFile === 'function') {
    const res = await exporter.shareLocalFile(localUri);
    completed = Boolean(res?.completed);
    activityType = typeof res?.activityType === 'string' ? res.activityType : '';
    error = typeof res?.error === 'string' ? res.error : '';
  } else {
    const res = await Share.share({ url: localUri });
    completed = res.action !== Share.dismissedAction;
    activityType = res.action === Share.sharedAction ? (res.activityType || 'shared') : '';
  }

  let autoDeleted = false;
  if (completed && autoDelete) {
    await scheduleAutoDeleteCachedArtifact(artifactId);
    autoDeleted = true;
  }

  return { completed, activityType, autoDeleted, error };
}

export async function previewCachedHiveArtifact(
  localUri: string,
  title: string,
  artifactId: string,
  autoDelete = false,
): Promise<{ ok: boolean; canPreview: boolean; autoDeleted: boolean; error: string }> {
  let ok = false;
  let canPreview = true;
  let error = '';

  const exporter = getPilotExporter();
  if (Platform.OS === 'ios' && typeof exporter?.previewLocalFile === 'function') {
    const res = await exporter.previewLocalFile(localUri, title);
    ok = Boolean(res?.ok);
    canPreview = res?.canPreview !== false;
    error = typeof res?.error === 'string' ? res.error : '';
  } else {
    try {
      const target = new File(localUri);
      const previewable = await File.canPreview(target);
      if (!previewable) {
        return { ok: false, canPreview: false, autoDeleted: false, error: t('该格式不支持内置预览，将改为系统导出。') };
      }
      await File.preview(target, { title });
      ok = true;
    } catch (err) {
      return {
        ok: false,
        canPreview: false,
        autoDeleted: false,
        error: err instanceof Error ? err.message : t('内置预览失败。'),
      };
    }
  }

  let autoDeleted = false;
  if (ok && autoDelete) {
    await scheduleAutoDeleteCachedArtifact(artifactId);
    autoDeleted = true;
  }

  return { ok, canPreview, autoDeleted, error };
}
