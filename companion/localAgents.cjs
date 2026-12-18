'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildSimpleDiff, mergeFileChanges, projectName } = require('./messages.cjs');

const SESSION_ID = /^[a-zA-Z0-9_-]{1,160}$/;
const MAX_SCAN_FILES = 120;
const MAX_SESSION_BYTES = 2 * 1024 * 1024;
const MAX_META_READ_BYTES = 128 * 1024;
const MAX_MESSAGE_CHARS = 4000;

function defaultClaudeDir() {
  return process.env.HERMES_CLAUDE_PROJECTS_DIR || path.join(os.homedir(), '.claude', 'projects');
}

function hostName() {
  return os.hostname() || 'local-host';
}

function walkJsonlFiles(rootDir, maxFiles = MAX_SCAN_FILES) {
  if (!rootDir || !fs.existsSync(rootDir)) return [];
  const found = [];
  const stack = [rootDir];
  while (stack.length && found.length < maxFiles * 2) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'subagents') continue;
        stack.push(full);
      } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        try {
          const stat = fs.statSync(full);
          if (stat.size > 0) found.push({ file: full, mtimeMs: stat.mtimeMs, size: stat.size });
        } catch {
          // Ignore transient unreadable files.
        }
      }
    }
  }
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found.slice(0, maxFiles);
}

function extractTextFromClaudeContent(content) {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    if (part.type === 'text' && typeof part.text === 'string') {
      const cleaned = part.text.trim();
      if (cleaned) parts.push(cleaned);
    }
  }
  return parts.join('\n\n').trim();
}

function extractClaudeToolChanges(part) {
  if (!part || part.type !== 'tool_use' || !part.input || typeof part.input !== 'object') return [];
  const name = String(part.name || '');
  const input = part.input;
  const filePath = typeof input.file_path === 'string'
    ? input.file_path.trim()
    : (typeof input.path === 'string' ? input.path.trim() : '');
  if (!filePath) return [];

  if (name === 'Edit') {
    const built = buildSimpleDiff(
      typeof input.old_string === 'string' ? input.old_string : '',
      typeof input.new_string === 'string' ? input.new_string : '',
      filePath,
    );
    return [{ path: filePath, kind: 'update', added: built.added, removed: built.removed, diff: built.diff }];
  }
  if (name === 'MultiEdit' && Array.isArray(input.edits)) {
    const out = [];
    for (const edit of input.edits) {
      if (!edit || typeof edit !== 'object') continue;
      const built = buildSimpleDiff(
        typeof edit.old_string === 'string' ? edit.old_string : '',
        typeof edit.new_string === 'string' ? edit.new_string : '',
        filePath,
      );
      out.push({ path: filePath, kind: 'update', added: built.added, removed: built.removed, diff: built.diff });
    }
    return out;
  }
  if (name === 'Write') {
    const built = buildSimpleDiff('', typeof input.content === 'string' ? input.content : '', filePath);
    return [{ path: filePath, kind: 'add', added: built.added, removed: built.removed, diff: built.diff }];
  }
  return [];
}

function readBoundedText(filePath, maxBytes) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    if (stat.size <= maxBytes) {
      const buf = Buffer.alloc(stat.size);
      fs.readSync(fd, buf, 0, stat.size, 0);
      return buf.toString('utf8');
    }
    const half = Math.floor(maxBytes / 2);
    const head = Buffer.alloc(half);
    const tail = Buffer.alloc(half);
    fs.readSync(fd, head, 0, half, 0);
    fs.readSync(fd, tail, 0, half, stat.size - half);
    return `${head.toString('utf8')}\n${tail.toString('utf8')}`;
  } finally {
    fs.closeSync(fd);
  }
}

function summarizeClaudeFile(entry) {
  const stem = path.basename(entry.file, '.jsonl');
  if (!SESSION_ID.test(stem)) return null;
  let text = '';
  try {
    text = readBoundedText(entry.file, MAX_META_READ_BYTES);
  } catch {
    return null;
  }
  let sessionId = stem;
  let customTitle = '';
  let firstPrompt = '';
  let lastPrompt = '';
  let cwd = '';

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('{')) continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    if (!obj || typeof obj !== 'object') continue;
    if (typeof obj.sessionId === 'string' && SESSION_ID.test(obj.sessionId)) sessionId = obj.sessionId;
    if (!cwd && typeof obj.cwd === 'string' && obj.cwd.trim()) cwd = obj.cwd.trim();
    if (obj.type === 'custom-title') {
      const candidate = obj.customTitle || obj.title;
      if (typeof candidate === 'string' && candidate.trim()) customTitle = candidate.trim();
    } else if (obj.type === 'last-prompt' && typeof obj.lastPrompt === 'string' && obj.lastPrompt.trim()) {
      lastPrompt = obj.lastPrompt.trim();
    } else if (obj.type === 'user' && !firstPrompt && obj.message) {
      const prompt = extractTextFromClaudeContent(obj.message.content);
      if (prompt && !prompt.startsWith('<command-')) firstPrompt = prompt;
    }
  }

  const rawTitle = customTitle || firstPrompt || lastPrompt || stem;
  const title = rawTitle.replace(/\s+/g, ' ').trim().slice(0, 120) || stem;
  return {
    id: sessionId,
    fileStem: stem,
    title,
    summary: lastPrompt ? lastPrompt.replace(/\s+/g, ' ').trim().slice(0, 160) : '',
    cwd,
    project: projectName(cwd),
    projectId: null,
    updatedAt: Math.round(entry.mtimeMs),
    pinnedIndex: null,
    isUnread: false,
    status: { type: 'idle' },
    agentId: 'claude',
    readOnly: true,
  };
}

function listClaudeSessions({ claudeDir = defaultClaudeDir(), limit = 50 } = {}) {
  const files = walkJsonlFiles(claudeDir, Math.min(Math.max(limit * 2, 40), MAX_SCAN_FILES));
  const sessions = [];
  const seen = new Set();
  for (const entry of files) {
    const summary = summarizeClaudeFile(entry);
    if (!summary || seen.has(summary.id)) continue;
    seen.add(summary.id);
    sessions.push({
      id: summary.id,
      title: summary.title,
      summary: summary.summary,
      cwd: summary.cwd,
      project: summary.project,
      projectId: summary.projectId,
      updatedAt: summary.updatedAt,
      pinnedIndex: null,
      isUnread: false,
      status: summary.status,
      agentId: 'claude',
      readOnly: true,
    });
    if (sessions.length >= limit) break;
  }
  return sessions;
}

function findClaudeSessionFile(sessionId, claudeDir) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return null;
  const files = walkJsonlFiles(claudeDir, MAX_SCAN_FILES);
  const directName = `${sessionId}.jsonl`;
  for (const entry of files) {
    if (path.basename(entry.file) === directName) return entry;
  }
  for (const entry of files) {
    const summary = summarizeClaudeFile(entry);
    if (summary && summary.id === sessionId) return entry;
  }
  return null;
}

function readClaudeSession(sessionId, { claudeDir = defaultClaudeDir(), limit = 40 } = {}) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) {
    throw Object.assign(new Error('Choose one valid local Claude session.'), { status: 400 });
  }
  const entry = findClaudeSessionFile(sessionId, claudeDir);
  if (!entry) {
    throw Object.assign(new Error('Claude session not found on this host.'), { status: 404 });
  }
  const rawText = readBoundedText(entry.file, MAX_SESSION_BYTES);
  const messages = [];
  const allFileChanges = [];
  const allTools = [];
  let title = sessionId;
  let cwd = '';

  for (const rawLine of rawText.split('\n')) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('{')) continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    if (!obj || typeof obj !== 'object') continue;
    if (!cwd && typeof obj.cwd === 'string' && obj.cwd.trim()) cwd = obj.cwd.trim();
    if (obj.type === 'custom-title') {
      const candidate = obj.customTitle || obj.title;
      if (typeof candidate === 'string' && candidate.trim()) title = candidate.trim();
    }
    if (obj.type === 'user' && obj.message) {
      const content = extractTextFromClaudeContent(obj.message.content);
      if (!content || content.startsWith('<command-')) continue;
      if (title === sessionId) title = content.replace(/\s+/g, ' ').slice(0, 120);
      messages.push({
        role: 'user',
        phase: 'prompt',
        content: content.length > MAX_MESSAGE_CHARS ? `${content.slice(0, MAX_MESSAGE_CHARS)}…` : content,
      });
      continue;
    }
    if (obj.type === 'assistant' && obj.message) {
      const rawContent = obj.message.content;
      const text = extractTextFromClaudeContent(rawContent);
      const turnChanges = [];
      const turnTools = [];
      if (Array.isArray(rawContent)) {
        for (const part of rawContent) {
          if (!part || part.type !== 'tool_use') continue;
          const changes = extractClaudeToolChanges(part);
          if (changes.length) {
            turnChanges.push(...changes);
            allFileChanges.push(...changes);
          } else if (typeof part.name === 'string') {
            const cmd = part.input && typeof part.input.command === 'string' ? part.input.command.slice(0, 120) : part.name;
            const tool = { type: part.name === 'Bash' ? 'command' : 'mcp', name: cmd, status: 'done', exitCode: null };
            turnTools.push(tool);
            allTools.push(tool);
          }
        }
      }
      const mergedTurn = mergeFileChanges(turnChanges, { maxFiles: 20 });
      if (text || mergedTurn.length) {
        const entryMsg = {
          role: 'assistant',
          phase: 'final',
          content: text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS)}…` : text,
        };
        if (mergedTurn.length) entryMsg.fileChanges = mergedTurn;
        if (turnTools.length) entryMsg.tools = turnTools.slice(-8);
        messages.push(entryMsg);
      }
    }
  }

  return {
    messages: messages.slice(-limit),
    status: 'idle',
    turnStatus: 'completed',
    fileChanges: mergeFileChanges(allFileChanges),
    tools: allTools.slice(-24),
    hostName: hostName(),
    title,
    cwd,
    agentId: 'claude',
    readOnly: true,
  };
}

function discoverLocalAgents({ desktopAvailable = true, claudeDir = defaultClaudeDir() } = {}) {
  const claudeSessions = listClaudeSessions({ claudeDir, limit: 50 });
  const agents = [
    {
      agentId: 'codex',
      displayName: 'Codex',
      hostId: 'local',
      online: Boolean(desktopAvailable),
      readOnly: false,
      capabilities: ['listSessions', 'dispatchTask', 'observeTask', 'approvalState'],
    },
    {
      agentId: 'claude',
      displayName: 'Claude Code',
      hostId: 'local',
      online: claudeSessions.length > 0,
      readOnly: true,
      sessionCount: claudeSessions.length,
      capabilities: ['listSessions', 'observeTask'],
    },
  ];
  return { hostName: hostName(), agents };
}

module.exports = {
  hostName,
  listClaudeSessions,
  readClaudeSession,
  discoverLocalAgents,
};
