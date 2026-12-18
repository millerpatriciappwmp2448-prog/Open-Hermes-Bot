import { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { chatProject, type CodexChat, type HostAgentInfo } from '../../codexSupervisor';
import { t } from '../../i18n';
import { themedStyles } from '../../theme';
import {
  CloseIcon,
  GridIcon,
  HiveIcon,
  MonitorIcon,
  RefreshIcon,
  SearchIcon,
  SettingsIcon,
} from '../Icons';

function formatSessionTime(updatedAt?: number): string {
  if (!updatedAt || !Number.isFinite(updatedAt)) return '';
  const d = new Date(updatedAt);
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return `${t('今天')} ${hh}:${mm}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate();
  if (isYesterday) return `${t('昨天')} ${hh}:${mm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

export function HiveDrawer({
  visible,
  onClose,
  agents,
  activeAgentId,
  onSelectAgent,
  sessions,
  selectedSessionId,
  onSelectSession,
  hasMore,
  loadingMore,
  onLoadMore,
  onRefresh,
  loading,
  hostName,
  transportLabel,
  connected,
  onOpenHivePanel,
  onOpenWorkgroups,
  onOpenSettings,
}: {
  visible: boolean;
  onClose: () => void;
  agents: HostAgentInfo[];
  activeAgentId: string;
  onSelectAgent: (agentId: string) => void;
  sessions: CodexChat[];
  selectedSessionId: string;
  onSelectSession: (session: CodexChat) => void;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onRefresh: () => void;
  loading: boolean;
  hostName: string;
  transportLabel: string;
  connected: boolean;
  onOpenHivePanel: () => void;
  onOpenWorkgroups: () => void;
  onOpenSettings: () => void;
}) {
  const { styles, C, INK } = useStyles();
  const [query, setQuery] = useState('');

  const activeAgent = agents.find(item => item.agentId === activeAgentId) || agents[0];

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(item => {
      const proj = chatProject(item).toLowerCase();
      return (
        (item.title || '').toLowerCase().includes(q) ||
        proj.includes(q) ||
        (item.cwd || '').toLowerCase().includes(q)
      );
    });
  }, [sessions, query]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <SafeAreaView style={styles.drawer} edges={['top', 'bottom']}>
          {/* Top header bar */}
          <View style={styles.topRow}>
            <View style={styles.brand}>
              <View style={styles.brandIcon}>
                <HiveIcon size={17} color={INK.onPaper} />
              </View>
              <View>
                <Text style={styles.brandTitle}>{t('蜂巢')}</Text>
                <Text style={styles.brandSub}>
                  {t('{0} 个会话', { '0': String(sessions.length) })}
                </Text>
              </View>
            </View>
            <View style={styles.topActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('刷新')}
                onPress={onRefresh}
                disabled={loading}
                style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
              >
                <RefreshIcon size={15} color={C.text} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  onClose();
                  onOpenWorkgroups();
                }}
                style={({ pressed }) => [styles.groupBtn, pressed && styles.pressed]}
              >
                <Text style={styles.groupBtnText}>{t('拉群协作')}</Text>
              </Pressable>
            </View>
          </View>

          {/* Search pill */}
          <View style={styles.searchWrap}>
            <SearchIcon size={14} color={C.text2} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={t('搜索对话')}
              placeholderTextColor={C.text3}
              style={styles.searchInput}
              returnKeyType="search"
            />
            {query ? (
              <Pressable onPress={() => setQuery('')} hitSlop={8}>
                <CloseIcon size={11} color={C.text2} />
              </Pressable>
            ) : null}
          </View>

          {/* Agent switcher pills */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.agentPillsBar}
            contentContainerStyle={styles.agentPills}
          >
            {agents.map(agent => {
              const selected = agent.agentId === activeAgentId;
              return (
                <Pressable
                  key={agent.agentId}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => onSelectAgent(agent.agentId)}
                  style={({ pressed }) => [
                    styles.agentPill,
                    selected && styles.agentPillActive,
                    pressed && styles.pressed,
                  ]}
                >
                  <View
                    style={[
                      styles.agentDot,
                      { backgroundColor: agent.online ? C.green : C.text3 },
                    ]}
                  />
                  <Text style={[styles.agentPillText, selected && styles.agentPillTextActive]}>
                    {agent.displayName}
                  </Text>
                  {agent.readOnly ? (
                    <Text style={[styles.roTag, selected && styles.roTagActive]}>{t('只读')}</Text>
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>

          {/* Session list */}
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>
              {activeAgent?.readOnly
                ? t('{0} 的历史会话（只读）', { '0': activeAgent.displayName })
                : t('{0} 的历史会话', { '0': activeAgent?.displayName || 'Codex' })}
            </Text>
          </View>

          <ScrollView
            style={styles.listScroll}
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
          >
            {!connected ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>{t('请先连接电脑端服务以浏览 Agent 会话。')}</Text>
              </View>
            ) : filtered.length ? (
              <>
                {filtered.map(item => {
                  const active = item.id === selectedSessionId;
                  const proj = chatProject(item);
                  const when = formatSessionTime(item.updatedAt);
                  const meta = [when, proj].filter(Boolean).join(' · ');
                  const isRunning = item.status?.type === 'active';
                  const needsAttention = item.status?.type === 'needsAttention';
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        onSelectSession(item);
                        onClose();
                      }}
                      style={({ pressed }) => [
                        styles.sessionRow,
                        active && styles.sessionRowActive,
                        pressed && styles.pressed,
                      ]}
                    >
                      <View style={styles.sessionCopy}>
                        <Text
                          style={[styles.sessionTitle, active && styles.sessionTitleActive]}
                          numberOfLines={2}
                        >
                          {item.title || item.id}
                        </Text>
                        {meta ? (
                          <Text style={styles.sessionMeta} numberOfLines={1}>
                            {meta}
                          </Text>
                        ) : null}
                      </View>
                      {isRunning || needsAttention ? (
                        <View
                          style={[
                            styles.statusDot,
                            { backgroundColor: needsAttention ? C.warning : C.green },
                          ]}
                        />
                      ) : null}
                    </Pressable>
                  );
                })}
                {hasMore ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={loadingMore}
                    onPress={onLoadMore}
                    style={({ pressed }) => [styles.moreBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.moreBtnText}>
                      {loadingMore ? t('读取中…') : t('加载更多会话')}
                    </Text>
                  </Pressable>
                ) : null}
              </>
            ) : (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>
                  {loading
                    ? t('正在读取电脑会话…')
                    : query
                      ? t('没有匹配的会话')
                      : t('暂无历史会话')}
                </Text>
              </View>
            )}
          </ScrollView>

          {/* Sticky bottom host status bar */}
          <View style={styles.footer}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                onClose();
                onOpenSettings();
              }}
              style={({ pressed }) => [styles.hostCard, pressed && styles.pressed]}
            >
              <View style={styles.hostIcon}>
                <MonitorIcon size={15} color={C.text} />
              </View>
              <View style={styles.hostCopy}>
                <Text style={styles.hostName} numberOfLines={1}>
                  {hostName || t('电脑端')}
                </Text>
                <View style={styles.hostStateRow}>
                  <View
                    style={[
                      styles.hostDot,
                      { backgroundColor: connected ? C.green : C.text3 },
                    ]}
                  />
                  <Text style={styles.hostStateText} numberOfLines={1}>
                    {connected ? transportLabel : t('未连接')}
                  </Text>
                </View>
              </View>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('蜂巢协作')}
              onPress={() => {
                onClose();
                onOpenHivePanel();
              }}
              style={({ pressed }) => [styles.footerIconBtn, pressed && styles.pressed]}
            >
              <GridIcon size={16} color={C.text} />
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('连接设置')}
              onPress={() => {
                onClose();
                onOpenSettings();
              }}
              style={({ pressed }) => [styles.footerIconBtn, pressed && styles.pressed]}
            >
              <SettingsIcon size={16} color={C.text} />
            </Pressable>
          </View>
        </SafeAreaView>

        <Pressable style={styles.scrimTap} onPress={onClose} accessibilityLabel={t('关闭侧边栏')} />
      </View>
    </Modal>
  );
}

const useStyles = themedStyles(({ C, INK, T }) => ({
  backdrop: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: C.scrim,
  },
  drawer: {
    width: '83%',
    maxWidth: 348,
    backgroundColor: C.sidebar,
    borderRightWidth: 1,
    borderRightColor: C.divider,
    ...T.shadow.sheet,
  },
  scrimTap: {
    flex: 1,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 8,
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  brandIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: C.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: {
    color: C.text,
    fontSize: 15,
    fontWeight: '700',
  },
  brandSub: {
    color: C.text2,
    fontSize: 11,
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  circleBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  groupBtn: {
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 17,
    backgroundColor: C.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  groupBtnText: {
    color: INK.onPaper,
    fontSize: 12,
    fontWeight: '600',
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 14,
    marginBottom: 10,
    paddingHorizontal: 12,
    height: 38,
    borderRadius: 19,
    backgroundColor: C.field,
  },
  searchInput: {
    flex: 1,
    color: C.text,
    fontSize: 13,
    paddingVertical: 0,
  },
  agentPillsBar: {
    maxHeight: 42,
    marginBottom: 8,
  },
  agentPills: {
    paddingHorizontal: 14,
    gap: 8,
    alignItems: 'center',
  },
  agentPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 34,
    paddingHorizontal: 13,
    borderRadius: 17,
    backgroundColor: C.field,
  },
  agentPillActive: {
    backgroundColor: C.paper,
  },
  agentDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  agentPillText: {
    color: C.text,
    fontSize: 12.5,
    fontWeight: '600',
  },
  agentPillTextActive: {
    color: INK.onPaper,
  },
  roTag: {
    color: C.text2,
    fontSize: 10,
    fontWeight: '600',
  },
  roTagActive: {
    color: INK.onPaperQuiet,
  },
  sectionHeader: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 6,
  },
  sectionTitle: {
    color: C.text2,
    fontSize: 11.5,
    fontWeight: '600',
  },
  listScroll: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 10,
    paddingBottom: 16,
    gap: 3,
  },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
  },
  sessionRowActive: {
    backgroundColor: C.active,
  },
  sessionCopy: {
    flex: 1,
    gap: 3,
  },
  sessionTitle: {
    color: C.text,
    fontSize: 13.5,
    fontWeight: '500',
    lineHeight: 19,
  },
  sessionTitleActive: {
    fontWeight: '700',
  },
  sessionMeta: {
    color: C.text2,
    fontSize: 11.5,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  moreBtn: {
    marginTop: 8,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 10,
    backgroundColor: C.field,
  },
  moreBtnText: {
    color: C.text2,
    fontSize: 12,
    fontWeight: '600',
  },
  emptyBox: {
    paddingHorizontal: 16,
    paddingVertical: 28,
    alignItems: 'center',
  },
  emptyText: {
    color: C.text2,
    fontSize: 12.5,
    textAlign: 'center',
    lineHeight: 18,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
    backgroundColor: C.sidebar,
  },
  hostCard: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 14,
    backgroundColor: C.field,
  },
  hostIcon: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: C.cardRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hostCopy: {
    flex: 1,
    gap: 1,
  },
  hostName: {
    color: C.text,
    fontSize: 12.5,
    fontWeight: '600',
  },
  hostStateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  hostDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  hostStateText: {
    color: C.text2,
    fontSize: 11,
  },
  footerIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
}));
