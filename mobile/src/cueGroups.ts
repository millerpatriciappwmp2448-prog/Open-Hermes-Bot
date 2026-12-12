export type CueGroupMember = { id: string; name: string; sessionId: string };
export type CueGroup = { id: string; name: string; members: CueGroupMember[]; createdAt: number };
export type CueGroupMessage = { id: string; groupId: string; memberId: string; memberName: string; role: 'user' | 'bot'; text: string; createdAt: number; streaming?: boolean };

export function createCueRoundTracker() {
  const pending = new Map<string, { prompt: string; echoed: boolean; expires: number }>();
  return {
    expect(sessionId: string, prompt: string) { pending.set(sessionId, { prompt, echoed: false, expires: Date.now() + 120000 }); },
    forget(sessionId: string) { pending.delete(sessionId); },
    clear() { pending.clear(); },
    accept(event: CueSocketEvent) {
      const turn = pending.get(event.sessionId);
      if (!turn) return false;
      if (Date.now() >= turn.expires) { pending.delete(event.sessionId); return false; }
      if (event.kind === 'user-message') {
        if (event.text === turn.prompt) turn.echoed = true;
        else if (turn.echoed) pending.delete(event.sessionId);
        return false;
      }
      if (!turn.echoed) return false;
      // A status update is not a response boundary: Cue can emit `completed`
      // before the final chat event. Only an explicit stop closes a round
      // without a message; a final message always closes it itself.
      if (event.kind === 'message' || (event.kind === 'status' && event.status.toLowerCase() === 'stopped')) pending.delete(event.sessionId);
      return true;
    },
  };
}

export async function dispatchCueGroupMessage(
  group: CueGroup,
  text: string,
  send: (sessionId: string, message: string) => Promise<void>,
): Promise<{ message: CueGroupMessage; failures: string[] }> {
  const message: CueGroupMessage = {
    id: `cue-group-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
    groupId: group.id,
    memberId: 'owner',
    memberName: '你',
    role: 'user',
    text: text.trim(),
    createdAt: Date.now(),
  };
  const deliveries = await Promise.allSettled(group.members.map(member => send(
    member.sessionId,
    `你是原生会话中的智能体「${member.name}」，正在参与协作群「${group.name}」。请直接完成用户任务；不要声称看过其他成员的回答。\n群消息编号：${message.id}\n\n用户消息：\n${message.text}`,
  )));
  return {
    message,
    failures: deliveries.flatMap((delivery, index) => delivery.status === 'rejected'
      ? [`${group.members[index]?.name || 'Cue Agent'}: ${delivery.reason instanceof Error ? delivery.reason.message : String(delivery.reason)}`]
      : []),
  };
}
import type { CueSocketEvent } from './cueAdapter';
