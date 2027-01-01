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
  clearCachedMuseStaticSpaceHtml,
  fetchMuseSpaceSubresource,
  fetchMuseStaticSpaceFast,
  getCachedMuseStaticSpaceHtml,
  lookupMuseSpaceMeta,
  museNative,
  setMuseMediaBackgroundPaused,
  wakeMuseVm,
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
    isCvm?: boolean;
    message?: string;
    url?: string;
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
  const hasColorSchemeMeta = /<meta[^>]+name=["']color-scheme["']/i.test(rawHtml);
  const colorSchemeCss = hasColorSchemeMeta ? '' : `:root{color-scheme:${dark ? 'dark' : 'light'};}`;
  const viewportMeta = '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=3,viewport-fit=cover,user-scalable=yes" />';
  const mobileCss = `<style id="__hermes_static_space_css">${colorSchemeCss}*,*::before,*::after{box-sizing:border-box;}html{min-height:100%!important;height:auto!important;overflow-x:hidden!important;overflow-y:auto!important;-webkit-overflow-scrolling:touch!important;-webkit-text-size-adjust:100%!important;}body{margin:0;min-height:100%!important;height:auto!important;--bottom-padding:env(safe-area-inset-bottom,0px);overflow-x:hidden!important;overflow-y:visible!important;-webkit-overflow-scrolling:touch!important;touch-action:pan-y pinch-zoom!important;background:${bg};color:${fg};padding-bottom:max(20px,env(safe-area-inset-bottom));}img,video,svg,canvas{max-width:100%;}img,video{height:auto;}table,pre{max-width:100%;overflow-x:auto;}</style>`;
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
    var staticFailed=false;
    function reportStaticFailure(){if(staticFailed)return;staticFailed=true;post({event:'static_render_failed'});}
    window.addEventListener('error',function(){
      try{
        if(!document.body||(!((document.body.innerText||'').trim())&&!document.body.querySelector('canvas,svg,img,video,iframe,input,button,table'))){
          reportStaticFailure();
        }
      }catch(_){reportStaticFailure();}
    },true);
    setTimeout(function(){
      try{
        if(!document.body){reportStaticFailure();return;}
        var txt=(document.body.innerText||'').trim();
        var hasMedia=Boolean(document.body.querySelector('canvas,svg,img,video,iframe,input,button,table'));
        if(!txt&&!hasMedia)reportStaticFailure();
      }catch(_){}
    },1800);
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
    if (/<head[^>]*>/i.test(cleaned)) {
      return `${cleaned.replace(/<head([^>]*)>/i, `<head$1>${viewportMeta}${mobileCss}`)}${bridgeScript}`;
    }
    if (/<\/head>/i.test(cleaned)) {
      return `${viewportMeta}${mobileCss}${cleaned}${bridgeScript}`;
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
  spaceId,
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
  spaceId?: string;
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

  const parsedConn = useMemo(() => parseConnSpace(sourceUrl), [sourceUrl]);
  const effectiveSlug = useMemo(
    () => (slug && slug.trim()) || extractOwnedSpaceSlug(sourceUrl),
    [slug, sourceUrl],
  );
  const effectiveHostMuse = useMemo(
    () => (hostMuse && hostMuse.trim()) || parsedConn.hostMuse || '',
    [hostMuse, parsedConn.hostMuse],
  );
  const effectiveSpaceId = useMemo(
    () => (spaceId && spaceId.trim()) || parsedConn.spaceId || '',
    [spaceId, parsedConn.spaceId],
  );
  const metaHint = useMemo(
    () => (accountId && (effectiveSlug || effectiveSpaceId || title)
      ? lookupMuseSpaceMeta(accountId, { slug: effectiveSlug, spaceId: effectiveSpaceId || undefined, title })
      : null),
    [accountId, effectiveSlug, effectiveSpaceId, title],
  );
  const resolvedSpaceId = effectiveSpaceId || metaHint?.spaceId || '';
  const resolvedRuntime = runtime ?? metaHint?.runtime;
  const resolvedHasServerActions = hasServerActions ?? metaHint?.hasServerActions;
  const isPeerSpace = Boolean(effectiveHostMuse || isShared || /\/connection-space\//i.test(sourceUrl));
  const canTryLocalDirect = Boolean(
    Platform.OS === 'ios'
    && NativeAccountWebView
    && accountId
    && (effectiveSlug || resolvedSpaceId)
    && typeof museNative.openLocalSpaceSession === 'function',
  );
  const canTryStaticFastPath = Boolean(
    StaticWebView
    && accountId
    && effectiveSlug
    && !isPeerSpace
    && resolvedHasServerActions !== true
    && (!resolvedRuntime || resolvedRuntime.toLowerCase() === 'static'),
  );

  const [renderMode, setRenderMode] = useState<'static' | 'local' | 'live'>(() => {
    if (canTryStaticFastPath && effectiveSlug && getCachedMuseStaticSpaceHtml(accountId, effectiveSlug)?.html) {
      return 'static';
    }
    if (canTryLocalDirect) return 'local';
    return 'live';
  });
  const [staticHtml, setStaticHtml] = useState(() => {
    if (canTryStaticFastPath && effectiveSlug) {
      return getCachedMuseStaticSpaceHtml(accountId, effectiveSlug)?.html || '';
    }
    return '';
  });
  const [localSession, setLocalSession] = useState<{ url: string; token: string } | null>(null);
  const localTokenRef = useRef('');
  const [localAttemptNonce, setLocalAttemptNonce] = useState(0);
  const [storeId, setStoreId] = useState(() => (accountId ? preparedStoreIdCache.get(accountId) || '' : ''));
  const [storeReady, setStoreReady] = useState(false);
  const [syncNonce, setSyncNonce] = useState(0);
  const [progress, setProgress] = useState(0);
  const [loading, setLoading] = useState(true);
  const [liveContentReady, setLiveContentReady] = useState(false);
  const liveContentReadyRef = useRef(false);
  liveContentReadyRef.current = liveContentReady;
  const openedLiveAccountRef = useRef('');
  const [loadStage, setLoadStage] = useState<'session' | 'connect' | 'wake' | 'render'>('session');
  const [slowHint, setSlowHint] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [canGoBack, setCanGoBack] = useState(false);
  const [currentUrl, setCurrentUrl] = useState(sourceUrl);
  const [backSignal, setBackSignal] = useState(0);
  const [reloadSignal, setReloadSignal] = useState(0);

  const releaseLocalSession = useCallback(() => {
    const tok = localTokenRef.current;
    if (tok) {
      localTokenRef.current = '';
      void museNative.closeLocalSpaceSession?.(tok).catch(() => undefined);
    }
    setLocalSession(null);
  }, []);

  const fallbackToLive = useCallback(() => {
    releaseLocalSession();
    setStaticHtml('');
    setRenderMode('live');
    setLiveContentReady(false);
    setSlowHint(false);
    setAuthRequired(false);
    setErrorMsg('');
    setLoadStage('session');
    setLoading(true);
    setProgress(0.18);
  }, [releaseLocalSession]);

  const startLocalDirect = useCallback(() => {
    releaseLocalSession();
    setStaticHtml('');
    setErrorMsg('');
    setAuthRequired(false);
    setSlowHint(false);
    setLiveContentReady(false);
    setRenderMode('local');
    setLoadStage('connect');
    setLoading(true);
    setProgress(0.2);
    setLocalAttemptNonce(n => n + 1);
  }, [releaseLocalSession]);

  useEffect(() => {
    if (!visible) return;
    setCurrentUrl(sourceUrl);
    setErrorMsg('');
    setAuthRequired(false);
    setSlowHint(false);
    setCanGoBack(false);
    setLiveContentReady(false);
    setLoadStage('session');

    if (canTryStaticFastPath && effectiveSlug) {
      const cached = getCachedMuseStaticSpaceHtml(accountId, effectiveSlug);
      if (cached?.html) {
        releaseLocalSession();
        setStaticHtml(cached.html);
        setRenderMode('static');
        setLoading(false);
        setProgress(1);
        return;
      }
    }

    if (canTryLocalDirect) {
      startLocalDirect();
      if (accountId && Platform.OS === 'ios') {
        void wakeMuseVm(accountId).catch(() => undefined);
      }
      return undefined;
    }

    // Fallback to isolated live WebView compatibility mode.
    releaseLocalSession();
    setStaticHtml('');
    setRenderMode('live');
    setLoading(true);
    setProgress(0.15);

    if (accountId && Platform.OS === 'ios') {
      void wakeMuseVm(accountId).catch(() => undefined);
    }

    if (canTryStaticFastPath && effectiveSlug) {
      let active = true;
      void fetchMuseStaticSpaceFast(accountId, effectiveSlug, { timeoutMs: 1400 })
        .then(res => {
          if (!active || !res?.html || liveContentReadyRef.current) return;
          setStaticHtml(res.html);
          setRenderMode('static');
          setLoading(false);
          setProgress(1);
        })
        .catch(() => undefined);
      return () => { active = false; };
    }
    return undefined;
  }, [accountId, canTryLocalDirect, canTryStaticFastPath, effectiveSlug, releaseLocalSession, sourceUrl, startLocalDirect, visible]);

  // Boot the native 127.0.0.1 loopback Space proxy backed by the existing Noise gateway.
  useEffect(() => {
    if (!visible || renderMode !== 'local' || !canTryLocalDirect || localAttemptNonce <= 0) return undefined;
    let active = true;
    const openFn = museNative.openLocalSpaceSession;
    if (!openFn) {
      fallbackToLive();
      return undefined;
    }
    void openFn(accountId, effectiveSlug || null, effectiveHostMuse || null, resolvedSpaceId || null, dark)
      .then(res => {
        if (!active) {
          if (res?.token) void museNative.closeLocalSpaceSession?.(res.token).catch(() => undefined);
          return;
        }
        if (res?.ok && res.localUrl && res.token) {
          localTokenRef.current = res.token;
          setLocalSession({ url: res.localUrl, token: res.token });
          setLoadStage('render');
          setProgress(0.58);
        } else {
          fallbackToLive();
        }
      })
      .catch(() => {
        if (active) fallbackToLive();
      });
    return () => {
      active = false;
    };
  }, [accountId, canTryLocalDirect, dark, effectiveHostMuse, effectiveSlug, fallbackToLive, localAttemptNonce, renderMode, resolvedSpaceId, visible]);

  // Pause background Spaces Hub thumbnail fetches while a Space is actively booting.
  useEffect(() => {
    const shouldPause = visible && (renderMode === 'live' || renderMode === 'local') && !liveContentReady && !errorMsg && !authRequired;
    if (shouldPause) {
      setMuseMediaBackgroundPaused(true);
      return () => setMuseMediaBackgroundPaused(false);
    }
    setMuseMediaBackgroundPaused(false);
    return undefined;
  }, [authRequired, errorMsg, liveContentReady, renderMode, visible]);

  // Immediately tear down local proxy session + residual live Space WebViews on exit.
  useEffect(() => {
    if (!visible) {
      releaseLocalSession();
    }
    if (visible && renderMode === 'live' && accountId) {
      openedLiveAccountRef.current = accountId;
      return;
    }
    if (!visible && openedLiveAccountRef.current) {
      const exitedAccount = openedLiveAccountRef.current;
      openedLiveAccountRef.current = '';
      setMuseMediaBackgroundPaused(false);
      void museNative.recoverAfterSpaceExit?.(exitedAccount).catch(() => undefined);
    }
  }, [accountId, releaseLocalSession, renderMode, visible]);

  useEffect(() => () => {
    setMuseMediaBackgroundPaused(false);
    const tok = localTokenRef.current;
    if (tok) {
      localTokenRef.current = '';
      void museNative.closeLocalSpaceSession?.(tok).catch(() => undefined);
    }
    if (openedLiveAccountRef.current) {
      const exitedAccount = openedLiveAccountRef.current;
      openedLiveAccountRef.current = '';
      void museNative.recoverAfterSpaceExit?.(exitedAccount).catch(() => undefined);
    }
  }, []);

  // Show quick-action hints if loading takes >6.5s and safety-dismiss veil at 14s so interactive content is never hidden.
  useEffect(() => {
    if (!visible || (renderMode !== 'live' && renderMode !== 'local') || liveContentReady || errorMsg || authRequired) return;
    const hintTimer = setTimeout(() => {
      setSlowHint(true);
    }, 6500);
    const veilTimer = setTimeout(() => {
      setLiveContentReady(true);
    }, 14000);
    return () => {
      clearTimeout(hintTimer);
      clearTimeout(veilTimer);
    };
  }, [authRequired, errorMsg, liveContentReady, localAttemptNonce, renderMode, reloadSignal, sourceUrl, visible]);

  useEffect(() => {
    if (!visible || renderMode !== 'live') return undefined;
    let active = true;
    if (!accountId || Platform.OS !== 'ios') {
      setStoreId('');
      setStoreReady(true);
      setLoadStage(curr => (curr === 'session' ? 'connect' : curr));
      return () => { active = false; };
    }
    const cachedStoreId = preparedStoreIdCache.get(accountId);
    setStoreReady(false);
    if (cachedStoreId) setStoreId(cachedStoreId);
    else setStoreId('');
    const fallbackTimer = cachedStoreId
      ? setTimeout(() => {
          if (!active) return;
          setStoreId(cachedStoreId);
          setStoreReady(true);
          setLoadStage(curr => (curr === 'session' ? 'connect' : curr));
        }, 300)
      : null;
    void museNative
      .prepareAccountStore(accountId)
      .then(id => {
        if (!active) return;
        if (fallbackTimer) clearTimeout(fallbackTimer);
        if (id) preparedStoreIdCache.set(accountId, id);
        setStoreId(id);
        setStoreReady(true);
        setLoadStage(curr => (curr === 'session' ? 'connect' : curr));
      })
      .catch(err => {
        if (!active) return;
        if (fallbackTimer) clearTimeout(fallbackTimer);
        if (!cachedStoreId) {
          setErrorMsg(err instanceof Error ? err.message : t('无法加载空间网页，请重试或用浏览器打开。'));
          setStoreReady(true);
        } else {
          setStoreReady(true);
        }
      });
    return () => {
      active = false;
      if (fallbackTimer) clearTimeout(fallbackTimer);
    };
  }, [accountId, renderMode, syncNonce, visible]);

  const preparedStaticDoc = useMemo(
    () => (staticHtml ? buildStaticSpaceDocument(staticHtml, dark, Boolean(accountId && effectiveSlug)) : ''),
    [accountId, dark, effectiveSlug, staticHtml],
  );

  const handleReload = useCallback(() => {
    void Haptics.selectionAsync?.().catch(() => undefined);
    setErrorMsg('');
    setAuthRequired(false);
    setSlowHint(false);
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
    if (renderMode === 'local') {
      if (accountId && Platform.OS === 'ios') {
        void wakeMuseVm(accountId).catch(() => undefined);
      }
      startLocalDirect();
      return;
    }
    if (accountId && Platform.OS === 'ios') {
      void wakeMuseVm(accountId).catch(() => undefined);
    }
    setLiveContentReady(false);
    setLoadStage('connect');
    setLoading(true);
    setProgress(0.15);
    setReloadSignal(n => n + 1);
  }, [accountId, effectiveSlug, fallbackToLive, renderMode, startLocalDirect]);

  const handleResyncRetry = useCallback(() => {
    void Haptics.selectionAsync?.().catch(() => undefined);
    if (accountId) preparedStoreIdCache.delete(accountId);
    setStoreReady(false);
    setAuthRequired(false);
    setErrorMsg('');
    setLiveContentReady(false);
    setSlowHint(false);
    setLoadStage('session');
    setLoading(true);
    setProgress(0.15);
    if (accountId && Platform.OS === 'ios') {
      void wakeMuseVm(accountId).catch(() => undefined);
    }
    setSyncNonce(n => n + 1);
    setReloadSignal(n => n + 1);
  }, [accountId]);

  const stageLabel = renderMode === 'local'
    ? t('正在直连空间源码…')
    : loadStage === 'session'
      ? t('正在准备空间会话…')
      : loadStage === 'wake'
        ? t('正在唤醒云端空间…')
        : loadStage === 'render'
          ? t('正在渲染空间界面…')
          : t('正在连接云端空间…');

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
            if ((renderMode === 'live' || renderMode === 'local') && canGoBack) setBackSignal(n => n + 1);
            else onClose();
          }}
          hitSlop={8}
          style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
        >
          <BackIcon size={16} color={C.text} />
        </Pressable>
        <Text numberOfLines={1} style={styles.title}>{title || t('Muse 空间')}</Text>
        {canTryLocalDirect ? (
          <Pressable
            testID="muse-space-mode-toggle"
            accessibilityRole="button"
            accessibilityLabel={renderMode === 'live' ? t('直连模式') : t('网页模式')}
            onPress={() => {
              void Haptics.selectionAsync?.().catch(() => undefined);
              if (renderMode === 'live') startLocalDirect();
              else fallbackToLive();
            }}
            hitSlop={6}
            style={({ pressed }) => [styles.modePill, pressed && styles.pressed]}
          >
            <Text style={styles.modePillText}>{renderMode === 'live' ? t('直连模式') : t('网页模式')}</Text>
          </Pressable>
        ) : null}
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
        {renderMode === 'static' && StaticWebView && preparedStaticDoc ? (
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
                if (parsed?.event === 'static_render_failed') {
                  if (accountId && effectiveSlug) {
                    clearCachedMuseStaticSpaceHtml(accountId, effectiveSlug);
                  }
                  fallbackToLive();
                } else if (parsed?.event === 'space_fetch' && parsed.reqId && parsed.subpath && accountId && effectiveSlug) {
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
        ) : renderMode === 'local' && NativeAccountWebView ? (
          !localSession ? (
            <View style={styles.fallback}>
              <ActivityIndicator size="small" color={C.blue} />
              <Text style={styles.fallbackText}>{stageLabel}</Text>
            </View>
          ) : (
            <View style={styles.liveWrap}>
              <NativeAccountWebView
                key={localSession.token}
                style={{ flex: 1, width: '100%', height: '100%' }}
                storeId="local-space"
                sourceUrl={localSession.url}
                allowedHosts={['127.0.0.1']}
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
                  if (type === 'space_content_ready') {
                    setLiveContentReady(true);
                    setLoading(false);
                    setProgress(1);
                    setSlowHint(false);
                  } else if (type === 'space_local_needs_compat') {
                    fallbackToLive();
                  } else if (type === 'space_open_url' && typeof ev?.nativeEvent?.url === 'string') {
                    void openSmartUrl(ev.nativeEvent.url, { preferInAppSafari: true });
                  }
                }}
                onNavigation={ev => {
                  if (typeof ev?.nativeEvent?.canGoBack === 'boolean') setCanGoBack(ev.nativeEvent.canGoBack);
                }}
                onError={() => fallbackToLive()}
              />
              {!liveContentReady ? (
                <View pointerEvents={slowHint ? 'auto' : 'none'} style={styles.loadingVeil}>
                  <View style={styles.loadingCard}>
                    <ActivityIndicator size="small" color={C.blue} />
                    <Text style={styles.fallbackText}>{stageLabel}</Text>
                    {slowHint ? (
                      <View style={styles.fallbackRow}>
                        <Pressable
                          onPress={fallbackToLive}
                          style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.primaryBtnText}>{t('网页模式')}</Text>
                        </Pressable>
                        <Pressable
                          onPress={handleReload}
                          style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.secondaryBtnText}>{t('重新加载')}</Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                </View>
              ) : null}
            </View>
          )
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
            <Text style={styles.fallbackText}>{stageLabel}</Text>
          </View>
        ) : authRequired ? (
          <View style={styles.fallback}>
            <Text style={styles.fallbackText}>{t('当前 Muse 登录态已失效，请重新同步后重试或前往账号管理重新登录。')}</Text>
            <View style={styles.fallbackRow}>
              <Pressable
                onPress={handleResyncRetry}
                style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
              >
                <Text style={styles.primaryBtnText}>{t('重新同步并重试')}</Text>
              </Pressable>
              <Pressable
                onPress={() => void openSmartUrl(currentUrl || sourceUrl, { preferInAppSafari: true })}
                style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
              >
                <Text style={styles.secondaryBtnText}>{t('在浏览器中打开')}</Text>
              </Pressable>
            </View>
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
                if (type === 'space_content_ready' || type === 'space_cvm_inner_loaded' || ev?.nativeEvent?.warmHit) {
                  setLiveContentReady(true);
                  setLoading(false);
                  setProgress(1);
                  setAuthRequired(false);
                  setSlowHint(false);
                } else if (type === 'space_cvm_inner_mounted') {
                  setLoadStage('render');
                  setProgress(p => Math.max(p, 0.82));
                } else if (type === 'space_frame_ready') {
                  if (ev?.nativeEvent?.isCvm === false && ev?.nativeEvent?.loaded) {
                    setLiveContentReady(true);
                    setLoading(false);
                    setProgress(1);
                    setSlowHint(false);
                  } else {
                    setLoadStage('wake');
                    setProgress(p => Math.max(p, 0.55));
                  }
                } else if (type === 'space_process_restarting') {
                  setLiveContentReady(false);
                  setLoading(true);
                  setLoadStage('connect');
                  setProgress(0.2);
                } else if (type === 'space_page_error') {
                  setLiveContentReady(true);
                  setLoading(false);
                  setProgress(1);
                  setSlowHint(false);
                } else if (type === 'space_auth_required') {
                  setLoading(false);
                  setLiveContentReady(true);
                  setSlowHint(false);
                  setAuthRequired(true);
                }
              }}
              onNavigation={ev => {
                if (ev?.nativeEvent?.url) setCurrentUrl(ev.nativeEvent.url);
                if (typeof ev?.nativeEvent?.canGoBack === 'boolean') setCanGoBack(ev.nativeEvent.canGoBack);
              }}
              onError={ev => {
                setLoading(false);
                setLiveContentReady(true);
                setSlowHint(false);
                if (accountId) preparedStoreIdCache.delete(accountId);
                setErrorMsg(ev?.nativeEvent?.message || t('无法加载空间网页，请重试或用浏览器打开。'));
              }}
            />
            {!liveContentReady ? (
              <View pointerEvents={slowHint ? 'auto' : 'none'} style={styles.loadingVeil}>
                <View style={styles.loadingCard}>
                  <ActivityIndicator size="small" color={C.blue} />
                  <Text style={styles.fallbackText}>{stageLabel}</Text>
                  {slowHint ? (
                    <>
                      <Text style={styles.slowHintText}>{t('页面加载较慢？')}</Text>
                      <View style={styles.fallbackRow}>
                        <Pressable
                          onPress={handleReload}
                          style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.secondaryBtnText}>{t('重新加载')}</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => void openSmartUrl(currentUrl || sourceUrl, { preferInAppSafari: true })}
                          style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.primaryBtnText}>{t('在浏览器中打开')}</Text>
                        </Pressable>
                      </View>
                    </>
                  ) : null}
                </View>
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

const useStyles = themedStyles(({ C, INK, atmosphere }) => ({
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
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.bg,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    flex: 1,
    color: C.text,
    fontSize: 15.5,
    fontWeight: '700',
    letterSpacing: -0.2,
    textAlign: 'center',
  },
  modePill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.border,
  },
  modePillText: {
    color: C.text2,
    fontSize: 11,
    fontWeight: '600',
  },
  pressed: { opacity: 0.72 },
  progressTrack: {
    height: 2.5,
    width: '100%',
    backgroundColor: 'transparent',
  },
  progressFill: {
    height: 2.5,
    borderRadius: 2,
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
    padding: 24,
    zIndex: 4,
  },
  loadingCard: {
    width: '100%',
    maxWidth: 300,
    borderRadius: 20,
    paddingHorizontal: 22,
    paddingVertical: 20,
    alignItems: 'center',
    gap: 10,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.border,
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
  slowHintText: {
    color: INK.meta,
    fontSize: 12,
    textAlign: 'center',
    marginTop: 6,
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
