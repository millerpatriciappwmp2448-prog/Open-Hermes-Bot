import { useEffect, useMemo, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { t } from '../i18n';
import type { createBridgeClient } from '../api';
import type { Bot, Message, Thread } from '../data';
import { buildNativeGroupSnapshotPayload } from './helpers';
import { writeNativeGroupSnapshot } from '../nativeGroupStorage';

type BridgeClientLike = ReturnType<typeof createBridgeClient>;

/**
 * Syncs phone-side mixed groups (Hermes + Muse/Cue) with the Bridge and drains
 * pending outbox posts written by Hermes agents / scheduled jobs (e.g. daily news)
 * via `list_groups` + `message_group`, without ever needing a manual room_id.
 */
export function usePhoneGroupSync({
  clientRef,
  connectionStatus,
  connectionUrl,
  appActive,
  hydrated = true,
  threads,
  bots,
  threadsRef,
  messagesRef,
  botsRef,
  viewingThreadRef,
  setMessages,
  setThreads,
}: {
  clientRef: MutableRefObject<BridgeClientLike | null>;
  connectionStatus: string;
  connectionUrl: string;
  appActive: boolean;
  hydrated?: boolean;
  threads: Thread[];
  bots: Bot[];
  threadsRef: MutableRefObject<Thread[]>;
  messagesRef: MutableRefObject<Record<string, Message[]>>;
  botsRef: MutableRefObject<Bot[]>;
  viewingThreadRef: MutableRefObject<string | null>;
  setMessages: Dispatch<SetStateAction<Record<string, Message[]>>>;
  setThreads: Dispatch<SetStateAction<Thread[]>>;
}) {
  const phoneGroupDirectory = useMemo(() => {
    return threads
      .filter(row => row.kind === 'group' && (row.localGroup || (row.nativeMembers && row.nativeMembers.length > 0)))
      .map(row => {
        const hermesNames = (row.members || []).map(id => bots.find(b => b.id === id)?.name || id);
        const nativeNames = (row.nativeMembers || []).map(m => m.name || m.accountName || m.id);
        return {
          id: row.id,
          name: row.name,
          members: [...hermesNames, ...nativeNames].filter(Boolean),
        };
      });
  }, [threads, bots]);
  const phoneGroupDirSignature = useMemo(() => JSON.stringify(phoneGroupDirectory), [phoneGroupDirectory]);

  useEffect(() => {
    const active = clientRef.current;
    if (!hydrated || connectionStatus !== 'connected' || !active?.phoneGroups) return;
    if (typeof active.phoneGroups.sync !== 'function') return;
    const parsed = JSON.parse(phoneGroupDirSignature) as Array<{ id: string; name: string; members: string[] }>;
    void active.phoneGroups.sync(parsed).catch(() => undefined);
  }, [clientRef, hydrated, connectionStatus, connectionUrl, phoneGroupDirSignature]);

  useEffect(() => {
    const active = clientRef.current;
    if (connectionStatus !== 'connected' || !appActive || !active?.phoneGroups) return;
    if (typeof active.phoneGroups.posts !== 'function' || typeof active.phoneGroups.ack !== 'function') return;
    let cancelled = false;
    const pullPosts = async () => {
      try {
        const { posts } = await active.phoneGroups!.posts();
        if (cancelled || !Array.isArray(posts) || posts.length === 0) return;
        const ackIds: string[] = [];
        const deliveredByGroup = new Map<string, typeof posts>();
        for (const post of posts) {
          if (!post?.id || !post.groupId || !post.message) continue;
          const groupThread = threadsRef.current.find(
            th => th.id === post.groupId || (th.kind === 'group' && th.name === post.groupName),
          );
          if (!groupThread) continue;
          ackIds.push(post.id);
          const list = deliveredByGroup.get(groupThread.id) || [];
          list.push(post);
          deliveredByGroup.set(groupThread.id, list);
        }
        if (deliveredByGroup.size === 0) return;
        setMessages(current => {
          const next = { ...current };
          for (const [tid, groupPosts] of deliveredByGroup.entries()) {
            const existing = next[tid] || [];
            const existingIds = new Set(existing.map(m => m.id));
            const additions: Message[] = [];
            for (const post of groupPosts) {
              const msgId = `pg:${post.id}`;
              if (existingIds.has(msgId)) continue;
              const matchedBot = botsRef.current.find(
                b => !b.nativeBinding && (b.id === post.senderId || b.name === post.senderName),
              ) || botsRef.current.find(b => !b.nativeBinding);
              additions.push({
                id: msgId,
                from: matchedBot?.id || post.senderId || 'default',
                text: post.message,
                createdAt: post.createdAt || Date.now(),
              });
            }
            if (additions.length) next[tid] = [...existing, ...additions];
          }
          messagesRef.current = next;
          return next;
        });
        setThreads(current => {
          const now = Date.now();
          const next = current.map(th => {
            const groupPosts = deliveredByGroup.get(th.id);
            if (!groupPosts || !groupPosts.length) return th;
            const latest = groupPosts[groupPosts.length - 1];
            const isOpen = viewingThreadRef.current === th.id;
            return {
              ...th,
              preview: `${latest.senderName}: ${latest.message.replace(/\s+/g, ' ').slice(0, 110)}`,
              time: t('刚刚'),
              lastActivityAt: latest.createdAt || now,
              unread: isOpen ? false : true,
              unreadCount: isOpen ? 0 : (th.unreadCount || 0) + groupPosts.length,
            };
          });
          threadsRef.current = next;
          return next;
        });
        void writeNativeGroupSnapshot(
          buildNativeGroupSnapshotPayload(threadsRef.current, messagesRef.current, botsRef.current),
        ).catch(() => undefined);
        if (ackIds.length) {
          void active.phoneGroups!.ack(ackIds).catch(() => undefined);
        }
      } catch {
        // Ignore if connected bridge predates phone-groups routes or is transiently unreachable.
      }
    };
    void pullPosts();
    const timer = setInterval(() => { void pullPosts(); }, 20_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [clientRef, connectionStatus, connectionUrl, appActive, threadsRef, messagesRef, botsRef, viewingThreadRef, setMessages, setThreads]);
}
