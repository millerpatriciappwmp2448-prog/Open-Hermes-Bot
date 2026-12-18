'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawn } = require('node:child_process');
const { buildSimpleDiff, mergeFileChanges, projectName } = require('./messages.cjs');

const SESSION_ID = /^[a-zA-Z0-9_-]{1,160}$/;
const MODEL_NAME = /^[a-zA-Z0-9._:/-]{1,120}$/;
const MAX_SCAN_FILES = 120;
const MAX_SESSION_BYTES = 2 * 1024 * 1024;
const MAX_META_READ_BYTES = 128 * 1024;
const MAX_MESSAGE_CHARS = 4000;
const CLI_TIMEOUT_MS = 180_000;
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

function defaultClaudeDir() {
  return process.env.HERMES_CLAUDE_PROJECTS_DIR || path.join(os.homedir(), '.claude', 'projects');
}

function defaultDshDir() {
  return process.env.HERMES_DSH_SESSIONS_DIR || path.join(os.homedir(), '.dsh', 'sessions');
}

function defaultAntigravityDir() {
  return process.env.HERMES_ANTIGRAVITY_BRAIN_DIR || path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
}

function defaultCodexSessionsDir() {
  return process.env.HERMES_CODEX_SESSIONS_DIR || path.join(os.homedir(), '.codex', 'sessions');
}

function snapshotSessionFiles(rootDir, predicate) {
  const map = new Map();
  if (!rootDir || !fs.existsSync(rootDir)) return map;
  for (const entry of walkFiles(rootDir, predicate, MAX_SCAN_FILES)) {
    map.set(entry.file, entry.mtimeMs);
  }
  return map;
}

function detectCreatedSessionId(rootDir, predicate, beforeMap, extractId) {
  if (!rootDir || !fs.existsSync(rootDir)) return '';
  const after = walkFiles(rootDir, predicate, MAX_SCAN_FILES);
  const created = [];
  const updated = [];
  for (const entry of after) {
    const prev = beforeMap.get(entry.file);
    if (prev === undefined) created.push(entry);
    else if (entry.mtimeMs > prev) updated.push(entry);
  }
  const candidates = created.length ? created : updated;
  for (const entry of candidates) {
    const id = extractId(entry);
    if (typeof id === 'string' && SESSION_ID.test(id)) return id;
  }
  return '';
}

function extractCodexSessionIdFromFile(entry) {
  const base = path.basename(entry.file, '.jsonl');
  const uuidMatch = base.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
  if (uuidMatch) return uuidMatch[1];
  try {
    const head = readBoundedText(entry.file, 8192);
    for (const rawLine of head.split('\n')) {
      const line = rawLine.trim();
      if (!line || !line.startsWith('{')) continue;
      const obj = JSON.parse(line);
      const id = obj?.payload?.id || obj?.id;
      if (typeof id === 'string' && SESSION_ID.test(id)) return id;
    }
  } catch {
    // Ignore parse failures.
  }
  return '';
}

function cleanUserNoise(text) {
  return String(text || '')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, '')
    .replace(/<local-command-caveat>[\s\S]*?<\/local-command-caveat>/gi, '')
    .replace(/<environment_context>[\s\S]*?<\/environment_context>/gi, '')
    .replace(/<command-name>[\s\S]*?<\/command-name>/gi, '')
    .replace(/^\s*\[hive-task:[a-zA-Z0-9_-]{1,160}\]\s*\n?/, '')
    .replace(/\s*\[hermes-supervisor:[a-f0-9-]{36}\]\s*/g, ' ')
    .trim();
}

function hostName() {
  return os.hostname() || 'local-host';
}

function resolveCliBinary(name) {
  const envKey = `HERMES_${name.toUpperCase()}_BIN`;
  if (process.env[envKey] && fs.existsSync(process.env[envKey])) return process.env[envKey];
  const candidates = [];
  if (process.platform === 'win32') {
    const home = os.homedir();
    if (name === 'claude') {
      candidates.push(
        path.join(home, '.claude', 'bin', 'claude.ps1'),
        path.join(home, '.claude', 'bin', 'claude.cmd'),
        path.join('D:\\npm-global', 'claude.ps1'),
      );
    } else if (name === 'dsh') {
      candidates.push(
        path.join('D:\\npm-global', 'dsh.ps1'),
        path.join('D:\\npm-global', 'dsh.cmd'),
        path.join(home, 'AppData', 'Roaming', 'npm', 'dsh.ps1'),
      );
    }
    const pathDirs = (process.env.PATH || '').split(';').filter(Boolean);
    for (const dir of pathDirs) {
      candidates.push(path.join(dir, `${name}.ps1`), path.join(dir, `${name}.exe`), path.join(dir, `${name}.cmd`));
    }
  } else {
    const pathDirs = (process.env.PATH || '').split(':').filter(Boolean);
    for (const dir of pathDirs) candidates.push(path.join(dir, name));
  }
  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate)) return candidate;
    } catch {
      // Ignore inaccessible path entries.
    }
  }
  return null;
}

function killProcessTree(child) {
  if (!child) return;
  try {
    if (process.platform === 'win32' && child.pid) {
      spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
        shell: false,
        windowsHide: true,
        stdio: 'ignore',
      });
    }
  } catch {}
  try { child.kill('SIGTERM'); } catch {}
}

function resolveNpmPs1JsTarget(ps1Path) {
  try {
    const raw = fs.readFileSync(ps1Path, 'utf8');
    const m = raw.match(/\$basedir\/(node_modules\/[^\s"']+\.(?:c?m?js))/i);
    if (!m) return '';
    const candidate = path.resolve(path.dirname(ps1Path), m[1]);
    return fs.existsSync(candidate) ? candidate : '';
  } catch {
    return '';
  }
}

function spawnCliWithStdin(binPath, args, stdinText, { cwd, timeoutMs = CLI_TIMEOUT_MS, signal, onProgress } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error('已中止当前任务'), { aborted: true }));
      return;
    }
    const lower = binPath.toLowerCase();
    const isJs = lower.endsWith('.js') || lower.endsWith('.cjs') || lower.endsWith('.mjs');
    const isPs1 = process.platform === 'win32' && lower.endsWith('.ps1');
    const isCmd = process.platform === 'win32' && lower.endsWith('.cmd');
    const npmJsTarget = isPs1 ? resolveNpmPs1JsTarget(binPath) : '';
    let exe;
    let finalArgs;
    if (isJs) {
      exe = process.execPath;
      finalArgs = [binPath, ...args];
    } else if (npmJsTarget) {
      exe = process.execPath;
      finalArgs = [npmJsTarget, ...args];
    } else if (isPs1) {
      exe = 'powershell.exe';
      finalArgs = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', binPath, ...args];
    } else if (isCmd) {
      exe = 'cmd.exe';
      finalArgs = ['/d', '/s', '/c', binPath, ...args];
    } else {
      exe = binPath;
      finalArgs = args;
    }

    const validCwd = cwd && fs.existsSync(cwd) ? cwd : os.homedir();
    const child = spawn(exe, finalArgs, {
      cwd: validCwd,
      env: { ...process.env },
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      if (signal && onAbort) {
        try { signal.removeEventListener('abort', onAbort); } catch {}
      }
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      killProcessTree(child);
      reject(Object.assign(new Error('已中止当前任务'), { aborted: true }));
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      killProcessTree(child);
      reject(Object.assign(new Error('Agent CLI timed out while processing the message.'), { ambiguous: true }));
    }, timeoutMs);

    const emitProgress = (rawChunk, source) => {
      if (typeof onProgress !== 'function') return;
      const lines = rawChunk
        .split(/\r?\n/)
        .map(s => s.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '').trim())
        .filter(Boolean);
      const lastLine = lines.at(-1) || '';
      if (!lastLine) return;
      try {
        onProgress({
          source,
          lastLine: lastLine.slice(0, 140),
          preview: stdout.trim().slice(-600),
        });
      } catch {}
    };

    child.stdout.on('data', chunk => {
      const str = chunk.toString('utf8');
      if (stdout.length < 256 * 1024) stdout += str;
      emitProgress(str, 'stdout');
    });
    child.stderr.on('data', chunk => {
      const str = chunk.toString('utf8');
      if (stderr.length < 64 * 1024) stderr += str;
      emitProgress(str, 'stderr');
    });
    child.on('error', err => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    });
    child.on('close', code => {
      if (settled) return;
      settled = true;
      cleanup();
      if (code === 0) {
        resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
      } else {
        const detail = (stderr || stdout || `exit code ${code}`).trim().slice(0, 300);
        reject(new Error(detail));
      }
    });

    try {
      child.stdin.write(stdinText || '');
      child.stdin.end();
    } catch {
      // Ignore broken stdin if process exited immediately.
    }
  });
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

function walkFiles(rootDir, predicate, maxFiles = MAX_SCAN_FILES, maxDepth = 5) {
  if (!rootDir || !fs.existsSync(rootDir)) return [];
  const found = [];
  const stack = [{ dir: rootDir, depth: 0 }];
  while (stack.length && found.length < maxFiles * 3) {
    const { dir, depth } = stack.pop();
    if (depth > maxDepth) continue;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'subagents' || entry.name === 'node_modules') continue;
        stack.push({ dir: full, depth: depth + 1 });
      } else if (entry.isFile() && predicate(entry.name, full)) {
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

/* ============================================================================
 * 1. Claude Code (and Claude Desktop local Code sessions in ~/.claude/projects)
 * ============================================================================ */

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

function summarizeClaudeFile(entry, canWrite) {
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
    readOnly: !canWrite,
  };
}

function listClaudeSessions({ claudeDir = defaultClaudeDir(), claudeCli, limit = 50 } = {}) {
  const bin = claudeCli === undefined ? resolveCliBinary('claude') : claudeCli;
  const canWrite = Boolean(bin);
  const files = walkFiles(claudeDir, name => name.endsWith('.jsonl') && !name.startsWith('.'), Math.min(Math.max(limit * 2, 40), MAX_SCAN_FILES));
  const sessions = [];
  const seen = new Set();
  for (const entry of files) {
    const summary = summarizeClaudeFile(entry, canWrite);
    if (!summary || seen.has(summary.id)) continue;
    seen.add(summary.id);
    sessions.push(summary);
    if (sessions.length >= limit) break;
  }
  return sessions;
}

function findClaudeSessionFile(sessionId, claudeDir) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return null;
  const files = walkFiles(claudeDir, name => name.endsWith('.jsonl') && !name.startsWith('.'), MAX_SCAN_FILES);
  const directName = `${sessionId}.jsonl`;
  for (const entry of files) {
    if (path.basename(entry.file) === directName) return entry;
  }
  for (const entry of files) {
    const summary = summarizeClaudeFile(entry, false);
    if (summary && summary.id === sessionId) return entry;
  }
  return null;
}

function readClaudeSession(sessionId, { claudeDir = defaultClaudeDir(), claudeCli, limit = 40 } = {}) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) {
    throw Object.assign(new Error('Choose one valid local Claude session.'), { status: 400 });
  }
  const entry = findClaudeSessionFile(sessionId, claudeDir);
  if (!entry) {
    throw Object.assign(new Error('Claude session not found on this host.'), { status: 404 });
  }
  const bin = claudeCli === undefined ? resolveCliBinary('claude') : claudeCli;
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
      const content = cleanUserNoise(extractTextFromClaudeContent(obj.message.content));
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
        const hasToolFollowup = turnTools.length > 0 || mergedTurn.length > 0;
        const entryMsg = {
          role: 'assistant',
          phase: hasToolFollowup && text.length < 360 ? 'progress' : 'final',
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
    readOnly: !bin,
  };
}

async function sendClaudeMessage({ threadId, prompt, model, cwd, permissionMode, signal, onProgress, claudeDir = defaultClaudeDir(), claudeCli } = {}) {
  const bin = claudeCli === undefined ? resolveCliBinary('claude') : claudeCli;
  if (!bin) throw Object.assign(new Error('Claude Code CLI is not installed on this computer.'), { status: 409 });
  const existingSessionId = threadId && threadId !== '__new__' && SESSION_ID.test(threadId) ? threadId : '';
  let resolvedCwd = cwd || '';
  if (existingSessionId) {
    const entry = findClaudeSessionFile(existingSessionId, claudeDir);
    if (entry) {
      const meta = summarizeClaudeFile(entry, true);
      if (meta?.cwd) resolvedCwd = meta.cwd;
    }
  }
  const pred = name => name.endsWith('.jsonl') && !name.startsWith('.');
  const beforeMap = existingSessionId ? null : snapshotSessionFiles(claudeDir, pred);

  const args = ['-p'];
  if (existingSessionId) {
    args.push('--resume', existingSessionId);
  }
  if (model && model !== 'default' && MODEL_NAME.test(model)) {
    args.push('--model', model);
  }
  if (permissionMode === 'autoEdit') {
    args.push('--permission-mode', 'acceptEdits');
  } else if (permissionMode === 'fullAuto') {
    args.push('--permission-mode', 'bypassPermissions');
  } else if (permissionMode === 'plan') {
    args.push('--permission-mode', 'plan');
  }
  const { stdout } = await spawnCliWithStdin(bin, args, prompt, { cwd: resolvedCwd, signal, onProgress });
  let sessionId = existingSessionId;
  if (!sessionId && beforeMap) {
    sessionId = detectCreatedSessionId(
      claudeDir,
      pred,
      beforeMap,
      entry => summarizeClaudeFile(entry, true)?.id || path.basename(entry.file, '.jsonl'),
    );
  }
  return {
    status: 'sent',
    reply: stdout.slice(0, 12000),
    ...(sessionId ? { sessionId } : {}),
  };
}

// 2. DeepSeek Harness (DSH) — ~/.dsh/sessions/.../session.v4.jsonl.zstd + dsh CLI

function decompressMultiFrameZstd(buf, maxFrames = 80) {
  if (!Buffer.isBuffer(buf) || !buf.length || typeof zlib.zstdDecompressSync !== 'function') return [];
  const offsets = [];
  let idx = 0;
  while ((idx = buf.indexOf(ZSTD_MAGIC, idx)) !== -1) {
    offsets.push(idx);
    idx += 4;
  }
  if (!offsets.length) return [];
  const selected = offsets.length > maxFrames
    ? [offsets[0], ...offsets.slice(-(maxFrames - 1))]
    : offsets;
  const lines = [];
  for (let i = 0; i < selected.length; i += 1) {
    const start = selected[i];
    const origIdx = offsets.indexOf(start);
    const end = offsets[origIdx + 1] ?? buf.length;
    try {
      const text = zlib.zstdDecompressSync(buf.subarray(start, end)).toString('utf8');
      for (const rawLine of text.split('\n')) {
        const trimmed = rawLine.trim();
        if (trimmed && trimmed.startsWith('{')) lines.push(trimmed);
      }
    } catch {
      // Skip partial/corrupt trailing frame.
    }
  }
  return lines;
}

function extractDshContentText(content) {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    if ((part.type === 'text' || part.type === 'output_text') && typeof part.text === 'string' && part.text.trim()) {
      parts.push(part.text.trim());
    }
  }
  return parts.join('\n\n').trim();
}

function extractDshToolChanges(name, rawArgs) {
  let args = rawArgs;
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch { return []; }
  }
  if (!args || typeof args !== 'object') return [];
  const tool = String(name || '').toLowerCase();
  const filePath = typeof args.path === 'string' ? args.path.trim()
    : (typeof args.file_path === 'string' ? args.file_path.trim() : '');
  if (!filePath) return [];
  if (tool.includes('edit') || tool.includes('replace')) {
    const oldText = typeof args.old_text === 'string' ? args.old_text : (typeof args.old_string === 'string' ? args.old_string : '');
    const newText = typeof args.new_text === 'string' ? args.new_text : (typeof args.new_string === 'string' ? args.new_string : '');
    if (oldText || newText) {
      const built = buildSimpleDiff(oldText, newText, filePath);
      return [{ path: filePath, kind: 'update', added: built.added, removed: built.removed, diff: built.diff }];
    }
  }
  if (tool.includes('write')) {
    const content = typeof args.content === 'string' ? args.content : '';
    const built = buildSimpleDiff('', content, filePath);
    return [{ path: filePath, kind: 'add', added: built.added, removed: built.removed, diff: built.diff }];
  }
  return [];
}

function summarizeDshFile(entry, canWrite) {
  const dirName = path.basename(path.dirname(entry.file));
  if (!SESSION_ID.test(dirName)) return null;
  let buf;
  try { buf = fs.readFileSync(entry.file); } catch { return null; }
  const lines = decompressMultiFrameZstd(buf, 12);
  let id = dirName;
  let title = '';
  let firstUser = '';
  let cwd = '';

  for (const line of lines) {
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    if (obj.type === 'session') {
      if (typeof obj.id === 'string' && SESSION_ID.test(obj.id)) id = obj.id;
      if (typeof obj.cwd === 'string' && obj.cwd.trim()) cwd = obj.cwd.trim();
    } else if (obj.type === 'session/title' && obj.data && typeof obj.data.title === 'string' && obj.data.title.trim()) {
      title = obj.data.title.trim();
    } else if (obj.type === 'user/message' && !firstUser && obj.data) {
      const text = extractDshContentText(obj.data.content);
      if (text) firstUser = text;
    }
  }

  const finalTitle = (title || firstUser || id).replace(/\s+/g, ' ').trim().slice(0, 120);
  return {
    id,
    title: finalTitle,
    summary: '',
    cwd,
    project: projectName(cwd),
    projectId: null,
    updatedAt: Math.round(entry.mtimeMs),
    pinnedIndex: null,
    isUnread: false,
    status: { type: 'idle' },
    agentId: 'dsh',
    readOnly: !canWrite,
  };
}

function listDshSessions({ dshDir = defaultDshDir(), dshCli, limit = 50 } = {}) {
  const bin = dshCli === undefined ? resolveCliBinary('dsh') : dshCli;
  const canWrite = Boolean(bin);
  const files = walkFiles(dshDir, name => name.endsWith('.jsonl.zstd'), Math.min(Math.max(limit * 2, 40), MAX_SCAN_FILES));
  const sessions = [];
  const seen = new Set();
  for (const entry of files) {
    const summary = summarizeDshFile(entry, canWrite);
    if (!summary || seen.has(summary.id)) continue;
    seen.add(summary.id);
    sessions.push(summary);
    if (sessions.length >= limit) break;
  }
  return sessions;
}

function findDshSessionFile(sessionId, dshDir) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return null;
  const files = walkFiles(dshDir, name => name.endsWith('.jsonl.zstd'), MAX_SCAN_FILES);
  for (const entry of files) {
    if (path.basename(path.dirname(entry.file)) === sessionId) return entry;
  }
  return null;
}

function readDshSession(sessionId, { dshDir = defaultDshDir(), dshCli, limit = 40 } = {}) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) {
    throw Object.assign(new Error('Choose one valid local DSH session.'), { status: 400 });
  }
  const entry = findDshSessionFile(sessionId, dshDir);
  if (!entry) throw Object.assign(new Error('DSH session not found on this host.'), { status: 404 });
  const bin = dshCli === undefined ? resolveCliBinary('dsh') : dshCli;
  const buf = fs.readFileSync(entry.file);
  const lines = decompressMultiFrameZstd(buf, 100);
  const messages = [];
  const allFileChanges = [];
  const allTools = [];
  let title = sessionId;
  let cwd = '';
  let pendingChanges = [];
  let pendingTools = [];

  for (const line of lines) {
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    if (obj.type === 'session' && typeof obj.cwd === 'string' && obj.cwd.trim()) cwd = obj.cwd.trim();
    if (obj.type === 'session/title' && obj.data?.title) title = String(obj.data.title).trim();
    if (obj.type === 'user/message' && obj.data) {
      const text = extractDshContentText(obj.data.content);
      if (!text) continue;
      if (title === sessionId) title = text.replace(/\s+/g, ' ').slice(0, 120);
      messages.push({ role: 'user', phase: 'prompt', content: text.slice(0, MAX_MESSAGE_CHARS) });
      pendingChanges = [];
      pendingTools = [];
      continue;
    }
    if (obj.type === 'tool/call' && obj.data) {
      const changes = extractDshToolChanges(obj.data.name, obj.data.arguments);
      if (changes.length) {
        pendingChanges.push(...changes);
        allFileChanges.push(...changes);
      } else if (obj.data.name) {
        const tool = { type: obj.data.name === 'pwsh' || obj.data.name === 'bash' ? 'command' : 'mcp', name: String(obj.data.name), status: 'done', exitCode: null };
        pendingTools.push(tool);
        allTools.push(tool);
      }
      continue;
    }
    if (obj.type === 'assistant/message' && obj.data?.message) {
      const content = obj.data.message.content;
      const text = extractDshContentText(content);
      if (Array.isArray(content)) {
        for (const part of content) {
          if (part && part.type === 'tool-call') {
            const changes = extractDshToolChanges(part.name, part.arguments);
            if (changes.length) {
              pendingChanges.push(...changes);
              allFileChanges.push(...changes);
            }
          }
        }
      }
      if (text) {
        const merged = mergeFileChanges(pendingChanges, { maxFiles: 20 });
        const msg = { role: 'assistant', phase: 'final', content: text.slice(0, MAX_MESSAGE_CHARS) };
        if (merged.length) msg.fileChanges = merged;
        if (pendingTools.length) msg.tools = pendingTools.slice(-8);
        messages.push(msg);
        pendingChanges = [];
        pendingTools = [];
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
    agentId: 'dsh',
    readOnly: !bin,
  };
}

async function sendDshMessage({ threadId, prompt, cwd, permissionMode, signal, onProgress, dshDir = defaultDshDir(), dshCli } = {}) {
  const bin = dshCli === undefined ? resolveCliBinary('dsh') : dshCli;
  if (!bin) throw Object.assign(new Error('DSH CLI is not installed on this computer.'), { status: 409 });
  const existingSessionId = threadId && threadId !== '__new__' && SESSION_ID.test(threadId) ? threadId : '';
  let resolvedCwd = cwd || '';
  if (existingSessionId) {
    const entry = findDshSessionFile(existingSessionId, dshDir);
    if (entry) {
      const meta = summarizeDshFile(entry, true);
      if (meta?.cwd) resolvedCwd = meta.cwd;
    }
  }
  const pred = name => name.endsWith('.jsonl.zstd');
  const beforeMap = existingSessionId ? null : snapshotSessionFiles(dshDir, pred);

  const args = ['--profile', 'headless'];
  if (existingSessionId) {
    args.push('--session-id', existingSessionId);
  }
  if (permissionMode === 'plan') {
    args.push('--permission-mode', 'read-only', '--approval-policy', 'never');
  } else if (permissionMode === 'autoEdit') {
    args.push('--permission-mode', 'workspace-write', '--approval-policy', 'never');
  } else if (permissionMode === 'ask') {
    args.push('--permission-mode', 'workspace-write', '--approval-policy', 'ask');
  } else if (permissionMode === 'fullAuto') {
    args.push('--permission-mode', 'full-access', '--approval-policy', 'never');
  }
  args.push('-');
  const { stdout } = await spawnCliWithStdin(bin, args, prompt, { cwd: resolvedCwd, signal, onProgress });
  let sessionId = existingSessionId;
  if (!sessionId && beforeMap) {
    sessionId = detectCreatedSessionId(
      dshDir,
      pred,
      beforeMap,
      entry => path.basename(path.dirname(entry.file)),
    );
  }
  return {
    status: 'sent',
    reply: stdout.slice(0, 12000),
    ...(sessionId ? { sessionId } : {}),
  };
}

async function sendCodexCliMessage({ threadId, prompt, model, cwd, permissionMode, signal, onProgress, codexCli, codexSessionsDir = defaultCodexSessionsDir() } = {}) {
  const bin = codexCli === undefined ? resolveCliBinary('codex') : codexCli;
  if (!bin) throw Object.assign(new Error('Codex CLI is not installed on this computer.'), { status: 409 });
  const existingSessionId = threadId && threadId !== '__new__' && SESSION_ID.test(threadId) ? threadId : '';
  const resolvedCwd = cwd && fs.existsSync(cwd) ? cwd : '';
  const pred = name => name.endsWith('.jsonl');
  const beforeMap = existingSessionId ? null : snapshotSessionFiles(codexSessionsDir, pred);

  let args;
  if (existingSessionId) {
    args = ['exec', 'resume', '--skip-git-repo-check'];
    if (model && model !== 'default' && MODEL_NAME.test(model)) {
      args.push('-m', model);
    }
    if (permissionMode === 'fullAuto') {
      args.push('--dangerously-bypass-approvals-and-sandbox');
    }
    args.push(existingSessionId, '-');
  } else {
    args = ['exec', '--skip-git-repo-check'];
    if (resolvedCwd) {
      args.push('-C', resolvedCwd);
    }
    if (model && model !== 'default' && MODEL_NAME.test(model)) {
      args.push('-m', model);
    }
    if (permissionMode === 'plan') {
      args.push('-s', 'read-only');
    } else if (permissionMode === 'autoEdit') {
      args.push('-s', 'workspace-write');
    } else if (permissionMode === 'fullAuto') {
      args.push('--dangerously-bypass-approvals-and-sandbox');
    } else if (permissionMode === 'ask') {
      args.push('-s', 'workspace-write');
    }
    args.push('-');
  }

  const { stdout, stderr } = await spawnCliWithStdin(bin, args, prompt, { cwd: resolvedCwd, signal, onProgress });
  let sessionId = existingSessionId;
  if (!sessionId) {
    const idMatch = `${stderr}\n${stdout}`.match(/session id:\s*([a-zA-Z0-9_-]{8,160})/i);
    if (idMatch && SESSION_ID.test(idMatch[1])) {
      sessionId = idMatch[1];
    } else if (beforeMap) {
      sessionId = detectCreatedSessionId(codexSessionsDir, pred, beforeMap, extractCodexSessionIdFromFile);
    }
  }
  return {
    status: 'sent',
    reply: stdout.slice(0, 12000),
    ...(sessionId ? { sessionId } : {}),
  };
}

/* ============================================================================
 * 3. Antigravity (反重力) — ~/.gemini/antigravity/brain + optional ConversationService
 * ============================================================================ */

function antigravityServiceConfig() {
  const address = (process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
  const csrf = (process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
  if (address && csrf) return { address, csrf };
  return null;
}

function listAntigravitySessions({ antigravityDir = defaultAntigravityDir(), limit = 40 } = {}) {
  if (!antigravityDir || !fs.existsSync(antigravityDir)) return [];
  const canWrite = Boolean(antigravityServiceConfig());
  let dirs;
  try { dirs = fs.readdirSync(antigravityDir, { withFileTypes: true }); } catch { return []; }
  const found = [];
  for (const dir of dirs) {
    if (!dir.isDirectory() || !SESSION_ID.test(dir.name)) continue;
    const tf = path.join(antigravityDir, dir.name, '.system_generated', 'logs', 'transcript.jsonl');
    try {
      const stat = fs.statSync(tf);
      if (stat.size > 0) found.push({ id: dir.name, file: tf, mtimeMs: stat.mtimeMs });
    } catch {
      // Ignore folders without transcripts.
    }
  }
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const sessions = [];
  for (const item of found.slice(0, limit)) {
    let title = '';
    let model = '';
    try {
      const text = readBoundedText(item.file, MAX_META_READ_BYTES);
      for (const rawLine of text.split('\n')) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('{')) continue;
        let obj;
        try { obj = JSON.parse(line); } catch { continue; }
        if (obj.type === 'USER_INPUT' && obj.source === 'USER_EXPLICIT' && typeof obj.content === 'string') {
          const cleaned = obj.content.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
          if (cleaned) { title = cleaned.slice(0, 100); break; }
        }
        if (!model && typeof obj.model === 'string' && obj.model) model = obj.model;
      }
    } catch {
      continue;
    }
    if (!title) continue;
    sessions.push({
      id: item.id,
      title,
      summary: model ? `Antigravity · ${model}` : 'Antigravity',
      cwd: '',
      project: 'Antigravity',
      projectId: null,
      updatedAt: Math.round(item.mtimeMs),
      pinnedIndex: null,
      isUnread: false,
      status: { type: 'idle' },
      agentId: 'antigravity',
      readOnly: !canWrite,
    });
  }
  return sessions;
}

function readAntigravitySession(sessionId, { antigravityDir = defaultAntigravityDir(), limit = 40 } = {}) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) {
    throw Object.assign(new Error('Choose one valid local Antigravity session.'), { status: 400 });
  }
  const tf = path.join(antigravityDir, sessionId, '.system_generated', 'logs', 'transcript.jsonl');
  if (!fs.existsSync(tf)) throw Object.assign(new Error('Antigravity session not found on this host.'), { status: 404 });
  const rawText = readBoundedText(tf, MAX_SESSION_BYTES);
  const messages = [];
  const allFileChanges = [];
  const allTools = [];
  let title = sessionId;
  let pendingChanges = [];
  let pendingTools = [];

  for (const rawLine of rawText.split('\n')) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('{')) continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    if (obj.type === 'USER_INPUT' && obj.source === 'USER_EXPLICIT' && typeof obj.content === 'string') {
      const clean = obj.content.replace(/<[^>]+>/g, '').trim();
      if (!clean) continue;
      if (title === sessionId) title = clean.replace(/\s+/g, ' ').slice(0, 100);
      messages.push({ role: 'user', phase: 'prompt', content: clean.slice(0, MAX_MESSAGE_CHARS) });
      pendingChanges = [];
      pendingTools = [];
      continue;
    }
    if (obj.type === 'PLANNER_RESPONSE' && obj.source === 'MODEL') {
      if (Array.isArray(obj.tool_calls)) {
        for (const call of obj.tool_calls) {
          if (!call || typeof call !== 'object') continue;
          const name = String(call.name || '');
          let args = call.args || call.arguments;
          if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
          if ((name === 'edit_file' || name === 'write_file') && args && typeof args.Path === 'string') {
            if (name === 'write_file') {
              const built = buildSimpleDiff('', typeof args.Content === 'string' ? args.Content : '', args.Path);
              const ch = { path: args.Path, kind: 'add', added: built.added, removed: built.removed, diff: built.diff };
              pendingChanges.push(ch);
              allFileChanges.push(ch);
            } else if (Array.isArray(args.Edits)) {
              for (const ed of args.Edits) {
                const built = buildSimpleDiff(ed.Target || '', ed.Replacement || '', args.Path);
                const ch = { path: args.Path, kind: 'update', added: built.added, removed: built.removed, diff: built.diff };
                pendingChanges.push(ch);
                allFileChanges.push(ch);
              }
            } else {
              const built = buildSimpleDiff(args.Target || '', args.Replacement || '', args.Path);
              const ch = { path: args.Path, kind: 'update', added: built.added, removed: built.removed, diff: built.diff };
              pendingChanges.push(ch);
              allFileChanges.push(ch);
            }
          } else if (name) {
            const tool = { type: name === 'run_command' ? 'command' : 'mcp', name, status: 'done', exitCode: null };
            pendingTools.push(tool);
            allTools.push(tool);
          }
        }
      }
      if (typeof obj.content === 'string' && obj.content.trim()) {
        const merged = mergeFileChanges(pendingChanges, { maxFiles: 20 });
        const msg = { role: 'assistant', phase: 'final', content: obj.content.trim().slice(0, MAX_MESSAGE_CHARS) };
        if (merged.length) msg.fileChanges = merged;
        if (pendingTools.length) msg.tools = pendingTools.slice(-8);
        messages.push(msg);
        pendingChanges = [];
        pendingTools = [];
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
    cwd: '',
    agentId: 'antigravity',
    readOnly: !antigravityServiceConfig(),
  };
}

async function sendAntigravityMessage({ prompt, model } = {}) {
  const cfg = antigravityServiceConfig();
  if (!cfg) {
    throw Object.assign(
      new Error('反重力当前为只读浏览模式；需要从反重力环境注册 ANTIGRAVITY_LS_ADDRESS 后才支持远程发起新对话。'),
      { status: 409 },
    );
  }
  const response = await fetch(`http://${cfg.address}/product.v1.ConversationService/CreateConversation`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'x-antigravity-csrf-token': cfg.csrf,
    },
    body: JSON.stringify({
      model: model && MODEL_NAME.test(model) ? model : 'flash',
      prompt: [{ text: prompt }],
    }),
  });
  if (!response.ok) throw new Error(`Antigravity ConversationService returned HTTP ${response.status}`);
  const data = await response.json();
  return { status: 'sent', conversationId: data?.conversation?.id || '' };
}

/* ============================================================================
 * 4. Model catalog & Unified Multi-Agent Discovery
 * ============================================================================ */

function readDefaultCodexModel() {
  try {
    const raw = fs.readFileSync(path.join(os.homedir(), '.codex', 'config.toml'), 'utf8');
    const m = raw.match(/^\s*model\s*=\s*"([^"]+)"/m);
    return m ? m[1].trim() : '';
  } catch {
    return '';
  }
}

function readDefaultClaudeModel() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'settings.json'), 'utf8'));
    return typeof raw?.model === 'string' ? raw.model.trim() : '';
  } catch {
    return '';
  }
}

function modelsForAgent(agentId) {
  if (agentId === 'codex') {
    const def = readDefaultCodexModel();
    return [...new Set([def, 'gpt-5.4', 'gpt-5.3-codex', 'o3'].filter(Boolean))];
  }
  if (agentId === 'claude') {
    const def = readDefaultClaudeModel();
    return [...new Set([def, 'default', 'sonnet', 'opus', 'haiku'].filter(Boolean))];
  }
  if (agentId === 'dsh') {
    return ['default', 'deepseek-chat', 'deepseek-reasoner'];
  }
  if (agentId === 'antigravity') {
    return ['flash', 'pro', 'flash_lite'];
  }
  return [];
}

function discoverLocalAgents({
  desktopAvailable = true,
  claudeDir = defaultClaudeDir(),
  dshDir = defaultDshDir(),
  antigravityDir = defaultAntigravityDir(),
  claudeCli,
  dshCli,
} = {}) {
  const claudeBin = claudeCli === undefined ? resolveCliBinary('claude') : claudeCli;
  const dshBin = dshCli === undefined ? resolveCliBinary('dsh') : dshCli;
  const claudeSessions = listClaudeSessions({ claudeDir, claudeCli: claudeBin, limit: 50 });
  const dshSessions = listDshSessions({ dshDir, dshCli: dshBin, limit: 50 });
  const agySessions = listAntigravitySessions({ antigravityDir, limit: 40 });
  const agyCanWrite = Boolean(antigravityServiceConfig());

  const agents = [
    {
      agentId: 'codex',
      displayName: 'Codex',
      hostId: 'local',
      online: Boolean(desktopAvailable),
      readOnly: false,
      models: modelsForAgent('codex'),
      activeModel: readDefaultCodexModel() || 'default',
      capabilities: ['listSessions', 'dispatchTask', 'observeTask', 'approvalState', 'modelInfo'],
    },
    {
      agentId: 'claude',
      displayName: 'Claude',
      hostId: 'local',
      online: Boolean(claudeBin) || claudeSessions.length > 0,
      readOnly: !claudeBin,
      sessionCount: claudeSessions.length,
      models: modelsForAgent('claude'),
      activeModel: readDefaultClaudeModel() || 'default',
      note: '覆盖 Claude Code 与 Claude 桌面端本地 Code 会话；云端网页聊天无本地 API。',
      capabilities: claudeBin
        ? ['listSessions', 'dispatchTask', 'observeTask', 'modelInfo']
        : ['listSessions', 'observeTask'],
    },
    {
      agentId: 'dsh',
      displayName: 'DSH',
      hostId: 'local',
      online: Boolean(dshBin) || dshSessions.length > 0,
      readOnly: !dshBin,
      sessionCount: dshSessions.length,
      models: modelsForAgent('dsh'),
      activeModel: 'default',
      note: 'DeepSeek Harness 本地引擎',
      capabilities: dshBin
        ? ['listSessions', 'dispatchTask', 'observeTask', 'modelInfo']
        : ['listSessions', 'observeTask'],
    },
    {
      agentId: 'antigravity',
      displayName: '反重力',
      hostId: 'local',
      online: agyCanWrite || agySessions.length > 0,
      readOnly: !agyCanWrite,
      sessionCount: agySessions.length,
      models: modelsForAgent('antigravity'),
      activeModel: 'flash',
      note: agyCanWrite ? 'Antigravity 本地服务已连接' : '可浏览全部本地会话与文件改动（需反重力服务令牌方可新建对话）',
      capabilities: agyCanWrite
        ? ['listSessions', 'dispatchTask', 'observeTask', 'modelInfo']
        : ['listSessions', 'observeTask'],
    },
  ];
  return { hostName: hostName(), agents };
}

function listAgentSessions(agentId, opts = {}) {
  if (agentId === 'claude') return { agent: 'claude', hostName: hostName(), readOnly: !(opts.claudeCli === undefined ? resolveCliBinary('claude') : opts.claudeCli), threads: listClaudeSessions(opts) };
  if (agentId === 'dsh') return { agent: 'dsh', hostName: hostName(), readOnly: !(opts.dshCli === undefined ? resolveCliBinary('dsh') : opts.dshCli), threads: listDshSessions(opts) };
  if (agentId === 'antigravity') return { agent: 'antigravity', hostName: hostName(), readOnly: !antigravityServiceConfig(), threads: listAntigravitySessions(opts) };
  throw Object.assign(new Error('Choose a supported local agent.'), { status: 400 });
}

function readAgentMessages(agentId, threadId, opts = {}) {
  if (agentId === 'claude') return readClaudeSession(threadId, opts);
  if (agentId === 'dsh') return readDshSession(threadId, opts);
  if (agentId === 'antigravity') return readAntigravitySession(threadId, opts);
  throw Object.assign(new Error('Choose a supported local agent.'), { status: 400 });
}

async function sendAgentMessage(agentId, input, opts = {}) {
  if (agentId === 'codex') return sendCodexCliMessage({ ...input, ...opts });
  if (agentId === 'claude') return sendClaudeMessage({ ...input, ...opts });
  if (agentId === 'dsh') return sendDshMessage({ ...input, ...opts });
  if (agentId === 'antigravity') return sendAntigravityMessage(input);
  throw Object.assign(new Error('Choose a supported interactive local agent.'), { status: 400 });
}

async function runSecondLook({ selfAgent = 'codex', reviewers = [], contextSummary = '', focus = '', cwd = '' } = {}, opts = {}) {
  const validReviewers = (Array.isArray(reviewers) ? reviewers : [])
    .filter(id => typeof id === 'string' && ['codex', 'claude', 'dsh'].includes(id) && id !== selfAgent)
    .slice(0, 3);
  if (!validReviewers.length) {
    throw Object.assign(new Error('Choose at least one other online agent to review.'), { status: 400 });
  }
  const cleanContext = String(contextSummary || '').trim().slice(0, 5000);
  const cleanFocus = String(focus || '').trim().slice(0, 500);
  const prompt = [
    `[独立复核请求 · 来自 ${selfAgent} 对话]`,
    cwd ? `工作目录：${cwd}` : '',
    cleanFocus ? `用户指定重点检查：${cleanFocus}` : '',
    cleanContext ? `最近上下文与产出：\n${cleanContext}` : '',
    '',
    '请以只读审查视角独立检查一遍：1) 最关键的问题或隐患；2) 遗漏的边界情况；3) 具体的修改建议（首行先给总体结论）。',
  ].filter(Boolean).join('\n');

  const results = await Promise.all(
    validReviewers.map(async reviewerId => {
      const displayName = reviewerId === 'codex' ? 'Codex' : reviewerId === 'claude' ? 'Claude' : 'DSH';
      try {
        const res = await sendAgentMessage(
          reviewerId,
          { threadId: '__new__', prompt, cwd, permissionMode: 'plan' },
          opts,
        );
        return {
          agentId: reviewerId,
          displayName,
          ok: true,
          opinion: (res.reply || '（未返回审查意见）').slice(0, 6000),
        };
      } catch (err) {
        return {
          agentId: reviewerId,
          displayName,
          ok: false,
          opinion: err instanceof Error ? err.message : '复核请求失败',
        };
      }
    }),
  );
  return { hostName: hostName(), selfAgent, focus: cleanFocus, reviews: results };
}

module.exports = {
  hostName,
  resolveCliBinary,
  listClaudeSessions,
  readClaudeSession,
  sendClaudeMessage,
  sendCodexCliMessage,
  runSecondLook,
  listDshSessions,
  readDshSession,
  sendDshMessage,
  listAntigravitySessions,
  readAntigravitySession,
  sendAntigravityMessage,
  listAgentSessions,
  readAgentMessages,
  sendAgentMessage,
  discoverLocalAgents,
};
