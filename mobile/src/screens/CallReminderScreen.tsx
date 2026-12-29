import { useEffect, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Page } from '../components/Page';
import { Toggle } from '../components/Toggle';
import { Card, Field, PrimaryButton, SectionLabel } from '../components/UI';
import {
  buildHarkCallAgentMemoryPrompt,
  buildHarkCallAppsScript,
  cancelCallReminder,
  deleteCallReminder,
  endActiveCallReminder,
  fireCallReminderNow,
  hydrateCallReminders,
  scheduleCallReminder,
  updateCallReminderConfig,
  useCallReminders,
  type CallFallbackMode,
  type CallReminderItem,
} from '../callReminder';
import { t, useTranslation } from '../i18n';
import { useStore } from '../store';
import { themedStyles } from '../theme';

const STATUS_LABELS: Record<CallReminderItem['status'], string> = {
  scheduled: '待响铃',
  ringing: '响铃中',
  answered: '已接听',
  missed: '未接听',
  fallback_sent: '已外呼',
  cancelled: '已取消',
  failed: '失败',
};

function formatReminderTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function CallReminderScreen() {
  useTranslation();
  const { styles, C } = useStyles();
  const { config, items, lastEvent, activeCallId } = useCallReminders();
  const { bots, threads, send } = useStore();
  const museBots = bots.filter(bot => bot.nativeBinding?.provider === 'muse');

  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [delayMinutes, setDelayMinutes] = useState('1');
  const [busy, setBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'script' | 'prompt' | ''>('');

  const [callerName, setCallerName] = useState(config.callerName);
  const [twilioSid, setTwilioSid] = useState(config.twilioAccountSid);
  const [twilioToken, setTwilioToken] = useState(config.twilioAuthToken);
  const [twilioFrom, setTwilioFrom] = useState(config.twilioFromNumber);
  const [toPhone, setToPhone] = useState(config.toPhoneNumber);
  const [webhookUrl, setWebhookUrl] = useState(config.webhookUrl);
  const [webhookSecret, setWebhookSecret] = useState(config.webhookSecret);

  useEffect(() => {
    void hydrateCallReminders();
  }, []);

  useEffect(() => {
    setCallerName(config.callerName);
    setTwilioSid(config.twilioAccountSid);
    setTwilioToken(config.twilioAuthToken);
    setTwilioFrom(config.twilioFromNumber);
    setToPhone(config.toPhoneNumber);
    setWebhookUrl(config.webhookUrl);
    setWebhookSecret(config.webhookSecret);
  }, [
    config.callerName,
    config.twilioAccountSid,
    config.twilioAuthToken,
    config.twilioFromNumber,
    config.toPhoneNumber,
    config.webhookUrl,
    config.webhookSecret,
  ]);

  async function saveGatewayConfig() {
    void Haptics.selectionAsync?.().catch(() => undefined);
    await updateCallReminderConfig({
      callerName: callerName.trim() || 'Hermes Bot',
      twilioAccountSid: twilioSid.trim(),
      twilioAuthToken: twilioToken.trim(),
      twilioFromNumber: twilioFrom.trim(),
      toPhoneNumber: toPhone.trim(),
      webhookUrl: webhookUrl.trim(),
      webhookSecret: webhookSecret.trim(),
    });
    Alert.alert(t('已保存'), t('来电提醒通道配置已保存。'));
  }

  async function handleTestCall() {
    if (busy) return;
    setBusy(true);
    void Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    try {
      const testTitle = title.trim() || t('测试来电提醒');
      const testMessage = message.trim() || t('你好，这是来自 Hermes 的语音来电提醒测试，现在可以开始处理你的任务。');
      const res = await fireCallReminderNow({
        title: testTitle,
        message: testMessage,
        callerName: callerName.trim() || config.callerName || 'Hermes Bot',
        source: 'manual',
      });
      if (!res.ok) {
        Alert.alert(t('来电触发失败'), res.error || t('请检查当前设备环境或 Twilio/Webhook 配置。'));
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateReminder(overrideMinutes?: number) {
    const cleanTitle = title.trim() || t('定时电话提醒');
    const cleanMessage = message.trim() || cleanTitle;
    const rawMins = overrideMinutes !== undefined ? overrideMinutes : Number(delayMinutes);
    const mins = Number.isFinite(rawMins) && rawMins > 0 ? rawMins : 1;
    void Haptics.selectionAsync?.().catch(() => undefined);
    await scheduleCallReminder({
      title: cleanTitle,
      message: cleanMessage,
      callerName: callerName.trim() || config.callerName || 'Hermes Bot',
      triggerAt: Date.now() + Math.round(mins * 60 * 1000),
      source: 'manual',
    });
    setTitle('');
    setMessage('');
    Alert.alert(
      t('已预约来电'),
      t('将在 {0} 分钟后调用来电提醒。', { '0': String(mins) }),
    );
  }

  async function handleCopy(kind: 'script' | 'prompt') {
    const text = kind === 'script'
      ? buildHarkCallAppsScript({
          twilioAccountSid: twilioSid,
          twilioAuthToken: twilioToken,
          twilioFromNumber: twilioFrom,
          toPhoneNumber: toPhone,
        })
      : buildHarkCallAgentMemoryPrompt();
    await Clipboard.setStringAsync(text);
    void Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setCopiedKey(kind);
    setTimeout(() => setCopiedKey(prev => (prev === kind ? '' : prev)), 1800);
  }

  function handleTeachMuseCall(botId: string, botName: string) {
    const targetThread = threads.find(row => row.kind === 'bot' && row.botId === botId);
    if (!targetThread) {
      Alert.alert(t('当前未检测到已连接的 Muse 机器人，请先在「原生账号」登录。'));
      return;
    }
    void Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    send(targetThread.id, { text: buildHarkCallAgentMemoryPrompt() });
    Alert.alert(t('已发送'), t('已发送给「{0}」：Muse 学会后即可在回复或定时任务开头带 [call] 主动来电。', { '0': botName }));
  }

  const modeOptions: { id: CallFallbackMode; label: string }[] = [
    { id: 'callkit', label: t('原生 CallKit') },
    { id: 'twilio', label: 'Twilio PSTN' },
    { id: 'webhook', label: 'Webhook' },
  ];

  return (
    <Page title={t('AI 来电提醒')}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
          <Card>
            <View style={styles.cardPad}>
              <Text style={styles.heroTitle}>{t('让 AI 主动给你打电话')}</Text>
              <Text style={styles.heroMeta}>
                {t('支持 iOS 原生 CallKit 来电；国行 iPhone 或 CallKit 不可用时自动弹出应用内全屏振铃界面，接听后可播报内容或一键连通 Muse 实时语音。同时兼容 Twilio 真实电话与 Webhook 锁屏兜底。')}
              </Text>
              <View style={styles.btnRow}>
                <View style={{ flex: 1 }}>
                  <View testID="call-reminder-test-btn">
                    <PrimaryButton
                      label={busy ? t('正在呼叫…') : t('立即测试来电')}
                      disabled={busy}
                      onPress={() => { void handleTestCall(); }}
                    />
                  </View>
                </View>
                {activeCallId ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => { void endActiveCallReminder('manual'); }}
                    style={({ pressed }) => [styles.dangerPill, pressed && styles.pressed]}
                  >
                    <Text style={styles.dangerPillText}>{t('挂断')}</Text>
                  </Pressable>
                ) : null}
              </View>
              <Pressable
                testID="call-reminder-test-inapp-btn"
                accessibilityRole="button"
                onPress={() => {
                  const testTitle = title.trim() || t('应用内来电测试');
                  const testMessage = message.trim() || t('你好，这是国行 iPhone 应用内来电兜底测试，接听后可直接播报或转入实时语音。');
                  void fireCallReminderNow({
                    title: testTitle,
                    message: testMessage,
                    callerName: callerName.trim() || config.callerName || 'Muse',
                    source: 'manual',
                    forceInApp: true,
                  });
                }}
                style={({ pressed }) => [styles.copyPill, pressed && styles.pressed]}
              >
                <Text style={styles.copyPillText}>{t('测试应用内来电')}</Text>
              </Pressable>
              {lastEvent ? (
                <Text style={styles.eventHint}>
                  {t('最近事件：{0} ({1})', { '0': lastEvent.event, '1': lastEvent.reason })}
                </Text>
              ) : null}
            </View>
          </Card>

          <SectionLabel>{t('新建定时来电')}</SectionLabel>
          <Card>
            <View style={styles.cardPad}>
              <Field
                label={t('提醒标题')}
                value={title}
                onChange={setTitle}
                placeholder={t('例如：开会、喝水、检查构建结果')}
              />
              <Field
                label={t('接听后播报内容')}
                value={message}
                onChange={setMessage}
                placeholder={t('接听后会自动朗读两遍（可留空使用标题）')}
              />
              <Text style={styles.subLabel}>{t('快速延时')}</Text>
              <View style={styles.chipRow}>
                {[
                  { mins: 1, label: t('1 分钟') },
                  { mins: 5, label: t('5 分钟') },
                  { mins: 15, label: t('15 分钟') },
                  { mins: 30, label: t('30 分钟') },
                  { mins: 60, label: t('1 小时') },
                ].map(opt => (
                  <Pressable
                    key={opt.mins}
                    accessibilityRole="button"
                    onPress={() => setDelayMinutes(String(opt.mins))}
                    style={[styles.chip, delayMinutes === String(opt.mins) && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, delayMinutes === String(opt.mins) && styles.chipTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <Field
                label={t('自定义延时（分钟）')}
                value={delayMinutes}
                onChange={setDelayMinutes}
                keyboard="numeric"
                placeholder="1"
              />
              <View testID="call-reminder-create-btn">
                <PrimaryButton
                  label={t('预约定时来电')}
                  onPress={() => { void handleCreateReminder(); }}
                />
              </View>
            </View>
          </Card>

          <SectionLabel>{t('自动化联动')}</SectionLabel>
          <Card>
            <View style={styles.switchRow}>
              <View style={styles.switchCopy}>
                <Text style={styles.rowTitle}>{t('Muse 消息指令主动来电')}</Text>
                <Text style={styles.rowMeta}>{t('Muse 回复或定时任务含 [call]、📞 或「来电提醒」时直接响铃来电')}</Text>
              </View>
              <Toggle
                on={config.museCallTriggerEnabled}
                onChange={() => { void updateCallReminderConfig({ museCallTriggerEnabled: !config.museCallTriggerEnabled }); }}
                label={t('Muse 消息指令主动来电')}
              />
            </View>
            <View style={[styles.switchRow, styles.line]}>
              <View style={styles.switchCopy}>
                <Text style={styles.rowTitle}>{t('Muse 定时/主动消息全部来电')}</Text>
                <Text style={styles.rowMeta}>{t('Muse 定时任务主动发来任何新消息时都直接来电提醒')}</Text>
              </View>
              <Toggle
                on={config.museScheduledAutoCall}
                onChange={() => { void updateCallReminderConfig({ museScheduledAutoCall: !config.museScheduledAutoCall }); }}
                label={t('Muse 定时/主动消息全部来电')}
              />
            </View>
            <View style={[styles.switchRow, styles.line]}>
              <View style={styles.switchCopy}>
                <Text style={styles.rowTitle}>{t('蜂巢长任务完成自动来电')}</Text>
                <Text style={styles.rowMeta}>{t('Codex / Claude 任务完成或失败时自动呼叫提醒')}</Text>
              </View>
              <Toggle
                on={config.hiveJobAutoCall}
                onChange={() => { void updateCallReminderConfig({ hiveJobAutoCall: !config.hiveJobAutoCall }); }}
                label={t('蜂巢长任务完成自动来电')}
              />
            </View>
            <View style={[styles.switchRow, styles.line]}>
              <View style={styles.switchCopy}>
                <Text style={styles.rowTitle}>{t('未接听自动改拨外部电话')}</Text>
                <Text style={styles.rowMeta}>{t('CallKit 超时未接时，自动触发 Twilio / Webhook')}</Text>
              </View>
              <Toggle
                on={config.autoFallbackOnMiss}
                onChange={() => { void updateCallReminderConfig({ autoFallbackOnMiss: !config.autoFallbackOnMiss }); }}
                label={t('未接听自动改拨外部电话')}
              />
            </View>
            <View style={[styles.switchRow, styles.line]}>
              <View style={styles.switchCopy}>
                <Text style={styles.rowTitle}>{t('播报重复次数')}</Text>
                <Text style={styles.rowMeta}>{t('借鉴 hark-call 双遍播报策略，防止漏听')}</Text>
              </View>
              <View style={styles.chipRowCompact}>
                {[1, 2, 3].map(n => (
                  <Pressable
                    key={n}
                    accessibilityRole="button"
                    onPress={() => { void updateCallReminderConfig({ repeatCount: n }); }}
                    style={[styles.chipSmall, config.repeatCount === n && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, config.repeatCount === n && styles.chipTextActive]}>
                      {`${n}x`}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          </Card>

          <SectionLabel>{t('来电列表 ({0})', { '0': String(items.length) })}</SectionLabel>
          <Card>
            {items.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.rowMeta}>{t('还没有来电记录，可点上方「立即测试来电」或预约一条。')}</Text>
              </View>
            ) : (
              items.slice(0, 15).map((item, idx) => (
                <View key={item.id} style={[styles.itemRow, idx > 0 && styles.line]}>
                  <View style={styles.switchCopy}>
                    <Text numberOfLines={1} style={styles.rowTitle}>{item.title}</Text>
                    <Text numberOfLines={1} style={styles.rowMeta}>
                      {`${formatReminderTime(item.triggerAt)} · ${t(STATUS_LABELS[item.status])}`}
                      {item.lastError ? ` · ${item.lastError}` : ''}
                    </Text>
                  </View>
                  <View style={styles.itemActions}>
                    {item.status === 'scheduled' ? (
                      <Pressable
                        onPress={() => { void cancelCallReminder(item.id); }}
                        style={styles.ghostBtn}
                      >
                        <Text style={styles.ghostBtnText}>{t('取消')}</Text>
                      </Pressable>
                    ) : (
                      <Pressable
                        onPress={() => {
                          void fireCallReminderNow({
                            id: item.id,
                            title: item.title,
                            message: item.message,
                            callerName: item.callerName,
                            source: item.source,
                          });
                        }}
                        style={styles.ghostBtn}
                      >
                        <Text style={styles.ghostBtnText}>{t('重拨')}</Text>
                      </Pressable>
                    )}
                    <Pressable
                      onPress={() => { void deleteCallReminder(item.id); }}
                      style={styles.ghostBtn}
                    >
                      <Text style={[styles.ghostBtnText, { color: C.red }]}>{t('删除')}</Text>
                    </Pressable>
                  </View>
                </View>
              ))
            )}
          </Card>

          <SectionLabel>{t('hark-call 真实电话 / Webhook 兜底')}</SectionLabel>
          <Card>
            <View style={styles.cardPad}>
              <Text style={styles.subLabel}>{t('默认呼叫通道')}</Text>
              <View style={styles.chipRow}>
                {modeOptions.map(opt => {
                  const active = config.fallbackMode === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      accessibilityRole="button"
                      onPress={() => { void updateCallReminderConfig({ fallbackMode: opt.id }); }}
                      style={[styles.chip, active && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>{opt.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
              <Field label={t('来电显示名称')} value={callerName} onChange={setCallerName} placeholder="Hermes Bot" />
              <Field label="Twilio Account SID" value={twilioSid} onChange={setTwilioSid} placeholder="AC..." />
              <Field label="Twilio Auth Token" value={twilioToken} onChange={setTwilioToken} placeholder="..." secure />
              <Field label={t('主叫号码 (Twilio From)')} value={twilioFrom} onChange={setTwilioFrom} placeholder="+1..." />
              <Field label={t('接听号码 (To)')} value={toPhone} onChange={setToPhone} placeholder="+86..." />
              <Field label="Webhook URL" value={webhookUrl} onChange={setWebhookUrl} placeholder="https://..." />
              <Field label="Webhook Secret" value={webhookSecret} onChange={setWebhookSecret} placeholder={t('可选')} secure />
              <PrimaryButton label={t('保存通道配置')} tone="quiet" onPress={() => { void saveGatewayConfig(); }} />
            </View>
          </Card>

          <SectionLabel>{t('一键让 Muse 学会主动打电话')}</SectionLabel>
          <Card>
            <View style={styles.cardPad}>
              <Text style={styles.rowMeta}>
                {t('自动将 [call] 与「来电提醒」指令发给选中的 Muse 记住，无需手动复制粘贴；也支持直接在对话里说「3分钟后打电话叫我」。')}
              </Text>
              {museBots.length > 0 ? (
                <View style={styles.chipRow}>
                  {museBots.map(bot => (
                    <Pressable
                      key={bot.id}
                      testID={`call-reminder-teach-${bot.id}`}
                      accessibilityRole="button"
                      onPress={() => handleTeachMuseCall(bot.id, bot.name)}
                      style={({ pressed }) => [styles.copyPill, pressed && styles.pressed]}
                    >
                      <Text style={styles.copyPillText}>{t('发送给 {0}', { '0': bot.name })}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : (
                <Text style={styles.rowMeta}>{t('当前未检测到已连接的 Muse 机器人，请先在「原生账号」登录。')}</Text>
              )}
            </View>
          </Card>

          <SectionLabel>{t('一键复制脚本与 AI 记忆')}</SectionLabel>
          <Card>
            <View style={styles.cardPad}>
              <Text style={styles.rowMeta}>
                {t('参考开源项目 hark-call：将下方 Apps Script 粘贴到 Google Apps Script 并每分钟运行，日历标题含 [call]、📞 或「来电提醒」即可自动电话叫醒。')}
              </Text>
              <View style={styles.btnRow}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => { void handleCopy('script'); }}
                  style={({ pressed }) => [styles.copyPill, pressed && styles.pressed]}
                >
                  <Text style={styles.copyPillText}>
                    {copiedKey === 'script' ? t('已复制 Code.gs') : t('复制 Code.gs')}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => { void handleCopy('prompt'); }}
                  style={({ pressed }) => [styles.copyPill, pressed && styles.pressed]}
                >
                  <Text style={styles.copyPillText}>
                    {copiedKey === 'prompt' ? t('已复制提示词') : t('复制 AI 记忆提示词')}
                  </Text>
                </Pressable>
              </View>
            </View>
          </Card>
        </ScrollView>
      </KeyboardAvoidingView>
    </Page>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  body: { padding: 14, gap: 10, paddingBottom: 34 },
  cardPad: { padding: 14, gap: 10 },
  heroTitle: { color: C.text, fontSize: 15, fontWeight: '700' },
  heroMeta: { color: INK.quiet, fontSize: 11.5, lineHeight: 17 },
  subLabel: { color: INK.label, fontSize: 11, fontWeight: '600', marginTop: 2 },
  btnRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  eventHint: { color: INK.quiet, fontSize: 10.5 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chipRowCompact: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.field,
  },
  chipSmall: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.field,
  },
  chipActive: {
    backgroundColor: C.paper,
    borderColor: C.paper,
  },
  chipText: { color: C.text2, fontSize: 11.5, fontWeight: '600' },
  chipTextActive: { color: INK.onPaper },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  switchCopy: { flex: 1, gap: 2 },
  line: { borderTopWidth: 1, borderTopColor: C.hairline },
  rowTitle: { color: C.text, fontSize: 13, fontWeight: '600' },
  rowMeta: { color: INK.quiet, fontSize: 11, lineHeight: 16 },
  emptyBox: { padding: 16, alignItems: 'center' },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  itemActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  ghostBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.border,
  },
  ghostBtnText: { color: C.text2, fontSize: 11, fontWeight: '600' },
  dangerPill: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: C.red,
  },
  dangerPillText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  copyPill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.border,
  },
  copyPillText: { color: C.text, fontSize: 12, fontWeight: '600' },
  pressed: { opacity: 0.72 },
}));
