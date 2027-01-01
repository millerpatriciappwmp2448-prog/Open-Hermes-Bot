import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, ActivityIndicator, Modal, Platform, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import type { HiveFileReadResult, HiveWorkspaceEntry } from '../../codexSupervisor';
import { isBinaryDeliverableFileName, isInstallablePackageFileName } from '../../hiveArtifacts';

function workspaceEntryIcon(entry: HiveWorkspaceEntry): string {
  if (entry.isDir) return '📁';
  const lower = entry.name.toLowerCase();
  if (isInstallablePackageFileName(lower)) return '📦';
  if (lower.endsWith('.pdf')) return '📕';
  if (/\.(ppt|pptx|key|doc|docx|pages|xls|xlsx|numbers|epub)$/.test(lower)) return '📊';
  if (/\.(png|jpe?g|webp|gif|heic|bmp|svg)$/.test(lower)) return '🖼️';
  if (/\.(mp4|mov|m4v|mkv|mp3|m4a|wav|flac|aac|ogg)$/.test(lower)) return '🎬';
  return '📄';
}
import { t } from '../../i18n';
import { themedStyles } from '../../theme';
import { BackIcon, CheckIcon, CopyIcon } from '../Icons';
import { ThemeBackdrop } from '../ThemeBackdrop';

const MONO = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function WorkspaceFilesModal({
  visible,
  cwd,
  transferStatus = '',
  onClose,
  onListDir,
  onReadFile,
  onOpenDeliverableFile,
}: {
  visible: boolean;
  cwd: string;
  transferStatus?: string;
  onClose: () => void;
  onListDir: (cwd: string, relPath?: string) => Promise<{ cwd: string; relPath: string; parentRelPath: string; entries: HiveWorkspaceEntry[] }>;
  onReadFile: (cwd: string, relPath: string) => Promise<HiveFileReadResult>;
  onOpenDeliverableFile?: (cwd: string, entry: HiveWorkspaceEntry) => Promise<void> | void;
}) {
  const { styles, C } = useStyles();
  const insets = useSafeAreaInsets();
  const [relPath, setRelPath] = useState('');
  const [parentRelPath, setParentRelPath] = useState('');
  const [entries, setEntries] = useState<HiveWorkspaceEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [activeFile, setActiveFile] = useState<HiveFileReadResult | null>(null);
  const [activeEntryMeta, setActiveEntryMeta] = useState<{ size: number; mtime: number } | null>(null);
  const [copied, setCopied] = useState(false);

  const loadDir = useCallback(async (nextRel = '') => {
    if (!cwd) {
      setError(t('当前会话没有绑定工作目录。'));
      setEntries([]);
      return;
    }
    setLoading(true);
    setError('');
    setActiveFile(null);
    setActiveEntryMeta(null);
    try {
      const res = await onListDir(cwd, nextRel);
      setRelPath(res.relPath || '');
      setParentRelPath(res.parentRelPath || '');
      setEntries(Array.isArray(res.entries) ? res.entries : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('读取目录失败。'));
    } finally {
      setLoading(false);
    }
  }, [cwd, onListDir]);

  useEffect(() => {
    if (visible) {
      setFilter('');
      setActiveFile(null);
      setActiveEntryMeta(null);
      setCopied(false);
      void loadDir('');
    }
  }, [visible, loadDir]);

  const filteredEntries = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(e => e.name.toLowerCase().includes(q));
  }, [entries, filter]);

  const breadcrumbs = useMemo(() => {
    if (!relPath) return [];
    const parts = relPath.split('/').filter(Boolean);
    return parts.map((name, idx) => ({
      name,
      relPath: parts.slice(0, idx + 1).join('/'),
    }));
  }, [relPath]);

  const fileLines = useMemo(() => {
    if (!activeFile) return [];
    return activeFile.content.replace(/\r\n/g, '\n').split('\n').slice(0, 1200);
  }, [activeFile]);

  async function openEntry(entry: HiveWorkspaceEntry) {
    void Haptics.selectionAsync?.().catch(() => undefined);
    if (entry.isDir) {
      setFilter('');
      await loadDir(entry.relPath);
      return;
    }
    if (isBinaryDeliverableFileName(entry.name) && onOpenDeliverableFile) {
      if (transferStatus) return;
      await onOpenDeliverableFile(cwd, entry);
      return;
    }
    if (isBinaryDeliverableFileName(entry.name)) {
      Alert.alert(entry.name, t('这是安装包、文档或媒体文件，请在「产物收件箱」中按需预览或导出。'));
      return;
    }
    setLoading(true);
    setError('');
    try {
      const file = await onReadFile(cwd, entry.relPath);
      setActiveFile(file);
      setActiveEntryMeta({ size: entry.size, mtime: entry.mtime });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('读取文件失败。'));
    } finally {
      setLoading(false);
    }
  }

  async function handleCopyFile() {
    if (!activeFile) return;
    await Clipboard.setStringAsync(activeFile.content);
    void Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <View style={[styles.root, { paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, 6) }]}>
        <ThemeBackdrop />
        <View style={styles.header}>
          <Pressable
            testID="workspace-files-back-btn"
            accessibilityRole="button"
            accessibilityLabel={t('返回')}
            onPress={() => {
              if (activeFile) {
                setActiveFile(null);
                setActiveEntryMeta(null);
              } else {
                onClose();
              }
            }}
            hitSlop={8}
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
          >
            <BackIcon size={17} color={C.text} />
          </Pressable>
          <View style={styles.headerCopy}>
            <Text numberOfLines={1} style={styles.headerTitle}>
              {activeFile ? activeFile.name : t('工作区文件')}
            </Text>
            <Text numberOfLines={1} style={styles.headerSub}>
              {activeFile ? activeFile.relPath : (cwd || t('未设置目录'))}
            </Text>
          </View>
          {activeFile ? (
            <>
              {onOpenDeliverableFile ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('发手机')}
                  disabled={Boolean(transferStatus)}
                  onPress={() => {
                    void onOpenDeliverableFile(cwd, {
                      name: activeFile.name,
                      relPath: activeFile.relPath,
                      isDir: false,
                      size: activeEntryMeta?.size ?? activeFile.content.length,
                      mtime: activeEntryMeta?.mtime ?? 0,
                    });
                  }}
                  style={({ pressed }) => [styles.copyBtn, Boolean(transferStatus) && { opacity: 0.5 }, pressed && styles.pressed]}
                >
                  <Text style={styles.copyText}>{t('发手机')}</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('复制')}
                onPress={() => { void handleCopyFile(); }}
                style={({ pressed }) => [styles.copyBtn, pressed && styles.pressed]}
              >
                {copied ? <CheckIcon size={13} color={C.green} /> : <CopyIcon size={13} color={C.text2} />}
                <Text style={[styles.copyText, copied && { color: C.green }]}>
                  {copied ? t('已复制') : t('复制')}
                </Text>
              </Pressable>
            </>
          ) : null}
        </View>

        {!activeFile ? (
          <>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.crumbBar}
              contentContainerStyle={styles.crumbContent}
            >
              <Pressable onPress={() => { void loadDir(''); }} style={styles.crumbChip}>
                <Text style={styles.crumbText}>{t('根目录')}</Text>
              </Pressable>
              {breadcrumbs.map(crumb => (
                <Pressable key={crumb.relPath} onPress={() => { void loadDir(crumb.relPath); }} style={styles.crumbChip}>
                  <Text style={styles.crumbText}>{`/ ${crumb.name}`}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <View style={styles.filterWrap}>
              <TextInput
                value={filter}
                onChangeText={setFilter}
                placeholder={t('筛选文件名…')}
                placeholderTextColor={C.text3}
                style={styles.filterInput}
              />
            </View>
          </>
        ) : null}

        {transferStatus ? (
          <View style={styles.transferBar}>
            <ActivityIndicator size="small" color={C.blue} />
            <Text numberOfLines={1} style={styles.transferText}>{transferStatus}</Text>
          </View>
        ) : null}

        {error ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator color={C.text2} />
          </View>
        ) : activeFile ? (
          <ScrollView style={styles.flex} contentContainerStyle={styles.codeWrap}>
            {activeFile.truncated ? (
              <Text style={styles.truncHint}>{t('文件较大，已仅显示前 256 KB 内容。')}</Text>
            ) : null}
            <ScrollView horizontal showsHorizontalScrollIndicator={true}>
              <View>
                {fileLines.map((line, i) => (
                  <View key={i} style={styles.codeRow}>
                    <Text style={styles.lineNo}>{i + 1}</Text>
                    <Text selectable style={styles.codeLine}>{line || ' '}</Text>
                  </View>
                ))}
              </View>
            </ScrollView>
          </ScrollView>
        ) : (
          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.listContent}
            refreshControl={
              <RefreshControl
                refreshing={loading && entries.length > 0}
                onRefresh={() => { void loadDir(relPath); }}
                tintColor={C.text2}
              />
            }
          >
            {relPath ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => { void loadDir(parentRelPath); }}
                style={({ pressed }) => [styles.entryRow, pressed && styles.pressed]}
              >
                <Text style={styles.entryIcon}>↩</Text>
                <Text style={styles.entryName}>{t('返回上一级')}</Text>
              </Pressable>
            ) : null}
            {filteredEntries.length === 0 ? (
              <View style={styles.center}>
                <Text style={styles.emptyText}>{t('目录为空或没有匹配项。')}</Text>
              </View>
            ) : (
              filteredEntries.map(entry => (
                <Pressable
                  key={entry.relPath}
                  accessibilityRole="button"
                  onPress={() => { void openEntry(entry); }}
                  style={({ pressed }) => [styles.entryRow, pressed && styles.pressed]}
                >
                  <Text style={styles.entryIcon}>
                    {workspaceEntryIcon(entry)}
                  </Text>
                  <Text numberOfLines={1} style={styles.entryName}>{entry.name}</Text>
                  {!entry.isDir ? <Text style={styles.entrySize}>{formatBytes(entry.size)}</Text> : null}
                </Pressable>
              ))
            )}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

const useStyles = themedStyles(({ C, atmosphere }) => ({
  root: { flex: 1, backgroundColor: C.bg },
  flex: { flex: 1 },
  header: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
    backgroundColor: atmosphere ? 'transparent' : C.bg,
  },
  headerCopy: { flex: 1, gap: 2 },
  headerTitle: { color: C.text, fontSize: 15.5, fontWeight: '700' },
  headerSub: { color: C.text3, fontSize: 10.5, fontFamily: MONO },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.border,
  },
  copyText: { color: C.text2, fontSize: 11.5, fontWeight: '600' },
  crumbBar: {
    maxHeight: 44,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
  },
  crumbContent: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    gap: 6,
    alignItems: 'center',
  },
  crumbChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.field,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.border,
  },
  crumbText: { color: C.text2, fontSize: 11, fontWeight: '600' },
  filterWrap: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
  },
  filterInput: {
    height: 40,
    borderRadius: 12,
    paddingHorizontal: 13,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.field,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.border,
    color: C.text,
    fontSize: 12.5,
  },
  listContent: { paddingBottom: 24 },
  entryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
  },
  entryIcon: { fontSize: 14, width: 20, textAlign: 'center' },
  entryName: { flex: 1, color: C.text, fontSize: 13 },
  entrySize: { color: C.text3, fontSize: 11 },
  codeWrap: { paddingVertical: 8, paddingHorizontal: 8 },
  codeRow: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 1 },
  lineNo: {
    width: 40,
    color: C.text3,
    fontSize: 10.5,
    fontFamily: MONO,
    textAlign: 'right',
    paddingRight: 10,
  },
  codeLine: { color: C.text, fontSize: 11.5, lineHeight: 16, fontFamily: MONO },
  truncHint: { color: C.text2, fontSize: 11, paddingHorizontal: 8, paddingBottom: 8 },
  transferBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
  },
  transferText: { flex: 1, color: C.text, fontSize: 12, fontWeight: '600' },
  errorBox: { margin: 12, padding: 12, borderRadius: 12, backgroundColor: `${C.red}14`, borderWidth: 1, borderColor: `${C.red}44` },
  errorText: { color: C.red, fontSize: 12 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  emptyText: { color: C.text2, fontSize: 12.5 },
  pressed: { opacity: 0.65 },
}));
