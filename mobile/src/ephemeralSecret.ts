export const EPHEMERAL_SECRET_MARKER = '[EPHEMERAL_SECRET]';

export type EphemeralSecretInput = {
  label?: string;
  account?: string;
  secret: string;
  note?: string;
};

/** Mask an email, phone number, or identifier so no sensitive clue leaks in receipts. */
export function maskSecretAccount(raw: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  const atIdx = clean.indexOf('@');
  if (atIdx > 0) {
    const local = clean.slice(0, atIdx);
    const domain = clean.slice(atIdx);
    const prefix = local.slice(0, Math.min(2, local.length));
    return `${prefix}***${domain}`;
  }
  if (/^\+?\d{7,15}$/.test(clean)) {
    return `${clean.slice(0, 3)}****${clean.slice(-4)}`;
  }
  if (clean.length <= 2) return `${clean.slice(0, 1)}***`;
  if (clean.length <= 5) return `${clean.slice(0, 1)}***${clean.slice(-1)}`;
  return `${clean.slice(0, 2)}***${clean.slice(-2)}`;
}

/**
 * Build an in-memory wire payload plus a sanitized local receipt.
 * Only `receiptText` is persisted in message history and disk caches.
 */
export function buildEphemeralSecretPayload(input: EphemeralSecretInput): {
  receiptText: string;
  wireText: string;
} {
  const cleanSecret = String(input.secret || '').trim();
  if (!cleanSecret) {
    throw new Error('Secret content is required');
  }
  const cleanLabel = String(input.label || '').trim() || '安全凭证';
  const cleanAccount = String(input.account || '').trim();
  const cleanNote = String(input.note || '').trim();
  const maskedAccount = cleanAccount ? maskSecretAccount(cleanAccount) : '';

  const detailTag = maskedAccount ? `${cleanLabel} · ${maskedAccount}` : cleanLabel;
  const receiptText = `🔒 已投递阅后即焚凭证（${detailTag}）· 本地未保存明文`;

  const lines = [
    `${EPHEMERAL_SECRET_MARKER} 请仅在当前任务内存中使用以下一次性敏感凭证，严禁在回复、工具摘要、日志或记忆文件中复述任何明文密码、验证码或密钥：`,
    `类型: ${cleanLabel}`,
    ...(cleanAccount ? [`账号: ${cleanAccount}`] : []),
    `密文: ${cleanSecret}`,
    ...(cleanNote ? [`说明: ${cleanNote}`] : []),
  ];
  return { receiptText, wireText: lines.join('\n') };
}

/** Redact `[EPHEMERAL_SECRET]` messages synced back from cloud history so plaintext never hits screen or cache. */
export function redactEphemeralSecretText(text: string): string {
  const raw = String(text || '');
  const trimmed = raw.trimStart();
  if (!trimmed.startsWith(EPHEMERAL_SECRET_MARKER)) return raw;
  let label = '';
  let maskedAccount = '';
  for (const line of trimmed.split(/\r?\n/)) {
    const typeMatch = /^(?:类型|Type)\s*[:：]\s*(.+)$/i.exec(line.trim());
    if (typeMatch?.[1] && !label) {
      label = typeMatch[1].trim().slice(0, 32);
      continue;
    }
    const accMatch = /^(?:账号|Account)\s*[:：]\s*(.+)$/i.exec(line.trim());
    if (accMatch?.[1] && !maskedAccount) {
      maskedAccount = maskSecretAccount(accMatch[1].trim());
    }
  }
  const tag = [label, maskedAccount].filter(Boolean).join(' · ');
  return tag
    ? `🔒 已投递阅后即焚凭证（${tag}）· 本地未保存明文`
    : '🔒 已投递阅后即焚凭证 · 本地未保存明文';
}
