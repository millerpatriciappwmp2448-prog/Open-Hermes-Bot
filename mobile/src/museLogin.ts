export function isMuseLoginNavigationAllowed(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return url.protocol === 'https:' && Boolean(url.hostname);
  } catch {
    return false;
  }
}
