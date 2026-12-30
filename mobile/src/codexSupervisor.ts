import { codexHiveSession, type HiveAgentSessionRef } from './agentHiveContract';

export type CodexChat = {
  id: string;
  kind?: string;
  hostId?: string;
  title: string;
  status?: { type: string; activeFlags?: string[] };
  cwd?: string;
  project?: string;
  messages?: CodexChatMessage[];
  summary?: string;
  projectId?: string | null;
  updatedAt?: number;
  pinnedIndex?: number | null;
  isUnread?: boolean;
  agentId?: string;
  readOnly?: boolean;
  running?: boolean;
  doing?: string;
};

/** Resolve legacy and explicit Workgroup member IDs through one session DTO. */
export function codexGroupMember(id: string, title: string): HiveAgentSessionRef | null {
  if (id === 'codex') return null; // legacy alias has no stable session ID
  const sessionId = id.startsWith('codex:') ? id.slice('codex:'.length) : id;
  return /^[a-zA-Z0-9_-]{1,160}$/.test(sessionId) ? codexHiveSession({ id: sessionId, title }) : null;
}

export type CodexFileChange = {
  path: string;
  kind: 'add' | 'update' | 'delete' | 'rename';
  added: number;
  removed: number;
  diff: string;
};

export type CodexToolStep = {
  type: 'command' | 'mcp';
  name: string;
  status: string;
  exitCode: number | null;
};

export type CodexChatMessage = {
  role: string;
  phase?: 'final' | 'progress' | 'prompt';
  content: string;
  fileChanges?: CodexFileChange[];
  tools?: CodexToolStep[];
};

export type CodexMessagesResponse = {
  messages: CodexChatMessage[];
  status: string;
  turnStatus: string | null;
  fileChanges?: CodexFileChange[];
  tools?: CodexToolStep[];
  hostName?: string;
  title?: string;
  cwd?: string;
  agentId?: string;
  readOnly?: boolean;
  running?: boolean;
  doing?: string;
};

export type HostAgentInfo = {
  agentId: string;
  displayName: string;
  hostId: string;
  online: boolean;
  readOnly: boolean;
  sessionCount?: number;
  runningCount?: number;
  desktopConnected?: boolean;
  models?: string[];
  activeModel?: string;
  note?: string;
  capabilities: string[];
};

export type HiveRunningSession = {
  id: string;
  agentId: string;
  title: string;
  cwd?: string;
  project?: string;
  doing?: string;
  updatedAt?: number;
  jobId?: string;
  source?: 'job' | 'room' | 'desktop' | 'disk';
};

export type HiveRunningResponse = {
  hostName: string;
  running: HiveRunningSession[];
  counts: Record<string, number>;
  desktop?: {
    codexPipe?: boolean;
    antigravityService?: boolean;
  };
};

export type HostAgentsResponse = {
  hostName: string;
  agents: HostAgentInfo[];
};

export type HivePermissionMode = 'default' | 'autoEdit' | 'ask' | 'fullAuto' | 'plan';

export type HiveReasoningEffort = 'low' | 'medium' | 'high' | 'xhigh';

export type HiveWorkspaceEntry = {
  name: string;
  relPath: string;
  isDir: boolean;
  size: number;
  mtime: number;
};

export type HiveArtifactKind = 'ipa' | 'deb' | 'dylib' | 'zip' | 'pdf' | 'doc' | 'image' | 'media' | 'file';

export type HiveArtifactDeliveryPolicy = 'off' | 'inbox' | 'notify';

export type HiveArtifactItem = {
  id: string;
  name: string;
  kind: HiveArtifactKind;
  project: string;
  agentId: string;
  source: string;
  cwd?: string;
  repo?: string;
  runId?: string;
  commitSha?: string;
  note?: string;
  size: number;
  sha256?: string;
  deliver: boolean;
  installedAt: number | null;
  createdAt: number;
  expiresAt: number | null;
};

export type HiveArtifactsListResponse = {
  hostName: string;
  items: HiveArtifactItem[];
  policies: Record<string, HiveArtifactDeliveryPolicy>;
  stagingBytes: number;
  pendingDeliverCount: number;
};

export type HiveArtifactTicketResponse = {
  ticket: string;
  artifactId: string;
  fileName: string;
  kind: HiveArtifactKind;
  size: number;
  expiresAt: number;
  path: string;
  downloadUrl: string;
};

export type HiveGithubRunArtifact = {
  id: number;
  name: string;
  size: number;
  archiveDownloadUrl: string;
  createdAt: string;
  expiresAt: string;
};

export type HiveGithubRunSummary = {
  id: number;
  name: string;
  displayTitle: string;
  conclusion: string;
  branch: string;
  commitSha: string;
  createdAt: string;
  updatedAt: string;
  htmlUrl: string;
  deliverTagDetected: boolean;
  artifacts: HiveGithubRunArtifact[];
};

export type HiveFileReadResult = {
  cwd: string;
  relPath: string;
  name: string;
  size: number;
  truncated: boolean;
  content: string;
};

export type HiveWorkspace = {
  id: string;
  name: string;
  path: string;
  count: number;
  isDefault?: boolean;
  custom?: boolean;
};

export type HiveRoomMember = {
  seatId: string;
  agentId: string;
  label: string;
  sessionId: string;
  sessionTitle?: string;
  model?: string;
  reasoningEffort?: HiveReasoningEffort | '';
  workspaceCwd?: string;
  permissionMode?: HivePermissionMode;
  role: string;
  status: 'idle' | 'working' | 'waiting' | 'done' | 'error';
  doing?: string;
  liveText?: string;
  queuedCount?: number;
  lastError?: string;
};

export type HiveRoomTask = {
  id: string;
  title: string;
  details?: string;
  assigneeSeatId: string;
  assigneeLabel: string;
  status: 'open' | 'doing' | 'done' | 'failed';
  result?: string;
  madeFiles?: string[];
  notes?: string[];
  startedAt?: number;
  finishedAt?: number;
  createdAt: number;
  updatedAt: number;
};

export type HiveRoomAsk = {
  id: string;
  seatId: string;
  agentId: string;
  agentLabel: string;
  kind: 'permission' | 'question';
  title: string;
  detail: string;
  taskId?: string;
  createdAt: number;
};

export type SecondLookResult = {
  hostName: string;
  selfAgent: string;
  focus: string;
  reviews: Array<{
    agentId: string;
    displayName: string;
    ok: boolean;
    opinion: string;
  }>;
};

export type HiveRoomAttachment = {
  name: string;
  mime?: string;
  path?: string;
  summary?: string;
};

export type HiveRoomMessage = {
  id: string;
  senderType: 'user' | 'agent' | 'system';
  senderSeatId?: string;
  senderName: string;
  replyToName?: string;
  agentId?: string;
  toSeatIds?: string[];
  text: string;
  attachments?: HiveRoomAttachment[];
  fileChanges?: CodexFileChange[];
  createdAt: number;
};

export type DesktopHiveRoom = {
  id: string;
  title: string;
  mode: 'collaborate' | 'each';
  cwd?: string;
  paused?: boolean;
  leaderSeatId?: string;
  finalReviewedCount?: number;
  members: HiveRoomMember[];
  tasks: HiveRoomTask[];
  pendingAsks?: HiveRoomAsk[];
  messages: HiveRoomMessage[];
  createdAt: number;
  updatedAt: number;
};

export type DesktopHiveRoomSummary = {
  id: string;
  title: string;
  mode: 'collaborate' | 'each';
  cwd?: string;
  paused?: boolean;
  leaderSeatId?: string;
  members: HiveRoomMember[];
  taskCount: number;
  doneTaskCount: number;
  pendingAskCount?: number;
  messageCount: number;
  lastMessage: string;
  createdAt: number;
  updatedAt: number;
};

export type CreateDesktopHiveRoomInput = {
  title?: string;
  mode: 'collaborate' | 'each';
  cwd?: string;
  leaderIndex?: number;
  members: Array<{
    agentId: string;
    sessionId?: string;
    sessionTitle?: string;
    label?: string;
    role?: string;
    model?: string;
    permissionMode?: HivePermissionMode;
  }>;
  goal?: string;
};

/** Remove Codex/Claude/Hive internal markers and normalize local file links before rendering Markdown on mobile. */
export function cleanCodexDisplayText(text: string): string {
  let cleaned = (text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\s*:codex-annotation\{[^}]*\}/g, '')
    .replace(/^\s*\[hive-task:[a-zA-Z0-9_-]{1,160}\]\s*\n?/, '')
    .replace(/\s*\[hermes-supervisor:[a-f0-9-]{36}\]\s*/g, ' ')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, '')
    .replace(/<local-command-caveat>[\s\S]*?<\/local-command-caveat>/gi, '')
    .replace(/<environment_context>[\s\S]*?<\/environment_context>/gi, '')
    .replace(/<INSTRUCTIONS>[\s\S]*?<\/INSTRUCTIONS>/gi, '')
    .replace(/<turn_aborted>[\s\S]*?<\/turn_aborted>/gi, '')
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '')
    .replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/gi, '')
    .replace(/<\/?USER_REQUEST>/gi, '')
    // Render desktop local file markdown citations like [file.ts](/D:/AI Projects/.../file.ts#L10) as clean inline code.
    .replace(/\[([^\]\n]+)\]\((?:file:\/\/\/|[a-zA-Z]:[\\/]|\/(?:[a-zA-Z]:\/|Users\/|home\/|var\/|tmp\/|opt\/))[^)\n]+\)/g, '`$1`')
    .trim();

  // When inspecting a room member's own transcript, distill the Hive room wrapper down to the actual instruction.
  const roomTitleMatch = cleaned.match(/^\[\u8702\u5de2\u7fa4\u300c([^\u300d]+)\u300d/);
  if (roomTitleMatch) {
    const tag = `[${roomTitleMatch[1]}] `;
    const markerPatterns = [
      /\u6700\u65b0\u6307\u4ee4\uff08[^\n]*\uff09\uff1a\n/,
      /\u8bf7\u72ec\u7acb\u5b8c\u6210\u4ee5\u4e0b\u8bf7\u6c42[^\n]*\uff1a\n\n/,
      /\u6240\u6709\u5206\u5de5\u5b50\u4efb\u52a1\u5df2\u7ecf\u5168\u90e8\u5b8c\u6210[^\n]*\uff1a\n/,
    ];
    for (const pattern of markerPatterns) {
      const m = pattern.exec(cleaned);
      if (m) {
        const inner = cleaned.slice(m.index + m[0].length).trim();
        if (inner) {
          cleaned = `${tag}${inner}`;
          break;
        }
      }
    }
  }

  return cleaned.replace(/\n{3,}/g, '\n\n').trim();
}

/** Short human-readable path for modified file rows (e.g. mobile/src/App.tsx). */
export function shortFilePath(filePath: string): string {
  const clean = (filePath || '').trim();
  if (!clean) return '';
  const parts = clean.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 3) return clean;
  return `…/${parts.slice(-3).join('/')}`;
}

export type CodexProject = { id: string; name: string; kind?: 'pinned' | 'project' | 'standalone'; chats: CodexChat[] };

export type CodexSidebar = {
  threads: CodexChat[];
  sections: { id: string; name: string; items: string[] }[];
  projects: { id: string; label: string; path: string }[];
  sorting?: { chats?: string; projects?: string };
  nextCursor?: string | null;
  historyUnavailable?: boolean;
};

/** Refresh replaces the list; older pages must not overwrite live metadata. */
export function mergeCodexSidebar(current: CodexSidebar | null, page: CodexSidebar, append = false): CodexSidebar {
  if (!current || !append) return page;
  const threads = new Map<string, CodexChat>();
  for (const row of [...current.threads, ...page.threads]) {
    if (!threads.has(row.id)) threads.set(row.id, row);
  }
  const sections = new Map(current.sections.map(section => [section.id, section]));
  for (const section of page.sections) {
    const existing = sections.get(section.id);
    sections.set(section.id, existing ? { ...existing, ...section, items: [...new Set([...existing.items, ...section.items])] } : section);
  }
  const projects = new Map(current.projects.map(project => [project.id, project]));
  for (const project of page.projects) projects.set(project.id, project);
  return { ...current, ...page, threads: [...threads.values()], sections: [...sections.values()], projects: [...projects.values()], nextCursor: page.nextCursor };
}

/** Keep project IDs separate from labels; a cwd alone does not imply membership. */
export function orderCodexSidebar(sidebar: CodexSidebar): CodexProject[] {
  const byId = new Map(sidebar.threads.map(thread => [thread.id, thread]));
  const pinned = sidebar.threads.filter(thread => thread.pinnedIndex !== null && thread.pinnedIndex !== undefined)
    .sort((a, b) => (a.pinnedIndex || 0) - (b.pinnedIndex || 0));
  const projects = new Map(sidebar.projects.map(project => [project.id, project]));
  const taskSection = sidebar.sections.find(section => section.name.toLowerCase() === 'tasks' || section.id === 'chats');
  const groups: CodexProject[] = [];
  if (pinned.length) groups.push({ id: 'pinned', kind: 'pinned', name: '置顶', chats: pinned });
  const seen = new Set<string>(pinned.map(thread => thread.id));
  const projectIds = new Set([
    ...sidebar.sections.flatMap(section => section.items).filter(key => key.startsWith('codex:project:')).map(key => key.slice('codex:project:'.length)),
    ...sidebar.projects.map(project => project.id),
    ...sidebar.threads.flatMap(thread => thread.projectId ? [thread.projectId] : []),
  ]);
  const sort = (chats: CodexChat[]) => sidebar.sorting?.chats === 'manual' ? chats :
    chats.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  for (const id of projectIds) {
    const project = projects.get(id);
    const chats = sort(sidebar.threads.filter(thread => thread.projectId === id && !seen.has(thread.id)));
    chats.forEach(thread => seen.add(thread.id));
    groups.push({ id: `project:${id}`, kind: 'project', name: project?.label || project?.path?.split(/[\\/]/).filter(Boolean).pop() || id, chats });
  }
  const tasks = (taskSection?.items || []).map(key => key.replace(/^codex:thread:local:/, ''))
    .map(id => byId.get(id)).filter((thread): thread is CodexChat => Boolean(thread && !seen.has(thread.id)));
  const remaining = sort(sidebar.threads.filter(thread => !seen.has(thread.id) && !tasks.some(item => item.id === thread.id)));
  const taskChats = [...tasks, ...remaining];
  if (taskChats.length) groups.push({ id: 'standalone', kind: 'standalone', name: '独立会话', chats: taskChats });
  return groups;
}

/** Resolve the project/workspace display name for a session or running item. */
export function runningSessionProject(item: { project?: string | null; cwd?: string | null }): string {
  const fromCwd = (item.cwd || '').split(/[\\/]+/).filter(Boolean).pop() || '';
  if (fromCwd) return fromCwd;
  const proj = (item.project || '').trim();
  if (proj && proj.toLowerCase() !== 'antigravity') return proj;
  return '';
}

/** The project a Codex chat belongs to: the companion's name, else the cwd's last folder. */
export function chatProject(chat: CodexChat): string {
  const fromCwd = (chat.cwd || '').split(/[\\/]+/).filter(Boolean).pop() || '';
  if (chat.project && chat.project.trim() && (fromCwd || chat.project.trim().toLowerCase() !== 'antigravity')) {
    return chat.project.trim();
  }
  return fromCwd;
}

/** Groups chats by project, keeping the companion's newest-first order within and across groups. */
export function groupChatsByProject(chats: CodexChat[]): CodexProject[] {
  const groups = new Map<string, CodexChat[]>();
  for (const chat of chats) {
    const name = chatProject(chat);
    const list = groups.get(name);
    if (list) list.push(chat); else groups.set(name, [chat]);
  }
  return [...groups].map(([name, list]) => ({ id: name, name, chats: list }));
}

/** Only the model's own words: assistant messages with text. */
export function modelOutput(chat: CodexChat): CodexChatMessage[] {
  return (chat.messages || []).filter(message => message.role === 'assistant' && message.content.trim());
}

export type CodexWatchSpec = {
  threadId: string;
  hostId: 'local';
  goal: string;
  profile: string;
  model?: string;
  provider?: string;
  reviewEnabled: boolean;
};

export type CodexSupervisorStatus = {
  enabled: boolean;
  state: string;
  spec?: CodexWatchSpec;
  attempts?: number;
  sampledAt?: number;
  connectionError?: string;
  observed?: { title: string; turnStatus: string; turnId: string; error?: unknown };
  outbox?: { dueAt: number; status: string; kind: string } | null;
  review?: { status: string; analysis?: string; recommendation?: string; action?: string; error?: string; at?: number };
  events?: { at: number; type: string; message: string }[];
};
