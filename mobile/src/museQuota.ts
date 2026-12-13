function normalizeMuseQuotaCandidate(candidate: Record<string, any>): Record<string, any> | null {
  const sub = candidate.subscription && typeof candidate.subscription === 'object'
    ? candidate.subscription as Record<string, any>
    : candidate;
  const usage = sub.usage && typeof sub.usage === 'object' ? sub.usage as Record<string, any> : undefined;
  const tier = sub.tier && typeof sub.tier === 'object' ? sub.tier as Record<string, any> : undefined;
  const rawPercentUsed = typeof sub.percentUsed === 'number'
    ? sub.percentUsed
    : typeof sub.percent_used === 'number'
      ? sub.percent_used
      : typeof usage?.percentUsed === 'number'
        ? usage.percentUsed
        : typeof usage?.percent_used === 'number'
          ? usage.percent_used
          : undefined;
  const percentUsed = typeof rawPercentUsed === 'number' && Number.isFinite(rawPercentUsed)
    ? rawPercentUsed
    : undefined;
  const remainingPercent = percentUsed != null
    ? Math.max(0, Math.min(100, Math.round(100 - percentUsed)))
    : undefined;
  const usageRowLabel = sub.usageRowLabel ?? sub.usage_row_label;
  const usageRowValueLabel = sub.usageRowValueLabel ?? sub.usage_row_value_label;
  const statusSubtitle = sub.statusSubtitle ?? sub.status_subtitle;
  const topupRowLabel = sub.topupRowLabel ?? sub.topup_row_label;
  const topupRowValueLabel = sub.topupRowValueLabel ?? sub.topup_row_value_label;
  if (!tier && !usage && percentUsed == null && !usageRowValueLabel && !usageRowLabel && !statusSubtitle && !topupRowValueLabel) {
    return null;
  }
  const normalizedLabel = typeof usageRowLabel === 'string' && usageRowLabel.trim()
    ? usageRowLabel.trim()
    : typeof tier?.name === 'string' && tier.name.trim()
      ? tier.name.trim()
      : undefined;
  const normalizedValueLabel = typeof usageRowValueLabel === 'string' && usageRowValueLabel.trim()
    ? usageRowValueLabel.trim()
    : undefined;
  const normalizedDetail = typeof statusSubtitle === 'string' && statusSubtitle.trim()
    ? statusSubtitle.trim()
    : undefined;
  const normalizedTopupLabel = typeof topupRowValueLabel === 'string' && topupRowValueLabel.trim()
    ? topupRowValueLabel.trim()
    : undefined;
  return {
    ...sub,
    ...(tier ? { tier } : {}),
    ...(usage || percentUsed != null ? { usage: { ...(usage || {}), ...(percentUsed != null ? { percentUsed } : {}) } } : {}),
    ...(usageRowLabel != null ? { usageRowLabel } : {}),
    ...(usageRowValueLabel != null ? { usageRowValueLabel } : {}),
    ...(statusSubtitle != null ? { statusSubtitle } : {}),
    ...(topupRowLabel != null ? { topupRowLabel } : {}),
    ...(topupRowValueLabel != null ? { topupRowValueLabel } : {}),
    ...(percentUsed != null ? { usedPercent: percentUsed, remainingPercent } : {}),
    ...(normalizedLabel != null ? { label: normalizedLabel } : {}),
    ...(normalizedValueLabel != null ? { valueLabel: normalizedValueLabel } : {}),
    ...(normalizedDetail != null ? { detail: normalizedDetail } : {}),
    ...(normalizedTopupLabel != null ? { topupLabel: normalizedTopupLabel } : {}),
  };
}

export function parseMuseQuota(body: string): Record<string, any> | null {
  const rows = body.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  for (const row of rows) {
    const payload = row.replace(/^[0-9a-f]+:?/i, '').trim();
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
