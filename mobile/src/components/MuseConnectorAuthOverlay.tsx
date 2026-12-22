import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import {
  ActivityIndicator,
  AppState,
  Linking,
  Platform,
  Pressable,
  Text,
  View,
} from 'react-native';
import { requireNativeViewManager } from 'expo-modules-core';
import * as Haptics from 'expo-haptics';
import { t, useTranslation } from '../i18n';
import { isLikelyMuseOAuthCallbackUrl, isMuseHost } from '../museConnectorHelpers';
import { isWkWebViewBlockedOAuthUrl } from '../smartBrowser';
import {
  getMuseConnectorDetail,
  museNative,
  type MuseConnectorItem,
} from '../museNative';
import { themedStyles } from '../theme';
import { BackIcon, ExportIcon, RefreshIcon } from './Icons';
import { MuseConnectorIcon } from './MuseConnectorIcon';

type AccountWebNavEvent = {
  nativeEvent?: {
    url?: string;
    canGoBack?: boolean;
    canGoForward?: boolean;
    isPopup?: boolean;
  };
};

type AccountWebProgressEvent = {
  nativeEvent?: {
    progress?: number;
    loading?: boolean;
  };
};

type AccountWebViewProps = {
  style?: Record<string, unknown>;
  storeId: string;
  sourceUrl: string;
  allowedHosts: string[];
  onNavigation?: (event: AccountWebNavEvent) => void;
  onOpenWindow?: (event: { nativeEvent?: { url?: string } }) => void;
  onProgress?: (event: AccountWebProgressEvent) => void;
  onError?: (event: { nativeEvent?: { message?: string } }) => void;
  onLoadEnd?: () => void;
  backSignal: number;
  forwardSignal: number;
  reloadSignal: number;
  closePopupSignal: number;
};

let MuseAccountWebView: ComponentType<AccountWebViewProps> | null = null;
if (Platform.OS === 'ios') {
  try {
    MuseAccountWebView = requireNativeViewManager<AccountWebViewProps>('HermesMuse', 'AccountWebView');
  } catch {
    MuseAccountWebView = null;
  }
}

export type MuseConnectorAuthOverlayProps = {
  accountId: string;
  connector: MuseConnectorItem;
  url: string;
  mode: 'oauth' | 'web_setup';
  sessionId?: string;
  hintText?: string;
  onClose: () => void;
  onConnected: () => void;
};

function hostLabelOf(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname || 'muse.ai';
  } catch {
    return 'muse.ai';
  }
}

export function MuseConnectorAuthOverlay({
  accountId,
  connector,
  url,
  mode,
  sessionId,
  hintText,
  onClose,
  onConnected,
}: MuseConnectorAuthOverlayProps) {
  useTranslation();
  const { styles, C, INK } = useStyles();

  const [storeId, setStoreId] = useState('');
  const [storeReady, setStoreReady] = useState(false);
  const [currentUrl, setCurrentUrl] = useState(url);
  const [canGoBack, setCanGoBack] = useState(false);
  const [isPopup, setIsPopup] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadProgress, setLoadProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const [checkingSync, setCheckingSync] = useState(false);
  const [backSignal, setBackSignal] = useState(0);
  const [reloadSignal, setReloadSignal] = useState(0);
  const [closePopupSignal, setClosePopupSignal] = useState(0);

  const hadExternalHostRef = useRef(!isMuseHost(url));
  const autoCheckRunningRef = useRef(false);
  const openedExternalBrowserRef = useRef(false);
  const autoHandedOffSafariUrlRef = useRef('');
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setCurrentUrl(url);
    hadExternalHostRef.current = !isMuseHost(url);
    autoCheckRunningRef.current = false;
    autoHandedOffSafariUrlRef.current = '';
    setErrorMsg('');
    setLoading(true);
    setLoadProgress(0.15);
  }, [url]);

  useEffect(() => {
    let active = true;
    setStoreReady(false);
    setStoreId('');
    if (!accountId || Platform.OS !== 'ios') {
      setStoreReady(true);
      return () => {
        active = false;
      };
    }
    void museNative
      .prepareAccountStore(accountId)
      .then(id => {
        if (!active) return;
        setStoreId(id);
        setStoreReady(true);
      })
      .catch(err => {
        if (!active) return;
        setErrorMsg(err instanceof Error ? err.message : t('无法初始化 Muse 登录会话，可尝试在 Safari 中打开。'));
        setStoreReady(true);
      });
    return () => {
      active = false;
    };
  }, [accountId]);

  const verifyConnectedLoop = useCallback(async () => {
    if (!accountId || autoCheckRunningRef.current) return;
    autoCheckRunningRef.current = true;
    setCheckingSync(true);
    try {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        if (!mountedRef.current) return;
        const detail = await getMuseConnectorDetail(accountId, connector.id, sessionId).catch(() => null);
        if (!mountedRef.current) return;
        if (detail?.connected) {
          void Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
          onConnected();
          return;
        }
        if (attempt < 4) {
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      }
    } finally {
      if (mountedRef.current) setCheckingSync(false);
      autoCheckRunningRef.current = false;
    }
  }, [accountId, connector.id, onConnected, sessionId]);

  // Auto-hand off initial Google / Apple / Microsoft OAuth URLs to SFSafariViewController
  // because those providers reject embedded WKWebView with 403 disallowed_useragent.
  useEffect(() => {
    if (
      Platform.OS === 'ios'
      && mode === 'oauth'
      && isWkWebViewBlockedOAuthUrl(url)
      && autoHandedOffSafariUrlRef.current !== url
      && typeof museNative.presentSafariAuth === 'function'
    ) {
      autoHandedOffSafariUrlRef.current = url;
      void museNative.presentSafariAuth(url).then(() => {
        if (mountedRef.current) void verifyConnectedLoop();
      }).catch(() => undefined);
    }
  }, [url, mode, verifyConnectedLoop]);

  // Auto-sync connector status when returning from Safari / external browser app.
  useEffect(() => {
    const sub = AppState.addEventListener?.('change', state => {
      if (state === 'active' && openedExternalBrowserRef.current) {
        openedExternalBrowserRef.current = false;
        void verifyConnectedLoop();
      }
    });
    return () => sub?.remove?.();
  }, [verifyConnectedLoop]);

  const openSafariSso = useCallback(async () => {
    const target = (currentUrl || url || '').trim();
    if (!target) return;
    void Haptics.selectionAsync?.().catch(() => undefined);
    setErrorMsg('');
    if (Platform.OS === 'ios' && typeof museNative.presentSafariAuth === 'function') {
      try {
        await museNative.presentSafariAuth(target);
        if (mountedRef.current) {
          void verifyConnectedLoop();
        }
        return;
      } catch {
        // Fall through to system default browser if native SFSafariViewController is unavailable.
      }
    }
    openedExternalBrowserRef.current = true;
    await Linking.openURL(target).catch(() => undefined);
  }, [currentUrl, url, verifyConnectedLoop]);

  const openSystemBrowser = useCallback(async () => {
    const target = (currentUrl || url || '').trim();
    if (!target) return;
    void Haptics.selectionAsync?.().catch(() => undefined);
    openedExternalBrowserRef.current = true;
    await Linking.openURL(target).catch(() => undefined);
  }, [currentUrl, url]);

  const handleNavigation = useCallback(
    (event: AccountWebNavEvent) => {
      const ev = event?.nativeEvent;
      if (!ev) return;
      const nextUrl = String(ev.url || '').trim();
      if (nextUrl) {
        setCurrentUrl(nextUrl);
        if (!isMuseHost(nextUrl)) {
          hadExternalHostRef.current = true;
        }
        if (isLikelyMuseOAuthCallbackUrl(nextUrl, hadExternalHostRef.current)) {
          void verifyConnectedLoop();
        }
        // If an in-flight OAuth redirect lands on Google/Apple/Microsoft (which block WKWebView),
        // seamlessly hand off to SFSafariViewController once so the user doesn't hit 403 disallowed_useragent.
        if (
          Platform.OS === 'ios'
          && isWkWebViewBlockedOAuthUrl(nextUrl)
          && autoHandedOffSafariUrlRef.current !== nextUrl
          && typeof museNative.presentSafariAuth === 'function'
        ) {
          autoHandedOffSafariUrlRef.current = nextUrl;
          void museNative.presentSafariAuth(nextUrl).then(() => {
            if (mountedRef.current) void verifyConnectedLoop();
          }).catch(() => undefined);
        }
      }
      setCanGoBack(Boolean(ev.canGoBack));
      setIsPopup(Boolean(ev.isPopup));
    },
    [verifyConnectedLoop],
  );

  const handleProgress = useCallback((event: AccountWebProgressEvent) => {
    const ev = event?.nativeEvent;
    if (!ev) return;
    if (typeof ev.progress === 'number') setLoadProgress(ev.progress);
    if (typeof ev.loading === 'boolean') setLoading(ev.loading);
  }, []);

  const hostLabel = useMemo(() => hostLabelOf(currentUrl || url), [currentUrl, url]);
  const progressPct = Math.max(8, Math.min(100, Math.round(loadProgress * 100)));

  return (
    <View testID="muse-connector-auth-overlay" style={styles.overlay}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <MuseConnectorIcon connector={connector} accountId={accountId} size={30} />
          <View style={styles.headerCopy}>
            <Text numberOfLines={1} style={styles.headerTitle}>
              {t('连接「{0}」', { '0': connector.name })}
            </Text>
            <Text numberOfLines={1} style={styles.headerSub}>
              {checkingSync ? t('正在验证授权状态…') : hostLabel}
            </Text>
          </View>
        </View>

        <View style={styles.headerBtns}>
          {canGoBack || isPopup ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('返回')}
              onPress={() => {
                if (isPopup) setClosePopupSignal(n => n + 1);
                else setBackSignal(n => n + 1);
              }}
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            >
              <BackIcon size={14} color={C.text} />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('刷新')}
            onPress={() => {
              setErrorMsg('');
              setReloadSignal(n => n + 1);
            }}
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
          >
            <RefreshIcon size={13} color={C.text} />
          </Pressable>
          <Pressable
            testID="muse-connector-auth-safari"
            accessibilityRole="button"
            accessibilityLabel={t('在 Safari 打开')}
            onPress={() => void openSafariSso()}
            style={({ pressed }) => [styles.safariBtn, pressed && styles.pressed]}
          >
            <ExportIcon size={12} color={C.text} />
            <Text style={styles.safariBtnText}>Safari</Text>
          </Pressable>
          <Pressable
            testID="muse-connector-auth-done"
            onPress={onClose}
            style={({ pressed }) => [styles.doneBtn, pressed && styles.pressed]}
          >
            <Text style={styles.doneBtnText}>{t('完成')}</Text>
          </Pressable>
        </View>
      </View>

      {loading ? (
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
        </View>
      ) : null}

      {/* Safari SSO Quick-Auth Bar: reuse iPhone Safari cookies, iCloud Keychain & Passkeys */}
      <View style={styles.ssoBar}>
        <View style={styles.ssoCopy}>
          <Text style={styles.ssoTitle}>{t('免重复登录：复用手机 Safari 登录态')}</Text>
          <Text style={styles.ssoSub}>
            {t('使用系统 Safari 视图共享已有 Cookie 与面容通行密钥，授权后关闭即可自动同步。')}
          </Text>
        </View>
        <View style={styles.ssoActions}>
          <Pressable
            testID="muse-connector-sso-safari"
            accessibilityRole="button"
            onPress={() => void openSafariSso()}
            style={({ pressed }) => [styles.ssoPrimaryBtn, pressed && styles.pressed]}
          >
            <Text style={styles.ssoPrimaryText}>{t('Safari 授权')}</Text>
          </Pressable>
          <Pressable
            testID="muse-connector-sso-external"
            accessibilityRole="button"
            onPress={() => void openSystemBrowser()}
            style={({ pressed }) => [styles.ssoQuietBtn, pressed && styles.pressed]}
          >
            <Text style={styles.ssoQuietText}>{t('默认浏览器')}</Text>
          </Pressable>
        </View>
      </View>

      {hintText || mode === 'web_setup' ? (
        <View style={styles.hintBanner}>
          <Text style={styles.hintText}>
            {hintText || t('已自动携带当前 Muse 登录态。请在此页完成「{0}」授权，完成后点击右上角「完成」同步。', { '0': connector.name })}
          </Text>
        </View>
      ) : null}

      {errorMsg ? (
        <View style={styles.errorBanner}>
          <Text numberOfLines={2} style={styles.errorText}>{errorMsg}</Text>
          <Pressable
            onPress={() => void openSafariSso()}
            style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
          >
            <Text style={styles.tinyBtnText}>{t('Safari 打开')}</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.webContainer}>
        {Platform.OS !== 'ios' || !MuseAccountWebView ? (
          <View style={styles.fallbackBox}>
            <Text style={styles.fallbackTitle}>{t('请在打开的网页中完成授权')}</Text>
            <Text style={styles.fallbackSub}>
              {t('当前环境暂不支持内置 WebView，可点击下方在外部浏览器打开并完成连接。')}
            </Text>
            <Pressable
              onPress={() => void Linking.openURL(currentUrl || url)}
              style={({ pressed }) => [styles.doneBtn, pressed && styles.pressed]}
            >
              <Text style={styles.doneBtnText}>{t('在浏览器中打开')}</Text>
            </Pressable>
          </View>
        ) : !storeReady || !storeId ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="small" color={C.blue} />
            <Text style={styles.loadingText}>{t('正在加载账号授权环境…')}</Text>
          </View>
        ) : (
          <MuseAccountWebView
            key={`${storeId}:${url}`}
            style={{ flex: 1, width: '100%', height: '100%' }}
            storeId={storeId}
            sourceUrl={url}
            allowedHosts={[]}
            backSignal={backSignal}
            forwardSignal={0}
            reloadSignal={reloadSignal}
            closePopupSignal={closePopupSignal}
            onLoadEnd={() => {
              setLoading(false);
              setLoadProgress(1);
            }}
            onProgress={handleProgress}
            onNavigation={handleNavigation}
            onOpenWindow={ev => {
              const target = ev?.nativeEvent?.url;
              if (target && !isMuseHost(target)) {
                hadExternalHostRef.current = true;
              }
            }}
            onError={ev => {
              setLoading(false);
              setErrorMsg(ev?.nativeEvent?.message || t('授权页面加载失败，可尝试刷新或用 Safari 打开。'));
            }}
          />
        )}
      </View>
    </View>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 40,
    backgroundColor: C.sheet,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: C.cardRaised,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    flex: 1,
    minWidth: 0,
  },
  headerCopy: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  headerTitle: {
    color: C.text,
    fontSize: 13.5,
    fontWeight: '700',
  },
  headerSub: {
    color: INK.quiet,
    fontSize: 11,
  },
  headerBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  iconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  safariBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  safariBtnText: {
    color: C.text,
    fontSize: 11,
    fontWeight: '600',
  },
  doneBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.paper,
  },
  doneBtnText: {
    color: INK.onPaper,
    fontSize: 11.5,
    fontWeight: '700',
  },
  progressTrack: {
    height: 2,
    backgroundColor: C.hairline,
    overflow: 'hidden',
  },
  progressFill: {
    height: 2,
    backgroundColor: C.blue,
  },
  hintBanner: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: '#2563eb10',
    borderBottomWidth: 1,
    borderBottomColor: '#2563eb24',
  },
  hintText: {
    color: C.text2,
    fontSize: 11.5,
    lineHeight: 16,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: '#dc262612',
    borderBottomWidth: 1,
    borderBottomColor: '#dc262630',
  },
  errorText: {
    flex: 1,
    color: C.red,
    fontSize: 11.5,
  },
  tinyBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  tinyBtnText: {
    color: C.text,
    fontSize: 11,
    fontWeight: '600',
  },
  ssoBar: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: C.sheet2,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
    gap: 8,
  },
  ssoCopy: {
    gap: 2,
  },
  ssoTitle: {
    color: C.text,
    fontSize: 12.5,
    fontWeight: '600',
  },
  ssoSub: {
    color: INK.quiet,
    fontSize: 11,
    lineHeight: 15.5,
  },
  ssoActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  ssoPrimaryBtn: {
    flex: 1,
    height: 36,
    borderRadius: 18,
    backgroundColor: C.paper,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  ssoPrimaryText: {
    color: INK.onPaper,
    fontSize: 12.5,
    fontWeight: '600',
  },
  ssoQuietBtn: {
    height: 36,
    borderRadius: 18,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  ssoQuietText: {
    color: C.text,
    fontSize: 12.5,
    fontWeight: '600',
  },
  webContainer: {
    flex: 1,
    minHeight: 240,
    backgroundColor: C.bg,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  loadingText: {
    color: INK.quiet,
    fontSize: 12,
  },
  fallbackBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 10,
  },
  fallbackTitle: {
    color: C.text,
    fontSize: 14,
    fontWeight: '700',
  },
  fallbackSub: {
    color: INK.quiet,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },
  pressed: { opacity: 0.72 },
}));
