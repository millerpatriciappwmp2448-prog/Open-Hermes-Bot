export type NativeGroupReply = { name: string; text: string };
export type GroupMembers = { members?: string[]; nativeMembers?: { id: string }[]; memberSessions?: Record<string, string> };

export function withUpdatedGroupMemberBinding<T extends GroupMembers & { nativeMembers?: import('./nativeAgents').NativeBinding[] }>(group: T, binding: import('./nativeAgents').NativeBinding): T {
  if (!group.nativeMembers?.some(member => member.id === binding.id)) return group;
  return { ...group, nativeMembers: group.nativeMembers.map(member => member.id === binding.id ? binding : member) };
}

export function withoutGroupMember<T extends GroupMembers>(group: T, memberId: string): T {
  const members = (group.members || []).filter(id => id !== memberId);
  const nativeMembers = (group.nativeMembers || []).filter(member => member.id !== memberId);
  const memberSessions = Object.fromEntries(Object.entries(group.memberSessions || {}).filter(([id]) => id !== memberId));
  return { ...group, members, nativeMembers, memberSessions };
}

export function groupHasEnoughMembers(group: GroupMembers): boolean {
  return (group.members?.length || 0) + (group.nativeMembers?.length || 0) >= 2;
}

export function buildNativeGroupPrompt(groupName: string, agentName: string, userMessage: string, priorReplies: NativeGroupReply[]): string {
  const shared = priorReplies
    .filter(reply => reply.text.trim())
    .map(reply => `【${reply.name}】\n${reply.text.trim()}`)
    .join('\n\n');
  return `你是协作群「${groupName}」中的智能体「${agentName}」。只处理当前轮次，不读取其他成员私聊历史。请结合群内此前公开回复补充、纠正或推进讨论；若没有必要，不要重复。\n\n用户消息：\n${userMessage.trim()}${shared ? `\n\n群内此前智能体公开回复：\n${shared}` : ''}`;
}