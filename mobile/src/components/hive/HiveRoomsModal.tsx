import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  cleanCodexDisplayText,
  type CodexChat,
  type CodexFileChange,
  type DesktopHiveRoom,
  type DesktopHiveRoomSummary,
  type HostAgentInfo,
} from '../../codexSupervisor';
import type { Bot } from '../../data';
import { t } from '../../i18n';
import { themedStyles } from '../../theme';
import { ArrowUpIcon, BackIcon, CheckIcon, CloseIcon, HiveIcon, PlusIcon, TrashIcon } from '../Icons';
import { MarkdownMessage } from '../MarkdownMessage';
import { FileChangesCard } from './FileChangesCard';

type DraftMember = {
  key: string;
  agentId: string;
  sessionId?: string;
  sessionTitle?: string;
  label: string;
  model?: string;
};

export function HiveRoomsModal({
  visible,
  onClose,
  connected,
  agents,
  sessionsByAgent,
  onEnsureAgentSessions,
  rooms,
  onRefreshRooms,
  onCreateRoom,
  onGetRoom,
  onSayRoom,
  onAddTask,
  onDeleteRoom,
  onOpenDiff,
  bots,
}: {
  visible: boolean;
  onClose: () => void;
  connected: boolean;
  agents: HostAgentInfo[];
  sessionsByAgent: Record<string, CodexChat[]>;
  onEnsureAgentSessions: (agentId: string) => Promise<void>;
  rooms: DesktopHiveRoomSummary[];
  onRefreshRooms: () => Promise<void>;
  onCreateRoom: (input: {
    title: string;
    mode: 'collaborate' | 'each';
    members: Array<{ agentId: string; sessionId?: string; sessionTitle?: string; label?: string; model?: string }>;
    goal?: string;
  }) => Promise<DesktopHiveRoom>;
  onGetRoom: (roomId: string) => Promise<DesktopHiveRoom>;
  onSayRoom: (roomId: string, text: string, toSeatIds?: string[]) => Promise<DesktopHiveRoom>;
  onAddTask: (roomId: string, title: string, assigneeSeatId?: string, details?: string) => Promise<DesktopHiveRoom>;
  onDeleteRoom: (roomId: string) => Promise<void>;
  onOpenDiff: (changes: CodexFileChange[], index?: number) => void;
  bots: Bot[];
}) {
  const { styles, C, INK, scheme } = useStyles();
  const [view, setView] = useState<'list' | 'create' | 'room'>('list');
  const [activeRoom, setActiveRoom] = useState<DesktopHiveRoom | null>(null);
  const [showTasks, setShowTasks] = useState(false);

  // Create form state
  const [roomTitle, setRoomTitle] = useState('');
  const [mode, setMode] = useState<'collaborate' | 'each'>('collaborate');
  const [openingGoal, setOpeningGoal] = useState('');
  const [pickedMembers, setPickedMembers] = useState<DraftMember[]>([]);
  const [expandedAgent, setExpandedAgent] = useState<string>('codex');

  // Active room composer & task state
  const [targetSeatIds, setTargetSeatIds] = useState<string[]>([]);
  const [draftMsg, setDraftMsg] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskAssignee, setTaskAssignee] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const scrollRef = useRef<ScrollViewInstance>(null);
  const interactiveAgents = useMemo(
    () => agents.filter(a => a.online && !a.readOnly),
    [agents],
  );

  useEffect(() => {
    if (!visible) return;
    setError('');
    if (connected) {
      void onRefreshRooms();
    }
  }, [visible, connected, onRefreshRooms]);

  // Poll active room while any agent is working
  const anyWorking = Boolean(activeRoom?.members.some(m => m.status === 'working'));
  useEffect(() => {
    if (!visible || view !== 'room' || !activeRoom?.id || !anyWorking) return;
    const id = activeRoom.id;
    const timer = setInterval(() => {
      void onGetRoom(id)
        .then(next => setActiveRoom(next))
        .catch(() => undefined);
    }, 3000);
    return () => clearInterval(timer);
  }, [visible, view, activeRoom?.id, anyWorking, onGetRoom]);

  const openRoom = useCallback(async (roomId: string) => {
    setBusy(true);
    setError('');
    try {
      const full = await onGetRoom(roomId);
      setActiveRoom(full);
      setTargetSeatIds([]);
      setTaskAssignee(full.members[0]?.seatId || '');
      setShowTasks(false);
      setView('room');
    } catch (err) {
      setError(err instanceof Error ? err.message : t('无法读取蜂巢群详情。'));
    } finally {
      setBusy(false);
    }
  }, [onGetRoom]);

  function startCreate() {
    setRoomTitle('');
    setMode('collaborate');
    setOpeningGoal('');
    setPickedMembers([]);
    setExpandedAgent('codex');
    setError('');
    setView('create');
    void onEnsureAgentSessions('codex');
  }

  function toggleDraftMember(member: DraftMember) {
    setPickedMembers(prev =>
      prev.some(item => item.key === member.key)
        ? prev.filter(item => item.key !== member.key)
        : [...prev, member].slice(0, 8),
    );
  }

  async function submitCreate() {
    if (!roomTitle.trim() || pickedMembers.length < 2 || busy) return;
    setBusy(true);
    setError('');
    try {
      const created = await onCreateRoom({
        title: roomTitle.trim(),
        mode,
        members: pickedMembers.map(({ agentId, sessionId, sessionTitle, label, model }) => ({
          agentId,
          ...(sessionId ? { sessionId } : {}),
          ...(sessionTitle ? { sessionTitle } : {}),
          label,
          ...(model ? { model } : {}),
        })),
        ...(openingGoal.trim() ? { goal: openingGoal.trim() } : {}),
      });
      setActiveRoom(created);
      setTargetSeatIds([]);
      setTaskAssignee(created.members[0]?.seatId || '');
      setView('room');
      void onRefreshRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('创建蜂巢群失败。'));
    } finally {
      setBusy(false);
    }
  }

  async function sendRoomMessage() {
    if (!activeRoom || !draftMsg.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const updated = await onSayRoom(
        activeRoom.id,
        draftMsg.trim(),
        targetSeatIds.length ? targetSeatIds : undefined,
      );
      setActiveRoom(updated);
      setDraftMsg('');
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('发送群消息失败。'));
    } finally {
      setBusy(false);
    }
  }

  async function submitRoomTask() {
    if (!activeRoom || !taskTitle.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const updated = await onAddTask(
        activeRoom.id,
        taskTitle.trim(),
        taskAssignee || activeRoom.members[0]?.seatId,
      );
      setActiveRoom(updated);
      setTaskTitle('');
    } catch (err) {
      setError(err instanceof Error ? err.message : t('指派任务失败。'));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteActiveRoom() {
    if (!activeRoom || busy) return;
    setBusy(true);
    try {
      await onDeleteRoom(activeRoom.id);
      setActiveRoom(null);
      setView('list');
      await onRefreshRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('删除蜂巢群失败。'));
    } finally {
      setBusy(false);
    }
  }

  const toggleTargetSeat = (seatId: string) => {
    setTargetSeatIds(prev =>
      prev.includes(seatId) ? prev.filter(id => id !== seatId) : [...prev, seatId],
    );
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'}
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            {view !== 'list' ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setView('list');
                  setError('');
                  void onRefreshRooms();
                }}
                style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
              >
                <BackIcon size={16} color={C.text} />
              </Pressable>
            ) : (
              <View style={styles.brandIcon}>
                <HiveIcon size={16} color={INK.onPaper} />
              </View>
            )}
            <View style={styles.headerCopy}>
              <Text style={styles.headerTitle} numberOfLines={1}>
                {view === 'list'
                  ? t('蜂巢协作群')
                  : view === 'create'
                    ? t('拉起电脑 Agent 蜂巢群')
                    : activeRoom?.title || t('蜂巢群')}
              </Text>
              {view === 'room' && activeRoom ? (
                <Text style={styles.headerSub}>
                  {activeRoom.mode === 'each' ? t('各答各的') : t('分工协作')} · {t('{0} 个成员', { '0': String(activeRoom.members.length) })}
                </Text>
              ) : null}
            </View>
          </View>

          <View style={styles.headerRight}>
            {view === 'list' && connected ? (
              <Pressable
                accessibilityRole="button"
                onPress={startCreate}
                style={({ pressed }) => [styles.newRoomPill, pressed && styles.pressed]}
              >
                <PlusIcon size={13} color={INK.onPaper} />
                <Text style={styles.newRoomPillText}>{t('拉新群')}</Text>
              </Pressable>
            ) : null}

            {view === 'room' && activeRoom ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setShowTasks(prev => !prev)}
                  style={({ pressed }) => [
                    styles.taskToggleBtn,
                    showTasks && styles.taskToggleBtnOn,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.taskToggleText, showTasks && { color: INK.onPaper }]}>
                    {t('任务板')} {activeRoom.tasks.filter(tk => tk.status === 'done').length}/{activeRoom.tasks.length}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('删除')}
                  onPress={() => void handleDeleteActiveRoom()}
                  style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
                >
                  <TrashIcon size={15} color={C.red} />
                </Pressable>
              </>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('关闭')}
              onPress={onClose}
              style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
            >
              <CloseIcon size={14} color={C.text} />
            </Pressable>
          </View>
        </View>

        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {/* VIEW 1: ROOMS LIST */}
          {view === 'list' ? (
            <ScrollView contentContainerStyle={styles.body}>
              {!connected ? (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyTitle}>{t('尚未连接电脑')}</Text>
                  <Text style={styles.emptyDesc}>{t('连接电脑 Companion 后，即可把本机的 Codex、Claude、DSH 拉进同一个蜂巢群协作分工。')}</Text>
                </View>
              ) : rooms.length ? (
                rooms.map(room => (
                  <Pressable
                    key={room.id}
                    accessibilityRole="button"
                    onPress={() => void openRoom(room.id)}
                    style={({ pressed }) => [styles.roomCard, pressed && styles.pressed]}
                  >
                    <View style={styles.roomCardHead}>
                      <Text style={styles.roomCardTitle} numberOfLines={1}>{room.title}</Text>
                      <View style={styles.modeChip}>
                        <Text style={styles.modeChipText}>
                          {room.mode === 'each' ? t('各答各的') : t('分工协作')}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.memberRowWrap}>
                      {room.members.map(m => (
                        <View key={m.seatId} style={styles.memberMiniPill}>
                          <View
                            style={[
                              styles.dot,
                              {
                                backgroundColor:
                                  m.status === 'working'
                                    ? C.blue
                                    : m.status === 'error'
                                      ? C.red
                                      : m.status === 'done'
                                        ? C.green
                                        : C.text3,
                              },
                            ]}
                          />
                          <Text style={styles.memberMiniText} numberOfLines={1}>{m.label}</Text>
                        </View>
                      ))}
                    </View>

                    {room.lastMessage ? (
                      <Text style={styles.roomCardSnippet} numberOfLines={2}>
                        {room.lastMessage}
                      </Text>
                    ) : null}

                    {room.taskCount > 0 ? (
                      <Text style={styles.roomCardMeta}>
                        {t('任务进度：{0}/{1}', { '0': String(room.doneTaskCount), '1': String(room.taskCount) })}
                      </Text>
                    ) : null}
                  </Pressable>
                ))
              ) : (
                <View style={styles.emptyBox}>
                  <View style={styles.emptyGlyph}>
                    <HiveIcon size={24} color={INK.onPaper} />
                  </View>
                  <Text style={styles.emptyTitle}>{t('拉起你的第一个蜂巢协作群')}</Text>
                  <Text style={styles.emptyDesc}>
                    {t('直接选择电脑上的 Codex、Claude、DSH 组成小队，支持「分工协作（共享上下文与任务板）」或「各答各的（并行独立回答对比）」。')}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={startCreate}
                    style={({ pressed }) => [styles.ctaBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.ctaBtnText}>{t('新建蜂巢群')}</Text>
                  </Pressable>
                </View>
              )}
              {error ? <Text style={styles.errorText}>{error}</Text> : null}
            </ScrollView>
          ) : null}

          {/* VIEW 2: CREATE ROOM */}
          {view === 'create' ? (
            <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
              <View style={styles.card}>
                <Text style={styles.fieldLabel}>{t('群名称')}</Text>
                <TextInput
                  value={roomTitle}
                  onChangeText={setRoomTitle}
                  placeholder={t('例如：架构评审 / 并发修 Bug')}
                  placeholderTextColor={C.text3}
                  keyboardAppearance={scheme}
                  style={styles.input}
                />
              </View>

              <Text style={styles.sectionLabel}>{t('协作模式')}</Text>
              <View style={styles.modeGrid}>
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ selected: mode === 'collaborate' }}
                  onPress={() => setMode('collaborate')}
                  style={[styles.modeCard, mode === 'collaborate' && styles.modeCardOn]}
                >
                  <Text style={styles.modeCardTitle}>{t('分工协作')}</Text>
                  <Text style={styles.modeCardDesc}>{t('共享群记录与任务板，支持 @成员 定向派活')}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ selected: mode === 'each' }}
                  onPress={() => setMode('each')}
                  style={[styles.modeCard, mode === 'each' && styles.modeCardOn]}
                >
                  <Text style={styles.modeCardTitle}>{t('各答各的')}</Text>
                  <Text style={styles.modeCardDesc}>{t('并行发给所有成员独立作答，适合方案对比')}</Text>
                </Pressable>
              </View>

              <Text style={styles.sectionLabel}>
                {t('选择电脑 Agent 成员（至少选 2 位，已选 {0} 位）', { '0': String(pickedMembers.length) })}
              </Text>

              {interactiveAgents.map(agent => {
                const isExpanded = expandedAgent === agent.agentId;
                const agentSessions = sessionsByAgent[agent.agentId] || [];
                const freshKey = `${agent.agentId}:__new__`;
                const freshSelected = pickedMembers.some(m => m.key === freshKey);
                return (
                  <View key={agent.agentId} style={styles.pickerCard}>
                    <Pressable
                      onPress={() => {
                        const next = isExpanded ? '' : agent.agentId;
                        setExpandedAgent(next);
                        if (next) void onEnsureAgentSessions(next);
                      }}
                      style={styles.pickerHead}
                    >
                      <View style={styles.pickerHeadLeft}>
                        <View style={[styles.dot, { backgroundColor: C.green }]} />
                        <Text style={styles.pickerAgentName}>{agent.displayName}</Text>
                        <Text style={styles.pickerAgentSub}>
                          {agent.agentId === 'codex' ? t('选择已有会话') : t('可新建或选已有会话')}
                        </Text>
                      </View>
                      <Text style={styles.chevron}>{isExpanded ? '⌄' : '›'}</Text>
                    </Pressable>

                    {isExpanded ? (
                      <View style={styles.pickerBody}>
                        {agent.agentId !== 'codex' ? (
                          <Pressable
                            onPress={() =>
                              toggleDraftMember({
                                key: freshKey,
                                agentId: agent.agentId,
                                label: `${agent.displayName}（新会话）`,
                                model: agent.activeModel,
                              })
                            }
                            style={[styles.pickRow, freshSelected && styles.pickRowOn]}
                          >
                            <Text style={styles.pickRowTitle}>
                              {t('以新会话加入 {0}', { '0': agent.displayName })}
                            </Text>
                            {freshSelected ? <CheckIcon size={15} color={C.green} /> : <PlusIcon size={14} color={C.text2} />}
                          </Pressable>
                        ) : null}

                        {agentSessions.slice(0, 12).map(sess => {
                          const key = `${agent.agentId}:${sess.id}`;
                          const chosen = pickedMembers.some(m => m.key === key);
                          return (
                            <Pressable
                              key={sess.id}
                              onPress={() =>
                                toggleDraftMember({
                                  key,
                                  agentId: agent.agentId,
                                  sessionId: sess.id,
                                  sessionTitle: sess.title,
                                  label: `${agent.displayName} · ${sess.title.slice(0, 14)}`,
                                })
                              }
                              style={[styles.pickRow, chosen && styles.pickRowOn]}
                            >
                              <Text style={styles.pickRowTitle} numberOfLines={1}>
                                {sess.title || sess.id}
                              </Text>
                              {chosen ? <CheckIcon size={15} color={C.green} /> : <PlusIcon size={14} color={C.text2} />}
                            </Pressable>
                          );
                        })}

                        {agent.agentId === 'codex' && !agentSessions.length ? (
                          <Text style={styles.emptyPickerHint}>{t('暂无 Codex 会话，请先在电脑 Codex 打开聊天。')}</Text>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                );
              })}

              {pickedMembers.length ? (
                <View style={styles.pickedWrap}>
                  {pickedMembers.map(m => (
                    <Pressable
                      key={m.key}
                      onPress={() => toggleDraftMember(m)}
                      style={styles.pickedChip}
                    >
                      <Text style={styles.pickedChipText}>{m.label} ×</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}

              <View style={styles.card}>
                <Text style={styles.fieldLabel}>{t('开群任务（选填）')}</Text>
                <TextInput
                  value={openingGoal}
                  onChangeText={setOpeningGoal}
                  placeholder={t('例如：请各自评估这个方案的风险并给出修改建议')}
                  placeholderTextColor={C.text3}
                  multiline
                  keyboardAppearance={scheme}
                  style={[styles.input, styles.multilineInput]}
                />
              </View>

              {error ? <Text style={styles.errorText}>{error}</Text> : null}

              <Pressable
                accessibilityRole="button"
                disabled={busy || !roomTitle.trim() || pickedMembers.length < 2}
                onPress={() => void submitCreate()}
                style={({ pressed }) => [
                  styles.submitBtn,
                  (busy || !roomTitle.trim() || pickedMembers.length < 2) && styles.btnDisabled,
                  pressed && styles.pressed,
                ]}
              >
                {busy ? (
                  <ActivityIndicator size="small" color={INK.onPaper} />
                ) : (
                  <Text style={styles.submitBtnText}>{t('创建蜂巢群')}</Text>
                )}
              </Pressable>
            </ScrollView>
          ) : null}

          {/* VIEW 3: ACTIVE ROOM CHAT & TASK BOARD */}
          {view === 'room' && activeRoom ? (
            <View style={styles.flex}>
              {/* Live Members Strip ("谁在做什么" + tap to @mention) */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.membersBar}
                contentContainerStyle={styles.membersBarContent}
              >
                {activeRoom.members.map(member => {
                  const targeted = targetSeatIds.includes(member.seatId);
                  return (
                    <Pressable
                      key={member.seatId}
                      onPress={() => toggleTargetSeat(member.seatId)}
                      style={[styles.seatPill, targeted && styles.seatPillTarget]}
                    >
                      {member.status === 'working' ? (
                        <ActivityIndicator size="small" color={targeted ? INK.onPaper : C.blue} />
                      ) : (
                        <View
                          style={[
                            styles.dot,
                            {
                              backgroundColor:
                                member.status === 'error'
                                  ? C.red
                                  : member.status === 'done'
                                    ? C.green
                                    : C.text3,
                            },
                          ]}
                        />
                      )}
                      <Text style={[styles.seatPillName, targeted && { color: INK.onPaper }]} numberOfLines={1}>
                        {targeted ? `@${member.label}` : member.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {/* Collapsible Task Board */}
              {showTasks ? (
                <View style={styles.taskBoard}>
                  <ScrollView style={styles.taskList} contentContainerStyle={{ gap: 8 }}>
                    {activeRoom.tasks.length ? (
                      activeRoom.tasks.map(tk => (
                        <View key={tk.id} style={styles.taskItem}>
                          <View style={styles.taskItemHead}>
                            <Text style={styles.taskItemTitle} numberOfLines={2}>{tk.title}</Text>
                            <Text style={styles.taskItemState}>
                              {tk.status === 'done' ? t('已完成') : tk.status === 'doing' ? t('进行中') : tk.status === 'failed' ? t('失败') : t('待办')}
                            </Text>
                          </View>
                          <Text style={styles.taskItemMeta}>{t('负责人')}：{tk.assigneeLabel}</Text>
                          {tk.result ? <Text style={styles.taskItemResult} numberOfLines={3}>{tk.result}</Text> : null}
                        </View>
                      ))
                    ) : (
                      <Text style={styles.emptyPickerHint}>{t('还没有分工任务，可在下方直接指派给某个 Agent。')}</Text>
                    )}
                  </ScrollView>

                  <View style={styles.taskComposer}>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                      {activeRoom.members.map(m => (
                        <Pressable
                          key={m.seatId}
                          onPress={() => setTaskAssignee(m.seatId)}
                          style={[styles.miniChip, taskAssignee === m.seatId && styles.miniChipOn]}
                        >
                          <Text style={[styles.miniChipText, taskAssignee === m.seatId && { color: INK.onPaper }]}>
                            {m.label}
                          </Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                    <View style={styles.taskInputRow}>
                      <TextInput
                        value={taskTitle}
                        onChangeText={setTaskTitle}
                        placeholder={t('输入要指派给该成员的任务…')}
                        placeholderTextColor={C.text3}
                        style={styles.taskInput}
                      />
                      <Pressable
                        disabled={busy || !taskTitle.trim()}
                        onPress={() => void submitRoomTask()}
                        style={[styles.assignBtn, (!taskTitle.trim() || busy) && styles.btnDisabled]}
                      >
                        <Text style={styles.assignBtnText}>{t('指派')}</Text>
                      </Pressable>
                    </View>
                  </View>
                </View>
              ) : null}

              {/* Shared Room Messages */}
              <ScrollView
                ref={scrollRef}
                style={styles.flex}
                contentContainerStyle={styles.roomMessages}
                keyboardShouldPersistTaps="handled"
              >
                {activeRoom.messages.map(msg => {
                  if (msg.senderType === 'system') {
                    return (
                      <View key={msg.id} style={styles.sysRow}>
                        <Text style={styles.sysText}>{msg.text}</Text>
                      </View>
                    );
                  }
                  if (msg.senderType === 'user') {
                    const targetNames = (msg.toSeatIds || [])
                      .map(id => activeRoom.members.find(m => m.seatId === id)?.label)
                      .filter(Boolean);
                    return (
                      <View key={msg.id} style={styles.userMsgRow}>
                        <View style={styles.userMsgBubble}>
                          {targetNames.length ? (
                            <Text style={styles.mentionTag}>@{targetNames.join('  @')}</Text>
                          ) : null}
                          <Text selectable style={styles.userMsgText}>{msg.text}</Text>
                        </View>
                      </View>
                    );
                  }
                  const cleanText = cleanCodexDisplayText(msg.text);
                  return (
                    <View key={msg.id} style={styles.agentMsgBlock}>
                      <View style={styles.agentMsgHeader}>
                        <View style={styles.agentBadge}>
                          <Text style={styles.agentBadgeText}>{msg.senderName}</Text>
                        </View>
                      </View>
                      <MarkdownMessage text={cleanText} users={bots} baseStyle={styles.agentMdText} />
                      {Array.isArray(msg.fileChanges) && msg.fileChanges.length ? (
                        <FileChangesCard
                          changes={msg.fileChanges}
                          onOpenDiff={idx => onOpenDiff(msg.fileChanges!, idx)}
                        />
                      ) : null}
                    </View>
                  );
                })}
              </ScrollView>

              {error ? <Text style={[styles.errorText, { paddingHorizontal: 14, paddingBottom: 6 }]}>{error}</Text> : null}

              {/* Room Composer */}
              <View style={styles.composerWrap}>
                <Text style={styles.targetHint}>
                  {targetSeatIds.length
                    ? `${t('定向发送')}：${targetSeatIds.map(id => `@${activeRoom.members.find(m => m.seatId === id)?.label || ''}`).join(' ')}`
                    : activeRoom.mode === 'each'
                      ? t('发给全部成员（各答各的）· 点上方成员可定向 @')
                      : t('发给主责成员分工 · 点上方成员可定向 @')}
                </Text>
                <View style={styles.composerPill}>
                  <TextInput
                    value={draftMsg}
                    onChangeText={setDraftMsg}
                    placeholder={t('在蜂巢群里发消息或分工…')}
                    placeholderTextColor={C.text3}
                    multiline
                    keyboardAppearance={scheme}
                    style={styles.composerInput}
                  />
                  <Pressable
                    disabled={busy || !draftMsg.trim()}
                    onPress={() => void sendRoomMessage()}
                    style={[styles.sendBtn, (!draftMsg.trim() || busy) && styles.btnDisabled]}
                  >
                    {busy ? (
                      <ActivityIndicator size="small" color={INK.onPaper} />
                    ) : (
                      <ArrowUpIcon size={16} color={INK.onPaper} />
                    )}
                  </Pressable>
                </View>
              </View>
            </View>
          ) : null}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const useStyles = themedStyles(({ C, INK, T }) => ({
  root: { flex: 1, backgroundColor: C.bg },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
    gap: 8,
  },
  headerLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  headerCopy: { flex: 1, gap: 1 },
  headerTitle: { color: C.text, fontSize: 16, fontWeight: '700' },
  headerSub: { color: C.text2, fontSize: 11.5 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  brandIcon: {
    width: 32, height: 32, borderRadius: 10, backgroundColor: C.paper,
    alignItems: 'center', justifyContent: 'center',
  },
  circleBtn: {
    width: 34, height: 34, borderRadius: 17, backgroundColor: C.field,
    alignItems: 'center', justifyContent: 'center',
  },
  newRoomPill: {
    flexDirection: 'row', alignItems: 'center', gap: 4, height: 34,
    paddingHorizontal: 12, borderRadius: 17, backgroundColor: C.paper,
  },
  newRoomPillText: { color: INK.onPaper, fontSize: 12.5, fontWeight: '600' },
  taskToggleBtn: {
    height: 32, paddingHorizontal: 10, borderRadius: 16, backgroundColor: C.field,
    alignItems: 'center', justifyContent: 'center',
  },
  taskToggleBtnOn: { backgroundColor: C.paper },
  taskToggleText: { color: C.text, fontSize: 11.5, fontWeight: '600' },
  body: { padding: 16, paddingBottom: 36, gap: 12 },
  emptyBox: { alignItems: 'center', paddingVertical: 44, paddingHorizontal: 20, gap: 12 },
  emptyGlyph: {
    width: 52, height: 52, borderRadius: 16, backgroundColor: C.paper,
    alignItems: 'center', justifyContent: 'center',
  },
  emptyTitle: { color: C.text, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  emptyDesc: { color: C.text2, fontSize: 13, lineHeight: 20, textAlign: 'center' },
  ctaBtn: {
    marginTop: 6, paddingHorizontal: 22, paddingVertical: 12, borderRadius: 22, backgroundColor: C.paper,
  },
  ctaBtnText: { color: INK.onPaper, fontSize: 14, fontWeight: '600' },
  roomCard: {
    backgroundColor: C.cardRaised, borderRadius: 16, padding: 14,
    borderWidth: 1, borderColor: C.border, gap: 8, ...T.shadow.card,
  },
  roomCardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  roomCardTitle: { flex: 1, color: C.text, fontSize: 15, fontWeight: '700' },
  modeChip: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 99, backgroundColor: C.field },
  modeChipText: { color: C.text2, fontSize: 11, fontWeight: '600' },
  memberRowWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  memberMiniPill: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: C.field,
  },
  memberMiniText: { color: C.text, fontSize: 11.5, maxWidth: 130 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  roomCardSnippet: { color: C.text2, fontSize: 12.5, lineHeight: 18 },
  roomCardMeta: { color: C.blue, fontSize: 11.5, fontWeight: '600' },
  card: {
    backgroundColor: C.cardRaised, borderRadius: 16, padding: 14,
    borderWidth: 1, borderColor: C.border, gap: 8,
  },
  sectionLabel: { color: C.text2, fontSize: 12, fontWeight: '600', paddingHorizontal: 4 },
  fieldLabel: { color: C.text2, fontSize: 12, fontWeight: '600' },
  input: {
    height: 44, paddingHorizontal: 13, borderRadius: 12, backgroundColor: C.field,
    color: C.text, fontSize: 14,
  },
  multilineInput: { height: 78, paddingTop: 10, textAlignVertical: 'top' },
  modeGrid: { flexDirection: 'row', gap: 10 },
  modeCard: {
    flex: 1, backgroundColor: C.cardRaised, borderRadius: 14, padding: 13,
    borderWidth: 1.5, borderColor: C.border, gap: 4,
  },
  modeCardOn: { borderColor: C.paper, backgroundColor: C.selected },
  modeCardTitle: { color: C.text, fontSize: 14, fontWeight: '700' },
  modeCardDesc: { color: C.text2, fontSize: 11.5, lineHeight: 16 },
  pickerCard: {
    backgroundColor: C.cardRaised, borderRadius: 14, borderWidth: 1, borderColor: C.border, overflow: 'hidden',
  },
  pickerHead: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 14, paddingVertical: 12,
  },
  pickerHeadLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pickerAgentName: { color: C.text, fontSize: 14, fontWeight: '600' },
  pickerAgentSub: { color: C.text2, fontSize: 11.5 },
  chevron: { color: C.text2, fontSize: 18 },
  pickerBody: { borderTopWidth: 1, borderTopColor: C.hairline, padding: 8, gap: 4 },
  pickRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 10, paddingVertical: 9, borderRadius: 10, gap: 8,
  },
  pickRowOn: { backgroundColor: C.selected },
  pickRowTitle: { flex: 1, color: C.text, fontSize: 13 },
  emptyPickerHint: { color: C.text2, fontSize: 12, padding: 8, textAlign: 'center' },
  pickedWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  pickedChip: {
    paddingHorizontal: 10, paddingVertical: 6, borderRadius: 99,
    backgroundColor: C.paper,
  },
  pickedChipText: { color: INK.onPaper, fontSize: 12, fontWeight: '600' },
  submitBtn: {
    height: 48, borderRadius: 24, backgroundColor: C.paper,
    alignItems: 'center', justifyContent: 'center', marginTop: 4,
  },
  submitBtnText: { color: INK.onPaper, fontSize: 15, fontWeight: '600' },
  btnDisabled: { opacity: 0.4 },
  errorText: { color: C.red, fontSize: 12.5, lineHeight: 18 },
  membersBar: { maxHeight: 48, borderBottomWidth: 1, borderBottomColor: C.hairline },
  membersBarContent: { paddingHorizontal: 12, paddingVertical: 8, gap: 7, alignItems: 'center' },
  seatPill: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 11, paddingVertical: 6, borderRadius: 99,
    backgroundColor: C.field, borderWidth: 1, borderColor: C.border,
  },
  seatPillTarget: { backgroundColor: C.paper, borderColor: C.paper },
  seatPillName: { color: C.text, fontSize: 12, fontWeight: '600', maxWidth: 140 },
  taskBoard: {
    maxHeight: 240, backgroundColor: C.sheet2, borderBottomWidth: 1, borderBottomColor: C.hairline,
    padding: 12, gap: 10,
  },
  taskList: { maxHeight: 128 },
  taskItem: {
    backgroundColor: C.cardRaised, borderRadius: 12, padding: 10,
    borderWidth: 1, borderColor: C.hairline, gap: 3,
  },
  taskItemHead: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  taskItemTitle: { flex: 1, color: C.text, fontSize: 13, fontWeight: '600' },
  taskItemState: { color: C.blue, fontSize: 11, fontWeight: '600' },
  taskItemMeta: { color: C.text2, fontSize: 11 },
  taskItemResult: { color: C.text2, fontSize: 11.5, marginTop: 2 },
  taskComposer: { gap: 8 },
  miniChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99, backgroundColor: C.field },
  miniChipOn: { backgroundColor: C.paper },
  miniChipText: { color: C.text, fontSize: 11.5, fontWeight: '600' },
  taskInputRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  taskInput: {
    flex: 1, height: 38, paddingHorizontal: 12, borderRadius: 19,
    backgroundColor: C.cardRaised, borderWidth: 1, borderColor: C.border, color: C.text, fontSize: 13,
  },
  assignBtn: {
    height: 38, paddingHorizontal: 14, borderRadius: 19, backgroundColor: C.paper,
    alignItems: 'center', justifyContent: 'center',
  },
  assignBtnText: { color: INK.onPaper, fontSize: 12.5, fontWeight: '600' },
  roomMessages: { padding: 14, gap: 14, paddingBottom: 24 },
  sysRow: { alignItems: 'center', paddingVertical: 4 },
  sysText: {
    color: C.text2, fontSize: 11.5, textAlign: 'center',
    backgroundColor: C.field, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12,
  },
  userMsgRow: { flexDirection: 'row', justifyContent: 'flex-end' },
  userMsgBubble: {
    maxWidth: '85%', paddingHorizontal: 14, paddingVertical: 10,
    borderRadius: 18, borderBottomRightRadius: 6, backgroundColor: C.bubble, gap: 4,
  },
  mentionTag: { color: C.blue, fontSize: 11.5, fontWeight: '600' },
  userMsgText: { color: C.text, fontSize: 14, lineHeight: 20 },
  agentMsgBlock: { gap: 6 },
  agentMsgHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  agentBadge: {
    paddingHorizontal: 9, paddingVertical: 3, borderRadius: 8, backgroundColor: C.field,
  },
  agentBadgeText: { color: C.text, fontSize: 11.5, fontWeight: '700' },
  agentMdText: { color: C.text, fontSize: 14.5, lineHeight: 22 },
  composerWrap: {
    paddingHorizontal: 12, paddingTop: 6, paddingBottom: 10, gap: 6,
    borderTopWidth: 1, borderTopColor: C.hairline, backgroundColor: C.bg,
  },
  targetHint: { color: C.text2, fontSize: 11, paddingHorizontal: 6 },
  composerPill: {
    flexDirection: 'row', alignItems: 'flex-end', gap: 8,
    paddingHorizontal: 10, paddingVertical: 6, borderRadius: 24,
    backgroundColor: C.cardRaised, borderWidth: 1, borderColor: C.border,
  },
  composerInput: { flex: 1, color: C.text, fontSize: 14, maxHeight: 96, paddingVertical: 6 },
  sendBtn: {
    width: 34, height: 34, borderRadius: 17, backgroundColor: C.paper,
    alignItems: 'center', justifyContent: 'center',
  },
  pressed: { opacity: 0.7 },
}));
