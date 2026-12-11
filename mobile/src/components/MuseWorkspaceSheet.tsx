import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Share,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import type { Bot, Message, MessageArtifact, Thread } from '../data';
import { t, useTranslation } from '../i18n';
import {
  deleteMuseSchedule,
  fetchMuseWorkspaceOverview,
  listMuseArtifacts,
  listMuseSchedules,
  listMuseTaskRuns,
  listMuseWorkspaceFiles,
  readMuseWorkspaceFile,
  runMuseSchedule,
  type MuseOverviewSnapshot,
  type MuseWorkspaceFile,
} from '../museNative';
import { nativeQuotaLabel, nativeQuotaRemainingPercent } from '../nativeAgents';
import type { Schedule } from '../schedules';
import type { BridgeSession } from '../api';
import { useStore } from '../store';
import { themedStyles } from '../theme';
import { BackIcon, CheckIcon, CloseIcon, ExportIcon, FileIcon, FolderIcon, MonitorIcon, PhotoIcon, PlusIcon, VoiceWaveIcon } from './Icons';
import { Sheet } from './Sheet';

export type MuseWorkspaceTab = 'artifacts' | 'files' | 'sessions' | 'tasks' | 'more';

export type MusePreviewFileInput = {
  path?: string;
  name: string;
  mimeType?: string;
  url?: string;
  dataBase64?: string;
};

type ReaderState = {
  path: string;
  name: string;
  mimeType: string;
  loading: boolean;
  text?: string;
  error?: string;
  sizeBytes?: number;
};

function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function parentDirOf(dirPath: string): string {
  const clean = dirPath.replace(/\/+$/, '');
  const idx = clean.lastIndexOf('/');
  return idx > 0 ? clean.slice(0, idx) : 'workspace';
}

function isImageCandidate(name: string, mimeType?: string): boolean {
  if (mimeType?.toLowerCase().startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|gif|heic|heif|bmp)$/i.test(name);
}

async function copyTextSafely(value: string): Promise<boolean> {
  if (!value) return false;
  try {
    const mod = require('expo-clipboard') as { setStringAsync?: (s: string) => Promise<void> };
    if (typeof mod?.setStringAsync === 'function') {
      await mod.setStringAsync(value);
      return true;
    }
  } catch { /* ignore in Node test harness */ }
  return false;
}

export function MuseWorkspaceSheet({
  visible,
  onClose,
  bot,
  thread,
  messages,
  initialTab = 'artifacts',
  initialFile,
  onSendPrompt,
  onPreviewImage,
  onStartCall,
  onOpenComputer,
  onOpenAutomations,
}: {
  visible: boolean;
  onClose: () => void;
  bot?: Bot;
  thread?: Thread;
  messages: Message[];
  initialTab?: MuseWorkspaceTab;
  initialFile?: MusePreviewFileInput | null;
  onSendPrompt: (text: string) => void;
  onPreviewImage: (url: string, title: string) => void;
  onStartCall: () => void;
  onOpenComputer?: () => void;
  onOpenAutomations?: () => void;
}) {
  useTranslation();
  const { styles, C, INK } = useStyles();
  const {
    listNativeBotTargets,
    setNativeBotTarget,
    createNativeBotSession,
    deleteNativeBotSession,
    refreshNativeBotTargets,
  } = useStore();

  const nativeBinding = bot?.nativeBinding;
  const accountId = nativeBinding?.provider === 'muse' ? nativeBinding.accountId : '';
  const botId = bot?.id || '';

  const [tab, setTab] = useState<MuseWorkspaceTab>(initialTab);
  const [overview, setOverview] = useState<MuseOverviewSnapshot | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);

  const [artifacts, setArtifacts] = useState<MuseWorkspaceFile[]>([]);
  const [artifactsLoading, setArtifactsLoading] = useState(false);
  const [artifactsError, setArtifactsError] = useState('');

  const [dirPath, setDirPath] = useState('workspace');
  const [files, setFiles] = useState<MuseWorkspaceFile[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesError, setFilesError] = useState('');

  const [targets, setTargets] = useState<Array<{ id: string; name: string; sessionId: string; isPrimary?: boolean; description?: string }>>([]);
  const [targetsBusy, setTargetsBusy] = useState(false);
  const [sessionsError, setSessionsError] = useState('');

  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [taskRuns, setTaskRuns] = useState<BridgeSession[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [tasksBusyId, setTasksBusyId] = useState('');
  const [tasksError, setTasksError] = useState('');

  const [reader, setReader] = useState<ReaderState | null>(null);
  const [copiedNotice, setCopiedNotice] = useState(false);

  const scopeRef = useRef(0);

  const chatArtifacts = useMemo<MuseWorkspaceFile[]>(() => {
    const map = new Map<string, MuseWorkspaceFile>();
    const addArtifact = (art: MessageArtifact, createdAt?: number) => {
      const path = art.path || art.url || art.name;
      const key = path.toLowerCase();
      if (map.has(key)) return;
      map.set(key, {
        path,
        name: art.name,
        isDir: false,
        sizeBytes: art.sizeBytes,
        modifiedAtMs: createdAt,
        mimeType: art.mimeType,
        kind: art.kind === 'image' ? 'image' : 'artifact',
        source: 'chat',
        url: art.url || (art.dataBase64 ? `data:${art.mimeType || 'image/png'};base64,${art.dataBase64}` : undefined),
      });
    };
    for (const msg of messages) {
      if (Array.isArray(msg.artifacts)) {
        for (const art of msg.artifacts) addArtifact(art, msg.createdAt);
      }
      if (msg.kind === 'attachment' && msg.attachment) {
        addArtifact(
          {
            id: msg.id,
            name: msg.attachment.name,
            path: msg.attachment.uri || msg.attachment.name,
            kind: isImageCandidate(msg.attachment.name, msg.attachment.mimeType) ? 'image' : 'file',
            mimeType: msg.attachment.mimeType,
            sizeBytes: msg.attachment.bytes,
            url: msg.attachment.uri,
          },
          msg.createdAt,
        );
      }
    }
    return Array.from(map.values()).reverse();
  }, [messages]);

  const combinedArtifacts = useMemo(() => {
    const merged = new Map<string, MuseWorkspaceFile>();
    for (const item of artifacts) merged.set(item.path.toLowerCase(), item);
    for (const item of chatArtifacts) {
      const key = item.path.toLowerCase();
      if (!merged.has(key)) merged.set(key, item);
    }
    return Array.from(merged.values());
  }, [artifacts, chatArtifacts]);

  const loadOverview = useCallback(async () => {
    if (!accountId) return;
    const token = scopeRef.current;
    setOverviewLoading(true);
    try {
      const snap = await fetchMuseWorkspaceOverview(accountId);
      if (scopeRef.current === token) setOverview(snap);
    } catch { /* non-fatal overview */ }
    finally {
      if (scopeRef.current === token) setOverviewLoading(false);
    }
  }, [accountId]);

  const loadArtifacts = useCallback(async () => {
    if (!accountId) return;
    const token = scopeRef.current;
    setArtifactsLoading(true);
    setArtifactsError('');
    try {
      const rows = await listMuseArtifacts(accountId);
      if (scopeRef.current === token) setArtifacts(rows);
    } catch (err) {
      if (scopeRef.current === token) {
        setArtifactsError(err instanceof Error ? err.message : t('无法读取产物列表。'));
      }
    } finally {
      if (scopeRef.current === token) setArtifactsLoading(false);
    }
  }, [accountId]);

  const loadFilesDir = useCallback(async (nextDir: string) => {
    if (!accountId) return;
    const token = scopeRef.current;
    setDirPath(nextDir);
    setFilesLoading(true);
    setFilesError('');
    try {
      const rows = await listMuseWorkspaceFiles(accountId, nextDir);
      if (scopeRef.current === token) setFiles(rows);
    } catch (err) {
      if (scopeRef.current === token) {
        setFiles([]);
        setFilesError(err instanceof Error ? err.message : t('无法读取目录内容。'));
      }
    } finally {
      if (scopeRef.current === token) setFilesLoading(false);
    }
  }, [accountId]);

  const loadSessions = useCallback(async (forceRefresh = false) => {
    if (!botId) return;
    const token = scopeRef.current;
    setTargetsBusy(true);
    setSessionsError('');
    try {
      if (forceRefresh && typeof refreshNativeBotTargets === 'function') {
        await refreshNativeBotTargets(botId);
      }
      if (typeof listNativeBotTargets === 'function') {
        const rows = await listNativeBotTargets(botId);
        if (scopeRef.current === token) setTargets(rows);
      }
    } catch (err) {
      if (scopeRef.current === token) {
        setSessionsError(err instanceof Error ? err.message : t('无法读取分会话列表。'));
      }
    } finally {
      if (scopeRef.current === token) setTargetsBusy(false);
    }
  }, [botId, listNativeBotTargets, refreshNativeBotTargets]);

  const loadTasks = useCallback(async () => {
    if (!accountId) return;
    const token = scopeRef.current;
    setTasksLoading(true);
    setTasksError('');
    try {
      const [jobs, runs] = await Promise.all([
        listMuseSchedules(accountId),
        listMuseTaskRuns(accountId).catch(() => []),
      ]);
      if (scopeRef.current === token) {
        setSchedules(jobs);
        setTaskRuns(runs);
      }
    } catch (err) {
      if (scopeRef.current === token) {
        setTasksError(err instanceof Error ? err.message : t('无法读取 Muse 定时任务。'));
      }
    } finally {
      if (scopeRef.current === token) setTasksLoading(false);
    }
  }, [accountId]);

  const openFilePreview = useCallback(async (item: MusePreviewFileInput) => {
    const filePath = item.path || item.name;
    const mime = item.mimeType || '';
    if (isImageCandidate(item.name, mime)) {
      if (item.url && !item.url.startsWith('workspace')) {
        onClose();
        onPreviewImage(item.url, item.name);
        return;
      }
      if (item.dataBase64) {
        onClose();
        onPreviewImage(`data:${mime || 'image/png'};base64,${item.dataBase64}`, item.name);
        return;
      }
    }
    if (!accountId || !filePath || /^https?:\/\//i.test(filePath)) {
      if (item.url) {
        setReader({
          path: filePath,
          name: item.name,
          mimeType: mime || 'text/plain',
          loading: false,
          text: item.url,
        });
      }
      return;
    }
    const token = scopeRef.current;
    setReader({ path: filePath, name: item.name, mimeType: mime || 'application/octet-stream', loading: true });
    setCopiedNotice(false);
    try {
      const loaded = await readMuseWorkspaceFile(accountId, filePath);
      if (scopeRef.current !== token) return;
      if (isImageCandidate(loaded.name, loaded.mimeType) && loaded.dataBase64) {
        setReader(null);
        onClose();
        onPreviewImage(`data:${loaded.mimeType || 'image/png'};base64,${loaded.dataBase64}`, loaded.name);
        return;
      }
      setReader({
        path: loaded.path,
        name: loaded.name,
        mimeType: loaded.mimeType,
        loading: false,
        text: loaded.text,
        sizeBytes: loaded.sizeBytes,
        ...(!loaded.text ? { error: t('该文件为二进制格式，暂不支持直接阅读文本，可使用系统分享或让 Muse 解读。') } : {}),
      });
    } catch (err) {
      if (scopeRef.current === token) {
        setReader({
          path: filePath,
          name: item.name,
          mimeType: mime || 'application/octet-stream',
          loading: false,
          error: err instanceof Error ? err.message : t('无法读取文件内容。'),
        });
      }
    }
  }, [accountId, onClose, onPreviewImage]);

  useEffect(() => {
    scopeRef.current += 1;
    if (!visible || !accountId) {
      setReader(null);
      setCopiedNotice(false);
      return;
    }
    setTab(initialTab);
    setReader(null);
    setCopiedNotice(false);
    void loadOverview();
    if (initialTab === 'artifacts') void loadArtifacts();
    else if (initialTab === 'files') void loadFilesDir(dirPath);
    else if (initialTab === 'sessions') void loadSessions(false);
    else if (initialTab === 'tasks') void loadTasks();

    if (initialFile) {
      void openFilePreview(initialFile);
    }
  }, [visible, accountId, initialTab, initialFile]);

  const handleSelectTab = (next: MuseWorkspaceTab) => {
    void Haptics.selectionAsync?.().catch(() => undefined);
    setReader(null);
    setTab(next);
    if (next === 'artifacts' && artifacts.length === 0 && !artifactsLoading) void loadArtifacts();
    if (next === 'files' && files.length === 0 && !filesLoading) void loadFilesDir(dirPath);
    if (next === 'sessions' && targets.length === 0 && !targetsBusy) void loadSessions(false);
    if (next === 'tasks' && schedules.length === 0 && !tasksLoading) void loadTasks();
    if (next === 'more' && !overview && !overviewLoading) void loadOverview();
  };

  const quota = overview?.quota || nativeBinding?.quota;
  const quotaText = nativeQuotaLabel(quota as any);
  const remainingPct = nativeQuotaRemainingPercent(quota as any);
  const vmTypeLabel = overview?.vmType === 'hatch_cvm' || overview?.vmType === 'confidential'
    ? t('机密虚拟机 (CVM)')
    : overview?.vmType
      ? t('标准云端主机')
      : t('Muse 云端工作区');

  return (
    <Sheet visible={visible} onClose={onClose}>
      <View style={styles.container} testID="muse-workspace-sheet">
        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <Text style={styles.title}>{t('Muse 工作区与产物')}</Text>
            <Text style={styles.sub} numberOfLines={1}>
              {nativeBinding?.accountEmail || nativeBinding?.accountName || thread?.name || 'muse.ai'}
            </Text>
          </View>
          <View style={styles.headerActions}>
            <Pressable
              testID="muse-workspace-refresh"
              accessibilityRole="button"
              accessibilityLabel={t('刷新')}
              onPress={() => {
                void Haptics.selectionAsync?.().catch(() => undefined);
                void loadOverview();
                if (tab === 'artifacts') void loadArtifacts();
                if (tab === 'files') void loadFilesDir(dirPath);
                if (tab === 'sessions') void loadSessions(true);
                if (tab === 'tasks') void loadTasks();
              }}
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            >
              <Text style={styles.iconGlyph}>↻</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('关闭')}
              onPress={onClose}
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            >
              <CloseIcon size={12} color={INK.quiet} />
            </Pressable>
          </View>
        </View>

        <View style={styles.summaryCard}>
          <View style={styles.summaryTop}>
            <View style={styles.vmBadge}>
              <View style={[styles.vmDot, { backgroundColor: overview?.status === 'assigned' || overview?.vmState ? '#10b981' : INK.meta }]} />
              <Text style={styles.vmBadgeText}>{vmTypeLabel}</Text>
            </View>
            {overviewLoading ? (
              <ActivityIndicator size="small" color={INK.quiet} />
            ) : (
              <Text numberOfLines={1} style={styles.quotaSummaryText}>
                {quotaText || t('已连接')}
              </Text>
            )}
          </View>
          {remainingPct !== null ? (
            <View style={styles.quotaBarTrack}>
              <View style={[styles.quotaBarFill, { width: `${remainingPct}%`, backgroundColor: remainingPct <= 15 ? C.red : '#10b981' }]} />
            </View>
          ) : null}
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabScroll} contentContainerStyle={styles.tabRow}>
          {([
            ['artifacts', t('产物'), combinedArtifacts.length],
            ['files', t('文件'), undefined],
            ['sessions', t('分会话'), targets.length || undefined],
            ['tasks', t('定时'), schedules.length || undefined],
            ['more', t('更多'), undefined],
          ] as Array<[MuseWorkspaceTab, string, number | undefined]>).map(([key, label, count]) => {
            const active = tab === key;
            return (
              <Pressable
                key={key}
                testID={`muse-tab-${key}`}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => handleSelectTab(key)}
                style={[styles.tabPill, active && styles.tabPillActive]}
              >
                <Text style={[styles.tabPillText, active && styles.tabPillTextActive]}>
                  {count ? `${label} (${count})` : label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {reader ? (
          <View style={styles.readerBox} testID="muse-file-reader">
            <View style={styles.readerHead}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setReader(null)}
                style={({ pressed }) => [styles.readerBackBtn, pressed && styles.pressed]}
              >
                <BackIcon size={14} color={C.text} />
                <Text style={styles.readerBackText}>{t('返回列表')}</Text>
              </Pressable>
              <Text numberOfLines={1} style={styles.readerTitle}>{reader.name}</Text>
              {reader.sizeBytes ? <Text style={styles.readerMeta}>{formatFileSize(reader.sizeBytes)}</Text> : null}
            </View>
            <Text numberOfLines={1} style={styles.readerPath}>{reader.path}</Text>
            {reader.loading ? (
              <View style={styles.centerState}>
                <ActivityIndicator size="small" color={C.text} />
                <Text style={styles.mutedText}>{t('正在读取文件内容…')}</Text>
              </View>
            ) : reader.error ? (
              <View style={styles.centerState}>
                <Text style={styles.errorText}>{reader.error}</Text>
              </View>
            ) : (
              <ScrollView style={styles.readerScroll} contentContainerStyle={styles.readerScrollBody}>
                <Text selectable style={styles.readerCode}>{reader.text || ''}</Text>
              </ScrollView>
            )}
            <View style={styles.readerActions}>
              {reader.text ? (
                <Pressable
                  onPress={() => {
                    void copyTextSafely(reader.text || '').then(ok => {
                      if (ok) {
                        setCopiedNotice(true);
                        setTimeout(() => setCopiedNotice(false), 1800);
                      }
                    });
                  }}
                  style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.actionBtnText}>{copiedNotice ? t('已复制') : t('复制内容')}</Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => {
                  const shareText = reader.text ? `${reader.name}\n\n${reader.text}` : reader.path;
                  void Share?.share?.({ title: reader.name, message: shareText })?.catch?.(() => undefined);
                }}
                style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
              >
                <Text style={styles.actionBtnText}>{t('系统分享')}</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  onClose();
                  onSendPrompt(t('请查看并继续完善工作区文件 {0}：', { '0': reader.path || reader.name }));
                }}
                style={({ pressed }) => [styles.primaryPillBtn, pressed && styles.pressed]}
              >
                <Text style={styles.primaryPillText}>{t('让 Muse 修改')}</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <ScrollView style={styles.bodyScroll} contentContainerStyle={styles.bodyContent}>
            {tab === 'artifacts' ? (
              <>
                {artifactsLoading ? (
                  <View style={styles.centerState}>
                    <ActivityIndicator size="small" color={C.text} />
                    <Text style={styles.mutedText}>{t('正在扫描 Muse 产物…')}</Text>
                  </View>
                ) : null}
                {artifactsError ? <Text style={styles.errorText}>{artifactsError}</Text> : null}
                {!artifactsLoading && combinedArtifacts.length === 0 ? (
                  <View style={styles.centerState}>
                    <FileIcon size={24} color={INK.meta} />
                    <Text style={styles.mutedText}>{t('暂无生成的文件或产物，让 Muse 生成网页、报告或图片后会显示在这里。')}</Text>
                  </View>
                ) : (
                  combinedArtifacts.map(item => (
                    <Pressable
                      key={item.path}
                      onPress={() => void openFilePreview(item)}
                      style={({ pressed }) => [styles.itemRow, pressed && styles.pressed]}
                    >
                      <View style={styles.itemIcon}>
                        {item.kind === 'image' ? <PhotoIcon size={16} color={C.text} /> : <FileIcon size={16} color={C.text} />}
                      </View>
                      <View style={styles.itemCopy}>
                        <Text numberOfLines={1} style={styles.itemTitle}>{item.name}</Text>
                        <Text numberOfLines={1} style={styles.itemSub}>
                          {item.path}
                          {item.sizeBytes ? ` · ${formatFileSize(item.sizeBytes)}` : ''}
                        </Text>
                      </View>
                      <View style={styles.kindBadge}>
                        <Text style={styles.kindBadgeText}>
                          {item.source === 'chat' ? t('对话') : item.kind === 'image' ? t('图片') : t('产物')}
                        </Text>
                      </View>
                    </Pressable>
                  ))
                )}
              </>
            ) : null}

            {tab === 'files' ? (
              <>
                <View style={styles.pathBar}>
                  {dirPath !== 'workspace' && dirPath.includes('/') ? (
                    <Pressable
                      onPress={() => void loadFilesDir(parentDirOf(dirPath))}
                      style={({ pressed }) => [styles.pathBackBtn, pressed && styles.pressed]}
                    >
                      <BackIcon size={13} color={C.text} />
                    </Pressable>
                  ) : null}
                  <Text numberOfLines={1} style={styles.pathText}>{dirPath}</Text>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.quickDirs}>
                  {['workspace', 'workspace/artifacts', 'workspace/user/files'].map(preset => (
                    <Pressable
                      key={preset}
                      onPress={() => void loadFilesDir(preset)}
                      style={[styles.quickDirChip, dirPath === preset && styles.quickDirChipActive]}
                    >
                      <Text style={[styles.quickDirText, dirPath === preset && styles.quickDirTextActive]}>
                        {preset === 'workspace' ? t('根目录') : preset.replace('workspace/', '')}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
                {filesLoading ? (
                  <View style={styles.centerState}>
                    <ActivityIndicator size="small" color={C.text} />
                    <Text style={styles.mutedText}>{t('正在读取目录…')}</Text>
                  </View>
                ) : filesError ? (
                  <Text style={styles.errorText}>{filesError}</Text>
                ) : files.length === 0 ? (
                  <View style={styles.centerState}>
                    <FolderIcon size={24} color={INK.meta} />
                    <Text style={styles.mutedText}>{t('该目录下暂无文件。')}</Text>
                  </View>
                ) : (
                  files.map(entry => (
                    <Pressable
                      key={entry.path}
                      onPress={() => {
                        if (entry.isDir) void loadFilesDir(entry.path);
                        else void openFilePreview(entry);
                      }}
                      style={({ pressed }) => [styles.itemRow, pressed && styles.pressed]}
                    >
                      <View style={styles.itemIcon}>
                        {entry.isDir
                          ? <FolderIcon size={16} color={C.blue} />
                          : entry.kind === 'image'
                            ? <PhotoIcon size={16} color={C.text} />
                            : <FileIcon size={16} color={C.text} />}
                      </View>
                      <View style={styles.itemCopy}>
                        <Text numberOfLines={1} style={styles.itemTitle}>{entry.name}</Text>
                        <Text numberOfLines={1} style={styles.itemSub}>
                          {entry.isDir ? t('文件夹') : formatFileSize(entry.sizeBytes) || entry.path}
                        </Text>
                      </View>
                      <Text style={styles.chevron}>›</Text>
                    </Pressable>
                  ))
                )}
              </>
            ) : null}

            {tab === 'sessions' ? (
              <>
                <View style={styles.sectionBar}>
                  <Text style={styles.sectionLabel}>{t('Muse 分会话')}</Text>
                  <Pressable
                    disabled={targetsBusy}
                    onPress={() => {
                      if (!botId || typeof createNativeBotSession !== 'function') return;
                      setTargetsBusy(true);
                      setSessionsError('');
                      void createNativeBotSession(botId)
                        .then(() => loadSessions(false))
                        .catch(err => setSessionsError(err instanceof Error ? err.message : t('无法创建 Muse 分会话。')))
                        .finally(() => setTargetsBusy(false));
                    }}
                    style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                  >
                    <PlusIcon size={12} color={C.text} />
                    <Text style={styles.smallPillText}>{t('新建分会话')}</Text>
                  </Pressable>
                </View>
                {sessionsError ? <Text style={styles.errorText}>{sessionsError}</Text> : null}
                {targetsBusy && targets.length === 0 ? (
                  <View style={styles.centerState}>
                    <ActivityIndicator size="small" color={C.text} />
                  </View>
                ) : targets.length === 0 ? (
                  <Text style={styles.mutedText}>{t('暂无分会话记录，可点击右上角新建分会话。')}</Text>
                ) : (
                  targets.map(target => {
                    const current = target.sessionId === nativeBinding?.sessionId || target.id === nativeBinding?.agentId;
                    return (
                      <View key={target.id} style={[styles.itemRow, current && styles.itemRowActive]}>
                        <Pressable
                          disabled={targetsBusy || current}
                          onPress={() => {
                            if (!botId || typeof setNativeBotTarget !== 'function') return;
                            setTargetsBusy(true);
                            void setNativeBotTarget(botId, target.id)
                              .catch(err => setSessionsError(err instanceof Error ? err.message : t('无法切换账号会话。')))
                              .finally(() => setTargetsBusy(false));
                          }}
                          style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}
                        >
                          <View style={styles.itemCopy}>
                            <Text numberOfLines={1} style={styles.itemTitle}>{target.name}</Text>
                            {target.description ? (
                              <Text numberOfLines={1} style={styles.itemSub}>{target.description}</Text>
                            ) : null}
                          </View>
                          {current ? <CheckIcon size={15} color="#10b981" /> : null}
                        </Pressable>
                        {!current && targets.length > 1 && typeof deleteNativeBotSession === 'function' ? (
                          <Pressable
                            onPress={() => {
                              Alert.alert(
                                t('删除 Muse 分会话'),
                                t('确定删除分会话「{0}」吗？该分会话在 Muse 云端的聊天记录也会被移除。', { '0': target.name }),
                                [
                                  { text: t('取消'), style: 'cancel' },
                                  {
                                    text: t('删除'),
                                    style: 'destructive',
                                    onPress: () => {
                                      setTargetsBusy(true);
                                      void deleteNativeBotSession(botId, target.id)
                                        .then(() => loadSessions(false))
                                        .catch(err => setSessionsError(err instanceof Error ? err.message : t('无法删除 Muse 分会话。')))
                                        .finally(() => setTargetsBusy(false));
                                    },
                                  },
                                ],
                              );
                            }}
                            style={({ pressed }) => [styles.deletePill, pressed && styles.pressed]}
                          >
                            <Text style={styles.deletePillText}>{t('删除')}</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    );
                  })
                )}
              </>
            ) : null}

            {tab === 'tasks' ? (
              <>
                {tasksLoading ? (
                  <View style={styles.centerState}>
                    <ActivityIndicator size="small" color={C.text} />
                    <Text style={styles.mutedText}>{t('正在读取 Muse 定时任务…')}</Text>
                  </View>
                ) : tasksError ? (
                  <Text style={styles.errorText}>{tasksError}</Text>
                ) : (
                  <>
                    <Text style={styles.sectionLabel}>{t('定时任务')} ({schedules.length})</Text>
                    {schedules.length === 0 ? (
                      <Text style={styles.mutedText}>{t('暂无 Muse 定时任务。')}</Text>
                    ) : (
                      schedules.map(job => (
                        <View key={job.id} style={styles.taskCard}>
                          <View style={styles.itemCopy}>
                            <Text numberOfLines={1} style={styles.itemTitle}>{job.name}</Text>
                            <Text numberOfLines={1} style={styles.itemSub}>{job.when}</Text>
                            {job.prompt ? <Text numberOfLines={2} style={styles.taskPrompt}>{job.prompt}</Text> : null}
                          </View>
                          <View style={styles.taskBtns}>
                            <Pressable
                              disabled={tasksBusyId === job.id}
                              onPress={() => {
                                setTasksBusyId(job.id);
                                void runMuseSchedule(accountId, job.id)
                                  .then(() => loadTasks())
                                  .catch(err => setTasksError(err instanceof Error ? err.message : t('运行失败。')))
                                  .finally(() => setTasksBusyId(''));
                              }}
                              style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                            >
                              <Text style={styles.smallPillText}>{t('立即运行')}</Text>
                            </Pressable>
                            <Pressable
                              disabled={tasksBusyId === job.id}
                              onPress={() => {
                                Alert.alert(t('删除定时任务'), job.name, [
                                  { text: t('取消'), style: 'cancel' },
                                  {
                                    text: t('删除'),
                                    style: 'destructive',
                                    onPress: () => {
                                      setTasksBusyId(job.id);
                                      void deleteMuseSchedule(accountId, job.id)
                                        .then(() => loadTasks())
                                        .catch(err => setTasksError(err instanceof Error ? err.message : t('删除失败。')))
                                        .finally(() => setTasksBusyId(''));
                                    },
                                  },
                                ]);
                              }}
                              style={({ pressed }) => [styles.deletePill, pressed && styles.pressed]}
                            >
                              <Text style={styles.deletePillText}>{t('删除')}</Text>
                            </Pressable>
                          </View>
                        </View>
                      ))
                    )}
                    {taskRuns.length > 0 ? (
                      <>
                        <Text style={[styles.sectionLabel, { marginTop: 10 }]}>{t('最近执行记录')} ({taskRuns.length})</Text>
                        {taskRuns.slice(0, 10).map(run => (
                          <View key={run.id} style={styles.itemRow}>
                            <View style={styles.itemCopy}>
                              <Text numberOfLines={1} style={styles.itemTitle}>{run.title}</Text>
                            </View>
                          </View>
                        ))}
                      </>
                    ) : null}
                  </>
                )}
              </>
            ) : null}

            {tab === 'more' ? (
              <>
                <View style={styles.quickGrid}>
                  <Pressable
                    onPress={() => {
                      onClose();
                      onStartCall();
                    }}
                    style={({ pressed }) => [styles.quickActionCard, pressed && styles.pressed]}
                  >
                    <VoiceWaveIcon size={18} color="#10b981" />
                    <Text style={styles.quickActionTitle}>{t('Muse 官方实时语音')}</Text>
                  </Pressable>
                  {onOpenComputer ? (
                    <Pressable
                      onPress={() => {
                        onClose();
                        onOpenComputer();
                      }}
                      style={({ pressed }) => [styles.quickActionCard, pressed && styles.pressed]}
                    >
                      <MonitorIcon size={18} color={C.blue} />
                      <Text style={styles.quickActionTitle}>{t('Muse 云端桌面')}</Text>
                    </Pressable>
                  ) : null}
                  {onOpenAutomations ? (
                    <Pressable
                      onPress={() => {
                        onClose();
                        onOpenAutomations();
                      }}
                      style={({ pressed }) => [styles.quickActionCard, pressed && styles.pressed]}
                    >
                      <ExportIcon size={18} color={C.text} />
                      <Text style={styles.quickActionTitle}>{t('自动化')}</Text>
                    </Pressable>
                  ) : null}
                </View>

                <View style={styles.detailCard}>
                  <Text style={styles.sectionLabel}>{t('云端主机与额度详情')}</Text>
                  <Text style={styles.detailLine}>{t('主机类型')}：{vmTypeLabel}</Text>
                  {overview?.vmId ? <Text style={styles.detailLine}>VM ID：{overview.vmId}</Text> : null}
                  {overview?.vmState ? <Text style={styles.detailLine}>{t('状态')}：{overview.vmState}</Text> : null}
                  {overview?.endpointHost ? <Text style={styles.detailLine}>{t('节点')}：{overview.endpointHost}</Text> : null}
                  {quotaText ? <Text style={styles.detailLine}>{t('当前额度')}：{quotaText}</Text> : null}
                  {(quota as Record<string, any> | undefined)?.statusSubtitle ? (
                    <Text style={styles.detailLine}>{String((quota as Record<string, any>).statusSubtitle)}</Text>
                  ) : null}
                </View>

                <View style={styles.detailCard}>
                  <Text style={styles.sectionLabel}>{t('Muse 技能与能力')} ({overview?.skills.length ?? 0})</Text>
                  {overview?.skills.length ? (
                    overview.skills.slice(0, 12).map(sk => (
                      <View key={sk.id} style={styles.subItem}>
                        <Text numberOfLines={1} style={styles.itemTitle}>{sk.name}</Text>
                        {sk.description ? <Text numberOfLines={2} style={styles.itemSub}>{sk.description}</Text> : null}
                      </View>
                    ))
                  ) : (
                    <Text style={styles.mutedText}>{t('当前工作区暂未返回技能清单。')}</Text>
                  )}
                </View>

                {overview?.feed.length ? (
                  <View style={styles.detailCard}>
                    <Text style={styles.sectionLabel}>{t('Muse 动态')} ({overview.feed.length})</Text>
                    {overview.feed.slice(0, 8).map(entry => (
                      <View key={entry.id} style={styles.subItem}>
                        <Text numberOfLines={1} style={styles.itemTitle}>{entry.title}</Text>
                        {entry.summary ? <Text numberOfLines={2} style={styles.itemSub}>{entry.summary}</Text> : null}
                      </View>
                    ))}
                  </View>
                ) : null}

                {overview?.spaces.length ? (
                  <View style={styles.detailCard}>
                    <Text style={styles.sectionLabel}>{t('Muse 空间')} ({overview.spaces.length})</Text>
                    {overview.spaces.slice(0, 8).map(sp => (
                      <View key={sp.id} style={styles.subItem}>
                        <Text numberOfLines={1} style={styles.itemTitle}>{sp.name}</Text>
                        {sp.slug ? <Text numberOfLines={1} style={styles.itemSub}>{sp.slug}</Text> : null}
                      </View>
                    ))}
                  </View>
                ) : null}
              </>
            ) : null}
          </ScrollView>
        )}
      </View>
    </Sheet>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  container: { gap: 10, maxHeight: '86%' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  headerCopy: { flex: 1, minWidth: 0, gap: 2 },
  title: { color: C.text, fontSize: 16, fontWeight: '700' },
  sub: { color: INK.quiet, fontSize: 12 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  iconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  iconGlyph: { color: C.text, fontSize: 14, fontWeight: '600' },
  summaryCard: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: 7,
  },
  summaryTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  vmBadge: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  vmDot: { width: 7, height: 7, borderRadius: 3.5 },
  vmBadgeText: { color: C.text, fontSize: 12, fontWeight: '600' },
  quotaSummaryText: { color: INK.quiet, fontSize: 11.5, flexShrink: 1 },
  quotaBarTrack: { height: 5, borderRadius: 3, backgroundColor: C.line, overflow: 'hidden' },
  quotaBarFill: { height: 5, borderRadius: 3 },
  tabScroll: { flexGrow: 0 },
  tabRow: { flexDirection: 'row', gap: 6, paddingVertical: 2 },
  tabPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  tabPillActive: { backgroundColor: C.paper, borderColor: C.paper },
  tabPillText: { color: INK.quiet, fontSize: 12, fontWeight: '600' },
  tabPillTextActive: { color: INK.onPaper },
  bodyScroll: { maxHeight: 410 },
  bodyContent: { gap: 8, paddingBottom: 14 },
  centerState: { alignItems: 'center', justifyContent: 'center', paddingVertical: 28, paddingHorizontal: 16, gap: 8 },
  mutedText: { color: INK.quiet, fontSize: 12.5, textAlign: 'center', lineHeight: 18 },
  errorText: { color: C.red, fontSize: 12, lineHeight: 17 },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 11,
    paddingVertical: 10,
    borderRadius: 13,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  itemRowActive: { borderColor: '#10b981' },
  itemIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
  },
  itemCopy: { flex: 1, minWidth: 0, gap: 2 },
  itemTitle: { color: C.text, fontSize: 13, fontWeight: '600' },
  itemSub: { color: INK.quiet, fontSize: 11 },
  kindBadge: { paddingHorizontal: 7, paddingVertical: 3, borderRadius: 99, backgroundColor: C.field },
  kindBadgeText: { color: INK.quiet, fontSize: 10.5, fontWeight: '600' },
  chevron: { color: INK.meta, fontSize: 17 },
  pathBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: C.field,
  },
  pathBackBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.cardRaised,
  },
  pathText: { flex: 1, color: C.text2, fontSize: 11.5, fontWeight: '500' },
  quickDirs: { flexDirection: 'row', gap: 6, paddingBottom: 2 },
  quickDirChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  quickDirChipActive: { borderColor: C.blue, backgroundColor: C.selected },
  quickDirText: { color: INK.quiet, fontSize: 11, fontWeight: '500' },
  quickDirTextActive: { color: C.blue, fontWeight: '700' },
  sectionBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2 },
  sectionLabel: { color: INK.quiet, fontSize: 11.5, fontWeight: '700' },
  smallPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  smallPillText: { color: C.text, fontSize: 11.5, fontWeight: '600' },
  deletePill: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  deletePillText: { color: C.red, fontSize: 11, fontWeight: '600' },
  taskCard: {
    padding: 11,
    borderRadius: 13,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: 8,
  },
  taskPrompt: { color: C.text2, fontSize: 11.5, lineHeight: 16 },
  taskBtns: { flexDirection: 'row', alignItems: 'center', gap: 8, justifyContent: 'flex-end' },
  quickGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  quickActionCard: {
    flex: 1,
    minWidth: '30%',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderRadius: 13,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  quickActionTitle: { color: C.text, fontSize: 11.5, fontWeight: '600', textAlign: 'center' },
  detailCard: {
    padding: 12,
    borderRadius: 13,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: 6,
  },
  detailLine: { color: C.text2, fontSize: 12, lineHeight: 17 },
  subItem: { paddingTop: 4, borderTopWidth: 1, borderTopColor: C.hairline, gap: 2 },
  readerBox: { gap: 8, maxHeight: 430 },
  readerHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  readerBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.field,
  },
  readerBackText: { color: C.text, fontSize: 12, fontWeight: '600' },
  readerTitle: { flex: 1, color: C.text, fontSize: 13, fontWeight: '700' },
  readerMeta: { color: INK.quiet, fontSize: 11 },
  readerPath: { color: INK.meta, fontSize: 11 },
  readerScroll: {
    maxHeight: 270,
    borderRadius: 12,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  readerScrollBody: { padding: 12 },
  readerCode: { color: C.text, fontSize: 11.5, lineHeight: 17, fontFamily: 'Menlo' },
  readerActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 },
  actionBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  actionBtnText: { color: C.text, fontSize: 12, fontWeight: '600' },
  primaryPillBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 99,
    backgroundColor: C.paper,
  },
  primaryPillText: { color: INK.onPaper, fontSize: 12, fontWeight: '600' },
  pressed: { opacity: 0.72 },
}));
