export function isMuseLoginNavigationAllowed(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return url.protocol === 'https:' && Boolean(url.hostname);
  } catch {
    return false;
  }
}

export function isMuseCheckpointUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  try {
    const url = new URL(rawUrl);
    return /\/checkpoints?(?:\/|$)/i.test(url.pathname) || url.searchParams.get('checkpoint') === '1';
  } catch {
    return /\/checkpoints?(?:\/|$|\?)/i.test(rawUrl);
  }
}
