const MUSE_LOGIN_HOSTS = new Set(['muse.ai', 'www.muse.ai']);
const MUSE_OAUTH_HOST = /(^|\.)(google\.com|googleusercontent\.com|gstatic\.com|googleapis\.com|apple\.com|icloud\.com|microsoft\.com|microsoftonline\.com|msauth\.net|live\.com|hcaptcha\.com)$/i;

export function isMuseLoginNavigationAllowed(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:') return false;
    return MUSE_LOGIN_HOSTS.has(url.hostname) || MUSE_OAUTH_HOST.test(url.hostname);
  } catch {
    return false;
  }
}