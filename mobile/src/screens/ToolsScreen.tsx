import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { BotAvatar } from '../components/BotAvatar';
import { CheckIcon, PlusIcon, SearchIcon, TrashIcon } from '../components/Icons';
import { Page } from '../components/Page';
import { Card, Field, Hint, PrimaryButton, SectionLabel } from '../components/UI';
import type { BridgeMcpServer, BridgeToolCatalog } from '../api';
import { t, useTranslation } from '../i18n';
import type { RootStackParamList } from '../nav';
import { useStore } from '../store';
import { themedStyles } from '../theme';

type Props = NativeStackScreenProps<RootStackParamList, 'Tools'>;
type ToolFilter = 'all' | 'mcp' | 'skills' | 'templates';

type McpTemplate = {
  id: string;
  name: string;
  label: string;
  color: string;
  transport: 'http' | 'stdio';
  url?: string;
  command?: string;
  args?: string[];
  description: string;
};

const FEATURED_TEMPLATES: McpTemplate[] = [
  {
    id: 'fetch',
    name: 'fetch',
    label: 'Web Fetch',
    color: '#0ea5e9',
    transport: 'stdio',
    command: 'uvx',
    args: ['mcp-server-fetch'],
    description: '抓取网页正文并转换为 Markdown，供智能体阅读。',
  },
  {
    id: 'github',
    name: 'github',
    label: 'GitHub',
    color: '#111315',
    transport: 'http',
    url: 'https://api.githubcopilot.com/mcp/',
    description: '检索仓库、PR、Issue 与代码提交记录。',
  },
  {
    id: 'filesystem',
    name: 'filesystem',
    label: 'Filesystem',
    color: '#10b981',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', '/workspace'],
    description: '安全读写指定目录中的本地文件与文档。',
  },
  {
    id: 'notion',
    name: 'notion',
    label: 'Notion',
    color: '#6366f1',
    transport: 'http',
    url: 'https://mcp.notion.com/mcp',
    description: '搜索、阅读并更新团队 Notion 知识库与页面。',
  },
  {
    id: 'calendar',
    name: 'google_calendar',
    label: 'Google Calendar',
    color: '#2563eb',
    transport: 'http',
    url: 'https://mcp.example.com/google-calendar',
    description: '查询日程安排、创建会议并提醒待办事项。',
  },
  {
    id: 'slack',
    name: 'slack',
    label: 'Slack',
    color: '#ec4899',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-slack'],
    description: '读取频道消息、汇总动态并发送协作通知。',
  },
];

export function ToolsScreen({ route }: Props) {
  useTranslation();
  const { styles, C, INK, scheme } = useStyles();
  const { bots, connection, loadBotTools, saveBotMcpServer, deleteBotMcpServer } = useStore();
  const hermesBots = useMemo(() => bots.filter(bot => !bot.nativeBinding), [bots]);
  const initialBotId = route.params?.botId || hermesBots.find(b => b.primary)?.id || hermesBots[0]?.id || '';
  const [selectedBotId, setSelectedBotId] = useState(initialBotId);
  const [catalog, setCatalog] = useState<BridgeToolCatalog | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ToolFilter>('all');

  // Add/edit custom MCP form
  const [composerOpen, setComposerOpen] = useState(false);
  const [mcpName, setMcpName] = useState('');
  const [transport, setTransport] = useState<'http' | 'stdio'>('http');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpCommand, setMcpCommand] = useState('');
  const [mcpArgs, setMcpArgs] = useState('');
  const [mcpDesc, setMcpDesc] = useState('');

  useEffect(() => {
    if (route.params?.botId) setSelectedBotId(route.params.botId);
    else if (!selectedBotId && hermesBots[0]?.id) setSelectedBotId(hermesBots[0].id);
  }, [hermesBots, route.params?.botId, selectedBotId]);

  const online = connection.status === 'connected';

  const refresh = useCallback(async () => {
    if (!selectedBotId || !online) {
      setCatalog(null);
      return;
    }
    setLoading(true);
    setError('');
    try {
      setCatalog(await loadBotTools(selectedBotId));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t('无法读取工具与技能列表。'));
    } finally {
      setLoading(false);
    }
  }, [loadBotTools, online, selectedBotId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const needle = query.trim().toLowerCase();
  const mcpServers = useMemo(() => {
    const rows = catalog?.mcpServers || [];
    if (!needle) return rows;
    return rows.filter(row =>
      `${row.name} ${row.target} ${row.description || ''}`.toLowerCase().includes(needle),
    );
  }, [catalog?.mcpServers, needle]);

  const skills = useMemo(() => {
    const rows = catalog?.skills || [];
    if (!needle) return rows;
    return rows.filter(row =>
      `${row.name} ${row.id} ${row.description}`.toLowerCase().includes(needle),
    );
  }, [catalog?.skills, needle]);

  const templates = useMemo(() => {
    if (!needle) return FEATURED_TEMPLATES;
    return FEATURED_TEMPLATES.filter(item =>
      `${item.label} ${item.name} ${item.description}`.toLowerCase().includes(needle),
    );
  }, [needle]);

  const installedNames = useMemo(
    () => new Set((catalog?.mcpServers || []).map(item => item.name.toLowerCase())),
    [catalog?.mcpServers],
  );

  function openTemplate(template: McpTemplate) {
    setMcpName(template.name);
    setTransport(template.transport);
    setMcpUrl(template.url || '');
    setMcpCommand(template.command || '');
    setMcpArgs((template.args || []).join(' '));
    setMcpDesc(t(template.description));
    setComposerOpen(true);
    setError('');
  }

  function openServerForEdit(server: BridgeMcpServer) {
    if (server.managed) return;
    setMcpName(server.name);
    setTransport(server.transport);
    setMcpUrl(server.url || '');
    setMcpCommand(server.command || '');
    setMcpArgs((server.args || []).join(' '));
    setMcpDesc(server.description || '');
    setComposerOpen(true);
    setError('');
  }

  async function toggleMcp(server: BridgeMcpServer) {
    if (busy || !selectedBotId || server.managed) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setBusy(true);
    setError('');
    try {
      setCatalog(await saveBotMcpServer(selectedBotId, server.name, { enabled: !server.enabled }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t('无法更新 MCP 服务状态。'));
    } finally {
      setBusy(false);
    }
  }

  async function submitMcp() {
    if (busy || !selectedBotId) return;
    const cleanName = mcpName.trim();
    if (!cleanName) return;
    setBusy(true);
    setError('');
    try {
      const spec = transport === 'http'
        ? { enabled: true, url: mcpUrl.trim(), description: mcpDesc.trim() }
        : {
            enabled: true,
            command: mcpCommand.trim(),
            args: mcpArgs.trim() ? mcpArgs.trim().split(/\s+/) : [],
            description: mcpDesc.trim(),
          };
      setCatalog(await saveBotMcpServer(selectedBotId, cleanName, spec));
      setComposerOpen(false);
      setMcpName('');
      setMcpUrl('');
      setMcpCommand('');
      setMcpArgs('');
      setMcpDesc('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t('保存 MCP 服务失败，请重试。'));
    } finally {
      setBusy(false);
    }
  }

  function confirmDelete(server: BridgeMcpServer) {
    if (busy || server.managed || !selectedBotId) return;
    Alert.alert(
      t('移除 MCP 服务'),
      t('确定从该智能体移除 {0} 吗？', { '0': server.name }),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('删除'),
          style: 'destructive',
          onPress: () => {
            setBusy(true);
            setError('');
            void deleteBotMcpServer(selectedBotId, server.name)
              .then(setCatalog)
              .catch(failure => setError(failure instanceof Error ? failure.message : t('移除 MCP 服务失败。')))
              .finally(() => setBusy(false));
          },
        },
      ],
    );
  }

  const enabledMcpCount = (catalog?.mcpServers || []).filter(item => item.enabled).length;
  const canSaveComposer = Boolean(
    mcpName.trim() && (transport === 'http' ? mcpUrl.trim() : mcpCommand.trim()),
  );

  return (
    <Page title={t('工具与插件')}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
        {hermesBots.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.botTabs}>
            {hermesBots.map(bot => {
              const active = bot.id === selectedBotId;
              return (
                <Pressable
                  key={bot.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setSelectedBotId(bot.id)}
                  style={[styles.botTab, active && styles.botTabActive]}
                >
                  <BotAvatar shape={bot.shape} color={bot.color} size={20} animated={false} ringColor={C.bg} />
                  <Text style={[styles.botTabText, active && styles.botTabTextActive]}>{bot.name}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        <View style={styles.searchBar}>
          <SearchIcon size={15} color={INK.quiet} />
          <TextInput
            keyboardAppearance={scheme}
            value={query}
            onChangeText={setQuery}
            placeholder={t('搜索工具、MCP 或技能')}
            placeholderTextColor={INK.meta}
            style={styles.searchInput}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {online ? (
            <Pressable
              disabled={loading}
              accessibilityRole="button"
              accessibilityLabel={t('刷新')}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                void refresh();
              }}
              style={({ pressed }) => [styles.addCircle, pressed && styles.pressed, loading && { opacity: 0.45 }]}
            >
              <Text style={styles.refreshGlyph}>↻</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('添加 MCP 服务')}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              setComposerOpen(open => !open);
              setError('');
            }}
            style={({ pressed }) => [styles.addCircle, pressed && styles.pressed]}
          >
            <PlusIcon size={15} color={C.text} />
          </Pressable>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
          {([
            { id: 'all' as const, label: t('全部') },
            { id: 'mcp' as const, label: `${t('MCP 服务')} ${catalog ? enabledMcpCount : 0}` },
            { id: 'skills' as const, label: `${t('技能 Skills')} ${catalog?.skills.length ?? 0}` },
            { id: 'templates' as const, label: t('推荐集成') },
          ]).map(tab => {
            const active = filter === tab.id;
            return (
              <Pressable
                key={tab.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setFilter(tab.id)}
                style={[styles.filterPill, active && styles.filterPillActive]}
              >
                <Text style={[styles.filterPillText, active && styles.filterPillTextActive]}>{tab.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {!online ? (
          <View style={styles.noticeCard}>
            <Text style={styles.noticeTitle}>{t('连接 Hermes 服务器后管理真实工具')}</Text>
            <Text style={styles.noticeCopy}>
              {t('当前未连接服务器。配对桥接服务后可查看每个智能体已挂载的 MCP 服务与本地 Skills，并一键开关或新增。')}
            </Text>
          </View>
        ) : null}

        {composerOpen ? (
          <Card>
            <View style={styles.composer}>
              <View style={styles.composerTop}>
                <Text style={styles.composerTitle}>{t('添加 / 更新 MCP 服务')}</Text>
                <Pressable onPress={() => setComposerOpen(false)} accessibilityRole="button">
                  <Text style={styles.cancelText}>{t('取消')}</Text>
                </Pressable>
              </View>
              <Field
                label={t('服务名称')}
                value={mcpName}
                onChange={setMcpName}
                placeholder="github / fetch / notion"
                editable={!busy}
              />
              <View style={styles.transportRow}>
                {(['http', 'stdio'] as const).map(kind => (
                  <Pressable
                    key={kind}
                    accessibilityRole="button"
                    accessibilityState={{ selected: transport === kind }}
                    onPress={() => setTransport(kind)}
                    style={[styles.transportPill, transport === kind && styles.transportPillActive]}
                  >
                    <Text style={[styles.transportText, transport === kind && styles.transportTextActive]}>
                      {kind === 'http' ? 'HTTP / SSE URL' : t('STDIO 命令')}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {transport === 'http' ? (
                <Field
                  label={t('服务 URL')}
                  value={mcpUrl}
                  onChange={setMcpUrl}
                  placeholder="https://mcp.example.com/sse"
                  editable={!busy}
                />
              ) : (
                <>
                  <Field
                    label={t('启动命令')}
                    value={mcpCommand}
                    onChange={setMcpCommand}
                    placeholder="npx / uvx / python3"
                    editable={!busy}
                  />
                  <Field
                    label={t('命令参数（空格分隔）')}
                    value={mcpArgs}
                    onChange={setMcpArgs}
                    placeholder="-y @modelcontextprotocol/server-filesystem /workspace"
                    editable={!busy}
                  />
                </>
              )}
              <Field
                label={t('备注说明（可选）')}
                value={mcpDesc}
                onChange={setMcpDesc}
                placeholder={t('例如：读取项目文件与文档')}
                editable={!busy}
              />
              <PrimaryButton
                label={busy ? t('正在保存…') : t('保存 MCP 服务')}
                disabled={busy || !online || !canSaveComposer}
                onPress={() => void submitMcp()}
              />
            </View>
          </Card>
        ) : null}

        {error ? (
          <View style={styles.errorBanner}>
            <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        {loading ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator size="small" color={C.blue} />
            <Text style={styles.loadingText}>{t('正在读取智能体工具配置…')}</Text>
          </View>
        ) : null}

        {(filter === 'all' || filter === 'mcp') && online ? (
          <>
            <SectionLabel>{t('已配置 MCP 服务')}</SectionLabel>
            {mcpServers.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyText}>{t('该智能体暂未配置 MCP 服务，可从下方推荐集成一键添加。')}</Text>
              </View>
            ) : (
              <Card>
                {mcpServers.map((server, idx) => (
                  <View key={server.name} style={[styles.toolRow, idx > 0 && styles.toolRowDivider]}>
                    <View style={[styles.toolBadge, { backgroundColor: server.enabled ? `${C.green}18` : C.field }]}>
                      <Text style={[styles.toolBadgeLetter, { color: server.enabled ? C.green : INK.quiet }]}>
                        {server.name.slice(0, 1).toUpperCase()}
                      </Text>
                    </View>
                    <Pressable
                      disabled={server.managed}
                      onPress={() => openServerForEdit(server)}
                      style={({ pressed }) => [styles.toolCopy, !server.managed && pressed && styles.pressed]}
                    >
                      <View style={styles.toolTitleRow}>
                        <Text numberOfLines={1} style={styles.toolName}>{server.name}</Text>
                        <View style={styles.metaChip}>
                          <Text style={styles.metaChipText}>
                            {server.managed ? t('系统托管') : server.transport.toUpperCase()}
                          </Text>
                        </View>
                      </View>
                      <Text numberOfLines={2} style={styles.toolDesc}>
                        {server.description || server.target || t('MCP 工具服务')}
                      </Text>
                    </Pressable>
                    <View style={styles.toolActions}>
                      <Pressable
                        disabled={busy || server.managed}
                        accessibilityRole="button"
                        accessibilityLabel={`${server.name} ${server.enabled ? t('已启用') : t('已停用')}`}
                        onPress={() => void toggleMcp(server)}
                        style={({ pressed }) => [
                          styles.statusBtn,
                          server.enabled && styles.statusBtnOn,
                          pressed && styles.pressed,
                          server.managed && { opacity: 0.65 },
                        ]}
                      >
                        {server.enabled ? <CheckIcon size={11} color={C.green} /> : null}
                        <Text style={[styles.statusBtnText, server.enabled && styles.statusBtnTextOn]}>
                          {server.enabled ? t('已启用') : t('启用')}
                        </Text>
                      </Pressable>
                      {!server.managed ? (
                        <Pressable
                          disabled={busy}
                          accessibilityRole="button"
                          accessibilityLabel={`${t('删除')} ${server.name}`}
                          onPress={() => confirmDelete(server)}
                          style={({ pressed }) => [styles.deleteIconBtn, pressed && styles.pressed]}
                        >
                          <TrashIcon size={13} color={C.red} />
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                ))}
              </Card>
            )}
          </>
        ) : null}

        {(filter === 'all' || filter === 'skills') && online ? (
          <>
            <SectionLabel>{t('已安装技能 Skills')}</SectionLabel>
            {skills.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyText}>{t('主机 ~/.hermes/skills 暂未发现已安装技能。')}</Text>
              </View>
            ) : (
              <Card>
                {skills.map((skill, idx) => (
                  <View key={skill.id} style={[styles.toolRow, idx > 0 && styles.toolRowDivider]}>
                    <View style={[styles.toolBadge, { backgroundColor: `${C.blue}16` }]}>
                      <Text style={[styles.toolBadgeLetter, { color: C.blue }]}>
                        {skill.name.slice(0, 1).toUpperCase()}
                      </Text>
                    </View>
                    <View style={styles.toolCopy}>
                      <View style={styles.toolTitleRow}>
                        <Text numberOfLines={1} style={styles.toolName}>{skill.name}</Text>
                        <View style={styles.metaChip}>
                          <Text style={styles.metaChipText}>
                            {skill.scope === 'profile' ? t('专属') : t('全局')}
                          </Text>
                        </View>
                      </View>
                      <Text numberOfLines={2} style={styles.toolDesc}>
                        {skill.description || skill.id}
                      </Text>
                    </View>
                    <View style={[styles.statusBtn, styles.statusBtnOn]}>
                      <CheckIcon size={11} color={C.green} />
                      <Text style={[styles.statusBtnText, styles.statusBtnTextOn]}>{t('就绪')}</Text>
                    </View>
                  </View>
                ))}
              </Card>
            )}
          </>
        ) : null}

        {filter === 'all' || filter === 'templates' ? (
          <>
            <SectionLabel>{t('推荐工具集成')}</SectionLabel>
            <Card>
              {templates.map((template, idx) => {
                const added = installedNames.has(template.name.toLowerCase());
                return (
                  <View key={template.id} style={[styles.toolRow, idx > 0 && styles.toolRowDivider]}>
                    <View style={[styles.toolBadge, { backgroundColor: `${template.color}1c` }]}>
                      <Text style={[styles.toolBadgeLetter, { color: template.color }]}>
                        {template.label.slice(0, 1)}
                      </Text>
                    </View>
                    <View style={styles.toolCopy}>
                      <Text numberOfLines={1} style={styles.toolName}>{template.label}</Text>
                      <Text numberOfLines={2} style={styles.toolDesc}>{t(template.description)}</Text>
                    </View>
                    <Pressable
                      disabled={busy}
                      accessibilityRole="button"
                      accessibilityLabel={`${added ? t('已添加') : t('添加')} ${template.label}`}
                      onPress={() => openTemplate(template)}
                      style={({ pressed }) => [
                        styles.statusBtn,
                        added && styles.statusBtnOn,
                        pressed && styles.pressed,
                      ]}
                    >
                      {added ? <CheckIcon size={11} color={C.green} /> : null}
                      <Text style={[styles.statusBtnText, added && styles.statusBtnTextOn]}>
                        {added ? t('已添加') : t('添加')}
                      </Text>
                    </Pressable>
                  </View>
                );
              })}
            </Card>
          </>
        ) : null}

        <Hint>{t('新增或切换 MCP 服务后，Hermes 会在该智能体的下一次对话中加载最新工具。')}</Hint>
      </ScrollView>
      </KeyboardAvoidingView>
    </Page>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  body: { padding: 16, paddingBottom: 36, gap: 10 },
  botTabs: { gap: 8, paddingBottom: 2 },
  botTab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.line,
  },
  botTabActive: { backgroundColor: C.paper, borderColor: C.paper },
  botTabText: { color: C.text, fontSize: 12, fontWeight: '600' },
  botTabTextActive: { color: INK.onPaper },

  searchBar: {
    height: 42,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 12,
    paddingRight: 5,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  searchInput: { flex: 1, color: C.text, fontSize: 13.5, padding: 0 },
  addCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
  },
  refreshGlyph: { color: C.text, fontSize: 15, fontWeight: '600' },
  filterRow: { gap: 7 },
  filterPill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  filterPillActive: { backgroundColor: C.paper, borderColor: C.paper },
  filterPillText: { color: C.text2, fontSize: 11.5, fontWeight: '600' },
  filterPillTextActive: { color: INK.onPaper },

  noticeCard: {
    borderRadius: 14,
    padding: 13,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    gap: 4,
  },
  noticeTitle: { color: C.text, fontSize: 13.5, fontWeight: '700' },
  noticeCopy: { color: INK.quiet, fontSize: 12, lineHeight: 17.5 },

  composer: { padding: 12, gap: 10 },
  composerTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  composerTitle: { color: C.text, fontSize: 14, fontWeight: '700' },
  cancelText: { color: INK.quiet, fontSize: 12.5, fontWeight: '600' },
  transportRow: { flexDirection: 'row', gap: 8 },
  transportPill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
    alignItems: 'center',
  },
  transportPillActive: { backgroundColor: `${C.blue}18`, borderColor: C.blue },
  transportText: { color: INK.quiet, fontSize: 12, fontWeight: '600' },
  transportTextActive: { color: C.blue },

  errorBanner: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    backgroundColor: `${C.red}14`,
    borderWidth: 1,
    borderColor: `${C.red}44`,
  },
  errorText: { color: C.red, fontSize: 12, lineHeight: 17 },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  loadingText: { color: INK.quiet, fontSize: 12 },
  emptyCard: {
    borderRadius: 14,
    padding: 14,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.line,
  },
  emptyText: { color: INK.quiet, fontSize: 12, lineHeight: 18 },

  toolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  toolRowDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.hairline,
  },
  toolBadge: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolBadgeLetter: { fontSize: 16, fontWeight: '800' },
  toolCopy: { flex: 1, minWidth: 0, gap: 2 },
  toolTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  toolName: { color: C.text, fontSize: 14, fontWeight: '600', flexShrink: 1 },
  metaChip: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 99,
    backgroundColor: C.field,
  },
  metaChipText: { color: INK.quiet, fontSize: 9.5, fontWeight: '700' },
  toolDesc: { color: INK.quiet, fontSize: 11.5, lineHeight: 16 },
  toolActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  statusBtnOn: {
    backgroundColor: `${C.green}16`,
    borderColor: `${C.green}44`,
  },
  statusBtnText: { color: C.text, fontSize: 12, fontWeight: '600' },
  statusBtnTextOn: { color: C.green },
  deleteIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: `${C.red}12`,
  },
  pressed: { opacity: 0.72 },
}));
