import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useIsFocused, useRoute, type RouteProp } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BackIcon,
  CheckIcon,
  ChevronIcon,
  CloseIcon,
  MonitorIcon,
  PhotoIcon,
  RefreshIcon,
  ShieldIcon,
  SparklesIcon,
  StopIcon,
  ToolsIcon,
} from '../components/Icons';
import { Toggle } from '../components/Toggle';
import { ThemeBackdrop } from '../components/ThemeBackdrop';
import { t, useTranslation } from '../i18n';
import { useAppNavigation, type RootStackParamList } from '../nav';
import type { PhonePilotEngineMode } from '../phonePilot';
import {
  clearPhonePilotHistory,
  hydratePhonePilotConfig,
  probePhonePilotEngines,
  resumePhonePilotTask,
  runCaptureSelfTest,
  runTouchSelfTest,
  startPhonePilotTask,
  stopPhonePilotTask,
  updatePhonePilotConfig,
  usePhonePilot,
} from '../phonePilotStore';
import { useStore } from '../store';
import { RADIUS, themedStyles } from '../theme';

type MuseAccountOption = {
  accountId: string;
  botName: string;
  email?: string;
  primary?: boolean;
};

export function PhonePilotScreen() {
  useTranslation();
  const { styles, C, INK } = useStyles();
  const insets = useSafeAreaInsets();
  const navigation = useAppNavigation();
  const focused = useIsFocused();
  const route = useRoute<RouteProp<RootStackParamList, 'PhonePilot'>>();
  const { bots = [] } = useStore();
  const pilot = usePhonePilot();

  const museAccounts = useMemo<MuseAccountOption[]>(() => {
    const byAcc = new Map<string, MuseAccountOption>();
    for (const bot of bots) {
      const binding = bot.nativeBinding;
      if (!binding || binding.provider !== 'muse' || !binding.accountId) continue;
      const existing = byAcc.get(binding.accountId);
      const option: MuseAccountOption = {
        accountId: binding.accountId,
        botName: bot.name || binding.name || 'Muse',
        email: binding.accountEmail,
        primary: Boolean(bot.primary || binding.isPrimary || existing?.primary),
      };
      if (!existing || (bot.primary && !existing.primary)) {
        byAcc.set(binding.accountId, option);
      }
    }
    return [...byAcc.values()].sort((a, b) => Number(Boolean(b.primary)) - Number(Boolean(a.primary)));
  }, [bots]);

  const [selectedAccountId, setSelectedAccountId] = useState<string>(() => route.params?.accountId || '');
  const [taskInput, setTaskInput] = useState<string>('');
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [previewBase64, setPreviewBase64] = useState<string>('');
  const [vncHostDraft, setVncHostDraft] = useState<string>(pilot.config.vncHost);
  const [vncPortDraft, setVncPortDraft] = useState<string>(String(pilot.config.vncPort));
  const [vncPasswordDraft, setVncPasswordDraft] = useState<string>(pilot.config.vncPassword);
  const [maxStepsDraft, setMaxStepsDraft] = useState<string>(String(pilot.config.maxSteps));

  useEffect(() => {
    void hydratePhonePilotConfig();
  }, []);

  useEffect(() => {
    setVncHostDraft(pilot.config.vncHost);
    setVncPortDraft(String(pilot.config.vncPort));
    setVncPasswordDraft(pilot.config.vncPassword);
    setMaxStepsDraft(String(pilot.config.maxSteps));
  }, [pilot.config.maxSteps, pilot.config.vncHost, pilot.config.vncPassword, pilot.config.vncPort]);

  useEffect(() => {
    if (route.params?.accountId && museAccounts.some(a => a.accountId === route.params?.accountId)) {
      setSelectedAccountId(route.params.accountId);
      return;
    }
    if (!selectedAccountId || !museAccounts.some(a => a.accountId === selectedAccountId)) {
      if (pilot.activeAccountId && museAccounts.some(a => a.accountId === pilot.activeAccountId)) {
        setSelectedAccountId(pilot.activeAccountId);
      } else if (museAccounts[0]) {
        setSelectedAccountId(museAccounts[0].accountId);
      }
    }
  }, [museAccounts, pilot.activeAccountId, route.params?.accountId, selectedAccountId]);

  useEffect(() => {
    if (focused && !pilot.probeResult && !pilot.probing) {
      void probePhonePilotEngines();
    }
  }, [focused, pilot.probeResult, pilot.probing]);

  const selectedAccount = museAccounts.find(a => a.accountId === selectedAccountId) || museAccounts[0];
  const isBusy = pilot.status === 'running' || pilot.status === 'waiting_user';
  const vncReady = pilot.probeResult?.trollvnc.ok === true;
  const nativeCaptureOk = pilot.probeResult?.native.captureReady === true;
  const nativeHidOk = pilot.probeResult?.native.hidReady === true;

  const statusBadge = useMemo(() => {
    switch (pilot.status) {
      case 'running':
        return { label: t('正在操控中'), bg: '#2563eb22', color: '#2563eb' };
      case 'waiting_user':
        return { label: t('等待你确认'), bg: '#f59e0b24', color: '#d97706' };
      case 'done':
        return { label: t('已完成'), bg: '#10b98122', color: '#059669' };
      case 'error':
        return { label: t('执行异常'), bg: '#ef444422', color: '#ef4444' };
      case 'stopped':
        return { label: t('已停止'), bg: C.field, color: INK.quiet };
      default:
        return { label: vncReady ? t('TrollVNC 就绪') : t('待检测'), bg: vncReady ? '#10b98120' : C.field, color: vncReady ? '#059669' : INK.quiet };
    }
  }, [C.field, INK.quiet, pilot.status, vncReady]);

  const engineOptions: { id: PhonePilotEngineMode; title: string; sub: string }[] = [
    { id: 'auto', title: t('智能双引擎'), sub: t('优先 TrollVNC') },
    { id: 'trollvnc', title: 'TrollVNC', sub: t('本机回环') },
    { id: 'native', title: t('内置原生'), sub: t('实验直连') },
  ];

  const quickPresets = [
    { label: t('打开系统设置'), prompt: t('打开手机“设置”，查看当前已连接的 Wi-Fi 名称并向我汇报。') },
    { label: t('分析当前屏幕'), prompt: t('查看当前手机屏幕显示的内容，向我总结关键信息后结束。') },
    { label: t('回到桌面'), prompt: t('回到 iPhone 主屏幕桌面后结束。') },
  ];

  const commitAdvancedSettings = () => {
    const portNum = Number(vncPortDraft);
    const stepsNum = Number(maxStepsDraft);
    void updatePhonePilotConfig({
      vncHost: vncHostDraft.trim() || '127.0.0.1',
      vncPort: Number.isFinite(portNum) ? portNum : 5901,
      vncPassword: vncPasswordDraft,
      maxSteps: Number.isFinite(stepsNum) ? stepsNum : 15,
    });
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <ThemeBackdrop />
      <View style={styles.nav}>
        <Pressable
          testID="phone-pilot-back-btn"
          style={({ pressed }) => [styles.navIcon, pressed && styles.navPressed]}
          onPress={() => navigation.goBack()}
          accessibilityLabel={t('返回')}
        >
          <BackIcon size={17} />
        </Pressable>
        <View style={styles.navCenter}>
          <Text style={styles.navTitle}>{t('手机操控')}</Text>
          <Text style={styles.navSub}>{t('免电脑 · 双引擎跨 App 接管')}</Text>
        </View>
        <View style={[styles.headerPill, { backgroundColor: statusBadge.bg }]}>
          <Text style={[styles.headerPillText, { color: statusBadge.color }]}>{statusBadge.label}</Text>
        </View>
      </View>

      <KeyboardAvoidingView style={styles.flexOne} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[styles.scrollBody, { paddingBottom: Math.max(24, insets.bottom + 18) }]}
          keyboardShouldPersistTaps="handled"
        >
          {/* Engine Mode & Health Card */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={styles.cardTitleRow}>
                <MonitorIcon size={16} color={C.blue} />
                <Text style={styles.cardTitle}>{t('操控引擎与本机状态')}</Text>
              </View>
              <Pressable
                testID="phone-pilot-probe-btn"
                disabled={pilot.probing}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  commitAdvancedSettings();
                  void probePhonePilotEngines();
                }}
                style={({ pressed }) => [styles.smallActionBtn, pressed && styles.pressed]}
              >
                {pilot.probing ? (
                  <ActivityIndicator size="small" color={C.blue} />
                ) : (
                  <RefreshIcon size={13} color={C.blue} />
                )}
                <Text style={styles.smallActionText}>{pilot.probing ? t('检测中…') : t('一键检测')}</Text>
              </Pressable>
            </View>

            <View style={styles.segmented}>
              {engineOptions.map(opt => {
                const selected = pilot.config.engineMode === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    testID={`phone-pilot-engine-${opt.id}`}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      void updatePhonePilotConfig({ engineMode: opt.id });
                    }}
                    style={[styles.segmentItem, selected && styles.segmentItemActive]}
                  >
                    <Text style={[styles.segmentTitle, selected && styles.segmentTitleActive]}>{opt.title}</Text>
                    <Text style={[styles.segmentSub, selected && styles.segmentSubActive]}>{opt.sub}</Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.engineStatusGrid}>
              <View style={styles.engineStatusTile}>
                <View style={styles.engineStatusTop}>
                  <View style={[styles.statusDot, { backgroundColor: vncReady ? '#10b981' : '#f59e0b' }]} />
                  <Text style={styles.engineStatusName}>TrollVNC ({pilot.config.vncHost}:{pilot.config.vncPort})</Text>
                </View>
                <Text style={styles.engineStatusDetail} numberOfLines={2}>
                  {vncReady
                    ? t('已连通 · {0}x{1} · {2}ms', {
                        '0': String(pilot.probeResult?.trollvnc.width || 0),
                        '1': String(pilot.probeResult?.trollvnc.height || 0),
                        '2': String(pilot.probeResult?.trollvnc.latencyMs || 0),
                      })
                    : (pilot.probeResult?.trollvnc.error || t('请在巨魔 TrollVNC 中开启本地服务'))}
                </Text>
              </View>

              <View style={styles.engineStatusTile}>
                <View style={styles.engineStatusTop}>
                  <View style={[styles.statusDot, { backgroundColor: nativeCaptureOk && nativeHidOk ? '#10b981' : '#64748b' }]} />
                  <Text style={styles.engineStatusName}>{t('内置原生引擎')}</Text>
                </View>
                <Text style={styles.engineStatusDetail} numberOfLines={2}>
                  {pilot.probeResult
                    ? t('截屏 {0} · 触控 {1} · 切App {2}', {
                        '0': nativeCaptureOk ? '✓' : '×',
                        '1': nativeHidOk ? '?' : '×',
                        '2': pilot.probeResult.native.launchReady ? '✓' : '×',
                      })
                    : t('点击右上角检测真机原生权限')}
                </Text>
              </View>
            </View>
          </View>

          {/* Unified Persistent Control Permissions */}
          <View testID="phone-pilot-permissions-card" style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={styles.cardTitleRow}>
                <ShieldIcon size={16} color={C.blue} />
                <Text style={styles.cardTitle}>{t('操控权限')}</Text>
              </View>
              <View style={[styles.headerPill, { backgroundColor: '#2563eb14' }]}>
                <Text style={[styles.headerPillText, { color: C.blue }]}>{t('停止后保留')}</Text>
              </View>
            </View>

            <View style={styles.switchRow}>
              <View style={styles.switchCopy}>
                <Text style={styles.switchTitle}>{t('触控点击与滑动')}</Text>
                <Text style={styles.switchSub}>{t('允许点击、双击、长按与滑动屏幕')}</Text>
              </View>
              <Toggle
                on={pilot.config.allowTouch}
                onChange={() => void updatePhonePilotConfig({ allowTouch: !pilot.config.allowTouch })}
                label={t('触控点击与滑动')}
              />
            </View>

            <View style={styles.switchRow}>
              <View style={styles.switchCopy}>
                <Text style={styles.switchTitle}>{t('文本输入与粘贴')}</Text>
                <Text style={styles.switchSub}>{t('允许向输入框粘贴并提交文字')}</Text>
              </View>
              <Toggle
                on={pilot.config.allowTypeText}
                onChange={() => void updatePhonePilotConfig({ allowTypeText: !pilot.config.allowTypeText })}
                label={t('文本输入与粘贴')}
              />
            </View>

            <View style={styles.switchRow}>
              <View style={styles.switchCopy}>
                <Text style={styles.switchTitle}>{t('打开与切换应用')}</Text>
                <Text style={styles.switchSub}>{t('允许跳转到其他 App 或返回桌面')}</Text>
              </View>
              <Toggle
                on={pilot.config.allowOpenApp}
                onChange={() => void updatePhonePilotConfig({ allowOpenApp: !pilot.config.allowOpenApp })}
                label={t('打开与切换应用')}
              />
            </View>

            <View style={styles.switchRow}>
              <View style={styles.switchCopy}>
                <Text style={styles.switchTitle}>{t('允许操作 Hermes Bot 自身')}</Text>
                <Text style={styles.switchSub}>{t('允许在当前应用内点击按钮（含紧急停止）')}</Text>
              </View>
              <Toggle
                on={pilot.config.allowSelfControl}
                onChange={() => void updatePhonePilotConfig({ allowSelfControl: !pilot.config.allowSelfControl })}
                label={t('允许操作 Hermes Bot 自身')}
              />
            </View>

            <View style={styles.switchRow}>
              <View style={styles.switchCopy}>
                <Text style={styles.switchTitle}>{t('支付 / 密码 / 验证码自动暂停')}</Text>
                <Text style={styles.switchSub}>{t('遇到高危操作或人机校验时自动停下交由你本人确认')}</Text>
              </View>
              <Toggle
                on={pilot.config.requireConfirmSensitive}
                onChange={() => void updatePhonePilotConfig({ requireConfirmSensitive: !pilot.config.requireConfirmSensitive })}
                label={t('支付 / 密码 / 验证码自动暂停')}
              />
            </View>
          </View>

          {/* Safety Pause Banner when waiting for user confirmation */}
          {pilot.status === 'waiting_user' && pilot.pauseInfo ? (
            <View testID="phone-pilot-pause-card" style={styles.pauseCard}>
              <View style={styles.pauseHeader}>
                <ShieldIcon size={18} color="#d97706" />
                <Text style={styles.pauseTitle}>{t('安全保护已暂停（第 {0} 步）', { '0': String(pilot.pauseInfo.step) })}</Text>
              </View>
              <Text style={styles.pauseReason}>{pilot.pauseInfo.reason}</Text>
              {pilot.pauseInfo.thought ? (
                <Text style={styles.pauseThought}>{t('Muse 观察：{0}', { '0': pilot.pauseInfo.thought })}</Text>
              ) : null}
              <View style={styles.pauseActions}>
                <Pressable
                  testID="phone-pilot-resume-manual-btn"
                  onPress={() => {
                    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
                    resumePhonePilotTask('resume_after_manual');
                  }}
                  style={({ pressed }) => [styles.pausePrimaryBtn, pressed && styles.pressed]}
                >
                  <CheckIcon size={14} color="#fff" />
                  <Text style={styles.pausePrimaryText}>{t('我已手动处理，继续')}</Text>
                </Pressable>
                {!pilot.pauseInfo.isCaptcha && pilot.pauseInfo.proposedAction.type !== 'ask_user' ? (
                  <Pressable
                    testID="phone-pilot-resume-exec-btn"
                    onPress={() => resumePhonePilotTask('execute_proposed')}
                    style={({ pressed }) => [styles.pauseSecondaryBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.pauseSecondaryText}>{t('允许执行这一步')}</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  testID="phone-pilot-pause-stop-btn"
                  onPress={() => stopPhonePilotTask()}
                  style={({ pressed }) => [styles.pauseStopBtn, pressed && styles.pressed]}
                >
                  <StopIcon size={12} color="#ef4444" />
                  <Text style={styles.pauseStopText}>{t('停止')}</Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {/* Muse Task Launcher Card */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={styles.cardTitleRow}>
                <SparklesIcon size={16} color="#8b5cf6" />
                <Text style={styles.cardTitle}>{t('下达手机操控任务')}</Text>
              </View>
              {selectedAccount ? (
                <Text style={styles.accountTag}>{selectedAccount.botName}</Text>
              ) : null}
            </View>

            {museAccounts.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.accountChips}>
                {museAccounts.map(acc => {
                  const active = acc.accountId === (selectedAccount?.accountId || '');
                  return (
                    <Pressable
                      key={acc.accountId}
                      disabled={isBusy}
                      onPress={() => setSelectedAccountId(acc.accountId)}
                      style={[styles.accountChip, active && styles.accountChipActive]}
                    >
                      <Text style={[styles.accountChipText, active && styles.accountChipTextActive]}>
                        {acc.botName}{acc.primary ? ` · ${t('主')}` : ''}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : (
              <View style={styles.warningBox}>
                <Text style={styles.warningText}>{t('尚未绑定 Muse 账号，请先在“账号管理”登录 Muse 后再使用手机操控。')}</Text>
                <Pressable
                  onPress={() => navigation.navigate('NativeAccounts', { provider: 'muse' })}
                  style={({ pressed }) => [styles.smallActionBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.smallActionText}>{t('去绑定账号')}</Text>
                </Pressable>
              </View>
            )}

            <TextInput
              testID="phone-pilot-task-input"
              value={taskInput}
              onChangeText={setTaskInput}
              editable={!isBusy}
              multiline
              placeholder={t('例如：打开小红书搜索苏州园林攻略，翻两页后帮我总结精华路线')}
              placeholderTextColor={INK.quiet}
              style={styles.taskInput}
            />

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.presetRow}>
              {quickPresets.map(preset => (
                <Pressable
                  key={preset.label}
                  disabled={isBusy}
                  onPress={() => setTaskInput(preset.prompt)}
                  style={({ pressed }) => [styles.presetChip, pressed && styles.pressed]}
                >
                  <Text style={styles.presetChipText}>{preset.label}</Text>
                </Pressable>
              ))}
            </ScrollView>

            {pilot.phaseText ? (
              <View style={styles.phaseBar}>
                <ActivityIndicator size="small" color={C.blue} />
                <Text style={styles.phaseText}>{pilot.phaseText}</Text>
              </View>
            ) : null}

            {pilot.errorMessage ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{pilot.errorMessage}</Text>
              </View>
            ) : null}

            {pilot.summary && pilot.status === 'done' ? (
              <View style={styles.summaryBox}>
                <Text style={styles.summaryLabel}>{t('任务结果')}</Text>
                <Text style={styles.summaryText}>{pilot.summary}</Text>
              </View>
            ) : null}

            <View style={styles.primaryBtnRow}>
              {isBusy ? (
                <Pressable
                  testID="phone-pilot-stop-btn"
                  onPress={() => {
                    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
                    stopPhonePilotTask();
                  }}
                  style={({ pressed }) => [styles.stopBtn, pressed && styles.pressed]}
                >
                  <StopIcon size={14} color="#fff" />
                  <Text style={styles.stopBtnText}>{t('紧急停止接管')}</Text>
                </Pressable>
              ) : (
                <Pressable
                  testID="phone-pilot-start-btn"
                  disabled={!selectedAccount || !taskInput.trim()}
                  onPress={() => {
                    if (!selectedAccount) return;
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
                    commitAdvancedSettings();
                    void startPhonePilotTask({
                      accountId: selectedAccount.accountId,
                      botName: selectedAccount.botName,
                      task: taskInput,
                    });
                  }}
                  style={({ pressed }) => [
                    styles.startBtn,
                    (!selectedAccount || !taskInput.trim()) && styles.btnDisabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <SparklesIcon size={15} color="#fff" />
                  <Text style={styles.startBtnText}>{t('让 Muse 开始接管手机')}</Text>
                </Pressable>
              )}
            </View>
          </View>

          {/* Execution Step Timeline */}
          {pilot.steps.length > 0 ? (
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <Text style={styles.cardTitle}>{t('操控轨迹（{0} 步）', { '0': String(pilot.steps.length) })}</Text>
                {!isBusy ? (
                  <Pressable onPress={() => clearPhonePilotHistory()} style={({ pressed }) => [styles.clearBtn, pressed && styles.pressed]}>
                    <Text style={styles.clearBtnText}>{t('清空记录')}</Text>
                  </Pressable>
                ) : null}
              </View>

              <View style={styles.timelineList}>
                {pilot.steps.map(item => (
                  <View key={`${item.step}-${item.at}`} style={styles.stepRow}>
                    {item.screenshotBase64 ? (
                      <Pressable onPress={() => setPreviewBase64(item.screenshotBase64 || '')}>
                        <Image
                          source={{ uri: `data:image/jpeg;base64,${item.screenshotBase64}` }}
                          style={styles.stepThumb}
                        />
                      </Pressable>
                    ) : null}
                    <View style={styles.stepBody}>
                      <View style={styles.stepTopLine}>
                        <Text style={styles.stepNum}>#{item.step}</Text>
                        <View style={styles.stepActionPill}>
                          <Text style={styles.stepActionText}>{item.actionLabel}</Text>
                        </View>
                        <Text style={styles.stepEngineTag}>{item.engine}</Text>
                      </View>
                      {item.thought ? (
                        <Text style={styles.stepThought} numberOfLines={3}>{item.thought}</Text>
                      ) : null}
                      {item.error ? (
                        <Text style={styles.stepErr}>{item.error}</Text>
                      ) : item.execDetail ? (
                        <Text style={styles.stepDetail}>{item.execDetail}{item.durationMs ? ` · ${item.durationMs}ms` : ''}</Text>
                      ) : null}
                    </View>
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          {/* Collapsible Settings & Self-Test Drawer */}
          <View style={styles.card}>
            <Pressable
              testID="phone-pilot-settings-toggle"
              onPress={() => setSettingsOpen(v => !v)}
              style={styles.cardHeader}
            >
              <View style={styles.cardTitleRow}>
                <ToolsIcon size={15} color={INK.quiet} />
                <Text style={styles.cardTitle}>{t('真机自检、连接参数与安全设置')}</Text>
              </View>
              <View style={{ transform: [{ rotate: settingsOpen ? '90deg' : '0deg' }] }}>
                <ChevronIcon size={13} />
              </View>
            </Pressable>

            {settingsOpen ? (
              <View style={styles.settingsBody}>
                <Text style={styles.guideTitle}>{t('TrollVNC 本机快速配置（最稳推荐）')}</Text>
                <Text style={styles.guideText}>
                  {t('1. 在巨魔商店安装 TrollVNC 后打开一次并启动服务；\n2. 建议在 TrollVNC 设置中将端口设为 5901，仅监听本机回环；\n3. 回到这里点击「一键检测」与下方真机自检，绿色连通即可开始让 Muse 操控任意 App。')}
                </Text>

                <View style={styles.selfTestRow}>
                  <Pressable
                    testID="phone-pilot-test-capture-btn"
                    disabled={pilot.selfTestBusy || isBusy}
                    onPress={() => {
                      commitAdvancedSettings();
                      void runCaptureSelfTest();
                    }}
                    style={({ pressed }) => [styles.selfTestBtn, pressed && styles.pressed]}
                  >
                    <PhotoIcon size={14} color={C.blue} />
                    <Text style={styles.selfTestBtnText}>{t('测试截屏')}</Text>
                  </Pressable>
                  <Pressable
                    testID="phone-pilot-test-touch-btn"
                    disabled={pilot.selfTestBusy || isBusy}
                    onPress={() => {
                      commitAdvancedSettings();
                      void runTouchSelfTest();
                    }}
                    style={({ pressed }) => [styles.selfTestBtn, pressed && styles.pressed]}
                  >
                    <MonitorIcon size={14} color="#10b981" />
                    <Text style={styles.selfTestBtnText}>
                      {pilot.selfTestCountdown > 0
                        ? t('{0} 秒后点击屏幕中心…', { '0': String(pilot.selfTestCountdown) })
                        : t('3 秒后测试点击')}
                    </Text>
                  </Pressable>
                </View>

                {pilot.selfTestCapture ? (
                  <View style={styles.selfTestResultBox}>
                    <Text style={styles.selfTestResultText}>
                      {pilot.selfTestCapture.ok
                        ? t('截屏成功（{0} · {1}x{2} · {3}ms{4}）', {
                            '0': pilot.selfTestCapture.engine,
                            '1': String(pilot.selfTestCapture.width || 0),
                            '2': String(pilot.selfTestCapture.height || 0),
                            '3': String(pilot.selfTestCapture.latencyMs || 0),
                            '4': Array.isArray(pilot.selfTestCapture.ocrElements)
                              ? t(' · OCR {0} 处文字', { '0': String(pilot.selfTestCapture.ocrElements.length) })
                              : '',
                          })
                        : t('截屏失败：{0}', { '0': pilot.selfTestCapture.error || 'unknown' })}
                    </Text>
                    {pilot.selfTestCapture.ok && pilot.selfTestCapture.jpegBase64 ? (
                      <Pressable onPress={() => setPreviewBase64(pilot.selfTestCapture?.jpegBase64 || '')}>
                        <Image
                          source={{ uri: `data:image/jpeg;base64,${pilot.selfTestCapture.jpegBase64}` }}
                          style={styles.selfTestImage}
                          resizeMode="contain"
                        />
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}

                {pilot.selfTestExec ? (
                  <View style={styles.selfTestResultBox}>
                    <Text style={styles.selfTestResultText}>
                      {pilot.selfTestExec.ok
                        ? t('模拟点击已派发（{0} · {1}）', {
                            '0': pilot.selfTestExec.engine,
                            '1': pilot.selfTestExec.detail || 'ok',
                          })
                        : t('模拟点击失败：{0}', { '0': pilot.selfTestExec.error || 'unknown' })}
                    </Text>
                  </View>
                ) : null}

                <View style={styles.fieldRow}>
                  <View style={styles.fieldColWide}>
                    <Text style={styles.fieldLabel}>{t('TrollVNC 主机')}</Text>
                    <TextInput
                      value={vncHostDraft}
                      onChangeText={setVncHostDraft}
                      onBlur={commitAdvancedSettings}
                      autoCapitalize="none"
                      style={styles.fieldInput}
                    />
                  </View>
                  <View style={styles.fieldColNarrow}>
                    <Text style={styles.fieldLabel}>{t('端口')}</Text>
                    <TextInput
                      value={vncPortDraft}
                      onChangeText={setVncPortDraft}
                      onBlur={commitAdvancedSettings}
                      keyboardType="number-pad"
                      style={styles.fieldInput}
                    />
                  </View>
                </View>

                <View style={styles.fieldRow}>
                  <View style={styles.fieldColWide}>
                    <Text style={styles.fieldLabel}>{t('VNC 密码（无密码留空）')}</Text>
                    <TextInput
                      value={vncPasswordDraft}
                      onChangeText={setVncPasswordDraft}
                      onBlur={commitAdvancedSettings}
                      secureTextEntry
                      autoCapitalize="none"
                      placeholder={t('可选')}
                      placeholderTextColor={INK.quiet}
                      style={styles.fieldInput}
                    />
                  </View>
                  <View style={styles.fieldColNarrow}>
                    <Text style={styles.fieldLabel}>{t('单次上限步数')}</Text>
                    <TextInput
                      value={maxStepsDraft}
                      onChangeText={setMaxStepsDraft}
                      onBlur={commitAdvancedSettings}
                      keyboardType="number-pad"
                      style={styles.fieldInput}
                    />
                  </View>
                </View>

                <View style={styles.switchRow}>
                  <View style={styles.switchCopy}>
                    <Text style={styles.switchTitle}>{t('使用独立操控会话')}</Text>
                    <Text style={styles.switchSub}>{t('隔离屏幕截图步骤，避免刷屏污染你的日常主聊天记录')}</Text>
                  </View>
                  <Toggle
                    on={pilot.config.isolateSession}
                    onChange={() => void updatePhonePilotConfig({ isolateSession: !pilot.config.isolateSession })}
                    label={t('使用独立操控会话')}
                  />
                </View>

                <View style={styles.switchRow}>
                  <View style={styles.switchCopy}>
                    <Text style={styles.switchTitle}>{t('本地 Vision OCR 文字精准点击')}</Text>
                    <Text style={styles.switchSub}>{t('截屏后离线识别屏幕文字坐标，支持按文字精准点击并自动下翻查找')}</Text>
                  </View>
                  <Toggle
                    on={pilot.config.enableOcr}
                    onChange={() => void updatePhonePilotConfig({ enableOcr: !pilot.config.enableOcr })}
                    label={t('本地 Vision OCR 文字精准点击')}
                  />
                </View>

                <View style={styles.switchRow}>
                  <View style={styles.switchCopy}>
                    <Text style={styles.switchTitle}>{t('智能画面停稳检测')}</Text>
                    <Text style={styles.switchSub}>{t('动作后自动检测页面变化与动画停稳，提速且避免动画未结束时误点')}</Text>
                  </View>
                  <Toggle
                    on={pilot.config.smartSettle}
                    onChange={() => void updatePhonePilotConfig({ smartSettle: !pilot.config.smartSettle })}
                    label={t('智能画面停稳检测')}
                  />
                </View>

                <View style={styles.switchRow}>
                  <View style={styles.switchCopy}>
                    <Text style={styles.switchTitle}>{t('画中画悬浮状态窗')}</Text>
                    <Text style={styles.switchSub}>{t('切到其他 App 接管时在桌面浮窗显示实时进度，点暂停可随时急停')}</Text>
                  </View>
                  <Toggle
                    on={pilot.config.floatingPiPBubble}
                    onChange={() => void updatePhonePilotConfig({ floatingPiPBubble: !pilot.config.floatingPiPBubble })}
                    label={t('画中画悬浮状态窗')}
                  />
                </View>

                <View style={styles.switchRow}>
                  <View style={styles.switchCopy}>
                    <Text style={styles.switchTitle}>{t('任务完成后自动切回 Hermes Bot')}</Text>
                    <Text style={styles.switchSub}>{t('在第三方 App 执行完成后自动返回本应用查看汇总结果')}</Text>
                  </View>
                  <Toggle
                    on={pilot.config.autoReturnToHermes}
                    onChange={() => void updatePhonePilotConfig({ autoReturnToHermes: !pilot.config.autoReturnToHermes })}
                    label={t('任务完成后自动切回 Hermes Bot')}
                  />
                </View>
              </View>
            ) : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {previewBase64 ? (
        <Modal visible transparent animationType="fade" onRequestClose={() => setPreviewBase64('')}>
          <View style={styles.modalBackdrop}>
            <Pressable style={styles.modalCloseBtn} onPress={() => setPreviewBase64('')}>
              <CloseIcon size={16} color="#fff" />
            </Pressable>
            <Image
              source={{ uri: `data:image/jpeg;base64,${previewBase64}` }}
              style={styles.modalImage}
              resizeMode="contain"
            />
          </View>
        </Modal>
      ) : null}
    </View>
  );
}

const useStyles = themedStyles(({ C, INK, atmosphere }) => ({
  root: { flex: 1, backgroundColor: C.bg },
  flexOne: { flex: 1 },
  nav: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  navIcon: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 19,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.hairline,
  },
  navPressed: { opacity: 0.72, transform: [{ scale: 0.95 }] },
  navCenter: { flex: 1, gap: 1 },
  navTitle: { color: C.text, fontSize: 16, fontWeight: '700', letterSpacing: -0.2 },
  navSub: { color: INK.quiet, fontSize: 10.5 },
  headerPill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99 },
  headerPillText: { fontSize: 10.5, fontWeight: '600' },

  scroll: { flex: 1 },
  scrollBody: { paddingHorizontal: 12, paddingTop: 8, gap: 12 },

  card: {
    padding: 14,
    borderRadius: RADIUS.sheetCard,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
    gap: 11,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  cardTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1 },
  cardTitle: { color: C.text, fontSize: 13.5, fontWeight: '600' },
  smallActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  smallActionText: { color: C.blue, fontSize: 11, fontWeight: '600' },
  pressed: { opacity: 0.76 },

  segmented: {
    flexDirection: 'row',
    gap: 6,
    padding: 4,
    borderRadius: 12,
    backgroundColor: C.field,
  },
  segmentItem: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 9,
    gap: 2,
  },
  segmentItemActive: {
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
  },
  segmentTitle: { color: INK.quiet, fontSize: 11.5, fontWeight: '600' },
  segmentTitleActive: { color: C.text },
  segmentSub: { color: INK.label, fontSize: 9.5 },
  segmentSubActive: { color: C.blue },

  engineStatusGrid: { flexDirection: 'row', gap: 8 },
  engineStatusTile: {
    flex: 1,
    padding: 10,
    borderRadius: 12,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: 4,
  },
  engineStatusTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  engineStatusName: { color: C.text, fontSize: 11, fontWeight: '600', flex: 1 },
  engineStatusDetail: { color: INK.quiet, fontSize: 10, lineHeight: 14 },

  pauseCard: {
    padding: 14,
    borderRadius: RADIUS.sheetCard,
    backgroundColor: '#f59e0b16',
    borderWidth: 1,
    borderColor: '#f59e0b55',
    gap: 8,
  },
  pauseHeader: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  pauseTitle: { color: '#d97706', fontSize: 13.5, fontWeight: '700' },
  pauseReason: { color: C.text, fontSize: 12.5, lineHeight: 18 },
  pauseThought: { color: INK.quiet, fontSize: 11, lineHeight: 16 },
  pauseActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  pausePrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: '#10b981',
  },
  pausePrimaryText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  pauseSecondaryBtn: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
  },
  pauseSecondaryText: { color: C.text, fontSize: 12, fontWeight: '600' },
  pauseStopBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: '#ef444418',
    borderWidth: 1,
    borderColor: '#ef444440',
  },
  pauseStopText: { color: '#ef4444', fontSize: 12, fontWeight: '600' },

  accountTag: { color: INK.quiet, fontSize: 11, fontWeight: '600' },
  accountChips: { flexDirection: 'row', gap: 7 },
  accountChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  accountChipActive: {
    backgroundColor: '#2563eb20',
    borderColor: '#2563eb70',
  },
  accountChipText: { color: INK.quiet, fontSize: 11.5, fontWeight: '500' },
  accountChipTextActive: { color: C.blue, fontWeight: '700' },

  warningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    padding: 10,
    borderRadius: 11,
    backgroundColor: '#f59e0b16',
    borderWidth: 1,
    borderColor: '#f59e0b44',
  },
  warningText: { flex: 1, color: C.text, fontSize: 11.5, lineHeight: 16 },

  taskInput: {
    minHeight: 84,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
    color: C.text,
    fontSize: 13,
    lineHeight: 19,
    textAlignVertical: 'top',
  },
  presetRow: { flexDirection: 'row', gap: 7 },
  presetChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  presetChipText: { color: INK.quiet, fontSize: 11, fontWeight: '500' },

  phaseBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 10,
    backgroundColor: '#2563eb14',
  },
  phaseText: { flex: 1, color: C.blue, fontSize: 11.5, fontWeight: '600' },

  errorBox: {
    padding: 10,
    borderRadius: 10,
    backgroundColor: '#ef444416',
    borderWidth: 1,
    borderColor: '#ef444438',
  },
  errorText: { color: '#ef4444', fontSize: 11.5, lineHeight: 16 },

  summaryBox: {
    padding: 11,
    borderRadius: 11,
    backgroundColor: '#10b98114',
    borderWidth: 1,
    borderColor: '#10b9813a',
    gap: 4,
  },
  summaryLabel: { color: '#059669', fontSize: 10.5, fontWeight: '700' },
  summaryText: { color: C.text, fontSize: 12.5, lineHeight: 18 },

  primaryBtnRow: { flexDirection: 'row' },
  startBtn: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 12,
    backgroundColor: '#2563eb',
  },
  startBtnText: { color: '#fff', fontSize: 13.5, fontWeight: '700' },
  stopBtn: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 12,
    backgroundColor: '#ef4444',
  },
  stopBtnText: { color: '#fff', fontSize: 13.5, fontWeight: '700' },
  btnDisabled: { opacity: 0.45 },

  clearBtn: { paddingHorizontal: 8, paddingVertical: 4 },
  clearBtnText: { color: INK.quiet, fontSize: 11 },
  timelineList: { gap: 10 },
  stepRow: {
    flexDirection: 'row',
    gap: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  stepThumb: { width: 50, height: 90, borderRadius: 8, backgroundColor: '#000' },
  stepBody: { flex: 1, gap: 4 },
  stepTopLine: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  stepNum: { color: INK.quiet, fontSize: 11, fontWeight: '700' },
  stepActionPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99, backgroundColor: '#2563eb1c' },
  stepActionText: { color: C.blue, fontSize: 10.5, fontWeight: '600' },
  stepEngineTag: { color: INK.label, fontSize: 9.5, marginLeft: 'auto' },
  stepThought: { color: C.text, fontSize: 11.5, lineHeight: 16 },
  stepDetail: { color: INK.quiet, fontSize: 10 },
  stepErr: { color: '#ef4444', fontSize: 10.5 },

  settingsBody: { gap: 11, paddingTop: 4, borderTopWidth: 1, borderTopColor: C.hairline },
  guideTitle: { color: C.text, fontSize: 12, fontWeight: '600', marginTop: 4 },
  guideText: { color: INK.quiet, fontSize: 11, lineHeight: 17 },
  selfTestRow: { flexDirection: 'row', gap: 8 },
  selfTestBtn: {
    flex: 1,
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 10,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.border,
  },
  selfTestBtnText: { color: C.text, fontSize: 11.5, fontWeight: '600' },
  selfTestResultBox: { padding: 10, borderRadius: 10, backgroundColor: C.field, gap: 8 },
  selfTestResultText: { color: C.text, fontSize: 11.5, lineHeight: 16 },
  selfTestImage: { width: '100%', height: 220, borderRadius: 8, backgroundColor: '#000' },

  fieldRow: { flexDirection: 'row', gap: 8 },
  fieldColWide: { flex: 2, gap: 4 },
  fieldColNarrow: { flex: 1, gap: 4 },
  fieldLabel: { color: INK.quiet, fontSize: 10.5, fontWeight: '600' },
  fieldInput: {
    height: 38,
    paddingHorizontal: 10,
    borderRadius: 9,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
    color: C.text,
    fontSize: 12.5,
  },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingVertical: 4 },
  switchCopy: { flex: 1, gap: 2 },
  switchTitle: { color: C.text, fontSize: 12, fontWeight: '600' },
  switchSub: { color: INK.quiet, fontSize: 10.5, lineHeight: 15 },

  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.9)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCloseBtn: {
    position: 'absolute',
    top: 52,
    right: 20,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  modalImage: { width: '100%', height: '82%' },
}));
