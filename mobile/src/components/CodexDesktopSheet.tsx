import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, ScrollView, Text, TextInput, View, type ScrollViewInstance } from 'react-native';
import * as Haptics from 'expo-haptics';
import { chatProject, type CodexChat, type CodexChatMessage, type CodexSupervisorStatus } from '../codexSupervisor';
import { t, useTranslation } from '../i18n';
import { useStore } from '../store';
import { themedStyles } from '../theme';
import { BackIcon, CloseIcon, FolderIcon } from './Icons';
import { CodexChatPicker } from './CodexChatPicker';
import { Sheet } from './Sheet';
import { PrimaryButton } from './UI';
import { WorkspaceErrorBanner } from './workspace';

const STATES: Record<string, string> = {
  stopped: '尚未开始',
  paused: '已暂停',
  watching: '正在监督',
  backoff: '等待自动重试',
  attention: '需要处理',
  deliveryUnknown: '正在确认消息送达',
  awaitingCodex: '已发送，等待 Codex',
  disconnected: '电脑连接中断',
  completed: '目标已完成',
};

const CONTINUE_PROMPT_KEY = '请继续当前任务，完成后验证结果并汇报进度。';

const QUICK_FILL_TEMPLATES: Array<{ label: string; prompt: string }> = [
  { label: '汇报进度', prompt: '请简要汇报当前已完成的部分、剩余步骤和阻塞点。' },
  { label: '修复报错', prompt: '请排查最近的报错，完成修复后重新运行测试验证。' },
  { label: '跑测试验证', prompt: '请运行相关测试与检查，确认所有改动无回归。' },
];

export function CodexDesktopSheet({
  visible,
  botId,
  initialChat,
  onClose,
  onOpenSupervisor,
  onAskSupervisor,
}: {
  visible: boolean;
  botId: string;
  initialChat?: CodexChat | null;
  onClose: () => void;
  onOpenSupervisor: (threadId?: string) => void;
  onAskSupervisor?: (prompt: string) => void;
}) {
  useTranslation();
  const { styles, C, INK, scheme } = useStyles();
  const {
    connection,
    modelPicks,
    loadCodexStatus,
    loadCodexMessages,
    sendCodexMessage,
    startCodexWatch,
    pauseCodexWatch,
  } = useStore();
  const connected = connection.status === 'connected';

  const [selected, setSelected] = useState<CodexChat | null>(null);
  const [status, setStatus] = useState<CodexSupervisorStatus | null>(null);
  const [messages, setMessages] = useState<CodexChatMessage[]>([]);
  const [messagesLoadedFor, setMessagesLoadedFor] = useState('');
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messageError, setMessageError] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [sendFeedback, setSendFeedback] = useState('');
  const [watchEditorOpen, setWatchEditorOpen] = useState(false);
  const [watchGoal, setWatchGoal] = useState('');
  const [watchBusy, setWatchBusy] = useState(false);
  const [watchError, setWatchError] = useState('');

  const scopeRef = useRef(0);
  const sendLockRef = useRef(false);
  const msgPendingRef = useRef(false);
  const watchEditorOpenRef = useRef(false);
  const transcriptRef = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    watchEditorOpenRef.current = watchEditorOpen;
  }, [watchEditorOpen]);

  const refreshStatus = useCallback(async () => {
    if (!connected || typeof loadCodexStatus !== 'function') return;
    const token = scopeRef.current;
    try {
      const value = await loadCodexStatus();
      if (scopeRef.current !== token) return;
      setStatus(value);
      if (value.spec?.goal && !watchEditorOpenRef.current) {
        setWatchGoal(prev => prev || value.spec!.goal);
      }
    } catch {
      // Status banner is supplementary; keep session browser usable.
    }
  }, [connected, loadCodexStatus]);

  const refreshMessages = useCallback(async (threadId: string, force = false) => {
    if (!connected || !threadId || typeof loadCodexMessages !== 'function') return;
    if (!force && msgPendingRef.current) return;
    const token = scopeRef.current;
    msgPendingRef.current = true;
    setMessagesLoading(true);
    try {
      const res = await loadCodexMessages(threadId);
      if (scopeRef.current !== token) return;
      setMessages(Array.isArray(res?.messages) ? res.messages : []);
      setMessagesLoadedFor(threadId);
      setMessageError('');
    } catch (err) {
      if (scopeRef.current === token) {
        setMessageError(err instanceof Error ? err.message : t('无法读取会话内容。'));
      }
    } finally {
      if (scopeRef.current === token) {
        msgPendingRef.current = false;
        setMessagesLoading(false);
      }
    }
  }, [connected, loadCodexMessages]);

  useEffect(() => {
    scopeRef.current += 1;
    sendLockRef.current = false;
    msgPendingRef.current = false;
    if (!visible) {
      setSelected(null);
      setDraft('');
      setSendError('');
      setSendFeedback('');
      setMessageError('');
      setWatchEditorOpen(false);
      setWatchError('');
      return;
    }
    if (initialChat?.id) {
      setSelected(initialChat);
    } else {
      setSelected(null);
    }
    setMessages([]);
    setMessagesLoadedFor('');
    setDraft('');
    setSendError('');
    setSendFeedback('');
    setWatchEditorOpen(false);
    setWatchError('');
    void refreshStatus();
  }, [visible, initialChat?.id, connection.url, refreshStatus]);

  useEffect(() => {
    if (!visible || !connected || !selected?.id) return;
    const activeId = selected.id;
    setMessages([]);
    setMessagesLoadedFor('');
    setMessageError('');
    setSendError('');
    setSendFeedback('');
    setWatchEditorOpen(false);
    setWatchError('');
    void refreshMessages(activeId, true);
    const timer = setInterval(() => {
      void refreshMessages(activeId);
    }, 6000);
    return () => clearInterval(timer);
  }, [visible, connected, selected?.id, refreshMessages]);

  async function dispatchPrompt(rawPrompt: string, clearDraftOnSuccess: boolean) {
    const prompt = rawPrompt.trim();
    if (!selected?.id || !prompt || !connected || sendLockRef.current) return;
    if (typeof sendCodexMessage !== 'function') {
      setSendError(t('无法发送到 Codex。'));
      return;
    }
    const token = scopeRef.current;
    sendLockRef.current = true;
    setSending(true);
    setSendError('');
    setSendFeedback('');
    Keyboard.dismiss();
    void Haptics.selectionAsync?.().catch(() => undefined);
    try {
      const result = await sendCodexMessage(selected.id, prompt);
      if (scopeRef.current !== token) return;
      if (result?.status === 'ambiguous') {
        await refreshMessages(selected.id, true);
        if (scopeRef.current === token) {
          setSendError(t('消息可能已经送达，请刷新确认，不要重复发送。'));
        }
        return;
      }
      if (clearDraftOnSuccess) setDraft('');
      setSendFeedback(t('已发送到电脑 Codex，正在等待回复…'));
      await refreshMessages(selected.id, true);
      setTimeout(() => transcriptRef.current?.scrollToEnd({ animated: true }), 60);
    } catch (err) {
      if (scopeRef.current === token) {
        setSendError(err instanceof Error ? err.message : t('无法发送到 Codex。'));
      }
    } finally {
      if (scopeRef.current === token) {
        sendLockRef.current = false;
        setSending(false);
      }
    }
  }

  async function saveWatchForSelected() {
    if (!selected?.id || !watchGoal.trim() || !botId || !connected || watchBusy) return;
    if (typeof startCodexWatch !== 'function') return;
    const token = scopeRef.current;
    setWatchBusy(true);
    setWatchError('');
    Keyboard.dismiss();
    try {
      const saved = status?.spec;
      const pick = modelPicks?.[botId];
      const next = await startCodexWatch({
        threadId: selected.id,
        hostId: 'local',
        profile: botId,
        goal: watchGoal.trim(),
        reviewEnabled: saved?.reviewEnabled ?? true,
        model: saved?.profile === botId ? saved.model || '' : pick?.model || '',
        provider: saved?.profile === botId ? saved.provider || '' : pick?.provider || '',
      });
      if (scopeRef.current !== token) return;
      setStatus(next);
      setWatchEditorOpen(false);
      setSendFeedback(t('已开启电脑监督，任务中断时会自动续做。'));
    } catch (err) {
      if (scopeRef.current === token) {
        setWatchError(err instanceof Error ? err.message : t('无法更新监督任务。'));
      }
    } finally {
      if (scopeRef.current === token) setWatchBusy(false);
    }
  }

  async function pauseActiveWatch() {
    if (!connected || watchBusy || typeof pauseCodexWatch !== 'function') return;
    const token = scopeRef.current;
    setWatchBusy(true);
    setWatchError('');
    try {
      const next = await pauseCodexWatch();
      if (scopeRef.current === token) {
        setStatus(next);
        setSendFeedback(t('已暂停自动监督。'));
      }
    } catch (err) {
      if (scopeRef.current === token) {
        setWatchError(err instanceof Error ? err.message : t('无法更新监督任务。'));
      }
    } finally {
      if (scopeRef.current === token) setWatchBusy(false);
    }
  }

  const watchedId = status?.spec?.threadId || '';
  const isWatchingSelected = Boolean(selected?.id && status?.enabled && watchedId === selected.id);
  const projectLabel = selected ? chatProject(selected) : '';
  const visibleMessages = messages.slice(-24);

  return (
    <Sheet visible={visible} onClose={onClose} avoidKeyboard>
      <View style={styles.root} testID="codex-desktop-sheet">
        <View style={styles.header}>
          {selected ? (
            <Pressable
              testID="codex-sheet-back"
              accessibilityRole="button"
              accessibilityLabel={t('返回项目列表')}
              onPress={() => {
                setSelected(null);
                setWatchEditorOpen(false);
              }}
              style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
            >
              <BackIcon size={15} color={C.text} />
              <Text style={styles.backText}>{t('项目与会话')}</Text>
            </Pressable>
          ) : (
            <View style={styles.headerTitleCol}>
              <Text style={styles.title}>{t('电脑 Codex 项目与会话')}</Text>
              <Text style={styles.subtitle}>{t('选择项目会话可查看进展、直接发消息或让任务继续')}</Text>
            </View>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('关闭')}
            onPress={onClose}
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          >
            <CloseIcon size={16} color={INK.quiet} />
          </Pressable>
        </View>

        {!connected ? (
          <View style={styles.offlineBox}>
            <Text style={styles.offlineText}>{t('连接 Hermes 服务器后即可查看并操作电脑上的 Codex 项目与会话。')}</Text>
            <PrimaryButton
              label={t('前往 Codex 监督页')}
              tone="quiet"
              onPress={() => {
                onClose();
                onOpenSupervisor();
              }}
            />
          </View>
        ) : !selected ? (
          <View style={styles.browserStage}>
            {status?.spec?.threadId ? (
              <View style={styles.watchedBanner} testID="codex-sheet-watched-banner">
                <View style={styles.watchedTop}>
                  <View style={[styles.statusDot, { backgroundColor: status.enabled ? C.green : INK.quiet }]} />
                  <Text style={styles.watchedState} numberOfLines={1}>
                    {t(STATES[status.state] || 'Codex 监督')}
                  </Text>
                  <Text style={styles.watchedMeta}>
                    {t('自动续做次数：{0}', { '0': status.attempts || 0 })}
                  </Text>
                </View>
                <Text style={styles.watchedTitle} numberOfLines={1}>
                  {status.observed?.title || status.spec.threadId}
                </Text>
                <View style={styles.watchedActions}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setSelected({
                      id: status.spec!.threadId,
                      title: status.observed?.title || status.spec!.threadId,
                    })}
                    style={({ pressed }) => [styles.watchedPrimaryBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.watchedPrimaryText}>{t('查看并发送消息')}</Text>
                  </Pressable>
                  {status.enabled ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={watchBusy}
                      onPress={() => void pauseActiveWatch()}
                      style={({ pressed }) => [styles.watchedQuietBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.watchedQuietText}>{t('暂停监督')}</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            ) : null}

            <CodexChatPicker
              value={watchedId}
              onSelect={chat => {
                void Haptics.selectionAsync?.().catch(() => undefined);
                setSelected(chat);
              }}
            />

            <View style={styles.footerBar}>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  onClose();
                  onOpenSupervisor();
                }}
                style={({ pressed }) => [styles.footerLinkBtn, pressed && styles.pressed]}
              >
                <Text style={styles.footerLinkText}>{t('打开完整监督控制台')} ›</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={styles.detailStage} testID="codex-sheet-detail">
            <View style={styles.sessionMetaCard}>
              <View style={styles.sessionMetaTop}>
                <Text style={styles.sessionTitle} numberOfLines={2}>
                  {selected.title || selected.id}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('刷新 Codex 会话内容')}
                  disabled={messagesLoading}
                  onPress={() => void refreshMessages(selected.id, true)}
                  style={({ pressed }) => [styles.refreshPill, pressed && styles.pressed]}
                >
                  <Text style={styles.refreshPillText}>{messagesLoading ? t('刷新中…') : t('刷新')}</Text>
                </Pressable>
              </View>
              <View style={styles.sessionTags}>
                {projectLabel ? (
                  <View style={styles.tagPill}>
                    <FolderIcon size={11} color={INK.quiet} />
                    <Text style={styles.tagText} numberOfLines={1}>{projectLabel}</Text>
                  </View>
                ) : null}
                <View style={[styles.tagPill, selected.status?.type === 'active' && styles.tagPillRunning]}>
                  <View
                    style={[
                      styles.miniDot,
                      { backgroundColor: selected.status?.type === 'active' ? C.green : INK.quiet },
                    ]}
                  />
                  <Text style={[styles.tagText, selected.status?.type === 'active' && styles.tagTextRunning]}>
                    {selected.status?.type === 'active' ? t('正在运行') : t('已有会话')}
                  </Text>
                </View>
                {isWatchingSelected ? (
                  <View style={[styles.tagPill, styles.tagPillRunning]}>
                    <Text style={styles.tagTextRunning}>{t('监督中')}</Text>
                  </View>
                ) : null}
              </View>
            </View>

            <ScrollView
              ref={transcriptRef}
              style={styles.transcript}
              contentContainerStyle={styles.transcriptContent}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
            >
              {messagesLoadedFor !== selected.id && messagesLoading ? (
                <Text style={styles.emptyHint}>{t('读取会话内容中')}</Text>
              ) : visibleMessages.length > 0 ? (
                visibleMessages.map((msg, idx) => {
                  const isUser = msg.role === 'user';
                  return (
                    <View
                      key={`${selected.id}:${idx}`}
                      style={[
                        styles.msgBubble,
                        isUser ? styles.msgUser : styles.msgAssistant,
                        msg.phase === 'progress' && styles.msgProgress,
                      ]}
                    >
                      <Text style={styles.msgRole}>
                        {isUser ? t('你') : msg.phase === 'progress' ? t('Codex 进度') : 'Codex'}
                      </Text>
                      <Text selectable style={styles.msgText}>
                        {msg.content}
                      </Text>
                    </View>
                  );
                })
              ) : (
                <Text style={styles.emptyHint}>{t('此会话暂无消息')}</Text>
              )}
            </ScrollView>

            {messageError ? <WorkspaceErrorBanner message={messageError} /> : null}
            {sendError ? <WorkspaceErrorBanner message={sendError} /> : null}
            {watchError ? <WorkspaceErrorBanner message={watchError} /> : null}
            {sendFeedback ? <Text style={styles.feedbackText}>{sendFeedback}</Text> : null}

            {/* One-tap continue + editable quick prompts */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.quickRow}
              contentContainerStyle={styles.quickRowContent}
              keyboardShouldPersistTaps="handled"
            >
              <Pressable
                testID="codex-sheet-continue"
                accessibilityRole="button"
                disabled={sending}
                onPress={() => void dispatchPrompt(t(CONTINUE_PROMPT_KEY), false)}
                style={({ pressed }) => [styles.continueChip, sending && styles.disabled, pressed && styles.pressed]}
              >
                <Text style={styles.continueChipText}>
                  {sending ? t('发送中') : `▶ ${t('继续任务')}`}
                </Text>
              </Pressable>
              {QUICK_FILL_TEMPLATES.map(item => (
                <Pressable
                  key={item.label}
                  accessibilityRole="button"
                  disabled={sending}
                  onPress={() => {
                    void Haptics.selectionAsync?.().catch(() => undefined);
                    setDraft(t(item.prompt));
                  }}
                  style={({ pressed }) => [styles.templateChip, pressed && styles.pressed]}
                >
                  <Text style={styles.templateChipText}>{t(item.label)}</Text>
                </Pressable>
              ))}
            </ScrollView>

            {/* Direct message input to desktop Codex */}
            <View style={styles.composerRow}>
              <TextInput
                testID="codex-sheet-input"
                value={draft}
                onChangeText={setDraft}
                multiline
                maxLength={8000}
                editable={!sending}
                keyboardAppearance={scheme}
                placeholder={t('输入消息，直接发送到电脑 Codex…')}
                placeholderTextColor={INK.meta}
                style={styles.composerInput}
              />
              <Pressable
                testID="codex-sheet-send"
                accessibilityRole="button"
                accessibilityLabel={t('发送')}
                disabled={sending || !draft.trim()}
                onPress={() => void dispatchPrompt(draft, true)}
                style={({ pressed }) => [
                  styles.sendBtn,
                  (sending || !draft.trim()) && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.sendBtnText}>{sending ? t('发送中') : t('发送')}</Text>
              </Pressable>
            </View>

            {watchEditorOpen ? (
              <View style={styles.watchBox} testID="codex-sheet-watch-form">
                <Text style={styles.watchLabel}>{t('自动监督目标（电脑中断或报错时自动续做）')}</Text>
                <TextInput
                  value={watchGoal}
                  onChangeText={setWatchGoal}
                  multiline
                  maxLength={4000}
                  editable={!watchBusy}
                  keyboardAppearance={scheme}
                  placeholder={t('说明任务完成标准、要检查的问题和允许自动纠正的范围。')}
                  placeholderTextColor={INK.meta}
                  style={styles.watchInput}
                />
                <View style={styles.watchFormBtns}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={watchBusy}
                    onPress={() => setWatchEditorOpen(false)}
                    style={({ pressed }) => [styles.watchedQuietBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.watchedQuietText}>{t('取消')}</Text>
                  </Pressable>
                  <Pressable
                    testID="codex-sheet-watch-save"
                    accessibilityRole="button"
                    disabled={watchBusy || !watchGoal.trim()}
                    onPress={() => void saveWatchForSelected()}
                    style={({ pressed }) => [
                      styles.watchedPrimaryBtn,
                      (watchBusy || !watchGoal.trim()) && styles.disabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.watchedPrimaryText}>
                      {watchBusy ? t('保存中…') : t('开始监督')}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <View style={styles.detailFooter}>
                {isWatchingSelected ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={watchBusy}
                    onPress={() => void pauseActiveWatch()}
                    style={({ pressed }) => [styles.footerPill, pressed && styles.pressed]}
                  >
                    <Text style={styles.footerPillText}>{t('暂停监督')}</Text>
                  </Pressable>
                ) : (
                  <Pressable
                    testID="codex-sheet-set-watch"
                    accessibilityRole="button"
                    onPress={() => {
                      setWatchGoal(prev => prev || status?.spec?.goal || t('完成当前任务并验证结果。'));
                      setWatchEditorOpen(true);
                    }}
                    style={({ pressed }) => [styles.footerPill, pressed && styles.pressed]}
                  >
                    <Text style={styles.footerPillText}>{t('设为自动监督')}</Text>
                  </Pressable>
                )}

                {onAskSupervisor ? (
                  <Pressable
                    testID="codex-sheet-handoff"
                    accessibilityRole="button"
                    onPress={() => {
                      const title = selected.title || selected.id;
                      onClose();
                      onAskSupervisor(
                        t('请查看电脑上的 Codex 会话「{0}」（ID: {1}），同步当前进展并告诉我下一步建议。', {
                          '0': title,
                          '1': selected.id,
                        }),
                      );
                    }}
                    style={({ pressed }) => [styles.footerPill, pressed && styles.pressed]}
                  >
                    <Text style={styles.footerPillText}>{t('让手机助手跟进')}</Text>
                  </Pressable>
                ) : null}

                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    const id = selected.id;
                    onClose();
                    onOpenSupervisor(id);
                  }}
                  style={({ pressed }) => [styles.footerLinkBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.footerLinkText}>{t('完整设置')} ›</Text>
                </Pressable>
              </View>
            )}
          </View>
        )}
      </View>
    </Sheet>
  );
}

const useStyles = themedStyles(({ C, INK, T }) => ({
  root: { paddingHorizontal: T.space.xxl, paddingTop: T.space.xl, paddingBottom: 14, gap: T.space.lg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: T.space.lg },
  headerTitleCol: { flex: 1, minWidth: 0, gap: T.space.xxs },
  title: { color: C.text, fontSize: 16, lineHeight: 21, fontWeight: '700', letterSpacing: -0.25 },
  subtitle: { color: INK.quiet, fontSize: T.type.bodySm, lineHeight: 16 },
  backBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: T.space.sm, paddingRight: T.space.md },
  backText: { color: C.text, fontSize: 14, fontWeight: '600' },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
  },
  pressed: { opacity: T.motion.pressOpacity },
  disabled: { opacity: 0.45 },

  offlineBox: { gap: T.space.xl, paddingVertical: 14 },
  offlineText: { color: C.text2, fontSize: 13.5, lineHeight: 20 },

  browserStage: { gap: T.space.lg },
  watchedBanner: {
    padding: T.space.xl,
    borderRadius: T.radius.card,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: T.space.sm,
  },
  watchedTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusDot: { width: 7, height: 7, borderRadius: 3.5 },
  watchedState: { color: C.text, fontSize: 12, fontWeight: '600', flex: 1 },
  watchedMeta: { color: INK.quiet, fontSize: 11 },
  watchedTitle: { color: C.text, fontSize: 13.5, fontWeight: '600' },
  watchedActions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  watchedPrimaryBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
    backgroundColor: C.text,
  },
  watchedPrimaryText: { color: C.bg, fontSize: 12, fontWeight: '600' },
  watchedQuietBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  watchedQuietText: { color: C.text, fontSize: 12, fontWeight: '500' },

  detailStage: { gap: 9 },
  sessionMetaCard: {
    padding: 11,
    borderRadius: 14,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: 7,
  },
  sessionMetaTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  sessionTitle: { flex: 1, color: C.text, fontSize: 14, lineHeight: 19, fontWeight: '700' },
  refreshPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  refreshPillText: { color: C.text2, fontSize: 11.5, fontWeight: '600' },
  sessionTags: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  tagPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    maxWidth: 200,
  },
  tagPillRunning: { backgroundColor: C.selected },
  miniDot: { width: 6, height: 6, borderRadius: 3 },
  tagText: { color: INK.quiet, fontSize: 11, fontWeight: '500' },
  tagTextRunning: { color: C.green, fontSize: 11, fontWeight: '600' },

  transcript: {
    maxHeight: 220,
    borderRadius: 14,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  transcriptContent: { padding: 10, gap: 8 },
  emptyHint: { color: INK.quiet, fontSize: 12.5, textAlign: 'center', paddingVertical: 22 },
  msgBubble: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 12, gap: 3 },
  msgUser: { backgroundColor: C.selected, alignSelf: 'flex-end', maxWidth: '88%' },
  msgAssistant: { backgroundColor: C.cardRaised, alignSelf: 'flex-start', maxWidth: '94%' },
  msgProgress: { opacity: 0.78 },
  msgRole: { color: INK.quiet, fontSize: 10.5, fontWeight: '600' },
  msgText: { color: C.text, fontSize: 13, lineHeight: 18 },

  errorText: { color: C.red, fontSize: 12, lineHeight: 17 },
  feedbackText: { color: C.green, fontSize: 12, lineHeight: 17, fontWeight: '500' },

  quickRow: { flexGrow: 0 },
  quickRowContent: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 2 },
  continueChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
    backgroundColor: C.text,
  },
  continueChipText: { color: C.bg, fontSize: 12, fontWeight: '700' },
  templateChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  templateChipText: { color: C.text, fontSize: 12, fontWeight: '500' },

  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  composerInput: {
    flex: 1,
    minHeight: 40,
    maxHeight: 96,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 14,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
    color: C.text,
    fontSize: 13.5,
  },
  sendBtn: {
    minHeight: 40,
    paddingHorizontal: 15,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.green,
  },
  sendBtnText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },

  watchBox: {
    padding: 11,
    borderRadius: 14,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: 8,
  },
  watchLabel: { color: C.text, fontSize: 12, fontWeight: '600' },
  watchInput: {
    minHeight: 64,
    maxHeight: 110,
    padding: 10,
    borderRadius: 10,
    backgroundColor: C.cardRaised,
    color: C.text,
    fontSize: 13,
    textAlignVertical: 'top',
  },
  watchFormBtns: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },

  detailFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 7,
    paddingTop: 2,
  },
  footerPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  footerPillText: { color: C.text, fontSize: 11.5, fontWeight: '600' },
  footerBar: { flexDirection: 'row', justifyContent: 'flex-end', paddingTop: 2 },
  footerLinkBtn: { marginLeft: 'auto', paddingVertical: 6, paddingHorizontal: 4 },
  footerLinkText: { color: INK.quiet, fontSize: 12, fontWeight: '500' },
}), false);
