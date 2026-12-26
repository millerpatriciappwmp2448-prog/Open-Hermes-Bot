import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import type {
  CodexChat,
  CodexFileChange,
  CodexToolStep,
  HivePermissionMode,
  HostAgentInfo,
} from '../../codexSupervisor';
import { t } from '../../i18n';
import { themedStyles } from '../../theme';
import { CloseIcon } from '../Icons';
import { FileChangesCard } from './FileChangesCard';
import { AgentBrandBadge, hivePermissionLabel, hiveStatusColors } from './HiveVisuals';

export function SessionOverviewModal({
  visible,
  onClose,
  agent,
  session,
  hostName,
  model,
  permissionMode,
  workspacePath,
  turnStatus,
  messageCount,
  tools,
  fileChanges,
  onOpenDiff,
  onRefresh,
  onNewChat,
}: {
  visible: boolean;
  onClose: () => void;
  agent: HostAgentInfo;
  session: CodexChat | null;
  hostName: string;
  model: string;
  permissionMode: HivePermissionMode;
  workspacePath: string;
  turnStatus: string | null;
  messageCount: number;
  tools: CodexToolStep[];
  fileChanges: CodexFileChange[];
  onOpenDiff: (changes: CodexFileChange[], index?: number) => void;
  onRefresh?: () => void;
  onNewChat?: () => void;
}) {
  const { styles, C, scheme } = useStyles();
  const statusPalette = hiveStatusColors(scheme);
  const running = turnStatus === 'inProgress' || session?.status?.type === 'active';
  const resolvedCwd = session?.cwd || workspacePath || t('主机默认目录');

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.scrimWrap}>
        <Pressable style={styles.scrimTap} onPress={onClose} accessibilityLabel={t('关闭')} />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <AgentBrandBadge agentId={agent.agentId} size={32} />
              <View style={styles.headerCopy}>
                <Text style={styles.title} numberOfLines={1}>
                  {session?.title || t('新对话')}
                </Text>
                <Text style={styles.sub} numberOfLines={1}>
                  {agent.displayName} · {hostName || t('电脑端')} · {running ? t('执行中') : t('空闲')}
                </Text>
              </View>
            </View>
            <View style={styles.headerActions}>
              {onRefresh ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={onRefresh}
                  style={({ pressed }) => [styles.actionPillBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.actionPillText}>{t('刷新')}</Text>
                </Pressable>
              ) : null}
              {onNewChat ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    onClose();
                    onNewChat();
                  }}
                  style={({ pressed }) => [styles.actionPillBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.actionPillText}>{t('新对话')}</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('关闭')}
                onPress={onClose}
                style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
              >
                <CloseIcon size={13} color={C.text} />
              </Pressable>
            </View>
          </View>

          <ScrollView contentContainerStyle={styles.body}>
            {/* Progress & Context Summary Card */}
            <Text style={styles.sectionTitle}>{t('进度与环境')}</Text>
            <View style={styles.card}>
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>{t('当前状态')}</Text>
                <View
                  style={[
                    styles.statusPill,
                    { backgroundColor: running ? statusPalette.busySoft : statusPalette.onlineSoft },
                  ]}
                >
                  <View style={[styles.dot, { backgroundColor: running ? statusPalette.busy : statusPalette.online }]} />
                  <Text style={[styles.statusText, { color: running ? statusPalette.busy : statusPalette.onlineText }]}>
                    {running ? t('正在执行') : t('已就绪')}
                  </Text>
                </View>
              </View>
              <View style={[styles.metaRow, styles.divider]}>
                <Text style={styles.metaLabel}>{t('模型')}</Text>
                <Text style={styles.metaValue} numberOfLines={1}>
                  {model === 'default' ? t('默认模型') : model}
                </Text>
              </View>
              <View style={[styles.metaRow, styles.divider]}>
                <Text style={styles.metaLabel}>{t('权限模式')}</Text>
                <Text style={styles.metaValue}>{hivePermissionLabel(permissionMode)}</Text>
              </View>
              <View style={[styles.metaRow, styles.divider]}>
                <Text style={styles.metaLabel}>{t('工作目录')}</Text>
                <Text style={styles.metaValue} numberOfLines={1}>{resolvedCwd}</Text>
              </View>
              <View style={[styles.metaRow, styles.divider]}>
                <Text style={styles.metaLabel}>{t('已同步消息')}</Text>
                <Text style={styles.metaValue}>{t('{0} 条消息', { '0': String(messageCount) })}</Text>
              </View>
            </View>

            {/* Execution Steps & Subagents */}
            <Text style={styles.sectionTitle}>
              {t('执行步骤与子代理')} ({tools.length})
            </Text>
            {tools.length > 0 ? (
              <View style={styles.card}>
                {tools.slice(-14).reverse().map((tool, idx) => (
                  <View key={`${tool.name}:${idx}`} style={[styles.stepRow, idx > 0 && styles.divider]}>
                    <View style={styles.stepBadge}>
                      <Text style={styles.stepBadgeText}>
                        {tool.type === 'command' ? '$' : 'MCP'}
                      </Text>
                    </View>
                    <Text style={styles.stepText} numberOfLines={2}>{tool.name}</Text>
                  </View>
                ))}
              </View>
            ) : (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyText}>{t('当前会话还没有记录到命令或子代理步骤。')}</Text>
              </View>
            )}

            {/* File Changes */}
            <Text style={styles.sectionTitle}>
              {t('文件改动')} ({fileChanges.length})
            </Text>
            {fileChanges.length > 0 ? (
              <FileChangesCard
                changes={fileChanges}
                onOpenDiff={idx => {
                  onClose();
                  onOpenDiff(fileChanges, idx);
                }}
              />
            ) : (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyText}>{t('当前会话还没有检测到文件改动。')}</Text>
              </View>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const useStyles = themedStyles(({ C, T }) => ({
  scrimWrap: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: C.scrim,
  },
  scrimTap: { flex: 1 },
  sheet: {
    maxHeight: '82%',
    backgroundColor: C.sheet,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingTop: 10,
    paddingBottom: 26,
    ...T.shadow.sheet,
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: C.handle,
    alignSelf: 'center',
    marginBottom: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
    gap: 10,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  headerCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    color: C.text,
    fontSize: 16,
    fontWeight: '700',
  },
  sub: {
    color: C.text2,
    fontSize: 12,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  actionPillBtn: {
    height: 32,
    paddingHorizontal: 11,
    borderRadius: 16,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionPillText: {
    color: C.text,
    fontSize: 12,
    fontWeight: '600',
  },
  body: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 14,
    gap: 10,
  },
  sectionTitle: {
    color: C.text2,
    fontSize: 12,
    fontWeight: '700',
    paddingHorizontal: 4,
    marginTop: 4,
  },
  card: {
    borderRadius: 18,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    overflow: 'hidden',
  },
  metaRow: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 15,
    paddingVertical: 10,
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },
  metaLabel: {
    color: C.text2,
    fontSize: 13.5,
  },
  metaValue: {
    color: C.text,
    fontSize: 13.5,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.selected,
  },
  statusPillLive: {
    backgroundColor: '#2563eb18',
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  statusText: { color: C.green, fontSize: 12, fontWeight: '600' },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  stepBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: C.field,
  },
  stepBadgeText: {
    color: C.blue,
    fontSize: 11,
    fontWeight: '700',
  },
  stepText: {
    flex: 1,
    color: C.text,
    fontSize: 12.5,
    lineHeight: 18,
  },
  emptyCard: {
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    padding: 16,
    alignItems: 'center',
  },
  emptyText: {
    color: C.text2,
    fontSize: 12.5,
  },
  pressed: { opacity: 0.72 },
}), false);
