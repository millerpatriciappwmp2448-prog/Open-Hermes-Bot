import { useEffect, useState, type ComponentType } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { requireNativeViewManager } from 'expo-modules-core';
import * as Haptics from 'expo-haptics';
import { t, useTranslation } from '../i18n';
import { museNative } from '../museNative';
import { openSmartUrl } from '../smartBrowser';
import { themedStyles } from '../theme';
import { BackIcon, CloseIcon, ExportIcon, RefreshIcon } from './Icons';

type SpaceWebNavEvent = {
  nativeEvent?: {
    url?: string;
    canGoBack?: boolean;
    canGoForward?: boolean;
    isPopup?: boolean;
  };
};

type SpaceWebProgressEvent = {
  nativeEvent?: {
    progress?: number;
    loading?: boolean;
  };
};

type SpaceWebViewProps = {
  style?: Record<string, unknown>;
  storeId: string;
  sourceUrl: string;
  allowedHosts: string[];
  onNavigation?: (event: SpaceWebNavEvent) => void;
  onProgress?: (event: SpaceWebProgressEvent) => void;
  onError?: (event: { nativeEvent?: { message?: string } }) => void;
  onLoadEnd?: () => void;
  backSignal: number;
  forwardSignal: number;
  reloadSignal: number;
  closePopupSignal: number;
  spaceMode?: boolean;
};

let NativeAccountWebView: ComponentType<SpaceWebViewProps> | null = null;
if (Platform.OS === 'ios') {
  try {
    NativeAccountWebView = requireNativeViewManager<SpaceWebViewProps>('HermesMuse', 'AccountWebView');
  } catch {
    NativeAccountWebView = null;
  }
}

function parseConnSpace(rawUrl?: string): { hostMuse?: string; spaceId?: string } {
  const s = String(rawUrl || '').trim();
  if (!s) return {};
  const m = /(?:^|\/)connection-space\/([^/?#]+)\/([^/?#]+)/i.exec(s);
  if (!m) return {};
  try {
    return { hostMuse: decodeURIComponent(m[1]), spaceId: decodeURIComponent(m[2]) };
  } catch {
    return { hostMuse: m[1], spaceId: m[2] };
  }
}

/**
 * Resolve the canonical live web URL for any Muse Space so it opens inside the
 * account's authenticated WKWebView with full native CVM/peer-space parity.
 */
export function resolveMuseSpaceWebUrl(opts: {
  slug?: string;
  hostMuse?: string;
  spaceId?: string;
  url?: string;
}): string | null {
  const rawUrl = String(opts.url || '').trim();
  const conn = parseConnSpace(rawUrl);
  const hostMuse = String(opts.hostMuse || conn.hostMuse || '').trim();
  const spaceId = String(opts.spaceId || conn.spaceId || '').trim();
  const slug = String(opts.slug || '').trim();

  if (rawUrl && /^https?:\/\//i.test(rawUrl)) {
    return rawUrl;
  }
  if (hostMuse && (spaceId || slug)) {
    return `https://muse.ai/connection-space/${encodeURIComponent(hostMuse)}/${encodeURIComponent(spaceId || slug)}`;
  }
  if (slug) {
    return `https://muse.ai/library/artifacts/${encodeURIComponent(slug)}`;
  }
  return null;
}

export function MuseSpaceWebModal({
  visible,
  inline,
  fullScreenSafeArea,
  title,
  accountId,
  sourceUrl,
  onClose,
}: {
  visible: boolean;
  inline?: boolean;
  fullScreenSafeArea?: boolean;
  title: string;
  accountId: string;
  sourceUrl: string;
  onClose: () => void;
}) {
  useTranslation();
  const { styles, C } = useStyles();
  const insets = useSafeAreaInsets();
  const [storeId, setStoreId] = useState('');
  const [storeReady, setStoreReady] = useState(false);
  const [progress, setProgress] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [canGoBack, setCanGoBack] = useState(false);
  const [currentUrl, setCurrentUrl] = useState(sourceUrl);
  const [backSignal, setBackSignal] = useState(0);
  const [reloadSignal, setReloadSignal] = useState(0);

  useEffect(() => {
    setCurrentUrl(sourceUrl);
    setErrorMsg('');
    setLoading(true);
    setProgress(0.12);
    setCanGoBack(false);
  }, [sourceUrl, visible]);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    setStoreReady(false);
    setStoreId('');
    if (!accountId || Platform.OS !== 'ios') {
      setStoreReady(true);
      return () => { active = false; };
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
        setErrorMsg(err instanceof Error ? err.message : t('无法加载空间网页，请重试或用浏览器打开。'));
        setStoreReady(true);
      });
    return () => { active = false; };
  }, [accountId, visible]);

  if (!visible) return null;

  const showSafeInsets = !inline || fullScreenSafeArea;
  const content = (
    <View
      testID="muse-space-web-modal"
      style={[
        styles.root,
        inline ? styles.inlineRoot : null,
        showSafeInsets
          ? { paddingTop: Math.max(8, insets.top + 2), paddingBottom: 0 }
          : null,
      ]}
    >
      <View style={styles.header}>
        <Pressable
          testID="muse-space-web-back"
          accessibilityRole="button"
          accessibilityLabel={canGoBack ? t('后退') : t('关闭')}
          onPress={() => {
            void Haptics.selectionAsync?.().catch(() => undefined);
            if (canGoBack) setBackSignal(n => n + 1);
            else onClose();
          }}
          hitSlop={8}
          style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
        >
          <BackIcon size={16} color={C.text} />
        </Pressable>
        <Text numberOfLines={1} style={styles.title}>{title || t('Muse 空间')}</Text>
        <Pressable
          testID="muse-space-web-reload"
          accessibilityRole="button"
          accessibilityLabel={t('刷新')}
          onPress={() => {
            void Haptics.selectionAsync?.().catch(() => undefined);
            setErrorMsg('');
            setLoading(true);
            setProgress(0.12);
            setReloadSignal(n => n + 1);
          }}
          hitSlop={8}
          style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
        >
          <RefreshIcon size={14} color={C.text} />
        </Pressable>
        <Pressable
          testID="muse-space-web-external"
          accessibilityRole="button"
          accessibilityLabel={t('在浏览器中打开')}
          onPress={() => {
            void Haptics.selectionAsync?.().catch(() => undefined);
            void openSmartUrl(currentUrl || sourceUrl, { preferInAppSafari: true });
          }}
          hitSlop={8}
          style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
        >
          <ExportIcon size={14} color={C.text} />
        </Pressable>
        <Pressable
          testID="muse-space-web-close"
          accessibilityRole="button"
          accessibilityLabel={t('关闭')}
          onPress={onClose}
          hitSlop={8}
          style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
        >
          <CloseIcon size={15} color={C.text} />
        </Pressable>
      </View>

      {loading && progress < 1 ? (
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${Math.max(8, Math.min(100, Math.round(progress * 100)))}%` }]} />
        </View>
      ) : null}

      <View style={styles.webStage}>
        {!NativeAccountWebView ? (
          <View style={styles.fallback}>
            <Text style={styles.fallbackText}>{t('请在浏览器中打开此空间网页。')}</Text>
            <Pressable
              onPress={() => void openSmartUrl(currentUrl || sourceUrl, { preferInAppSafari: true })}
              style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.primaryBtnText}>{t('在浏览器中打开')}</Text>
            </Pressable>
          </View>
        ) : !storeReady || !storeId ? (
          <View style={styles.fallback}>
            <ActivityIndicator size="small" color={C.blue} />
            <Text style={styles.fallbackText}>{t('正在打开空间…')}</Text>
          </View>
        ) : errorMsg ? (
          <View style={styles.fallback}>
            <Text style={styles.fallbackText}>{errorMsg}</Text>
            <View style={styles.fallbackRow}>
              <Pressable
                onPress={() => {
                  setErrorMsg('');
                  setLoading(true);
                  setProgress(0.12);
                  setReloadSignal(n => n + 1);
                }}
                style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
              >
                <Text style={styles.secondaryBtnText}>{t('重试')}</Text>
              </Pressable>
              <Pressable
                onPress={() => void openSmartUrl(currentUrl || sourceUrl, { preferInAppSafari: true })}
                style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
              >
                <Text style={styles.primaryBtnText}>{t('在浏览器中打开')}</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <NativeAccountWebView
            key={`${storeId}:${sourceUrl}`}
            style={{ flex: 1, width: '100%', height: '100%' }}
            storeId={storeId}
            sourceUrl={sourceUrl}
            allowedHosts={[]}
            backSignal={backSignal}
            forwardSignal={0}
            reloadSignal={reloadSignal}
            closePopupSignal={0}
            spaceMode
            onLoadEnd={() => {
              setLoading(false);
              setProgress(1);
            }}
            onProgress={ev => {
              const p = typeof ev?.nativeEvent?.progress === 'number' ? ev.nativeEvent.progress : 0;
              const isLoading = ev?.nativeEvent?.loading !== false;
              setProgress(p);
              setLoading(isLoading && p < 0.99);
            }}
            onNavigation={ev => {
              if (ev?.nativeEvent?.url) setCurrentUrl(ev.nativeEvent.url);
              if (typeof ev?.nativeEvent?.canGoBack === 'boolean') setCanGoBack(ev.nativeEvent.canGoBack);
            }}
            onError={ev => {
              setLoading(false);
              setErrorMsg(ev?.nativeEvent?.message || t('无法加载空间网页，请重试或用浏览器打开。'));
            }}
          />
        )}
      </View>
    </View>
  );

  if (inline) return content;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      {content}
    </Modal>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  root: {
    flex: 1,
    backgroundColor: C.bg,
  },
  inlineRoot: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 45,
    backgroundColor: C.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: C.line,
  },
  iconBtn: {
    width: 31,
    height: 31,
    borderRadius: 15.5,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    flex: 1,
    color: C.text,
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  pressed: { opacity: 0.72 },
  progressTrack: {
    height: 2,
    width: '100%',
    backgroundColor: 'transparent',
  },
  progressFill: {
    height: 2,
    backgroundColor: C.blue,
  },
  webStage: {
    flex: 1,
    backgroundColor: C.bg,
  },
  fallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  fallbackText: {
    color: INK.quiet,
    fontSize: 13.5,
    textAlign: 'center',
  },
  fallbackRow: {
    flexDirection: 'row',
    gap: 10,
  },
  primaryBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: C.paper,
  },
  primaryBtnText: {
    color: INK.onPaper,
    fontSize: 13,
    fontWeight: '700',
  },
  secondaryBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  secondaryBtnText: {
    color: C.text,
    fontSize: 13,
    fontWeight: '600',
  },
}));
