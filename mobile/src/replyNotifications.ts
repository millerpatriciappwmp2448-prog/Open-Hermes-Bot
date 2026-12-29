/** A local reply alert carries routing IDs, never credentials; optional preview/groupName/avatar are presentation-only. */
export type ReplyNoticeAvatar = {
  style?: 'bloub' | 'brand' | 'muse-live';
  provider?: 'cue' | 'muse';
  accountId?: string;
  shape?: string;
  color?: string;
  imageUri?: string;
  videoUri?: string;
};

export type ReplyNotice = {
  host: string; botId: string; threadId: string; sessionId: string; requestId: string; name: string;
  accountId?: string;
  groupId?: string;
  groupName?: string;
  preview?: string;
  proactive?: boolean;
  hasCallCard?: boolean;
  avatar?: ReplyNoticeAvatar;
};
export type ReplyNotification = ReplyNotice & { kind: 'hermes-reply' };
type NoticeState = { eligible?: boolean; enabled: boolean; foreground: boolean; viewingThread: string | null };

export function formatReplyNotificationPreview(
  raw?: string,
  codePlaceholder = '[代码]',
  imagePlaceholder = '[图片]',
): string {
  if (!raw || typeof raw !== 'string') return '';
  let text = raw
    .replace(/```[\s\S]*?```/g, ` ${codePlaceholder} `)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ` ${imagePlaceholder} `)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[*_~#>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  if (text.length > 110) {
    text = `${text.slice(0, 109).trimEnd()}…`;
  }
  return text;
}

export function notificationTarget(value: unknown): ReplyNotification | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.kind !== 'hermes-reply') return null;
  for (const key of ['host', 'botId', 'threadId', 'sessionId', 'requestId', 'name']) {
    if (typeof row[key] !== 'string' || !(row[key] as string).trim() || (row[key] as string).length > 2048) return null;
  }
  if (row.groupId !== undefined) {
    if (typeof row.groupId !== 'string' || !/^g-[a-zA-Z0-9-]{1,100}$/.test(row.groupId) || row.threadId !== row.groupId) return null;
  } else if (row.threadId !== `bot:${row.botId}`) return null;
  return row as ReplyNotification;
}

const replyCompletedListeners = new Set<(notice: ReplyNotice) => void>();

/** Subscribe to newly completed reply notices (used by local incoming-call triggers). */
export function onReplyCompleted(listener: (notice: ReplyNotice) => void): () => void {
  replyCompletedListeners.add(listener);
  return () => {
    replyCompletedListeners.delete(listener);
  };
}

export function createReplyNotifier(device: {
  state(notice: ReplyNotice): NoticeState;
  allowed(): Promise<boolean>;
  present(notice: ReplyNotification): Promise<unknown>;
  onUnread?: (notice: ReplyNotice) => void;
}) {
  const handled = new Set<string>();
  const skip = (notice: ReplyNotice, state = device.state(notice)) => {
    if (!state.enabled) return 'muted' as const;
    if (state.foreground) return state.viewingThread === notice.threadId ? ('viewing' as const) : ('foreground' as const);
    return null;
  };
  return {
    async complete(notice: ReplyNotice) {
      const key = JSON.stringify([notice.host, notice.botId, notice.threadId, notice.sessionId, notice.requestId]);
      if (handled.has(key)) return 'duplicate' as const;
      // Reserve before crossing the native boundary: concurrent recovery polls
      // must not notify twice. This ledger never stores conversation content.
      handled.add(key);
      if (handled.size > 512) handled.delete(handled.values().next().value!);
      for (const listener of replyCompletedListeners) {
        try {
          listener(notice);
        } catch {
          // Listener errors must never disrupt reply completion or notifications.
        }
      }
      try {
        const state = device.state(notice);
        if ((state.eligible ?? state.enabled) && !(state.foreground && state.viewingThread === notice.threadId)) {
          device.onUnread?.(notice);
        }
        const reason = skip(notice, state);
        if (reason) return reason;
        if (!await device.allowed()) return 'denied' as const;
        const changed = skip(notice);
        if (changed) return changed;
        await device.present({ ...notice, kind: 'hermes-reply' });
        return 'sent' as const;
      } catch {
        // A denied OS service can never turn a completed Hermes reply into an error.
        return 'failed' as const;
      }
    },
  };
}

export function shouldNotifyFreshIdleReply(params: {
  eventName: string;
  previewText: string;
  msgId: string;
  botId: string;
  displayText: string;
  hasArtifacts: boolean;
  eventTsMs?: number;
  existingRows: Array<{ id: string; from: string; text: string; createdAt?: number }>;
}): boolean {
  const validEvent = params.eventName === 'delta.message_done'
    || params.eventName === 'message.assistant'
    || (params.eventName === 'delta.presentation' && (params.hasArtifacts || Boolean(params.previewText)));
  if (!validEvent || (!params.previewText && !params.hasArtifacts)) return false;
  if (params.eventTsMs && Math.abs(Date.now() - params.eventTsMs) >= 5 * 60_000) return false;
  const latestTs = params.existingRows.reduce(
    (max, r) => (typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) && r.createdAt > max ? r.createdAt : max),
    0,
  );
  if (params.eventTsMs && latestTs > 0 && params.eventTsMs < latestTs - 5000) return false;
  if (params.existingRows.some(r => r.id === params.msgId)) return false;
  const last = params.existingRows[params.existingRows.length - 1];
  const norm = params.displayText.replace(/\s+/g, ' ').trim();
  if (last && last.from === params.botId && norm && last.text.replace(/\s+/g, ' ').trim() === norm && !params.hasArtifacts) return false;
  return true;
}

function normalizeTsMs(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return value < 1e12 ? value * 1000 : value;
}

/**
 * Detect a genuinely new assistant reply discovered during background/foreground
 * cloud history sync (e.g. a Muse scheduled task that ran while the user wasn't
 * viewing that chat). Never alerts on initial cold hydration when existingRows is empty.
 */
export function detectNewNativeAssistantReply(params: {
  existingRows: ReadonlyArray<{
    id: string;
    from: string;
    text: string;
    createdAt?: number;
    notice?: boolean;
    failed?: boolean;
    artifacts?: ReadonlyArray<{ kind?: string; name?: string }>;
  }>;
  mergedRows: ReadonlyArray<{
    id: string;
    from: string;
    text: string;
    createdAt?: number;
    notice?: boolean;
    failed?: boolean;
    artifacts?: ReadonlyArray<{ kind?: string; name?: string }>;
  }>;
  botId: string;
  isIgnoredText?: (text: string) => boolean;
}): { id: string; text: string; preview: string; createdAt?: number } | null {
  if (!params.existingRows.length || !params.mergedRows.length) return null;
  const existingIds = new Set(params.existingRows.map(r => r.id));
  const existingBotTexts = new Set(
    params.existingRows
      .filter(r => r.from === params.botId && !r.notice && !r.failed)
      .map(r => r.text.replace(/\s+/g, ' ').trim())
      .filter(Boolean),
  );
  const latestExistingTs = params.existingRows.reduce(
    (max, r) => Math.max(max, normalizeTsMs(r.createdAt)),
    0,
  );
  let lastKnownIndex = -1;
  for (let i = params.mergedRows.length - 1; i >= 0; i -= 1) {
    if (existingIds.has(params.mergedRows[i].id)) {
      lastKnownIndex = i;
      break;
    }
  }
  for (let i = params.mergedRows.length - 1; i >= 0; i -= 1) {
    const row = params.mergedRows[i];
    if (row.from !== params.botId || row.notice || row.failed) continue;
    if (existingIds.has(row.id)) continue;
    const norm = (row.text || '').replace(/\s+/g, ' ').trim();
    const artifacts = Array.isArray(row.artifacts) ? row.artifacts : [];
    if (!norm && !artifacts.length) continue;
    if (norm && params.isIgnoredText?.(norm)) continue;
    if (norm && existingBotTexts.has(norm) && !artifacts.length) continue;
    const rowTs = normalizeTsMs(row.createdAt);
    if (latestExistingTs > 0 && rowTs > 0 && rowTs < latestExistingTs - 2000) continue;
    if (rowTs === 0 && lastKnownIndex >= 0 && i <= lastKnownIndex) continue;
    const preview = norm
      || (artifacts.some(a => a.kind === 'image')
        ? '[图片]'
        : artifacts.some(a => a.kind === 'audio')
          ? '[语音]'
          : artifacts[0]?.name || '');
    if (!preview) continue;
    return { id: row.id, text: norm, preview, createdAt: row.createdAt };
  }
  return null;
}

type ForegroundBannerListener = (notice: ReplyNotice) => void;
const foregroundBannerListeners = new Set<ForegroundBannerListener>();
const foregroundBannerSeen = new Set<string>();

export function emitForegroundReplyBanner(notice: ReplyNotice): void {
  const key = JSON.stringify([notice.host, notice.botId, notice.threadId, notice.sessionId, notice.requestId]);
  if (foregroundBannerSeen.has(key)) return;
  foregroundBannerSeen.add(key);
  if (foregroundBannerSeen.size > 256) {
    foregroundBannerSeen.delete(foregroundBannerSeen.values().next().value!);
  }
  for (const listener of foregroundBannerListeners) {
    try {
      listener(notice);
    } catch {
      // Never let a UI banner listener break store state updates.
    }
  }
}

export function subscribeForegroundReplyBanner(listener: ForegroundBannerListener): () => void {
  foregroundBannerListeners.add(listener);
  return () => {
    foregroundBannerListeners.delete(listener);
  };
}

type ReplyAvatarBot = {
  id: string;
  shape?: string;
  color?: string;
  avatarStyle?: 'bloub' | 'brand' | 'muse-live';
  nativeBinding?: { provider?: 'cue' | 'muse'; accountId?: string };
};

export function attachReplyNotificationAvatar<T extends ReplyNotice>(
  notice: T,
  bots: readonly ReplyAvatarBot[],
  resolveMuseCached?: (accountId?: string) => { posterUri?: string; videoUri?: string } | null,
): T {
  const bot = bots.find(item => item.id === notice.botId);
  if (!bot) return notice;
  const provider = bot.nativeBinding?.provider;
  const accountId = bot.nativeBinding?.accountId;
  const style: ReplyNoticeAvatar['style'] = bot.avatarStyle
    || (provider === 'muse' ? 'muse-live' : provider === 'cue' ? 'brand' : 'bloub');
  const cachedMuse = style === 'muse-live' && accountId ? resolveMuseCached?.(accountId) : null;
  const imageUri = typeof cachedMuse?.posterUri === 'string' && cachedMuse.posterUri.trim() ? cachedMuse.posterUri.trim() : undefined;
  const videoUri = typeof cachedMuse?.videoUri === 'string' && cachedMuse.videoUri.trim() ? cachedMuse.videoUri.trim() : undefined;
  return {
    ...notice,
    avatar: {
      style,
      ...(provider ? { provider } : {}),
      ...(accountId ? { accountId } : {}),
      ...(bot.shape ? { shape: bot.shape } : {}),
      ...(bot.color ? { color: bot.color } : {}),
      ...(imageUri ? { imageUri } : {}),
      ...(videoUri ? { videoUri } : {}),
    },
  };
}
