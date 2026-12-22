import { Linking, Platform } from 'react-native';
import { museNative } from './museNative';

/**
 * X / Telegram-style 3-tier smart link router for iOS 17:
 *
 * 1. `external` (UIApplication / Linking.openURL):
 *    - Non-HTTP custom app schemes (`tel:`, `mailto:`, `sms:`, `maps:`, `tg:`, `weixin:`, `alipay:`, `itms-apps:`, etc.)
 *    - Universal Links to major native iOS apps (X/Twitter, Telegram, YouTube, Apple Maps, App Store, TestFlight,
 *      Instagram, WhatsApp, Spotify, GitHub mobile deep links are optional — keep GitHub in Safari sheet for reading,
 *      while opening native media/social/maps/store apps directly via system Universal Links!)
 *    - Direct file downloads / installers (`.ipa`, `.apk`, `.dmg`, `.zip`, `.pdf` download endpoints)
 *
 * 2. `in_app_safari` (Native `SFSafariViewController` sheet — X & Telegram's exact default):
 *    - Regular http/https articles, news, docs, Muse Feed sources, Muse Space web links
 *    - Google / Apple / Microsoft / GitHub / Slack / Notion OAuth pages when NOT carrying an isolated Muse WKWebView cookie,
 *      because Google explicitly blocks `WKWebView` with `403 disallowed_useragent`, whereas `SFSafariViewController`
 *      shares Safari cookies, iCloud Keychain & Face ID Passkeys AND returns cleanly to our app on Done/callback!
 *
 * 3. `muse_webview` (Account-isolated `MuseAccountWebView` inside `MuseConnectorAuthOverlay`):
 *    - `muse.ai` / `agent.meta.ai` URLs and Muse connector flows that REQUIRE the per-account isolated Muse cookie jar
 *      and must inspect the post-OAuth return callback back to `muse.ai`.
 *    - Even inside `MuseConnectorAuthOverlay`, if navigation hits a Google/Apple/Passkey OAuth host that blocks WKWebView,
 *      we automatically surface or hand off to `SFSafariViewController` (`presentSafariAuth`) and poll `verifyConnectedLoop()`
 *      immediately when the Safari sheet closes!
 */

export type UrlOpenTarget = 'external' | 'in_app_safari' | 'muse_webview';

export type SmartUrlClassification = {
  target: UrlOpenTarget;
  resolvedUrl: string;
  reason: string;
};

/** Hosts whose iOS Universal Links should hand off directly to native apps (just like X & Telegram). */
const EXTERNAL_UNIVERSAL_LINK_HOSTS: ReadonlyArray<RegExp> = [
  /(?:^|\.)maps\.apple\.com$/i,
  /(?:^|\.)apps\.apple\.com$/i,
  /(?:^|\.)itunes\.apple\.com$/i,
  /(?:^|\.)testflight\.apple\.com$/i,
  /(?:^|\.)t\.me$/i,
  /(?:^|\.)telegram\.me$/i,
  /(?:^|\.)wa\.me$/i,
  /(?:^|\.)api\.whatsapp\.com$/i,
  /(?:^|\.)x\.com$/i,
  /(?:^|\.)twitter\.com$/i,
  /(?:^|\.)youtube\.com$/i,
  /(?:^|\.)youtu\.be$/i,
  /(?:^|\.)instagram\.com$/i,
  /(?:^|\.)threads\.net$/i,
  /(?:^|\.)open\.spotify\.com$/i,
  /(?:^|\.)discord\.gg$/i,
  /(?:^|\.)weixin\.qq\.com$/i,
  /(?:^|\.)b23\.tv$/i,
  /(?:^|\.)bilibili\.com$/i,
  /(?:^|\.)xiaohongshu\.com$/i,
  /(?:^|\.)xhslink\.com$/i,
];

/** OAuth / Identity providers that strictly block embedded WKWebView (`disallowed_useragent`) or need Passkey/Safari cookies. */
const WKWEBVIEW_BLOCKED_OAUTH_HOSTS: ReadonlyArray<RegExp> = [
  /(?:^|\.)accounts\.google\.com$/i,
  /(?:^|\.)appleid\.apple\.com$/i,
  /(?:^|\.)login\.microsoftonline\.com$/i,
  /(?:^|\.)login\.live\.com$/i,
  /(?:^|\.)account\.live\.com$/i,
];

/** Payment / checkout hosts that should use real Safari / Apple Pay instead of an embedded WKWebView. */
const PAYMENT_CHECKOUT_HOSTS: ReadonlyArray<RegExp> = [
  /(?:^|\.)checkout\.stripe\.com$/i,
  /(?:^|\.)pay\.stripe\.com$/i,
  /(?:^|\.)paypal\.com$/i,
  /(?:^|\.)alipay\.com$/i,
];

/** Unwrap Meta/Muse redirect shims (`https://l.meta.ai/?u=<encoded>`) so Universal Links & Safari open the real target cleanly. */
export function unwrapLinkShim(rawUrl: string): string {
  const clean = String(rawUrl || '').trim();
  if (!clean) return '';
  try {
    const parsed = new URL(clean);
    const host = parsed.hostname.toLowerCase();
    if (host === 'l.meta.ai' || host === 'l.facebook.com' || host === 'lm.facebook.com' || host === 'l.instagram.com') {
      const inner = parsed.searchParams.get('u');
      if (inner && /^https?:\/\//i.test(inner)) {
        return inner;
      }
    }
  } catch {
    // Keep original URL if parsing fails.
  }
  return clean;
}

export function isWkWebViewBlockedOAuthUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(unwrapLinkShim(rawUrl));
    const host = parsed.hostname.toLowerCase();
    return WKWEBVIEW_BLOCKED_OAUTH_HOSTS.some(re => re.test(host));
  } catch {
    return false;
  }
}

export function isMuseSessionHost(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return host === 'muse.ai' || host.endsWith('.muse.ai') || host === 'agent.meta.ai' || host.endsWith('.agent.meta.ai');
  } catch {
    return false;
  }
}

export function classifySmartUrl(
  rawUrl: string,
  opts?: {
    hasMuseAccount?: boolean;
    preferExternal?: boolean;
    preferInAppSafari?: boolean;
    isOAuthFlow?: boolean;
  },
): SmartUrlClassification {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { target: 'external', resolvedUrl: '', reason: 'empty' };
  }

  // Relative path on Muse
  if (trimmed.startsWith('/')) {
    const resolved = `https://muse.ai${trimmed}`;
    return {
      target: opts?.hasMuseAccount && !opts?.preferExternal ? 'muse_webview' : 'in_app_safari',
      resolvedUrl: resolved,
      reason: 'muse_relative_path',
    };
  }

  // Non-HTTP(S) schemes ALWAYS hand off to iOS system apps (tel:, mailto:, maps:, tg:, weixin:, app schemes)
  if (!/^https?:\/\//i.test(trimmed)) {
    return { target: 'external', resolvedUrl: trimmed, reason: 'non_http_scheme' };
  }

  const resolvedUrl = unwrapLinkShim(trimmed);

  if (opts?.preferExternal) {
    return { target: 'external', resolvedUrl, reason: 'explicit_external' };
  }

  let parsed: URL;
  try {
    parsed = new URL(resolvedUrl);
  } catch {
    return { target: 'external', resolvedUrl, reason: 'unparseable' };
  }

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();

  // Direct binary / archive download links belong in Safari's download manager
  if (/\.(?:ipa|apk|dmg|pkg|exe|msi|zip|tar\.gz|tgz|7z|rar|mobileconfig|ics)$/i.test(pathname)) {
    return { target: 'external', resolvedUrl, reason: 'downloadable_file' };
  }

  // Payment / Apple Pay checkouts should open in real Safari (or SFSafariViewController)
  if (PAYMENT_CHECKOUT_HOSTS.some(re => re.test(host))) {
    return { target: 'external', resolvedUrl, reason: 'payment_checkout' };
  }

  // Google / Apple / Microsoft OAuth: use SFSafariViewController (blocks WKWebView 403, shares Safari cookies & returns to app)
  if (WKWEBVIEW_BLOCKED_OAUTH_HOSTS.some(re => re.test(host))) {
    return { target: 'in_app_safari', resolvedUrl, reason: 'oauth_safari_required' };
  }

  // Muse-authenticated pages & connector setup URLs use account-isolated WKWebView when a Muse account is bound
  if (isMuseSessionHost(resolvedUrl) && opts?.hasMuseAccount && !opts?.preferInAppSafari) {
    return { target: 'muse_webview', resolvedUrl, reason: 'muse_authenticated_session' };
  }

  // Known native iOS Universal Link apps (X, Telegram, YouTube, Maps, App Store, Instagram, etc.)
  if (!opts?.isOAuthFlow && !opts?.preferInAppSafari && EXTERNAL_UNIVERSAL_LINK_HOSTS.some(re => re.test(host))) {
    return { target: 'external', resolvedUrl, reason: 'native_universal_link' };
  }

  // Default (exact X & Telegram iOS UX): open in native in-app SFSafariViewController sheet!
  return { target: 'in_app_safari', resolvedUrl, reason: 'default_in_app_safari' };
}

/**
 * Open a URL with X/Telegram-grade routing:
 * - Native Universal Links / custom schemes / downloads / checkouts -> `Linking.openURL`
 * - Regular web links, news articles, docs, Google/Apple OAuth -> native `SFSafariViewController` sheet (`museNative.presentSafariAuth`)
 *   with seamless fallback to `Linking.openURL` outside iOS.
 * - Muse authenticated URLs (when `onOpenMuseWebView` is provided) -> account-isolated `MuseConnectorAuthOverlay`.
 */
export async function openSmartUrl(
  rawUrl: string,
  opts?: {
    hasMuseAccount?: boolean;
    preferExternal?: boolean;
    preferInAppSafari?: boolean;
    isOAuthFlow?: boolean;
    onOpenMuseWebView?: (resolvedUrl: string) => void;
    onSafariDismissed?: () => void;
  },
): Promise<SmartUrlClassification> {
  const decision = classifySmartUrl(rawUrl, opts);
  if (!decision.resolvedUrl) return decision;

  if (decision.target === 'muse_webview' && opts?.onOpenMuseWebView) {
    opts.onOpenMuseWebView(decision.resolvedUrl);
    return decision;
  }

  if (
    decision.target === 'in_app_safari'
    && Platform.OS === 'ios'
    && typeof museNative.presentSafariAuth === 'function'
  ) {
    try {
      await museNative.presentSafariAuth(decision.resolvedUrl);
      opts?.onSafariDismissed?.();
      return decision;
    } catch {
      // Fall through to system browser if SFSafariViewController presentation fails.
    }
  }

  await Linking.openURL(decision.resolvedUrl).catch(() => undefined);
  return decision;
}
