import { localeTag, t } from './i18n';

export function normalizeEpochSec(epoch?: number): number {
  if (!epoch || !Number.isFinite(epoch) || epoch <= 0) return 0;
  return epoch > 1e11 ? Math.floor(epoch / 1000) : Math.floor(epoch);
}

export function relativeTime(epoch?: number, nowSec?: number): string {
  const clean = normalizeEpochSec(epoch);
  if (!clean) return '';
  const now = nowSec && Number.isFinite(nowSec) ? nowSec : Math.floor(Date.now() / 1000);
  const seconds = Math.max(0, now - clean);
  if (seconds < 60) return t("刚刚");
  if (seconds < 3600) return t("{0}分钟前", {"0": Math.floor(seconds / 60)});
  if (seconds < 86400) return t("{0}小时前", {"0": Math.floor(seconds / 3600)});
  const date = new Date(clean * 1000);
  if (seconds < 7 * 86400) {
    return [t("周日"), t("周一"), t("周二"), t("周三"), t("周四"), t("周五"), t("周六")][date.getDay()];
  }
  return date.toLocaleDateString(localeTag(), { month: 'short', day: 'numeric' });
}
