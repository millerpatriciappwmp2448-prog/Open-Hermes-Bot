import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import type {
  HiveArtifactDeliveryPolicy,
  HiveArtifactItem,
  HiveGithubRunSummary,
} from '../../codexSupervisor';
import {
  deleteDirectHiveArtifact,
  issueDirectHiveArtifactTicket,
  listDirectGithubRuns,
  listDirectHiveArtifacts,
  markDirectHiveArtifactUsed,
  publishDirectHiveArtifact,
  setDirectHiveArtifactPolicy,
} from '../../hive';
import {
  clearHiveArtifactCache,
  downloadHiveArtifactToCache,
  exportCachedHiveArtifact,
  getHiveArtifactCacheStats,
  isPreviewableArtifactKind,
  openTrollStoreInstallUrl,
  previewCachedHiveArtifact,
  readHiveArtifactPrefs,
  writeHiveArtifactPrefs,
  type CachedHiveArtifactItem,
  type HiveArtifactPrefs,
} from '../../hiveArtifacts';
import { t } from '../../i18n';
import { themedStyles } from '../../theme';
import { CheckIcon, CloseIcon, RefreshIcon, TrashIcon } from '../Icons';

const MONO = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

function formatSize(bytes: number): string {
  const safe = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
  if (safe < 1024) return `${safe} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`;
  if (safe < 1024 * 1024 * 1024) return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
  return `${(safe / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatShortTime(ts?: number): string {
  if (!ts || !Number.isFinite(ts)) return '';
  const diff = Math.max(0, Date.now() - ts);
  if (diff < 60_000) return t('刚刚');
  if (diff < 3_600_000) return t('{0} 分钟前', { '0': String(Math.floor(diff / 60_000)) });
  if (diff < 86_400_000) return t('{0} 小时前', { '0': String(Math.floor(diff / 3_600_000)) });
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function kindBadgeLabel(kind: HiveArtifactItem['kind'], fileName = ''): string {
  if (kind === 'ipa') return 'IPA';
  if (kind === 'deb') return 'DEB';
  if (kind === 'dylib') return 'DYLIB';
  if (kind === 'zip') return 'ZIP';
  if (kind === 'pdf') return 'PDF';
  if (kind === 'doc') {
    const dot = fileName.lastIndexOf('.');
    const ext = dot >= 0 ? fileName.slice(dot + 1).toUpperCase() : '';
    if (['PPT', 'PPTX', 'KEY', 'DOC', 'DOCX', 'PAGES', 'XLS', 'XLSX', 'NUMBERS', 'MD', 'TXT', 'CSV', 'EPUB', 'HTML'].includes(ext)) {
      return ext;
    }
    return 'DOC';
  }
  if (kind === 'image') return 'IMG';
  if (kind === 'media') return 'MEDIA';
  return 'FILE';
}

function agentDisplayName(agentId: string): string {
  const key = String(agentId || '').toLowerCase();
  if (key === 'codex') return 'Codex';
  if (key === 'dsh') return 'DSH';
  if (key === 'antigravity') return t('反重力');
  if (key === 'claude') return 'Claude';
  if (key === 'github') return 'GitHub';
  return agentId || t('本地');
}

function policyKeyOf(cwd: string, projectName: string, repo?: string): string {
  const raw = (repo || projectName || (cwd ? cwd.split(/[\\/]+/).filter(Boolean).pop() || '' : '')).trim();
  return raw.replace(/\\/g, '/').replace(/\.git$/i, '').replace(/\/+$/g, '').toLowerCase();
}

export function HiveArtifactsModal({
  visible,
  onClose,
  activeWorkspaceCwd,
  activeProjectName,
  onPendingCountChange,
}: {
  visible: boolean;
  onClose: () => void;
  activeWorkspaceCwd: string;
  activeProjectName: string;
  onPendingCountChange?: (count: number) => void;
}) {
  const { styles, C, INK } = useStyles();
  const [items, setItems] = useState<HiveArtifactItem[]>([]);
  const [policies, setPolicies] = useState<Record<string, HiveArtifactDeliveryPolicy>>({});
  const [hostStagingBytes, setHostStagingBytes] = useState(0);
  const [cachedItems, setCachedItems] = useState<CachedHiveArtifactItem[]>([]);
  const [cacheBytes, setCacheBytes] = useState(0);
  const [prefs, setPrefs] = useState<HiveArtifactPrefs>({
    autoDeleteAfterExport: true,
    autoCleanHostAfterUse: false,
  });
  const [filter, setFilter] = useState<'all' | 'pending' | 'cached'>('all');
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // GitHub Actions pull drawer state
  const [ghOpen, setGhOpen] = useState(false);
  const [ghLoading, setGhLoading] = useState(false);
  const [ghRepo, setGhRepo] = useState('');
  const [ghRuns, setGhRuns] = useState<HiveGithubRunSummary[]>([]);
  const [ghPullingId, setGhPullingId] = useState('');

  const cachedById = useMemo(() => {
    const map = new Map<string, CachedHiveArtifactItem>();
    for (const c of cachedItems) map.set(c.artifactId, c);
    return map;
  }, [cachedItems]);

  const currentPolicyKey = useMemo(
    () => policyKeyOf(activeWorkspaceCwd, activeProjectName),
    [activeWorkspaceCwd, activeProjectName],
  );
  const currentPolicy: HiveArtifactDeliveryPolicy = (currentPolicyKey && policies[currentPolicyKey]) || 'inbox';

  const loadCache = useCallback(async () => {
    const stats = await getHiveArtifactCacheStats();
    setCachedItems(stats.items);
    setCacheBytes(stats.totalBytes);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [res, loadedPrefs] = await Promise.all([
        listDirectHiveArtifacts(),
        readHiveArtifactPrefs(),
        loadCache(),
      ]);
      setItems(Array.isArray(res.items) ? res.items : []);
      setPolicies(res.policies || {});
      setHostStagingBytes(Number(res.stagingBytes) || 0);
      setPrefs(loadedPrefs);
      onPendingCountChange?.(Number(res.pendingDeliverCount) || 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('加载产物收件箱失败。'));
      await loadCache().catch(() => undefined);
    } finally {
      setLoading(false);
    }
  }, [loadCache, onPendingCountChange]);

  useEffect(() => {
    if (visible) {
      setNotice('');
      void refresh();
    }
  }, [visible, refresh]);

  const filteredItems = useMemo(() => {
    if (filter === 'pending') return items.filter(i => !i.installedAt);
    if (filter === 'cached') return items.filter(i => cachedById.has(i.id));
    return items;
  }, [items, filter, cachedById]);

  const localOnlyCachedItems = useMemo(() => {
    const serverIds = new Set(items.map(i => i.id));
    return cachedItems.filter(c => !serverIds.has(c.artifactId));
  }, [cachedItems, items]);

  const usedCount = useMemo(() => items.filter(i => Boolean(i.installedAt)).length, [items]);

  async function togglePref(key: keyof HiveArtifactPrefs) {
    void Haptics.selectionAsync?.().catch(() => undefined);
    const next = await writeHiveArtifactPrefs({ [key]: !prefs[key] });
    setPrefs(next);
  }

  async function handleSetPolicy(policy: HiveArtifactDeliveryPolicy) {
    if (!currentPolicyKey) return;
    void Haptics.selectionAsync?.().catch(() => undefined);
    setError('');
    try {
      const res = await setDirectHiveArtifactPolicy(currentPolicyKey, policy);
      setPolicies(res.policies || {});
      const label = policy === 'off' ? t('关闭') : policy === 'notify' ? t('成功提醒') : t('仅入箱');
      setNotice(t('已将当前项目策略设为：{0}', { '0': label }));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('更新策略失败。'));
    }
  }

  async function handlePullGithubList() {
    if (!activeWorkspaceCwd) {
      setError(t('请先在当前会话选择一个绑定 GitHub 的工作区。'));
      return;
    }
    setGhOpen(true);
    setGhLoading(true);
    setError('');
    try {
      const res = await listDirectGithubRuns({ cwd: activeWorkspaceCwd, limit: 6 });
      setGhRepo(res.repo || '');
      setGhRuns(Array.isArray(res.runs) ? res.runs : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('读取 GitHub 构建列表失败。'));
    } finally {
      setGhLoading(false);
    }
  }

  async function handleImportGithubArtifact(run: HiveGithubRunSummary, artifactId: number, artifactName: string) {
    setGhPullingId(`${run.id}:${artifactId}`);
    setError('');
    setNotice('');
    try {
      const res = await publishDirectHiveArtifact({
        source: 'github',
        cwd: activeWorkspaceCwd,
        repo: ghRepo || undefined,
        runId: run.id,
        artifactId,
        agentId: 'github',
        note: `${run.displayTitle || run.name} (${run.branch})`,
        force: true,
      });
      if (res.item) {
        setNotice(t('已拉入收件箱：{0}', { '0': res.item.name }));
      } else {
        setNotice(t('已拉入收件箱：{0}', { '0': artifactName }));
      }
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('拉取 GitHub 产物失败。'));
    } finally {
      setGhPullingId('');
    }
  }

  async function handleTrollInstall(item: HiveArtifactItem) {
    setBusyId(item.id);
    setError('');
    setNotice('');
    try {
      const ticket = await issueDirectHiveArtifactTicket(item.id);
      await openTrollStoreInstallUrl(ticket.downloadUrl);
      await markDirectHiveArtifactUsed(item.id, prefs.autoCleanHostAfterUse).catch(() => undefined);
      setNotice(
        prefs.autoCleanHostAfterUse
          ? t('已唤起巨魔商店直链安装，并已清理电脑端中转副本。')
          : t('已唤起巨魔商店直链安装（手机沙盒零落盘）。'),
      );
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('唤起巨魔安装失败。'));
    } finally {
      setBusyId('');
    }
  }

  async function handlePreview(item: HiveArtifactItem) {
    setBusyId(item.id);
    setError('');
    setNotice('');
    try {
      let localUri = cachedById.get(item.id)?.uri || '';
      if (!localUri) {
        const ticket = await issueDirectHiveArtifactTicket(item.id);
        const dl = await downloadHiveArtifactToCache(ticket.downloadUrl, item.id, item.name);
        localUri = dl.uri;
        await loadCache();
      }
      const prev = await previewCachedHiveArtifact(localUri, item.name, item.id, false);
      if (!prev.canPreview) {
        setBusyId('');
        await handleDownloadAndExport(item);
        return;
      }
      if (prev.ok) {
        await markDirectHiveArtifactUsed(item.id, prefs.autoCleanHostAfterUse).catch(() => undefined);
        setNotice(t('预览已关闭，文件保留在手机缓存中以便再次查看（可在顶部或「设置 → 清理缓存」手动清理）。'));
        await refresh();
      } else if (prev.error) {
        setError(prev.error);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('下载或预览失败。'));
    } finally {
      setBusyId('');
    }
  }

  async function handleDownloadAndExport(item: HiveArtifactItem) {
    setBusyId(item.id);
    setError('');
    setNotice('');
    try {
      let localUri = cachedById.get(item.id)?.uri || '';
      if (!localUri) {
        const ticket = await issueDirectHiveArtifactTicket(item.id);
        const dl = await downloadHiveArtifactToCache(ticket.downloadUrl, item.id, item.name);
        localUri = dl.uri;
        await loadCache();
      }
      const exp = await exportCachedHiveArtifact(localUri, item.id, prefs.autoDeleteAfterExport);
      if (exp.completed) {
        await markDirectHiveArtifactUsed(item.id, prefs.autoCleanHostAfterUse).catch(() => undefined);
        setNotice(
          exp.autoDeleted
            ? t('已导出，临时手机副本即将自动清理。')
            : t('已导出，需要时可在顶部或设置里清理缓存。'),
        );
        if (exp.autoDeleted) {
          setTimeout(() => { void loadCache(); }, 2800);
        }
        await refresh();
      } else if (exp.error) {
        setError(exp.error);
      } else {
        setNotice(t('已取消导出，文件暂存在手机缓存中。'));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('下载或导出失败。'));
    } finally {
      setBusyId('');
    }
  }

  function handleDeleteItem(item: HiveArtifactItem) {
    const isCached = cachedById.has(item.id);
    const buttons: Array<{ text: string; style?: 'cancel' | 'destructive' | 'default'; onPress?: () => void }> = [
      { text: t('取消'), style: 'cancel' },
    ];
    if (isCached) {
      buttons.push({
        text: t('仅清手机缓存'),
        onPress: () => {
          void clearHiveArtifactCache(item.id)
            .then(() => loadCache())
            .then(() => setNotice(t('已清理该产物的手机缓存。')));
        },
      });
    }
    buttons.push({
      text: t('删除记录与中转'),
      style: 'destructive',
      onPress: () => {
        setBusyId(item.id);
        void Promise.all([
          clearHiveArtifactCache(item.id),
          deleteDirectHiveArtifact({ artifactId: item.id }),
        ])
          .then(() => refresh())
          .then(() => setNotice(t('已删除产物记录及电脑中转副本。')))
          .catch(err => setError(err instanceof Error ? err.message : t('删除失败。')))
          .finally(() => setBusyId(''));
      },
    });
    Alert.alert(item.name, t('请选择清理范围：'), buttons);
  }

  async function handleClearPhoneCache() {
    void Haptics.selectionAsync?.().catch(() => undefined);
    await clearHiveArtifactCache();
    await loadCache();
    setNotice(t('已清空手机端下载的产物缓存。'));
  }

  async function handleClearHostUsed() {
    setLoading(true);
    setError('');
    try {
      const res = await deleteDirectHiveArtifact({ clearUsedOnly: true });
      setNotice(t('已清理电脑端 {0} 个已用中转文件。', { '0': String(res.removedCount) }));
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('清理电脑端中转失败。'));
    } finally {
      setLoading(false);
    }
  }

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'}
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.root} edges={['top', 'bottom']} testID="hive-artifacts-modal">
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <Text style={styles.headerTitle}>{t('产物收件箱')}</Text>
            <Text style={styles.headerSub}>
              {t('按需投递 · 巨魔直链 / 文档缓存预览 · 插件导出自动清')}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('刷新')}
            onPress={() => { void refresh(); }}
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
          >
            <RefreshIcon size={15} color={C.text} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('关闭')}
            onPress={onClose}
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
          >
            <CloseIcon size={14} color={C.text} />
          </Pressable>
        </View>

        <ScrollView style={styles.flex} contentContainerStyle={styles.body}>
          {/* Phone cache & auto-cleanup card */}
          <View style={styles.card}>
            <View style={styles.cardTopRow}>
              <View style={styles.flex}>
                <Text style={styles.cardTitle}>
                  {t('手机缓存：{0} 个 · {1}', { '0': String(cachedItems.length), '1': formatSize(cacheBytes) })}
                </Text>
                <Text style={styles.cardHint}>
                  {t('导出后会自动清理，也可在「设置 → 清理缓存」中一并清空')}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                disabled={cachedItems.length === 0 && cacheBytes === 0}
                onPress={() => { void handleClearPhoneCache(); }}
                style={({ pressed }) => [
                  styles.smallBtn,
                  (cachedItems.length === 0 && cacheBytes === 0) && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.smallBtnText}>{t('清空缓存')}</Text>
              </Pressable>
            </View>

            <View style={styles.toggleRow}>
              <Pressable
                testID="hive-artifacts-autodelete-toggle"
                accessibilityRole="switch"
                accessibilityState={{ checked: prefs.autoDeleteAfterExport }}
                onPress={() => { void togglePref('autoDeleteAfterExport'); }}
                style={[styles.togglePill, prefs.autoDeleteAfterExport && styles.togglePillOn]}
              >
                {prefs.autoDeleteAfterExport ? <CheckIcon size={12} color={INK.onPaper} /> : null}
                <Text style={[styles.toggleText, prefs.autoDeleteAfterExport && styles.toggleTextOn]}>
                  {t('导出后自动删除手机副本')}
                </Text>
              </Pressable>

              <Pressable
                testID="hive-artifacts-cleanhost-toggle"
                accessibilityRole="switch"
                accessibilityState={{ checked: prefs.autoCleanHostAfterUse }}
                onPress={() => { void togglePref('autoCleanHostAfterUse'); }}
                style={[styles.togglePill, prefs.autoCleanHostAfterUse && styles.togglePillOn]}
              >
                {prefs.autoCleanHostAfterUse ? <CheckIcon size={12} color={INK.onPaper} /> : null}
                <Text style={[styles.toggleText, prefs.autoCleanHostAfterUse && styles.toggleTextOn]}>
                  {t('用完清理电脑中转')}
                </Text>
              </Pressable>
            </View>
          </View>

          {/* Current project policy & GitHub Actions pull */}
          {(activeWorkspaceCwd || activeProjectName) ? (
            <View style={styles.card}>
              <View style={styles.cardTopRow}>
                <View style={styles.flex}>
                  <Text style={styles.cardTitle} numberOfLines={1}>
                    {t('项目策略：{0}', { '0': activeProjectName || currentPolicyKey })}
                  </Text>
                  <Text style={styles.cardHint}>
                    {t('决定 Agent 或构建完成后是否默认标记送到手机')}
                  </Text>
                </View>
              </View>
              <View style={styles.segmentRow}>
                {([
                  { id: 'off' as const, label: t('关闭') },
                  { id: 'inbox' as const, label: t('仅入箱') },
                  { id: 'notify' as const, label: t('成功提醒') },
                ]).map(opt => {
                  const active = currentPolicy === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      accessibilityRole="button"
                      onPress={() => { void handleSetPolicy(opt.id); }}
                      style={[styles.segmentBtn, active && styles.segmentBtnActive]}
                    >
                      <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {activeWorkspaceCwd ? (
                <Pressable
                  testID="hive-artifacts-github-pull-btn"
                  accessibilityRole="button"
                  onPress={() => { void handlePullGithubList(); }}
                  style={({ pressed }) => [styles.ghPullBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.ghPullBtnText}>{t('拉取 GitHub 最新构建')}</Text>
                </Pressable>
              ) : null}

              {ghOpen ? (
                <View style={styles.ghListBox}>
                  <View style={styles.ghListHeader}>
                    <Text style={styles.ghRepoTitle} numberOfLines={1}>
                      {ghRepo || t('GitHub 构建记录')}
                    </Text>
                    <Pressable onPress={() => setGhOpen(false)} hitSlop={8}>
                      <CloseIcon size={12} color={C.text2} />
                    </Pressable>
                  </View>
                  {ghLoading ? (
                    <ActivityIndicator color={C.text2} style={styles.ghSpinner} />
                  ) : ghRuns.length === 0 ? (
                    <Text style={styles.cardHint}>{t('暂无已完成的 GitHub 构建产物。')}</Text>
                  ) : (
                    ghRuns.map(run => (
                      <View key={run.id} style={styles.ghRunRow}>
                        <View style={styles.ghRunMeta}>
                          <Text style={styles.ghRunTitle} numberOfLines={1}>
                            {run.displayTitle || run.name}
                          </Text>
                          <Text style={styles.ghRunSub} numberOfLines={1}>
                            {`${run.branch || '-'} · ${run.commitSha || '-'}${run.deliverTagDetected ? ` · [${t('传手机')}]` : ''}`}
                          </Text>
                        </View>
                        {run.artifacts.length === 0 ? (
                          <Text style={styles.cardHint}>
                            {run.conclusion === 'success' ? t('无可用产物') : run.conclusion}
                          </Text>
                        ) : (
                          <View style={styles.ghArtWrap}>
                            {run.artifacts.map(art => {
                              const pulling = ghPullingId === `${run.id}:${art.id}`;
                              return (
                                <Pressable
                                  key={art.id}
                                  disabled={Boolean(ghPullingId)}
                                  onPress={() => { void handleImportGithubArtifact(run, art.id, art.name); }}
                                  style={({ pressed }) => [styles.ghArtBtn, pressed && styles.pressed]}
                                >
                                  {pulling ? (
                                    <ActivityIndicator size="small" color={INK.onPaper} />
                                  ) : (
                                    <Text style={styles.ghArtBtnText} numberOfLines={1}>
                                      {`${art.name} (${formatSize(art.size)})`}
                                    </Text>
                                  )}
                                </Pressable>
                              );
                            })}
                          </View>
                        )}
                      </View>
                    ))
                  )}
                </View>
              ) : null}
            </View>
          ) : null}

          {error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}
          {notice ? (
            <View style={styles.noticeBox}>
              <Text style={styles.noticeText}>{notice}</Text>
            </View>
          ) : null}

          {/* Filter tabs */}
          <View style={styles.filterRow}>
            {([
              { id: 'all' as const, label: t('全部 ({0})', { '0': String(items.length) }) },
              { id: 'pending' as const, label: t('待处理 ({0})', { '0': String(items.filter(i => !i.installedAt).length) }) },
              { id: 'cached' as const, label: t('已缓存 ({0})', { '0': String(cachedItems.length) }) },
            ]).map(tab => {
              const active = filter === tab.id;
              return (
                <Pressable
                  key={tab.id}
                  onPress={() => setFilter(tab.id)}
                  style={[styles.filterTab, active && styles.filterTabActive]}
                >
                  <Text style={[styles.filterTabText, active && styles.filterTabTextActive]}>
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {loading && items.length === 0 ? (
            <View style={styles.center}>
              <ActivityIndicator color={C.text2} />
            </View>
          ) : filteredItems.length === 0 && (filter !== 'cached' || localOnlyCachedItems.length === 0) ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyTitle}>{t('收件箱暂时为空')}</Text>
              <Text style={styles.emptySub}>
                {t('无需经过 GitHub，Codex / DSH / 反重力 / Claude 生成的 IPA、插件、PDF、PPT、Word、Excel、图片或音视频均可一键入箱；也可在上方拉取 GitHub 构建或在「工作区文件」里直接点选。')}
              </Text>
            </View>
          ) : (
            <>
              {filter === 'cached' && localOnlyCachedItems.map(cached => (
                <View key={cached.artifactId} style={styles.itemCard}>
                  <View style={styles.itemTop}>
                    <View style={[styles.kindBadge, styles.kindBadgeIpa]}>
                      <Text style={[styles.kindText, styles.kindTextIpa]}>
                        {kindBadgeLabel('doc', cached.name)}
                      </Text>
                    </View>
                    <View style={styles.itemCopy}>
                      <Text style={styles.itemName} numberOfLines={2}>
                        {cached.name}
                      </Text>
                      <Text style={styles.itemMeta} numberOfLines={1}>
                        {`${t('工作区预览缓存')} · ${formatSize(cached.size)}`}
                      </Text>
                    </View>
                  </View>
                  <View style={styles.actionsRow}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        void previewCachedHiveArtifact(cached.uri, cached.name, cached.artifactId, false)
                          .then(res => {
                            if (!res.canPreview) {
                              return exportCachedHiveArtifact(cached.uri, cached.artifactId, false);
                            }
                            return undefined;
                          })
                          .catch(err => setError(err instanceof Error ? err.message : t('下载或预览失败。')));
                      }}
                      style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.primaryBtnText}>{t('快速预览')}</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        void clearHiveArtifactCache(cached.artifactId)
                          .then(() => loadCache())
                          .then(() => setNotice(t('已删除本地缓存文件。')));
                      }}
                      style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.secondaryBtnText}>{t('删除缓存')}</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
              {filteredItems.map(item => {
              const isBusy = busyId === item.id;
              const isCached = cachedById.has(item.id);
              const isIpa = item.kind === 'ipa';
              const isPreviewable = isPreviewableArtifactKind(item.kind);
              return (
                <View key={item.id} style={styles.itemCard}>
                  <View style={styles.itemTop}>
                    <View style={[styles.kindBadge, (isIpa || isPreviewable) && styles.kindBadgeIpa]}>
                      <Text style={[styles.kindText, (isIpa || isPreviewable) && styles.kindTextIpa]}>
                        {kindBadgeLabel(item.kind, item.name)}
                      </Text>
                    </View>
                    <View style={styles.itemCopy}>
                      <Text style={styles.itemName} numberOfLines={2}>
                        {item.name}
                      </Text>
                      <Text style={styles.itemMeta} numberOfLines={1}>
                        {`${agentDisplayName(item.agentId)} · ${item.project} · ${formatSize(item.size)} · ${formatShortTime(item.createdAt)}`}
                      </Text>
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('清理')}
                      disabled={isBusy}
                      onPress={() => handleDeleteItem(item)}
                      hitSlop={8}
                      style={({ pressed }) => [styles.deleteIconBtn, pressed && styles.pressed]}
                    >
                      <TrashIcon size={14} color={C.text3} />
                    </Pressable>
                  </View>

                  {item.note ? (
                    <Text style={styles.itemNote} numberOfLines={2}>
                      {item.note}
                    </Text>
                  ) : null}

                  <View style={styles.badgesRow}>
                    {item.deliver && !item.installedAt ? (
                      <View style={styles.stateChipPending}>
                        <Text style={styles.stateChipPendingText}>{t('待传手机')}</Text>
                      </View>
                    ) : null}
                    {item.installedAt ? (
                      <View style={styles.stateChipDone}>
                        <Text style={styles.stateChipDoneText}>{t('已使用')}</Text>
                      </View>
                    ) : null}
                    {isCached ? (
                      <View style={styles.stateChipCached}>
                        <Text style={styles.stateChipCachedText}>{t('手机已缓存')}</Text>
                      </View>
                    ) : null}
                  </View>

                  <View style={styles.actionsRow}>
                    {isIpa ? (
                      <>
                        <Pressable
                          accessibilityRole="button"
                          disabled={isBusy}
                          onPress={() => { void handleTrollInstall(item); }}
                          style={({ pressed }) => [styles.primaryBtn, isBusy && styles.disabled, pressed && styles.pressed]}
                        >
                          {isBusy ? (
                            <ActivityIndicator size="small" color={INK.onPaper} />
                          ) : (
                            <Text style={styles.primaryBtnText}>{t('巨魔直链安装')}</Text>
                          )}
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          disabled={isBusy}
                          onPress={() => { void handleDownloadAndExport(item); }}
                          style={({ pressed }) => [styles.secondaryBtn, isBusy && styles.disabled, pressed && styles.pressed]}
                        >
                          <Text style={styles.secondaryBtnText}>{t('下载导出')}</Text>
                        </Pressable>
                      </>
                    ) : isPreviewable ? (
                      <>
                        <Pressable
                          accessibilityRole="button"
                          disabled={isBusy}
                          onPress={() => { void handlePreview(item); }}
                          style={({ pressed }) => [styles.primaryBtn, isBusy && styles.disabled, pressed && styles.pressed]}
                        >
                          {isBusy ? (
                            <ActivityIndicator size="small" color={INK.onPaper} />
                          ) : (
                            <Text style={styles.primaryBtnText}>{t('快速预览')}</Text>
                          )}
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          disabled={isBusy}
                          onPress={() => { void handleDownloadAndExport(item); }}
                          style={({ pressed }) => [styles.secondaryBtn, isBusy && styles.disabled, pressed && styles.pressed]}
                        >
                          <Text style={styles.secondaryBtnText}>{t('导出/分享')}</Text>
                        </Pressable>
                      </>
                    ) : (
                      <Pressable
                        accessibilityRole="button"
                        disabled={isBusy}
                        onPress={() => { void handleDownloadAndExport(item); }}
                        style={({ pressed }) => [styles.primaryBtn, isBusy && styles.disabled, pressed && styles.pressed]}
                      >
                        {isBusy ? (
                          <ActivityIndicator size="small" color={INK.onPaper} />
                        ) : (
                          <Text style={styles.primaryBtnText}>{t('下载并导出')}</Text>
                        )}
                      </Pressable>
                    )}
                  </View>
                </View>
              );
            })}
            </>
          )}
        </ScrollView>

        {/* Bottom host staging cleanup bar */}
        <View style={styles.footer}>
          <Text style={styles.footerText} numberOfLines={1}>
            {t('电脑中转占用：{0}', { '0': formatSize(hostStagingBytes) })}
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={usedCount === 0 || loading}
            onPress={() => { void handleClearHostUsed(); }}
            style={({ pressed }) => [
              styles.smallBtn,
              (usedCount === 0 || loading) && styles.disabled,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.smallBtnText}>
              {t('清理已用中转 ({0})', { '0': String(usedCount) })}
            </Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  root: { flex: 1, backgroundColor: C.bg },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
  },
  headerCopy: { flex: 1, gap: 2 },
  headerTitle: { color: C.text, fontSize: 16, fontWeight: '700' },
  headerSub: { color: C.text3, fontSize: 11 },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { padding: 14, gap: 12, paddingBottom: 28 },
  card: {
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    padding: 12,
    gap: 10,
  },
  cardTopRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cardTitle: { color: C.text, fontSize: 13.5, fontWeight: '600' },
  cardHint: { color: C.text3, fontSize: 11.5, marginTop: 2 },
  smallBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.border,
  },
  smallBtnText: { color: C.text, fontSize: 11.5, fontWeight: '600' },
  toggleRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  togglePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.border,
  },
  togglePillOn: { backgroundColor: C.text, borderColor: C.text },
  toggleText: { color: C.text2, fontSize: 11.5, fontWeight: '500' },
  toggleTextOn: { color: INK.onPaper, fontWeight: '600' },
  segmentRow: {
    flexDirection: 'row',
    borderRadius: 10,
    backgroundColor: C.field,
    padding: 3,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: 8,
    alignItems: 'center',
  },
  segmentBtnActive: { backgroundColor: C.text },
  segmentText: { color: C.text2, fontSize: 12, fontWeight: '600' },
  segmentTextActive: { color: INK.onPaper },
  ghPullBtn: {
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
  },
  ghPullBtnText: { color: C.text, fontSize: 12.5, fontWeight: '600' },
  ghListBox: {
    borderRadius: 10,
    backgroundColor: C.field,
    padding: 10,
    gap: 8,
  },
  ghListHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  ghRepoTitle: { color: C.text2, fontSize: 11.5, fontFamily: MONO, flex: 1 },
  ghSpinner: { paddingVertical: 10 },
  ghRunRow: {
    borderTopWidth: 1,
    borderTopColor: C.hairline,
    paddingTop: 8,
    gap: 6,
  },
  ghRunMeta: { gap: 2 },
  ghRunTitle: { color: C.text, fontSize: 12.5, fontWeight: '600' },
  ghRunSub: { color: C.text3, fontSize: 11, fontFamily: MONO },
  ghArtWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  ghArtBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: C.text,
  },
  ghArtBtnText: { color: INK.onPaper, fontSize: 11.5, fontWeight: '600', maxWidth: 260 },
  errorBox: { padding: 10, borderRadius: 10, backgroundColor: C.field, borderWidth: 1, borderColor: C.red },
  errorText: { color: C.red, fontSize: 12 },
  noticeBox: { padding: 10, borderRadius: 10, backgroundColor: C.field, borderWidth: 1, borderColor: C.green },
  noticeText: { color: C.green, fontSize: 12 },
  filterRow: { flexDirection: 'row', gap: 8 },
  filterTab: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: C.field,
  },
  filterTabActive: { backgroundColor: C.text },
  filterTabText: { color: C.text2, fontSize: 12, fontWeight: '600' },
  filterTabTextActive: { color: INK.onPaper },
  center: { padding: 28, alignItems: 'center' },
  emptyBox: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.hairline,
    backgroundColor: C.field,
    padding: 18,
    gap: 6,
  },
  emptyTitle: { color: C.text, fontSize: 14, fontWeight: '600', textAlign: 'center' },
  emptySub: { color: C.text2, fontSize: 12, lineHeight: 18, textAlign: 'center' },
  itemCard: {
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    padding: 12,
    gap: 8,
  },
  itemTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  kindBadge: {
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 7,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.border,
  },
  kindBadgeIpa: { backgroundColor: C.blue, borderColor: C.blue },
  kindText: { color: C.text2, fontSize: 10, fontWeight: '700', fontFamily: MONO },
  kindTextIpa: { color: '#ffffff' },
  itemCopy: { flex: 1, gap: 2 },
  itemName: { color: C.text, fontSize: 13.5, fontWeight: '600' },
  itemMeta: { color: C.text3, fontSize: 11 },
  itemNote: { color: C.text2, fontSize: 12, lineHeight: 17 },
  deleteIconBtn: { padding: 4 },
  badgesRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  stateChipPending: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, backgroundColor: C.blue },
  stateChipPendingText: { color: '#ffffff', fontSize: 10.5, fontWeight: '600' },
  stateChipDone: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, backgroundColor: C.field },
  stateChipDoneText: { color: C.text2, fontSize: 10.5, fontWeight: '600' },
  stateChipCached: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, backgroundColor: C.green },
  stateChipCachedText: { color: '#ffffff', fontSize: 10.5, fontWeight: '600' },
  actionsRow: { flexDirection: 'row', gap: 8 },
  primaryBtn: {
    flex: 1,
    minHeight: 36,
    borderRadius: 10,
    backgroundColor: C.text,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  primaryBtnText: { color: INK.onPaper, fontSize: 12.5, fontWeight: '700' },
  secondaryBtn: {
    minHeight: 36,
    borderRadius: 10,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  secondaryBtnText: { color: C.text, fontSize: 12.5, fontWeight: '600' },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
    backgroundColor: C.bg,
  },
  footerText: { color: C.text2, fontSize: 11.5, flex: 1 },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
}));
