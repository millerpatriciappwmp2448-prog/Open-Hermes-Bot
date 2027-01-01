import { memo, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import Svg, { Circle, Line, Path, Polyline, Rect } from 'react-native-svg';
import type { MessageArtifact } from '../data';
import { t, useTranslation } from '../i18n';
import { ensureMuseSpacesMeta, fetchMuseSpaceMediaUri, fetchMuseSpaceSubresource, isRenderableMuseImageUrl, readMuseChatDocumentBase64, renderMuseChatMapSnapshot, type MuseMapSnapshotResult } from '../museNative';
import { extractMusePptxSlides, type MusePptxSlide } from '../utils/museDocPreview';
import { buildPptxViewerHtml } from '../utils/pptxViewerHtml';
import { themedStyles } from '../theme';
import { BackIcon, BoltIcon, ChevronIcon, ClockIcon, CloseIcon, ExportIcon, FileIcon, GridIcon, LightbulbIcon, MonitorIcon, PhoneIcon, ShieldIcon, SparklesIcon } from './Icons';
import { MarkdownMessage } from './MarkdownMessage';
import { openSmartUrl } from '../smartBrowser';
import { formatDistanceLabel, type MuseLiveMapTarget } from './MuseMapModal';
import { VoiceCallSummaryCard, type VoiceCallTranscriptTurn } from './VoiceCallSummaryCard';

function CardGlobeIcon({ size = 18, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx="12" cy="12" r="8.5" stroke={color} strokeWidth="1.8" />
      <Path d="M12 3.5C14.2 5.9 15.4 8.8 15.4 12C15.4 15.2 14.2 18.1 12 20.5C9.8 18.1 8.6 15.2 8.6 12C8.6 8.8 9.8 5.9 12 3.5Z" stroke={color} strokeWidth="1.6" />
      <Line x1="3.8" y1="12" x2="20.2" y2="12" stroke={color} strokeWidth="1.6" />
    </Svg>
  );
}

function CardMailIcon({ size = 20, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x="3.5" y="5.5" width="17" height="13" rx="2.6" stroke={color} strokeWidth="1.85" />
      <Polyline points="4.5,7 12,12.6 19.5,7" stroke={color} strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function CardCalendarIcon({ size = 16, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x="3.5" y="5" width="17" height="15.5" rx="2.8" stroke={color} strokeWidth="1.85" />
      <Line x1="3.5" y1="9.8" x2="20.5" y2="9.8" stroke={color} strokeWidth="1.75" />
      <Line x1="8" y1="3" x2="8" y2="6.4" stroke={color} strokeWidth="1.85" strokeLinecap="round" />
      <Line x1="16" y1="3" x2="16" y2="6.4" stroke={color} strokeWidth="1.85" strokeLinecap="round" />
    </Svg>
  );
}

function CardPlaneIcon({ size = 16, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M21 15.5V13.5L13.5 9V4.5C13.5 3.67 12.83 3 12 3C11.17 3 10.5 3.67 10.5 4.5V9L3 13.5V15.5L10.5 13V17.5L8.5 19V20.5L12 19.5L15.5 20.5V19L13.5 17.5V13L21 15.5Z" fill={color} />
    </Svg>
  );
}

function CardBellIcon({ size = 16, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M18 9.5C18 6.46 15.31 4 12 4C8.69 4 6 6.46 6 9.5C6 15 3.5 16.5 3.5 16.5H20.5C20.5 16.5 18 15 18 9.5Z" stroke={color} strokeWidth="1.85" strokeLinejoin="round" />
      <Path d="M10.2 19.2C10.5 19.9 11.2 20.4 12 20.4C12.8 20.4 13.5 19.9 13.8 19.2" stroke={color} strokeWidth="1.85" strokeLinecap="round" />
    </Svg>
  );
}

function CardExpandIcon({ size = 12, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Polyline points="15,4 20,4 20,9" stroke={color} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
      <Polyline points="9,20 4,20 4,15" stroke={color} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
      <Line x1="20" y1="4" x2="14" y2="10" stroke={color} strokeWidth="2.1" strokeLinecap="round" />
      <Line x1="4" y1="20" x2="10" y2="14" stroke={color} strokeWidth="2.1" strokeLinecap="round" />
    </Svg>
  );
}

function getWebViewComponent(): ComponentType<any> | null {
  try {
    const mod = require('react-native-webview');
    return (mod?.WebView || mod?.default || null) as ComponentType<any> | null;
  } catch {
    return null;
  }
}

function extractHtmlHeadline(rawHtml: string): string {
  const titleMatch = /<title[^>]*>([^<]{1,80})<\/title>/i.exec(rawHtml)
    || /<h[12][^>]*>([^<]{1,80})<\/h[12]>/i.exec(rawHtml);
  return titleMatch?.[1]?.replace(/\s+/g, ' ').trim() || '';
}

function injectResponsiveHtml(
  rawHtml: string,
  dark: boolean,
  opts: { enableResizeBridge?: boolean; inlineTapFallback?: boolean; enableSpaceTunnel?: boolean; enableMobileAdapt?: boolean; surfaceBg?: string } = {},
): string {
  const bg = opts.surfaceBg || (dark ? '#232428' : '#ffffff');
  const fg = dark ? '#f3f4f6' : '#111827';
  const viewportMeta = opts.enableMobileAdapt
    ? '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=3,viewport-fit=cover,user-scalable=yes" />'
    : '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=2,user-scalable=yes" />';
  const spaceTunnelScript = opts.enableSpaceTunnel ? `
    (function(){
      var pending={};
      var seq=1;
      window.__hermesSpaceResolve=function(id,res){
        var p=pending[id];
        if(!p)return;
        delete pending[id];
        try{
          var status=(res&&typeof res.status==='number')?res.status:200;
          var mime=(res&&res.mimeType)||'application/octet-stream';
          var headers=new Headers({'content-type':mime});
          var body;
          if(res&&typeof res.text==='string'){
            body=res.text;
          }else if(res&&res.dataBase64){
            var bin=atob(res.dataBase64);
            var arr=new Uint8Array(bin.length);
            for(var i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);
            body=arr;
          }else{
            body='';
          }
          p.resolve(new Response(body,{status:status,headers:headers}));
        }catch(err){p.reject(err);}
      };
      var origFetch=window.fetch?window.fetch.bind(window):null;
      function toRelativeSubpath(u){
        try{
          var s=String(u||'').trim();
          if(!s||/^data:|^blob:/i.test(s))return null;
          if(/^https?:\\/\\//i.test(s)){
            var parsed=new URL(s);
            if(parsed.origin==='https://muse.ai'){
              var m=/^\\/spaces\\/cvm\\/[^/]+\\/(.*)$/.exec(parsed.pathname);
              if(m)return m[1]+(parsed.search||'');
              var mp=/^\\/peer-spaces\\/[^/]+\\/[^/]+\\/(.*)$/.exec(parsed.pathname);
              if(mp)return mp[1]+(parsed.search||'');
            }
            return null;
          }
          if(s.indexOf('/')===0)return s.replace(/^\\/+/,'');
          return s.replace(/^\\.\\//,'');
        }catch(_){return null;}
      }
      if(origFetch){
        window.fetch=function(input,init){
          try{
            var rawUrl=typeof input==='string'?input:(input&&input.url)||'';
            var sub=toRelativeSubpath(rawUrl);
            if(sub && window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
              var method=(init&&init.method)||(input&&input.method)||'GET';
              var bodyStr=null;
              if(init&&init.body!=null){
                bodyStr=typeof init.body==='string'?init.body:(init.body instanceof URLSearchParams?init.body.toString():JSON.stringify(init.body));
              }
              var reqId='sf-'+(seq++);
              return new Promise(function(resolve,reject){
                pending[reqId]={resolve:resolve,reject:reject};
                post({event:'space_fetch',reqId:reqId,method:String(method).toUpperCase(),subpath:sub,body:bodyStr});
                setTimeout(function(){
                  if(pending[reqId]){delete pending[reqId];reject(new Error('Space request timed out'));}
                },20000);
              });
            }
          }catch(_){}
          return origFetch(input,init);
        };
      }
    })();` : '';
  const bridgeScript = `<script>(function(){
    function post(obj){try{if(window.ReactNativeWebView&&window.ReactNativeWebView.postMessage){window.ReactNativeWebView.postMessage(JSON.stringify(obj));}}catch(_){}}
    function sendH(){try{var h=Math.ceil(Math.max(document.body?document.body.scrollHeight:0,document.documentElement?document.documentElement.scrollHeight:0));if(h>0)post({event:'resize',height:h});}catch(_){}}
    window.addEventListener('error',function(ev){try{post({event:'js_error',message:(ev&&ev.message)||'Script error'});}catch(_){}});
    window.addEventListener('unhandledrejection',function(ev){try{var r=ev&&ev.reason;post({event:'js_error',message:(r&&r.message)||String(r||'Unhandled rejection')});}catch(_){}});
    window.open=function(u){if(u&&typeof u==='string'){post({event:'open_url',url:u});}return null;};
    window.addEventListener('message',function(e){try{var d=e&&e.data;if(!d||typeof d!=='object')return;if(d.type==='html-preview-resize'&&typeof d.height==='number'){post({event:'resize',height:d.height});}else if(d.type==='html-preview-open'||d.type==='open_fullscreen'){post({event:'open_fullscreen'});}else if((d.type==='send_message'||d.type==='hatch-send-message')&&typeof d.text==='string'){post({event:'send_message',text:d.text});}else if((d.type==='open_url'||d.type==='hatch-open-url')&&typeof d.url==='string'){post({event:'open_url',url:d.url});}}catch(_){}});
    document.addEventListener('click',function(ev){
      try{
        var el=ev.target&&ev.target.closest?ev.target.closest('a[href],button,input,select,textarea,label,[role="button"],[data-send-text],[onclick]'):null;
        var a=ev.target&&ev.target.closest?ev.target.closest('a[href]'):null;
        if(a){
          var href=(a.getAttribute('href')||'').trim();
          if(href&&!/^#/.test(href)&&!/^javascript:/i.test(href)){
            ev.preventDefault();
            post({event:'open_url',url:href});
            return;
          }
        }
        var sendAttr=el&&el.getAttribute?el.getAttribute('data-send-text'):'';
        if(sendAttr){ev.preventDefault();post({event:'send_message',text:sendAttr});return;}
        ${opts.inlineTapFallback ? "if(!el){post({event:'tap_card'});}" : ''}
      }catch(_){}
    },false);
    ${spaceTunnelScript}
    ${opts.enableResizeBridge ? "if(typeof ResizeObserver==='function'&&document.documentElement){try{new ResizeObserver(sendH).observe(document.documentElement);}catch(_){}}window.addEventListener('load',sendH);setTimeout(sendH,80);setTimeout(sendH,350);" : ''}
  })();</script>`;
  const mobileAdaptCss = opts.enableMobileAdapt
    ? `@media (max-width:520px){html{-webkit-text-size-adjust:100%;}body{overflow-x:hidden;padding-bottom:env(safe-area-inset-bottom);}table,pre{max-width:100%;overflow-x:auto;}img,video{max-width:100%;height:auto;}svg,canvas{max-width:100%;}}`
    : '';
  const baseReset = `<style>:root{color-scheme:${dark ? 'dark' : 'light'};}*,*::before,*::after{box-sizing:border-box;}html,body{margin:0;overflow-wrap:anywhere;}body{background:${bg};color:${fg};font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;}img,video{max-width:100%;height:auto;}svg,canvas{max-width:100%;}${mobileAdaptCss}</style>`;
  if (/<!doctype|<html/i.test(rawHtml)) {
    const normalizedHtml = opts.enableMobileAdapt
      ? rawHtml.replace(/<meta[^>]+name=["']viewport["'][^>]*>/gi, '')
      : rawHtml;
    const withHead = /<head[^>]*>/i.test(normalizedHtml)
      ? normalizedHtml.replace(
          /<head([^>]*)>/i,
          `<head$1>${/name=["']viewport["']/i.test(normalizedHtml) ? '' : viewportMeta}${baseReset}`,
        )
      : `${viewportMeta}${baseReset}${normalizedHtml}`;
    return `${withHead}${bridgeScript}`;
  }
  return `<!doctype html><html><head><meta charset="utf-8" />${viewportMeta}<style>html,body{margin:0;padding:14px;background:${bg};color:${fg};font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;line-height:1.5;word-break:break-word;box-sizing:border-box;max-width:100%;}img,video,iframe,svg{max-width:100%;height:auto;}table{max-width:100%;overflow-x:auto;display:block;border-collapse:collapse;}pre{overflow-x:auto;padding:10px;border-radius:8px;}</style></head><body>${rawHtml}${bridgeScript}</body></html>`;
}

export function MuseHtmlViewerModal({
  visible,
  title,
  html,
  onOpenUrl,
  onSendMessage,
  onClose,
}: {
  visible: boolean;
  title: string;
  html: string;
  onOpenUrl?: (url: string) => void;
  onSendMessage?: (text: string) => void;
  onClose: () => void;
}) {
  useTranslation();
  const { styles, C, scheme } = useStyles();
  const dark = scheme === 'dark';
  const insets = useSafeAreaInsets();
  const NativeWebView = getWebViewComponent();
  const [webTerminated, setWebTerminated] = useState(false);

  useEffect(() => {
    setWebTerminated(false);
  }, [html, visible]);

  if (!visible) return null;

  const resolvedTitle = (!title || title === '交互页面') ? (extractHtmlHeadline(html || '') || t('交互页面')) : title;
  const documentHtml = injectResponsiveHtml(html || '', dark);

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <View style={[styles.modalRoot, { paddingTop: Math.max(8, insets.top), paddingBottom: Math.max(8, insets.bottom) }]}>
        <View style={styles.modalHeader}>
          <Text numberOfLines={1} style={styles.modalTitle}>{resolvedTitle}</Text>
          <Pressable
            testID="muse-html-modal-close"
            accessibilityRole="button"
            accessibilityLabel={t('关闭')}
            onPress={onClose}
            style={({ pressed }) => [styles.modalCloseBtn, pressed && styles.pressed]}
          >
            <CloseIcon size={16} color={C.text} />
          </Pressable>
        </View>
        {NativeWebView && !webTerminated ? (
          <NativeWebView
            source={{ html: documentHtml, baseUrl: 'https://muse.ai' }}
            originWhitelist={['*']}
            javaScriptEnabled
            domStorageEnabled
            onContentProcessDidTerminate={() => setWebTerminated(true)}
            onShouldStartLoadWithRequest={(req: { url?: string }) => {
              const nextUrl = String(req?.url || '').trim();
              if (!nextUrl || nextUrl.startsWith('about:') || nextUrl.startsWith('data:') || nextUrl.startsWith('blob:') || /^https:\/\/muse\.ai\/?$/i.test(nextUrl)) {
                return true;
              }
              if (/^(?:https?|mailto|tel):/i.test(nextUrl)) {
                onOpenUrl?.(nextUrl);
                return false;
              }
              return true;
            }}
            onMessage={(ev: { nativeEvent?: { data?: string } }) => {
              try {
                const parsed = ev?.nativeEvent?.data ? JSON.parse(ev.nativeEvent.data) : null;
                if (parsed?.event === 'open_url' && typeof parsed.url === 'string') {
                  onOpenUrl?.(parsed.url);
                } else if (parsed?.event === 'send_message' && typeof parsed.text === 'string' && parsed.text.trim()) {
                  onClose();
                  onSendMessage?.(parsed.text.trim());
                }
              } catch { /* ignore */ }
            }}
            style={styles.modalWebView}
          />
        ) : webTerminated ? (
          <View style={styles.modalFallback}>
            <Text style={styles.modalFallbackText}>{t('交互页面预览进程已中断，请点击重新加载。')}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setWebTerminated(false)}
              style={({ pressed }) => [styles.pillBtn, pressed && styles.pressed]}
            >
              <Text style={styles.pillBtnText}>{t('重新加载')}</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.modalFallback}>
            <Text style={styles.modalFallbackText}>{t('交互页面预览仅在 iPhone 应用内可用。')}</Text>
          </View>
        )}
      </View>
    </Modal>
  );
}

export function MuseDocumentViewerModal({
  visible,
  inline,
  fullScreenSafeArea,
  title,
  extBadge,
  loading,
  text,
  localUri,
  error,
  accountId,
  spaceTarget,
  onOpenExternal,
  onOpenQuickLook,
  onSummarize,
  onClose,
}: {
  visible: boolean;
  inline?: boolean;
  fullScreenSafeArea?: boolean;
  title: string;
  extBadge?: string;
  loading?: boolean;
  text?: string;
  localUri?: string;
  error?: string;
  accountId?: string;
  spaceTarget?: { slug?: string; hostMuse?: string; spaceId?: string };
  onOpenExternal?: () => void;
  onOpenQuickLook?: () => void;
  onSummarize?: () => void;
  onClose: () => void;
}) {
  useTranslation();
  const { styles, C, INK, scheme } = useStyles();
  const dark = scheme === 'dark';
  const insets = useSafeAreaInsets();
  const htmlWebViewRef = useRef<any>(null);
  const [copied, setCopied] = useState(false);
  const [pptxSlides, setPptxSlides] = useState<MusePptxSlide[]>([]);
  const [slidesLoading, setSlidesLoading] = useState(false);
  const [pptxBase64, setPptxBase64] = useState<string | null>(null);
  const [pptxJsLoading, setPptxJsLoading] = useState(false);
  const [pptxJsFailed, setPptxJsFailed] = useState(false);
  const [viewMode, setViewMode] = useState<'visual' | 'slides'>('visual');
  const [webViewFailed, setWebViewFailed] = useState(false);
  const [htmlRenderError, setHtmlRenderError] = useState<string | null>(null);

  const NativeWebView = getWebViewComponent();
  const isPptDoc = Boolean(
    extBadge === 'PPTX' || extBadge === 'PPT' || /\.(pptx?|odp)(\?|#|$)/i.test(localUri || title || ''),
  );
  const isPptxFile = Boolean(
    extBadge === 'PPTX' || /\.pptx(\?|#|$)/i.test(localUri || title || ''),
  );
  const isHtmlDoc = Boolean(
    extBadge === 'HTML' || extBadge === 'SVG' || /\.(html?|svg)(\?|#|$)/i.test(localUri || title || ''),
  );
  const isMarkdownDoc = Boolean(
    extBadge === 'MD' || /\.(md|markdown|mdx)(\?|#|$)/i.test(localUri || title || ''),
  );
  const isImageDoc = Boolean(
    localUri && typeof text !== 'string' && /\.(png|jpe?g|webp|gif|heic|heif|bmp)(\?|#|$)/i.test(localUri || title || ''),
  );
  const [mdMode, setMdMode] = useState<'rendered' | 'raw'>('rendered');
  const isWebViewRenderable = Boolean(
    localUri && /^file:\/\//i.test(localUri) && typeof text !== 'string' && !isImageDoc && NativeWebView,
  );
  const readAccessDir = localUri && /^file:\/\//i.test(localUri)
    ? localUri.slice(0, Math.max(7, localUri.lastIndexOf('/') + 1))
    : undefined;

  useEffect(() => {
    setWebViewFailed(false);
    setHtmlRenderError(null);
    setViewMode('visual');
    setPptxSlides([]);
    setPptxBase64(null);
    setPptxJsFailed(false);
    if (!visible || !localUri || !isPptDoc) {
      setSlidesLoading(false);
      setPptxJsLoading(false);
      return;
    }
    let cancelled = false;
    setSlidesLoading(true);
    void extractMusePptxSlides(localUri)
      .then(res => {
        if (cancelled) return;
        setPptxSlides(res.slides);
        if (!NativeWebView && res.slides.length > 0) {
          setViewMode('slides');
        }
      })
      .finally(() => {
        if (!cancelled) setSlidesLoading(false);
      });
    if (isPptxFile && NativeWebView && /^file:\/\//i.test(localUri)) {
      setPptxJsLoading(true);
      void readMuseChatDocumentBase64(localUri)
        .then(b64 => {
          if (cancelled) return;
          if (b64) {
            setPptxBase64(b64);
          } else {
            setPptxJsFailed(true);
          }
        })
        .catch(() => {
          if (!cancelled) setPptxJsFailed(true);
        })
        .finally(() => {
          if (!cancelled) setPptxJsLoading(false);
        });
    } else {
      setPptxJsLoading(false);
    }
    return () => {
      cancelled = true;
    };
  }, [NativeWebView, isPptDoc, isPptxFile, localUri, visible]);

  useEffect(() => {
    if (pptxJsFailed && viewMode === 'visual' && pptxSlides.length > 0) {
      setViewMode('slides');
    }
  }, [pptxJsFailed, pptxSlides.length, viewMode]);

  const pptxViewerHtml = useMemo(
    () => (pptxBase64 && !pptxJsFailed ? buildPptxViewerHtml(pptxBase64, title) : ''),
    [pptxBase64, pptxJsFailed, title],
  );

  const slidesPlainText = pptxSlides.length > 0
    ? pptxSlides
        .map(slide => {
          const header = t('第 {0} 页', { '0': String(slide.index) });
          const parts = [header];
          if (slide.title) parts.push(slide.title);
          if (slide.body) parts.push(slide.body);
          if (slide.notes) parts.push(`${t('演讲者备注')}：${slide.notes}`);
          return parts.join('\n');
        })
        .join('\n\n---\n\n')
    : '';
  const copyPayload = text || slidesPlainText;

  const handleCopy = () => {
    if (!copyPayload) return;
    void Promise.resolve(Clipboard?.setStringAsync?.(copyPayload))
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => undefined);
  };

  const handleShare = () => {
    if (localUri) {
      void Share?.share?.({ title: title || undefined, url: localUri })?.catch?.(() => undefined);
      return;
    }
    if (copyPayload) {
      void Share?.share?.({ title: title || undefined, message: copyPayload })?.catch?.(() => undefined);
    }
  };

  const isHtmlTextPresent = Boolean(isHtmlDoc && typeof text === 'string' && text.trim().length > 0);
  const preparedHtmlDoc = useMemo(() => {
    if (!isHtmlTextPresent || typeof text !== 'string') return '';
    if (/^\s*<svg[\s>]/i.test(text)) {
      return `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1" /></head><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:${dark ? '#0b101b' : '#ffffff'};">${text}</body></html>`;
    }
    return injectResponsiveHtml(text, dark, {
      enableSpaceTunnel: Boolean(accountId && (spaceTarget?.slug || spaceTarget?.hostMuse)),
      enableMobileAdapt: true,
    });
  }, [accountId, dark, isHtmlTextPresent, spaceTarget?.hostMuse, spaceTarget?.slug, text]);

  const showModeTabs = Boolean(localUri && isPptDoc && pptxSlides.length > 0 && isWebViewRenderable && !webViewFailed);
  const showSlidesBody = Boolean(
    localUri && isPptDoc && pptxSlides.length > 0 && (viewMode === 'slides' || !isWebViewRenderable || webViewFailed),
  );
  const showWebViewBody = Boolean(isWebViewRenderable && !webViewFailed && !showSlidesBody && typeof text !== 'string');

  if (!visible) return null;

  const showSafeInsets = !inline || fullScreenSafeArea;
  const content = (
      <View
        style={[
          styles.modalRoot,
          inline ? styles.inlineOverlayRoot : null,
          showSafeInsets
            ? {
                paddingTop: Math.max(8, insets.top + 4),
                paddingBottom: isHtmlDoc ? 0 : Math.max(6, insets.bottom),
              }
            : null,
        ]}
      >
        <View style={[styles.modalHeader, isHtmlDoc && styles.modalHeaderCompact]}>
          <Pressable
            testID="muse-doc-modal-back"
            accessibilityRole="button"
            accessibilityLabel={t('返回')}
            onPress={onClose}
            hitSlop={8}
            style={({ pressed }) => [styles.modalIconBtn, pressed && styles.pressed]}
          >
            <BackIcon size={16} color={C.text} />
          </Pressable>
          <Text numberOfLines={1} style={styles.modalTitleCenter}>{title || t('文档预览')}</Text>
          {!isHtmlDoc && extBadge ? (
            <View style={styles.docModalBadge}>
              <Text style={styles.docModalBadgeText}>{extBadge}</Text>
            </View>
          ) : null}
          {isHtmlDoc && onOpenExternal ? (
            <Pressable
              testID="muse-doc-modal-external-header"
              accessibilityRole="button"
              accessibilityLabel={t('在浏览器中打开')}
              onPress={onOpenExternal}
              hitSlop={8}
              style={({ pressed }) => [styles.modalIconBtn, pressed && styles.pressed]}
            >
              <ExportIcon size={15} color={C.text} />
            </Pressable>
          ) : null}
          <Pressable
            testID="muse-doc-modal-close"
            accessibilityRole="button"
            accessibilityLabel={t('关闭')}
            onPress={onClose}
            hitSlop={8}
            style={({ pressed }) => [styles.modalIconBtn, pressed && styles.pressed]}
          >
            <CloseIcon size={15} color={C.text} />
          </Pressable>
        </View>

        {isMarkdownDoc && typeof text === 'string' && !loading ? (
          <View style={styles.docTabBar}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setMdMode('rendered')}
              style={({ pressed }) => [styles.docTabBtn, mdMode === 'rendered' && styles.docTabBtnActive, pressed && styles.pressed]}
            >
              <Text style={[styles.docTabText, mdMode === 'rendered' && styles.docTabTextActive]}>
                {t('排版浏览')}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => setMdMode('raw')}
              style={({ pressed }) => [styles.docTabBtn, mdMode === 'raw' && styles.docTabBtnActive, pressed && styles.pressed]}
            >
              <Text style={[styles.docTabText, mdMode === 'raw' && styles.docTabTextActive]}>
                {t('原文')}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {showModeTabs ? (
          <View style={styles.docTabBar}>
            <Pressable
              testID="muse-doc-tab-visual"
              accessibilityRole="button"
              onPress={() => setViewMode('visual')}
              style={({ pressed }) => [styles.docTabBtn, viewMode === 'visual' && styles.docTabBtnActive, pressed && styles.pressed]}
            >
              <Text style={[styles.docTabText, viewMode === 'visual' && styles.docTabTextActive]}>
                {t('排版浏览')}
              </Text>
            </Pressable>
            <Pressable
              testID="muse-doc-tab-slides"
              accessibilityRole="button"
              onPress={() => setViewMode('slides')}
              style={({ pressed }) => [styles.docTabBtn, viewMode === 'slides' && styles.docTabBtnActive, pressed && styles.pressed]}
            >
              <Text style={[styles.docTabText, viewMode === 'slides' && styles.docTabTextActive]}>
                {t('幻灯片大纲 ({0})', { '0': String(pptxSlides.length) })}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {loading ? (
          <View style={styles.modalFallback}>
            <ActivityIndicator size="small" color={C.blue} />
            <Text style={styles.modalFallbackText}>{isHtmlDoc ? t('正在加载网页…') : t('正在加载文档预览…')}</Text>
          </View>
        ) : (error || htmlRenderError) && !isHtmlTextPresent && !localUri ? (
          <View style={styles.modalFallback}>
            <Text style={styles.modalFallbackText}>{error || htmlRenderError}</Text>
            {onOpenExternal ? (
              <Pressable
                testID="muse-doc-modal-external"
                accessibilityRole="button"
                onPress={onOpenExternal}
                style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
              >
                <Text style={styles.primaryBtnText}>{t('在浏览器中打开')}</Text>
              </Pressable>
            ) : null}
            {onOpenQuickLook ? (
              <Pressable
                testID="muse-doc-modal-quicklook"
                accessibilityRole="button"
                onPress={onOpenQuickLook}
                style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
              >
                <Text style={styles.primaryBtnText}>{t('系统快速预览')}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : isHtmlDoc && typeof text === 'string' && text.trim().length === 0 ? (
          <View style={styles.modalFallback}>
            <Text style={styles.modalFallbackText}>{error || t('未能加载该空间网页内容（内容为空）。')}</Text>
            {onOpenExternal ? (
              <Pressable
                testID="muse-doc-modal-external"
                accessibilityRole="button"
                onPress={onOpenExternal}
                style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
              >
                <Text style={styles.primaryBtnText}>{t('在浏览器中打开')}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : isHtmlTextPresent && htmlRenderError ? (
          <View style={styles.modalFallback}>
            <Text style={styles.modalFallbackText}>{htmlRenderError}</Text>
            {onOpenExternal ? (
              <Pressable
                testID="muse-doc-modal-external"
                accessibilityRole="button"
                onPress={onOpenExternal}
                style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
              >
                <Text style={styles.primaryBtnText}>{t('在浏览器中打开')}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : isHtmlTextPresent && NativeWebView ? (
          <NativeWebView
            ref={htmlWebViewRef}
            source={{ html: preparedHtmlDoc, baseUrl: 'https://muse.ai' }}
            originWhitelist={['*']}
            javaScriptEnabled
            domStorageEnabled
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            mixedContentMode="compatibility"
            startInLoadingState
            scalesPageToFit={false}
            automaticallyAdjustContentInsets={false}
            onError={(ev: { nativeEvent?: { description?: string } }) => {
              setHtmlRenderError(ev?.nativeEvent?.description || t('网页渲染失败，请重试或改用浏览器打开。'));
            }}
            onHttpError={(ev: { nativeEvent?: { statusCode?: number } }) => {
              const code = ev?.nativeEvent?.statusCode || 0;
              if (code >= 400) {
                setHtmlRenderError(t('网页加载异常（HTTP {0}）。', { '0': String(code) }));
              }
            }}
            onContentProcessDidTerminate={() => {
              setHtmlRenderError(t('网页进程已重启，请返回后重新打开。'));
            }}
            onMessage={(ev: { nativeEvent?: { data?: string } }) => {
              try {
                const parsed = ev?.nativeEvent?.data ? JSON.parse(ev.nativeEvent.data) : null;
                if (parsed?.event === 'space_fetch' && parsed.reqId && parsed.subpath && accountId && spaceTarget) {
                  const reqId = String(parsed.reqId);
                  void fetchMuseSpaceSubresource(
                    accountId,
                    spaceTarget,
                    String(parsed.subpath),
                    String(parsed.method || 'GET'),
                    typeof parsed.body === 'string' ? parsed.body : null,
                  )
                    .then(res => {
                      const payload = JSON.stringify(res);
                      htmlWebViewRef.current?.injectJavaScript?.(
                        `window.__hermesSpaceResolve&&window.__hermesSpaceResolve(${JSON.stringify(reqId)},${payload});true;`,
                      );
                    })
                    .catch(() => {
                      htmlWebViewRef.current?.injectJavaScript?.(
                        `window.__hermesSpaceResolve&&window.__hermesSpaceResolve(${JSON.stringify(reqId)},{status:502,mimeType:'text/plain',text:''});true;`,
                      );
                    });
                } else if (parsed?.event === 'open_url' && typeof parsed.url === 'string') {
                  if (/^(?:https?|mailto|tel):/i.test(parsed.url)) {
                    void openSmartUrl(parsed.url, { preferInAppSafari: true });
                  } else if (onOpenExternal) {
                    onOpenExternal();
                  }
                }
              } catch { /* ignore */ }
            }}
            style={[styles.modalWebView, { backgroundColor: dark ? '#0b101b' : '#ffffff' }]}
          />
        ) : isImageDoc && localUri ? (
          <View style={styles.docImageStage}>
            <Image source={{ uri: localUri }} style={styles.docImageFull} resizeMode="contain" />
          </View>
        ) : typeof text === 'string' ? (
          <ScrollView style={styles.docModalScroll} contentContainerStyle={styles.docModalBody}>
            {isMarkdownDoc && mdMode === 'rendered' ? (
              <MarkdownMessage text={text} users={[]} baseStyle={styles.docModalText} />
            ) : (
              <Text selectable style={styles.docModalText}>{text}</Text>
            )}
          </ScrollView>
        ) : showSlidesBody ? (
          <ScrollView style={styles.docModalScroll} contentContainerStyle={styles.docSlidesList}>
            {pptxSlides.map(slide => (
              <View key={`slide-${slide.index}`} style={styles.docSlideCard}>
                <View style={styles.docSlideHeader}>
                  <View style={styles.docSlideIndexPill}>
                    <Text style={styles.docSlideIndexText}>
                      {t('第 {0} / {1} 页', { '0': String(slide.index), '1': String(pptxSlides.length) })}
                    </Text>
                  </View>
                  {slide.title ? (
                    <Text style={styles.docSlideTitle}>{slide.title}</Text>
                  ) : null}
                </View>
                {slide.imageUri ? (
                  <Image source={{ uri: slide.imageUri }} style={styles.docSlideImage} resizeMode="contain" />
                ) : null}
                {slide.body ? (
                  <Text selectable style={styles.docSlideBody}>{slide.body}</Text>
                ) : (!slide.title && !slide.imageUri) ? (
                  <Text style={styles.docSlideEmpty}>{t('该页主要为图片或图表，可切换排版浏览查看。')}</Text>
                ) : null}
                {slide.notes ? (
                  <View style={styles.docSlideNotesBox}>
                    <Text style={styles.docSlideNotesLabel}>{t('演讲者备注')}</Text>
                    <Text selectable style={styles.docSlideNotesText}>{slide.notes}</Text>
                  </View>
                ) : null}
              </View>
            ))}
          </ScrollView>
        ) : showWebViewBody && NativeWebView ? (
          isPptxFile && pptxJsLoading && !pptxViewerHtml ? (
            <View style={styles.modalFallback}>
              <ActivityIndicator size="small" color={C.blue} />
              <Text style={styles.modalFallbackText}>{t('正在解析幻灯片内容…')}</Text>
            </View>
          ) : pptxViewerHtml ? (
            <NativeWebView
              source={{ html: pptxViewerHtml }}
              originWhitelist={['*']}
              javaScriptEnabled
              domStorageEnabled
              scalesPageToFit
              onMessage={(ev: { nativeEvent?: { data?: string } }) => {
                try {
                  const raw = ev?.nativeEvent?.data;
                  const parsed = raw ? JSON.parse(raw) : null;
                  if (parsed?.event === 'error') {
                    setPptxJsFailed(true);
                  }
                } catch { /* ignore malformed message */ }
              }}
              onError={() => {
                setPptxJsFailed(true);
              }}
              onContentProcessDidTerminate={() => {
                setPptxJsFailed(true);
              }}
              style={styles.modalWebView}
            />
          ) : (
            <NativeWebView
              source={{ uri: localUri }}
              allowingReadAccessToURL={readAccessDir}
              originWhitelist={['file://*', '*']}
              scalesPageToFit
              startInLoadingState
              onError={() => {
                setWebViewFailed(true);
                if (pptxSlides.length > 0) setViewMode('slides');
              }}
              onContentProcessDidTerminate={() => {
                setWebViewFailed(true);
                if (pptxSlides.length > 0) setViewMode('slides');
              }}
              style={styles.modalWebView}
            />
          )
        ) : slidesLoading ? (
          <View style={styles.modalFallback}>
            <ActivityIndicator size="small" color={C.blue} />
            <Text style={styles.modalFallbackText}>{t('正在解析幻灯片内容…')}</Text>
          </View>
        ) : (
          <View style={styles.modalFallback}>
            <Text style={styles.modalFallbackText}>{t('点击下方按钮用系统预览查看完整排版与翻页。')}</Text>
            {onOpenQuickLook ? (
              <Pressable
                testID="muse-doc-modal-quicklook"
                accessibilityRole="button"
                onPress={onOpenQuickLook}
                style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
              >
                <Text style={styles.primaryBtnText}>{t('系统快速预览')}</Text>
              </Pressable>
            ) : null}
          </View>
        )}

        {!isHtmlDoc && (onOpenQuickLook || onSummarize) ? (
          <View style={styles.docModalFooter}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.docModalFooterRow}>
              {onOpenQuickLook ? (
                <Pressable
                  testID="muse-doc-modal-quicklook-footer"
                  accessibilityRole="button"
                  onPress={onOpenQuickLook}
                  style={({ pressed }) => [styles.footerChipBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.footerChipText}>{t('系统快速预览')}</Text>
                </Pressable>
              ) : null}
              {onSummarize ? (
                <Pressable
                  testID="muse-doc-modal-summarize"
                  accessibilityRole="button"
                  onPress={onSummarize}
                  style={({ pressed }) => [styles.footerPrimaryBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.footerPrimaryText}>{t('总结要点')}</Text>
                </Pressable>
              ) : null}
            </ScrollView>
          </View>
        ) : null}
      </View>
  );

  if (inline) return content;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      {content}
    </Modal>
  );
}

export const MuseHtmlWidgetCard = memo(function MuseHtmlWidgetCard({
  artifact,
  allowInlineWebView = true,
  onOpenHtml,
  onOpenUrl,
  onSendMessage,
}: {
  artifact: MessageArtifact;
  allowInlineWebView?: boolean;
  onOpenHtml: (title: string, html: string) => void;
  onOpenUrl?: (url: string) => void;
  onSendMessage?: (text: string) => void;
}) {
  useTranslation();
  const { styles, C, scheme } = useStyles();
  const dark = scheme === 'dark';
  const NativeWebView = getWebViewComponent();
  const html = artifact.htmlContent || '';
  const [frameHeight, setFrameHeight] = useState(200);
  const [webTerminated, setWebTerminated] = useState(false);
  useEffect(() => {
    setFrameHeight(200);
    setWebTerminated(false);
  }, [html]);
  if (!html) return null;
  const showInlineWebView = Boolean(NativeWebView && allowInlineWebView && !webTerminated);
  const resolvedTitle = (!artifact.name || artifact.name === '交互页面')
    ? (extractHtmlHeadline(html) || t('交互页面'))
    : artifact.name;

  const inlineBg = dark ? '#232428' : '#ffffff';
  if (!showInlineWebView) {
    return (
      <Pressable
        testID={`muse-html-card-${artifact.widgetId || artifact.id}`}
        accessibilityRole="button"
        accessibilityLabel={resolvedTitle}
        onPress={() => {
          void Haptics.selectionAsync?.().catch(() => undefined);
          onOpenHtml(resolvedTitle, html);
        }}
        style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      >
        <View style={styles.cardHeaderRow}>
          <View style={styles.htmlFallbackTile}>
            <MonitorIcon size={17} color={C.text2} />
          </View>
          <View style={styles.headerMeta}>
            <Text numberOfLines={1} style={styles.cardTitle}>{resolvedTitle}</Text>
            <Text numberOfLines={2} style={styles.cardSubtitle}>
              {artifact.subtitle || t('包含可交互网页内容 · 点击全屏浏览')}
            </Text>
          </View>
          <View style={styles.softPillBtn}>
            <Text style={styles.softPillBtnText}>{t('查看')}</Text>
          </View>
        </View>
      </Pressable>
    );
  }

  return (
    <View style={[styles.htmlSeamlessCard, { height: frameHeight, backgroundColor: inlineBg }]}>
      {NativeWebView ? (
        <NativeWebView
          source={{
            html: injectResponsiveHtml(html, dark, { enableResizeBridge: true, inlineTapFallback: true, surfaceBg: inlineBg }),
            baseUrl: 'https://muse.ai',
          }}
          originWhitelist={['*']}
          javaScriptEnabled
          domStorageEnabled
          scrollEnabled
          nestedScrollEnabled
          scalesPageToFit={false}
          automaticallyAdjustContentInsets={false}
          onContentProcessDidTerminate={() => setWebTerminated(true)}
          onShouldStartLoadWithRequest={(req: { url?: string }) => {
            const nextUrl = String(req?.url || '').trim();
            if (!nextUrl || nextUrl.startsWith('about:') || nextUrl.startsWith('data:') || nextUrl.startsWith('blob:') || /^https:\/\/muse\.ai\/?$/i.test(nextUrl)) {
              return true;
            }
            if (/^(?:https?|mailto|tel):/i.test(nextUrl)) {
              onOpenUrl?.(nextUrl);
              return false;
            }
            return true;
          }}
          onMessage={(ev: { nativeEvent?: { data?: string } }) => {
            try {
              const parsed = ev?.nativeEvent?.data ? JSON.parse(ev.nativeEvent.data) : null;
              if (parsed?.event === 'resize' && typeof parsed.height === 'number' && Number.isFinite(parsed.height)) {
                const clamped = Math.min(360, Math.max(120, Math.round(parsed.height)));
                setFrameHeight(curr => (Math.abs(curr - clamped) > 6 ? clamped : curr));
              } else if (parsed?.event === 'tap_card' || parsed?.event === 'open_fullscreen') {
                void Haptics.selectionAsync?.().catch(() => undefined);
                onOpenHtml(resolvedTitle, html);
              } else if (parsed?.event === 'open_url' && typeof parsed.url === 'string') {
                onOpenUrl?.(parsed.url);
              } else if (parsed?.event === 'send_message' && typeof parsed.text === 'string' && parsed.text.trim()) {
                onSendMessage?.(parsed.text.trim());
              }
            } catch { /* ignore */ }
          }}
          style={[styles.inlineHtmlWebView, { backgroundColor: inlineBg }]}
        />
      ) : null}
      <Pressable
        testID={`muse-html-card-${artifact.widgetId || artifact.id}`}
        accessibilityRole="button"
        accessibilityLabel={resolvedTitle}
        onPress={() => {
          void Haptics.selectionAsync?.().catch(() => undefined);
          onOpenHtml(resolvedTitle, html);
        }}
        hitSlop={8}
        style={({ pressed }) => [styles.htmlFloatingExpand, pressed && styles.pressed]}
      >
        <CardExpandIcon size={11} color="#ffffff" />
        <Text style={styles.htmlFloatingExpandText}>{t('全屏')}</Text>
      </Pressable>
    </View>
  );
});

type ListRowDisplay = {
  title: string;
  subtitle?: string;
  badge?: string;
  imageUrl?: string;
  url?: string;
  sendText?: string;
  path?: string;
  actionLabel?: string;
  mapTarget?: MuseLiveMapTarget;
};

function cardBadgeText(cardType: string): string {
  switch (cardType) {
    case 'local_map': return t('地图地点');
    case 'maps_navigation': return t('路线导航');
    case 'shopping_results': return t('商品清单');
    case 'shopping_cart': return t('购物车');
    case 'hotel_results': return t('住宿推荐');
    case 'experience_options': return t('体验项目');
    case 'idea': return t('创意方案');
    case 'navigation': return t('快捷入口');
    case 'avatar_share': return t('形象动态');
    case 'space_proposal': return t('空间提案');
    case 'space_build_completed': return t('空间已就绪');
    case 'shared_space': return t('共享空间');
    case 'shared_game': return t('联机互动');
    case 'pairing_launcher': return t('配对邀请');
    case 'meeting': return t('会议纪要');
    case 'phone_call': return t('通话任务');
    case 'payment_handoff': return t('支付确认');
    case 'professional_consent': return t('工具授权');
    case 'peloton_classes': return t('课程推荐');
    case 'browser_task': return t('浏览器任务');
    case 'flights': return t('航班推荐');
    case 'schedule': return t('日程安排');
    case 'link_preview': return '';
    case 'text_with_button': return '';
    case 'node_card': return t('信息卡片');
    case 'generic_list': return t('列表');
    case 'call_status': return '';
    case 'fallback': return '';
    default: return '';
  }
}

function collectNormalizedRows(cardType: string, data: Record<string, any>): ListRowDisplay[] {
  if (cardType === 'generic_list' || cardType === 'shopping_results' || cardType === 'shopping_cart' || cardType === 'hotel_results' || cardType === 'experience_options') {
    return (Array.isArray(data.items) ? data.items : []).map((item: any) => ({
      title: String(item.title || '').trim(),
      subtitle: [item.domain, item.brand, item.subtitle, item.selectionSummary, item.quantity ? `×${item.quantity}` : ''].filter(Boolean).join(' · ') || undefined,
      badge: item.price ? String(item.price) : undefined,
      imageUrl: item.imageUrl,
      url: item.url,
      sendText: item.sendText,
      path: item.path,
    })).filter((r: ListRowDisplay) => r.title);
  }
  if (cardType === 'local_map') {
    return (Array.isArray(data.places) ? data.places : []).map((p: any) => {
      const placeName = String(p.name || '').trim();
      const subtitle = typeof p.subtitle === 'string' && p.subtitle.trim() ? p.subtitle.trim() : undefined;
      return {
        title: placeName,
        subtitle,
        badge: p.category,
        imageUrl: p.imageUrl,
        url: p.url,
        actionLabel: t('地图'),
        ...(placeName
          ? {
              mapTarget: {
                title: placeName,
                subtitle,
                query: [placeName, subtitle].filter(Boolean).join(' '),
                latitude: typeof p.latitude === 'number' ? p.latitude : undefined,
                longitude: typeof p.longitude === 'number' ? p.longitude : undefined,
                mapUrl: p.url,
              },
            }
          : {}),
      };
    }).filter((r: ListRowDisplay) => r.title);
  }
  if (cardType === 'idea') {
    return (Array.isArray(data.ideas) ? data.ideas : []).map((idea: any) => ({
      title: String(idea.title || '').trim(),
      subtitle: [idea.categoryLabel, idea.summary].filter(Boolean).join(' · ') || undefined,
      imageUrl: idea.imageUrl,
      sendText: idea.showDoIt ? t('按这个方案执行：{0}', { 0: idea.title }) : undefined,
      actionLabel: idea.showDoIt ? t('立即执行') : undefined,
    })).filter((r: ListRowDisplay) => r.title);
  }
  if (cardType === 'peloton_classes') {
    return (Array.isArray(data.classes) ? data.classes : []).map((c: any) => ({
      title: String(c.title || '').trim(),
      subtitle: c.subtitle,
      imageUrl: c.imageUrl,
    })).filter((r: ListRowDisplay) => r.title);
  }
  return [];
}

export type MuseSpaceCardOpenTarget = {
  title: string;
  slug?: string;
  spaceId?: string;
  hostMuse?: string;
  url?: string;
  path?: string;
};

function isDirectRenderableImgUri(raw?: string): boolean {
  const s = String(raw || '').trim();
  return /^(https?:\/\/|data:image\/)/i.test(s) && !/\.metaaivm\.com\//i.test(s) && !/\/api\/session\/fileserver-read/i.test(s);
}

function isRelativeDaemonImgPath(raw?: string): boolean {
  const s = String(raw || '').trim();
  if (!s || /^icon:/i.test(s)) return false;
  return isRenderableMuseImageUrl(s) && !isDirectRenderableImgUri(s);
}

function isMuseGlyphMaskIcon(raw?: string): boolean {
  return /^\/api\/spaces\/icons\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\.png(\?|$)/i.test(String(raw || '').trim());
}

function linkPreviewMonogram(domain: string, title: string): string {
  const stem = String(domain || '').trim().replace(/^www\./i, '').split('.')[0] || String(title || '').trim();
  if (!stem) return '↗';
  const ascii = stem.replace(/[^a-zA-Z0-9]/g, '');
  if (ascii.length >= 2 && /^[a-zA-Z0-9]/.test(stem)) {
    return ascii.slice(0, 2).toUpperCase();
  }
  return stem.slice(0, 1).toUpperCase();
}

export const MuseRichCard = memo(function MuseRichCard({
  artifact,
  accountId,
  onOpenUrl,
  onSendMessage,
  onOpenHtml,
  onOpenLiveMap,
  onOpenWorkspaceTab,
  onOpenFile,
  onOpenBrowser,
  onOpenSpace,
}: {
  artifact: MessageArtifact;
  accountId?: string;
  onOpenUrl: (url: string) => void;
  onSendMessage: (text: string) => void;
  onOpenHtml: (title: string, html: string) => void;
  onOpenLiveMap?: (target: MuseLiveMapTarget) => void;
  onOpenWorkspaceTab?: (tab: 'artifacts' | 'files' | 'ideas' | 'goals' | 'feed' | 'tasks' | 'permissions' | 'sessions' | 'connections' | 'more') => void;
  onOpenFile?: (path: string, name: string) => void;
  onOpenBrowser?: (url?: string) => void;
  onOpenSpace?: (target: MuseSpaceCardOpenTarget) => void;
}) {
  useTranslation();
  const { styles, C, INK } = useStyles();
  const [expanded, setExpanded] = useState(false);
  const [linkIconFailed, setLinkIconFailed] = useState(false);

  useEffect(() => {
    setLinkIconFailed(false);
  }, [artifact.id]);

  const cardType = artifact.cardType || 'fallback';
  const data = artifact.cardData || {};
  const NativeImage = Image;
  const originKind = String(data.originWidgetKind || '').trim();
  const isCallStatusCard = cardType === 'call_status'
    || /^(?:end_call|call_end|call_ended|voice_call_end|call_in|start_call)$/i.test(originKind)
    || /^(?:end_call|call_end|call_ended|voice_call_end|call_in|call\s+in|start_call)$/i.test(String(artifact.name || '').trim());
  const isMapCard = !isCallStatusCard && (cardType === 'local_map' || cardType === 'maps_navigation');
  const isSpaceCard = !isCallStatusCard && (
    cardType === 'space_proposal'
    || cardType === 'space_build_completed'
    || cardType === 'shared_space'
    || cardType === 'shared_game'
  );
  const rawSpaceSlug = isSpaceCard ? String(data.slug || '').trim() : '';
  const rawSpaceId = isSpaceCard ? String(data.spaceId || '').trim() : '';
  const rawSpaceHostMuse = isSpaceCard ? String(data.hostMuse || '').trim() : '';
  const rawSpaceUrl = isSpaceCard ? String(artifact.url || '').trim() : '';
  const rawSpaceTitle = isSpaceCard ? String(artifact.name || '').trim() : '';
  const rawSpacePreview = isSpaceCard
    ? String(data.previewImageUrl || artifact.imageUrl || data.imageUrl || '').trim()
    : '';
  const rawSpaceIcon = isSpaceCard ? String(data.iconUrl || '').trim() : '';
  const [spaceCoverUri, setSpaceCoverUri] = useState<string | null>(
    isDirectRenderableImgUri(rawSpacePreview) ? rawSpacePreview : null,
  );
  const [spaceIconUri, setSpaceIconUri] = useState<string | null>(
    isDirectRenderableImgUri(rawSpaceIcon) ? rawSpaceIcon : null,
  );
  const [spaceCoverFailed, setSpaceCoverFailed] = useState(false);
  const [spaceIconFailed, setSpaceIconFailed] = useState(false);

  useEffect(() => {
    setSpaceCoverFailed(false);
    if (!isSpaceCard) { setSpaceCoverUri(null); return; }
    if (isDirectRenderableImgUri(rawSpacePreview)) { setSpaceCoverUri(rawSpacePreview); return; }
    if (!accountId) { setSpaceCoverUri(null); return; }
    let alive = true;
    const resolve = async () => {
      let uri = await fetchMuseSpaceMediaUri(accountId, {
        rawUrl: isRelativeDaemonImgPath(rawSpacePreview) ? rawSpacePreview : undefined,
        slug: rawSpaceSlug || undefined,
        hostMuse: rawSpaceHostMuse || undefined,
        spaceId: rawSpaceId || undefined,
        title: rawSpaceTitle || undefined,
        url: rawSpaceUrl || undefined,
        kind: 'cover',
      });
      if (!uri && alive) {
        await ensureMuseSpacesMeta(accountId);
        if (!alive) return;
        uri = await fetchMuseSpaceMediaUri(accountId, {
          rawUrl: isRelativeDaemonImgPath(rawSpacePreview) ? rawSpacePreview : undefined,
          slug: rawSpaceSlug || undefined,
          hostMuse: rawSpaceHostMuse || undefined,
          spaceId: rawSpaceId || undefined,
          title: rawSpaceTitle || undefined,
          url: rawSpaceUrl || undefined,
          kind: 'cover',
        });
      }
      if (alive && uri) setSpaceCoverUri(uri);
    };
    void resolve().catch(() => undefined);
    return () => { alive = false; };
  }, [accountId, isSpaceCard, rawSpaceHostMuse, rawSpaceId, rawSpacePreview, rawSpaceSlug, rawSpaceTitle, rawSpaceUrl]);

  useEffect(() => {
    setSpaceIconFailed(false);
    if (!isSpaceCard) { setSpaceIconUri(null); return; }
    const effectiveIcon = rawSpaceIcon && rawSpaceIcon !== rawSpacePreview ? rawSpaceIcon : '';
    if (effectiveIcon && isDirectRenderableImgUri(effectiveIcon)) { setSpaceIconUri(effectiveIcon); return; }
    if (!accountId) { setSpaceIconUri(null); return; }
    let alive = true;
    const resolve = async () => {
      let uri = await fetchMuseSpaceMediaUri(accountId, {
        rawUrl: isRelativeDaemonImgPath(effectiveIcon) ? effectiveIcon : undefined,
        slug: rawSpaceSlug || undefined,
        hostMuse: rawSpaceHostMuse || undefined,
        spaceId: rawSpaceId || undefined,
        title: rawSpaceTitle || undefined,
        url: rawSpaceUrl || undefined,
        kind: 'icon',
      });
      if (!uri && alive) {
        await ensureMuseSpacesMeta(accountId);
        if (!alive) return;
        uri = await fetchMuseSpaceMediaUri(accountId, {
          rawUrl: isRelativeDaemonImgPath(effectiveIcon) ? effectiveIcon : undefined,
          slug: rawSpaceSlug || undefined,
          hostMuse: rawSpaceHostMuse || undefined,
          spaceId: rawSpaceId || undefined,
          title: rawSpaceTitle || undefined,
          url: rawSpaceUrl || undefined,
          kind: 'icon',
        });
      }
      if (alive && uri) setSpaceIconUri(uri);
    };
    void resolve().catch(() => undefined);
    return () => { alive = false; };
  }, [accountId, isSpaceCard, rawSpaceHostMuse, rawSpaceIcon, rawSpaceId, rawSpacePreview, rawSpaceSlug, rawSpaceTitle, rawSpaceUrl]);
  const mapDestName = String(data.destinationName || data.destination || artifact.name || '').trim();
  const mapLat = typeof data.latitude === 'number' ? data.latitude : undefined;
  const mapLng = typeof data.longitude === 'number' ? data.longitude : undefined;
  const mapQuery = [mapDestName, artifact.subtitle].filter(Boolean).join(' ').trim();
  const [mapSnap, setMapSnap] = useState<MuseMapSnapshotResult | null>(null);

  useEffect(() => {
    if (!isMapCard || (!mapDestName && (mapLat === undefined || mapLng === undefined))) {
      setMapSnap(null);
      return;
    }
    let active = true;
    void renderMuseChatMapSnapshot({
      title: mapDestName || artifact.name,
      query: mapQuery,
      latitude: mapLat,
      longitude: mapLng,
      includeUserLocation: true,
    }).then(res => {
      if (active && res?.ok && res.localUri) setMapSnap(res);
    });
    return () => { active = false; };
  }, [artifact.name, isMapCard, mapDestName, mapLat, mapLng, mapQuery]);

  const liveMapTarget: MuseLiveMapTarget | null = isMapCard
    ? {
        title: mapSnap?.title || mapDestName || artifact.name,
        subtitle: mapSnap?.subtitle || artifact.subtitle,
        query: mapQuery,
        latitude: mapSnap?.latitude ?? mapLat,
        longitude: mapSnap?.longitude ?? mapLng,
        mapUrl: String(data.mapUrl || artifact.url || '').trim() || undefined,
      }
    : null;

  if (isCallStatusCard) {
    // Suppress bare "call_in" / start markers; render ended call records cleanly via the tappable VoiceCallSummaryCard.
    const isStarted = data.status === 'started'
      || /^(?:call_in|call\s+in|start_call)$/i.test(originKind)
      || /^(?:call_in|call\s+in|start_call|语音通话已接通|已开启语音通话)$/i.test(String(artifact.name || '').trim());
    const rawExtra = String(data.summary || data.duration || '').trim();
    const meaningfulExtra = rawExtra
      && !/^(?:end_call|call_end|call_ended|call_in|call\s+in|start_call|语音通话已结束|语音通话已接通|已开启语音通话)$/i.test(rawExtra)
      ? rawExtra
      : '';
    if (isStarted && !meaningfulExtra) return null;
    const rawDurSec = typeof data.durationSec === 'number' && Number.isFinite(data.durationSec)
      ? data.durationSec
      : typeof artifact.durationSec === 'number' && Number.isFinite(artifact.durationSec)
        ? artifact.durationSec
        : (() => {
            const mmss = /^(\d{1,2}):(\d{2})$/.exec(String(data.duration || meaningfulExtra).trim());
            if (mmss) return Number(mmss[1]) * 60 + Number(mmss[2]);
            const secMatch = /^(\d+)\s*(?:s|sec|secs|秒)$/i.exec(String(data.duration || meaningfulExtra).trim());
            if (secMatch) return Number(secMatch[1]);
            return undefined;
          })();
    const rawTurns: VoiceCallTranscriptTurn[] = Array.isArray(data.turns)
      ? data.turns
          .filter((item: any) => item && (item.role === 'user' || item.role === 'assistant') && typeof item.text === 'string' && item.text.trim())
          .map((item: any) => ({ role: item.role, text: item.text.trim() }))
      : [];
    return (
      <View testID={`muse-call-status-${artifact.id}`}>
        <VoiceCallSummaryCard
          durationSec={rawDurSec}
          turns={rawTurns}
          subtitle={rawDurSec === undefined ? (meaningfulExtra || undefined) : undefined}
          mine={false}
        />
      </View>
    );
  }

  if (isSpaceCard) {
    const rawState = String(data.state || '').trim().toLowerCase();
    const isCompleted = cardType === 'space_build_completed'
      || /^(completed|done|ready|built|published|succeeded|active|live)$/.test(rawState);
    const isBuilding = /^(building|constructing|creating|in[_\\s-]?progress|running|pending[_\\s-]?build|queued)$/.test(rawState);
    const isShared = cardType === 'shared_space';
    const isGame = cardType === 'shared_game';
    const statusLabel = isCompleted
      ? t('已就绪')
      : isBuilding
        ? t('构建中')
        : isShared
          ? t('共享空间')
          : isGame
            ? t('联机互动')
            : t('待确认');
    const accentFg = isCompleted
      ? '#10b981'
      : isBuilding
        ? '#f59e0b'
        : isGame
          ? '#ec4899'
          : '#6366f1';
    const accentBg = `${accentFg}1a`;

    const titleText = String(artifact.name || '').trim() || t('Muse 空间');
    const rawDesc = String(data.description || artifact.subtitle || '').trim();
    const cleanDesc = rawDesc
      && !/^(completed|done|ready|built|building|constructing|proposed|pending|approved)$/i.test(rawDesc)
      && rawDesc.toLowerCase() !== titleText.toLowerCase()
      ? rawDesc
      : '';
    const features: string[] = Array.isArray(data.features)
      ? data.features
          .map((f: any) => (typeof f === 'string' ? f.trim() : String(f?.title || f?.name || f?.description || '').trim()))
          .filter(Boolean)
          .slice(0, 4)
      : [];
    const players: string[] = Array.isArray(data.players)
      ? data.players.map((p: unknown) => String(p || '').trim()).filter(Boolean).slice(0, 6)
      : [];
    const senderName = String(data.senderName || '').trim();
    const spaceTarget: MuseSpaceCardOpenTarget = {
      title: titleText,
      ...(typeof data.slug === 'string' && data.slug ? { slug: data.slug } : {}),
      ...(typeof data.spaceId === 'string' && data.spaceId ? { spaceId: data.spaceId } : {}),
      ...(typeof data.hostMuse === 'string' && data.hostMuse ? { hostMuse: data.hostMuse } : {}),
      ...(artifact.url ? { url: artifact.url } : {}),
      ...(artifact.path || data.indexPath ? { path: String(artifact.path || data.indexPath) } : {}),
    };
    const canOpenNow = isCompleted || isShared || isGame || Boolean(spaceTarget.url || spaceTarget.path);
    const handleOpen = () => {
      void Haptics.selectionAsync?.().catch(() => undefined);
      if (onOpenSpace) {
        onOpenSpace(spaceTarget);
      } else if (spaceTarget.url) {
        onOpenUrl(spaceTarget.url);
      } else {
        onOpenWorkspaceTab?.('artifacts');
      }
    };

    // Match Muse web's signature chat Space card (16:10 inset preview + clean 40px icon footer, whole card clickable)
    if (canOpenNow) {
      const footerSub = isBuilding
        ? t('构建中')
        : isShared
          ? (senderName ? `${t('共享空间')} · ${senderName}` : t('共享空间'))
          : isGame
            ? (players.length > 0 ? `${t('联机互动')} · ${players.join(' · ')}` : t('联机互动'))
            : (cleanDesc || t('空间'));
      return (
        <Pressable
          testID={`muse-rich-card-${artifact.id}`}
          accessibilityRole="button"
          accessibilityLabel={titleText}
          onPress={handleOpen}
          style={({ pressed }) => [styles.spaceBubbleCard, pressed && styles.pressed]}
        >
          {spaceCoverUri && !spaceCoverFailed && NativeImage ? (
            <View style={styles.spaceBubblePreviewInset}>
              <View style={styles.spaceBubblePreviewFrame}>
                <NativeImage
                  source={{ uri: spaceCoverUri }}
                  style={styles.spaceThumb}
                  resizeMode="cover"
                  onError={() => setSpaceCoverFailed(true)}
                />
              </View>
            </View>
          ) : null}
          <View style={styles.spaceBubbleFooter} testID={`muse-space-open-${artifact.id}`}>
            <View style={[styles.spaceBubbleIconWrap, !spaceIconUri && { backgroundColor: accentBg }]}>
              {spaceIconUri && !spaceIconFailed && NativeImage ? (
                <NativeImage
                  source={{ uri: spaceIconUri }}
                  style={[styles.spaceBubbleIconImg, isMuseGlyphMaskIcon(rawSpaceIcon) ? { tintColor: C.text } : null]}
                  resizeMode="contain"
                  onError={() => setSpaceIconFailed(true)}
                />
              ) : isShared || isGame ? (
                <SparklesIcon size={18} color={accentFg} />
              ) : (
                <GridIcon size={18} color={accentFg} />
              )}
            </View>
            <View style={styles.spaceBubbleMeta}>
              <Text numberOfLines={1} style={styles.spaceBubbleTitle}>{titleText}</Text>
              <Text numberOfLines={1} style={styles.spaceBubbleSub}>{footerSub}</Text>
            </View>
            <ChevronIcon size={14} color={INK.meta} />
          </View>
        </Pressable>
      );
    }

    // Pending space_proposal card (awaiting user tap to start building)
    return (
      <View testID={`muse-rich-card-${artifact.id}`} style={styles.spaceCard}>
        <View style={styles.spaceHeadRow}>
          <View style={[styles.spaceIconBox, { backgroundColor: accentBg }]}>
            {spaceIconUri && !spaceIconFailed && NativeImage ? (
              <NativeImage
                source={{ uri: spaceIconUri }}
                style={styles.spaceBubbleIconImg}
                resizeMode="contain"
                onError={() => setSpaceIconFailed(true)}
              />
            ) : (
              <GridIcon size={17} color={accentFg} />
            )}
          </View>
          <View style={styles.spaceHeadCopy}>
            <View style={styles.titleLine}>
              <Text numberOfLines={2} style={styles.spaceTitle}>{titleText}</Text>
              <View style={[styles.spaceStatusBadge, { backgroundColor: accentBg }]}>
                <Text style={[styles.spaceStatusText, { color: accentFg }]}>{statusLabel}</Text>
              </View>
            </View>
            {cleanDesc ? (
              <Text numberOfLines={3} style={styles.spaceDesc}>{cleanDesc}</Text>
            ) : null}
          </View>
        </View>

        {spaceCoverUri && !spaceCoverFailed && NativeImage ? (
          <View style={styles.spaceThumbWrap}>
            <NativeImage
              source={{ uri: spaceCoverUri }}
              style={styles.spaceThumb}
              resizeMode="cover"
              onError={() => setSpaceCoverFailed(true)}
            />
          </View>
        ) : null}

        {features.length > 0 ? (
          <View style={styles.spaceFeatureList}>
            {features.map((feat, idx) => (
              <View key={`sf-${idx}`} style={styles.spaceFeatureRow}>
                <View style={[styles.spaceFeatureDot, { backgroundColor: accentFg }]} />
                <Text numberOfLines={2} style={styles.spaceFeatureText}>{feat}</Text>
              </View>
            ))}
          </View>
        ) : null}

        <View style={styles.spaceBtnRow}>
          <Pressable
            testID={`muse-space-build-${artifact.id}`}
            accessibilityRole="button"
            accessibilityLabel={t('开始创建空间')}
            onPress={() => {
              void Haptics.selectionAsync?.().catch(() => undefined);
              onSendMessage(t('请开始创建空间「{0}」', { '0': titleText }));
            }}
            style={({ pressed }) => [styles.spacePrimaryBtn, pressed && styles.pressed]}
          >
            <Text style={styles.spacePrimaryBtnText}>{t('开始创建空间')}</Text>
          </Pressable>
          {spaceTarget.slug ? (
            <Pressable
              testID={`muse-space-open-${artifact.id}`}
              accessibilityRole="button"
              accessibilityLabel={t('打开空间')}
              onPress={handleOpen}
              style={({ pressed }) => [styles.spaceSecondaryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.spaceSecondaryBtnText}>{t('打开空间')}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  }

  if (cardType === 'browser_task') {
    const rawStatus = String(data.status || '').trim().toLowerCase();
    const isCompleted = /^(completed|done|succeeded|success)$/.test(rawStatus);
    const isNeedsUser = /^(needs[_\s-]?user|needs[_\s-]?input|waiting|paused)$/.test(rawStatus);
    const isRunning = /^(running|in[_\s-]?progress|active|started)$/.test(rawStatus);
    const isSuperseded = /^(superseded|replaced|obsolete|cancelled|canceled|stopped)$/.test(rawStatus);
    const statusZh = isCompleted
      ? t('已完成')
      : isNeedsUser
        ? t('待你操作')
        : isRunning
          ? t('执行中')
          : isSuperseded
            ? t('已更新')
            : (data.status ? String(data.status) : t('浏览器任务'));
    const rawTitle = String(artifact.name || '').trim();
    const cleanTaskTitle = rawTitle && !/^(completed|done|superseded|needs[_\s-]?user|running|浏览器任务|browser task)$/i.test(rawTitle)
      ? rawTitle
      : (data.siteDomain ? String(data.siteDomain) : '');
    const subtitleLine = cleanTaskTitle ? `${statusZh} · ${cleanTaskTitle}` : statusZh;
    const previewImg = String(artifact.imageUrl || data.previewUrl || '').trim();
    const iconBg = isCompleted
      ? 'rgba(34,197,94,0.16)'
      : isNeedsUser
        ? 'rgba(245,158,11,0.16)'
        : isRunning
          ? 'rgba(59,130,246,0.16)'
          : C.field;
    const iconFg = isCompleted
      ? '#22c55e'
      : isNeedsUser
        ? '#f59e0b'
        : isRunning
          ? '#3b82f6'
          : C.text2;

    return (
      <View testID={`muse-browser-card-${artifact.id}`} style={styles.browserCard}>
        <View style={styles.browserHeadRow}>
          <View style={[styles.browserIconBox, { backgroundColor: iconBg }]}>
            <CardGlobeIcon size={18} color={iconFg} />
          </View>
          <View style={styles.browserHeadCopy}>
            <Text style={styles.browserBrand}>{t('浏览器')}</Text>
            <Text style={styles.browserStatusLine} numberOfLines={2}>
              {subtitleLine}
            </Text>
          </View>
        </View>

        {previewImg && NativeImage ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('打开预览')}
            onPress={() => {
              void Haptics.selectionAsync?.().catch(() => undefined);
              if (onOpenBrowser) onOpenBrowser(data.url || artifact.url);
              else if (data.url || artifact.url) onOpenUrl(String(data.url || artifact.url));
            }}
            style={({ pressed }) => [styles.browserThumbWrap, pressed && styles.pressed]}
          >
            <NativeImage
              source={{ uri: previewImg }}
              style={styles.browserThumb}
              resizeMode="cover"
            />
          </Pressable>
        ) : null}

        <Pressable
          testID={`muse-browser-open-${artifact.id}`}
          accessibilityRole="button"
          accessibilityLabel={t('打开预览')}
          onPress={() => {
            void Haptics.selectionAsync?.().catch(() => undefined);
            if (onOpenBrowser) onOpenBrowser(data.url || artifact.url);
            else if (data.url || artifact.url) onOpenUrl(String(data.url || artifact.url));
          }}
          style={({ pressed }) => [styles.browserPreviewBtn, pressed && styles.pressed]}
        >
          <Text style={styles.browserPreviewBtnText}>{t('打开预览')}</Text>
        </Pressable>
      </View>
    );
  }

  if (cardType === 'link_preview') {
    const previewImg = String(data.imageUrl || artifact.imageUrl || '').trim();
    const faviconUrl = String(data.faviconUrl || '').trim();
    const targetUrl = String(data.url || artifact.url || '').trim();
    const domain = String(data.domain || '').trim();
    const rawDesc = String(data.description || '').trim();
    const description = rawDesc
      && rawDesc.toLowerCase() !== String(artifact.name || '').trim().toLowerCase()
      && (!domain || rawDesc.toLowerCase() !== domain.toLowerCase())
      ? rawDesc
      : '';
    const hasCover = isDirectRenderableImgUri(previewImg) && Boolean(NativeImage);
    if (!hasCover) {
      const showFavicon = isDirectRenderableImgUri(faviconUrl) && Boolean(NativeImage) && !linkIconFailed;
      return (
        <Pressable
          testID={`muse-rich-card-${artifact.id}`}
          accessibilityRole="button"
          disabled={!targetUrl}
          onPress={() => {
            if (!targetUrl) return;
            void Haptics.selectionAsync?.().catch(() => undefined);
            onOpenUrl(targetUrl);
          }}
          style={({ pressed }) => [styles.linkPreviewCompactCard, pressed && targetUrl && styles.pressed]}
        >
          <View style={styles.linkPreviewMonogramBox}>
            {showFavicon && NativeImage ? (
              <NativeImage
                source={{ uri: faviconUrl }}
                style={styles.linkPreviewFaviconImg}
                resizeMode="contain"
                onError={() => setLinkIconFailed(true)}
              />
            ) : (
              <Text style={styles.linkPreviewMonogramText}>
                {linkPreviewMonogram(domain, artifact.name)}
              </Text>
            )}
          </View>
          <View style={styles.linkPreviewCompactBody}>
            <Text numberOfLines={2} style={styles.linkPreviewTitle}>{artifact.name}</Text>
            {domain ? <Text numberOfLines={1} style={styles.linkPreviewDomain}>{domain}</Text> : null}
            {description ? <Text numberOfLines={2} style={styles.linkPreviewDesc}>{description}</Text> : null}
          </View>
        </Pressable>
      );
    }
    return (
      <Pressable
        testID={`muse-rich-card-${artifact.id}`}
        accessibilityRole="button"
        disabled={!targetUrl}
        onPress={() => {
          if (!targetUrl) return;
          void Haptics.selectionAsync?.().catch(() => undefined);
          onOpenUrl(targetUrl);
        }}
        style={({ pressed }) => [styles.linkPreviewCard, pressed && targetUrl && styles.pressed]}
      >
        <View style={styles.linkPreviewImgWrap}>
          <NativeImage source={{ uri: previewImg }} style={styles.linkPreviewImg} resizeMode="cover" />
        </View>
        <View style={styles.linkPreviewBody}>
          <Text numberOfLines={2} style={styles.linkPreviewTitle}>{artifact.name}</Text>
          {domain ? <Text numberOfLines={1} style={styles.linkPreviewDomain}>{domain}</Text> : null}
          {description ? (
            <Text numberOfLines={2} style={styles.linkPreviewDesc}>{description}</Text>
          ) : null}
        </View>
      </Pressable>
    );
  }

  if (cardType === 'generic_list') {
    const rawItems = Array.isArray(data.items) ? data.items : [];
    const primaryCount = typeof data.primaryCount === 'number' && data.primaryCount > 0
      ? Math.min(rawItems.length, data.primaryCount)
      : 4;
    const shownItems = expanded ? rawItems : rawItems.slice(0, Math.max(1, primaryCount));
    return (
      <View testID={`muse-rich-card-${artifact.id}`} style={styles.cleanListCard}>
        <View style={styles.cleanListHead}>
          <Text numberOfLines={2} style={styles.cleanCardTitle}>{artifact.name}</Text>
          {artifact.subtitle ? (
            <Text numberOfLines={2} style={styles.cleanCardSub}>{artifact.subtitle}</Text>
          ) : null}
        </View>
        <View style={styles.cleanListRows}>
          {shownItems.map((item: any, idx: number) => {
            const tappable = Boolean(item.url || item.sendText || item.path);
            const hasThumb = isDirectRenderableImgUri(item.imageUrl) && Boolean(NativeImage);
            const isReplyRow = Boolean(item.sendText) || String(item.type || '').toLowerCase() === 'reply';
            const secondaryLine = [item.subtitle, item.selectionSummary, item.quantity ? `×${item.quantity}` : '']
              .filter(Boolean)
              .join(' · ');
            return (
              <Pressable
                key={`${item.title}:${idx}`}
                disabled={!tappable}
                onPress={() => {
                  void Haptics.selectionAsync?.().catch(() => undefined);
                  if (item.url) onOpenUrl(String(item.url));
                  else if (item.sendText) onSendMessage(String(item.sendText));
                  else if (item.path) onOpenFile?.(String(item.path), String(item.title || ''));
                }}
                style={({ pressed }) => [
                  styles.cleanListRow,
                  idx > 0 && styles.cleanListRowBorder,
                  pressed && tappable && styles.pressed,
                ]}
              >
                {hasThumb ? (
                  <NativeImage source={{ uri: item.imageUrl }} style={styles.cleanListThumb} resizeMode="cover" />
                ) : isReplyRow ? (
                  <View style={styles.cleanListIconTile}>
                    <LightbulbIcon size={17} color={C.text2} />
                  </View>
                ) : null}
                <View style={styles.rowBody}>
                  <Text numberOfLines={2} style={styles.cleanListRowTitle}>{String(item.title || '')}</Text>
                  {secondaryLine ? (
                    <Text numberOfLines={2} style={styles.cleanListRowSub}>{secondaryLine}</Text>
                  ) : null}
                  {item.domain ? (
                    <Text numberOfLines={1} style={styles.cleanListDomain}>{String(item.domain)}</Text>
                  ) : null}
                </View>
                {item.price || item.badge ? (
                  <Text style={styles.cleanListPrice}>{String(item.price || item.badge)}</Text>
                ) : null}
                {tappable ? <ChevronIcon size={12} color={INK.meta} /> : null}
              </Pressable>
            );
          })}
        </View>
        {rawItems.length > shownItems.length || expanded ? (
          <View style={styles.footerRow}>
            <Pressable
              onPress={() => setExpanded(v => !v)}
              style={({ pressed }) => [styles.expandBtn, pressed && styles.pressed]}
            >
              <Text style={styles.expandBtnText}>
                {expanded ? t('收起') : t('展开全部 {0} 项', { 0: String(rawItems.length) })}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    );
  }

  if (cardType === 'flights') {
    const allFlights = Array.isArray(data.flights) ? data.flights : [];
    const shownFlights = expanded ? allFlights : allFlights.slice(0, 4);
    const metaLines = [data.date, data.travelers].map(x => String(x || '').trim()).filter(Boolean);
    return (
      <View testID={`muse-rich-card-${artifact.id}`} style={styles.flightsCard}>
        <View style={styles.flightsHeader}>
          <Text numberOfLines={2} style={styles.cleanCardTitle}>{artifact.name || t('航班推荐')}</Text>
          {metaLines.length > 0 ? (
            <View style={styles.flightsMetaStack}>
              {metaLines.map((line, i) => (
                <Text key={i} numberOfLines={1} style={styles.cleanCardSub}>{line}</Text>
              ))}
            </View>
          ) : artifact.subtitle ? (
            <Text numberOfLines={1} style={styles.cleanCardSub}>{artifact.subtitle}</Text>
          ) : null}
        </View>

        {shownFlights.length > 0 ? (
          <View style={styles.flightsList}>
            {shownFlights.map((f: any, idx: number) => {
              const info = f.flightInfo || {};
              const price = info.price || f.badge;
              const timeRange = info.depTime && info.arrTime ? `${info.depTime} – ${info.arrTime}` : info.depTime;
              const metaLine = [info.route, info.duration, info.stops].filter(Boolean).join(' · ') || f.subtitle;
              const tappable = Boolean(f.url || f.sendText);
              return (
                <Pressable
                  key={`${info.airline || f.title}:${idx}`}
                  disabled={!tappable}
                  onPress={() => {
                    void Haptics.selectionAsync?.().catch(() => undefined);
                    if (f.url) onOpenUrl(f.url);
                    else if (f.sendText) onSendMessage(f.sendText);
                  }}
                  style={({ pressed }) => [
                    styles.flightRowClean,
                    idx > 0 && styles.cleanListRowBorder,
                    pressed && tappable && styles.pressed,
                  ]}
                >
                  {isDirectRenderableImgUri(f.imageUrl) && NativeImage ? (
                    <NativeImage source={{ uri: f.imageUrl }} style={styles.flightLogo} resizeMode="cover" />
                  ) : (
                    <View style={styles.flightMonogramClean}>
                      <Text style={styles.flightMonogramCleanText}>
                        {String(info.monogram || info.airline || f.title || 'F').slice(0, 1).toUpperCase()}
                      </Text>
                    </View>
                  )}
                  <View style={styles.rowBody}>
                    <View style={styles.flightTopLine}>
                      <Text numberOfLines={1} style={styles.flightAirline}>
                        {info.airline || f.title}
                      </Text>
                      {price ? <Text style={styles.flightPrice}>{String(price)}</Text> : null}
                    </View>
                    {timeRange ? (
                      <Text numberOfLines={1} style={styles.flightTimes}>{timeRange}</Text>
                    ) : null}
                    {metaLine ? (
                      <Text numberOfLines={1} style={styles.cleanCardSub}>{metaLine}</Text>
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {allFlights.length > shownFlights.length || expanded ? (
          <View style={styles.footerRow}>
            <Pressable
              onPress={() => setExpanded(v => !v)}
              style={({ pressed }) => [styles.expandBtn, pressed && styles.pressed]}
            >
              <Text style={styles.expandBtnText}>
                {expanded ? t('收起') : t('展开全部 {0} 项', { 0: String(allFlights.length) })}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    );
  }

  if (cardType === 'schedule') {
    const events = Array.isArray(data.events) ? data.events : [];
    const shownEvents = expanded ? events : events.slice(0, 4);
    const rangeText = String(data.rangeLabel || '').trim();
    return (
      <View testID={`muse-rich-card-${artifact.id}`} style={styles.scheduleCard}>
        <View style={styles.scheduleHeadRow}>
          <View style={styles.scheduleIconCircle}>
            <CardCalendarIcon size={14} color={C.blue} />
          </View>
          <Text numberOfLines={1} style={styles.scheduleTitle}>{artifact.name}</Text>
          {rangeText ? (
            <Text numberOfLines={1} style={styles.scheduleRange}>{rangeText}</Text>
          ) : null}
        </View>

        {data.summary ? <Text style={styles.scheduleSummary}>{String(data.summary)}</Text> : null}

        {shownEvents.length > 0 ? (
          <View style={styles.scheduleSubList}>
            {shownEvents.map((ev: any, idx: number) => {
              const cat = `${ev.category || ''} ${ev.title || ''}`.toLowerCase();
              const isFlight = /flight|航班|飞机|机票/.test(cat);
              const isReminder = /remind|alert|提醒|闹钟/.test(cat);
              const timeMeta = [ev.time, ev.subtitle].filter(Boolean).join(' · ');
              return (
                <View key={`${ev.title}:${idx}`} style={styles.scheduleEventCard}>
                  <View style={styles.scheduleEventIcon}>
                    {isFlight ? (
                      <CardPlaneIcon size={15} color={C.blue} />
                    ) : isReminder ? (
                      <CardBellIcon size={15} color="#f59e0b" />
                    ) : (
                      <CardCalendarIcon size={15} color={C.text2} />
                    )}
                  </View>
                  <View style={styles.rowBody}>
                    <Text numberOfLines={1} style={styles.scheduleEventTitle}>{String(ev.title)}</Text>
                    {timeMeta ? (
                      <Text numberOfLines={2} style={styles.scheduleEventMeta}>{timeMeta}</Text>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}

        {events.length > shownEvents.length || expanded ? (
          <View style={styles.footerRow}>
            <Pressable
              onPress={() => setExpanded(v => !v)}
              style={({ pressed }) => [styles.expandBtn, pressed && styles.pressed]}
            >
              <Text style={styles.expandBtnText}>
                {expanded ? t('收起') : t('展开全部 {0} 项', { 0: String(events.length) })}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    );
  }

  if (isMapCard && liveMapTarget) {
    const placeRows = collectNormalizedRows(cardType, data);
    const mapAction = () => {
      void Haptics.selectionAsync?.().catch(() => undefined);
      if (onOpenLiveMap) onOpenLiveMap(liveMapTarget);
      else if (artifact.htmlContent) onOpenHtml(artifact.name, artifact.htmlContent);
      else if (data.mapUrl || artifact.url) onOpenUrl(String(data.mapUrl || artifact.url));
    };
    const topSubtitle = cardType === 'maps_navigation' && data.destination
      ? (data.source ? `${data.source} → ${data.destination}` : String(data.destination))
      : (artifact.subtitle && artifact.subtitle.trim().toLowerCase() !== String(liveMapTarget.title || '').trim().toLowerCase()
          ? artifact.subtitle
          : '');
    return (
      <View testID={`muse-rich-card-${artifact.id}`} style={styles.mapCardShell}>
        <Pressable
          testID={`muse-inline-map-preview-${artifact.id}`}
          accessibilityRole="button"
          accessibilityLabel={t('查看实时地图与路线指引')}
          onPress={mapAction}
          style={({ pressed }) => [styles.mapFullBleedFrame, pressed && styles.pressed]}
        >
          {mapSnap?.localUri && NativeImage ? (
            <NativeImage source={{ uri: mapSnap.localUri }} style={styles.mapFullBleedImg} resizeMode="cover" />
          ) : (
            <View style={styles.mapPlaceholderFill}>
              <CardGlobeIcon size={28} color={C.blue} />
            </View>
          )}
          <View style={styles.mapTopOverlayPill}>
            <Text numberOfLines={1} style={styles.mapTopOverlayTitle}>
              {liveMapTarget.title || artifact.name || t('地图位置')}
            </Text>
            {topSubtitle ? (
              <Text numberOfLines={1} style={styles.mapTopOverlaySub}>{topSubtitle}</Text>
            ) : null}
          </View>
        </Pressable>
        <Pressable
          testID={`muse-rich-action-${artifact.id}`}
          accessibilityRole="button"
          accessibilityLabel={t('打开实时地图与导航')}
          onPress={mapAction}
          style={({ pressed }) => [styles.mapBottomOverlayBar, pressed && styles.pressed]}
        >
          <Text numberOfLines={1} style={styles.mapBottomOverlayText}>
            {mapSnap?.distanceMeters !== undefined
              ? t('距你 {0}{1}', {
                  '0': formatDistanceLabel(mapSnap.distanceMeters),
                  '1': mapSnap.cardinalDirection ? ` · ${mapSnap.cardinalDirection}` : '',
                })
              : t('打开实时地图与导航')}
          </Text>
          <ChevronIcon size={12} color="#ffffff" />
        </Pressable>
        {placeRows.length > 1 ? (
          <View style={styles.mapPlacesList}>
            {placeRows.slice(0, expanded ? placeRows.length : 3).map((row, idx) => (
              <Pressable
                key={`${row.title}:${idx}`}
                onPress={() => {
                  void Haptics.selectionAsync?.().catch(() => undefined);
                  if (row.mapTarget && onOpenLiveMap) onOpenLiveMap(row.mapTarget);
                  else if (row.url) onOpenUrl(row.url);
                }}
                style={({ pressed }) => [
                  styles.cleanListRow,
                  idx > 0 && styles.cleanListRowBorder,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.rowBody}>
                  <Text numberOfLines={1} style={styles.cleanListRowTitle}>{row.title}</Text>
                  {row.subtitle ? <Text numberOfLines={1} style={styles.cleanListRowSub}>{row.subtitle}</Text> : null}
                </View>
                <ChevronIcon size={12} color={INK.meta} />
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>
    );
  }

  if (cardType === 'avatar_share') {
    const mediaUrl = String(data.mediaUrl || artifact.imageUrl || '').trim();
    const actionLabel = String(data.buttonText || t('查看形象'));
    const subText = String(data.subtitle || artifact.subtitle || '').trim();
    return (
      <View testID={`muse-rich-card-${artifact.id}`} style={styles.avatarShareStack}>
        <View style={styles.avatarShareMediaBox}>
          {isDirectRenderableImgUri(mediaUrl) && NativeImage ? (
            <NativeImage source={{ uri: mediaUrl }} style={styles.avatarStageImg} resizeMode="cover" />
          ) : (
            <View style={styles.avatarStagePlaceholder}>
              <SparklesIcon size={28} color={C.text2} />
            </View>
          )}
        </View>
        <View style={styles.avatarShareFooter}>
          <Text numberOfLines={2} style={styles.compactCardTitle}>{artifact.name}</Text>
          {subText ? <Text numberOfLines={2} style={styles.cleanCardSub}>{subText}</Text> : null}
          <Pressable
            testID={`muse-rich-action-${artifact.id}`}
            onPress={() => {
              void Haptics.selectionAsync?.().catch(() => undefined);
              if (artifact.url) onOpenUrl(artifact.url);
              else onOpenWorkspaceTab?.('more');
            }}
            style={({ pressed }) => [styles.softFullBtn, { marginTop: 4 }, pressed && styles.pressed]}
          >
            <Text style={styles.softFullBtnText}>{actionLabel}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  if (cardType === 'navigation') {
    const target = String(data.target || '').toLowerCase();
    const subText = String(data.summary || artifact.subtitle || '').trim();
    const goTarget = () => {
      void Haptics.selectionAsync?.().catch(() => undefined);
      if (target.includes('file') || target.includes('artifact')) onOpenWorkspaceTab?.('files');
      else if (target.includes('task') || target.includes('schedule')) onOpenWorkspaceTab?.('tasks');
      else if (target.includes('connection') || target.includes('peer')) onOpenWorkspaceTab?.('connections');
      else onOpenWorkspaceTab?.('permissions');
    };
    return (
      <Pressable
        testID={`muse-rich-action-${artifact.id}`}
        accessibilityRole="button"
        accessibilityLabel={artifact.name}
        onPress={goTarget}
        style={({ pressed }) => [styles.compactRowCard, pressed && styles.pressed]}
      >
        <View style={styles.largeIconTile}>
          {target.includes('file') || target.includes('artifact') ? (
            <FileIcon size={22} color={C.text2} />
          ) : target.includes('task') || target.includes('schedule') ? (
            <CardCalendarIcon size={22} color={C.text2} />
          ) : (
            <LightbulbIcon size={22} color={C.text2} />
          )}
        </View>
        <View style={styles.headerMeta}>
          <Text numberOfLines={2} style={styles.compactCardTitle}>{artifact.name}</Text>
          {subText ? <Text numberOfLines={2} style={styles.cleanCardSub}>{subText}</Text> : null}
        </View>
        <ChevronIcon size={13} color={INK.meta} />
      </Pressable>
    );
  }

  if (cardType === 'idea') {
    const ideas = Array.isArray(data.ideas) ? data.ideas : [];
    const primary = ideas[0] || {};
    const primaryTags: string[] = Array.isArray(primary.tags) ? primary.tags : [];
    return (
      <View testID={`muse-rich-card-${artifact.id}`} style={styles.ideaCard}>
        <View style={styles.compactFeatureRow}>
          {isDirectRenderableImgUri(primary.imageUrl || artifact.imageUrl) && NativeImage ? (
            <NativeImage source={{ uri: primary.imageUrl || artifact.imageUrl }} style={styles.largeThumb} resizeMode="cover" />
          ) : (
            <View style={[styles.largeIconTile, styles.ideaTile]}>
              <LightbulbIcon size={22} color="#d97706" />
            </View>
          )}
          <View style={styles.headerMeta}>
            <Text numberOfLines={2} style={styles.compactCardTitle}>{primary.title || artifact.name}</Text>
            {primary.categoryLabel || primary.summary ? (
              <Text numberOfLines={2} style={styles.cleanCardSub}>
                {[primary.categoryLabel, primary.summary].filter(Boolean).join(' · ')}
              </Text>
            ) : null}
          </View>
        </View>
        {primaryTags.length > 0 ? (
          <View style={styles.ideaTagsRow}>
            {primaryTags.slice(0, 4).map((tag: string, i: number) => (
              <View key={`${tag}:${i}`} style={styles.badge}>
                <Text style={styles.badgeText}>{tag}</Text>
              </View>
            ))}
          </View>
        ) : null}
        {ideas.length > 1 ? (
          <View style={styles.cleanListRows}>
            {ideas.slice(1, expanded ? ideas.length : 4).map((row: any, idx: number) => (
              <Pressable
                key={`${row.title}:${idx}`}
                disabled={!row.showDoIt}
                onPress={() => {
                  if (!row.showDoIt) return;
                  void Haptics.selectionAsync?.().catch(() => undefined);
                  onSendMessage(t('按这个方案执行：{0}', { 0: row.title }));
                }}
                style={({ pressed }) => [styles.cleanListRow, idx > 0 && styles.cleanListRowBorder, pressed && row.showDoIt && styles.pressed]}
              >
                <View style={styles.rowBody}>
                  <Text numberOfLines={1} style={styles.cleanListRowTitle}>{row.title}</Text>
                  {row.summary ? <Text numberOfLines={2} style={styles.cleanListRowSub}>{row.summary}</Text> : null}
                </View>
                {row.showDoIt ? (
                  <View style={styles.rowActionChip}>
                    <Text style={styles.rowActionText}>{t('立即执行')}</Text>
                  </View>
                ) : null}
              </Pressable>
            ))}
          </View>
        ) : null}
        {primary.showDoIt ? (
          <Pressable
            testID={`muse-rich-action-${artifact.id}`}
            onPress={() => {
              void Haptics.selectionAsync?.().catch(() => undefined);
              onSendMessage(t('按这个方案执行：{0}', { 0: primary.title || artifact.name }));
            }}
            style={({ pressed }) => [styles.softFullBtn, pressed && styles.pressed]}
          >
            <Text style={styles.softFullBtnText}>{t('立即执行')}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  if (cardType === 'text_with_button') {
    const btn = data.button;
    const secButtons = Array.isArray(data.secondaryButtons) ? data.secondaryButtons : [];
    const isMailCard = /mail|email|邮箱|邮件/i.test(`${artifact.name || ''} ${artifact.subtitle || ''}`);
    const triggerBtn = (b: any) => {
      if (!b || b.disabled) return;
      void Haptics.selectionAsync?.().catch(() => undefined);
      if (b.url) onOpenUrl(b.url);
      else if (b.value) onSendMessage(b.value);
      else if (b.label) onSendMessage(b.label);
    };
    return (
      <View testID={`muse-rich-card-${artifact.id}`} style={styles.compactCard}>
        <View style={styles.compactFeatureRow}>
          <View style={styles.textBtnIconTile}>
            {isMailCard ? (
              <CardMailIcon size={21} color={C.text2} />
            ) : (
              <ShieldIcon size={19} color={C.text2} />
            )}
          </View>
          <View style={styles.headerMeta}>
            <Text style={styles.compactCardTitle}>{artifact.name}</Text>
            {artifact.subtitle ? <Text style={styles.cleanCardSub}>{artifact.subtitle}</Text> : null}
          </View>
        </View>
        {data.text ? <Text style={styles.bodyText}>{String(data.text)}</Text> : null}
        {(btn || secButtons.length > 0) ? (
          <View style={styles.compactBtnCol}>
            {btn ? (
              <Pressable
                testID={`muse-rich-primary-${artifact.id}`}
                disabled={Boolean(btn.disabled)}
                onPress={() => triggerBtn(btn)}
                style={({ pressed }) => [styles.softFullBtn, btn.disabled && styles.disabled, pressed && styles.pressed]}
              >
                <Text style={styles.softFullBtnText}>{String(btn.label)}</Text>
              </Pressable>
            ) : null}
            {secButtons.map((sb: any, idx: number) => (
              <Pressable
                key={`${sb.label}:${idx}`}
                disabled={Boolean(sb.disabled)}
                onPress={() => triggerBtn(sb)}
                style={({ pressed }) => [styles.softFullBtn, sb.disabled && styles.disabled, pressed && styles.pressed]}
              >
                <Text style={styles.softFullBtnText}>{String(sb.label)}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>
    );
  }

  const allRows = collectNormalizedRows(cardType, data);
  const initialCount = Math.min(allRows.length, cardType === 'generic_list' && typeof data.primaryCount === 'number' ? data.primaryCount : 4);
  const visibleRows = expanded ? allRows : allRows.slice(0, Math.max(1, initialCount));
  const badge = cardBadgeText(cardType);

  const primaryAction = (() => {
    if (isMapCard && liveMapTarget && onOpenLiveMap) {
      return {
        label: t('实时方向指引'),
        onPress: () => onOpenLiveMap(liveMapTarget),
      };
    }
    if (artifact.htmlContent) {
      return {
        label: isMapCard ? t('交互地图') : t('打开页面'),
        onPress: () => onOpenHtml(artifact.name, artifact.htmlContent!),
      };
    }
    if (isMapCard) {
      const targetUrl = String(data.mapUrl || artifact.url || '').trim();
      if (targetUrl) return { label: t('打开苹果地图'), onPress: () => onOpenUrl(targetUrl) };
    }
    if (cardType === 'pairing_launcher') {
      return {
        label: String(data.ctaLabel || data.buttonLabel || t('打开互联')),
        onPress: () => {
          if (artifact.url) onOpenUrl(artifact.url);
          else onOpenWorkspaceTab?.('connections');
        },
      };
    }
    if (cardType === 'navigation') {
      const target = String(data.target || '').toLowerCase();
      return {
        label: String(data.ctaLabel || t('前往查看')),
        onPress: () => {
          if (target.includes('file') || target.includes('artifact')) onOpenWorkspaceTab?.('files');
          else if (target.includes('task') || target.includes('schedule')) onOpenWorkspaceTab?.('tasks');
          else if (target.includes('connection') || target.includes('peer')) onOpenWorkspaceTab?.('connections');
          else onOpenWorkspaceTab?.('permissions');
        },
      };
    }
    if (artifact.url) {
      return {
        label: String(data.buttonLabel || t('打开链接')),
        onPress: () => onOpenUrl(artifact.url!),
      };
    }
    if (cardType === 'avatar_share') {
      return {
        label: String(data.buttonText || t('查看形象')),
        onPress: () => onOpenWorkspaceTab?.('more'),
      };
    }
    return null;
  })();

  const extraBullets: string[] = [];
  if (cardType === 'space_proposal' && Array.isArray(data.features)) {
    for (const f of data.features.slice(0, 4)) {
      if (typeof f === 'string' && f.trim()) extraBullets.push(f.trim());
    }
  }
  if ((cardType === 'meeting' || cardType === 'phone_call') && Array.isArray(data.summary)) {
    for (const line of data.summary.slice(0, 4)) extraBullets.push(String(line));
  }
  if ((cardType === 'meeting' || cardType === 'phone_call') && !extraBullets.length && Array.isArray(data.insights)) {
    for (const line of data.insights.slice(0, 4)) extraBullets.push(String(line));
  }
  if (cardType === 'maps_navigation' && data.destination) {
    extraBullets.push(data.source ? `${data.source} → ${data.destination}` : String(data.destination));
  }
  if (cardType === 'local_map' && data.motivation) {
    extraBullets.push(String(data.motivation));
  }
  if (cardType === 'browser_task' && data.summary) {
    extraBullets.push(String(data.summary));
  }
  if (cardType === 'payment_handoff' && (data.amount || data.payee)) {
    extraBullets.push([data.amount, data.payee].filter(Boolean).join(' · '));
  }
  if (cardType === 'node_card' && data.markdown) {
    extraBullets.push(String(data.markdown).slice(0, 360));
  }
  if (cardType === 'fallback' && data.markdown) {
    extraBullets.push(String(data.markdown).slice(0, 360));
  }

  const normalizedTitle = String(artifact.name || '').trim().toLowerCase();
  const normalizedSub = String(artifact.subtitle || '').trim().toLowerCase();
  const dedupedBullets = extraBullets.filter((line, idx, arr) => {
    const norm = line.trim().toLowerCase();
    if (!norm) return false;
    if (norm === normalizedTitle || norm === normalizedSub) return false;
    return arr.findIndex(other => other.trim().toLowerCase() === norm) === idx;
  });
  const displayTitle = /^[a-z0-9_]+$/i.test(String(artifact.name || '').trim()) && artifact.subtitle
    ? artifact.subtitle
    : artifact.name;
  const displaySubtitle = artifact.subtitle && artifact.subtitle.trim().toLowerCase() !== String(displayTitle || '').trim().toLowerCase()
    ? artifact.subtitle
    : undefined;

  return (
    <View testID={`muse-rich-card-${artifact.id}`} style={styles.card}>
      <View style={styles.cardHeaderRow}>
        {isDirectRenderableImgUri(artifact.imageUrl) && NativeImage ? (
          <NativeImage source={{ uri: artifact.imageUrl }} style={styles.headerThumb} resizeMode="cover" />
        ) : (
          <View style={styles.iconCircle}>
            {cardType.includes('map') ? <MonitorIcon size={15} color={C.blue} /> : <FileIcon size={15} color={C.blue} />}
          </View>
        )}
        <View style={styles.headerMeta}>
          <View style={styles.titleLine}>
            <Text numberOfLines={2} style={styles.cardTitle}>{displayTitle}</Text>
            {badge ? (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{badge}</Text>
              </View>
            ) : null}
          </View>
          {displaySubtitle ? (
            <Text numberOfLines={2} style={styles.cardSubtitle}>{displaySubtitle}</Text>
          ) : null}
        </View>
      </View>

      {dedupedBullets.length > 0 ? (
        <View style={styles.bullets}>
          {dedupedBullets.map((line, i) => (
            <Text key={i} style={styles.bodyText}>{line}</Text>
          ))}
        </View>
      ) : null}

      {isMapCard && liveMapTarget ? (
        <Pressable
          testID={`muse-inline-map-preview-${artifact.id}`}
          accessibilityRole="button"
          accessibilityLabel={t('查看实时地图与路线指引')}
          onPress={() => {
            void Haptics.selectionAsync?.().catch(() => undefined);
            if (liveMapTarget && onOpenLiveMap) onOpenLiveMap(liveMapTarget);
            else if (data.mapUrl || artifact.url) onOpenUrl(String(data.mapUrl || artifact.url));
          }}
          style={({ pressed }) => [styles.inlineMapWrap, !(mapSnap?.localUri && NativeImage) && styles.inlineMapPlaceholderWrap, pressed && styles.pressed]}
        >
          {mapSnap?.localUri && NativeImage ? (
            <NativeImage source={{ uri: mapSnap.localUri }} style={styles.inlineMapImage} resizeMode="cover" />
          ) : (
            <View style={styles.inlineMapPlaceholderBody}>
              <MonitorIcon size={18} color={C.blue} />
              <Text numberOfLines={1} style={styles.inlineMapPlaceholderTitle}>
                {liveMapTarget.title || t('地图位置')}
              </Text>
            </View>
          )}
          <View style={styles.inlineMapOverlayBar}>
            <Text numberOfLines={1} style={styles.inlineMapOverlayText}>
              {mapSnap?.distanceMeters !== undefined
                ? t('距你 {0}{1}', {
                    '0': formatDistanceLabel(mapSnap.distanceMeters),
                    '1': mapSnap.cardinalDirection ? ` · ${mapSnap.cardinalDirection}` : '',
                  })
                : t('点击开启实时方向与步行规划')}
            </Text>
            <ChevronIcon size={12} color="#ffffff" />
          </View>
        </Pressable>
      ) : null}

      {visibleRows.length > 0 ? (
        <View style={styles.rowsWrap}>
          {visibleRows.map((row, idx) => {
            const tappable = Boolean(row.mapTarget || row.url || row.sendText || row.path);
            return (
              <Pressable
                key={`${row.title}:${idx}`}
                disabled={!tappable}
                onPress={() => {
                  void Haptics.selectionAsync?.().catch(() => undefined);
                  if (row.mapTarget && onOpenLiveMap) onOpenLiveMap(row.mapTarget);
                  else if (row.url) onOpenUrl(row.url);
                  else if (row.sendText) onSendMessage(row.sendText);
                  else if (row.path) onOpenFile?.(row.path, row.title);
                }}
                style={({ pressed }) => [
                  styles.listRow,
                  idx > 0 && styles.listRowBorder,
                  pressed && tappable && styles.pressed,
                ]}
              >
                {row.imageUrl && NativeImage ? (
                  <NativeImage source={{ uri: row.imageUrl }} style={styles.rowThumb} resizeMode="cover" />
                ) : null}
                <View style={styles.rowBody}>
                  <Text numberOfLines={1} style={styles.rowTitle}>{row.title}</Text>
                  {row.subtitle ? <Text numberOfLines={2} style={styles.rowSub}>{row.subtitle}</Text> : null}
                </View>
                {row.badge ? <Text style={styles.rowPrice}>{row.badge}</Text> : null}
                {tappable ? (
                  row.actionLabel ? (
                    <View style={styles.rowActionChip}>
                      <Text style={styles.rowActionText}>{row.actionLabel}</Text>
                    </View>
                  ) : row.url ? (
                    <ExportIcon size={13} color={C.blue} />
                  ) : (
                    <ChevronIcon size={11} color={C.text2} />
                  )
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <View style={styles.footerRow}>
        {allRows.length > visibleRows.length || expanded ? (
          <Pressable
            onPress={() => setExpanded(v => !v)}
            style={({ pressed }) => [styles.expandBtn, pressed && styles.pressed]}
          >
            <Text style={styles.expandBtnText}>
              {expanded ? t('收起') : t('展开全部 {0} 项', { 0: String(allRows.length) })}
            </Text>
          </Pressable>
        ) : null}
        {primaryAction ? (
          <Pressable
            testID={`muse-rich-action-${artifact.id}`}
            onPress={() => {
              void Haptics.selectionAsync?.().catch(() => undefined);
              primaryAction.onPress();
            }}
            style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
          >
            <Text style={styles.primaryBtnText}>{primaryAction.label}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
});

const useStyles = themedStyles(({ C, INK, atmosphere }) => {
  const dark = /^#[0-3]/i.test(C.bg);
  const cardSurface = atmosphere ? atmosphere.glassSurface : (dark ? '#232428' : C.cardRaised);
  const cardBorder = atmosphere ? atmosphere.glassBorder : (dark ? 'rgba(255,255,255,0.08)' : C.line);
  const softBtnBg = dark ? 'rgba(255,255,255,0.13)' : 'rgba(15,23,42,0.07)';
  const subCardBg = dark ? 'rgba(255,255,255,0.055)' : 'rgba(15,23,42,0.038)';
  const subtleTileBg = dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.055)';
  return {
  htmlSeamlessCard: {
    marginTop: 6,
    width: '100%',
    maxWidth: 316,
    borderRadius: 20,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
    position: 'relative',
  },
  htmlFallbackTile: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: subtleTileBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  htmlFloatingExpand: {
    position: 'absolute',
    top: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(15,23,42,0.68)',
  },
  htmlFloatingExpandText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '600',
  },
  softPillBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: softBtnBg,
    alignSelf: 'center',
  },
  softPillBtnText: {
    color: C.text,
    fontSize: 12,
    fontWeight: '600',
  },
  cleanListCard: {
    marginTop: 6,
    width: '100%',
    maxWidth: 316,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
    backgroundColor: cardSurface,
    padding: 12,
    gap: 8,
  },
  cleanListHead: {
    paddingHorizontal: 4,
    paddingTop: 2,
    gap: 2,
  },
  cleanCardTitle: {
    color: C.text,
    fontSize: 15.5,
    fontWeight: '700',
    lineHeight: 20.5,
  },
  cleanCardSub: {
    color: C.text2,
    fontSize: 12.5,
    lineHeight: 17,
  },
  cleanListRows: {
    gap: 0,
  },
  cleanListRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 4,
    paddingVertical: 9.5,
  },
  cleanListRowBorder: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: cardBorder,
  },
  cleanListThumb: {
    width: 40,
    height: 40,
    borderRadius: 8,
    backgroundColor: subtleTileBg,
    flexShrink: 0,
  },
  cleanListIconTile: {
    width: 40,
    height: 40,
    borderRadius: 8,
    backgroundColor: subtleTileBg,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  cleanListRowTitle: {
    color: C.text,
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 19,
  },
  cleanListRowSub: {
    color: C.text2,
    fontSize: 12.5,
    lineHeight: 17,
  },
  cleanListDomain: {
    color: INK.quiet,
    fontSize: 11.5,
  },
  cleanListPrice: {
    color: C.text,
    fontSize: 13.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  flightsCard: {
    marginTop: 6,
    width: '100%',
    maxWidth: 316,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
    backgroundColor: cardSurface,
    padding: 14,
    gap: 12,
  },
  flightsHeader: {
    paddingHorizontal: 2,
    gap: 3,
  },
  flightsMetaStack: {
    gap: 1,
  },
  flightsList: {
    gap: 0,
  },
  flightRowClean: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingVertical: 9,
    paddingHorizontal: 2,
  },
  flightMonogramClean: {
    width: 40,
    height: 40,
    borderRadius: 8,
    backgroundColor: subtleTileBg,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  flightMonogramCleanText: {
    color: C.text,
    fontSize: 16,
    fontWeight: '700',
  },
  scheduleCard: {
    marginTop: 6,
    width: '100%',
    maxWidth: 316,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
    backgroundColor: cardSurface,
    padding: 14,
    gap: 10,
  },
  scheduleHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  scheduleIconCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(59,130,246,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  scheduleTitle: {
    flex: 1,
    color: dark ? '#82b6ff' : C.blue,
    fontSize: 14.5,
    fontWeight: '700',
  },
  scheduleRange: {
    color: INK.quiet,
    fontSize: 12,
    fontWeight: '500',
  },
  scheduleSummary: {
    color: C.text2,
    fontSize: 13,
    lineHeight: 18.5,
  },
  scheduleSubList: {
    gap: 8,
  },
  scheduleEventCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderRadius: 14,
    backgroundColor: subCardBg,
    paddingHorizontal: 12,
    paddingVertical: 10.5,
  },
  scheduleEventIcon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: subtleTileBg,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
    flexShrink: 0,
  },
  scheduleEventTitle: {
    color: C.text,
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 19,
  },
  scheduleEventMeta: {
    color: C.text2,
    fontSize: 12.5,
    lineHeight: 17,
  },
  mapCardShell: {
    marginTop: 6,
    width: '100%',
    maxWidth: 316,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
    backgroundColor: cardSurface,
    overflow: 'hidden',
  },
  mapFullBleedFrame: {
    width: '100%',
    height: 208,
    backgroundColor: dark ? '#1f2937' : '#e5e7eb',
    position: 'relative',
  },
  mapFullBleedImg: {
    width: '100%',
    height: '100%',
  },
  mapPlaceholderFill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mapTopOverlayPill: {
    position: 'absolute',
    top: 10,
    left: 10,
    right: 54,
    alignSelf: 'flex-start',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: 'rgba(20, 21, 24, 0.84)',
    gap: 2,
  },
  mapTopOverlayTitle: {
    color: '#ffffff',
    fontSize: 13.5,
    fontWeight: '700',
  },
  mapTopOverlaySub: {
    color: 'rgba(255,255,255,0.78)',
    fontSize: 11.5,
  },
  mapBottomOverlayBar: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 7.5,
    borderRadius: 999,
    backgroundColor: 'rgba(20, 21, 24, 0.84)',
  },
  mapBottomOverlayText: {
    flex: 1,
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '600',
  },
  mapPlacesList: {
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  avatarShareStack: {
    marginTop: 6,
    width: '100%',
    maxWidth: 244,
    gap: 4,
  },
  avatarShareMediaBox: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: 22,
    borderBottomLeftRadius: 6,
    overflow: 'hidden',
    backgroundColor: cardSurface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
  },
  avatarShareFooter: {
    borderRadius: 22,
    borderTopLeftRadius: 6,
    backgroundColor: cardSurface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
    padding: 15,
    gap: 6,
  },
  compactRowCard: {
    marginTop: 6,
    width: '100%',
    maxWidth: 316,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
    backgroundColor: cardSurface,
    padding: 11,
  },
  ideaCard: {
    marginTop: 6,
    width: '100%',
    maxWidth: 316,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
    backgroundColor: cardSurface,
    padding: 11,
    gap: 10,
  },
  largeIconTile: {
    width: 56,
    height: 56,
    borderRadius: 10,
    backgroundColor: subtleTileBg,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  largeThumb: {
    width: 56,
    height: 56,
    borderRadius: 10,
    backgroundColor: subtleTileBg,
    flexShrink: 0,
  },
  textBtnIconTile: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: subtleTileBg,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  callStatusPill: {
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    paddingVertical: 7,
    paddingLeft: 8,
    paddingRight: 13,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    shadowColor: '#0f172a',
    shadowOpacity: atmosphere ? 0.06 : 0.04,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 2 },
  },
  callStatusIconWrap: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  callStatusIconStart: {
    backgroundColor: C.selected,
  },
  callStatusCopy: {
    flexShrink: 1,
    gap: 1,
  },
  callStatusTitle: {
    color: C.text2,
    fontSize: 12.5,
    fontWeight: '600',
  },
  callStatusMeta: {
    color: INK.quiet,
    fontSize: 11.5,
    lineHeight: 15,
  },
  card: {
    marginTop: 6,
    width: '100%',
    alignSelf: 'stretch',
    maxWidth: 316,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
    backgroundColor: cardSurface,
    padding: 13,
    gap: 10,
    shadowColor: '#0f172a',
    shadowOpacity: atmosphere ? 0.07 : 0.05,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
  },
  compactCard: {
    marginTop: 6,
    width: '100%',
    maxWidth: 276,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
    backgroundColor: cardSurface,
    padding: 14,
    gap: 12,
    shadowColor: '#0f172a',
    shadowOpacity: atmosphere ? 0.07 : 0.05,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
  },
  compactCardBody: {
    gap: 6,
  },
  compactCardTitle: {
    color: C.text,
    fontSize: 14.5,
    fontWeight: '700',
    lineHeight: 20,
  },
  compactFeatureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  featureTile: {
    width: 48,
    height: 48,
    borderRadius: 13,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  ideaTile: {
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
  },
  featureThumb: {
    width: 48,
    height: 48,
    borderRadius: 13,
    backgroundColor: C.field,
    flexShrink: 0,
  },
  ideaTagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  softFullBtn: {
    width: '100%',
    height: 38,
    borderRadius: 19,
    backgroundColor: softBtnBg,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  softFullBtnText: {
    color: C.text,
    fontSize: 13.5,
    fontWeight: '600',
  },
  compactBtnCol: {
    gap: 7,
  },
  linkPreviewCompactCard: {
    marginTop: 6,
    alignSelf: 'flex-start',
    maxWidth: 296,
    minWidth: 196,
    borderRadius: 22,
    borderTopLeftRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
    backgroundColor: cardSurface,
    padding: 10,
    paddingRight: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  linkPreviewMonogramBox: {
    width: 42,
    height: 42,
    borderRadius: 11,
    backgroundColor: subtleTileBg,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  linkPreviewFaviconImg: {
    width: 24,
    height: 24,
    borderRadius: 5,
  },
  linkPreviewMonogramText: {
    color: C.text2,
    fontSize: 13.5,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  linkPreviewCompactBody: {
    flexShrink: 1,
    minWidth: 0,
    gap: 2,
  },
  linkPreviewCard: {
    marginTop: 6,
    width: '100%',
    maxWidth: 316,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
    backgroundColor: cardSurface,
    padding: 4,
    paddingBottom: 12,
    gap: 10,
    shadowColor: '#0f172a',
    shadowOpacity: atmosphere ? 0.07 : 0.05,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
  },
  linkPreviewImgWrap: {
    width: '100%',
    height: 168,
    borderRadius: 18,
    borderTopLeftRadius: 6,
    overflow: 'hidden',
    backgroundColor: subtleTileBg,
  },
  linkPreviewImg: {
    width: '100%',
    height: '100%',
  },
  linkPreviewBody: {
    paddingHorizontal: 10,
    gap: 3,
  },
  linkPreviewTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  linkPreviewGlyph: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  linkPreviewTitle: {
    color: C.text,
    fontSize: 14.5,
    fontWeight: '700',
    lineHeight: 20,
  },
  linkPreviewDomain: {
    color: INK.quiet,
    fontSize: 12,
  },
  linkPreviewDesc: {
    color: C.text2,
    fontSize: 12,
    lineHeight: 17,
  },
  flightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  flightLogo: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: C.cardRaised,
    flexShrink: 0,
  },
  flightMonogram: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: C.selected,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  flightMonogramText: {
    color: C.blue,
    fontSize: 14,
    fontWeight: '700',
  },
  flightTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  flightAirline: {
    flex: 1,
    color: C.text,
    fontSize: 13.5,
    fontWeight: '700',
  },
  flightPrice: {
    color: C.text,
    fontSize: 13.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  flightTimes: {
    color: C.text2,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  scheduleDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: C.blue,
    flexShrink: 0,
  },
  scheduleTimePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: C.cardRaised,
    flexShrink: 0,
  },
  scheduleTimeText: {
    color: C.text2,
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  avatarStageWrap: {
    width: '100%',
    aspectRatio: 1,
    maxHeight: 224,
    borderRadius: 15,
    overflow: 'hidden',
    backgroundColor: C.field,
  },
  avatarStageImg: {
    width: '100%',
    height: '100%',
  },
  avatarStagePlaceholder: {
    width: '100%',
    height: 116,
    borderRadius: 15,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  iconCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  browserCard: {
    marginTop: 6,
    width: '100%',
    maxWidth: 316,
    borderRadius: 22,
    padding: 13,
    gap: 11,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
    backgroundColor: cardSurface,
    shadowColor: '#0f172a',
    shadowOpacity: atmosphere ? 0.08 : 0.05,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
  },
  browserHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  browserIconBox: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  browserHeadCopy: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  browserBrand: {
    color: C.text,
    fontSize: 13.5,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  browserStatusLine: {
    color: C.text2,
    fontSize: 12.5,
    lineHeight: 17,
  },
  browserThumbWrap: {
    width: '100%',
    aspectRatio: 16 / 10,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
    backgroundColor: subtleTileBg,
  },
  browserThumb: {
    width: '100%',
    height: '100%',
  },
  browserPreviewBtn: {
    width: '100%',
    height: 38,
    borderRadius: 19,
    backgroundColor: softBtnBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  browserPreviewBtnText: {
    color: C.text,
    fontSize: 13.5,
    fontWeight: '600',
  },
  headerThumb: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: C.field,
  },
  headerMeta: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  cardTitle: {
    color: C.text,
    fontSize: 13.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 6,
    backgroundColor: C.field,
  },
  badgeText: {
    color: INK.quiet,
    fontSize: 10,
    fontWeight: '600',
  },
  cardSubtitle: {
    color: INK.quiet,
    fontSize: 12,
    lineHeight: 16,
  },
  bodyText: {
    color: C.text,
    fontSize: 12.5,
    lineHeight: 18,
  },
  bullets: {
    gap: 4,
  },
  rowsWrap: {
    borderRadius: 12,
    backgroundColor: C.field,
    overflow: 'hidden',
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8.5,
  },
  listRowBorder: {
    borderTopWidth: 1,
    borderTopColor: C.line,
  },
  rowThumb: {
    width: 36,
    height: 36,
    borderRadius: 7,
    backgroundColor: C.cardRaised,
  },
  rowBody: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTitle: {
    color: C.text,
    fontSize: 12.5,
    fontWeight: '600',
  },
  rowSub: {
    color: INK.quiet,
    fontSize: 11,
    lineHeight: 15,
  },
  rowPrice: {
    color: C.blue,
    fontSize: 12,
    fontWeight: '700',
  },
  rowActionChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: C.blue,
  },
  rowActionText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '600',
  },
  btnRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
  primaryBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: C.blue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '600',
  },
  secondaryBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.field,
  },
  secondaryBtnText: {
    color: C.text,
    fontSize: 12,
    fontWeight: '600',
  },
  expandBtn: {
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  expandBtnText: {
    color: C.blue,
    fontSize: 12,
    fontWeight: '600',
  },
  pillBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: C.blue,
    alignSelf: 'center',
  },
  pillBtnText: {
    color: '#ffffff',
    fontSize: 11.5,
    fontWeight: '600',
  },
  modalRoot: {
    flex: 1,
    backgroundColor: C.bg,
  },
  inlineOverlayRoot: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 40,
    backgroundColor: C.bg,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: C.line,
    gap: 10,
  },
  modalHeaderCompact: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalIconBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalTitleCenter: {
    flex: 1,
    color: C.text,
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  modalBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: C.field,
  },
  modalBackText: {
    color: C.text,
    fontSize: 13,
    fontWeight: '600',
  },
  modalTitle: {
    flex: 1,
    color: C.text,
    fontSize: 15,
    fontWeight: '700',
  },
  docImageStage: {
    flex: 1,
    backgroundColor: '#0b0d12',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
  },
  docImageFull: {
    width: '100%',
    height: '100%',
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalWebView: {
    flex: 1,
    backgroundColor: C.bg,
  },
  inlineHtmlFrame: {
    width: '100%',
    height: 220,
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.bg,
  },
  inlineHtmlWebView: {
    flex: 1,
    width: '100%',
    backgroundColor: 'transparent',
  },
  inlineMapWrap: {
    width: '100%',
    height: 156,
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.field,
  },
  inlineMapPlaceholderWrap: {
    height: 92,
  },
  inlineMapPlaceholderBody: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingBottom: 28,
    paddingHorizontal: 14,
  },
  inlineMapPlaceholderTitle: {
    color: C.text,
    fontSize: 13.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  inlineMapImage: {
    width: '100%',
    height: '100%',
  },
  inlineMapOverlayBar: {
    position: 'absolute',
    left: 8,
    right: 8,
    bottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(15, 23, 42, 0.78)',
  },
  inlineMapOverlayText: {
    flex: 1,
    color: '#ffffff',
    fontSize: 11.5,
    fontWeight: '600',
  },
  modalFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  modalFallbackText: {
    color: INK.quiet,
    fontSize: 13,
    textAlign: 'center',
  },
  docModalBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  docModalBadgeText: {
    color: C.text,
    fontSize: 11,
    fontWeight: '700',
  },
  docModalScroll: {
    flex: 1,
    backgroundColor: C.bg,
  },
  docModalBody: {
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  docModalText: {
    color: C.text,
    fontSize: 13.5,
    lineHeight: 20.5,
  },
  docTabBar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: C.line,
    backgroundColor: C.bg,
  },
  docTabBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  docTabBtnActive: {
    backgroundColor: C.text,
    borderColor: C.text,
  },
  docTabText: {
    color: C.text2,
    fontSize: 12,
    fontWeight: '600',
  },
  docTabTextActive: {
    color: C.bg,
  },
  docSlidesList: {
    padding: 14,
    gap: 12,
  },
  docSlideCard: {
    padding: 14,
    borderRadius: 14,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.line,
    gap: 8,
  },
  docSlideHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  docSlideIndexPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: C.field,
  },
  docSlideIndexText: {
    color: C.text2,
    fontSize: 11,
    fontWeight: '700',
  },
  docSlideTitle: {
    flex: 1,
    color: C.text,
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 20,
  },
  docSlideBody: {
    color: C.text,
    fontSize: 13.5,
    lineHeight: 20,
  },
  docSlideImage: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: 10,
    backgroundColor: '#121418',
  },
  docSlideEmpty: {
    color: INK.quiet,
    fontSize: 12.5,
    fontStyle: 'italic',
  },
  docSlideNotesBox: {
    marginTop: 4,
    padding: 10,
    borderRadius: 10,
    backgroundColor: C.field,
    gap: 4,
  },
  docSlideNotesLabel: {
    color: C.text2,
    fontSize: 11,
    fontWeight: '700',
  },
  docSlideNotesText: {
    color: C.text2,
    fontSize: 12.5,
    lineHeight: 18,
  },
  docModalFooter: {
    borderTopWidth: 1,
    borderTopColor: C.line,
    backgroundColor: C.bg,
  },
  docModalFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  footerChipBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6.5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.field,
  },
  footerChipText: {
    color: C.text,
    fontSize: 12,
    fontWeight: '600',
  },
  footerPrimaryBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6.5,
    borderRadius: 999,
    backgroundColor: C.blue,
  },
  footerPrimaryText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '600',
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.72,
  },
  spaceCard: {
    borderRadius: 20,
    padding: 13,
    gap: 10,
    backgroundColor: cardSurface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
  },
  spaceBubbleCard: {
    width: '100%',
    maxWidth: 316,
    borderRadius: 22,
    borderTopLeftRadius: 8,
    overflow: 'hidden',
    backgroundColor: cardSurface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: cardBorder,
  },
  spaceBubblePreviewInset: {
    paddingHorizontal: 4,
    paddingTop: 4,
  },
  spaceBubblePreviewFrame: {
    width: '100%',
    aspectRatio: 16 / 10,
    borderRadius: 18,
    borderTopLeftRadius: 6,
    overflow: 'hidden',
    backgroundColor: subtleTileBg,
  },
  spaceBubbleFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  spaceBubbleIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    flexShrink: 0,
  },
  spaceBubbleIconImg: {
    width: '88%',
    height: '88%',
  },
  spaceBubbleMeta: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  spaceBubbleTitle: {
    color: C.text,
    fontSize: 14.5,
    fontWeight: '700',
    lineHeight: 19,
  },
  spaceBubbleSub: {
    color: C.text2,
    fontSize: 12.5,
    lineHeight: 17,
  },
  spaceHeadRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  spaceIconBox: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  spaceHeadCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  spaceTitle: {
    color: C.text,
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 20,
    flexShrink: 1,
  },
  spaceStatusBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 999,
  },
  spaceStatusText: {
    fontSize: 11,
    fontWeight: '700',
  },
  spaceDesc: {
    color: C.text2,
    fontSize: 12.5,
    lineHeight: 18,
  },
  spaceMeta: {
    color: INK.meta,
    fontSize: 11.5,
    fontWeight: '500',
  },
  spaceThumbWrap: {
    width: '100%',
    height: 156,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  spaceThumb: {
    width: '100%',
    height: '100%',
  },
  spaceFeatureList: {
    gap: 5,
    paddingHorizontal: 2,
  },
  spaceFeatureRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
  },
  spaceFeatureDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    marginTop: 6.5,
    flexShrink: 0,
  },
  spaceFeatureText: {
    flex: 1,
    color: C.text,
    fontSize: 12.5,
    lineHeight: 18,
  },
  spaceBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  spacePrimaryBtn: {
    flex: 1,
    paddingVertical: 9.5,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: C.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spacePrimaryBtnText: {
    color: INK.onPaper,
    fontSize: 13,
    fontWeight: '700',
  },
  spaceSecondaryBtn: {
    paddingVertical: 9.5,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spaceSecondaryBtnText: {
    color: C.text,
    fontSize: 13,
    fontWeight: '600',
  },
  };
});
