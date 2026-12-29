import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { t } from './i18n';
import { formatReplyNotificationPreview, notificationTarget, type ReplyNotification } from './replyNotifications';

export type NotificationAccess = 'allowed' | 'undetermined' | 'denied' | 'unsupported' | 'unavailable';
export const notificationsSupported = Platform.OS === 'ios' || Platform.OS === 'android';

function access(status: Notifications.NotificationPermissionsStatus): NotificationAccess {
  if (status.ios) {
    if ([Notifications.IosAuthorizationStatus.AUTHORIZED, Notifications.IosAuthorizationStatus.PROVISIONAL,
      Notifications.IosAuthorizationStatus.EPHEMERAL].includes(status.ios.status)) return 'allowed';
    return status.ios.status === Notifications.IosAuthorizationStatus.NOT_DETERMINED ? 'undetermined' : 'denied';
  }
  return status.granted ? 'allowed' : status.canAskAgain ? 'undetermined' : 'denied';
}

export async function notificationAccess(request = false): Promise<NotificationAccess> {
  if (!notificationsSupported) return 'unsupported';
  try {
    let result = await Notifications.getPermissionsAsync();
    if (request && access(result) === 'undetermined') {
      if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('replies', {
        name: t('智能体回复'), importance: Notifications.AndroidImportance.DEFAULT,
      });
      result = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } });
    }
    return access(result);
  } catch { return 'unavailable'; }
}

export function installReplyNotificationHandler(visible: (notice: ReplyNotification) => boolean) {
  if (!notificationsSupported) return () => {};
  Notifications.setNotificationHandler({ handleNotification: async notification => {
    const data = notification.request.content.data as Record<string, unknown> | undefined;
    if (data?.kind === 'hermes-test' || data?.kind === 'hermes-call-reminder') {
      return { shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false };
    }
    const notice = notificationTarget(data);
    const show = Boolean(notice && visible(notice));
    return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: false };
  } });
  return () => Notifications.setNotificationHandler(null);
}

export async function presentTestNotification() {
  return Notifications.scheduleNotificationAsync({
    identifier: `hermes-test-${Date.now()}`,
    content: {
      title: 'Hermes Bot',
      body: t('本机系统通知已就绪，收到新消息时会直接展示消息预览。'),
      sound: 'default',
      data: { kind: 'hermes-test' },
    },
    trigger: Platform.OS === 'android' ? { channelId: 'replies' } : null,
  });
}

function getIosMuseNativeModule(): Record<string, unknown> | null {
  if (Platform.OS !== 'ios') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { requireNativeModule } = require('expo-modules-core') as { requireNativeModule?: (name: string) => Record<string, unknown> };
    return typeof requireNativeModule === 'function' ? requireNativeModule('HermesMuse') : null;
  } catch {
    return null;
  }
}

function getIosCommunicationNotifier(): ((payload: Record<string, unknown>) => Promise<boolean>) | null {
  const mod = getIosMuseNativeModule();
  return typeof mod?.presentCommunicationNotification === 'function'
    ? (mod.presentCommunicationNotification as (payload: Record<string, unknown>) => Promise<boolean>)
    : null;
}

export async function beginBackgroundReplyKeepAlive(): Promise<boolean> {
  const mod = getIosMuseNativeModule();
  if (typeof mod?.beginBackgroundReplyTask !== 'function') return false;
  try {
    return Boolean(await (mod.beginBackgroundReplyTask as () => Promise<boolean>)());
  } catch {
    return false;
  }
}

export async function endBackgroundReplyKeepAlive(): Promise<void> {
  const mod = getIosMuseNativeModule();
  if (typeof mod?.endBackgroundReplyTask !== 'function') return;
  try {
    await (mod.endBackgroundReplyTask as () => Promise<void>)();
  } catch {
    // Ignore cleanup failures.
  }
}

export async function presentReplyNotification(notice: ReplyNotification) {
  const preview = formatReplyNotificationPreview(notice.preview, t('[代码]'), t('[图片]')) || t('发来一条新消息');
  const isGroup = Boolean(notice.groupId && notice.groupName && notice.groupName.trim());
  const title = isGroup ? notice.groupName!.trim() : notice.name;
  const body = isGroup ? `${notice.name}: ${preview}` : preview;
  const routingData: Record<string, string> = {
    kind: notice.kind,
    host: notice.host,
    botId: notice.botId,
    threadId: notice.threadId,
    sessionId: notice.sessionId,
    requestId: notice.requestId,
    name: notice.name,
    ...(notice.groupId ? { groupId: notice.groupId } : {}),
  };
  const identifier = JSON.stringify([notice.host, notice.botId, notice.sessionId, notice.requestId]);
  const presentNative = getIosCommunicationNotifier();
  if (presentNative) {
    const delivered = await presentNative({
      identifier,
      title,
      body: isGroup ? preview : body,
      senderId: notice.botId,
      senderName: notice.name,
      threadId: notice.threadId,
      ...(isGroup ? { groupName: notice.groupName!.trim() } : {}),
      routingData,
      avatarStyle: notice.avatar?.style || 'bloub',
      provider: notice.avatar?.provider || '',
      accountId: notice.avatar?.accountId || '',
      shape: notice.avatar?.shape || 'cercle',
      color: notice.avatar?.color || '#8b5cf6',
      imageUri: notice.avatar?.imageUri || '',
      videoUri: notice.avatar?.videoUri || '',
    }).catch(() => false);
    if (delivered === true) return identifier;
  }
  return Notifications.scheduleNotificationAsync({
    identifier,
    content: { title, body, sound: 'default', data: routingData },
    trigger: Platform.OS === 'android' ? { channelId: 'replies' } : null,
  });
}

export function listenForReplyNotification(open: (notice: ReplyNotification) => void) {
  if (!notificationsSupported) return () => {};
  const accept = (response: Notifications.NotificationResponse | null) => {
    if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const notice = notificationTarget(response.notification.request.content.data);
    if (notice) open(notice);
  };
  const subscription = Notifications.addNotificationResponseReceivedListener(accept);
  try { accept(Notifications.getLastNotificationResponse()); } catch { /* Older native modules may not have a stored response. */ }
  return () => subscription.remove();
}

export type CallReminderNotificationPayload = {
  callId: string;
  callerName: string;
  message: string;
  threadId?: string;
  botId?: string;
};

export function callReminderNotificationTarget(value: unknown): CallReminderNotificationPayload | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.kind !== 'hermes-call-reminder') return null;
  const callId = typeof row.callId === 'string' ? row.callId.trim() : '';
  const callerName = typeof row.callerName === 'string' ? row.callerName.trim() : '';
  const message = typeof row.message === 'string' ? row.message.trim() : '';
  if (!callId) return null;
  return {
    callId,
    callerName: callerName || 'Muse',
    message: message || callerName || 'Muse 来电提醒',
    ...(typeof row.threadId === 'string' && row.threadId.trim() ? { threadId: row.threadId.trim() } : {}),
    ...(typeof row.botId === 'string' && row.botId.trim() ? { botId: row.botId.trim() } : {}),
  };
}

export function listenForCallReminderNotification(open: (payload: CallReminderNotificationPayload) => void) {
  if (!notificationsSupported) return () => {};
  const accept = (response: Notifications.NotificationResponse | null) => {
    if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const payload = callReminderNotificationTarget(response.notification.request.content.data);
    if (payload) open(payload);
  };
  const subscription = Notifications.addNotificationResponseReceivedListener(accept);
  try { accept(Notifications.getLastNotificationResponse()); } catch { /* Ignore */ }
  return () => subscription.remove();
}

export async function clearReplyNotificationResponse() {
  await Notifications.clearLastNotificationResponseAsync();
}
