import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { t, useTranslation } from '../i18n';
import { buildMuseCallUrl, museNative } from '../museNative';
import { themedStyles } from '../theme';
import { BackIcon, HangUpIcon, VoiceWaveIcon } from './Icons';

type MuseAccountWebViewProps = {
  style?: object;
  storeId: string;
  sourceUrl: string;
  allowedHosts: string[];
  backSignal: number;
  forwardSignal: number;
  reloadSignal: number;
  closePopupSignal: number;
  voiceMode?: boolean;
  autoClickVoice?: boolean;
  onNavigation?: (event: { nativeEvent?: { url?: string; canGoBack?: boolean; isPopup?: boolean } }) => void;
  onProgress?: (event: { nativeEvent?: { progress?: number; loading?: boolean } }) => void;
  onError?: (event: { nativeEvent?: { message?: string } }) => void;
  onLoadEnd?: () => void;
};

let cachedNativeMuseWebView: ComponentType<MuseAccountWebViewProps> | null | undefined;

function getNativeMuseWebView(): ComponentType<MuseAccountWebViewProps> | null {
  if (cachedNativeMuseWebView !== undefined) return cachedNativeMuseWebView;
  if (Platform.OS !== 'ios') {
    cachedNativeMuseWebView = null;
    return null;
  }
  try {
    // Lazily resolve so Node test harnesses remain safe when native modules are absent.
    const { requireNativeViewManager } = require('expo-modules-core') as {
      requireNativeViewManager?: <P>(moduleName: string, viewName: string) => ComponentType<P>;
    };
    cachedNativeMuseWebView = typeof requireNativeViewManager === 'function'
      ? requireNativeViewManager<MuseAccountWebViewProps>('HermesMuse', 'AccountWebView')
      : null;
  } catch {
    cachedNativeMuseWebView = null;
  }
  return cachedNativeMuseWebView;
}

const ALLOWED_MUSE_CALL_HOSTS = ['muse.ai', 'museai.com', 'voice.museai.com', 'meta.ai'];

export function MuseVoiceCallModal({
  visible,
  onClose,
  onFallbackLocalVoice,
  accountId,
  sessionId,
  botName,
}: {
  visible: boolean;
  onClose: () => void;
  onFallbackLocalVoice: () => void;
  accountId: string;
  sessionId?: string;
  botName: string;
}) {
  useTranslation();
  const { styles, C } = useStyles();
  const insets = useSafeAreaInsets();
  const [storeId, setStoreId] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [webLoading, setWebLoading] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [canGoBack, setCanGoBack] = useState(false);
  const [isPopup, setIsPopup] = useState(false);
  const [backSignal, setBackSignal] = useState(0);
  const [reloadSignal, setReloadSignal] = useState(0);
  const [closePopupSignal, setClosePopupSignal] = useState(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    // Always clear previous storeId on close or account change so another Muse account never flashes.
    setStoreId('');
    setCanGoBack(false);
    setIsPopup(false);
    if (!visible) {
      setErrorText('');
      setWebLoading(false);
      setPreparing(false);
      return;
    }
    let cancelled = false;
    setPreparing(true);
    setErrorText('');
    void (async () => {
      try {
        if (typeof museNative.prepareAccountStore !== 'function') {
          throw new Error(t('当前平台暂不支持原生 Muse 网页通话视图。'));
        }
        const resolved = await museNative.prepareAccountStore(accountId);
        if (!cancelled && mountedRef.current) {
          setStoreId(resolved);
          setWebLoading(true);
        }
      } catch (error) {
        if (!cancelled && mountedRef.current) {
          setErrorText(error instanceof Error ? error.message : t('无法初始化 Muse 通话环境。'));
        }
      } finally {
        if (!cancelled && mountedRef.current) setPreparing(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [visible, accountId]);

  const sourceUrl = useMemo(() => buildMuseCallUrl(sessionId), [sessionId]);
  const NativeMuseWebView = visible ? getNativeMuseWebView() : null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <View style={styles.root} testID="muse-voice-call-modal">
        <View style={[styles.header, { paddingTop: Math.max(insets.top, 12) + 6 }]}>
          <View style={styles.titleBlock}>
            {isPopup || canGoBack ? (
              <Pressable
                testID="muse-call-back"
                accessibilityRole="button"
                accessibilityLabel={t('返回')}
                onPress={() => {
                  void Haptics.selectionAsync?.().catch(() => undefined);
                  if (isPopup) setClosePopupSignal(n => n + 1);
                  else setBackSignal(n => n + 1);
                }}
                style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
              >
                <BackIcon size={15} color={C.text} />
              </Pressable>
            ) : null}
            <View style={styles.liveDot} />
            <View style={styles.titleCopy}>
              <Text numberOfLines={1} style={styles.title}>{botName}</Text>
              <Text numberOfLines={1} style={styles.subtitle}>{t('Muse 官方实时语音')}</Text>
            </View>
          </View>

          <View style={styles.headerActions}>
            <Pressable
              testID="muse-call-reload"
              accessibilityRole="button"
              accessibilityLabel={t('刷新')}
              onPress={() => {
                void Haptics.selectionAsync?.().catch(() => undefined);
                setErrorText('');
                setWebLoading(true);
                setReloadSignal(n => n + 1);
              }}
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            >
              <Text style={styles.reloadText}>{t('刷新')}</Text>
            </Pressable>
            <Pressable
              testID="muse-call-close"
              accessibilityRole="button"
              accessibilityLabel={t('挂断')}
              onPress={() => {
                void Haptics.selectionAsync?.().catch(() => undefined);
                onClose();
              }}
              style={({ pressed }) => [styles.hangupBtn, pressed && styles.pressed]}
            >
              <HangUpIcon size={16} color="#ffffff" />
            </Pressable>
          </View>
        </View>

        <View style={styles.stage}>
          {errorText ? (
            <View style={styles.centerCard}>
              <VoiceWaveIcon size={28} color={C.text} />
              <Text style={styles.errorTitle}>{t('无法加载 Muse 实时通话')}</Text>
              <Text style={styles.errorBody}>{errorText}</Text>
              <View style={styles.errorActions}>
                <Pressable
                  onPress={() => {
                    setErrorText('');
                    setWebLoading(true);
                    setReloadSignal(n => n + 1);
                  }}
                  style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.secondaryBtnText}>{t('重试')}</Text>
                </Pressable>
                <Pressable
                  testID="muse-call-fallback-local"
                  onPress={onFallbackLocalVoice}
                  style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.primaryBtnText}>{t('切回原生语音通话')}</Text>
                </Pressable>
              </View>
            </View>
          ) : NativeMuseWebView && storeId ? (
            <>
              <NativeMuseWebView
                style={styles.webview}
                storeId={storeId}
                sourceUrl={sourceUrl}
                allowedHosts={ALLOWED_MUSE_CALL_HOSTS}
                backSignal={backSignal}
                forwardSignal={0}
                reloadSignal={reloadSignal}
                closePopupSignal={closePopupSignal}
                voiceMode={visible && Boolean(storeId)}
                autoClickVoice
                onNavigation={event => {
                  setCanGoBack(Boolean(event.nativeEvent?.canGoBack));
                  setIsPopup(Boolean(event.nativeEvent?.isPopup));
                }}
                onProgress={event => {
                  const loading = event.nativeEvent?.loading;
                  if (typeof loading === 'boolean') setWebLoading(loading);
                }}
                onLoadEnd={() => setWebLoading(false)}
                onError={event => {
                  setWebLoading(false);
                  const msg = event.nativeEvent?.message;
                  if (msg) setErrorText(msg);
                }}
              />
              {(preparing || webLoading) ? (
                <View style={styles.loadingPill} pointerEvents="none">
                  <ActivityIndicator size="small" color={C.text} />
                  <Text style={styles.loadingText}>{t('正在连接 Muse 实时通道…')}</Text>
                </View>
              ) : null}
            </>
          ) : (
            <View style={styles.centerCard}>
              {preparing ? (
                <>
                  <ActivityIndicator size="small" color={C.text} />
                  <Text style={styles.errorBody}>{t('正在准备 Muse 账号会话…')}</Text>
                </>
              ) : (
                <>
                  <VoiceWaveIcon size={28} color={C.text} />
                  <Text style={styles.errorTitle}>{t('Muse 原生通话面板仅在 iPhone 上可用')}</Text>
                  <Pressable
                    testID="muse-call-fallback-local"
                    onPress={onFallbackLocalVoice}
                    style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.primaryBtnText}>{t('切回原生语音通话')}</Text>
                  </Pressable>
                </>
              )}
            </View>
          )}
        </View>

        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 10) }]}>
          <Text numberOfLines={1} style={styles.footerHint}>
            {t('已复用 Muse 登录态 · 可随时切回原生语音通话')}
          </Text>
          <Pressable
            testID="muse-call-fallback-local-bar"
            accessibilityRole="button"
            onPress={onFallbackLocalVoice}
            style={({ pressed }) => [styles.fallbackPill, pressed && styles.pressed]}
          >
            <Text style={styles.fallbackPillText}>{t('原生语音')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  root: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 14,
    paddingBottom: 10,
    backgroundColor: C.bg,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
  },
  titleBlock: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 },
  backBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#10b981', flexShrink: 0 },
  titleCopy: { flex: 1, minWidth: 0 },
  title: { color: C.text, fontSize: 14, fontWeight: '600' },
  subtitle: { color: INK.quiet, fontSize: 11 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 },
  iconBtn: {
    height: 34,
    paddingHorizontal: 10,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  reloadText: { color: C.text, fontSize: 12, fontWeight: '500' },
  hangupBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.red,
  },
  stage: { flex: 1, backgroundColor: C.bg, position: 'relative' },
  webview: { flex: 1, backgroundColor: C.bg },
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
    borderColor: C.hairline,
  },
  loadingText: { color: C.text, fontSize: 12, fontWeight: '500' },
  centerCard: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    gap: 12,
  },
  errorTitle: { color: C.text, fontSize: 15, fontWeight: '600', textAlign: 'center' },
  errorBody: { color: INK.quiet, fontSize: 13, textAlign: 'center', lineHeight: 19 },
  errorActions: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },
  secondaryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  secondaryBtnText: { color: C.text, fontSize: 13, fontWeight: '600' },
  primaryBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 99,
    backgroundColor: C.paper,
  },
  primaryBtnText: { color: INK.onPaper, fontSize: 13, fontWeight: '600' },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingTop: 8,
    backgroundColor: C.bg,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },
  footerHint: { color: INK.quiet, fontSize: 11.5, flex: 1 },
  fallbackPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  fallbackPillText: { color: C.text, fontSize: 11.5, fontWeight: '600' },
  pressed: { opacity: 0.7 },
}));
