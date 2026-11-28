export function parseMuseQuota(body: string): Record<string, any> | null {
  const rows = body.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  for (const row of rows) {
    const payload = row.replace(/^\d+:?/, '').trim();
    try {
      const value = JSON.parse(payload);
      const candidates = [value, value?.subscription, value?.data?.subscription, value?.data];
      for (const candidate of candidates) {
        if (candidate && typeof candidate === 'object' && (candidate.tier || candidate.usage || candidate.usageRowValueLabel)) {
          return candidate.subscription || candidate;
        }
      }
    } catch { /* RSC framing can include non-JSON rows. */ }
  }
  return null;
}