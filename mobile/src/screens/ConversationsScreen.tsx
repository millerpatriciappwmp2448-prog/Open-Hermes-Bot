import { t, useTranslation } from "../i18n";
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, LayoutAnimation, Modal, PanResponder, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import { Bloub } from '../components/Bloub';
import { BotAvatar, GroupAvatar } from '../components/BotAvatar';
import { resolveGroupAvatarMembers } from '../utils/groupAvatar';
import {
  BackIcon,
  ChatsIcon,
  CheckIcon,
  ChevronIcon,
  FolderIcon,
  GridIcon,
  HiveIcon,
  MonitorIcon,
  PinIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  StarIcon,
  TrashIcon,
  UnreadIcon,
} from '../components/Icons';
import { FirstRunBody } from '../components/FirstRun';
import { SwipeRow } from '../components/SwipeRow';
import { ThemeBackdrop } from '../components/ThemeBackdrop';
import { ConfirmBlock } from '../components/UI';
import {
  departmentAccent,
  normalizeDepartmentName,
  readCollapsedSections,
  readDepartments,
  sameDepartmentName,
  writeCollapsedSections,
} from '../departments';
import { NewAgentSheet } from './NewAgentSheet';
import type { Thread } from '../data';
import { previewOf } from '../store/helpers';
import { getAllDrafts, hydrateDrafts, subscribeDrafts } from '../drafts';
import {
  removePersistedSearchThread,
  searchPersistedMessages,
  syncThreadsToSearchIndex,
  type PersistedSearchHit,
} from '../searchIndex';
import { relativeTime } from '../time';
import { useStore } from '../store';
import { useAppNavigation } from '../nav';
import { useHomeTopBar } from '../homeTopBarStore';
import { themedStyles } from '../theme';

type SectionState = Record<string, boolean>; // section name -> collapsed
type WorkspaceFilter = 'all' | 'hermes' | 'cue' | 'muse' | 'group';

/**
 * What a person opens the app on: the bots they keep close, and the
 * conversations that moved. A long press on a row is the way to pin it, to
 * mark it read, or to let it go.
 */
export function ConversationsScreen() {
  const { styles, C, INK, scheme } = useStyles();
  useTranslation();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const navigation = useAppNavigation();
  const { visibleActions: topBarActions } = useHomeTopBar();
  const { bots, threads, messages, botById, togglePin, pinnedOrder = [], reorderPinned, markRead, markUnread, removeThread, updateBot, refresh, reloadNativeBindings } =
    useStore();
  const [refreshing, setRefreshing] = useState(false);
  const [draftsByThread, setDraftsByThread] = useState<Record<string, string>>(() => getAllDrafts());
  const [query, setQuery] = useState('');
  const [ftsHits, setFtsHits] = useState<PersistedSearchHit[]>([]);
  const [workspaceFilter, setWorkspaceFilter] = useState<WorkspaceFilter>('all');
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [creating, setCreating] = useState(false);
  const [menu, setMenu] = useState<Thread | null>(null);
  const [pickingDepartment, setPickingDepartment] = useState(false);
  const [departmentChoices, setDepartmentChoices] = useState<string[]>([]);
  const [assigningDepartment, setAssigningDepartment] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Thread | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [collapsed, setCollapsed] = useState<SectionState>({});
  const [pinEditMode, setPinEditMode] = useState(false);
  const [draggingPinId, setDraggingPinId] = useState<string | null>(null);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const menuAnim = useRef(new Animated.Value(0)).current;
  const pinDragX = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!focused) return;
    setNowSec(Math.floor(Date.now() / 1000));
    const timer = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 30_000);
    return () => clearInterval(timer);
  }, [focused]);

  useEffect(() => {
    if (!menu) {
      menuAnim.setValue(0);
      return;
    }
    menuAnim.setValue(0);
    Animated.spring(menuAnim, {
      toValue: 1,
      useNativeDriver: true,
      speed: 26,
      bounciness: 5,
    }).start();
  }, [menu, menuAnim]);

  useEffect(() => {
    void hydrateDrafts();
  }, []);

  useEffect(() => {
    if (!focused) return;
    setDraftsByThread(getAllDrafts());
    const unsubDrafts = subscribeDrafts(() => setDraftsByThread(getAllDrafts()));
    let active = true;
    void readCollapsedSections().then(saved => {
      if (active) setCollapsed(saved);
    });
    return () => {
      active = false;
      unsubDrafts();
    };
  }, [focused]);

  useEffect(() => {
    if (!menu || menu.kind !== 'bot') return;
    let active = true;
    void readDepartments(bots)
      .then(list => { if (active) setDepartmentChoices(list); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [menu, bots]);

  function openMenu(thread: Thread) {
    if (Haptics.impactAsync && Haptics.ImpactFeedbackStyle?.Light) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    } else {
      void Haptics.selectionAsync?.().catch(() => undefined);
    }
    setMenu(thread);
  }

  function closeMenu() {
    if (deleting || assigningDepartment) return;
    setMenu(null);
    setPickingDepartment(false);
    setConfirmDelete(null);
    setDeleteError('');
  }

  const needle = query.trim().toLowerCase();

  useEffect(() => {
    if (!messages || !threads.length) return;
    const timer = setTimeout(() => {
      void syncThreadsToSearchIndex(threads, messages, botById);
    }, 350);
    return () => clearTimeout(timer);
  }, [threads, messages, botById]);

  useEffect(() => {
    if (!needle) {
      setFtsHits([]);
      return;
    }
    let cancelled = false;
    void searchPersistedMessages(query.trim(), 20).then(rows => {
      if (!cancelled) setFtsHits(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [needle, query]);

  const messageMatches = useMemo(() => {
    if (!needle) return [];
    const hits: Array<{ thread: Thread; messageId: string; from: string; text: string }> = [];
    const seenThreadIds = new Set<string>();
    const threadById = new Map(threads.map(th => [th.id, th]));
    if (messages) {
      for (const thread of threads) {
        const rows = messages[thread.id];
        if (!rows || rows.length === 0) continue;
        for (let idx = rows.length - 1; idx >= 0; idx -= 1) {
          const msg = rows[idx];
          if (msg.notice || !msg.text) continue;
          if (msg.text.toLowerCase().includes(needle)) {
            hits.push({ thread, messageId: msg.id, from: msg.from, text: msg.text.replace(/\s+/g, ' ').trim() });
            seenThreadIds.add(thread.id);
            break;
          }
        }
        if (hits.length >= 15) break;
      }
    }
    for (const row of ftsHits) {
      if (hits.length >= 20) break;
      if (seenThreadIds.has(row.threadId)) continue;
      const thread = threadById.get(row.threadId);
      if (!thread) continue;
      seenThreadIds.add(row.threadId);
      hits.push({
        thread,
        messageId: row.messageId,
        from: row.from,
        text: row.text.replace(/\s+/g, ' ').trim(),
      });
    }
    return hits;
  }, [needle, messages, threads, ftsHits]);

  const threadKindOf = (thread: Thread): Exclude<WorkspaceFilter, 'all'> => {
    if (thread.kind === 'group') return 'group';
    const provider = botById(thread.botId)?.nativeBinding?.provider;
    if (provider === 'cue' || provider === 'muse') return provider;
    return 'hermes';
  };

  const threadBadge = (thread: Thread): { label: string; bg: string; color: string } | null => {
    if (thread.kind === 'group') return { label: t('群组'), bg: C.field, color: INK.quiet };
    const bot = botById(thread.botId);
    if (bot?.nativeBinding?.provider === 'cue') {
      const sameAccountCueCount = bots.filter(
        item => item.nativeBinding?.provider === 'cue' && item.nativeBinding.accountId === bot.nativeBinding!.accountId,
      ).length;
      if (bot.nativeBinding.isPrimary && sameAccountCueCount > 1) {
        return { label: t('Cue · 主'), bg: '#2563eb24', color: '#2563eb' };
      }
      return { label: 'Cue', bg: '#8b5cf622', color: '#9b87f5' };
    }
    if (bot?.nativeBinding?.provider === 'muse') return { label: 'Muse', bg: '#2563eb22', color: '#5796ff' };
    if (bot?.capabilities?.includes('codex-supervisor')) return { label: 'Codex', bg: C.selected, color: C.green };
    if (bot?.permissions?.coordinator) return { label: t('总协调'), bg: '#f59e0b22', color: '#d97706' };
    return null;
  };

  const filterCounts = useMemo(() => {
    const counts: Record<WorkspaceFilter, number> = { all: threads.length, hermes: 0, cue: 0, muse: 0, group: 0 };
    for (const thread of threads) {
      counts[threadKindOf(thread)] += 1;
    }
    return counts;
  }, [threads, bots]);
  const unreadByFilter = useMemo(() => {
    const counts: Record<WorkspaceFilter, number> = { all: 0, hermes: 0, cue: 0, muse: 0, group: 0 };
    for (const thread of threads) {
      if (!thread.unread) continue;
      const inc = Math.max(1, thread.unreadCount || 1);
      counts.all += inc;
      counts[threadKindOf(thread)] += inc;
    }
    return counts;
  }, [threads, bots]);

  const renderUnreadBadge = (thread: Thread, testID: string, pinnedStyle = false) => {
    if (!thread.unread) return null;
    const count = Math.max(1, thread.unreadCount || 1);
    if (count > 1) {
      return (
        <View
          testID={testID}
          style={[styles.unreadCountPill, pinnedStyle && styles.unreadCountPillPinned]}
        >
          <Text style={styles.unreadCountText}>{count > 99 ? '99+' : String(count)}</Text>
        </View>
      );
    }
    return <View testID={testID} style={pinnedStyle ? styles.pinnedUnread : styles.unread} />;
  };

  const showWorkspaceFilters = filterCounts.cue > 0 || filterCounts.muse > 0 || filterCounts.group > 0;
  const visibleThreads = useMemo(
    () => workspaceFilter === 'all' ? threads : threads.filter(thread => threadKindOf(thread) === workspaceFilter),
    [threads, workspaceFilter, bots],
  );

  const activityEpochOf = (thread: Thread): number => {
    const threadEpochRaw = thread.lastActivityAt || 0;
    const threadEpoch = threadEpochRaw > 1e12 ? Math.floor(threadEpochRaw / 1000) : threadEpochRaw;
    const threadMsgs = messages?.[thread.id];
    let msgEpoch = 0;
    if (Array.isArray(threadMsgs) && threadMsgs.length > 0) {
      for (let i = threadMsgs.length - 1; i >= 0; i -= 1) {
        const ts = threadMsgs[i]?.createdAt;
        if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
          msgEpoch = ts > 1e12 ? Math.floor(ts / 1000) : Math.floor(ts);
          break;
        }
      }
    }
    return Math.max(threadEpoch, msgEpoch);
  };

  // A pinned conversation is on the strip above: it is not said twice.
  const unpinned = useMemo(() => {
    const list = visibleThreads.filter((thread) => !thread.pinned);
    return list
      .map((thread, index) => ({ thread, index, epoch: activityEpochOf(thread) }))
      .sort((a, b) => (b.epoch !== a.epoch ? b.epoch - a.epoch : a.index - b.index))
      .map(entry => entry.thread);
  }, [visibleThreads, messages]);
  const recent = useMemo(
    () =>
      needle
        ? unpinned.filter((thread) =>
            `${thread.name} ${thread.preview}`.toLowerCase().includes(needle),
          )
        : unpinned,
    [needle, unpinned],
  );
  const pinnedOrderMap = useMemo(() => {
    const map = new Map<string, number>();
    (pinnedOrder || []).forEach((id, idx) => map.set(id, idx));
    return map;
  }, [pinnedOrder]);
  const allPinnedOrdered = useMemo(() => {
    const all = threads.filter((thread) => thread.pinned);
    if (all.length < 2) return all;
    return [...all].sort((left, right) => {
      const li = pinnedOrderMap.get(left.id);
      const ri = pinnedOrderMap.get(right.id);
      if (li !== undefined && ri !== undefined) return li - ri;
      if (li !== undefined) return -1;
      if (ri !== undefined) return 1;
      return 0;
    });
  }, [threads, pinnedOrderMap]);
  const pinned = useMemo(
    () =>
      visibleThreads
        .filter((thread) => thread.pinned)
        .filter((thread) =>
          needle ? `${thread.name} ${thread.preview}`.toLowerCase().includes(needle) : true,
        )
        .sort((left, right) => {
          const li = pinnedOrderMap.get(left.id);
          const ri = pinnedOrderMap.get(right.id);
          if (li !== undefined && ri !== undefined) return li - ri;
          if (li !== undefined) return -1;
          if (ri !== undefined) return 1;
          return 0;
        }),
    [needle, visibleThreads, pinnedOrderMap],
  );

  useEffect(() => {
    if (pinned.length < 2 && pinEditMode) setPinEditMode(false);
  }, [pinned.length, pinEditMode]);

  function movePinned(threadId: string, delta: number) {
    if (!delta) return;
    const baseIds = allPinnedOrdered.map(row => row.id);
    const currentIndex = baseIds.indexOf(threadId);
    if (currentIndex < 0) return;
    const targetIndex = Math.max(0, Math.min(baseIds.length - 1, currentIndex + delta));
    if (targetIndex === currentIndex) return;
    const nextIds = [...baseIds];
    const [moved] = nextIds.splice(currentIndex, 1);
    nextIds.splice(targetIndex, 0, moved);
    void Haptics.selectionAsync?.().catch(() => undefined);
    if (Platform.OS !== 'web' && LayoutAnimation?.configureNext && LayoutAnimation?.Presets?.easeInEaseOut) {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    }
    void reorderPinned?.(nextIds);
  }

  function makePinPanHandlers(threadId: string, slotWidth: number) {
    if (!pinEditMode || !PanResponder?.create) return {};
    return PanResponder.create({
      onStartShouldSetPanResponder: () => pinEditMode,
      onMoveShouldSetPanResponder: (_evt, gestureState) => pinEditMode && Math.abs(gestureState.dx) > 4,
      onPanResponderGrant: () => {
        setDraggingPinId(threadId);
        pinDragX.setValue(0);
        void Haptics.selectionAsync?.().catch(() => undefined);
      },
      onPanResponderMove: (_evt, gestureState) => {
        pinDragX.setValue(gestureState.dx);
      },
      onPanResponderRelease: (_evt, gestureState) => {
        const steps = Math.round(gestureState.dx / slotWidth);
        pinDragX.setValue(0);
        setDraggingPinId(null);
        if (steps !== 0) movePinned(threadId, steps);
      },
      onPanResponderTerminate: () => {
        pinDragX.setValue(0);
        setDraggingPinId(null);
      },
    }).panHandlers;
  }

  const threadTimeLabel = (thread: Thread) => {
    const epoch = activityEpochOf(thread);
    return epoch ? relativeTime(epoch, nowSec) : thread.time;
  };

  const threadPreviewText = (thread: Thread): string => {
    if (thread.kind !== 'group' || thread.typing) return thread.preview;
    if (messages && Object.prototype.hasOwnProperty.call(messages, thread.id)) {
      const rows = messages[thread.id] || [];
      if (rows.length > 0) return previewOf(rows, thread.preview || t('暂无会话'));
      const initialLocal = t('已创建原生账号群组。');
      if (thread.preview === initialLocal || thread.preview === t('暂无会话')) return thread.preview;
      return t('暂无会话');
    }
    return thread.preview;
  };

  const sectionOf = (thread: Thread): string =>
    normalizeDepartmentName(thread.section || (thread.kind === 'bot' ? botById(thread.botId)?.section : ''));

  // Group recent threads by section
  const sections = useMemo(() => {
    const grouped: Record<string, Thread[]> = {};
    const unsectioned: Thread[] = [];

    for (const thread of recent) {
      const sectionName = sectionOf(thread);
      if (sectionName) {
        if (!grouped[sectionName]) grouped[sectionName] = [];
        grouped[sectionName].push(thread);
      } else {
        unsectioned.push(thread);
      }
    }

    return {
      grouped,
      unsectioned,
      names: Object.keys(grouped).sort((left, right) => left.localeCompare(right)),
    };
  }, [recent, bots]);

  function toggleSection(name: string) {
    void Haptics.selectionAsync().catch(() => undefined);
    if (Platform.OS !== 'web' && LayoutAnimation?.configureNext && LayoutAnimation?.Presets?.easeInEaseOut) {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    }
    setCollapsed(prev => {
      const next = { ...prev, [name]: !prev[name] };
      if (!next[name]) delete next[name];
      void writeCollapsedSections(next);
      return next;
    });
  }

  const primaryBot = useMemo(
    () => bots.find(bot => bot.primary || bot.nativeBinding?.isPrimary) ?? bots[0],
    [bots],
  );

  async function assignMenuDepartment(section: string) {
    if (!menu || menu.kind !== 'bot' || assigningDepartment) return;
    setAssigningDepartment(true);
    try {
      await updateBot(menu.botId, { section });
      setPickingDepartment(false);
      setMenu(null);
    } catch (error) {
      Alert.alert(error instanceof Error ? error.message : t('部门分配失败，请重试。'));
    } finally {
      setAssigningDepartment(false);
    }
  }

  function faceOf(thread: Thread, size = 42) {
    if (thread.kind === 'group') {
      const members = resolveGroupAvatarMembers(thread, bots, botById);
      return <GroupAvatar members={members} size={size} active={thread.typing} ringColor={C.bg} />;
    }
    const bot = botById(thread.botId);
    const effectiveAvatarStyle = bot?.avatarStyle
      || bot?.nativeBinding?.avatarStyle
      || (bot?.nativeBinding?.provider === 'muse' ? 'muse-live' : undefined);
    return (
      <BotAvatar
        shape={bot?.shape}
        color={bot?.color ?? '#8b5cf6'}
        provider={bot?.nativeBinding?.provider}
        accountId={bot?.nativeBinding?.accountId}
        avatarStyle={effectiveAvatarStyle}
        size={size}
        animated={effectiveAvatarStyle === 'muse-live' ? true : undefined}
        active={thread.typing}
        deferCloudResolve
        ringColor={C.bg}
      />
    );
  }

  function open(thread: Thread) {
    if (!thread?.id) return;
    navigation.navigate('Chat', { threadId: thread.id });
  }

  async function changePin(threadId: string) {
    try { await togglePin(threadId); setMenu(null); }
    catch { Alert.alert(t('设置未保存，请重试。')); }
  }

  function toggleSearch() {
    if (Platform.OS !== 'web' && LayoutAnimation?.configureNext && LayoutAnimation?.Presets?.easeInEaseOut) {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    }
    if (searchExpanded && query) {
      setQuery('');
    }
    setSearchExpanded(!searchExpanded);
  }

  async function onPullRefresh() {
    if (refreshing) return;
    setRefreshing(true);
    void Haptics.selectionAsync?.().catch(() => undefined);
    try {
      await Promise.all([
        typeof refresh === 'function' ? refresh().catch(() => undefined) : Promise.resolve(),
        typeof reloadNativeBindings === 'function' ? reloadNativeBindings().catch(() => undefined) : Promise.resolve(),
      ]);
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <ThemeBackdrop />
      <View style={styles.head}>
        <Pressable
          style={({ pressed }) => [styles.round, styles.headerAction, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={t("设置")}
          onPress={() => navigation.navigate('Settings')}
        >
          <Bloub shape="cercle" color={primaryBot?.color ?? '#8b5cf6'} size={24} animated={false} />
        </Pressable>
        <View style={styles.actions}>
          {topBarActions.map(actionId => {
            if (actionId === 'hive') {
              return (
                <Pressable
                  key="hive"
                  style={({ pressed }) => [styles.round, styles.headerAction, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityLabel={t('蜂巢')}
                  onPress={() => navigation.navigate('Hive')}
                >
                  <HiveIcon size={20} color={C.text} />
                </Pressable>
              );
            }
            if (actionId === 'spaces') {
              return (
                <Pressable
                  key="spaces"
                  testID="home-spaces-hub-btn"
                  style={({ pressed }) => [styles.round, styles.headerAction, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityLabel={t('空间中心')}
                  onPress={() => navigation.navigate('MuseSpacesHub')}
                >
                  <GridIcon size={19} color={C.text} />
                </Pressable>
              );
            }
            if (actionId === 'search') {
              return (
                <Pressable
                  key="search"
                  style={({ pressed }) => [styles.round, styles.headerAction, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityLabel={t("搜索")}
                  accessibilityState={{ expanded: searchExpanded }}
                  onPress={toggleSearch}
                >
                  <SearchIcon size={21} color={C.text} />
                </Pressable>
              );
            }
            return (
              <Pressable
                key="add"
                style={({ pressed }) => [styles.round, styles.headerAction, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={t("新建智能体")}
                onPress={() => setCreating(true)}
              >
                <PlusIcon size={26} color={C.text} />
              </Pressable>
            );
          })}
        </View>
      </View>
      {showWorkspaceFilters ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.filterBar}
          contentContainerStyle={styles.filterBarContent}
        >
          {([
            { id: 'all' as const, label: t('全部') },
            { id: 'hermes' as const, label: 'Hermes' },
            { id: 'cue' as const, label: 'Cue' },
            { id: 'muse' as const, label: 'Muse' },
            { id: 'group' as const, label: t('群组') },
          ]).filter(item => item.id === 'all' || filterCounts[item.id] > 0).map(item => {
            const active = workspaceFilter === item.id;
            return (
              <Pressable
                key={item.id}
                testID={`workspace-filter-${item.id}`}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setWorkspaceFilter(item.id)}
                style={[styles.filterPill, active && styles.filterPillActive]}
              >
                {unreadByFilter[item.id] > 0 ? (
                  <View testID={`workspace-filter-unread-${item.id}`} style={styles.filterUnreadDot} />
                ) : null}
                <Text style={[styles.filterPillText, active && styles.filterPillTextActive]}>{item.label}</Text>
                <Text style={[styles.filterPillCount, active && styles.filterPillTextActive]}>{filterCounts[item.id]}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
      {searchExpanded && (
        <View style={styles.searchBox}>
          <View style={styles.search}>
            <SearchIcon />
            <TextInput
              keyboardAppearance={scheme}
              value={query}
              onChangeText={setQuery}
              placeholder={t("搜索智能体")}
              placeholderTextColor={INK.meta}
              style={styles.searchInput}
              autoCorrect={false}
              autoCapitalize="none"
              autoFocus
            />
            {query.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('清除搜索')}
                hitSlop={8}
                onPress={() => setQuery('')}
                style={({ pressed }) => [styles.searchClear, pressed && styles.pressed]}
              >
                <Text style={styles.searchClearText}>×</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      )}

      {bots.length === 0 && threads.length === 0 ? (
        <FirstRunBody
          onCreate={() => setCreating(true)}
          onSetup={() => navigation.navigate('Setup')}
          onOpenCue={() => navigation.navigate('CueAgents', { addAccount: true, loginMethod: 'web' })}
          onOpenMuse={() => navigation.navigate('MuseAgents', { addAccount: true, loginMethod: 'web' })}
          onOpenAccounts={() => navigation.navigate('NativeAccounts')}
        />
      ) : (
        <>
      {pinned.length > 0 ? (
        <View style={styles.pinned}>
          {pinned.length > 1 || pinEditMode ? (
            <View style={styles.sectionLabel}>
              <Text style={styles.sectionText}>
                {pinEditMode ? t('拖动头像或点箭头调整顺序') : `${t('置顶')} · ${pinned.length}`}
              </Text>
              <Pressable
                testID="pinned-reorder-toggle"
                accessibilityRole="button"
                accessibilityLabel={pinEditMode ? t('完成排序') : t('调整置顶顺序')}
                onPress={() => {
                  void Haptics.selectionAsync?.().catch(() => undefined);
                  setPinEditMode(v => !v);
                }}
                style={({ pressed }) => [styles.pinOrderPill, pinEditMode && styles.pinOrderPillActive, pressed && styles.pressed]}
              >
                <Text style={[styles.pinOrderPillText, pinEditMode && styles.pinOrderPillTextActive]}>
                  {pinEditMode ? t('完成') : t('排序')}
                </Text>
              </Pressable>
            </View>
          ) : null}
          {pinned.length <= 3 ? (
            <View style={styles.pinnedShowcase}>
              {pinned.map((thread, idx) => {
                const pinnedBot = thread.kind === 'bot' ? botById(thread.botId) : undefined;
                const isPrimaryBot = Boolean(pinnedBot?.primary || pinnedBot?.nativeBinding?.isPrimary);
                const isDragging = draggingPinId === thread.id;
                return (
                  <Animated.View
                    key={thread.id}
                    {...makePinPanHandlers(thread.id, 96)}
                    style={[
                      styles.pinnedShowcaseItem,
                      pinEditMode && styles.pinnedItemEditing,
                      isDragging && { transform: [{ translateX: pinDragX }, { scale: 1.06 }], zIndex: 5 },
                    ]}
                  >
                    <Pressable
                      style={({ pressed }) => [{ alignItems: 'center', gap: 8, width: '100%' }, pressed && !pinEditMode && styles.pressed]}
                      onPress={() => { if (!pinEditMode) open(thread); }}
                      onLongPress={() => { if (!pinEditMode) openMenu(thread); }}
                      delayLongPress={260}
                    >
                      <View style={[styles.pinnedAvatarRing, thread.typing && styles.pinnedAvatarRingActive, pinEditMode && styles.pinnedAvatarRingEditing]}>
                        {faceOf(thread, 66)}
                        {renderUnreadBadge(thread, `pinned-unread-dot-${thread.id}`, true)}
                        {isPrimaryBot ? (
                          <View style={styles.pinnedStarBadge}>
                            <StarIcon size={9} color="#ffffff" />
                          </View>
                        ) : null}
                      </View>
                      <Text style={[styles.pinnedName, styles.pinnedShowcaseName, (thread.unread || thread.typing) && styles.pinnedNameActive]} numberOfLines={1} ellipsizeMode="tail">
                        {thread.name}
                      </Text>
                    </Pressable>
                    {pinEditMode ? (
                      <View style={styles.pinReorderControls}>
                        <Pressable
                          testID={`pin-move-left-${thread.id}`}
                          accessibilityRole="button"
                          accessibilityLabel={t('左移')}
                          disabled={idx === 0}
                          onPress={() => movePinned(thread.id, -1)}
                          style={[styles.pinArrowBtn, idx === 0 && styles.pinArrowBtnDisabled]}
                        >
                          <Text style={styles.pinArrowText}>‹</Text>
                        </Pressable>
                        <Pressable
                          testID={`pin-move-right-${thread.id}`}
                          accessibilityRole="button"
                          accessibilityLabel={t('右移')}
                          disabled={idx === pinned.length - 1}
                          onPress={() => movePinned(thread.id, 1)}
                          style={[styles.pinArrowBtn, idx === pinned.length - 1 && styles.pinArrowBtnDisabled]}
                        >
                          <Text style={styles.pinArrowText}>›</Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </Animated.View>
                );
              })}
            </View>
          ) : (
            <ScrollView horizontal scrollEnabled={!pinEditMode || draggingPinId === null} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pinnedGrid}>
              {pinned.map((thread, idx) => {
                const pinnedBot = thread.kind === 'bot' ? botById(thread.botId) : undefined;
                const isPrimaryBot = Boolean(pinnedBot?.primary || pinnedBot?.nativeBinding?.isPrimary);
                const isDragging = draggingPinId === thread.id;
                return (
                  <Animated.View
                    key={thread.id}
                    {...makePinPanHandlers(thread.id, 86)}
                    style={[
                      styles.pinnedItem,
                      pinEditMode && styles.pinnedItemEditing,
                      isDragging && { transform: [{ translateX: pinDragX }, { scale: 1.06 }], zIndex: 5 },
                    ]}
                  >
                    <Pressable
                      style={({ pressed }) => [{ alignItems: 'center', gap: 7, width: '100%' }, pressed && !pinEditMode && styles.pressed]}
                      onPress={() => { if (!pinEditMode) open(thread); }}
                      onLongPress={() => { if (!pinEditMode) openMenu(thread); }}
                      delayLongPress={260}
                    >
                      <View style={[styles.pinnedAvatarRing, thread.typing && styles.pinnedAvatarRingActive, pinEditMode && styles.pinnedAvatarRingEditing]}>
                        {faceOf(thread, 56)}
                        {renderUnreadBadge(thread, `pinned-unread-dot-${thread.id}`, true)}
                        {isPrimaryBot ? (
                          <View style={styles.pinnedStarBadge}>
                            <StarIcon size={9} color="#ffffff" />
                          </View>
                        ) : null}
                      </View>
                      <Text style={[styles.pinnedName, (thread.unread || thread.typing) && styles.pinnedNameActive]} numberOfLines={1} ellipsizeMode="tail">
                        {thread.name}
                      </Text>
                    </Pressable>
                    {pinEditMode ? (
                      <View style={styles.pinReorderControls}>
                        <Pressable
                          testID={`pin-move-left-${thread.id}`}
                          accessibilityRole="button"
                          accessibilityLabel={t('左移')}
                          disabled={idx === 0}
                          onPress={() => movePinned(thread.id, -1)}
                          style={[styles.pinArrowBtn, idx === 0 && styles.pinArrowBtnDisabled]}
                        >
                          <Text style={styles.pinArrowText}>‹</Text>
                        </Pressable>
                        <Pressable
                          testID={`pin-move-right-${thread.id}`}
                          accessibilityRole="button"
                          accessibilityLabel={t('右移')}
                          disabled={idx === pinned.length - 1}
                          onPress={() => movePinned(thread.id, 1)}
                          style={[styles.pinArrowBtn, idx === pinned.length - 1 && styles.pinArrowBtnDisabled]}
                        >
                          <Text style={styles.pinArrowText}>›</Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </Animated.View>
                );
              })}
            </ScrollView>
          )}
        </View>
      ) : null}

      <ScrollView
        style={styles.recent}
        contentContainerStyle={styles.recentBody}
        refreshControl={
          RefreshControl ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void onPullRefresh()}
              tintColor={C.text2}
            />
          ) : undefined
        }
      >
        {sections.names.map((sectionName) => {
          const items = sections.grouped[sectionName];
          const isCollapsed = !needle && Boolean(collapsed[sectionName]);
          const accent = departmentAccent(sectionName);
          const hasActivity = items.some(item => item.unread || item.typing);
          return (
            <View key={sectionName} style={styles.section}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: !isCollapsed }}
                accessibilityLabel={sectionName}
                style={({ pressed }) => [styles.sectionHeader, pressed && styles.sectionHeaderPressed]}
                onPress={() => toggleSection(sectionName)}
              >
                <View style={[styles.sectionChevronWrap, !isCollapsed && styles.sectionChevronOpen]}>
                  <ChevronIcon size={11} color={INK.quiet} />
                </View>
                <View style={[styles.sectionDotHalo, { backgroundColor: `${accent}24` }]}>
                  <View style={[styles.sectionDot, { backgroundColor: accent }]} />
                </View>
                <Text numberOfLines={1} style={styles.sectionDeptName}>{sectionName}</Text>
                {isCollapsed ? (
                  <View style={styles.sectionCollapsedRight}>
                    {hasActivity ? <View style={styles.sectionActivityDot} /> : null}
                    <View style={styles.sectionMiniAvatars}>
                      {items.slice(0, 3).map((item, idx) => (
                        <View
                          key={item.id}
                          style={[styles.sectionMiniAvatar, idx > 0 && styles.sectionMiniAvatarOverlap]}
                        >
                          {faceOf(item, 18)}
                        </View>
                      ))}
                    </View>
                  </View>
                ) : null}
                <View style={[styles.sectionCountPill, { backgroundColor: `${accent}1c` }]}>
                  <Text style={[styles.sectionCountPillText, { color: accent }]}>{items.length}</Text>
                </View>
              </Pressable>
              {!isCollapsed && (
                <View style={styles.sectionCard}>
                  {items.map((thread, idx) => (
                    <View key={thread.id}>
                      {idx > 0 ? <View style={styles.threadDivider} /> : null}
                      <SwipeRow
                        left={{
                          label: thread.pinned ? t("取消置顶") : t("置顶"),
                          glyph: '⌖',
                          onPress: () => void changePin(thread.id),
                        }}
                        right={{
                          label: thread.unread ? t("已读") : t("未读"),
                          glyph: thread.unread ? '✓' : '●',
                          onPress: () => (thread.unread ? markRead(thread.id) : markUnread(thread.id)),
                        }}
                      >
                        <Pressable
                          style={({ pressed }) => [styles.thread, styles.threadInCard, pressed && styles.threadPressed]}
                          onPress={() => open(thread)}
                          onLongPress={() => openMenu(thread)}
                          delayLongPress={260}
                        >
                          <View style={styles.avatarWrap}>
                            {faceOf(thread)}
                            {renderUnreadBadge(thread, `thread-unread-dot-${thread.id}`)}
                          </View>
                          <View style={styles.threadCopy}>
                            <View style={styles.threadTop}>
                              <View style={styles.threadTitleGroup}>
                                <Text numberOfLines={1} style={styles.threadTitleText}>
                                  <Text style={[styles.threadName, thread.unread && styles.threadNameUnread]}>{thread.name}</Text>
                                  {thread.tag ? <Text style={styles.threadTag}> {thread.tag}</Text> : null}
                                </Text>
                                {(() => {
                                  const badge = threadBadge(thread);
                                  return badge ? <View style={[styles.platformBadge, { backgroundColor: badge.bg }]}><Text style={[styles.platformBadgeText, { color: badge.color }]}>{badge.label}</Text></View> : null;
                                })()}
                              </View>
                              <Text style={[styles.threadTime, thread.unread && styles.threadTimeUnread]}>{threadTimeLabel(thread)}</Text>
                            </View>
                            <Text
                              style={[
                                styles.threadPreview,
                                thread.unread && styles.threadPreviewUnread,
                                thread.typing && styles.threadPreviewTyping,
                              ]}
                              numberOfLines={2}
                            >
                              {!thread.typing && draftsByThread[thread.id] ? (
                                <>
                                  <Text style={styles.draftBadge}>{t('[草稿] ')}</Text>
                                  {draftsByThread[thread.id].replace(/\s+/g, ' ').trim()}
                                </>
                              ) : threadPreviewText(thread)}
                            </Text>
                          </View>
                        </Pressable>
                      </SwipeRow>
                    </View>
                  ))}
                </View>
              )}
            </View>
          );
        })}

        {sections.unsectioned.length > 0 && (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              {sections.names.length > 0 ? (
                <View style={styles.sectionDotHaloMuted}>
                  <View style={styles.sectionDotMuted} />
                </View>
              ) : null}
              <Text style={[styles.sectionName, sections.names.length > 0 && styles.sectionDeptName]}>
                {t("最近")}
              </Text>
              <View style={styles.sectionCountPill}>
                <Text style={styles.sectionCountPillText}>{sections.unsectioned.length}</Text>
              </View>
            </View>
            <View style={sections.names.length > 0 ? styles.sectionCard : undefined}>
              {sections.unsectioned.map((thread, idx) => (
                <View key={thread.id}>
                  {idx > 0 ? <View style={styles.threadDivider} /> : null}
                  <SwipeRow
                    left={{
                      label: thread.pinned ? t("取消置顶") : t("置顶"),
                      glyph: '⌖',
                      onPress: () => void changePin(thread.id),
                    }}
                    right={{
                      label: thread.unread ? t("已读") : t("未读"),
                      glyph: thread.unread ? '✓' : '●',
                      onPress: () => (thread.unread ? markRead(thread.id) : markUnread(thread.id)),
                    }}
                  >
                    <Pressable
                      style={({ pressed }) => [styles.thread, sections.names.length > 0 && styles.threadInCard, pressed && styles.threadPressed]}
                      onPress={() => open(thread)}
                      onLongPress={() => openMenu(thread)}
                      delayLongPress={260}
                    >
                      <View style={styles.avatarWrap}>
                        {faceOf(thread)}
                        {renderUnreadBadge(thread, `thread-unread-dot-${thread.id}`)}
                      </View>
                      <View style={styles.threadCopy}>
                        <View style={styles.threadTop}>
                          <View style={styles.threadTitleGroup}>
                            <Text numberOfLines={1} style={styles.threadTitleText}>
                              <Text style={[styles.threadName, thread.unread && styles.threadNameUnread]}>{thread.name}</Text>
                              {thread.tag ? <Text style={styles.threadTag}> {thread.tag}</Text> : null}
                            </Text>
                            {(() => {
                              const badge = threadBadge(thread);
                              return badge ? <View style={[styles.platformBadge, { backgroundColor: badge.bg }]}><Text style={[styles.platformBadgeText, { color: badge.color }]}>{badge.label}</Text></View> : null;
                            })()}
                          </View>
                          <Text style={[styles.threadTime, thread.unread && styles.threadTimeUnread]}>{threadTimeLabel(thread)}</Text>
                        </View>
                        <Text
                          style={[
                            styles.threadPreview,
                            thread.unread && styles.threadPreviewUnread,
                            thread.typing && styles.threadPreviewTyping,
                          ]}
                          numberOfLines={2}
                        >
                          {!thread.typing && draftsByThread[thread.id] ? (
                            <>
                              <Text style={styles.draftBadge}>{t('[草稿] ')}</Text>
                              {draftsByThread[thread.id].replace(/\s+/g, ' ').trim()}
                            </>
                          ) : threadPreviewText(thread)}
                        </Text>
                      </View>
                    </Pressable>
                  </SwipeRow>
                </View>
              ))}
            </View>
          </View>
        )}

        {needle && messageMatches.length > 0 ? (
          <View style={styles.section} testID="home-message-search-results">
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionName}>{t('匹配消息')}</Text>
              <View style={styles.sectionCountPill}>
                <Text style={styles.sectionCountPillText}>{messageMatches.length}</Text>
              </View>
            </View>
            <View style={styles.sectionCard}>
              {messageMatches.map((hit, idx) => (
                <View key={`${hit.thread.id}:${hit.messageId}`}>
                  {idx > 0 ? <View style={styles.threadDivider} /> : null}
                  <Pressable
                    style={({ pressed }) => [styles.thread, styles.threadInCard, pressed && styles.threadPressed]}
                    onPress={() => open(hit.thread)}
                    accessibilityRole="button"
                  >
                    <View style={styles.avatarWrap}>{faceOf(hit.thread)}</View>
                    <View style={styles.threadCopy}>
                      <View style={styles.threadTop}>
                        <Text numberOfLines={1} style={styles.threadName}>{hit.thread.name}</Text>
                        <Text style={styles.threadTime}>
                          {hit.from === 'user' ? t('你') : t('智能体')}
                        </Text>
                      </View>
                      <Text style={styles.threadPreview} numberOfLines={2}>
                        {hit.text}
                      </Text>
                    </View>
                  </Pressable>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {recent.length === 0 && messageMatches.length === 0 ? (
          <Text style={styles.none}>
            {needle
              ? t("没有找到匹配的智能体。")
              : threads.length === 0
                ? t("暂无会话，点击加号创建第一个会话。")
                : t("所有会话均已置顶。")}
          </Text>
        ) : null}
      </ScrollView>
        </>
      )}

      <NewAgentSheet
        visible={creating}
        onClose={() => setCreating(false)}
        onReopen={() => setCreating(true)}
        onCreated={async (threadId) => {
          setCreating(false);
          if (threadId.startsWith('linked:')) navigation.navigate('LinkedAccounts', { accountId: threadId });
          else navigation.navigate('Chat', { threadId });
        }}
      />

      {menu ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={closeMenu}
          statusBarTranslucent
        >
        <View style={[styles.contextBackdrop, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={closeMenu}
            accessibilityRole="button"
            accessibilityLabel={t('关闭')}
          />
          {menu ? (
            <Animated.View
              style={[
                styles.contextStage,
                {
                  opacity: menuAnim,
                  transform: [
                    { scale: menuAnim.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
                    { translateY: menuAnim.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) },
                  ],
                },
              ]}
            >
              {confirmDelete ? (
                <View style={styles.contextConfirmCard}>
                  <ConfirmBlock
                    title={menu.kind === 'bot' ? t('清空此会话？') : t("删除 {0}？", {"0": menu.name})}
                    message={t("将删除该会话，智能体及其记忆仍会保留。")}
                    confirmLabel={menu.kind === 'bot' ? t('清空') : t("删除")}
                    busy={deleting} error={deleteError}
                    onCancel={() => { if (!deleting) { setConfirmDelete(null); setDeleteError(''); } }}
                    onConfirm={() => {
                      if (deleting) return;
                      setDeleting(true); setDeleteError('');
                      void removeThread(menu.id).then(() => { void removePersistedSearchThread(menu.id); setConfirmDelete(null); setMenu(null); })
                        .catch(error => setDeleteError(error instanceof Error ? error.message : t('无法删除服务器会话。')))
                        .finally(() => setDeleting(false));
                    }}
                  />
                </View>
              ) : (
                <View style={styles.contextWrap} testID="home-bot-context-menu">
                  {/* Elevated native iOS conversation preview card */}
                  <View style={styles.contextPreviewCard} testID="home-bot-menu-header">
                    <View style={styles.contextPreviewTop}>
                      <View style={styles.menuIdentityAvatar}>{faceOf(menu, 46)}</View>
                      <View style={styles.menuIdentityCopy}>
                        <View style={styles.menuIdentityTitleRow}>
                          <Text style={styles.menuIdentityName} numberOfLines={1}>
                            {menu.name}
                          </Text>
                          {(() => {
                            const badge = threadBadge(menu);
                            return badge ? (
                              <View style={[styles.platformBadge, { backgroundColor: badge.bg }]}>
                                <Text style={[styles.platformBadgeText, { color: badge.color }]}>
                                  {badge.label}
                                </Text>
                              </View>
                            ) : null;
                          })()}
                          {threadTimeLabel(menu) ? <Text style={styles.contextPreviewTime}>{threadTimeLabel(menu)}</Text> : null}
                        </View>
                        <Text style={styles.menuIdentitySub} numberOfLines={1}>
                          {menu.kind === 'group'
                            ? menu.subtitle || t('多智能体群组')
                            : [sectionOf(menu), menu.threadModel].filter(Boolean).join(' · ') || t('一个智能体，一个会话')}
                        </Text>
                      </View>
                    </View>
                    {menu.preview ? (
                      <Text style={styles.contextPreviewSnippet} numberOfLines={2}>
                        {menu.preview}
                      </Text>
                    ) : null}
                  </View>

                  {/* Native iOS .contextMenu popover (label left, monochrome icon right) */}
                  {pickingDepartment && menu.kind === 'bot' ? (
                    <View style={styles.contextPopover} testID="home-bot-dept-picker">
                      <Pressable
                        style={({ pressed }) => [styles.contextRow, pressed && styles.contextRowPressed]}
                        onPress={() => setPickingDepartment(false)}
                        accessibilityRole="button"
                        accessibilityLabel={t('返回')}
                      >
                        <View style={styles.contextBackRow}>
                          <BackIcon size={14} color={C.text} />
                          <Text style={styles.contextBackLabel}>{t('调整部门')}</Text>
                        </View>
                      </Pressable>
                      <View style={styles.contextSectionGap} />
                      {[{ id: '', label: t('未分配部门') }, ...departmentChoices.map(name => ({ id: name, label: name }))].map((choice, idx) => {
                        const currentSection = sectionOf(menu);
                        const selected = choice.id ? sameDepartmentName(currentSection, choice.id) : !currentSection;
                        const accent = choice.id ? departmentAccent(choice.id) : '';
                        return (
                          <View key={choice.id || 'unassigned'}>
                            {idx > 0 ? <View style={styles.contextRowDivider} /> : null}
                            <Pressable
                              disabled={assigningDepartment || selected}
                              accessibilityRole="button"
                              accessibilityState={{ selected }}
                              onPress={() => void assignMenuDepartment(choice.id)}
                              style={({ pressed }) => [styles.contextRow, pressed && !selected && styles.contextRowPressed]}
                            >
                              <View style={styles.contextDeptLeft}>
                                <View
                                  style={[
                                    styles.deptPickerDot,
                                    choice.id
                                      ? { backgroundColor: accent }
                                      : { backgroundColor: INK.quiet, opacity: 0.45 },
                                  ]}
                                />
                                <Text style={[styles.contextRowLabel, selected && styles.deptPickerNameActive]} numberOfLines={1}>
                                  {choice.label}
                                </Text>
                              </View>
                              {selected ? <CheckIcon size={16} color={choice.id ? accent : C.text} /> : null}
                            </Pressable>
                          </View>
                        );
                      })}
                      <View style={styles.contextSectionGap} />
                      <Pressable
                        style={({ pressed }) => [styles.contextRow, pressed && styles.contextRowPressed]}
                        onPress={() => {
                          setPickingDepartment(false);
                          setMenu(null);
                          navigation.navigate('Departments');
                        }}
                        accessibilityRole="button"
                      >
                        <Text style={styles.contextRowLabel}>{t('管理部门…')}</Text>
                        <FolderIcon size={17} color={C.text} />
                      </Pressable>
                    </View>
                  ) : (
                    <View style={styles.contextPopover} testID="home-bot-menu-actions">
                      <Pressable
                        testID="home-bot-action-pin"
                        style={({ pressed }) => [styles.contextRow, pressed && styles.contextRowPressed]}
                        onPress={() => {
                          void Haptics.selectionAsync().catch(() => undefined);
                          void changePin(menu.id);
                        }}
                        accessibilityRole="button"
                      >
                        <Text style={styles.contextRowLabel}>
                          {menu.pinned ? t('取消置顶') : t('置顶')}
                        </Text>
                        <PinIcon size={17} color={menu.pinned ? C.paper : C.text} />
                      </Pressable>

                      {menu.pinned && pinned.length > 1 ? (
                        <>
                          <View style={styles.contextRowDivider} />
                          <Pressable
                            testID="home-bot-action-reorder"
                            style={({ pressed }) => [styles.contextRow, pressed && styles.contextRowPressed]}
                            onPress={() => {
                              void Haptics.selectionAsync().catch(() => undefined);
                              setMenu(null);
                              setPinEditMode(true);
                            }}
                            accessibilityRole="button"
                          >
                            <Text style={styles.contextRowLabel}>{t('调整置顶顺序')}</Text>
                            <ChevronIcon size={17} color={C.text} />
                          </Pressable>
                        </>
                      ) : null}

                      <View style={styles.contextRowDivider} />
                      <Pressable
                        testID="home-bot-action-read"
                        style={({ pressed }) => [styles.contextRow, pressed && styles.contextRowPressed]}
                        onPress={() => {
                          void Haptics.selectionAsync().catch(() => undefined);
                          if (menu.unread) markRead(menu.id);
                          else markUnread(menu.id);
                          setMenu(null);
                        }}
                        accessibilityRole="button"
                      >
                        <Text style={styles.contextRowLabel}>
                          {menu.unread ? t('标为已读') : t('标为未读')}
                        </Text>
                        {menu.unread ? (
                          <CheckIcon size={17} color={C.text} />
                        ) : (
                          <UnreadIcon size={17} color={C.text} />
                        )}
                      </Pressable>

                      {menu.kind === 'bot' ? (
                        <>
                          <View style={styles.contextRowDivider} />
                          <Pressable
                            testID="home-bot-action-department"
                            style={({ pressed }) => [styles.contextRow, pressed && styles.contextRowPressed]}
                            onPress={() => {
                              void Haptics.selectionAsync().catch(() => undefined);
                              setPickingDepartment(true);
                            }}
                            accessibilityRole="button"
                          >
                            <View style={styles.contextLabelCol}>
                              <Text style={styles.contextRowTitle} numberOfLines={1}>{t('调整部门')}</Text>
                              <Text style={styles.contextRowSub} numberOfLines={1}>
                                {sectionOf(menu) || t('未分配部门')}
                              </Text>
                            </View>
                            <FolderIcon size={17} color={C.text} />
                          </Pressable>

                          <View style={styles.contextRowDivider} />
                          <Pressable
                            testID="home-bot-action-settings"
                            style={({ pressed }) => [styles.contextRow, pressed && styles.contextRowPressed]}
                            onPress={() => {
                              const target = menu;
                              void Haptics.selectionAsync().catch(() => undefined);
                              setMenu(null);
                              navigation.navigate('ChatSettings', { threadId: target.id });
                            }}
                            accessibilityRole="button"
                          >
                            <Text style={styles.contextRowLabel}>{t('聊天设置')}</Text>
                            <SettingsIcon size={17} color={C.text} />
                          </Pressable>

                          <View style={styles.contextRowDivider} />
                          <Pressable
                            testID="home-bot-action-computer"
                            style={({ pressed }) => [styles.contextRow, pressed && styles.contextRowPressed]}
                            onPress={() => {
                              const target = menu;
                              void Haptics.selectionAsync().catch(() => undefined);
                              setMenu(null);
                              navigation.navigate('ComputerViewer', { threadId: target.id });
                            }}
                            accessibilityRole="button"
                          >
                            <Text style={styles.contextRowLabel}>{t('远程电脑画面')}</Text>
                            <MonitorIcon size={17} color={C.text} />
                          </Pressable>
                        </>
                      ) : (
                        <>
                          <View style={styles.contextRowDivider} />
                          <Pressable
                            style={({ pressed }) => [styles.contextRow, pressed && styles.contextRowPressed]}
                            onPress={() => {
                              const target = menu;
                              setMenu(null);
                              open(target);
                            }}
                            accessibilityRole="button"
                          >
                            <Text style={styles.contextRowLabel}>{t('进入群聊')}</Text>
                            <ChatsIcon size={17} color={C.text} />
                          </Pressable>
                        </>
                      )}

                      <View style={styles.contextSectionGap} />
                      <View testID="home-bot-menu-danger">
                        <Pressable
                          style={({ pressed }) => [styles.contextRow, pressed && styles.contextRowPressed]}
                          onPress={() => {
                            if (Haptics.notificationAsync && Haptics.NotificationFeedbackType?.Warning) {
                              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
                            } else {
                              void Haptics.selectionAsync?.().catch(() => undefined);
                            }
                            setDeleteError('');
                            setConfirmDelete(menu);
                          }}
                          accessibilityRole="button"
                        >
                          <Text style={styles.contextDangerLabel}>
                            {menu.kind === 'bot' ? t('清除对话') : t('删除')}
                          </Text>
                          <TrashIcon size={17} color={C.red} />
                        </Pressable>
                      </View>
                    </View>
                  )}
                </View>
              )}
            </Animated.View>
          ) : null}
        </View>
      </Modal>
      ) : null}
    </View>
  );
}

const useStyles = themedStyles(({ C, INK, atmosphere }) => ({
  root: { flex: 1, backgroundColor: C.sidebar },
  head: {
    paddingHorizontal: 16,
    paddingBottom: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  title: {
    flexShrink: 1,
    color: C.text,
    fontSize: 17,
    fontWeight: '600',
    letterSpacing: -0.3,
    lineHeight: 23,
  },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  filterBar: { flexGrow: 0, maxHeight: 38, marginBottom: 4 },
  filterBarContent: { paddingHorizontal: 16, gap: 7, alignItems: 'center' },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 6.5,
    borderRadius: 999,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  filterPillActive: {
    backgroundColor: C.paper,
    borderColor: C.paper,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  filterPillText: { color: C.text, fontSize: 11.5, fontWeight: '500' },
  filterPillCount: { color: INK.quiet, fontSize: 10, fontVariant: ['tabular-nums'] },
  filterPillTextActive: { color: INK.onPaper, fontWeight: '700' },
  filterUnreadDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#22c55e',
  },
  threadTitleGroup: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 5, minWidth: 0 },
  threadTitleText: { flexShrink: 1 },
  platformBadge: { paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 99, flexShrink: 0 },
  platformBadgeText: { fontSize: 9.5, fontWeight: '700' },

  round: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: C.hairline,
    borderRadius: 20,
    backgroundColor: C.cardRaised,
  },
  headerAction: {
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.hairline,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    shadowColor: '#0f172a',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  searchBox: { paddingHorizontal: 16, paddingBottom: 4 },
  search: {
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  searchInput: { flex: 1, color: C.text, fontSize: 12.5, padding: 0 },
  searchClear: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.line,
  },
  searchClearText: { color: C.text, fontSize: 13, fontWeight: '600', lineHeight: 15 },

  pinned: { paddingHorizontal: 10, paddingTop: 14, paddingBottom: 16 },
  sectionLabel: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 6,
    paddingBottom: 6,
  },
  sectionText: {
    color: INK.label,
    fontSize: 9.5,
    fontWeight: '600',
    letterSpacing: 0.9,
    textTransform: 'uppercase',
  },
  sectionCount: { color: INK.meta, fontSize: 10, fontVariant: ['tabular-nums'] },
  pinnedShowcase: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-evenly',
    paddingHorizontal: 10,
    gap: 8,
  },
  pinnedShowcaseItem: {
    flex: 1,
    maxWidth: 112,
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  pinnedShowcaseName: { fontSize: 12.5, fontWeight: '500', color: C.text },
  pinnedGrid: { flexDirection: 'row', gap: 14, paddingHorizontal: 8 },
  pinnedItem: { width: 72, flexShrink: 0, alignItems: 'center', gap: 7, paddingVertical: 4 },
  pinnedAvatarRing: {
    padding: 3,
    borderRadius: 99,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  pinnedAvatarRingActive: {
    borderColor: `${C.blue}66`,
    backgroundColor: `${C.blue}10`,
  },
  pinnedAvatarRingEditing: {
    borderColor: `${C.paper}88`,
    backgroundColor: C.field,
  },
  pinnedItemEditing: {
    borderRadius: 14,
    paddingHorizontal: 4,
  },
  pinOrderPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  pinOrderPillActive: {
    backgroundColor: C.paper,
    borderColor: C.paper,
  },
  pinOrderPillText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: C.text,
  },
  pinOrderPillTextActive: {
    color: INK.onPaper,
  },
  pinReorderControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 2,
  },
  pinArrowBtn: {
    width: 24,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.cardRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  pinArrowBtnDisabled: {
    opacity: 0.35,
  },
  pinArrowText: {
    fontSize: 14,
    fontWeight: '700',
    color: C.text,
    lineHeight: 16,
  },
  pinnedUnread: {
    position: 'absolute',
    top: 2,
    right: 2,
    width: 11,
    height: 11,
    borderWidth: 2,
    borderColor: C.sidebar,
    borderRadius: 5.5,
    backgroundColor: '#22c55e',
  },
  pinnedStarBadge: {
    position: 'absolute',
    bottom: 1,
    right: 1,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: C.sidebar,
    backgroundColor: '#f59e0b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.74, transform: [{ scale: 0.96 }] },
  pinnedName: { color: INK.quiet, fontSize: 11, fontWeight: '500', textAlign: 'center' },
  pinnedNameActive: { color: C.text, fontWeight: '600' },

  recent: { flex: 1 },
  section: { marginBottom: 10 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 7,
    gap: 7,
    borderRadius: 10,
  },
  sectionHeaderPressed: { opacity: 0.65, backgroundColor: C.field },
  sectionChevronWrap: {
    width: 14,
    height: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionChevronOpen: { transform: [{ rotate: '90deg' }] },
  sectionDotHalo: {
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionDot: { width: 7, height: 7, borderRadius: 3.5 },
  sectionDotHaloMuted: {
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
  },
  sectionDotMuted: { width: 6, height: 6, borderRadius: 3, backgroundColor: INK.quiet, opacity: 0.55 },
  sectionName: {
    flex: 1,
    color: INK.quiet,
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.3,
  },
  sectionDeptName: {
    flex: 1,
    color: C.text,
    fontSize: 12.5,
    fontWeight: '600',
    letterSpacing: -0.1,
  },
  sectionCollapsedRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sectionActivityDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: '#22c55e' },
  sectionMiniAvatars: { flexDirection: 'row', alignItems: 'center' },
  sectionMiniAvatar: { borderRadius: 99 },
  sectionMiniAvatarOverlap: { marginLeft: -5 },
  sectionCountPill: {
    minWidth: 22,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
  },
  sectionCountPillText: {
    color: INK.quiet,
    fontSize: 10.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  sectionCard: {
    marginTop: 2,
    borderRadius: 16,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: atmosphere ? 1 : StyleSheet.hairlineWidth,
    borderColor: atmosphere ? atmosphere.glassBorder : C.hairline,
    overflow: 'hidden',
    shadowColor: '#0f172a',
    shadowOpacity: atmosphere ? 0.08 : 0.04,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  deptPickerRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  deptPickerDot: { width: 8, height: 8, borderRadius: 4 },
  deptPickerName: { flex: 1, color: C.text, fontSize: 13.5, fontWeight: '500' },
  deptPickerNameActive: { fontWeight: '700' },
  recentBody: { paddingHorizontal: 10, paddingTop: 6, paddingBottom: 28 },
  thread: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12.5,
    paddingHorizontal: 10,
    borderRadius: 14,
  },
  threadInCard: { borderRadius: 0, paddingHorizontal: 12 },
  threadPressed: { backgroundColor: C.field },
  threadDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 64,
    marginRight: 10,
    backgroundColor: C.hairline,
  },
  avatarWrap: { width: 42, height: 42 },
  unread: {
    position: 'absolute',
    top: -1,
    right: -1,
    width: 10,
    height: 10,
    borderWidth: 2,
    borderColor: C.sidebar,
    borderRadius: 5,
    backgroundColor: '#22c55e',
  },
  unreadCountPill: {
    position: 'absolute',
    top: -4,
    right: -5,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: C.sidebar,
    backgroundColor: '#22c55e',
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadCountPillPinned: {
    top: 0,
    right: -1,
  },
  unreadCountText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    lineHeight: 12,
  },
  threadCopy: { flex: 1, gap: 3 },
  threadTop: { flexDirection: 'row', alignItems: 'baseline', gap: 7 },
  threadName: { flex: 1, color: INK.title, fontSize: 15, fontWeight: '600', letterSpacing: -0.22 },
  threadNameUnread: { fontWeight: '700', color: C.text },
  threadTag: { color: INK.meta, fontSize: 11.5, fontWeight: '400', letterSpacing: -0.1 },
  threadTime: { color: INK.meta, fontSize: 11, fontVariant: ['tabular-nums'] },
  threadTimeUnread: { color: '#16a34a', fontWeight: '600' },
  threadPreview: { color: INK.quiet, fontSize: 13, lineHeight: 18 },
  threadPreviewUnread: { color: C.text, opacity: 0.82 },
  threadPreviewTyping: { color: C.blue, fontWeight: '500' },
  draftBadge: { color: C.red, fontWeight: '600' },
  none: { color: INK.quiet, fontSize: 12, padding: 12 },

  contextBackdrop: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 18,
    backgroundColor: C.scrim,
  },
  contextStage: {
    width: '100%',
    alignItems: 'center',
  },
  contextWrap: {
    width: '100%',
    maxWidth: 360,
    alignItems: 'flex-start',
    gap: 10,
  },
  contextConfirmCard: {
    width: '100%',
    maxWidth: 340,
    borderRadius: 18,
    backgroundColor: C.cardRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.hairline,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.24,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
  contextPreviewCard: {
    width: '100%',
    borderRadius: 20,
    backgroundColor: C.cardRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.hairline,
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 8,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  contextPreviewTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  contextPreviewTime: {
    marginLeft: 'auto',
    fontSize: 11.5,
    color: INK.meta,
    fontVariant: ['tabular-nums'],
  },
  contextPreviewSnippet: {
    fontSize: 13.5,
    lineHeight: 19,
    color: C.text2,
    paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.hairline,
  },
  menuIdentityAvatar: {
    width: 46,
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuIdentityCopy: { flex: 1, minWidth: 0, gap: 2 },
  menuIdentityTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  menuIdentityName: {
    fontSize: 16,
    fontWeight: '700',
    color: C.text,
    letterSpacing: -0.25,
    flexShrink: 1,
  },
  menuIdentitySub: { fontSize: 12, color: INK.quiet },
  contextPopover: {
    width: 262,
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.hairline,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.24,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
  contextRow: {
    minHeight: 45,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  contextRowPressed: { backgroundColor: C.hover },
  contextRowLabel: {
    flex: 1,
    fontSize: 16,
    fontWeight: '400',
    color: C.text,
    letterSpacing: -0.2,
  },
  contextRowTitle: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '400',
    color: C.text,
    letterSpacing: -0.2,
  },
  contextLabelCol: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
    gap: 2,
  },
  contextRowSub: {
    fontSize: 12,
    lineHeight: 16,
    color: INK.quiet,
  },
  contextDangerLabel: {
    flex: 1,
    fontSize: 16,
    fontWeight: '400',
    color: C.red,
    letterSpacing: -0.2,
  },
  contextBackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  contextBackLabel: {
    fontSize: 15.5,
    fontWeight: '600',
    color: C.text,
  },
  contextDeptLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  contextRowDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: C.hairline,
  },
  contextSectionGap: {
    height: 7,
    backgroundColor: C.field,
  },
}));
