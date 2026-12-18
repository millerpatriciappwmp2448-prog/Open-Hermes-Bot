'use strict';

// Codex read_thread returns turns newest first; items inside a turn are in
// chronological order. Basic extractMessages keeps only user/assistant text;
// extractFileChanges and extractRichMessages expose structured diffs and tool
// summaries for the Hive session viewer.
const MAX_MESSAGES = 8;
const MAX_CHARS = 4000;
const MAX_FILE_CHANGES = 40;
const MAX_DIFF_CHARS = 12000;
const MAX_TOOLS = 24;

function userText(item) {
  if (typeof item.text === 'string') return item.text;
  if (!Array.isArray(item.content)) return '';
  return item.content.filter(part => part && part.type === 'text' && typeof part.text === 'string')
    .map(part => part.text).join('\n');
}

// Messages the companion itself injects to steer a chat carry this marker;
// they are shown to the phone as plain prompts without the internal tag.
const MARKER = /\s*\[hermes-supervisor:[a-f0-9-]{36}\]\s*/g;
const HIVE_MARKER = /^\s*\[hive-task:[a-zA-Z0-9_-]{1,160}\]\s*\n?/;

function countDiffLines(diffText) {
  if (typeof diffText !== 'string' || !diffText) return { added: 0, removed: 0 };
  let added = 0;
  let removed = 0;
  for (const line of diffText.replace(/\r\n/g, '\n').split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('*** ')) continue;
    if (line.startsWith('+')) added += 1;
    else if (line.startsWith('-')) removed += 1;
  }
  return { added, removed };
}

function buildSimpleDiff(oldText, newText, filePath = '') {
  const oldLines = typeof oldText === 'string' && oldText.length ? oldText.replace(/\r\n/g, '\n').split('\n') : [];
  const newLines = typeof newText === 'string' && newText.length ? newText.replace(/\r\n/g, '\n').split('\n') : [];
  const lines = [];
  if (filePath) lines.push(`@@ ${filePath} @@`);
  for (const line of oldLines) lines.push(`-${line}`);
  for (const line of newLines) lines.push(`+${line}`);
  return {
    diff: lines.join('\n').slice(0, MAX_DIFF_CHARS),
    added: newLines.length,
    removed: oldLines.length,
  };
}

function parseApplyPatch(patchText) {
  if (typeof patchText !== 'string' || !patchText.trim()) return [];
  const lines = patchText.replace(/\r\n/g, '\n').split('\n');
  const results = [];
  let current = null;
  const flush = () => {
    if (!current || !current.path) return;
    const diff = current.lines.join('\n').slice(0, MAX_DIFF_CHARS);
    const counts = countDiffLines(diff);
    results.push({
      path: current.path,
      kind: current.kind,
      added: counts.added,
      removed: counts.removed,
      diff,
    });
    current = null;
  };
  for (const line of lines) {
    const updateMatch = line.match(/^\*\*\* (Update|Add|Delete) File:\s*(.+)$/);
    if (updateMatch) {
      flush();
      const rawKind = updateMatch[1].toLowerCase();
      current = {
        path: updateMatch[2].trim(),
        kind: rawKind === 'add' ? 'add' : rawKind === 'delete' ? 'delete' : 'update',
        lines: [],
      };
      continue;
    }
    if (line.startsWith('*** End Patch') || line.startsWith('*** Begin Patch')) {
      if (line.startsWith('*** End Patch')) flush();
      continue;
    }
    if (current) current.lines.push(line);
  }
  flush();
  return results;
}

function normalizeKind(raw) {
  const text = typeof raw === 'string'
    ? raw.toLowerCase()
    : (raw && typeof raw.type === 'string' ? raw.type.toLowerCase() : '');
  if (text.includes('add') || text.includes('create')) return 'add';
  if (text.includes('del') || text.includes('remove')) return 'delete';
  if (text.includes('move') || text.includes('rename')) return 'rename';
  return 'update';
}

function extractItemFileChanges(item) {
  if (!item || typeof item !== 'object') return [];
  if (item.type === 'fileChange') {
    const rawList = Array.isArray(item.changes)
      ? item.changes
      : (typeof item.path === 'string' ? [item] : []);
    const out = [];
    for (const change of rawList) {
      if (!change || typeof change !== 'object') continue;
      const filePath = typeof change.path === 'string'
        ? change.path.trim()
        : (typeof change.filePath === 'string' ? change.filePath.trim() : '');
      if (!filePath) continue;
      const rawDiff = typeof change.diff === 'string' ? change.diff
        : (typeof change.patch === 'string' ? change.patch
          : (typeof change.unifiedDiff === 'string' ? change.unifiedDiff : ''));
      let diff = rawDiff.slice(0, MAX_DIFF_CHARS);
      let added = Number.isFinite(Number(change.added)) ? Math.max(0, Number(change.added)) : null;
      let removed = Number.isFinite(Number(change.removed)) ? Math.max(0, Number(change.removed)) : null;
      if (!diff && (typeof change.oldText === 'string' || typeof change.newText === 'string')) {
        const built = buildSimpleDiff(change.oldText || '', change.newText || '', filePath);
        diff = built.diff;
        if (added === null) added = built.added;
        if (removed === null) removed = built.removed;
      } else if (!diff && typeof change.content === 'string') {
        const built = buildSimpleDiff('', change.content, filePath);
        diff = built.diff;
        if (added === null) added = built.added;
        if (removed === null) removed = built.removed;
      }
      if (added === null || removed === null) {
        const counts = countDiffLines(diff);
        if (added === null) added = counts.added;
        if (removed === null) removed = counts.removed;
      }
      out.push({
        path: filePath,
        kind: normalizeKind(change.kind || change.action),
        added,
        removed,
        diff,
      });
    }
    return out;
  }
  if ((item.type === 'custom_tool_call' || item.type === 'toolCall') && item.name === 'apply_patch') {
    return parseApplyPatch(typeof item.input === 'string' ? item.input : (typeof item.arguments === 'string' ? item.arguments : ''));
  }
  return [];
}

function mergeFileChanges(list, { maxFiles = MAX_FILE_CHANGES, maxDiffChars = MAX_DIFF_CHARS } = {}) {
  const byPath = new Map();
  for (const entry of list) {
    if (!entry || typeof entry.path !== 'string' || !entry.path.trim()) continue;
    const key = entry.path.trim();
    const prev = byPath.get(key);
    if (!prev) {
      byPath.set(key, {
        path: key,
        kind: entry.kind || 'update',
        added: Math.max(0, Number(entry.added) || 0),
        removed: Math.max(0, Number(entry.removed) || 0),
        diff: typeof entry.diff === 'string' ? entry.diff.slice(0, maxDiffChars) : '',
      });
    } else {
      prev.added += Math.max(0, Number(entry.added) || 0);
      prev.removed += Math.max(0, Number(entry.removed) || 0);
      if (entry.diff) {
        const joined = prev.diff ? `${prev.diff}\n${entry.diff}` : entry.diff;
        prev.diff = joined.slice(0, maxDiffChars);
      }
    }
  }
  return [...byPath.values()].slice(0, maxFiles);
}

function extractFileChanges(thread, options = {}) {
  const turns = Array.isArray(thread?.turns) ? thread.turns : [];
  const newestFirst = thread?.page?.order !== 'oldest_first';
  const ordered = newestFirst ? [...turns].reverse() : turns;
  const collected = [];
  for (const turn of ordered) {
    if (!turn || !Array.isArray(turn.items)) continue;
    for (const item of turn.items) {
      collected.push(...extractItemFileChanges(item));
    }
  }
  return mergeFileChanges(collected, options);
}

function extractMessages(thread, { limit = MAX_MESSAGES, maxChars = MAX_CHARS, includeUser = false } = {}) {
  const turns = Array.isArray(thread?.turns) ? thread.turns : [];
  const newestFirst = thread?.page?.order !== 'oldest_first';
  const ordered = newestFirst ? [...turns].reverse() : turns;
  const messages = [];
  for (const turn of ordered) {
    if (!turn || !Array.isArray(turn.items)) continue;
    for (const item of turn.items) {
      if (includeUser && item && item.type === 'userMessage') {
        const text = userText(item).replace(MARKER, ' ').trim();
        if (text) messages.push({ role: 'user', phase: 'prompt', content: text.length > maxChars ? `${text.slice(0, maxChars)}…` : text });
        continue;
      }
      if (!item || item.type !== 'agentMessage' || typeof item.text !== 'string') continue;
      const text = item.text.trim();
      if (!text) continue;
      messages.push({
        role: 'assistant',
        phase: item.phase === 'final_answer' ? 'final' : 'progress',
        content: text.length > maxChars ? `${text.slice(0, maxChars)}…` : text,
      });
    }
  }
  return messages.slice(-limit);
}

function extractRichMessages(thread, { limit = 30, maxChars = MAX_CHARS, includeUser = true } = {}) {
  const turns = Array.isArray(thread?.turns) ? thread.turns : [];
  const newestFirst = thread?.page?.order !== 'oldest_first';
  const ordered = newestFirst ? [...turns].reverse() : turns;
  const messages = [];
  const allFileChanges = [];
  const allTools = [];

  for (const turn of ordered) {
    if (!turn || !Array.isArray(turn.items)) continue;
    const turnChanges = [];
    const turnTools = [];
    let lastAssistantIndex = -1;

    for (const item of turn.items) {
      if (!item || typeof item !== 'object') continue;
      if (includeUser && item.type === 'userMessage') {
        const text = userText(item).replace(MARKER, ' ').replace(HIVE_MARKER, '').trim();
        if (text) {
          messages.push({
            role: 'user',
            phase: 'prompt',
            content: text.length > maxChars ? `${text.slice(0, maxChars)}…` : text,
          });
        }
        continue;
      }
      if (item.type === 'agentMessage' && typeof item.text === 'string') {
        const text = item.text.trim();
        if (!text) continue;
        lastAssistantIndex = messages.length;
        messages.push({
          role: 'assistant',
          phase: item.phase === 'final_answer' ? 'final' : 'progress',
          content: text.length > maxChars ? `${text.slice(0, maxChars)}…` : text,
        });
        continue;
      }
      const changes = extractItemFileChanges(item);
      if (changes.length) {
        turnChanges.push(...changes);
        allFileChanges.push(...changes);
        continue;
      }
      if (item.type === 'commandExecution') {
        const tool = {
          type: 'command',
          name: typeof item.command === 'string' ? item.command.trim().slice(0, 160) : 'command',
          status: typeof item.status === 'string' ? item.status : 'done',
          exitCode: typeof item.exitCode === 'number' ? item.exitCode : null,
        };
        turnTools.push(tool);
        allTools.push(tool);
        continue;
      }
      if (item.type === 'mcpToolCall') {
        const tool = {
          type: 'mcp',
          name: typeof item.tool === 'string' ? item.tool.trim().slice(0, 120) : 'mcp',
          status: typeof item.status === 'string' ? item.status : 'done',
          exitCode: null,
        };
        turnTools.push(tool);
        allTools.push(tool);
      }
    }

    const mergedTurnChanges = mergeFileChanges(turnChanges, { maxFiles: 20, maxDiffChars: MAX_DIFF_CHARS });
    if (mergedTurnChanges.length || turnTools.length) {
      if (lastAssistantIndex >= 0) {
        if (mergedTurnChanges.length) messages[lastAssistantIndex].fileChanges = mergedTurnChanges;
        if (turnTools.length) messages[lastAssistantIndex].tools = turnTools.slice(-10);
      } else if (mergedTurnChanges.length) {
        messages.push({
          role: 'assistant',
          phase: 'progress',
          content: '',
          fileChanges: mergedTurnChanges,
          ...(turnTools.length ? { tools: turnTools.slice(-10) } : {}),
        });
      }
    }
  }

  return {
    messages: messages.slice(-limit),
    fileChanges: mergeFileChanges(allFileChanges),
    tools: allTools.slice(-MAX_TOOLS),
  };
}

function projectName(cwd) {
  if (typeof cwd !== 'string' || !cwd.trim()) return '';
  const parts = cwd.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || cwd;
}

module.exports = {
  extractMessages,
  extractFileChanges,
  extractRichMessages,
  parseApplyPatch,
  buildSimpleDiff,
  countDiffLines,
  mergeFileChanges,
  projectName,
  MAX_MESSAGES,
};
