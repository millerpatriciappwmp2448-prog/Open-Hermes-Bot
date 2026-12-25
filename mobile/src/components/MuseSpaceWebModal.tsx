import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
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
import {
  fetchMuseSpaceSubresource,
  fetchMuseStaticSpaceFast,
  getCachedMuseStaticSpaceHtml,
  lookupMuseSpaceMeta,
  museNative,
} from '../museNative';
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

type SpaceBrowserStateEvent = {
  nativeEvent?: {
    type?: string;
    hasFrame?: boolean;
    loaded?: boolean;
    innerFrame?: boolean;
    warmHit?: boolean;
    reapplied?: boolean;
  };
};

type SpaceWebViewProps = {
  style?: Record<string, unknown>;
  storeId: string;
  sourceUrl: string;
  allowedHosts: string[];
  onNavigation?: (event: SpaceWebNavEvent) => void;
  onProgress?: (event: SpaceWebProgressEvent) => void;
  onBrowserState?: (event: SpaceBrowserStateEvent) => void;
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

function getStaticWebViewComponent(): ComponentType<any> | null {
  try {
    const mod = require('react-native-webview');
    return (mod?.WebView || mod?.default || null) as ComponentType<any> | null;
  } catch {
    return null;
  }
}

const preparedStoreIdCache = new Map<string, string>();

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

export function extractOwnedSpaceSlug(rawUrl?: string): string | undefined {
  const s = String(rawUrl || '').trim();
  if (!s) return undefined;
  const m = /(?:^|\/)library\/artifacts\/([^/?#]+)/i.exec(s);
  if (!m) return undefined;
  try {
    return decodeURIComponent(m[1]).trim() || undefined;
  } catch {
    return m[1].trim() || undefined;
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

function buildStaticSpaceDocument(rawHtml: string, dark: boolean, enableSpaceTunnel: boolean): string {
  const bg = dark ? '#0b101b' : '#ffffff';
  const fg = dark ? '#f3f4f6' : '#111827';
  const viewportMeta = '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=3,viewport-fit=cover,user-scalable=yes" />';
  const mobileCss = `<style id="__hermes_static_space_css">:root{color-scheme:${dark ? 'dark' : 'light'};}*,*::before,*::after{box-sizing:border-box;}html{min-height:100%!important;height:auto!important;overflow-x:hidden!important;overflow-y:auto!important;-webkit-overflow-scrolling:touch!important;-webkit-text-size-adjust:100%!important;}body{margin:0;min-height:100%!important;height:auto!important;overflow-x:hidden!important;overflow-y:visible!important;-webkit-overflow-scrolling:touch!important;touch-action:pan-y pinch-zoom!important;background:${bg};color:${fg};padding-bottom:max(20px,env(safe-area-inset-bottom));}img,video,svg,canvas{max-width:100%;}img,video{height:auto;}table,pre{max-width:100%;overflow-x:auto;}</style>`;
  const tunnel = enableSpaceTunnel ? `
    var pending={},seq=1;
    window.__hermesSpaceResolve=function(id,res){
      var p=pending[id];if(!p)return;delete pending[id];
      try{
        var st=(res&&typeof res.status==='number')?res.status:200;
        var mime=(res&&res.mimeType)||'application/octet-stream';
        var h=new Headers({'content-type':mime});
        var body='';
        if(res&&typeof res.text==='string'){body=res.text;}
        else if(res&&res.dataBase64){var bin=atob(res.dataBase64),arr=new Uint8Array(bin.length);for(var i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);body=arr;}
        p.resolve(new Response(body,{status:st,headers:h}));
      }catch(e){p.reject(e);}
    };
    var origFetch=window.fetch?window.fetch.bind(window):null;
    function toSub(u){
      try{
        var s=String(u||'').trim();
        if(!s||/^data:|^blob:/i.test(s))return null;
        if(/^https?:\\/\\//i.test(s)){
          var parsed=new URL(s);
          if(parsed.origin==='https://muse.ai'){
            var m=/^\\/spaces\\/cvm\\/[^/]+\\/(.*)$/.exec(parsed.pathname);
            if(m)return m[1]+(parsed.search||'');
          }
          return null;
        }
        return s.replace(/^\\.?\\//,'');
      }catch(_){return null;}
    }
    if(origFetch){
      window.fetch=function(input,init){
        try{
          var rawUrl=typeof input==='string'?input:(input&&input.url)||'';
          var sub=toSub(rawUrl);
          if(sub&&window.ReactNativeWebView&&window.ReactNativeWebView.postMessage){
            var method=(init&&init.method)||(input&&input.method)||'GET';
            var bodyStr=null;
            if(init&&init.body!=null){
              bodyStr=typeof init.body==='string'?init.body:(init.body instanceof URLSearchParams?init.body.toString():JSON.stringify(init.body));
            }
            var reqId='sf-'+(seq++);
            return new Promise(function(resolve,reject){
              pending[reqId]={resolve:resolve,reject:reject};
              post({event:'space_fetch',reqId:reqId,method:String(method).toUpperCase(),subpath:sub,body:bodyStr});
              setTimeout(function(){if(pending[reqId]){delete pending[reqId];reject(new Error('Space request timed out'));}},20000);
            });
          }
        }catch(_){}
        return origFetch(input,init);
      };
    }` : '';
  const bridgeScript = `<script>(function(){
    function post(obj){try{if(window.ReactNativeWebView&&window.ReactNativeWebView.postMessage){window.ReactNativeWebView.postMessage(JSON.stringify(obj));}}catch(_){}}
    function unclipTallBody(){
      try{
        if(!document.body||typeof window.getComputedStyle!=='function')return;
        var cs=window.getComputedStyle(document.body);
        if(cs&&cs.display&&cs.display.indexOf('flex')!==-1&&cs.alignItems==='center'&&document.body.scrollHeight>document.body.clientHeight+4){
          document.body.style.alignItems='flex-start';
        }
      }catch(_){}
    }
    if(document.readyState!=='loading')unclipTallBody();
    document.addEventListener('DOMContentLoaded',unclipTallBody,{once:true});
    setTimeout(unclipTallBody,240);
    window.open=function(u){if(u&&typeof u==='string'){post({event:'open_url',url:u});}return null;};
    document.addEventListener('click',function(ev){
      try{
        var a=ev.target&&ev.target.closest?ev.target.closest('a[href]'):null;
        if(!a)return;
        var href=(a.getAttribute('href')||'').trim();
        if(href&&!/^#/.test(href)&&!/^javascript:/i.test(href)){
          ev.preventDefault();
          post({event:'open_url',url:href});
        }
      }catch(_){}
    },false);
    ${tunnel}
  })();</script>`;

  if (/<!doctype|<html/i.test(rawHtml)) {
    const cleaned = rawHtml.replace(/<meta[^>]+name=["']viewport["'][^>]*>/gi, '');
    if (/<\/head>/i.test(cleaned)) {
      const withViewport = /<head[^>]*>/i.test(cleaned)
        ? cleaned.replace(/<head([^>]*)>/i, `<head$1>${viewportMeta}`)
        : `${viewportMeta}${cleaned}`;
      return `${withViewport.replace(/<\/head>/i, `${mobileCss}</head>`)}${bridgeScript}`;
    }
    if (/<head[^>]*>/i.test(cleaned)) {
      return `${cleaned.replace(/<head([^>]*)>/i, `<head$1>${viewportMeta}${mobileCss}`)}${bridgeScript}`;
    }
    return `${viewportMeta}${mobileCss}${cleaned}${bridgeScript}`;
  }
  return `<!doctype html><html><head><meta charset="utf-8" />${viewportMeta}${mobileCss}</head><body>${rawHtml}${bridgeScript}</body></html>`;
}

export function MuseSpaceWebModal({
  visible,
  inline,
  fullScreenSafeArea,
  title,
  accountId,
  sourceUrl,
  slug,
  hostMuse,
  isShared,
  runtime,
  hasServerActions,
  onClose,
}: {
  visible: boolean;
  inline?: boolean;
  fullScreenSafeArea?: boolean;
  title: string;
  accountId: string;
  sourceUrl: string;
  slug?: string;
  hostMuse?: string;
  isShared?: boolean;
  runtime?: string;
  hasServerActions?: boolean;
  onClose: () => void;
}) {
  useTranslation();
  const { styles, C, scheme } = useStyles();
  const dark = scheme === 'dark';
  const insets = useSafeAreaInsets();
  const staticWebViewRef = useRef<any>(null);
  const StaticWebView = useMemo(() => getStaticWebViewComponent(), []);

  const effectiveSlug = useMemo(
    () => (slug && slug.trim()) || extractOwnedSpaceSlug(sourceUrl),
    [slug, sourceUrl],
  );
  const metaHint = useMemo(
    () => (accountId && (effectiveSlug || title)
      ? lookupMuseSpaceMeta(accountId, { slug: effectiveSlug, title })
      : null),
    [accountId, effectiveSlug, title],
  );
  const resolvedRuntime = runtime ?? metaHint?.runtime;
  const resolvedHasServerActions = hasServerActions ?? metaHint?.hasServerActions;
  const isPeerSpace = Boolean(hostMuse || isShared || /\/connection-space\//i.test(sourceUrl));
  const canTryStaticFastPath = Boolean(
    StaticWebView
    && accountId
    && effectiveSlug
    && !isPeerSpace
    && resolvedHasServerActions !== true
    && (!resolvedRuntime || resolvedRuntime.toLowerCase() === 'static'),
  );

  const [renderMode, setRenderMode] = useState<'probing' | 'static' | 'live'>('live');
  const [staticHtml, setStaticHtml] = useState('');
  const [storeId, setStoreId] = useState(() => (accountId ? preparedStoreIdCache.get(accountId) || '' : ''));
  const [storeReady, setStoreReady] = useState(() => Boolean(accountId && preparedStoreIdCache.has(accountId)));
  const [progress, setProgress] = useState(0);
  const [loading, setLoading] = useState(true);
  const [liveContentReady, setLiveContentReady] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [canGoBack, setCanGoBack] = useState(false);
  const [currentUrl, setCurrentUrl] = useState(sourceUrl);
  const [backSignal, setBackSignal] = useState(0);
  const [reloadSignal, setReloadSignal] = useState(0);

  const fallbackToLive = useCallback(() => {
    setStaticHtml('');
    setRenderMode('live');
    setLiveContentReady(false);
    setLoading(true);
    setProgress(0.18);
  }, []);

  useEffect(() => {
    if (!visible) return;
    setCurrentUrl(sourceUrl);
    setErrorMsg('');
    setCanGoBack(false);
    setLiveContentReady(false);

    if (canTryStaticFastPath && effectiveSlug) {
      const cached = getCachedMuseStaticSpaceHtml(accountId, effectiveSlug);
      if (cached?.html) {
        setStaticHtml(cached.html);
        setRenderMode('static');
        setLoading(false);
        setProgress(1);
        return;
      }
      let active = true;
      setStaticHtml('');
      setRenderMode('probing');
      setLoading(true);
      setProgress(0.22);
      void fetchMuseStaticSpaceFast(accountId, effectiveSlug, { timeoutMs: 2600 })
        .then(res => {
          if (!active) return;
          if (res?.html) {
            setStaticHtml(res.html);
            setRenderMode('static');
            setLoading(false);
            setProgress(1);
          } else {
            setRenderMode('live');
            setLoading(true);
            setProgress(0.2);
          }
        })
        .catch(() => {
          if (!active) return;
          setRenderMode('live');
          setLoading(true);
          setProgress(0.2);
        });
      return () => { active = false; };
    }

    setStaticHtml('');
    setRenderMode('live');
    setLoading(true);
    setProgress(0.15);
  }, [accountId, canTryStaticFastPath, effectiveSlug, sourceUrl, visible]);

  // Safety timeout so live loading veil can never linger or cover interactive content.
  useEffect(() => {
    if (!visible || renderMode !== 'live' || liveContentReady) return;
    const timer = setTimeout(() => {
      setLiveContentReady(true);
    }, 4500);
    return () => clearTimeout(timer);
  }, [liveContentReady, renderMode, sourceUrl, visible]);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    if (!accountId || Platform.OS !== 'ios') {
      setStoreId('');
      setStoreReady(true);
      return () => { active = false; };
    }
    const cachedStoreId = preparedStoreIdCache.get(accountId);
    if (cachedStoreId) {
      setStoreId(cachedStoreId);
      setStoreReady(true);
    } else {
      setStoreReady(false);
      setStoreId('');
    }
    void museNative
      .prepareAccountStore(accountId)
      .then(id => {
        if (!active) return;
        if (id) preparedStoreIdCache.set(accountId, id);
        setStoreId(id);
        setStoreReady(true);
      })
      .catch(err => {
        if (!active) return;
        if (!cachedStoreId) {
          setErrorMsg(err instanceof Error ? err.message : t('无法加载空间网页，请重试或用浏览器打开。'));
          setStoreReady(true);
        }
      });
    return () => { active = false; };
  }, [accountId, visible]);

  const preparedStaticDoc = useMemo(
    () => (staticHtml ? buildStaticSpaceDocument(staticHtml, dark, Boolean(accountId && effectiveSlug)) : ''),
    [accountId, dark, effectiveSlug, staticHtml],
  );

  const handleReload = useCallback(() => {
    void Haptics.selectionAsync?.().catch(() => undefined);
    setErrorMsg('');
    if (renderMode === 'static' && accountId && effectiveSlug) {
      setLoading(true);
      setProgress(0.25);
      void fetchMuseStaticSpaceFast(accountId, effectiveSlug, { forceRefresh: true, timeoutMs: 3200 })
        .then(res => {
          if (res?.html) {
            setStaticHtml(res.html);
            setLoading(false);
            setProgress(1);
          } else {
            fallbackToLive();
          }
        })
        .catch(() => fallbackToLive());
      return;
    }
    setLiveContentReady(false);
    setLoading(true);
    setProgress(0.15);
    setReloadSignal(n => n + 1);
  }, [accountId, effectiveSlug, fallbackToLive, renderMode]);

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
            if (renderMode === 'live' && canGoBack) setBackSignal(n => n + 1);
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
          onPress={handleReload}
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
        {renderMode === 'probing' ? (
          <View style={styles.fallback}>
            <ActivityIndicator size="small" color={C.blue} />
            <Text style={styles.fallbackText}>{t('正在秒开空间…')}</Text>
          </View>
        ) : renderMode === 'static' && StaticWebView && preparedStaticDoc ? (
          <StaticWebView
            ref={staticWebViewRef}
            testID="muse-space-static-webview"
            source={{ html: preparedStaticDoc, baseUrl: 'https://muse.ai' }}
            originWhitelist={['*']}
            javaScriptEnabled
            domStorageEnabled
            scrollEnabled
            bounces
            showsVerticalScrollIndicator
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            automaticallyAdjustContentInsets={false}
            contentInsetAdjustmentBehavior="never"
            scalesPageToFit={false}
            onLoadEnd={() => {
              setLoading(false);
              setProgress(1);
            }}
            onError={() => fallbackToLive()}
            onHttpError={(ev: { nativeEvent?: { statusCode?: number } }) => {
              if ((ev?.nativeEvent?.statusCode || 0) >= 400) fallbackToLive();
            }}
            onContentProcessDidTerminate={() => fallbackToLive()}
            onShouldStartLoadWithRequest={(req: { url?: string }) => {
              const nextUrl = String(req?.url || '').trim();
              if (!nextUrl || nextUrl.startsWith('about:') || nextUrl.startsWith('data:') || nextUrl.startsWith('blob:') || /^https:\/\/muse\.ai\/?$/i.test(nextUrl)) {
                return true;
              }
              if (/^(?:https?|mailto|tel):/i.test(nextUrl)) {
                void openSmartUrl(nextUrl, { preferInAppSafari: true });
                return false;
              }
              return true;
            }}
            onMessage={(ev: { nativeEvent?: { data?: string } }) => {
              try {
                const parsed = ev?.nativeEvent?.data ? JSON.parse(ev.nativeEvent.data) : null;
                if (parsed?.event === 'space_fetch' && parsed.reqId && parsed.subpath && accountId && effectiveSlug) {
                  const reqId = String(parsed.reqId);
                  void fetchMuseSpaceSubresource(
                    accountId,
                    { slug: effectiveSlug },
                    String(parsed.subpath),
                    String(parsed.method || 'GET'),
                    typeof parsed.body === 'string' ? parsed.body : null,
                  )
                    .then(res => {
                      const payload = JSON.stringify(res);
                      staticWebViewRef.current?.injectJavaScript?.(
                        `window.__hermesSpaceResolve&&window.__hermesSpaceResolve(${JSON.stringify(reqId)},${payload});true;`,
                      );
                    })
                    .catch(() => {
                      staticWebViewRef.current?.injectJavaScript?.(
                        `window.__hermesSpaceResolve&&window.__hermesSpaceResolve(${JSON.stringify(reqId)},{status:502,mimeType:'text/plain',text:''});true;`,
                      );
                    });
                } else if (parsed?.event === 'open_url' && typeof parsed.url === 'string') {
                  if (/^(?:https?|mailto|tel):/i.test(parsed.url)) {
                    void openSmartUrl(parsed.url, { preferInAppSafari: true });
                  }
                }
              } catch { /* ignore */ }
            }}
            style={[styles.staticWebView, { backgroundColor: dark ? '#0b101b' : '#ffffff' }]}
          />
        ) : !NativeAccountWebView ? (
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
                onPress={handleReload}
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
          <View style={styles.liveWrap}>
            <NativeAccountWebView
              key={storeId}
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
              onBrowserState={ev => {
                const type = ev?.nativeEvent?.type;
                if (type === 'space_content_ready' || ev?.nativeEvent?.warmHit) {
                  setLiveContentReady(true);
                  setLoading(false);
                  setProgress(1);
                } else if (type === 'space_frame_ready' && ev?.nativeEvent?.loaded) {
                  setLiveContentReady(true);
                }
              }}
              onNavigation={ev => {
                if (ev?.nativeEvent?.url) setCurrentUrl(ev.nativeEvent.url);
                if (typeof ev?.nativeEvent?.canGoBack === 'boolean') setCanGoBack(ev.nativeEvent.canGoBack);
              }}
              onError={ev => {
                setLoading(false);
                setLiveContentReady(true);
                if (accountId) preparedStoreIdCache.delete(accountId);
                setErrorMsg(ev?.nativeEvent?.message || t('无法加载空间网页，请重试或用浏览器打开。'));
              }}
            />
            {!liveContentReady ? (
              <View pointerEvents="none" style={styles.loadingVeil}>
                <ActivityIndicator size="small" color={C.blue} />
                <Text style={styles.fallbackText}>{t('正在加载空间内容…')}</Text>
              </View>
            ) : null}
          </View>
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
  staticWebView: {
    flex: 1,
  },
  liveWrap: {
    flex: 1,
    position: 'relative',
  },
  loadingVeil: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: C.bg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    zIndex: 4,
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
