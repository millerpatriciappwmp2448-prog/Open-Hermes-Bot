function normalizeMuseQuotaCandidate(candidate: Record<string, any>): Record<string, any> | null {
  const sub = candidate.subscription && typeof candidate.subscription === 'object'
    ? candidate.subscription as Record<string, any>
    : candidate;
  const usage = sub.usage && typeof sub.usage === 'object' ? sub.usage as Record<string, any> : undefined;
  const tier = sub.tier && typeof sub.tier === 'object' ? sub.tier as Record<string, any> : undefined;
  const percentUsed = typeof sub.percentUsed === 'number'
    ? sub.percentUsed
    : typeof sub.percent_used === 'number'
      ? sub.percent_used
      : typeof usage?.percentUsed === 'number'
        ? usage.percentUsed
        : typeof usage?.percent_used === 'number'
          ? usage.percent_used
          : undefined;
  const usageRowLabel = sub.usageRowLabel ?? sub.usage_row_label;
  const usageRowValueLabel = sub.usageRowValueLabel ?? sub.usage_row_value_label;
  const statusSubtitle = sub.statusSubtitle ?? sub.status_subtitle;
  const topupRowLabel = sub.topupRowLabel ?? sub.topup_row_label;
  const topupRowValueLabel = sub.topupRowValueLabel ?? sub.topup_row_value_label;
  if (!tier && !usage && percentUsed == null && !usageRowValueLabel && !usageRowLabel && !statusSubtitle) {
    return null;
  }
  return {
    ...sub,
    ...(tier ? { tier } : {}),
    ...(usage || percentUsed != null ? { usage: { ...(usage || {}), ...(percentUsed != null ? { percentUsed } : {}) } } : {}),
    ...(usageRowLabel != null ? { usageRowLabel } : {}),
    ...(usageRowValueLabel != null ? { usageRowValueLabel } : {}),
    ...(statusSubtitle != null ? { statusSubtitle } : {}),
    ...(topupRowLabel != null ? { topupRowLabel } : {}),
    ...(topupRowValueLabel != null ? { topupRowValueLabel } : {}),
  };
}

export function parseMuseQuota(body: string): Record<string, any> | null {
  const rows = body.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  for (const row of rows) {
    const payload = row.replace(/^\d+:?/, '').trim();
    try {
      const value = JSON.parse(payload);
      if (!value || typeof value !== 'object') continue;
      const candidates = [
        value.subscription,
        value.result?.subscription,
        value.data?.subscription,
        value.result,
        value.data,
        value,
      ];
      for (const candidate of candidates) {
        if (!candidate || typeof candidate !== 'object') continue;
        const normalized = normalizeMuseQuotaCandidate(candidate as Record<string, any>);
        if (normalized) return normalized;
      }
    } catch { /* RSC framing can include non-JSON rows. */ }
  }
  return null;
}
