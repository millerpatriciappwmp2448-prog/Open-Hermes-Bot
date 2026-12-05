import { t, useTranslation } from "../i18n";
import { useEffect, useMemo, useState } from 'react';
import { Alert, LayoutAnimation, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import { Bloub, BloubGroup } from '../components/Bloub';
import { BotAvatar } from '../components/BotAvatar';
import {
  BackIcon,
  ChatsIcon,
  CheckIcon,
  ChevronIcon,
  CloseIcon,
  FolderIcon,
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
import { Sheet } from '../components/Sheet';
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
import { useStore } from '../store';
import { useAppNavigation } from '../nav';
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
  const { bots, threads, messages, botById, togglePin, markRead, markUnread, removeThread, updateBot } =
    useStore();
  const [query, setQuery] = useState('');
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

  useEffect(() => {
    if (!focused) return;
    let active = true;
    void readCollapsedSections().then(saved => {
      if (active) setCollapsed(saved);
    });
    return () => { active = false; };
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

  const messageMatches = useMemo(() => {
    if (!needle || !messages) return [];
    const hits: Array<{ thread: Thread; messageId: string; from: string; text: string }> = [];
    for (const thread of threads) {
      const rows = messages[thread.id];
      if (!rows || rows.length === 0) continue;
      for (let idx = rows.length - 1; idx >= 0; idx -= 1) {
        const msg = rows[idx];
        if (msg.notice || !msg.text) continue;
        if (msg.text.toLowerCase().includes(needle)) {
          hits.push({ thread, messageId: msg.id, from: msg.from, text: msg.text.replace(/\s+/g, ' ').trim() });
          break;
        }
      }
      if (hits.length >= 15) break;
    }
    return hits;
  }, [needle, messages, threads]);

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
    return null;
  };

  const filterCounts = useMemo(() => {
    const counts: Record<WorkspaceFilter, number> = { all: threads.length, hermes: 0, cue: 0, muse: 0, group: 0 };
    for (const thread of threads) {
      counts[threadKindOf(thread)] += 1;
    }
    return counts;
  }, [threads, bots]);

  const showWorkspaceFilters = filterCounts.cue > 0 || filterCounts.muse > 0 || filterCounts.group > 0;
  const visibleThreads = useMemo(
    () => workspaceFilter === 'all' ? threads : threads.filter(thread => threadKindOf(thread) === workspaceFilter),
    [threads, workspaceFilter, bots],
  );

  // A pinned conversation is on the strip above: it is not said twice.
  const unpinned = useMemo(() => visibleThreads.filter((thread) => !thread.pinned), [visibleThreads]);
  const recent = useMemo(
    () =>
      needle
        ? unpinned.filter((thread) =>
            `${thread.name} ${thread.preview}`.toLowerCase().includes(needle),
          )
        : unpinned,
    [needle, unpinned],
  );
  const pinned = useMemo(
    () =>
      visibleThreads
        .filter((thread) => thread.pinned)
        .filter((thread) =>
          needle ? `${thread.name} ${thread.preview}`.toLowerCase().includes(needle) : true,
        ),
    [needle, visibleThreads],
  );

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
      const members = (thread.members ?? [])
        .map((id) => botById(id))
        .filter(Boolean)
        .map((bot) => ({ shape: bot!.shape, color: bot!.color }));
      members.push(...(thread.nativeMembers || []).map(member => ({ shape: member.avatarShape || 'cercle' as const, color: member.avatarColor || '#8b5cf6' })));
      return <BloubGroup members={members} size={size} active={thread.typing} />;
    }
    const bot = botById(thread.botId);
    return (
      <BotAvatar
        shape={bot?.shape}
        color={bot?.color ?? '#8b5cf6'}
        provider={bot?.nativeBinding?.provider}
        avatarStyle={bot?.avatarStyle || bot?.nativeBinding?.avatarStyle}
        size={size}
        active={thread.typing}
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

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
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
          <Pressable
            style={({ pressed }) => [styles.round, styles.headerAction, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={t("搜索")}
            accessibilityState={{ expanded: searchExpanded }}
            onPress={toggleSearch}
          >
            <SearchIcon size={21} color={C.text} />
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.round, styles.headerAction, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={t("新建智能体")}
            onPress={() => setCreating(true)}
          >
            <PlusIcon size={26} color={C.text} />
          </Pressable>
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
          {pinned.length <= 3 ? (
            <View style={styles.pinnedShowcase}>
              {pinned.map((thread) => {
                const pinnedBot = thread.kind === 'bot' ? botById(thread.botId) : undefined;
                const isPrimaryBot = Boolean(pinnedBot?.primary || pinnedBot?.nativeBinding?.isPrimary);
                return (
                  <Pressable
                    key={thread.id}
                    style={({ pressed }) => [styles.pinnedShowcaseItem, pressed && styles.pressed]}
                    onPress={() => open(thread)}
                    onLongPress={() => openMenu(thread)}
                    delayLongPress={260}
                  >
                    <View style={[styles.pinnedAvatarRing, thread.typing && styles.pinnedAvatarRingActive]}>
                      {faceOf(thread, 66)}
                      {thread.unread ? <View style={styles.pinnedUnread} /> : null}
                      {isPrimaryBot ? (
                        <View style={styles.pinnedStarBadge}>
                          <StarIcon size={9} color="#ffffff" />
                        </View>
                      ) : null}
                    </View>
                    <Text style={[styles.pinnedName, styles.pinnedShowcaseName, (thread.unread || thread.typing) && styles.pinnedNameActive]} numberOfLines={1}>
                      {thread.kind === 'group' ? thread.name : thread.name.split(' ')[0]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pinnedGrid}>
              {pinned.map((thread) => {
                const pinnedBot = thread.kind === 'bot' ? botById(thread.botId) : undefined;
                const isPrimaryBot = Boolean(pinnedBot?.primary || pinnedBot?.nativeBinding?.isPrimary);
                return (
                  <Pressable
                    key={thread.id}
                    style={({ pressed }) => [styles.pinnedItem, pressed && styles.pressed]}
                    onPress={() => open(thread)}
                    onLongPress={() => openMenu(thread)}
                    delayLongPress={260}
                  >
                    <View style={[styles.pinnedAvatarRing, thread.typing && styles.pinnedAvatarRingActive]}>
                      {faceOf(thread, 56)}
                      {thread.unread ? <View style={styles.pinnedUnread} /> : null}
                      {isPrimaryBot ? (
                        <View style={styles.pinnedStarBadge}>
                          <StarIcon size={9} color="#ffffff" />
                        </View>
                      ) : null}
                    </View>
                    <Text style={[styles.pinnedName, (thread.unread || thread.typing) && styles.pinnedNameActive]} numberOfLines={1}>
                      {thread.kind === 'group' ? thread.name : thread.name.split(' ')[0]}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
        </View>
      ) : null}

      <ScrollView style={styles.recent} contentContainerStyle={styles.recentBody}>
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
                            {thread.unread ? <View style={styles.unread} /> : null}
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
                              <Text style={[styles.threadTime, thread.unread && styles.threadTimeUnread]}>{thread.time}</Text>
                            </View>
                            <Text
                              style={[
                                styles.threadPreview,
                                thread.unread && styles.threadPreviewUnread,
                                thread.typing && styles.threadPreviewTyping,
                              ]}
                              numberOfLines={2}
                            >
                              {thread.preview}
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
                        {thread.unread ? <View style={styles.unread} /> : null}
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
                          <Text style={[styles.threadTime, thread.unread && styles.threadTimeUnread]}>{thread.time}</Text>
                        </View>
                        <Text
                          style={[
                            styles.threadPreview,
                            thread.unread && styles.threadPreviewUnread,
                            thread.typing && styles.threadPreviewTyping,
                          ]}
                          numberOfLines={2}
                        >
                          {thread.preview}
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

      <Sheet
        visible={menu !== null}
        onClose={closeMenu}
      >
        {menu && confirmDelete ? (
          <ConfirmBlock
            title={menu.kind === 'bot' ? t('清空此会话？') : t("删除 {0}？", {"0": menu.name})}
            message={t("将删除该会话，智能体及其记忆仍会保留。")}
            confirmLabel={menu.kind === 'bot' ? t('清空') : t("删除")}
            busy={deleting} error={deleteError}
            onCancel={() => { if (!deleting) { setConfirmDelete(null); setDeleteError(''); } }}
            onConfirm={() => {
              if (deleting) return;
              setDeleting(true); setDeleteError('');
              void removeThread(menu.id).then(() => { setConfirmDelete(null); setMenu(null); })
                .catch(error => setDeleteError(error instanceof Error ? error.message : t('无法删除服务器会话。')))
                .finally(() => setDeleting(false));
            }}
          />
        ) : menu && pickingDepartment && menu.kind === 'bot' ? (
          <View style={styles.menuSheetWrap} testID="home-bot-dept-picker">
            <View style={styles.deptSheetHeader}>
              <Pressable
                style={({ pressed }) => [styles.menuCloseBtn, pressed && styles.pressed]}
                onPress={() => setPickingDepartment(false)}
                accessibilityRole="button"
                accessibilityLabel={t('返回')}
              >
                <BackIcon size={15} color={C.text} />
              </Pressable>
              <View style={styles.deptSheetCopy}>
                <Text style={styles.deptSheetTitle}>{t('调整部门')}</Text>
                <Text style={styles.menuIdentitySub} numberOfLines={1}>{menu.name}</Text>
              </View>
              <Pressable
                style={({ pressed }) => [styles.menuCloseBtn, pressed && styles.pressed]}
                onPress={closeMenu}
                accessibilityRole="button"
                accessibilityLabel={t('关闭')}
              >
                <CloseIcon size={12} color={INK.quiet} />
              </Pressable>
            </View>
            <View style={styles.menuActionCard}>
              {[{ id: '', label: t('未分配部门') }, ...departmentChoices.map(name => ({ id: name, label: name }))].map((choice, idx) => {
                const currentSection = sectionOf(menu);
                const selected = choice.id ? sameDepartmentName(currentSection, choice.id) : !currentSection;
                const accent = choice.id ? departmentAccent(choice.id) : '';
                return (
                  <View key={choice.id || 'unassigned'}>
                    {idx > 0 ? <View style={styles.menuLine} /> : null}
                    <Pressable
                      disabled={assigningDepartment || selected}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => void assignMenuDepartment(choice.id)}
                      style={({ pressed }) => [styles.deptPickerRow, pressed && !selected && styles.threadPressed]}
                    >
                      <View
                        style={[
                          styles.deptPickerDot,
                          choice.id
                            ? { backgroundColor: accent }
                            : { backgroundColor: INK.quiet, opacity: 0.45 },
                        ]}
                      />
                      <Text style={[styles.deptPickerName, selected && styles.deptPickerNameActive]}>
                        {choice.label}
                      </Text>
                      {selected ? <CheckIcon size={15} color={choice.id ? accent : C.text} /> : null}
                    </Pressable>
                  </View>
                );
              })}
              <View style={styles.menuLine} />
              <Pressable
                style={({ pressed }) => [styles.menuActionRow, pressed && styles.threadPressed]}
                onPress={() => {
                  setPickingDepartment(false);
                  setMenu(null);
                  navigation.navigate('Departments');
                }}
                accessibilityRole="button"
              >
                <View style={styles.menuIconBadge}>
                  <FolderIcon size={15} color={C.text} />
                </View>
                <Text style={styles.menuActionLabel}>{t('管理部门…')}</Text>
                <ChevronIcon size={13} color={INK.meta} />
              </Pressable>
            </View>
          </View>
        ) : menu ? (
          <View style={styles.menuSheetWrap} testID="home-bot-context-menu">
            {/* Identity Header */}
            <View style={styles.menuIdentityHeader} testID="home-bot-menu-header">
              <View style={styles.menuIdentityAvatar}>{faceOf(menu, 48)}</View>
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
                </View>
                <Text style={styles.menuIdentitySub} numberOfLines={1}>
                  {menu.kind === 'group'
                    ? menu.subtitle || t('多智能体群组')
                    : [
                        sectionOf(menu),
                        menu.threadModel,
                      ].filter(Boolean).join(' · ') || t('一个智能体，一个会话')}
                </Text>
              </View>
              <Pressable
                style={({ pressed }) => [styles.menuCloseBtn, pressed && styles.pressed]}
                onPress={closeMenu}
                accessibilityRole="button"
                accessibilityLabel={t('关闭')}
              >
                <CloseIcon size={12} color={INK.quiet} />
              </Pressable>
            </View>

            {/* 3-Column Quick Action Pill Bar */}
            <View style={styles.quickActionBar} testID="home-bot-quick-actions">
              <Pressable
                style={({ pressed }) => [
                  styles.quickActionTile,
                  menu.pinned && styles.quickActionTileActive,
                  pressed && styles.pressed,
                ]}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  void changePin(menu.id);
                }}
                accessibilityRole="button"
              >
                <PinIcon size={18} color={menu.pinned ? C.paper : C.text} />
                <Text
                  style={[styles.quickActionLabel, menu.pinned && styles.quickActionLabelActive]}
                  numberOfLines={1}
                >
                  {menu.pinned ? t('取消置顶') : t('置顶')}
                </Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.quickActionTile,
                  menu.unread && styles.quickActionTileActive,
                  pressed && styles.pressed,
                ]}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  if (menu.unread) markRead(menu.id);
                  else markUnread(menu.id);
                  setMenu(null);
                }}
                accessibilityRole="button"
              >
                {menu.unread ? (
                  <CheckIcon size={18} color={C.paper} />
                ) : (
                  <UnreadIcon size={18} color={C.text} />
                )}
                <Text
                  style={[styles.quickActionLabel, menu.unread && styles.quickActionLabelActive]}
                  numberOfLines={1}
                >
                  {menu.unread ? t('标为已读') : t('标为未读')}
                </Text>
              </Pressable>

              {menu.kind === 'bot' ? (
                <Pressable
                  style={({ pressed }) => [styles.quickActionTile, pressed && styles.pressed]}
                  onPress={() => {
                    const target = menu;
                    void Haptics.selectionAsync().catch(() => undefined);
                    setMenu(null);
                    navigation.navigate('ChatSettings', { threadId: target.id });
                  }}
                  accessibilityRole="button"
                >
                  <SettingsIcon size={18} color={C.text} />
                  <Text style={styles.quickActionLabel} numberOfLines={1}>
                    {t('设置')}
                  </Text>
                </Pressable>
              ) : (
                <Pressable
                  style={({ pressed }) => [styles.quickActionTile, pressed && styles.pressed]}
                  onPress={() => {
                    const target = menu;
                    void Haptics.selectionAsync().catch(() => undefined);
                    setMenu(null);
                    open(target);
                  }}
                  accessibilityRole="button"
                >
                  <ChatsIcon size={18} color={C.text} />
                  <Text style={styles.quickActionLabel} numberOfLines={1}>
                    {t('打开')}
                  </Text>
                </Pressable>
              )}
            </View>

            {/* Grouped Secondary Actions */}
            <View style={styles.menuActionCard} testID="home-bot-menu-actions">
              <Pressable
                style={({ pressed }) => [styles.menuActionRow, pressed && styles.threadPressed]}
                onPress={() => {
                  const target = menu;
                  setMenu(null);
                  open(target);
                }}
                accessibilityRole="button"
              >
                <View style={styles.menuIconBadge}>
                  <ChatsIcon size={15} color={C.text} />
                </View>
                <Text style={styles.menuActionLabel}>
                  {menu.kind === 'group' ? t('进入群聊') : t('进入对话')}
                </Text>
                <ChevronIcon size={13} color={INK.meta} />
              </Pressable>

              {menu.kind === 'bot' ? (
                <>
                  <View style={styles.menuActionDivider} />
                  <Pressable
                    style={({ pressed }) => [styles.menuActionRow, pressed && styles.threadPressed]}
                    onPress={() => setPickingDepartment(true)}
                    accessibilityRole="button"
                  >
                    <View style={styles.menuIconBadge}>
                      <FolderIcon size={15} color={C.text} />
                    </View>
                    <Text style={styles.menuActionLabel}>{t('调整部门')}</Text>
                    <View style={styles.menuDeptValue}>
                      {sectionOf(menu) ? (
                        <View
                          style={[
                            styles.menuDeptDot,
                            { backgroundColor: departmentAccent(sectionOf(menu)) },
                          ]}
                        />
                      ) : null}
                      <Text style={styles.menuActionValue} numberOfLines={1}>
                        {sectionOf(menu) || t('未分配部门')}
                      </Text>
                    </View>
                    <ChevronIcon size={13} color={INK.meta} />
                  </Pressable>

                  <View style={styles.menuActionDivider} />
                  <Pressable
                    style={({ pressed }) => [styles.menuActionRow, pressed && styles.threadPressed]}
                    onPress={() => {
                      const target = menu;
                      setMenu(null);
                      navigation.navigate('ComputerViewer', { threadId: target.id });
                    }}
                    accessibilityRole="button"
                  >
                    <View style={styles.menuIconBadge}>
                      <MonitorIcon size={15} color={C.text} />
                    </View>
                    <Text style={styles.menuActionLabel}>{t('远程电脑画面')}</Text>
                    <ChevronIcon size={13} color={INK.meta} />
                  </Pressable>
                </>
              ) : null}
            </View>

            {/* Isolated Red Danger Card */}
            <View style={styles.menuDangerCard} testID="home-bot-menu-danger">
              <Pressable
                style={({ pressed }) => [styles.menuActionRow, pressed && styles.threadPressed]}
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
                <View style={styles.menuDangerBadge}>
                  <TrashIcon size={15} color={C.red} />
                </View>
                <Text style={styles.menuDangerLabel}>
                  {menu.kind === 'bot' ? t('清除对话') : t('删除')}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </Sheet>
    </View>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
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
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  filterPillActive: { backgroundColor: C.paper, borderColor: C.paper },
  filterPillText: { color: C.text, fontSize: 11.5, fontWeight: '500' },
  filterPillCount: { color: INK.quiet, fontSize: 10 },
  filterPillTextActive: { color: INK.onPaper, fontWeight: '700' },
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
    borderColor: C.hairline,
    backgroundColor: C.cardRaised,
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
    gap: 7,
    paddingHorizontal: 11,
    borderRadius: 12,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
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
    color: INK.quiet,
    fontSize: 9,
    fontWeight: '600',
    letterSpacing: 1.1,
    textTransform: 'uppercase',
  },
  sectionCount: { color: INK.quiet, fontSize: 10 },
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
  pinnedUnread: {
    position: 'absolute',
    top: 2,
    right: 2,
    width: 10,
    height: 10,
    borderWidth: 2,
    borderColor: C.sidebar,
    borderRadius: 5,
    backgroundColor: C.blue,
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
  pressed: { opacity: 0.6 },
  pinnedName: { color: INK.quiet, fontSize: 10.5, fontWeight: '500', textAlign: 'center' },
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
  sectionActivityDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: C.blue },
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
    borderRadius: 14,
    backgroundColor: C.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
    overflow: 'hidden',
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
    width: 9,
    height: 9,
    borderWidth: 2,
    borderColor: C.sidebar,
    borderRadius: 6,
    backgroundColor: C.blue,
  },
  threadCopy: { flex: 1, gap: 3 },
  threadTop: { flexDirection: 'row', alignItems: 'baseline', gap: 7 },
  threadName: { flex: 1, color: INK.title, fontSize: 15, fontWeight: '600', letterSpacing: -0.22 },
  threadNameUnread: { fontWeight: '700', color: C.text },
  threadTag: { color: INK.meta, fontSize: 11.5, fontWeight: '400', letterSpacing: -0.1 },
  threadTime: { color: INK.meta, fontSize: 11 },
  threadTimeUnread: { color: C.blue, fontWeight: '600' },
  threadPreview: { color: INK.quiet, fontSize: 13, lineHeight: 18 },
  threadPreviewUnread: { color: C.text, opacity: 0.82 },
  threadPreviewTyping: { color: C.blue, fontWeight: '500' },
  none: { color: INK.quiet, fontSize: 12, padding: 12 },

  menuBody: { paddingTop: 14, paddingHorizontal: 12 },
  menuCard: { borderRadius: 13, backgroundColor: C.cardRaised, overflow: 'hidden' },
  menuLine: { height: 1, backgroundColor: C.hairline },
  menuSheetWrap: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 10 },
  menuIdentityHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingBottom: 14,
  },
  menuIdentityAvatar: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuIdentityCopy: { flex: 1, minWidth: 0, gap: 3 },
  menuIdentityTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  menuIdentityName: {
    fontSize: 17,
    fontWeight: '700',
    color: C.text,
    letterSpacing: -0.3,
    flexShrink: 1,
  },
  menuIdentitySub: { fontSize: 12.5, color: INK.quiet },
  menuCloseBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: C.hover,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deptSheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingBottom: 14,
  },
  deptSheetCopy: { flex: 1, minWidth: 0, gap: 1 },
  deptSheetTitle: { fontSize: 16.5, fontWeight: '700', color: C.text, letterSpacing: -0.2 },
  quickActionBar: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  quickActionTile: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 13,
    paddingHorizontal: 8,
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  quickActionTileActive: {
    borderColor: C.paper,
    backgroundColor: C.hover,
  },
  quickActionLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: C.text,
  },
  quickActionLabelActive: {
    color: C.paper,
  },
  menuActionCard: {
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    overflow: 'hidden',
  },
  menuDangerCard: {
    marginTop: 10,
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    overflow: 'hidden',
  },
  menuActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  menuIconBadge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: C.hover,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuDangerBadge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: 'rgba(229, 72, 77, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuActionLabel: {
    flex: 1,
    fontSize: 15.5,
    fontWeight: '500',
    color: C.text,
  },
  menuDangerLabel: {
    flex: 1,
    fontSize: 15.5,
    fontWeight: '600',
    color: C.red,
  },
  menuActionDivider: {
    height: 1,
    marginLeft: 58,
    backgroundColor: C.hairline,
  },
  menuDeptValue: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: 130,
  },
  menuDeptDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  menuActionValue: {
    fontSize: 13,
    color: INK.quiet,
  },
}));
