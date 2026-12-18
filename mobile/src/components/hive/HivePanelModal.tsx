import { useEffect, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { CodexChat, HostAgentInfo } from '../../codexSupervisor';
import type { HiveRoom, HiveStatus } from '../../hive';
import { t } from '../../i18n';
import { themedStyles } from '../../theme';
import { CloseIcon, HiveIcon, MonitorIcon } from '../Icons';
import { Card, Field, Hint, PrimaryButton, SectionLabel } from '../UI';

const ROOM_STATUS: Record<string, string> = {
  running: '运行中',
  sending: '发送中',
  delivery_unknown: '送达未知',
  needs_attention: '需要处理',
  completed: '已完成',
  failed: '失败',
  interrupted: '已中断',
  cancelled: '已取消',
};

export function HivePanelModal({
  visible,
  initialTab = 'hive',
  onClose,
  bridgeConnected,
  directStatus,
  hostName,
  agents,
  selectedSession,
  rooms,
  busyRoomId,
  onDispatchTask,
  onRefreshRoom,
  onOpenWorkgroups,
  endpoint,
  onChangeEndpoint,
  token,
  onChangeToken,
  connecting,
  onConnectDirect,
  onDisconnectDirect,
  panelError,
  panelNotice,
}: {
  visible: boolean;
  initialTab?: 'hive' | 'settings';
  onClose: () => void;
  bridgeConnected: boolean;
  directStatus: HiveStatus | null;
  hostName: string;
  agents: HostAgentInfo[];
  selectedSession: CodexChat | null;
  rooms: HiveRoom[];
  busyRoomId: string;
  onDispatchTask: (goal: string) => Promise<boolean>;
  onRefreshRoom: (room: HiveRoom) => Promise<void>;
  onOpenWorkgroups: () => void;
  endpoint: string;
  onChangeEndpoint: (value: string) => void;
  token: string;
  onChangeToken: (value: string) => void;
  connecting: boolean;
  onConnectDirect: () => Promise<void>;
  onDisconnectDirect: () => Promise<void>;
  panelError: string;
  panelNotice: string;
}) {
  const { styles, C, INK } = useStyles();
  const [tab, setTab] = useState<'hive' | 'settings'>(initialTab);
  const [goal, setGoal] = useState('');
  const [dispatching, setDispatching] = useState(false);

  useEffect(() => {
    if (visible) setTab(initialTab);
  }, [visible, initialTab]);

  const directConnected = directStatus?.connected === true;
  const canDispatchRoom = directConnected && Boolean(selectedSession?.id) && !selectedSession?.readOnly;

  async function submitTask() {
    if (!goal.trim() || dispatching || !canDispatchRoom) return;
    setDispatching(true);
    try {
      const ok = await onDispatchTask(goal.trim());
      if (ok) setGoal('');
    } finally {
      setDispatching(false);
    }
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'}
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <View style={styles.iconBadge}>
              <HiveIcon size={16} color={INK.onPaper} />
            </View>
            <Text style={styles.headerTitle}>{t('蜂巢控制台')}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('关闭')}
            onPress={onClose}
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          >
            <CloseIcon size={14} color={C.text} />
          </Pressable>
        </View>

        <View style={styles.segmentWrap}>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'hive' }}
            onPress={() => setTab('hive')}
            style={[styles.segment, tab === 'hive' && styles.segmentActive]}
          >
            <Text style={[styles.segmentText, tab === 'hive' && styles.segmentTextActive]}>
              {t('蜂巢协作')}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'settings' }}
            onPress={() => setTab('settings')}
            style={[styles.segment, tab === 'settings' && styles.segmentActive]}
          >
            <Text style={[styles.segmentText, tab === 'settings' && styles.segmentTextActive]}>
              {t('连接设置')}
            </Text>
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {tab === 'hive' ? (
            <>
              {/* Host & Agents overview */}
              <SectionLabel>{t('电脑端 Agent')}</SectionLabel>
              <Card>
                <View style={styles.hostOverview}>
                  <MonitorIcon size={16} color={C.text2} />
                  <Text style={styles.hostOverviewTitle}>{hostName || t('电脑端主机')}</Text>
                  <Text style={styles.hostOverviewMode}>
                    {directConnected
                      ? t('HTTPS 直连')
                      : bridgeConnected
                        ? t('经由 Hermes Bridge')
                        : t('未连接')}
                  </Text>
                </View>
                {agents.map((agent, idx) => (
                  <View key={agent.agentId} style={[styles.agentRow, idx >= 0 && styles.hairlineTop]}>
                    <View style={styles.agentCopy}>
                      <View style={styles.agentNameRow}>
                        <View
                          style={[
                            styles.dot,
                            { backgroundColor: agent.online ? C.green : C.text3 },
                          ]}
                        />
                        <Text style={styles.agentName}>{agent.displayName}</Text>
                      </View>
                      <Text style={styles.agentMeta}>
                        {agent.readOnly
                          ? t('只读浏览本地会话与文件改动')
                          : t('可实时查看对话、改动 diff 并直接发送指令')}
                      </Text>
                    </View>
                    <View style={[styles.capChip, agent.readOnly && styles.capChipQuiet]}>
                      <Text style={styles.capChipText}>
                        {agent.readOnly ? t('只读') : t('可交互')}
                      </Text>
                    </View>
                  </View>
                ))}
              </Card>

              {/* Multi-agent group launcher */}
              <SectionLabel>{t('多 Agent 拉群协作')}</SectionLabel>
              <Card>
                <View style={styles.pad}>
                  <Text style={styles.cardCopy}>
                    {t('可将多个 Codex 会话与已连接的 Cue / Muse 拉入同一个任务群，按任务分别派发并汇总回交结果。')}
                  </Text>
                  <PrimaryButton
                    label={t('打开协作群 / 拉群')}
                    disabled={!bridgeConnected}
                    onPress={() => {
                      onClose();
                      onOpenWorkgroups();
                    }}
                  />
                  {!bridgeConnected ? (
                    <Text style={styles.caption}>{t('拉群协作需要连接 Hermes Bridge。')}</Text>
                  ) : null}
                </View>
              </Card>

              {/* Tracked Hive tasks (direct Companion) */}
              <SectionLabel>{t('蜂巢任务追踪')}</SectionLabel>
              {directConnected ? (
                <Card>
                  <View style={styles.pad}>
                    <Text style={styles.caption}>
                      {selectedSession && !selectedSession.readOnly
                        ? `${t('当前目标会话')}：${selectedSession.title}`
                        : t('请在侧边栏选择一个 Codex 会话以派发可追踪任务。')}
                    </Text>
                    <Field
                      label={t('任务目标')}
                      value={goal}
                      onChange={setGoal}
                      placeholder={t('描述希望 Codex 完成的工作…')}
                      editable={canDispatchRoom && !dispatching}
                    />
                    <PrimaryButton
                      label={dispatching ? t('发送中…') : t('发送可追踪任务')}
                      disabled={!canDispatchRoom || !goal.trim() || dispatching}
                      onPress={() => void submitTask()}
                    />
                  </View>
                </Card>
              ) : (
                <Hint>{t('直接对话已在主页面可用；如需独立 Tailscale Companion 标记追踪，请在“连接设置”配置。')}</Hint>
              )}

              {rooms.length ? (
                rooms.map(room => (
                  <Card key={room.id}>
                    <View style={styles.roomHead}>
                      <View style={styles.roomCopy}>
                        <Text style={styles.agentName}>{room.name}</Text>
                        <Text style={styles.agentMeta}>
                          {room.threadTitle} · {t(ROOM_STATUS[room.status] || room.status)}
                          {room.outOfWindow ? ` · ${t('已移出近期窗口')}` : ''}
                        </Text>
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        disabled={busyRoomId === room.id || !directConnected}
                        onPress={() => void onRefreshRoom(room)}
                        style={styles.checkBtn}
                      >
                        <Text style={styles.checkBtnText}>
                          {busyRoomId === room.id ? t('读取中') : t('核对')}
                        </Text>
                      </Pressable>
                    </View>
                    <Text style={styles.roomGoal}>{room.goal}</Text>
                    {room.error ? <Text style={styles.error}>{room.error}</Text> : null}
                    {room.latest ? (
                      <Text selectable style={styles.roomResult}>
                        {room.latest}
                      </Text>
                    ) : null}
                  </Card>
                ))
              ) : null}
            </>
          ) : (
            <>
              <SectionLabel>{t('当前通道')}</SectionLabel>
              <Card>
                <View style={styles.pad}>
                  <Text style={styles.agentName}>
                    {bridgeConnected ? t('已复用 Hermes Bridge 连接') : t('Hermes Bridge 未连接')}
                  </Text>
                  <Text style={styles.cardCopy}>
                    {bridgeConnected
                      ? t('已自动通过 Hermes Bridge 读取电脑上的 Codex / 本地会话与文件改动，无需重复配置。')
                      : t('你也可以在下方配置独立的 Tailscale Companion 直连电脑端 Codex。')}
                  </Text>
                </View>
              </Card>

              <SectionLabel>{t('电脑 Companion 直连（HTTPS 域名 / 隧道）')}</SectionLabel>
              <Card>
                <View style={styles.pad}>
                  <Field
                    label={t('Companion HTTPS 地址')}
                    value={endpoint}
                    onChange={onChangeEndpoint}
                    placeholder="https://dshgo.oxneu.com"
                    editable={!connecting}
                  />
                  <Field
                    label={t('Companion token')}
                    value={token}
                    onChange={onChangeToken}
                    placeholder={
                      directStatus?.credentialStored
                        ? t('已安全保存，留空保持不变')
                        : t('粘贴 companion token')
                    }
                    secure
                    editable={!connecting}
                  />
                  <View style={styles.btnRow}>
                    <PrimaryButton
                      label={connecting ? t('连接中…') : t('连接 Companion')}
                      disabled={
                        connecting ||
                        !endpoint.trim() ||
                        (!token.trim() && !directStatus?.credentialStored)
                      }
                      onPress={() => void onConnectDirect()}
                    />
                    {directStatus?.credentialStored ? (
                      <PrimaryButton
                        label={t('断开')}
                        tone="quiet"
                        disabled={connecting}
                        onPress={() => void onDisconnectDirect()}
                      />
                    ) : null}
                  </View>
                  <Text style={styles.caption}>
                    {t('支持自有 HTTPS 域名（如 Cloudflare Tunnel / frp / Nginx 反代）或 Tailscale HTTPS。配置直连后优先使用直连通道，且不会改动 Magpie 路由与登录配置。')}
                  </Text>
                </View>
              </Card>
            </>
          )}

          {panelError ? <Text accessibilityRole="alert" style={styles.error}>{panelError}</Text> : null}
          {panelNotice ? <Text accessibilityRole="status" style={styles.notice}>{panelNotice}</Text> : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  root: {
    flex: 1,
    backgroundColor: C.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconBadge: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: C.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    color: C.text,
    fontSize: 16,
    fontWeight: '700',
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentWrap: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 4,
    padding: 3,
    borderRadius: 12,
    backgroundColor: C.field,
  },
  segment: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: 'center',
  },
  segmentActive: {
    backgroundColor: C.cardRaised,
  },
  segmentText: {
    color: C.text2,
    fontSize: 13,
    fontWeight: '600',
  },
  segmentTextActive: {
    color: C.text,
  },
  body: {
    padding: 16,
    paddingBottom: 36,
    gap: 10,
  },
  pad: {
    padding: 14,
    gap: 10,
  },
  hostOverview: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  hostOverviewTitle: {
    flex: 1,
    color: C.text,
    fontSize: 13.5,
    fontWeight: '600',
  },
  hostOverviewMode: {
    color: C.text2,
    fontSize: 11.5,
  },
  hairlineTop: {
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },
  agentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 10,
  },
  agentCopy: {
    flex: 1,
    gap: 2,
  },
  agentNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  agentName: {
    color: C.text,
    fontSize: 13.5,
    fontWeight: '600',
  },
  agentMeta: {
    color: C.text2,
    fontSize: 11.5,
    lineHeight: 16,
  },
  capChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.selected,
  },
  capChipQuiet: {
    backgroundColor: C.field,
  },
  capChipText: {
    color: C.text,
    fontSize: 11,
    fontWeight: '600',
  },
  cardCopy: {
    color: C.text2,
    fontSize: 12.5,
    lineHeight: 18,
  },
  caption: {
    color: C.text2,
    fontSize: 11.5,
    lineHeight: 17,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  roomHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    padding: 14,
    gap: 10,
  },
  roomCopy: {
    flex: 1,
    gap: 2,
  },
  checkBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: C.field,
  },
  checkBtnText: {
    color: C.text,
    fontSize: 12,
    fontWeight: '600',
  },
  roomGoal: {
    color: C.text2,
    fontSize: 12.5,
    lineHeight: 18,
    paddingHorizontal: 14,
    paddingBottom: 10,
  },
  roomResult: {
    color: C.text,
    backgroundColor: C.field,
    marginHorizontal: 14,
    marginBottom: 14,
    padding: 10,
    borderRadius: 10,
    fontSize: 12,
    lineHeight: 17,
  },
  error: {
    color: C.red,
    fontSize: 12,
    lineHeight: 18,
    paddingHorizontal: 4,
  },
  notice: {
    color: C.green,
    fontSize: 12,
    lineHeight: 18,
    paddingHorizontal: 4,
  },
  pressed: {
    opacity: 0.7,
  },
}));
