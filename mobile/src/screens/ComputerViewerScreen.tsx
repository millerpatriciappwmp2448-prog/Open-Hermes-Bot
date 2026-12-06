import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { requireNativeViewManager } from 'expo-modules-core';
import { BotAvatar } from '../components/BotAvatar';
import { BackIcon, ExportIcon, MonitorIcon } from '../components/Icons';
import { Card, Field, Hint, PrimaryButton, SectionLabel } from '../components/UI';
import {
  normalizeViewerUrl,
  readComputerViewerConfig,
  readNativeAccountStoreId,
  resolveHermesViewerUrl,
  saveComputerViewerUrl,
} from '../computerViewer';
import { createNativeLoginStoreId } from '../nativeLoginStore';
import { cueNative } from '../cueNative';
import { museNative } from '../museNative';
import { t, useTranslation } from '../i18n';
import type { RootStackParamList } from '../nav';
import { useStore } from '../store';
import { themedStyles } from '../theme';

type Props = NativeStackScreenProps<RootStackParamList, 'ComputerViewer'>;

type NativeAccountWebViewProps = {
  style?: object;
  storeId: string;
  sourceUrl: string;
  allowedHosts: string[];
  backSignal?: number;
  forwardSignal?: number;
  reloadSignal?: number;
  closePopupSignal?: number;
  onLoadEnd?: () => void;
  onError?: (event: { nativeEvent?: { message?: string } }) => void;
};

const CueAccountWebView = Platform.OS === 'ios'
  ? (() => {
      try {
        return requireNativeViewManager<NativeAccountWebViewProps>('HermesCue', 'CueAccountWebView');
      } catch {
        return null;
      }
    })()
  : null;

const MuseAccountWebView = Platform.OS === 'ios'
  ? (() => {
      try {
        return requireNativeViewManager<NativeAccountWebViewProps>('HermesMuse', 'AccountWebView');
      } catch {
        return null;
      }
    })()
  : null;

function getWebViewComponent(): React.ComponentType<any> | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('react-native-webview');
    return mod?.WebView || mod?.default || null;
  } catch {
    return null;
  }
}

const CUE_VIEWER_HOSTS = [
  'cue.im',
  'www.cue.im',
  'app.cue.im',
  'manus.im',
  'www.manus.im',
  'api.manus.im',
  'manus.ai',
  'manuscdn.com',
  'cloudflare.com',
  'challenges.cloudflare.com',
  'google.com',
  'googleusercontent.com',
  'gstatic.com',
];

const MUSE_VIEWER_HOSTS = [
  'muse.ai',
  'www.muse.ai',
  'app.muse.ai',
  'meta.ai',
  'www.meta.ai',
  'metaaivm.com',
  'meta.com',
  'facebook.com',
  'fbcdn.net',
  'instagram.com',
  'cdninstagram.com',
  'google.com',
  'googleusercontent.com',
  'gstatic.com',
  'googleapis.com',
  'apple.com',
  'icloud.com',
  'hcaptcha.com',
  'cloudflare.com',
  'challenges.cloudflare.com',
];

export function ComputerViewerScreen({ route, navigation }: Props) {
  useTranslation();
  const { styles, C } = useStyles();
  const insets = useSafeAreaInsets();
  const { threadById, botById, connection } = useStore();
  const thread = threadById(route.params.threadId);
  const bot = thread ? botById(thread.botId) : undefined;
  const nativeBinding = bot?.nativeBinding;
  const provider = nativeBinding?.provider;

  const [storeId, setStoreId] = useState('');
  const [nativeReady, setNativeReady] = useState(false);
  const [cueViewMode, setCueViewMode] = useState<'session' | 'home'>('session');
  const [reloadSignal, setReloadSignal] = useState(0);
  const [backSignal, setBackSignal] = useState(0);
  const [forwardSignal, setForwardSignal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Hermes configurable noVNC / computer-viewer URL state
  const [hermesUrl, setHermesUrl] = useState('');
  const [urlDraft, setUrlDraft] = useState('');
  const [saveScope, setSaveScope] = useState<'global' | 'bot'>('global');
  const [editingUrl, setEditingUrl] = useState(false);
  const [savingUrl, setSavingUrl] = useState(false);

  useEffect(() => {
    let active = true;
    setError('');
    if (provider === 'cue' || provider === 'muse') {
      setNativeReady(false);
      setLoading(true);
      void (async () => {
        try {
          const savedStoreId = await readNativeAccountStoreId(provider, nativeBinding!.accountId);
          const resolvedStoreId = savedStoreId || createNativeLoginStoreId();
          if (provider === 'cue') {
            await cueNative.selectLoginSession(resolvedStoreId, nativeBinding!.accountId).catch(() => undefined);
          } else {
            await museNative.selectLoginSession(resolvedStoreId, nativeBinding!.accountId).catch(() => undefined);
          }
          if (!active) return;
          setStoreId(resolvedStoreId);
          setNativeReady(true);
        } catch (err) {
          if (!active) return;
          setError(err instanceof Error ? err.message : t('无法加载云端工作区。'));
          setLoading(false);
        }
      })();
      return () => { active = false; };
    }
    void readComputerViewerConfig().then(config => {
      if (!active) return;
      const resolved = resolveHermesViewerUrl(config, bot?.id);
      setHermesUrl(resolved);
      setUrlDraft(resolved || (connection.url ? `${connection.url.replace(/\/+$/, '')}/vnc.html` : ''));
      setSaveScope(bot?.id && config.perBot?.[bot.id] ? 'bot' : 'global');
      setEditingUrl(!resolved);
    });
    return () => { active = false; };
  }, [bot?.id, connection.url, nativeBinding?.accountId, provider]);

  const cueUrl = useMemo(() => {
    const sid = nativeBinding?.sessionId?.trim();
    if (cueViewMode === 'session' && sid && !sid.includes('/')) {
      return `https://cue.im/app/${encodeURIComponent(sid)}`;
    }
    return 'https://cue.im/';
  }, [cueViewMode, nativeBinding?.sessionId]);

  const museUrl = 'https://muse.ai/';

  const activeExternalUrl =
    provider === 'cue'
      ? cueUrl
      : provider === 'muse'
        ? museUrl
        : hermesUrl;

  async function saveHermesViewer() {
    const clean = normalizeViewerUrl(urlDraft);
    if (!clean) {
      setError(t('请输入有效的 http:// 或 https:// 远程桌面地址。'));
      return;
    }
    setSavingUrl(true);
    setError('');
    try {
      const next = await saveComputerViewerUrl(clean, saveScope === 'bot' ? bot?.id : undefined);
      setHermesUrl(resolveHermesViewerUrl(next, bot?.id));
      setEditingUrl(false);
      setReloadSignal(n => n + 1);
    } catch {
      setError(t('地址保存失败，请重试。'));
    } finally {
      setSavingUrl(false);
    }
  }

  async function clearHermesViewer() {
    setSavingUrl(true);
    setError('');
    try {
      const next = await saveComputerViewerUrl('', saveScope === 'bot' ? bot?.id : undefined);
      const resolved = resolveHermesViewerUrl(next, bot?.id);
      setHermesUrl(resolved);
      setUrlDraft(resolved);
      setEditingUrl(true);
    } finally {
      setSavingUrl(false);
    }
  }

  const WebView = useMemo(() => getWebViewComponent(), []);

  const badgeLabel =
    provider === 'cue'
      ? t('Cue 云端电脑')
      : provider === 'muse'
        ? t('Muse 云端桌面')
        : t('Hermes 远程桌面');

  return (
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('返回')}
          onPress={() => navigation.goBack()}
          style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
        >
          <BackIcon size={17} color={C.text} />
        </Pressable>

        <View style={styles.headerCenter}>
          <BotAvatar
            shape={bot?.shape || 'cercle'}
            color={bot?.color || '#8b5cf6'}
            provider={provider}
            avatarStyle={bot?.avatarStyle || nativeBinding?.avatarStyle}
            size={24}
            animated={false}
            ringColor={C.bg}
          />
          <View style={styles.headerCopy}>
            <Text numberOfLines={1} style={styles.headerTitle}>
              {bot?.name || thread?.name || t('远程电脑画面')}
            </Text>
            <Text numberOfLines={1} style={styles.headerSub}>
              {badgeLabel}
            </Text>
          </View>
        </View>

        <View style={styles.headerActions}>
          {provider === 'cue' || provider === 'muse' || (hermesUrl && !editingUrl) ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('刷新画面')}
              onPress={() => {
                setError('');
                setLoading(true);
                setReloadSignal(n => n + 1);
              }}
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            >
              <Text style={styles.glyphText}>↻</Text>
            </Pressable>
          ) : null}
          {!provider && hermesUrl ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('编辑远程桌面地址')}
              onPress={() => setEditingUrl(value => !value)}
              style={({ pressed }) => [styles.pillBtn, pressed && styles.pressed]}
            >
              <Text style={styles.pillBtnText}>{editingUrl ? t('查看画面') : t('设置地址')}</Text>
            </Pressable>
          ) : null}
          {activeExternalUrl ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('在浏览器中打开')}
              onPress={() => void Linking?.openURL?.(activeExternalUrl)?.catch?.(() => undefined)}
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            >
              <ExportIcon size={15} color={C.text} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {provider === 'cue' ? (
        <View style={styles.subBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('后退')}
            onPress={() => setBackSignal(n => n + 1)}
            style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
          >
            <Text style={styles.subPillText}>‹</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('前进')}
            onPress={() => setForwardSignal(n => n + 1)}
            style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
          >
            <Text style={styles.subPillText}>›</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => setCueViewMode(mode => (mode === 'session' ? 'home' : 'session'))}
            style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
          >
            <Text style={styles.subPillText}>
              {cueViewMode === 'session' ? t('切到 Cue 主页') : t('切到当前会话')}
            </Text>
          </Pressable>
          <Text numberOfLines={1} style={styles.subBarHint}>
            {t('已复用该账号独立登录态，可在页内展开沙箱电脑画面')}
          </Text>
        </View>
      ) : provider === 'muse' ? (
        <View style={styles.subBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('后退')}
            onPress={() => setBackSignal(n => n + 1)}
            style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
          >
            <Text style={styles.subPillText}>‹</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('前进')}
            onPress={() => setForwardSignal(n => n + 1)}
            style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
          >
            <Text style={styles.subPillText}>›</Text>
          </Pressable>
          <Text numberOfLines={1} style={styles.subBarHint}>
            {t('已复用该 Muse 账号隔离登录态，可查看云端工作区与运行状态')}
          </Text>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorBanner}>
          <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>
          {(provider === 'cue' || provider === 'muse') && nativeBinding?.accountId ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                if (provider === 'cue') {
                  navigation.navigate('CueAgents', { accountId: nativeBinding.accountId });
                } else {
                  navigation.navigate('MuseAgents', { accountId: nativeBinding.accountId });
                }
              }}
              style={({ pressed }) => [styles.reauthPill, pressed && styles.pressed]}
            >
              <Text style={styles.reauthPillText}>{t('重新验证账号')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {provider === 'cue' ? (
        Platform.OS === 'ios' && CueAccountWebView ? (
          nativeReady && storeId ? (
            <View testID="computer-viewer-cue" style={styles.stage}>
              <CueAccountWebView
                key={`${storeId}:${cueUrl}`}
                style={styles.webview}
                storeId={storeId}
                sourceUrl={cueUrl}
                allowedHosts={CUE_VIEWER_HOSTS}
                backSignal={backSignal}
                forwardSignal={forwardSignal}
                reloadSignal={reloadSignal}
                onLoadEnd={() => setLoading(false)}
                onError={event => {
                  setLoading(false);
                  setError(event.nativeEvent?.message || t('Cue 云端画面加载失败，请检查代理或网络。'));
                }}
              />
              {loading ? (
                <View style={styles.loadingPill}>
                  <ActivityIndicator size="small" color={C.blue} />
                  <Text style={styles.loadingText}>{t('正在连接 Cue 云端工作区…')}</Text>
                </View>
              ) : null}
            </View>
          ) : (
            <View style={styles.centerBox}>
              <ActivityIndicator color={C.blue} />
              <Text style={styles.centerText}>{t('正在准备 Cue 账号会话…')}</Text>
            </View>
          )
        ) : (
          <View style={styles.centerBox}>
            <MonitorIcon size={34} color={C.text2} />
            <Text style={styles.centerTitle}>{t('Cue 云端电脑画面')}</Text>
            <Text style={styles.centerText}>
              {t('iPhone 端会直接复用当前 Cue 账号的独立登录态打开沙箱电脑画面。')}
            </Text>
            <PrimaryButton
              label={t('在浏览器中打开')}
              onPress={() => void Linking?.openURL?.(cueUrl)?.catch?.(() => undefined)}
            />
          </View>
        )
      ) : provider === 'muse' ? (
        Platform.OS === 'ios' && MuseAccountWebView ? (
          nativeReady && storeId ? (
            <View testID="computer-viewer-muse" style={styles.stage}>
              <MuseAccountWebView
                key={storeId}
                style={styles.webview}
                storeId={storeId}
                sourceUrl={museUrl}
                allowedHosts={MUSE_VIEWER_HOSTS}
                backSignal={backSignal}
                forwardSignal={forwardSignal}
                reloadSignal={reloadSignal}
                onLoadEnd={() => setLoading(false)}
                onError={event => {
                  setLoading(false);
                  setError(event.nativeEvent?.message || t('Muse 工作区加载失败，请检查代理或网络。'));
                }}
              />
              {loading ? (
                <View style={styles.loadingPill}>
                  <ActivityIndicator size="small" color={C.blue} />
                  <Text style={styles.loadingText}>{t('正在连接 Muse 工作区…')}</Text>
                </View>
              ) : null}
            </View>
          ) : (
            <View style={styles.centerBox}>
              <ActivityIndicator color={C.blue} />
              <Text style={styles.centerText}>{t('正在准备 Muse 账号会话…')}</Text>
            </View>
          )
        ) : (
          <View style={styles.centerBox}>
            <MonitorIcon size={34} color={C.text2} />
            <Text style={styles.centerTitle}>{t('Muse 云端桌面')}</Text>
            <Text style={styles.centerText}>
              {t('iPhone 端会直接复用当前 Muse 账号的隔离登录态打开云端工作区。')}
            </Text>
            <PrimaryButton
              label={t('在浏览器中打开')}
              onPress={() => void Linking?.openURL?.(museUrl)?.catch?.(() => undefined)}
            />
          </View>
        )
      ) : hermesUrl && !editingUrl && WebView ? (
        <View testID="computer-viewer-hermes" style={styles.stage}>
          <WebView
            key={`${hermesUrl}:${reloadSignal}`}
            source={{ uri: hermesUrl }}
            style={styles.webview}
            onLoadStart={() => setLoading(true)}
            onLoadEnd={() => setLoading(false)}
            onError={() => {
              setLoading(false);
              setError(t('无法加载远程桌面地址，请确认服务器上的 noVNC / computer-viewer 正在运行。'));
            }}
          />
          {loading ? (
            <View style={styles.loadingPill}>
              <ActivityIndicator size="small" color={C.blue} />
              <Text style={styles.loadingText}>{t('正在连接远程桌面…')}</Text>
            </View>
          ) : null}
        </View>
      ) : (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.configBody} keyboardShouldPersistTaps="handled">
          <View style={styles.heroCard}>
            <View style={styles.heroIconWrap}>
              <MonitorIcon size={26} color={C.blue} />
            </View>
            <Text style={styles.heroTitle}>{t('连接 Hermes 远程电脑画面')}</Text>
            <Text style={styles.heroCopy}>
              {t('Hermes 本身是命令行 Agent，默认不自带云端桌面。如果你的主机部署了 noVNC 或 hermes-bot-kit 的 computer-viewer，填好 Tailscale 访问地址即可在手机上实时看屏。')}
            </Text>
          </View>

          <SectionLabel>{t('远程桌面地址')}</SectionLabel>
          <Card>
            <View style={styles.configCardInner}>
              <Field
                label={t('noVNC / Web 桌面 URL')}
                value={urlDraft}
                onChange={setUrlDraft}
                placeholder="https://your-host.ts.net:6080/vnc.html"
                editable={!savingUrl}
              />
              <View style={styles.scopeRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: saveScope === 'global' }}
                  onPress={() => setSaveScope('global')}
                  style={[styles.scopePill, saveScope === 'global' && styles.scopePillActive]}
                >
                  <Text style={[styles.scopeText, saveScope === 'global' && styles.scopeTextActive]}>
                    {t('所有 Hermes 智能体共用')}
                  </Text>
                </Pressable>
                {bot?.id ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: saveScope === 'bot' }}
                    onPress={() => setSaveScope('bot')}
                    style={[styles.scopePill, saveScope === 'bot' && styles.scopePillActive]}
                  >
                    <Text style={[styles.scopeText, saveScope === 'bot' && styles.scopeTextActive]}>
                      {t('仅当前智能体')}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              <PrimaryButton
                label={savingUrl ? t('正在保存…') : t('保存并打开画面')}
                disabled={savingUrl || !urlDraft.trim()}
                onPress={() => void saveHermesViewer()}
              />
              {hermesUrl ? (
                <PrimaryButton
                  tone="quiet"
                  label={t('清除已保存地址')}
                  disabled={savingUrl}
                  onPress={() => void clearHermesViewer()}
                />
              ) : null}
            </View>
          </Card>

          <Hint>
            {t('提示：Cue 与 Muse 智能体直接复用云端沙箱工作区，无需手动填写 noVNC 地址。')}
          </Hint>
        </ScrollView>
        </KeyboardAvoidingView>
      )}
    </View>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  root: { flex: 1, backgroundColor: C.bg },
  header: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: C.line,
    backgroundColor: C.bg,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  glyphText: { color: C.text, fontSize: 16, fontWeight: '600' },
  pillBtn: {
    height: 34,
    paddingHorizontal: 11,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  pillBtnText: { color: C.text, fontSize: 12, fontWeight: '600' },
  headerCenter: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0 },
  headerCopy: { flex: 1, minWidth: 0 },
  headerTitle: { color: C.text, fontSize: 14.5, fontWeight: '700' },
  headerSub: { color: INK.quiet, fontSize: 11 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  subBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: C.card,
    borderBottomWidth: 1,
    borderBottomColor: C.line,
  },
  subPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  subPillText: { color: C.text, fontSize: 11, fontWeight: '600' },
  subBarHint: { flex: 1, color: INK.quiet, fontSize: 11 },
  errorBanner: {
    marginHorizontal: 14,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: `${C.red}14`,
    borderWidth: 1,
    borderColor: `${C.red}44`,
    gap: 8,
  },
  errorText: { color: C.red, fontSize: 12, lineHeight: 17 },
  reauthPill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  reauthPillText: { color: C.text, fontSize: 11.5, fontWeight: '600' },
  stage: { flex: 1, minHeight: 0, position: 'relative' },
  webview: { flex: 1, width: '100%', height: '100%' },
  loadingPill: {
    position: 'absolute',
    top: 12,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  loadingText: { color: C.text, fontSize: 12, fontWeight: '500' },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 10,
  },
  centerTitle: { color: C.text, fontSize: 16, fontWeight: '700' },
  centerText: { color: INK.quiet, fontSize: 12.5, lineHeight: 18, textAlign: 'center', maxWidth: 300 },
  configBody: { padding: 16, gap: 12, paddingBottom: 32 },
  heroCard: {
    borderRadius: 16,
    padding: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    alignItems: 'center',
    gap: 8,
  },
  heroIconWrap: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: `${C.blue}16`,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: { color: C.text, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  heroCopy: { color: INK.quiet, fontSize: 12.5, lineHeight: 18.5, textAlign: 'center' },
  configCardInner: { padding: 12, gap: 10 },
  scopeRow: { flexDirection: 'row', gap: 8 },
  scopePill: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
    alignItems: 'center',
  },
  scopePillActive: {
    backgroundColor: `${C.blue}18`,
    borderColor: C.blue,
  },
  scopeText: { color: INK.quiet, fontSize: 11.5, fontWeight: '600' },
  scopeTextActive: { color: C.blue },
  pressed: { opacity: 0.72 },
}));
