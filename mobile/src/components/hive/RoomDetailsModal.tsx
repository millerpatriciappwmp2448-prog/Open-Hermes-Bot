import { useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type {
  CodexFileChange,
  DesktopHiveRoom,
  HivePermissionMode,
  HiveReasoningEffort,
  HiveRoomMember,
  HostAgentInfo,
} from '../../codexSupervisor';
import { t } from '../../i18n';
import { themedStyles } from '../../theme';
import { CloseIcon, CopyIcon, FolderIcon } from '../Icons';
import { FileChangesCard } from './FileChangesCard';
import {
  AgentBrandBadge,
  HIVE_PERMISSION_OPTIONS,
  HivePermissionIcon,
  hivePermissionLabel,
  hiveStatusColors,
} from './HiveVisuals';

function formatElapsed(createdAt: number): string {
  const mins = Math.max(1, Math.round((Date.now() - createdAt) / 60000));
  if (mins < 60) return t('{0} 分钟', { '0': String(mins) });
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return t('{0} 小时 {1} 分', { '0': String(h), '1': String(m) });
}

export function RoomDetailsModal({
  visible,
  onClose,
  room,
  agents,
  busy,
  onUpdateSeat,
  onOpenMemberChat,
  onStopAll,
  onDeleteRoom,
  onOpenDiff,
}: {
  visible: boolean;
  onClose: () => void;
  room: DesktopHiveRoom | null;
  agents: HostAgentInfo[];
  busy: boolean;
  onUpdateSeat: (input: {
    seatId: string;
    action: 'mode' | 'model' | 'effort' | 'workspace' | 'add' | 'rebind' | 'swap' | 'remove' | 'rename';
    permissionMode?: HivePermissionMode;
    reasoningEffort?: HiveReasoningEffort | '';
    workspaceCwd?: string;
    useWorktree?: boolean;
    reset?: boolean;
    agentId?: string;
    label?: string;
    model?: string;
  }) => Promise<void>;
  onOpenMemberChat: (member: HiveRoomMember, roomTitle: string) => void;
  onStopAll: () => Promise<void>;
  onDeleteRoom: () => Promise<void>;
  onOpenDiff: (changes: CodexFileChange[], index?: number) => void;
}) {
  const { styles, C, INK, scheme } = useStyles();
  const statusPalette = hiveStatusColors(scheme);
  const [expandedSeatId, setExpandedSeatId] = useState<string>('');
  const [swappingSeatId, setSwappingSeatId] = useState<string>('');
  const [renamingSeatId, setRenamingSeatId] = useState<string>('');
  const [renameDraft, setRenameDraft] = useState<string>('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [copiedCwd, setCopiedCwd] = useState(false);

  if (!room) return null;

  const interactiveAgents = agents.filter(a => a.online && !a.readOnly);
  const anyWorking = room.members.some(m => m.status === 'working');
  const allFileChanges: CodexFileChange[] = [];
  const seenPath = new Set<string>();
  for (const msg of room.messages) {
    if (!Array.isArray(msg.fileChanges)) continue;
    for (const fc of msg.fileChanges) {
      if (!fc?.path || seenPath.has(fc.path)) continue;
      seenPath.add(fc.path);
      allFileChanges.push(fc);
    }
  }

  function confirmRemoveSeat(member: HiveRoomMember) {
    Alert.alert(
      t('移出 {0}？', { '0': member.label }),
      t('它正在处理的任务会放回看板给其他成员；之前的群内发言记录与它的独立对话都会保留。'),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('移出'),
          style: 'destructive',
          onPress: () => {
            setExpandedSeatId('');
            void onUpdateSeat({ seatId: member.seatId, action: 'remove' });
          },
        },
      ],
    );
  }

  function confirmDelete() {
    Alert.alert(
      t('删除群「{0}」？', { '0': room!.title }),
      t('会停止群内正在进行的工作，并删除这个群的讨论记录与任务看板；各 Agent 各自的独立对话与工作区文件都会保留。删除后无法恢复。'),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('删除群'),
          style: 'destructive',
          onPress: () => {
            onClose();
            void onDeleteRoom();
          },
        },
      ],
    );
  }

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.scrimWrap}>
        <Pressable style={styles.scrimTap} onPress={onClose} accessibilityLabel={t('关闭')} />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <Text style={styles.title} numberOfLines={1}>{t('群的详情')}</Text>
              <Text style={styles.sub} numberOfLines={1}>
                {room.title} · {room.mode === 'each' ? t('各想各的') : t('分工做')}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('关闭')}
              onPress={onClose}
              style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
            >
              <CloseIcon size={13} color={C.text} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body}>
            {/* Stats Row (任务 / 发言 / 用时) */}
            <View style={styles.statsRow}>
              <View style={styles.statBox}>
                <Text style={styles.statVal}>
                  {room.tasks.filter(tk => tk.status === 'done').length}/{room.tasks.length}
                </Text>
                <Text style={styles.statLabel}>{t('任务')}</Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statVal}>{room.messages.filter(m => m.senderType !== 'system').length}</Text>
                <Text style={styles.statLabel}>{t('发言')}</Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statVal}>{formatElapsed(room.createdAt)}</Text>
                <Text style={styles.statLabel}>{t('用时')}</Text>
              </View>
            </View>

            {/* Working Folder */}
            {room.cwd ? (
              <>
                <Text style={styles.sectionTitle}>{t('工作目录')}</Text>
                <Pressable
                  onPress={async () => {
                    await Clipboard.setStringAsync(room.cwd!);
                    setCopiedCwd(true);
                    setTimeout(() => setCopiedCwd(false), 1500);
                  }}
                  style={({ pressed }) => [styles.folderCard, pressed && styles.pressed]}
                >
                  <FolderIcon size={16} color={C.text2} />
                  <Text style={styles.folderText} numberOfLines={1}>{room.cwd}</Text>
                  <CopyIcon size={14} color={copiedCwd ? statusPalette.online : C.text2} />
                </Pressable>
              </>
            ) : null}

            {/* Members & Seat Management (DSH Go 2.3.0 multi-instance + per-seat model) */}
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={styles.sectionTitle}>
                {t('成员与权限')} ({room.members.length}/8)
              </Text>
              {interactiveAgents.length > 0 && room.members.length < 8 ? (
                <Pressable
                  testID="room-detail-invite-toggle"
                  disabled={busy}
                  onPress={() => setInviteOpen(prev => !prev)}
                  style={({ pressed }) => [styles.enterChatBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.enterChatText}>{inviteOpen ? t('收起') : `+ ${t('拉人加入')}`}</Text>
                </Pressable>
              ) : null}
            </View>
            {inviteOpen ? (
              <View style={styles.card}>
                <View style={[styles.seatDrawer, { paddingTop: 10 }]}>
                  <Text style={styles.drawerSubTitle}>{t('点击即可再拉一个 Agent 实例入群（支持同后端多席位）')}</Text>
                  <View style={styles.swapRow}>
                    {interactiveAgents.map(cand => (
                      <Pressable
                        key={cand.agentId}
                        testID={`room-detail-add-${cand.agentId}`}
                        disabled={busy}
                        onPress={() => {
                          setInviteOpen(false);
                          void onUpdateSeat({
                            seatId: '__new__',
                            action: 'add',
                            agentId: cand.agentId,
                            permissionMode: 'ask',
                            model: cand.activeModel && cand.activeModel !== 'default' ? cand.activeModel : '',
                          });
                        }}
                        style={({ pressed }) => [styles.swapChip, pressed && styles.pressed]}
                      >
                        <AgentBrandBadge agentId={cand.agentId} size={16} />
                        <Text style={styles.swapChipText}>+ {cand.displayName}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              </View>
            ) : null}
            <View style={styles.card}>
              {room.members.map((member, idx) => {
                const open = expandedSeatId === member.seatId;
                const swapping = swappingSeatId === member.seatId;
                const renaming = renamingSeatId === member.seatId;
                const swapCandidates = interactiveAgents.filter(a => a.agentId !== member.agentId);
                return (
                  <View key={member.seatId} style={[styles.memberBlock, idx > 0 && styles.divider]}>
                    <Pressable
                      onPress={() => {
                        setSwappingSeatId('');
                        setRenamingSeatId('');
                        setExpandedSeatId(open ? '' : member.seatId);
                      }}
                      style={styles.memberRow}
                    >
                      <AgentBrandBadge agentId={member.agentId} size={28} />
                      <View style={styles.memberCopy}>
                        <Text style={styles.memberName} numberOfLines={1}>
                          {member.label}
                          {member.seatId === room.leaderSeatId ? ` · ${t('牵头')}` : ''}
                        </Text>
                        <View style={styles.memberMetaRow}>
                          {member.status === 'working' || member.status === 'waiting' ? (
                            <>
                              <View
                                style={[
                                  styles.memberStatusDot,
                                  { backgroundColor: member.status === 'working' ? statusPalette.busy : statusPalette.waiting },
                                ]}
                              />
                              <Text style={styles.memberMeta} numberOfLines={1}>
                                {member.status === 'working' ? (member.doing || t('在忙')) : t('等你决定')}
                              </Text>
                            </>
                          ) : (
                            <>
                              <HivePermissionIcon mode={member.permissionMode} size={12} color={C.text2} />
                              <Text style={styles.memberMeta} numberOfLines={1}>
                                {hivePermissionLabel(member.permissionMode)}{member.model ? ` · ${member.model.replace(/^auto\//, '')}` : ''}
                              </Text>
                            </>
                          )}
                        </View>
                      </View>
                      <Pressable
                        onPress={() => {
                          onClose();
                          onOpenMemberChat(member, room.title);
                        }}
                        style={({ pressed }) => [styles.enterChatBtn, pressed && styles.pressed]}
                      >
                        <Text style={styles.enterChatText}>{t('进入对话')}</Text>
                      </Pressable>
                    </Pressable>

                    {open ? (
                      <View style={styles.seatDrawer}>
                        <Text style={styles.drawerSubTitle}>{t('动态调整权限')}</Text>
                        <View style={styles.permChips}>
                          {HIVE_PERMISSION_OPTIONS.map(opt => {
                            const selected = (member.permissionMode || 'default') === opt.id;
                            return (
                              <Pressable
                                key={opt.id}
                                disabled={busy}
                                onPress={() => void onUpdateSeat({ seatId: member.seatId, action: 'mode', permissionMode: opt.id })}
                                style={[styles.miniChip, selected && styles.miniChipOn]}
                              >
                                <HivePermissionIcon
                                  mode={opt.id}
                                  size={12}
                                  color={selected ? INK.onPaper : C.text2}
                                />
                                <Text style={[styles.miniChipText, selected && styles.miniChipTextOn]}>
                                  {t(opt.labelKey)}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>

                        {(() => {
                          const ag = agents.find(a => a.agentId === member.agentId);
                          const models = Array.isArray(ag?.models) && ag!.models.length > 0 ? ag!.models.slice(0, 12) : [];
                          if (!models.length) return null;
                          const curModel = member.model || 'default';
                          return (
                            <>
                              <Text style={styles.drawerSubTitle}>{t('独立模型')}</Text>
                              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.permChips}>
                                {['default', ...models.filter(m => m !== 'default')].map(mId => {
                                  const selected = curModel === mId;
                                  return (
                                    <Pressable
                                      key={mId}
                                      disabled={busy}
                                      onPress={() => void onUpdateSeat({ seatId: member.seatId, action: 'model', model: mId })}
                                      style={[styles.miniChip, selected && styles.miniChipOn]}
                                    >
                                      <Text style={[styles.miniChipText, selected && styles.miniChipTextOn]} numberOfLines={1}>
                                        {mId === 'default' ? t('默认模型') : mId.replace(/^auto\//, '')}
                                      </Text>
                                    </Pressable>
                                  );
                                })}
                              </ScrollView>
                            </>
                          );
                        })()}

                        <Text style={styles.drawerSubTitle}>{t('思考强度')}</Text>
                        <View style={styles.permChips}>
                          {([
                            { id: '' as const, label: t('默认') },
                            { id: 'low' as const, label: t('低') },
                            { id: 'medium' as const, label: t('中') },
                            { id: 'high' as const, label: t('高') },
                            { id: 'xhigh' as const, label: t('极深') },
                          ]).map(opt => {
                            const selected = (member.reasoningEffort || '') === opt.id;
                            return (
                              <Pressable
                                key={opt.id || 'default'}
                                disabled={busy}
                                onPress={() => void onUpdateSeat({ seatId: member.seatId, action: 'effort', reasoningEffort: opt.id })}
                                style={[styles.miniChip, selected && styles.miniChipOn]}
                              >
                                <Text style={[styles.miniChipText, selected && styles.miniChipTextOn]}>
                                  {opt.label}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>

                        <Text style={styles.drawerSubTitle}>{t('工作目录隔离 (Git Worktree)')}</Text>
                        <View style={styles.seatActionRow}>
                          {member.workspaceCwd && member.workspaceCwd !== room.cwd ? (
                            <Pressable
                              disabled={busy}
                              onPress={() => void onUpdateSeat({ seatId: member.seatId, action: 'workspace', reset: true })}
                              style={({ pressed }) => [styles.seatBtn, pressed && styles.pressed]}
                            >
                              <Text style={styles.seatBtnText}>{t('恢复共享目录')}</Text>
                            </Pressable>
                          ) : (
                            <Pressable
                              disabled={busy || !room.cwd}
                              onPress={() => void onUpdateSeat({ seatId: member.seatId, action: 'workspace', useWorktree: true })}
                              style={({ pressed }) => [styles.seatBtn, !room.cwd && { opacity: 0.45 }, pressed && styles.pressed]}
                            >
                              <Text style={styles.seatBtnText}>{t('创建独立 Worktree')}</Text>
                            </Pressable>
                          )}
                          {member.workspaceCwd ? (
                            <Text numberOfLines={1} style={[styles.memberMeta, { flex: 1 }]}>
                              {member.workspaceCwd.split(/[\\/]+/).filter(Boolean).pop() || member.workspaceCwd}
                            </Text>
                          ) : null}
                        </View>

                        <View style={styles.seatActionRow}>
                          <Pressable
                            testID={`room-detail-rename-${member.seatId}`}
                            disabled={busy}
                            onPress={() => {
                              setSwappingSeatId('');
                              if (renaming) {
                                setRenamingSeatId('');
                              } else {
                                setRenameDraft(member.label);
                                setRenamingSeatId(member.seatId);
                              }
                            }}
                            style={({ pressed }) => [styles.seatBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.seatBtnText}>{t('自定义改名')}</Text>
                          </Pressable>

                          <Pressable
                            disabled={busy}
                            onPress={() => void onUpdateSeat({ seatId: member.seatId, action: 'rebind' })}
                            style={({ pressed }) => [styles.seatBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.seatBtnText}>{t('重绑新会话')}</Text>
                          </Pressable>

                          {swapCandidates.length > 0 ? (
                            <Pressable
                              disabled={busy}
                              onPress={() => {
                                setRenamingSeatId('');
                                setSwappingSeatId(swapping ? '' : member.seatId);
                              }}
                              style={({ pressed }) => [styles.seatBtn, pressed && styles.pressed]}
                            >
                              <Text style={styles.seatBtnText}>{t('更换 Agent')}</Text>
                            </Pressable>
                          ) : null}

                          {room.members.length > 1 ? (
                            <Pressable
                              disabled={busy}
                              onPress={() => confirmRemoveSeat(member)}
                              style={({ pressed }) => [styles.seatBtnDanger, pressed && styles.pressed]}
                            >
                              <Text style={styles.seatBtnDangerText}>{t('移出群聊')}</Text>
                            </Pressable>
                          ) : null}
                        </View>

                        {renaming ? (
                          <View style={styles.renameWrap}>
                            <Text style={styles.renameHint}>
                              {t('不中断当前会话，改名后可直接 @新昵称 提及')}
                            </Text>
                            <View style={styles.renameRow}>
                              <TextInput
                                value={renameDraft}
                                onChangeText={setRenameDraft}
                                placeholder={t('输入中文或英文昵称（支持空格）')}
                                placeholderTextColor={C.text3}
                                maxLength={40}
                                style={styles.renameInput}
                                returnKeyType="done"
                                onSubmitEditing={() => {
                                  const clean = renameDraft.trim();
                                  if (!clean || busy) return;
                                  setRenamingSeatId('');
                                  void onUpdateSeat({ seatId: member.seatId, action: 'rename', label: clean });
                                }}
                              />
                              <Pressable
                                disabled={busy || !renameDraft.trim()}
                                onPress={() => {
                                  const clean = renameDraft.trim();
                                  if (!clean) return;
                                  setRenamingSeatId('');
                                  void onUpdateSeat({ seatId: member.seatId, action: 'rename', label: clean });
                                }}
                                style={({ pressed }) => [
                                  styles.renameSaveBtn,
                                  (!renameDraft.trim() || busy) && { opacity: 0.45 },
                                  pressed && styles.pressed,
                                ]}
                              >
                                <Text style={styles.renameSaveText}>{t('保存')}</Text>
                              </Pressable>
                            </View>
                          </View>
                        ) : null}

                        {swapping ? (
                          <View style={styles.swapRow}>
                            {swapCandidates.map(cand => (
                              <Pressable
                                key={cand.agentId}
                                disabled={busy}
                                onPress={() => {
                                  setSwappingSeatId('');
                                  void onUpdateSeat({
                                    seatId: member.seatId,
                                    action: 'swap',
                                    agentId: cand.agentId,
                                    label: cand.displayName,
                                  });
                                }}
                                style={({ pressed }) => [styles.swapChip, pressed && styles.pressed]}
                              >
                                <AgentBrandBadge agentId={cand.agentId} size={16} />
                                <Text style={styles.swapChipText}>{cand.displayName}</Text>
                              </Pressable>
                            ))}
                          </View>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>

            {/* Produced File Changes ("产出") */}
            {allFileChanges.length > 0 ? (
              <>
                <Text style={styles.sectionTitle}>
                  {t('产出')} ({allFileChanges.length})
                </Text>
                <FileChangesCard
                  changes={allFileChanges}
                  onOpenDiff={idx => {
                    onClose();
                    onOpenDiff(allFileChanges, idx);
                  }}
                />
              </>
            ) : null}

            {/* Danger / Control Actions */}
            <View style={styles.dangerActions}>
              {anyWorking ? (
                <Pressable
                  disabled={busy}
                  onPress={() => {
                    onClose();
                    void onStopAll();
                  }}
                  style={({ pressed }) => [styles.stopBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.stopBtnText}>{t('全部停下')}</Text>
                </Pressable>
              ) : null}
              <Pressable
                disabled={busy}
                onPress={confirmDelete}
                style={({ pressed }) => [styles.deleteBtn, pressed && styles.pressed]}
              >
                <Text style={styles.deleteBtnText}>{t('删除群')}</Text>
              </Pressable>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const useStyles = themedStyles(({ C, INK, T }) => ({
  scrimWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: C.scrim },
  scrimTap: { flex: 1 },
  sheet: {
    maxHeight: '84%',
    backgroundColor: C.sheet,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingTop: 10,
    paddingBottom: 28,
    ...T.shadow.sheet,
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: C.handle,
    alignSelf: 'center',
    marginBottom: 10,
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
  headerCopy: { flex: 1, minWidth: 0, gap: 2 },
  title: { color: C.text, fontSize: 17, fontWeight: '700' },
  sub: { color: C.text2, fontSize: 12 },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14, gap: 12 },
  statsRow: { flexDirection: 'row', gap: 10 },
  statBox: {
    flex: 1,
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    paddingVertical: 12,
    alignItems: 'center',
    gap: 3,
  },
  statVal: { color: C.text, fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] },
  statLabel: { color: C.text2, fontSize: 11.5 },
  sectionTitle: { color: C.text2, fontSize: 12, fontWeight: '700', paddingHorizontal: 4, marginTop: 2 },
  folderCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
  },
  folderText: { flex: 1, color: C.text, fontSize: 13 },
  card: {
    borderRadius: 18,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    overflow: 'hidden',
  },
  memberBlock: {},
  divider: { borderTopWidth: 1, borderTopColor: C.hairline },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  memberCopy: { flex: 1, minWidth: 0, gap: 2 },
  memberName: { color: C.text, fontSize: 14.5, fontWeight: '600' },
  memberMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  memberStatusDot: { width: 6, height: 6, borderRadius: 3 },
  memberMeta: { color: C.text2, fontSize: 12, flexShrink: 1 },
  enterChatBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  enterChatText: { color: C.text, fontSize: 12, fontWeight: '600' },
  seatDrawer: {
    paddingHorizontal: 14,
    paddingBottom: 12,
    paddingTop: 4,
    backgroundColor: C.sheet2,
    gap: 8,
  },
  drawerSubTitle: { color: C.text2, fontSize: 11.5, fontWeight: '600' },
  permChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  miniChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  miniChipOn: {
    backgroundColor: C.paper,
    borderColor: C.paper,
  },
  miniChipText: { color: C.text2, fontSize: 11.5, fontWeight: '600' },
  miniChipTextOn: { color: INK.onPaper },
  seatActionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  seatBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
  },
  seatBtnText: { color: C.text, fontSize: 12, fontWeight: '600' },
  seatBtnDanger: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: C.recording,
    borderWidth: 1,
    borderColor: C.red,
  },
  seatBtnDangerText: { color: C.red, fontSize: 12, fontWeight: '600' },
  swapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, paddingTop: 2 },
  renameWrap: { gap: 6, marginTop: 4 },
  renameHint: { color: C.text2, fontSize: 11 },
  renameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  renameInput: {
    flex: 1,
    height: 36,
    borderRadius: 10,
    paddingHorizontal: 10,
    backgroundColor: C.field,
    color: C.text,
    fontSize: 13,
  },
  renameSaveBtn: {
    height: 36,
    paddingHorizontal: 13,
    borderRadius: 10,
    backgroundColor: C.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  renameSaveText: { color: INK.onPaper, fontSize: 12.5, fontWeight: '700' },
  swapChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
  },
  swapChipText: { color: C.text, fontSize: 12, fontWeight: '600' },
  dangerActions: { gap: 8, marginTop: 6 },
  stopBtn: {
    height: 44,
    borderRadius: 14,
    backgroundColor: C.recording,
    borderWidth: 1,
    borderColor: C.warning,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopBtnText: { color: C.warning, fontSize: 14, fontWeight: '700' },
  deleteBtn: {
    height: 44,
    borderRadius: 14,
    backgroundColor: C.recording,
    borderWidth: 1,
    borderColor: C.red,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteBtnText: { color: C.red, fontSize: 14, fontWeight: '700' },
  pressed: { opacity: 0.72 },
}), false);
