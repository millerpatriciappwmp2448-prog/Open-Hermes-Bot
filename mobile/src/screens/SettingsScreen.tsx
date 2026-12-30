import { useEffect, useRef, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { t, useTranslation, type LanguagePreference } from "../i18n";
import { Alert, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Bloub } from '../components/Bloub';
import { clearMuseAvatarMemoryCache } from '../components/MuseLiveAvatar';
import { clearMuseChatMediaMemoryCache } from '../museNative';
import { PlatformIconTile } from '../components/PlatformIcons';
import { BackIcon, CheckIcon, ChevronIcon } from '../components/Icons';
import { ThemeBackdrop } from '../components/ThemeBackdrop';
import { Toggle } from '../components/Toggle';
import appConfig from '../../app.json';
import { useStore } from '../store';
import { useAppNavigation } from '../nav';
import { themedStyles } from '../theme';
import { readLastError } from '../components/CrashGuard';
import { readDepartments } from '../departments';
import { usePhonePilot } from '../phonePilotStore';
import { formatCacheSize, getLocalCacheBytes, KEEP_RECENT_THREADS_ON_CLEAN } from '../hermesCache';
import { notificationAccess, presentTestNotification, type NotificationAccess } from '../notificationDevice';
import { useBubbleStyle } from '../bubbleStyleStore';
import { useChatDisplayPrefs } from '../chatDisplayPrefsStore';
import { bubbleStyleDisplayName } from './BubbleStyleScreen';

/**
 * Where the host, the conversation and the app are set. Every row opens the
 * page that holds it; the switches live in the store and take effect at once.
 */
export function SettingsScreen() {
  const { styles, C, preference: appearance } = useStyles();
  const { bubbleStyle } = useBubbleStyle();
  const chatDisplayPrefs = useChatDisplayPrefs();
  const { language, setPreference, saveError } = useTranslation();
  const [languageOpen, setLanguageOpen] = useState(false);
  const languageOptions: { id: Exclude<LanguagePreference, 'system'>; label: string }[] = [
    { id: 'zh', label: '简体中文' },
    { id: 'en', label: 'English' },
  ];
  const selectedLanguage = languageOptions.find((option) => option.id === language) ?? languageOptions[0];
  const insets = useSafeAreaInsets();
  const { width: viewportWidth, height: viewportHeight } = useWindowDimensions();
  const languageTriggerRef = useRef<any>(null);
  const [languagePopup, setLanguagePopup] = useState<{ left: number; top: number } | null>(null);
  const navigation = useAppNavigation();
  const focused = useIsFocused();
  const { bots = [], toggles, toggle, prefs, connection, clearLocalCache } = useStore();
  const pilot = usePhonePilot();
  const nativeBotCount = bots.filter(bot => Boolean(bot.nativeBinding)).length;
  const relayReadyCount = bots.filter(bot => bot.nativeBinding && bot.nativeBinding.crossSpace !== false).length;
  const [departmentCount, setDepartmentCount] = useState(0);
  const [notifAccess, setNotifAccess] = useState<NotificationAccess>('undetermined');
  const [cacheBytes, setCacheBytes] = useState(0);
  const [clearingCache, setClearingCache] = useState(false);
  const [lastError, setLastError] = useState('');
  const [errorOpen, setErrorOpen] = useState(false);

  useEffect(() => {
    let mounted = true;
    void readLastError().then((text) => { if (mounted) setLastError(text); });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (!focused) return;
    let mounted = true;
    void readDepartments(bots)
      .then(list => { if (mounted) setDepartmentCount(list.length); })
      .catch(() => undefined);
    void notificationAccess(false)
      .then(status => { if (mounted) setNotifAccess(status); })
      .catch(() => undefined);
    void getLocalCacheBytes()
      .then(bytes => { if (mounted) setCacheBytes(bytes); })
      .catch(() => undefined);
    return () => { mounted = false; };
  }, [bots, focused]);

  useEffect(() => {
    if (!languageOpen) {
      setLanguagePopup(null);
      return;
    }

    let frame = 0;
    const measure = () => {
      languageTriggerRef.current?.measureInWindow?.((x: number, y: number, width: number, height: number) => {
        // Keep the menu attached to the trigger while ensuring it remains
        // inside the viewport on compact phones and in split-screen widths.
        const menuWidth = 196;
        const menuHeight = 90;
        const margin = 8;
        const left = Math.max(margin, Math.min(x + width - menuWidth, viewportWidth - menuWidth - margin));
        const below = y + height + 6;
        const top = below + menuHeight <= viewportHeight - Math.max(insets.bottom, margin)
          ? below
          : Math.max(insets.top + margin, y - menuHeight - 6);
        setLanguagePopup({ left, top });
      });
    };
    frame = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(frame);
  }, [insets.bottom, insets.top, languageOpen, viewportHeight, viewportWidth]);

  useEffect(() => {
    if (!languageOpen || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLanguageOpen(false);
    };
    window.addEventListener('keydown', dismissOnEscape);
    return () => window.removeEventListener('keydown', dismissOnEscape);
  }, [languageOpen]);

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <ThemeBackdrop />
      <View style={styles.nav}>
        <Pressable
          style={({ pressed }) => [styles.navIcon, pressed && styles.navPressed]}
          onPress={() => navigation.goBack()}
          accessibilityLabel={t("返回")}
        >
          <BackIcon size={17} />
        </Pressable>
        <Text style={styles.title}>{t("设置")}</Text>
        <View style={styles.navSpacer} />
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollBody}>
        <Pressable style={({ pressed }) => [styles.connection, pressed && styles.pressed]} onPress={() => navigation.navigate('Connection')}>
          <Bloub shape="cercle" color="#8b5cf6" size={34} />
          <View style={styles.connectionCopy}>
            <Text style={styles.connectionName}>{prefs.host || t('你的 Hermes 服务器')}</Text>
            <Text style={styles.connectionMeta}>
              {connection.status === 'connected'
                ? t("已连接 · {0}", {"0": connection.device || t("本机")})
                : connection.status === 'connecting'
                  ? t("正在连接…")
                  : connection.status === 'error'
                    ? t("未连接 · 桥接服务拒绝连接")
                    : t("未连接 · 当前为演示模式")}
            </Text>
          </View>
          <View style={[styles.connectionState, connection.status === 'connected' && styles.connectionStateOnline]}>
            <View
              style={[
                styles.stateDot,
                connection.status !== 'connected' && styles.stateDotOff,
              ]}
            />
            <Text style={[styles.stateText, connection.status === 'connected' && styles.stateTextOnline]}>{t("桥接服务")}</Text>
          </View>
          <ChevronIcon />
        </Pressable>

        <Pressable
          testID="settings-accounts-card"
          style={({ pressed }) => [styles.connection, styles.accountsCard, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={t('账号管理')}
          onPress={() => navigation.navigate('NativeAccounts')}
        >
          <PlatformIconTile kind="cue" size={38} status={nativeBotCount > 0 ? 'online' : undefined} ringColor={C.cardRaised} />
          <View style={styles.connectionCopy}>
            <Text style={styles.connectionName}>{t('账号管理')}</Text>
            <Text style={styles.connectionMeta}>
              {nativeBotCount > 0
                ? t('已绑定 {0} 个原生智能体 · Cue / Muse / Codex', { '0': String(nativeBotCount) })
                : t('Cue · Muse · Codex 账号与智能体')}
            </Text>
          </View>
          <View style={[styles.connectionState, nativeBotCount > 0 && styles.connectionStateOnline]}>
            <View
              style={[
                styles.stateDot,
                nativeBotCount === 0 && styles.stateDotOff,
              ]}
            />
            <Text style={[styles.stateText, nativeBotCount > 0 && styles.stateTextOnline]}>
              {connection.status === 'connected' && relayReadyCount > 0
                ? t('跨空间就绪')
                : nativeBotCount > 0
                  ? t('{0} 个已绑定', { '0': String(nativeBotCount) })
                  : t('管理账号')}
            </Text>
          </View>
          <ChevronIcon />
        </Pressable>

        <Text style={styles.groupLabel}>{t('工作台与自动化')}</Text>
        <View style={styles.group}>
          <Row name={t('服务器会话')} value="" onPress={() => navigation.navigate('SessionHistory')} />
          <Row name={t('蜂巢')} value={t('Codex · Claude · DSH')} line onPress={() => navigation.navigate('Hive')} />
          <Row name={t('Codex 监督')} value="" line onPress={() => navigation.navigate('CodexSupervisor')} />
          <Row
            testID="settings-phone-pilot-row"
            name={t('手机操控')}
            value={pilot.status === 'running' ? t('操控中') : pilot.status === 'waiting_user' ? t('待确认') : t('TrollVNC · 原生')}
            valueColor={pilot.status === 'running' ? '#2563eb' : pilot.status === 'waiting_user' ? '#d97706' : undefined}
            line
            onPress={() => navigation.navigate('PhonePilot')}
          />
          <Row name={t('定时任务与自动化')} value={t('定时任务与运行记录')} line onPress={() => navigation.navigate('Automations')} />
          <Row
            testID="settings-call-reminders-row"
            name={t('AI 来电提醒')}
            value={t('CallKit · hark-call')}
            line
            onPress={() => navigation.navigate('CallReminders')}
          />
        </View>

        <Text style={styles.groupLabel}>{t('连接与能力')}</Text>
        <View style={styles.group}>
          <Row
            name={t("连接")}
            value={connection.status === 'connected' ? t("已连接") : t("未连接")}
            valueColor={connection.status === 'connected' ? C.green : undefined}
            onPress={() => navigation.navigate('Connection')}
          />
          <Row name={t('服务器状态')} value="" line onPress={() => navigation.navigate('ServerStatus')} />
          <Row
            name={t("模型")}
            value={connection.status === 'connected' ? t('按智能体选择') : t('请先连接')}
            line
            onPress={() => navigation.navigate('Models')}
          />
          <Row name={t('工具与插件')} value={t('MCP 与技能')} line onPress={() => navigation.navigate('Tools')} />
          <Row name={t('部门管理')} value={departmentCount > 0 ? t('{0} 个部门', { '0': departmentCount }) : t('管理智能体')} line onPress={() => navigation.navigate('Departments')} />
        </View>

        <Text style={styles.groupLabel}>{t('语音与系统')}</Text>
        <View style={styles.group}>
          <Row
            name={t("语音")}
            value={t('手机识别')}
            onPress={() => navigation.navigate('Voice')}
          />
          <Row
            name={t("更新")}
            value={t("手动")}
            valueColor={C.green}
            line
            onPress={() => navigation.navigate('Updates')}
          />
        </View>

        <Text style={styles.groupLabel}>{t('通知与存储')}</Text>
        <View style={styles.group}>
          <Row
            testID="settings-notifications-row"
            name={t('消息弹窗通知')}
            value={
              notifAccess === 'allowed'
                ? t('已开启')
                : notifAccess === 'denied'
                  ? t('去系统设置开启')
                  : t('点击开启')
            }
            valueColor={notifAccess === 'allowed' ? C.green : undefined}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              if (notifAccess === 'denied') {
                void Linking.openSettings?.().catch(() => undefined);
                return;
              }
              if (notifAccess === 'allowed') {
                void presentTestNotification().catch(() => undefined);
                return;
              }
              void notificationAccess(true).then(next => {
                setNotifAccess(next);
                if (next === 'allowed') {
                  void presentTestNotification().catch(() => undefined);
                }
              }).catch(() => undefined);
            }}
          />
          <Row
            testID="settings-clear-cache-row"
            name={t('清理缓存')}
            line
            value={clearingCache ? t('正在清理…') : formatCacheSize(cacheBytes)}
            onPress={() => {
              if (clearingCache) return;
              void Haptics.selectionAsync().catch(() => undefined);
              Alert.alert(
                t('清理缓存'),
                t('将清理旧消息、聊天图片与语音、已下载的蜂巢产物及临时媒体缓存（当前约 {0}），并自动保留最近 {1} 个活跃会话的最新消息，不会影响账号登录和设置。', {
                  '0': formatCacheSize(cacheBytes),
                  '1': String(KEEP_RECENT_THREADS_ON_CLEAN),
                }),
                [
                  { text: t('取消'), style: 'cancel' },
                  {
                    text: t('立即清理'),
                    style: 'destructive',
                    onPress: () => {
                      setClearingCache(true);
                      void Promise.resolve(clearLocalCache?.())
                        .then(async res => {
                          clearMuseAvatarMemoryCache();
                          clearMuseChatMediaMemoryCache?.();
                          const latest = await getLocalCacheBytes().catch(() => res?.remainingBytes ?? 0);
                          setCacheBytes(latest);
                          const keptCount = res?.keptCount ?? KEEP_RECENT_THREADS_ON_CLEAN;
                          Alert.alert(
                            t('清理完成'),
                            t('缓存已清理，已保留最近 {0} 个活跃会话的最新消息。', { '0': String(keptCount) }),
                          );
                        })
                        .catch(() => undefined)
                        .finally(() => setClearingCache(false));
                    },
                  },
                ],
              );
            }}
          />
        </View>

        <Text style={styles.groupLabel}>语言 / Language</Text>
        <View style={styles.group}>
          <Pressable
            ref={languageTriggerRef}
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            accessibilityRole="button"
            accessibilityLabel={t('界面语言')}
            accessibilityValue={{ text: selectedLanguage.label }}
            aria-expanded={languageOpen}
            onPress={() => setLanguageOpen((open) => !open)}
          >
            <Text style={styles.rowName}>{t('界面语言')}</Text>
            <Text style={styles.rowValue}>{selectedLanguage.label}</Text>
            <View style={{ transform: [{ rotate: languageOpen ? '-90deg' : '90deg' }] }}>
              <ChevronIcon size={12} />
            </View>
          </Pressable>
        </View>
        {languageOpen && languagePopup ? (
          <Modal
            visible
            transparent
            animationType="none"
            onRequestClose={() => setLanguageOpen(false)}
            statusBarTranslucent
            accessibilityViewIsModal
          >
            <View style={styles.popupRoot}>
              <Pressable
                style={styles.popupBackdrop}
                onPress={() => setLanguageOpen(false)}
                accessibilityLabel={t('关闭')}
              />
              <View
                style={[styles.languagePopup, { left: languagePopup.left, top: languagePopup.top }]}
                accessibilityRole="radiogroup"
                accessibilityLabel={t('界面语言')}
              >
                {languageOptions.map((option, index) => (
                  <Pressable
                    key={option.id}
                    style={[styles.popupOption, index > 0 && styles.line, language === option.id && styles.selectedLanguage]}
                    accessibilityRole="radio"
                    aria-checked={language === option.id}
                    onPress={() => {
                      setPreference(option.id);
                      setLanguageOpen(false);
                    }}
                  >
                    <Text style={styles.rowName}>{option.label}</Text>
                    <View style={styles.spacer} />
                    {language === option.id ? <CheckIcon size={14} color={C.text} /> : null}
                  </Pressable>
                ))}
              </View>
            </View>
          </Modal>
        ) : null}
        <Text style={styles.foot}>{t('切换界面语言不会翻译服务器返回的聊天内容。')}</Text>
        {saveError ? <Text style={styles.foot}>{t('无法保存语言设置，重启后可能恢复默认语言。')}</Text> : null}

        <Text style={styles.groupLabel}>{t("应用")}</Text>
        <View style={styles.group}>
          <Row
            name={t("主题")}
            value={
              appearance === 'system'
                ? t('跟随系统')
                : appearance === 'ivory'
                  ? t('象牙金')
                  : appearance === 'mist'
                    ? t('雾岚琉璃')
                    : appearance === 'tide'
                      ? t('潮汐暖瓷')
                      : appearance === 'sakura'
                        ? t('绯樱初霞')
                        : appearance === 'dusk'
                          ? t('暮光星海')
                          : appearance === 'amber'
                            ? t('落日琥珀')
                            : appearance === 'aurora'
                              ? t('极光松影')
                              : appearance === 'celadon'
                                ? t('青瓷朝露')
                                : appearance === 'lavender'
                                  ? t('紫藤云雾')
                                  : appearance === 'light'
                                    ? t('白天')
                                    : t('夜间')
            }
            onPress={() => navigation.navigate('Appearance')}
          />
          <Row
            testID="settings-bubble-style-row"
            name={t("气泡")}
            value={bubbleStyleDisplayName(bubbleStyle)}
            line
            onPress={() => navigation.navigate('BubbleStyle')}
          />
          <Row
            testID="settings-chat-layout-row"
            name={t('对话排版')}
            value={chatDisplayPrefs.chatLayoutMode === 'plain' ? t('文档平铺') : t('气泡模式')}
            line
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              chatDisplayPrefs.setChatLayoutMode(
                chatDisplayPrefs.chatLayoutMode === 'plain' ? 'bubble' : 'plain',
              );
            }}
          />
          <View testID="settings-collapse-thinking-row" style={[styles.row, styles.line]}>
            <Text style={styles.rowName}>{t('默认折叠思考与工具')}</Text>
            <View style={styles.spacer} />
            <Toggle
              on={chatDisplayPrefs.collapseThinkingByDefault}
              onChange={() => {
                if (toggles.haptics) void Haptics.selectionAsync().catch(() => undefined);
                chatDisplayPrefs.setCollapseThinkingByDefault(!chatDisplayPrefs.collapseThinkingByDefault);
              }}
              label={t('默认折叠思考与工具')}
            />
          </View>
          <Row
            testID="settings-home-topbar-row"
            name={t("顶栏快捷按钮")}
            value={t("自定义")}
            line
            onPress={() => navigation.navigate('HomeTopBar')}
          />
          <View style={[styles.row, styles.line]}>
            <Text style={styles.rowName}>{t("触感反馈")}</Text>
            <View style={styles.spacer} />
            <Toggle
              on={toggles.haptics}
              onChange={() => {
                // The switch answers in the hand when it is turned on.
                if (!toggles.haptics) void Haptics.selectionAsync();
                toggle('haptics');
              }}
              label={t("触感反馈")}
            />
          </View>
          <Row
            name={t("初始设置")}
            value={t("重新设置")}
            line
            onPress={() => navigation.navigate('Setup')}
          />
        </View>

        <Text style={styles.groupLabel}>{t("关于")}</Text>
        <View style={styles.group}>
          <Row name={t("版本")} value={`${appConfig.expo.version} (${appConfig.expo.ios.buildNumber})`} chevron={false} />
          <Row name={t("服务器")} value={prefs.host || t('未连接')} line chevron={false} />
          {lastError ? (
            <Row name={t("上次错误")} value={errorOpen ? t("收起") : t("查看")} line onPress={() => setErrorOpen((v) => !v)} />
          ) : null}
          {lastError && errorOpen ? (
            <Text selectable style={[styles.foot, { textAlign: 'left', paddingHorizontal: 16, paddingBottom: 12 }]}>{lastError}</Text>
          ) : null}
        </View>

        <Text style={styles.foot}>{t("Hermes Bot · 随时连接你的服务器")}</Text>
      </ScrollView>
    </View>
  );
}

function Row({
  testID,
  name,
  value,
  line,
  valueColor,
  onPress,
  chevron = true,
}: {
  testID?: string;
  name: string;
  value: string;
  line?: boolean;
  valueColor?: string;
  onPress?: () => void;
  chevron?: boolean;
}) {
  const { styles } = useStyles();
  return (
    <Pressable
      testID={testID}
      style={({ pressed }) => [styles.row, line && styles.line, pressed && onPress && styles.rowPressed]}
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
    >
      <Text style={styles.rowName}>{name}</Text>
      <Text style={[styles.rowValue, valueColor ? { color: valueColor } : null]}>{value}</Text>
      {onPress && chevron ? <ChevronIcon size={12} /> : null}
    </Pressable>
  );
}

const useStyles = themedStyles(({ C, INK, atmosphere }) => ({
  root: { flex: 1, backgroundColor: C.bg },
  nav: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
    backgroundColor: atmosphere ? 'transparent' : C.bg,
  },
  navIcon: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.border,
    shadowColor: '#0f172a',
    shadowOpacity: 0.05,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  navPressed: { opacity: 0.72, transform: [{ scale: 0.95 }] },
  navSpacer: { width: 36 },
  title: { color: C.text, fontSize: 16, fontWeight: '700', letterSpacing: -0.25 },

  scroll: { flex: 1 },
  scrollBody: { paddingTop: 14, paddingHorizontal: 14, paddingBottom: 28 },

  connection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
    borderRadius: 18,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
  },
  pressed: { opacity: 0.78, transform: [{ scale: 0.985 }] },
  accountsCard: { marginTop: 10 },
  connectionCopy: { flex: 1, gap: 3 },
  connectionName: { color: C.text, fontSize: 14, fontWeight: '700', letterSpacing: -0.2 },
  connectionMeta: { color: INK.quiet, fontSize: 10.5, lineHeight: 14 },
  connectionState: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  connectionStateOnline: {
    backgroundColor: '#10b98118',
    borderColor: '#10b98133',
  },
  stateDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#10b981' },
  stateDotOff: { backgroundColor: INK.label, opacity: 0.55 },
  stateText: { color: INK.quiet, fontSize: 9.5, fontWeight: '600' },
  stateTextOnline: { color: '#059669' },

  groupLabel: {
    paddingTop: 18,
    paddingHorizontal: 8,
    paddingBottom: 6,
    color: INK.label,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  group: {
    overflow: 'hidden',
    borderRadius: 18,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 3 },
  },
  row: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 15, paddingVertical: 9 },
  rowPressed: { backgroundColor: C.field },
  line: { borderTopWidth: 1, borderTopColor: C.hairline },
  rowName: { color: C.text, fontSize: 12.5, fontWeight: '500' },
  rowValue: { marginLeft: 'auto', color: INK.quiet, fontSize: 11 },
  selectedLanguage: { backgroundColor: C.field },
  spacer: { flex: 1 },
  popupRoot: { flex: 1 },
  popupBackdrop: StyleSheet.absoluteFill,
  languagePopup: {
    position: 'absolute',
    // The screen uses the legacy compact scale; 178 becomes a 196pt menu.
    width: 178,
    overflow: 'hidden',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.cardRaised,
    shadowColor: '#000',
    shadowOpacity: 0.22,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 12,
  },
  popupOption: { minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 13 },
  foot: { marginTop: 12, color: INK.quiet, fontSize: 9, textAlign: 'center' },
}));
