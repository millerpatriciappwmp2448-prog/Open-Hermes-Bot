'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFile, execFileSync, spawn } = require('node:child_process');
const { buildSimpleDiff, mergeFileChanges, parseApplyPatch, projectName } = require('./messages.cjs');

const SESSION_ID = /^[a-zA-Z0-9_-]{1,160}$/;
const MODEL_NAME = /^[a-zA-Z0-9._:/[\]-]{1,120}$/;
const MAX_SCAN_FILES = 120;
const MAX_SESSION_BYTES = 2 * 1024 * 1024;
const MAX_META_READ_BYTES = 128 * 1024;
const MAX_MESSAGE_CHARS = 4000;
const CLI_TIMEOUT_MS = Number(process.env.HERMES_AGENT_IDLE_TIMEOUT_MS) > 0
  ? Number(process.env.HERMES_AGENT_IDLE_TIMEOUT_MS)
  : 900_000;
const CLI_MAX_RUNTIME_MS = Number(process.env.HERMES_AGENT_MAX_RUNTIME_MS) > 0
  ? Number(process.env.HERMES_AGENT_MAX_RUNTIME_MS)
  : 3_600_000;
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const SESSION_SUMMARY_CACHE = new Map();
const MAX_SUMMARY_CACHE_ENTRIES = 500;
const CLI_BINARY_CACHE = new Map();
const CLI_CACHE_TTL_MS = 15_000;

function invalidateToolDiscoveryCache() {
  CLI_BINARY_CACHE.clear();
}

function readCachedSummary(cacheKey, mtimeMs, size, compute) {
  const hit = SESSION_SUMMARY_CACHE.get(cacheKey);
  if (hit && hit.mtimeMs === mtimeMs && hit.size === size) {
    return hit.value ? { ...hit.value } : null;
  }
  const value = compute();
  if (SESSION_SUMMARY_CACHE.size >= MAX_SUMMARY_CACHE_ENTRIES) {
    SESSION_SUMMARY_CACHE.delete(SESSION_SUMMARY_CACHE.keys().next().value);
  }
  SESSION_SUMMARY_CACHE.set(cacheKey, { mtimeMs, size, value: value ? { ...value } : null });
  return value ? { ...value } : null;
}

function defaultClaudeDir() {
  return process.env.HERMES_CLAUDE_PROJECTS_DIR || path.join(os.homedir(), '.claude', 'projects');
}

function defaultDshDir() {
  return process.env.HERMES_DSH_SESSIONS_DIR || path.join(os.homedir(), '.dsh', 'sessions');
}

function defaultAntigravityDir() {
  return process.env.HERMES_ANTIGRAVITY_BRAIN_DIR || path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
}

function defaultAntigravityCliDir() {
  return process.env.HERMES_ANTIGRAVITY_CLI_BRAIN_DIR || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain');
}

function resolveAntigravityDirs(antigravityDir) {
  if (antigravityDir !== undefined) {
    return antigravityDir ? [antigravityDir] : [];
  }
  return [...new Set([defaultAntigravityDir(), defaultAntigravityCliDir()].filter(Boolean))];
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

function resolveCliBinary(name, opts = {}) {
  const forceRefresh = opts.forceRefresh === true;
  const envKey = `HERMES_${name.toUpperCase()}_BIN`;
  if (process.env[envKey] && fs.existsSync(process.env[envKey])) return process.env[envKey];
  const now = Date.now();
  if (!forceRefresh) {
    const cached = CLI_BINARY_CACHE.get(name);
    if (cached && now - cached.checkedAt < CLI_CACHE_TTL_MS) {
      if (!cached.value || fs.existsSync(cached.value)) {
        return cached.value;
      }
      CLI_BINARY_CACHE.delete(name);
    }
  }
  const candidates = [];
  if (process.platform === 'win32') {
    const home = os.homedir();
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const pathDirs = (process.env.PATH || '').split(';').filter(Boolean);
    if (name === 'claude') {
      // Prefer real npm / native Claude binaries over ~/.claude/bin zh-cn PowerShell wrappers
      // whose param($PassThruArgs) collides with short flags like -p.
      candidates.push(
        path.join('D:\\npm-global', 'claude.ps1'),
        path.join('D:\\npm-global', 'claude.cmd'),
        path.join(appData, 'npm', 'claude.ps1'),
        path.join(appData, 'npm', 'claude.cmd'),
        path.join(localAppData, 'Programs', 'claude', 'claude.exe'),
        path.join(home, '.local', 'bin', 'claude.exe'),
      );
      for (const dir of pathDirs) {
        if (dir.toLowerCase().includes('\\.claude\\bin')) continue;
        candidates.push(path.join(dir, 'claude.ps1'), path.join(dir, 'claude.exe'), path.join(dir, 'claude.cmd'));
      }
      candidates.push(
        path.join(home, '.claude', 'bin', 'claude.cmd'),
        path.join(home, '.claude', 'bin', 'claude.ps1'),
      );
    } else if (name === 'dsh') {
      candidates.push(
        path.join('D:\\npm-global', 'dsh.ps1'),
        path.join('D:\\npm-global', 'dsh.cmd'),
        path.join(appData, 'npm', 'dsh.ps1'),
        path.join(appData, 'npm', 'dsh.cmd'),
        path.join(home, '.dsh', 'bin', 'dsh.exe'),
        path.join(localAppData, 'Programs', 'dsh', 'dsh.exe'),
      );
      for (const dir of pathDirs) {
        candidates.push(path.join(dir, `${name}.ps1`), path.join(dir, `${name}.exe`), path.join(dir, `${name}.cmd`));
      }
    } else if (name === 'agy') {
      candidates.push(
        path.join(localAppData, 'agy', 'bin', 'agy.exe'),
        path.join(localAppData, 'Programs', 'agy', 'agy.exe'),
        path.join(home, '.local', 'bin', 'agy.exe'),
      );
      for (const dir of pathDirs) {
        candidates.push(path.join(dir, 'agy.exe'), path.join(dir, 'agy.cmd'), path.join(dir, 'agy.ps1'));
      }
    } else {
      candidates.push(
        path.join(appData, 'npm', `${name}.ps1`),
        path.join(appData, 'npm', `${name}.cmd`),
        path.join(home, '.local', 'bin', `${name}.exe`),
      );
      for (const dir of pathDirs) {
        candidates.push(path.join(dir, `${name}.ps1`), path.join(dir, `${name}.exe`), path.join(dir, `${name}.cmd`));
      }
    }
  } else {
    const home = os.homedir();
    if (name === 'agy') {
      candidates.push(path.join(home, '.local', 'bin', 'agy'));
    } else {
      candidates.push(path.join(home, '.local', 'bin', name));
    }
    const pathDirs = (process.env.PATH || '').split(':').filter(Boolean);
    for (const dir of pathDirs) candidates.push(path.join(dir, name));
  }
  let resolved = null;
  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate)) {
        resolved = candidate;
        break;
      }
    } catch {
      // Ignore inaccessible path entries.
    }
  }
  CLI_BINARY_CACHE.set(name, { value: resolved, checkedAt: now });
  return resolved;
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

function resolveNpmPs1Target(ps1Path) {
  try {
    const raw = fs.readFileSync(ps1Path, 'utf8');
    const exeMatch = raw.match(/\$basedir\/(node_modules\/[^\s"']+\.exe)/i);
    if (exeMatch) {
      const candidate = path.resolve(path.dirname(ps1Path), exeMatch[1]);
      if (fs.existsSync(candidate)) return { kind: 'exe', target: candidate };
    }
    const jsMatch = raw.match(/\$basedir\/(node_modules\/[^\s"']+\.(?:c?m?js))/i);
    if (jsMatch) {
      const candidate = path.resolve(path.dirname(ps1Path), jsMatch[1]);
      if (fs.existsSync(candidate)) return { kind: 'js', target: candidate };
    }
    return null;
  } catch {
    return null;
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
    const npmTarget = isPs1 ? resolveNpmPs1Target(binPath) : null;
    let exe;
    let finalArgs;
    if (isJs) {
      exe = process.execPath;
      finalArgs = [binPath, ...args];
    } else if (npmTarget?.kind === 'exe') {
      exe = npmTarget.target;
      finalArgs = args;
    } else if (npmTarget?.kind === 'js') {
      exe = process.execPath;
      finalArgs = [npmTarget.target, ...args];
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
    const startedAt = Date.now();
    let lastActivityAt = startedAt;
    let lastProgressLine = '';
    const cleanup = () => {
      clearTimeout(idleTimer);
      clearTimeout(hardTimer);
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

    const onTimeout = reason => {
      if (settled) return;
      settled = true;
      cleanup();
      killProcessTree(child);
      const elapsedSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      const idleSec = Math.max(1, Math.round((Date.now() - lastActivityAt) / 1000));
      const errTail = stderr
        .split(/\r?\n/)
        .map(s => s.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '').trim())
        .filter(Boolean)
        .at(-1) || '';
      const hint = reason === 'max_runtime'
        ? `总耗时已达 ${elapsedSec}s 上限`
        : (!stdout.trim() && !stderr.trim())
          ? `等待 ${elapsedSec}s 无任何输出，可能是当前模型接口或本地代理响应超时`
          : `已运行 ${elapsedSec}s，最近 ${idleSec}s 无新输出`;
      const detailTail = (errTail || lastProgressLine || '').slice(0, 120);
      const fullMsg = detailTail
        ? `Agent CLI timed out while processing the message (${hint}；最后状态：${detailTail}).`
        : `Agent CLI timed out while processing the message (${hint}).`;
      reject(Object.assign(new Error(fullMsg), { ambiguous: true, timedOut: true }));
    };
    let idleTimer = setTimeout(() => onTimeout('idle'), timeoutMs);
    const hardLimitMs = Math.max(timeoutMs, CLI_MAX_RUNTIME_MS);
    const hardTimer = setTimeout(() => onTimeout('max_runtime'), hardLimitMs);
    const touchActivity = () => {
      if (settled) return;
      lastActivityAt = Date.now();
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => onTimeout('idle'), timeoutMs);
    };

    const emitProgress = (rawChunk, source) => {
      const lines = rawChunk
        .split(/\r?\n/)
        .map(s => s.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '').trim())
        .filter(Boolean);
      const lastLine = lines.at(-1) || '';
      if (!lastLine) return;
      if (!lastLine.startsWith('{')) {
        lastProgressLine = lastLine.slice(0, 140);
      }
      if (typeof onProgress !== 'function') return;
      try {
        const res = onProgress({
          source,
          rawChunk,
          lines,
          lastLine: lastLine.slice(0, 140),
          preview: stdout.trim().slice(-600),
          setStatusLine: s => {
            if (typeof s === 'string' && s.trim()) lastProgressLine = s.trim().slice(0, 140);
          },
        });
        if (typeof res === 'string' && res.trim()) lastProgressLine = res.trim().slice(0, 140);
      } catch {}
    };

    const MAX_STDOUT_CHARS = 2 * 1024 * 1024;
    child.stdout.on('data', chunk => {
      touchActivity();
      const str = chunk.toString('utf8');
      stdout += str;
      if (stdout.length > MAX_STDOUT_CHARS) {
        const sliced = stdout.slice(-MAX_STDOUT_CHARS);
        const nl = sliced.indexOf('\n');
        stdout = nl >= 0 ? sliced.slice(nl + 1) : sliced;
      }
      emitProgress(str, 'stdout');
    });
    child.stderr.on('data', chunk => {
      touchActivity();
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
        let readable = '';
        if (stdout.includes('"type"')) {
          const parsed = parseClaudeStreamOutput(stdout);
          if (parsed.sawJsonEvent && parsed.reply) {
            readable = parsed.apiErrorStatus
              ? `${parsed.reply} (HTTP ${parsed.apiErrorStatus})`
              : parsed.reply;
          }
        }
        const detail = (readable || stderr || stdout || `exit code ${code}`).trim().slice(0, 300);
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

function readHeadAndTail(filePath, { headBytes = 64 * 1024, tailBytes = 3 * 1024 * 1024 } = {}) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    if (stat.size <= headBytes + tailBytes) {
      const buf = Buffer.alloc(stat.size);
      fs.readSync(fd, buf, 0, stat.size, 0);
      return { truncated: false, head: '', tail: buf.toString('utf8') };
    }
    const headBuf = Buffer.alloc(headBytes);
    const tailBuf = Buffer.alloc(tailBytes);
    fs.readSync(fd, headBuf, 0, headBytes, 0);
    fs.readSync(fd, tailBuf, 0, tailBytes, stat.size - tailBytes);
    let tailText = tailBuf.toString('utf8');
    const firstNewline = tailText.indexOf('\n');
    if (firstNewline >= 0) tailText = tailText.slice(firstNewline + 1);
    return { truncated: true, head: headBuf.toString('utf8'), tail: tailText };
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
  const cached = readCachedSummary(`claude:${entry.file}`, entry.mtimeMs, entry.size || 0, () => {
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
        const prompt = cleanUserNoise(extractTextFromClaudeContent(obj.message.content));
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
      readOnly: false,
    };
  });
  return cached ? { ...cached, readOnly: !canWrite } : null;
}

const DISK_LIVE_WINDOW_MS = 120_000;
const DSH_OPEN_TURN_WINDOW_MS = 10 * 60_000;

function readTailLines(filePath, maxBytes = 12 * 1024) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.size) return [];
    const readLen = Math.min(stat.size, maxBytes);
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(readLen);
      fs.readSync(fd, buf, 0, readLen, Math.max(0, stat.size - readLen));
      return buf.toString('utf8').split(/\r?\n/).map(l => l.trim()).filter(l => l.startsWith('{'));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return [];
  }
}

function readCodexWriterLockSet(codexSessionsDir) {
  const locked = new Set();
  if (!codexSessionsDir) return locked;
  const lockDir = path.join(path.dirname(codexSessionsDir), 'thread-writer-locks');
  if (!fs.existsSync(lockDir)) return locked;
  try {
    const now = Date.now();
    for (const ent of fs.readdirSync(lockDir, { withFileTypes: true })) {
      if (!ent.isFile()) continue;
      const full = path.join(lockDir, ent.name);
      try {
        const st = fs.statSync(full);
        if (now - st.mtimeMs > 10 * 60_000) continue;
      } catch {
        continue;
      }
      const id = ent.name.replace(/\.lock$/i, '').trim();
      if (id) locked.add(id);
    }
  } catch {
    // Ignore unreadable lock dir.
  }
  return locked;
}

function extractCodexParentFromSource(sourceRaw) {
  if (!sourceRaw || typeof sourceRaw !== 'string' || !sourceRaw.includes('subagent')) return null;
  try {
    const parsed = JSON.parse(sourceRaw);
    const ts = parsed?.subagent?.thread_spawn;
    if (ts && typeof ts.parent_thread_id === 'string' && ts.parent_thread_id.trim()) {
      return {
        parentId: ts.parent_thread_id.trim(),
        nickname: typeof ts.agent_nickname === 'string' ? ts.agent_nickname.trim() : '',
      };
    }
  } catch {
    // Ignore malformed source JSON.
  }
  return null;
}

function readCodexActiveParentsFromSqlite(codexSessionsDir = defaultCodexSessionsDir(), { now = Date.now(), codexLocks = null } = {}) {
  const parents = new Map();
  if (!codexSessionsDir) return parents;
  const dbPath = path.join(path.dirname(codexSessionsDir), 'state_5.sqlite');
  if (!fs.existsSync(dbPath)) return parents;
  let db = null;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(dbPath, { readOnly: true });
    const cutoffSec = Math.floor((now - 10 * 60_000) / 1000);
    const stmt = db.prepare(
      "SELECT id, source, rollout_path, updated_at, agent_nickname FROM threads WHERE archived = 0 AND source LIKE '%subagent%' AND updated_at >= ? ORDER BY updated_at DESC LIMIT 60",
    );
    const rows = stmt.all(cutoffSec);
    const locks = codexLocks || readCodexWriterLockSet(codexSessionsDir);
    for (const row of rows) {
      const id = typeof row.id === 'string' ? row.id.trim() : '';
      if (!id) continue;
      const meta = extractCodexParentFromSource(row.source);
      if (!meta) continue;
      const rolloutPath = typeof row.rollout_path === 'string' ? row.rollout_path.replace(/^\\\\\?\\/, '') : '';
      const updatedMs = (Number(row.updated_at) || 0) * 1000;
      let isActive = false;
      if (rolloutPath && fs.existsSync(rolloutPath)) {
        try {
          const st = fs.statSync(rolloutPath);
          const live = detectLiveDiskActivity('codex', id, rolloutPath, Math.max(st.mtimeMs, updatedMs), { now, codexLocks: locks });
          isActive = Boolean(live);
        } catch {
          isActive = locks.has(id) || (now - updatedMs <= DISK_LIVE_WINDOW_MS);
        }
      } else {
        isActive = locks.has(id) || (now - updatedMs <= DISK_LIVE_WINDOW_MS);
      }
      if (!isActive) continue;
      const prev = parents.get(meta.parentId) || { count: 0, names: [] };
      prev.count += 1;
      const label = (typeof row.agent_nickname === 'string' && row.agent_nickname.trim()) || meta.nickname;
      if (label && !prev.names.includes(label) && prev.names.length < 4) {
        prev.names.push(label);
      }
      parents.set(meta.parentId, prev);
    }
  } catch {
    // Gracefully ignore missing node:sqlite or locked/older schema DBs.
  } finally {
    try { db?.close(); } catch {}
  }
  return parents;
}

function dshEventData(obj) {
  return obj && obj.data && typeof obj.data === 'object' ? obj.data : (obj || {});
}

function inspectDshTailActivity(lines, mtimeMs, now = Date.now()) {
  if (!mtimeMs || now - mtimeMs > DSH_OPEN_TURN_WINDOW_MS) return null;
  if (!Array.isArray(lines) || !lines.length) {
    return now - mtimeMs <= DISK_LIVE_WINDOW_MS
      ? { running: true, doing: '电脑端正在运行…' }
      : null;
  }

  const passiveTypes = new Set([
    'workspace/changes',
    'session/title',
    'token/usage',
    'context/pressure',
    'inbox/queued',
    'model/selection',
    'sandbox/mode',
    'approval/state',
  ]);
  const terminalTypes = new Set([
    'turn/end',
    'turn/aborted',
    'session/end-seed',
    'session/idle',
    'agent/idle',
  ]);
  const headerOnlyTypes = new Set([
    'session',
    'agent-preset/selected',
    'subagent/descriptor',
    'system/message',
  ]);

  let sawOpenTurnEvent = false;
  let lastMeaningful = null;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    let obj;
    try { obj = JSON.parse(lines[i]); } catch { continue; }
    if (!obj || typeof obj !== 'object') continue;
    const tp = String(obj.type || '');
    if (!tp || passiveTypes.has(tp)) continue;
    if (terminalTypes.has(tp)) return null;
    if (!lastMeaningful) lastMeaningful = obj;
    if (!headerOnlyTypes.has(tp)) {
      sawOpenTurnEvent = true;
      break;
    }
  }

  if (!sawOpenTurnEvent || !lastMeaningful) return null;
  const tp = String(lastMeaningful.type || '');
  const d = dshEventData(lastMeaningful);

  if (tp === 'tool/call') {
    return {
      running: true,
      doing: d.name ? `正在调用工具：${String(d.name)}` : '正在执行工具…',
    };
  }
  if (tp === 'job/registered') {
    const label = d.label || d.kind;
    return {
      running: true,
      doing: label ? `正在执行：${String(label).replace(/\s+/g, ' ').slice(0, 60)}` : '电脑端正在执行后台任务…',
    };
  }
  if (tp === 'job/settled' || tp === 'tool/result' || tp === 'step/end') {
    return { running: true, doing: '电脑端正在继续推理…' };
  }
  if (tp === 'user/message' || tp === 'turn/start' || tp === 'step/start' || tp === 'inbox/claimed' || tp === 'agent/created') {
    return { running: true, doing: '电脑端正在思考并生成…' };
  }
  if (tp === 'assistant/attempt') {
    return { running: true, doing: '电脑端正在生成回复…' };
  }
  if (tp === 'assistant/message') {
    const content = d.message?.content;
    if (Array.isArray(content)) {
      const toolPart = content.find(part => part && part.type === 'tool-call');
      if (toolPart) {
        return {
          running: true,
          doing: toolPart.name ? `正在调用工具：${String(toolPart.name)}` : '电脑端正在运行…',
        };
      }
      const hasText = content.some(part => part && (part.type === 'text' || part.type === 'output_text') && String(part.text || '').trim());
      if (!hasText && content.some(part => part && part.type === 'reasoning')) {
        return { running: true, doing: '电脑端正在思考…' };
      }
    }
    if (now - mtimeMs <= DISK_LIVE_WINDOW_MS) {
      return { running: true, doing: '电脑端正在输出回复…' };
    }
    return null;
  }
  return now - mtimeMs <= DISK_LIVE_WINDOW_MS
    ? { running: true, doing: '电脑端正在运行…' }
    : null;
}

function detectLiveDiskActivity(agentId, sessionId, filePath, mtimeMs, { now = Date.now(), codexLocks = null } = {}) {
  if (agentId === 'dsh') {
    if (!mtimeMs || now - mtimeMs > DSH_OPEN_TURN_WINDOW_MS) return null;
    let lines = [];
    try {
      if (String(filePath).endsWith('.jsonl')) {
        lines = readTailLines(filePath, 64 * 1024);
      } else {
        const buf = fs.readFileSync(filePath);
        lines = decompressMultiFrameZstd(buf, 12, 0);
      }
    } catch {
      return null;
    }
    return inspectDshTailActivity(lines, mtimeMs, now);
  }

  const isLockedCodex = agentId === 'codex' && Boolean(codexLocks && codexLocks.has(sessionId));
  if (!isLockedCodex && (!mtimeMs || now - mtimeMs > DISK_LIVE_WINDOW_MS)) return null;

  const lines = readTailLines(filePath);
  if (lines.length === 0) return { running: true, doing: '电脑端正在运行…' };
  let lastObj = null;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try { lastObj = JSON.parse(lines[i]); break; } catch { /* ignore partial trailing line */ }
  }
  if (!lastObj || typeof lastObj !== 'object') return isLockedCodex ? { running: true, doing: '电脑端正在运行…' } : null;

  if (agentId === 'codex') {
    const p = lastObj.payload || {};
    if (lastObj.type === 'event_msg' && (p.type === 'task_complete' || p.type === 'turn_aborted')) return null;
    if (lastObj.type === 'response_item' && p.type === 'reasoning' && Array.isArray(p.summary)) {
      const txt = p.summary.map(s => s?.text || '').join(' ').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
      return { running: true, doing: txt ? `正在思考：${txt.slice(0, 60)}` : '电脑端正在思考…' };
    }
    if (lastObj.type === 'response_item' && (p.type === 'custom_tool_call' || p.type === 'function_call')) {
      return { running: true, doing: `正在调用工具：${String(p.name || 'tool')}` };
    }
    return { running: true, doing: '电脑端正在运行…' };
  }

  if (agentId === 'claude') {
    if (lastObj.type === 'result') return null;
    if (lastObj.type === 'assistant' && lastObj.message?.stop_reason === 'end_turn') return null;
    return { running: true, doing: '电脑端正在运行…' };
  }

  if (agentId === 'antigravity') {
    const st = String(lastObj.status || '').toUpperCase();
    if (st === 'IN_PROGRESS' || st === 'RUNNING' || st === 'PENDING') {
      return { running: true, doing: '电脑端正在运行…' };
    }
    if (st === 'ERROR' || st === 'FAILED' || st === 'CANCELLED' || st === 'ABORTED' || st === 'IDLE') {
      return null;
    }
    if (lastObj.type === 'ERROR_MESSAGE' || lastObj.type === 'SYSTEM_MESSAGE' || lastObj.type === 'SUGGESTED_RESPONSES') {
      return null;
    }
    if (lastObj.type === 'PLANNER_RESPONSE' && !Array.isArray(lastObj.tool_calls)) {
      return null;
    }
    if (lastObj.type === 'PLANNER_RESPONSE' && Array.isArray(lastObj.tool_calls) && lastObj.tool_calls.length > 0) {
      const tool = String(lastObj.tool_calls[0]?.name || 'tool');
      return { running: true, doing: `正在调用工具：${tool}` };
    }
    if (lastObj.type === 'USER_INPUT') {
      return { running: true, doing: '电脑端正在分析并回复…' };
    }
    if (lastObj.type === 'GENERIC' && (!mtimeMs || now - mtimeMs <= 25_000)) {
      return { running: true, doing: '电脑端正在运行…' };
    }
    return null;
  }

  return null;
}

function listClaudeSessions({ claudeDir = defaultClaudeDir(), claudeCli, limit = 50 } = {}) {
  const bin = claudeCli === undefined ? resolveCliBinary('claude') : claudeCli;
  const canWrite = Boolean(bin);
  const files = walkFiles(claudeDir, name => name.endsWith('.jsonl') && !name.startsWith('.'), Math.min(Math.max(limit * 2, 40), MAX_SCAN_FILES));
  const sessions = [];
  const seen = new Set();
  const now = Date.now();
  for (const entry of files) {
    const summary = summarizeClaudeFile(entry, canWrite);
    if (!summary || seen.has(summary.id)) continue;
    seen.add(summary.id);
    const live = detectLiveDiskActivity('claude', summary.id, entry.file, entry.mtimeMs, { now });
    sessions.push(live ? { ...summary, status: { type: 'active' }, running: true, doing: live.doing } : summary);
    if (sessions.length >= limit) break;
  }
  return sessions;
}

function findClaudeSessionFile(sessionId, claudeDir) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return null;
  const directName = `${sessionId}.jsonl`;
  if (claudeDir && fs.existsSync(claudeDir)) {
    try {
      for (const dir of fs.readdirSync(claudeDir, { withFileTypes: true })) {
        if (!dir.isDirectory()) continue;
        const direct = path.join(claudeDir, dir.name, directName);
        if (fs.existsSync(direct)) {
          const stat = fs.statSync(direct);
          return { file: direct, mtimeMs: stat.mtimeMs, size: stat.size };
        }
      }
    } catch {
      // Fall back to walkFiles.
    }
  }
  const files = walkFiles(claudeDir, name => name.endsWith('.jsonl') && !name.startsWith('.'), MAX_SCAN_FILES * 4);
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
  const { truncated, head, tail } = readHeadAndTail(entry.file, { headBytes: 64 * 1024, tailBytes: 3 * 1024 * 1024 });
  const messages = [];
  const allFileChanges = [];
  const allTools = [];
  let title = sessionId;
  let cwd = '';

  if (truncated && head) {
    for (const rawLine of head.split('\n')) {
      const line = rawLine.trim();
      if (!line || !line.startsWith('{')) continue;
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      if (!obj || typeof obj !== 'object') continue;
      if (!cwd && typeof obj.cwd === 'string' && obj.cwd.trim()) cwd = obj.cwd.trim();
      if (obj.type === 'custom-title') {
        const candidate = obj.customTitle || obj.title;
        if (typeof candidate === 'string' && candidate.trim()) title = candidate.trim();
      } else if (title === sessionId && obj.type === 'user' && obj.message) {
        const content = cleanUserNoise(extractTextFromClaudeContent(obj.message.content));
        if (content && !content.startsWith('<command-')) {
          title = content.replace(/\s+/g, ' ').slice(0, 120);
        }
      }
      if (cwd && title !== sessionId) break;
    }
  }

  for (const rawLine of tail.split('\n')) {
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

function parseClaudeStreamOutput(stdout) {
  let sawJsonEvent = false;
  let sessionId = '';
  let resultText = '';
  let lastAssistantText = '';
  let isError = false;
  let apiErrorStatus = null;

  for (const rawLine of String(stdout || '').split('\n')) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('{')) continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    if (!obj || typeof obj !== 'object' || typeof obj.type !== 'string') continue;
    sawJsonEvent = true;
    if (typeof obj.session_id === 'string' && SESSION_ID.test(obj.session_id.trim())) {
      sessionId = obj.session_id.trim();
    }
    if (obj.type === 'assistant' && obj.message) {
      const text = extractTextFromClaudeContent(obj.message.content);
      if (text) lastAssistantText = text;
    } else if (obj.type === 'result') {
      if (typeof obj.result === 'string' && obj.result.trim()) {
        resultText = obj.result.trim();
      }
      if (obj.is_error === true || obj.subtype === 'error' || obj.subtype === 'error_during_execution') {
        isError = true;
      }
      if (obj.api_error_status != null) {
        apiErrorStatus = obj.api_error_status;
      }
    }
  }

  return {
    sawJsonEvent,
    sessionId,
    reply: (resultText || lastAssistantText || '').trim(),
    isError,
    apiErrorStatus,
  };
}

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp)$/i;

function extractAttachmentContext(attachments) {
  const imagePaths = [];
  const dirSet = new Set();
  if (!Array.isArray(attachments)) return { imagePaths, extraDirs: [] };
  for (const att of attachments.slice(0, 6)) {
    const filePath = typeof att?.path === 'string' ? att.path.trim() : '';
    if (!filePath || !fs.existsSync(filePath)) continue;
    const dir = path.dirname(filePath);
    if (dir && fs.existsSync(dir)) dirSet.add(dir);
    const mime = typeof att?.mime === 'string' ? att.mime.toLowerCase() : '';
    if (mime.startsWith('image/') || IMAGE_EXT_RE.test(filePath)) {
      imagePaths.push(filePath);
    }
  }
  return { imagePaths, extraDirs: Array.from(dirSet) };
}

const VALID_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh']);

function normalizeEffort(raw) {
  if (typeof raw !== 'string') return '';
  const clean = raw.trim().toLowerCase();
  return VALID_EFFORTS.has(clean) ? clean : '';
}

async function sendClaudeMessage({ threadId, prompt, model, cwd, permissionMode, reasoningEffort, attachments, signal, onProgress, claudeDir = defaultClaudeDir(), claudeCli } = {}) {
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

  const args = ['--print', '--verbose', '--output-format', 'stream-json'];
  if (existingSessionId) {
    args.push('--resume', existingSessionId);
  }
  if (model && model !== 'default' && MODEL_NAME.test(model)) {
    args.push('--model', model);
  }
  const effort = normalizeEffort(reasoningEffort);
  if (effort) {
    args.push('--effort', effort === 'xhigh' ? 'high' : effort);
  }
  if (permissionMode === 'autoEdit') {
    args.push('--permission-mode', 'acceptEdits');
  } else if (permissionMode === 'fullAuto') {
    args.push('--permission-mode', 'bypassPermissions');
  } else if (permissionMode === 'plan') {
    args.push('--permission-mode', 'plan');
  }
  const { extraDirs } = extractAttachmentContext(attachments);
  for (const dir of extraDirs) {
    args.push('--add-dir', dir);
  }

  let livePreview = '';
  let lineBuffer = '';
  const reportProgress = (payload, setStatusLine) => {
    if (typeof setStatusLine === 'function' && payload?.lastLine) {
      setStatusLine(payload.lastLine);
    }
    if (typeof onProgress === 'function') {
      onProgress(payload);
    }
  };
  const { stdout } = await spawnCliWithStdin(bin, args, prompt, {
    cwd: resolvedCwd,
    signal,
    onProgress: info => {
      const setStatusLine = info?.setStatusLine;
      if (info?.source === 'stderr') {
        const cleaned = String(info.lastLine || '').trim();
        if (cleaned && !cleaned.startsWith('[claude-code:unrecognized_model]')) {
          reportProgress({ source: 'stderr', lastLine: cleaned.slice(0, 140), preview: livePreview }, setStatusLine);
        }
        return;
      }
      lineBuffer += String(info?.rawChunk || '');
      const parts = lineBuffer.split(/\r?\n/);
      lineBuffer = parts.pop() || '';
      for (const rawLine of parts) {
        const line = rawLine.trim();
        if (!line) continue;
        if (!line.startsWith('{')) {
          livePreview = (livePreview ? `${livePreview}\n${line}` : line).slice(-3500);
          reportProgress({ source: 'stdout', lastLine: line.slice(0, 140), preview: livePreview }, setStatusLine);
          continue;
        }
        let ev;
        try { ev = JSON.parse(line); } catch { continue; }
        if (!ev || typeof ev !== 'object') continue;
        if (ev.type === 'system' && ev.subtype === 'init') {
          reportProgress({ source: 'stdout', lastLine: 'Claude 会话已启动，等待模型响应…', preview: livePreview }, setStatusLine);
        } else if (ev.type === 'system' && ev.subtype === 'thinking_tokens') {
          const tok = Number(ev.estimated_tokens) || 0;
          reportProgress({ source: 'stdout', lastLine: tok > 0 ? `正在深度思考… (${tok} tokens)` : '正在思考…', preview: livePreview }, setStatusLine);
        } else if (ev.type === 'system' && (ev.subtype === 'api_retry' || ev.error)) {
          const reason = String(ev.error?.message || ev.error || ev.message || '上游接口重试中').slice(0, 90);
          reportProgress({ source: 'stdout', lastLine: `模型接口重试：${reason}`, preview: livePreview }, setStatusLine);
        } else if (ev.type === 'assistant' && ev.message) {
          const content = ev.message.content;
          const text = extractTextFromClaudeContent(content);
          if (text) {
            livePreview = text.slice(-3500);
            reportProgress({
              source: 'stdout',
              lastLine: text.split('\n').filter(Boolean).at(-1)?.slice(0, 140) || '',
              preview: livePreview,
            }, setStatusLine);
          } else if (Array.isArray(content)) {
            const toolUse = content.find(p => p && p.type === 'tool_use' && typeof p.name === 'string');
            if (toolUse) {
              reportProgress({ source: 'stdout', lastLine: `正在调用 ${toolUse.name}`, preview: livePreview }, setStatusLine);
            }
          }
        } else if (ev.type === 'result' && typeof ev.result === 'string' && ev.result.trim()) {
          livePreview = ev.result.trim().slice(-3500);
          reportProgress({
            source: 'stdout',
            lastLine: livePreview.split('\n').filter(Boolean).at(-1)?.slice(0, 140) || '',
            preview: livePreview,
          }, setStatusLine);
        }
      }
    },
  });

  const parsed = parseClaudeStreamOutput(stdout);
  if (parsed.sawJsonEvent && parsed.isError) {
    const statusHint = parsed.apiErrorStatus ? ` (HTTP ${parsed.apiErrorStatus})` : '';
    throw new Error(`${parsed.reply || 'Claude 执行失败'}${statusHint}`.slice(0, 300));
  }
  const replyText = parsed.sawJsonEvent ? (parsed.reply || livePreview || '') : stdout;
  let sessionId = existingSessionId || parsed.sessionId;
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
    reply: replyText.slice(0, 12000),
    ...(sessionId ? { sessionId } : {}),
  };
}

// 2. DeepSeek Harness (DSH) — ~/.dsh/sessions/.../session.v4.jsonl.zstd + dsh CLI

function decompressMultiFrameZstd(buf, maxFrames = 80, headFrames = 1) {
  if (!Buffer.isBuffer(buf) || !buf.length) return [];
  const offsets = [];
  let idx = 0;
  while ((idx = buf.indexOf(ZSTD_MAGIC, idx)) !== -1) {
    offsets.push(idx);
    idx += 4;
  }
  if (!offsets.length) {
    const headSample = buf.subarray(0, Math.min(buf.length, 512)).toString('utf8').trimStart();
    if (headSample.startsWith('{')) {
      const rawLines = buf.toString('utf8').split('\n').map(l => l.trim()).filter(l => l.startsWith('{'));
      if (rawLines.length <= maxFrames) return rawLines;
      const takeHead = Math.min(headFrames, Math.max(0, maxFrames - 1));
      const takeTail = Math.max(1, maxFrames - takeHead);
      return [...rawLines.slice(0, takeHead), ...rawLines.slice(-takeTail)];
    }
    return [];
  }
  if (typeof zlib.zstdDecompressSync !== 'function') return [];
  let selected;
  if (offsets.length <= maxFrames) {
    selected = offsets;
  } else {
    const safeHead = Math.max(0, Math.min(headFrames, maxFrames - 1));
    const tailCount = Math.max(1, maxFrames - safeHead);
    const chosen = new Set([
      ...offsets.slice(0, safeHead),
      ...offsets.slice(-tailCount),
    ]);
    selected = offsets.filter(off => chosen.has(off));
  }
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

function readDshProjCacheMeta(dshDir, sessionId) {
  if (!dshDir || !sessionId || !SESSION_ID.test(sessionId)) return null;
  try {
    const pcFile = path.join(path.dirname(dshDir), 'storages', 'session_projcache', 'sessions', `${sessionId}.json`);
    if (!fs.existsSync(pcFile)) return null;
    const raw = JSON.parse(fs.readFileSync(pcFile, 'utf8'));
    const rows = raw?.record?.rows || {};
    const title = typeof rows.title?.val === 'string' ? rows.title.val.trim() : '';
    const cwd = (typeof rows.workingDirectory?.val === 'string' && rows.workingDirectory.val.trim())
      || (typeof raw?.record?.identity?.cwd === 'string' && raw.record.identity.cwd.trim())
      || '';
    return { title, cwd };
  } catch {
    return null;
  }
}

function collectDshSessionFiles(dshDir) {
  if (!dshDir || !fs.existsSync(dshDir)) return [];
  const found = [];
  let workspaces;
  try {
    workspaces = fs.readdirSync(dshDir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const ws of workspaces) {
    if (!ws.isDirectory()) continue;
    const wsPath = path.join(dshDir, ws.name);
    let sessDirs;
    try {
      sessDirs = fs.readdirSync(wsPath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const sess of sessDirs) {
      if (!sess.isDirectory() || !SESSION_ID.test(sess.name)) continue;
      const sessPath = path.join(wsPath, sess.name);
      let fileNames;
      try {
        fileNames = fs.readdirSync(sessPath);
      } catch {
        continue;
      }
      const bestName = fileNames.find(n => n === 'session.v4.jsonl.zstd')
        || fileNames.find(n => n.endsWith('.jsonl.zstd'))
        || fileNames.find(n => n.endsWith('.jsonl'));
      if (!bestName) continue;
      const full = path.join(sessPath, bestName);
      try {
        const st = fs.statSync(full);
        if (st.size > 0) found.push({ file: full, mtimeMs: st.mtimeMs, size: st.size });
      } catch {
        // Ignore transient files.
      }
    }
  }
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found;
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

function summarizeDshFile(entry, canWrite, dshDir) {
  const dirName = path.basename(path.dirname(entry.file));
  if (!SESSION_ID.test(dirName)) return null;
  const projCache = readDshProjCacheMeta(dshDir, dirName);
  const pcTitle = projCache?.title || '';
  const pcCwd = projCache?.cwd || '';
  const cached = readCachedSummary(`dsh:${entry.file}:${pcTitle}:${pcCwd}`, entry.mtimeMs, entry.size || 0, () => {
    let buf;
    try { buf = fs.readFileSync(entry.file); } catch { return null; }
    const lines = decompressMultiFrameZstd(buf, 28, 8);
    let id = dirName;
    let title = pcTitle;
    let firstUser = '';
    let cwd = pcCwd;
    let isSubagent = false;
    let parentSession = '';
    let subagentLabel = '';

    for (const line of lines) {
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      if (obj.type === 'session') {
        if (typeof obj.id === 'string' && SESSION_ID.test(obj.id)) id = obj.id;
        if (!cwd && typeof obj.cwd === 'string' && obj.cwd.trim()) cwd = obj.cwd.trim();
        if (obj.origin === 'subagent' || Number(obj.delegationDepth) > 0 || (typeof obj.parentSession === 'string' && obj.parentSession.trim())) {
          isSubagent = true;
          parentSession = typeof obj.parentSession === 'string' ? obj.parentSession.trim() : '';
        }
      } else if (obj.type === 'subagent/descriptor' && obj.data && typeof obj.data.label === 'string' && obj.data.label.trim()) {
        subagentLabel = obj.data.label.trim();
      } else if (obj.type === 'session/title' && obj.data && typeof obj.data.title === 'string' && obj.data.title.trim()) {
        title = obj.data.title.trim();
      } else if (obj.type === 'user/message' && !firstUser && obj.data) {
        const text = cleanUserNoise(extractDshContentText(obj.data.content));
        if (text) firstUser = text;
      }
      if (cwd && title && (!isSubagent || subagentLabel)) break;
    }

    const finalTitle = (title || subagentLabel || firstUser || id).replace(/\s+/g, ' ').trim().slice(0, 120);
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
      readOnly: false,
      ...(isSubagent ? { isSubagent: true, parentSession, subagentLabel } : {}),
    };
  });
  return cached ? { ...cached, readOnly: !canWrite } : null;
}

function listDshSessions({ dshDir = defaultDshDir(), dshCli, limit = 50 } = {}) {
  const bin = dshCli === undefined ? resolveCliBinary('dsh') : dshCli;
  const canWrite = Boolean(bin);
  const files = collectDshSessionFiles(dshDir);
  if (!files.length) return [];
  const now = Date.now();
  const maxInspect = Math.max(limit * 3, 120);
  const mainCandidates = [];
  const allMainIds = new Set();
  const activeParents = new Map();
  const orphanRunningSubagents = [];

  for (const entry of files.slice(0, maxInspect)) {
    const summary = summarizeDshFile(entry, canWrite, dshDir);
    if (!summary) continue;
    const live = detectLiveDiskActivity('dsh', summary.id, entry.file, entry.mtimeMs, { now });
    if (summary.isSubagent) {
      if (live) {
        const parentId = summary.parentSession || '';
        if (parentId) {
          const cur = activeParents.get(parentId) || { count: 0, names: [], latestMs: 0, doing: live.doing };
          cur.count += 1;
          if (summary.subagentLabel && !cur.names.includes(summary.subagentLabel) && cur.names.length < 3) {
            cur.names.push(summary.subagentLabel);
          }
          cur.latestMs = Math.max(cur.latestMs, summary.updatedAt || 0);
          activeParents.set(parentId, cur);
        } else {
          orphanRunningSubagents.push({ summary, live });
        }
      }
      continue;
    }
    if (allMainIds.has(summary.id)) continue;
    allMainIds.add(summary.id);
    mainCandidates.push({ summary, live });
  }

  for (const orphan of orphanRunningSubagents) {
    if (allMainIds.has(orphan.summary.id)) continue;
    allMainIds.add(orphan.summary.id);
    mainCandidates.push(orphan);
  }

  const sessions = [];
  for (const { summary, live } of mainCandidates) {
    const cleanSummary = { ...summary };
    delete cleanSummary.isSubagent;
    delete cleanSummary.parentSession;
    delete cleanSummary.subagentLabel;
    const subInfo = activeParents.get(cleanSummary.id);
    if (live) {
      sessions.push({
        ...cleanSummary,
        status: { type: 'active' },
        running: true,
        doing: subInfo && subInfo.count > 0
          ? `正在协调 ${subInfo.count} 个子代理执行${subInfo.names.length ? `（${subInfo.names.join('、')}）` : ''}`
          : live.doing,
      });
    } else if (subInfo && subInfo.count > 0) {
      const names = subInfo.names.length ? `（${subInfo.names.join('、')}）` : '';
      sessions.push({
        ...cleanSummary,
        status: { type: 'active' },
        running: true,
        updatedAt: Math.max(cleanSummary.updatedAt || 0, subInfo.latestMs || 0),
        doing: `正在协调 ${subInfo.count} 个子代理执行${names}`,
      });
    } else {
      sessions.push(cleanSummary);
    }
    if (sessions.length >= limit) break;
  }
  return sessions;
}

function findDshSessionFile(sessionId, dshDir) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return null;
  if (dshDir && fs.existsSync(dshDir)) {
    try {
      for (const workspace of fs.readdirSync(dshDir, { withFileTypes: true })) {
        if (!workspace.isDirectory()) continue;
        const candidateDir = path.join(dshDir, workspace.name, sessionId);
        if (!fs.existsSync(candidateDir)) continue;
        const files = fs.readdirSync(candidateDir);
        const match = files.find(f => f === 'session.v4.jsonl.zstd')
          || files.find(f => f.endsWith('.jsonl.zstd'))
          || files.find(f => f.endsWith('.jsonl'));
        if (match) {
          const full = path.join(candidateDir, match);
          const stat = fs.statSync(full);
          return { file: full, mtimeMs: stat.mtimeMs, size: stat.size };
        }
      }
    } catch {
      // Fall back to walkFiles.
    }
  }
  const files = walkFiles(dshDir, name => name.endsWith('.jsonl.zstd') || name.endsWith('.jsonl'), MAX_SCAN_FILES * 4);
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
  const lines = decompressMultiFrameZstd(buf, 100, 8);
  const projCache = readDshProjCacheMeta(dshDir, sessionId);
  const messages = [];
  const allFileChanges = [];
  const allTools = [];
  let title = projCache?.title || sessionId;
  let cwd = projCache?.cwd || '';
  let pendingChanges = [];
  let pendingTools = [];

  for (const line of lines) {
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    if (obj.type === 'session' && typeof obj.cwd === 'string' && obj.cwd.trim()) cwd = obj.cwd.trim();
    if (obj.type === 'session/title' && obj.data?.title) title = String(obj.data.title).trim();
    if (obj.type === 'user/message' && obj.data) {
      const text = cleanUserNoise(extractDshContentText(obj.data.content));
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
      let hasToolCallsInTurn = false;
      if (Array.isArray(content)) {
        for (const part of content) {
          if (part && part.type === 'tool-call') {
            hasToolCallsInTurn = true;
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
        const phase = hasToolCallsInTurn && text.length < 360 ? 'progress' : 'final';
        const msg = { role: 'assistant', phase, content: text.slice(0, MAX_MESSAGE_CHARS) };
        if (merged.length) msg.fileChanges = merged;
        if (pendingTools.length && phase === 'final') msg.tools = pendingTools.slice(-8);
        messages.push(msg);
        pendingChanges = [];
        if (phase === 'final') pendingTools = [];
      }
    }
  }

  const live = detectLiveDiskActivity('dsh', sessionId, entry.file, entry.mtimeMs);
  return {
    messages: messages.slice(-limit),
    status: live ? 'active' : 'idle',
    turnStatus: live ? 'inProgress' : 'completed',
    ...(live ? { running: true, doing: live.doing } : {}),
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
      const meta = summarizeDshFile(entry, true, dshDir);
      if (meta?.cwd) resolvedCwd = meta.cwd;
    }
  }
  const pred = name => name.endsWith('.jsonl.zstd') || name.endsWith('.jsonl');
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

function isCodexThreadStoreConflict(err) {
  const text = `${err?.message || ''}\n${err?.stderr || ''}\n${err?.stdout || ''}`;
  return /thread-store conflict|already has an active writer/i.test(text);
}

function isCodexThreadSourceChanged(err) {
  const text = `${err?.message || ''}\n${err?.stderr || ''}\n${err?.stdout || ''}`;
  return /thread source changed during resume|thread\/resume failed|retry with the current thread id or path/i.test(text);
}

function buildCodexExecArgs({ existingSessionId, outFile, resolvedCwd, model, permissionMode, reasoningEffort, imagePaths = [], extraDirs = [] }) {
  const effort = normalizeEffort(reasoningEffort);
  let args;
  if (existingSessionId) {
    args = ['exec', 'resume', '--all', '--skip-git-repo-check', '-o', outFile];
    if (model && model !== 'default' && MODEL_NAME.test(model)) {
      args.push('-m', model);
    }
    if (effort) {
      args.push('-c', `model_reasoning_effort="${effort}"`);
    }
    if (permissionMode === 'plan') {
      args.push('-c', 'sandbox_mode="read-only"', '-c', 'approval_policy="never"');
    } else if (permissionMode === 'autoEdit') {
      args.push('-c', 'sandbox_mode="workspace-write"', '-c', 'approval_policy="never"');
    } else if (permissionMode === 'ask') {
      args.push('-c', 'sandbox_mode="workspace-write"', '-c', 'approval_policy="on-request"');
    } else if (permissionMode === 'fullAuto') {
      args.push('--dangerously-bypass-approvals-and-sandbox');
    }
    for (const img of imagePaths) {
      args.push('-i', img);
    }
    args.push(existingSessionId, '-');
  } else {
    args = ['exec', '--skip-git-repo-check', '-o', outFile];
    if (resolvedCwd) {
      args.push('-C', resolvedCwd);
    }
    for (const dir of extraDirs) {
      args.push('--add-dir', dir);
    }
    if (model && model !== 'default' && MODEL_NAME.test(model)) {
      args.push('-m', model);
    }
    if (effort) {
      args.push('-c', `model_reasoning_effort="${effort}"`);
    }
    if (permissionMode === 'plan') {
      args.push('-s', 'read-only', '-c', 'approval_policy="never"');
    } else if (permissionMode === 'autoEdit') {
      args.push('-s', 'workspace-write', '-c', 'approval_policy="never"');
    } else if (permissionMode === 'fullAuto') {
      args.push('--dangerously-bypass-approvals-and-sandbox');
    } else if (permissionMode === 'ask') {
      args.push('-s', 'workspace-write', '-c', 'approval_policy="on-request"');
    }
    for (const img of imagePaths) {
      args.push('-i', img);
    }
    args.push('-');
  }
  return args;
}

async function sendCodexCliMessage({ threadId, prompt, model, cwd, permissionMode, reasoningEffort, attachments, signal, onProgress, codexCli, codexSessionsDir = defaultCodexSessionsDir(), allowFork = true } = {}) {
  const bin = codexCli === undefined ? resolveCliBinary('codex') : codexCli;
  if (!bin) throw Object.assign(new Error('Codex CLI is not installed on this computer.'), { status: 409 });
  const existingSessionId = threadId && threadId !== '__new__' && SESSION_ID.test(threadId) ? threadId : '';
  let resolvedCwd = cwd && fs.existsSync(cwd) ? cwd : '';
  if (existingSessionId && !resolvedCwd) {
    try {
      const prevMeta = readCodexDiskSession(existingSessionId, { codexSessionsDir, codexCli: bin, limit: 1 });
      if (prevMeta?.cwd && fs.existsSync(prevMeta.cwd)) resolvedCwd = prevMeta.cwd;
    } catch {
      // Ignore if disk session metadata is unavailable.
    }
  }
  const pred = name => name.endsWith('.jsonl');

  const { imagePaths, extraDirs } = extractAttachmentContext(attachments);

  const readCodexRolloutProgress = (activeId, beforeMap) => {
    try {
      if (!codexSessionsDir || !fs.existsSync(codexSessionsDir)) return null;
      let targetFile = '';
      let discoveredId = activeId || '';
      const entries = walkFiles(codexSessionsDir, pred, MAX_SCAN_FILES);
      if (discoveredId) {
        const hit = entries.find(e => extractCodexSessionIdFromFile(e) === discoveredId);
        if (hit) targetFile = hit.file;
      } else if (beforeMap) {
        const created = entries.filter(e => beforeMap.get(e.file) === undefined);
        const updated = entries.filter(e => {
          const prev = beforeMap.get(e.file);
          return prev !== undefined && e.mtimeMs > prev;
        });
        const pick = created[0] || updated[0];
        if (pick) {
          targetFile = pick.file;
          const sid = extractCodexSessionIdFromFile(pick);
          if (sid && SESSION_ID.test(sid)) discoveredId = sid;
        }
      }
      if (!targetFile || !fs.existsSync(targetFile)) {
        return discoveredId ? { sessionId: discoveredId, lastLine: '' } : null;
      }
      const stat = fs.statSync(targetFile);
      const readLen = Math.min(stat.size, 24 * 1024);
      const fd = fs.openSync(targetFile, 'r');
      let tail = '';
      try {
        const buf = Buffer.alloc(readLen);
        fs.readSync(fd, buf, 0, readLen, Math.max(0, stat.size - readLen));
        tail = buf.toString('utf8');
      } finally {
        fs.closeSync(fd);
      }
      const lines = tail.split('\n').reverse();
      let lastLine = '';
      let preview = '';
      for (const raw of lines) {
        const trimmed = raw.trim();
        if (!trimmed.startsWith('{')) continue;
        try {
          const obj = JSON.parse(trimmed);
          const p = obj.payload || {};
          if (obj.type === 'response_item' && p.type === 'message' && p.role === 'assistant') {
            const rawTxt = extractCodexContentText(p.content).trim();
            if (rawTxt && !preview) preview = rawTxt.slice(-3500);
            const flat = rawTxt.replace(/\s+/g, ' ').trim();
            if (flat && !lastLine) { lastLine = `回复中：${flat.slice(0, 72)}`; }
          }
          if (!lastLine && obj.type === 'response_item' && p.type === 'reasoning' && Array.isArray(p.summary)) {
            const text = p.summary.map(s => s?.text || '').join(' ').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
            if (text) { lastLine = `正在思考：${text.slice(0, 72)}`; }
          }
          if (!lastLine && obj.type === 'event_msg' && p.type === 'item_completed' && p.item) {
            if (p.item.type === 'Reasoning' && Array.isArray(p.item.summary_text)) {
              const text = p.item.summary_text.join(' ').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
              if (text) { lastLine = `正在思考：${text.slice(0, 72)}`; }
            }
            if (p.item.type === 'CommandExecution') {
              const cmd = String(p.item.command || p.item.cmd || '').replace(/\s+/g, ' ').trim();
              lastLine = cmd ? `已执行命令：${cmd.slice(0, 64)}` : '正在执行终端命令…';
            }
          }
          if (!lastLine && obj.type === 'response_item' && (p.type === 'custom_tool_call' || p.type === 'function_call')) {
            const toolName = String(p.name || 'tool').trim();
            lastLine = `正在调用工具：${toolName}`;
          }
          if (lastLine && preview) break;
        } catch {
          // Ignore partial trailing JSON line.
        }
      }
      return { sessionId: discoveredId, lastLine, preview };
    } catch {
      return null;
    }
  };

  const runOnce = async (targetSessionId, inputPrompt) => {
    const beforeMap = targetSessionId ? null : snapshotSessionFiles(codexSessionsDir, pred);
    const outFile = path.join(os.tmpdir(), `hermes-codex-last-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`);
    const args = buildCodexExecArgs({ existingSessionId: targetSessionId, outFile, resolvedCwd, model, permissionMode, reasoningEffort, imagePaths, extraDirs });
    let stdout = '';
    let stderr = '';
    let lastMessage = '';
    let liveSessionId = targetSessionId;
    let lastEmittedLine = '';
    const rolloutWatcher = typeof onProgress === 'function'
      ? setInterval(() => {
          const snap = readCodexRolloutProgress(liveSessionId, beforeMap);
          if (!snap) return;
          if (snap.sessionId && !liveSessionId) liveSessionId = snap.sessionId;
          if ((snap.lastLine && snap.lastLine !== lastEmittedLine) || snap.preview) {
            if (snap.lastLine) lastEmittedLine = snap.lastLine;
            try {
              onProgress({ lastLine: snap.lastLine, preview: snap.preview || '', sessionId: liveSessionId });
            } catch {}
          } else if (snap.sessionId) {
            try {
              onProgress({ lastLine: '', preview: '', sessionId: liveSessionId });
            } catch {}
          }
        }, 2500)
      : null;
    if (rolloutWatcher && typeof rolloutWatcher.unref === 'function') rolloutWatcher.unref();
    try {
      const res = await spawnCliWithStdin(bin, args, inputPrompt, { cwd: resolvedCwd, signal, onProgress });
      stdout = res.stdout;
      stderr = res.stderr;
      if (fs.existsSync(outFile)) {
        lastMessage = fs.readFileSync(outFile, 'utf8').trim();
      }
    } finally {
      if (rolloutWatcher) clearInterval(rolloutWatcher);
      try { if (fs.existsSync(outFile)) fs.unlinkSync(outFile); } catch {}
    }
    let sessionId = targetSessionId || liveSessionId;
    if (!sessionId) {
      const idMatch = `${stderr}\n${stdout}`.match(/session id:\s*([a-zA-Z0-9_-]{8,160})/i);
      if (idMatch && SESSION_ID.test(idMatch[1])) {
        sessionId = idMatch[1];
      } else if (beforeMap) {
        sessionId = detectCreatedSessionId(codexSessionsDir, pred, beforeMap, extractCodexSessionIdFromFile);
      }
    }
    const replyText = (lastMessage || stdout || '').trim();
    return { stdout, stderr, sessionId, replyText };
  };

  const continueInFreshSession = async reasonLabel => {
    let continuationPrompt = prompt;
    try {
      const prev = readCodexDiskSession(existingSessionId, { codexSessionsDir, codexCli: bin, limit: 8 });
      if (!resolvedCwd && prev.cwd && fs.existsSync(prev.cwd)) resolvedCwd = prev.cwd;
      const recentTurns = (prev.messages || [])
        .slice(-4)
        .map(m => `${m.role === 'user' ? '用户' : '助手'}: ${String(m.content || '').slice(0, 800)}`)
        .join('\n\n');
      if (recentTurns) {
        continuationPrompt = `[原 Codex 会话 ${existingSessionId} ${reasonLabel}，已自动携带上下文续接新会话]\n近期对话：\n${recentTurns}\n\n用户最新消息：\n${prompt}`;
      }
    } catch {
      // Proceed with the raw user prompt if disk context is unavailable.
    }
    continuedFrom = existingSessionId;
    return runOnce('', continuationPrompt);
  };

  const makeForkRequiredError = (reason, msg) => Object.assign(new Error(msg), {
    status: 409,
    code: 'session_fork_required',
    reason,
    canFork: true,
  });

  let result;
  let continuedFrom = '';
  try {
    result = await runOnce(existingSessionId, prompt);
  } catch (err) {
    if (!existingSessionId) throw err;
    if (isCodexThreadSourceChanged(err)) {
      if (allowFork === false) {
        throw makeForkRequiredError(
          'source_changed',
          '该 Codex 会话来源已切换，无法直接原位继续。请重连桌面管道或点击「另开续聊」携带上下文新建会话。',
        );
      }
      result = await continueInFreshSession('会话来源已切换，无法直接 resume');
    } else if (isCodexThreadStoreConflict(err)) {
      // Wait briefly and retry once in case a previous CLI turn was releasing the write lock.
      await new Promise(r => setTimeout(r, 1500));
      try {
        result = await runOnce(existingSessionId, prompt);
      } catch (retryErr) {
        if (isCodexThreadStoreConflict(retryErr)) {
          if (allowFork === false) {
            throw makeForkRequiredError(
              'desktop_busy',
              '该 Codex 会话当前正被电脑桌面端占用（或桌面管道已断开）。请先在电脑 Codex 中重新注册桌面管道以原位同步，或点击「另开续聊」携带上下文新建会话。',
            );
          }
          result = await continueInFreshSession('当前正被桌面端占用');
        } else if (isCodexThreadSourceChanged(retryErr)) {
          if (allowFork === false) {
            throw makeForkRequiredError(
              'source_changed',
              '该 Codex 会话来源已切换，无法直接原位继续。请重连桌面管道或点击「另开续聊」携带上下文新建会话。',
            );
          }
          result = await continueInFreshSession('会话来源已切换，无法直接 resume');
        } else {
          throw retryErr;
        }
      }
    } else {
      throw err;
    }
  }

  return {
    status: 'sent',
    reply: result.replyText.slice(0, 12000),
    ...(result.sessionId ? { sessionId: result.sessionId } : {}),
    ...(continuedFrom ? { continuedFrom } : {}),
  };
}

/* ============================================================================
 * 2b. Codex Local Disk Fallback — ~/.codex/sessions + ~/.codex/session_index.jsonl
 * ============================================================================ */

function readCodexSessionIndex(codexSessionsDir = defaultCodexSessionsDir()) {
  const titles = new Map();
  const idxPath = path.join(path.dirname(codexSessionsDir), 'session_index.jsonl');
  if (!fs.existsSync(idxPath)) return titles;
  try {
    const text = readBoundedText(idxPath, 512 * 1024);
    for (const rawLine of text.split('\n')) {
      const line = rawLine.trim();
      if (!line || !line.startsWith('{')) continue;
      try {
        const obj = JSON.parse(line);
        if (typeof obj.id === 'string' && typeof obj.thread_name === 'string' && obj.thread_name.trim()) {
          titles.set(obj.id.trim(), obj.thread_name.trim());
        }
      } catch {
        // Ignore malformed index lines.
      }
    }
  } catch {
    // Ignore unreadable index.
  }
  return titles;
}

function extractCodexContentText(content) {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    if ((part.type === 'text' || part.type === 'input_text' || part.type === 'output_text') && typeof part.text === 'string') {
      const cleaned = part.text.trim();
      if (cleaned) parts.push(cleaned);
    }
  }
  return parts.join('\n\n').trim();
}

function summarizeCodexDiskFile(entry, indexTitles, canWrite) {
  const id = extractCodexSessionIdFromFile(entry);
  if (!id || !SESSION_ID.test(id)) return null;
  const idxTitle = indexTitles.get(id) || '';
  const cached = readCachedSummary(`codex:${entry.file}:${idxTitle}`, entry.mtimeMs, entry.size || 0, () => {
    let cwd = '';
    let firstUser = '';
    let isSubagent = false;
    let originator = '';
    try {
      const head = readBoundedText(entry.file, 256 * 1024);
      for (const rawLine of head.split('\n')) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('{')) continue;
        let obj;
        try { obj = JSON.parse(line); } catch { continue; }
        if (obj.type === 'session_meta' && obj.payload && typeof obj.payload === 'object') {
          const p = obj.payload;
          if (p.source && typeof p.source === 'object' && p.source.subagent) {
            isSubagent = true;
            break;
          }
          if (typeof p.agent_nickname === 'string' && p.agent_nickname.trim()) {
            isSubagent = true;
            break;
          }
          if (!originator && typeof p.originator === 'string') originator = p.originator.trim();
          if (!cwd && typeof p.cwd === 'string' && p.cwd.trim()) cwd = p.cwd.trim();
        } else if (obj.type === 'turn_context' && !cwd && typeof obj.payload?.cwd === 'string' && obj.payload.cwd.trim()) {
          cwd = obj.payload.cwd.trim();
        } else if (!firstUser && obj.type === 'response_item' && obj.payload?.type === 'message' && obj.payload?.role === 'user') {
          const cleaned = cleanUserNoise(extractCodexContentText(obj.payload.content));
          if (cleaned && !/^#\s*AGENTS\.md instructions/i.test(cleaned)) firstUser = cleaned;
        } else if (!firstUser && obj.type === 'event_msg' && obj.payload?.type === 'user_message' && typeof obj.payload?.message === 'string') {
          const cleaned = cleanUserNoise(obj.payload.message);
          if (cleaned && !/^#\s*AGENTS\.md instructions/i.test(cleaned)) firstUser = cleaned;
        }
        if (cwd && firstUser) break;
      }
    } catch {
      return null;
    }
    if (isSubagent) return null;
    // Hide internal one-shot headless probe/review executions unless indexed as a user session.
    if (originator === 'codex_exec' && !idxTitle) {
      if (!firstUser || /^(?:\[独立复核请求|Reply with ONLY)/i.test(firstUser)) return null;
    }
    const title = (idxTitle || firstUser || id).replace(/\s+/g, ' ').trim().slice(0, 120);
    return {
      id,
      kind: 'codex',
      hostId: 'local',
      title,
      summary: '',
      cwd,
      project: projectName(cwd),
      projectId: cwd ? `cwd:${cwd.toLowerCase()}` : null,
      updatedAt: Math.round(entry.mtimeMs),
      pinnedIndex: null,
      isUnread: false,
      status: { type: 'idle' },
      agentId: 'codex',
      readOnly: false,
    };
  });
  return cached ? { ...cached, readOnly: !canWrite } : null;
}

function listCodexDiskSessions({ codexSessionsDir = defaultCodexSessionsDir(), codexCli, limit = 50 } = {}) {
  const bin = codexCli === undefined ? resolveCliBinary('codex') : codexCli;
  const canWrite = Boolean(bin);
  const files = walkFiles(codexSessionsDir, name => name.endsWith('.jsonl'), Math.min(Math.max(limit * 2, 40), MAX_SCAN_FILES));
  const indexTitles = readCodexSessionIndex(codexSessionsDir);
  const codexLocks = readCodexWriterLockSet(codexSessionsDir);
  const now = Date.now();
  const activeParents = readCodexActiveParentsFromSqlite(codexSessionsDir, { now, codexLocks });
  const sessions = [];
  const seen = new Set();
  for (const entry of files) {
    const summary = summarizeCodexDiskFile(entry, indexTitles, canWrite);
    if (!summary || seen.has(summary.id)) continue;
    seen.add(summary.id);
    const live = detectLiveDiskActivity('codex', summary.id, entry.file, entry.mtimeMs, { now, codexLocks });
    const subInfo = activeParents.get(summary.id);
    if (live) {
      sessions.push({ ...summary, status: { type: 'active' }, running: true, doing: live.doing });
    } else if (subInfo && subInfo.count > 0) {
      const names = subInfo.names.length ? `（${subInfo.names.join('、')}）` : '';
      sessions.push({
        ...summary,
        status: { type: 'active' },
        running: true,
        doing: `正在协调 ${subInfo.count} 个子代理执行${names}`,
      });
    } else {
      sessions.push(summary);
    }
    if (sessions.length >= limit) break;
  }
  return sessions;
}

function buildCodexDiskSidebar(opts = {}) {
  const threads = listCodexDiskSessions(opts);
  const projectMap = new Map();
  for (const t of threads) {
    if (t.cwd && t.projectId && !projectMap.has(t.projectId)) {
      projectMap.set(t.projectId, {
        id: t.projectId,
        label: t.project || projectName(t.cwd) || t.cwd,
        path: t.cwd,
      });
    }
  }
  const projects = [...projectMap.values()];
  return {
    threads,
    projects,
    sections: projects.length ? [{ id: 'threads', name: 'Projects', items: projects.map(p => `codex:project:${p.id}`) }] : [],
    nextCursor: null,
    fallback: 'disk',
  };
}

function findCodexDiskFile(sessionId, codexSessionsDir = defaultCodexSessionsDir()) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return null;
  const files = walkFiles(codexSessionsDir, name => name.endsWith('.jsonl'), MAX_SCAN_FILES * 2);
  for (const entry of files) {
    if (entry.file.includes(sessionId)) return entry;
  }
  return null;
}

function readCodexDiskSession(sessionId, { codexSessionsDir = defaultCodexSessionsDir(), codexCli, limit = 40 } = {}) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) {
    throw Object.assign(new Error('Choose one valid local Codex session.'), { status: 400 });
  }
  const entry = findCodexDiskFile(sessionId, codexSessionsDir);
  if (!entry) {
    throw Object.assign(new Error('Codex session not found on this host.'), { status: 404 });
  }
  const bin = codexCli === undefined ? resolveCliBinary('codex') : codexCli;
  const indexTitles = readCodexSessionIndex(codexSessionsDir);
  const { truncated, head, tail } = readHeadAndTail(entry.file, { headBytes: 64 * 1024, tailBytes: 3 * 1024 * 1024 });
  const messages = [];
  const allFileChanges = [];
  const allTools = [];
  let title = indexTitles.get(sessionId) || sessionId;
  let cwd = '';
  let pendingChanges = [];
  let pendingTools = [];

  if (truncated && head) {
    for (const rawLine of head.split('\n')) {
      const line = rawLine.trim();
      if (!line || !line.startsWith('{')) continue;
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      if ((obj.type === 'session_meta' || obj.type === 'turn_context') && !cwd && typeof obj.payload?.cwd === 'string' && obj.payload.cwd.trim()) {
        cwd = obj.payload.cwd.trim();
      } else if (title === sessionId && obj.type === 'response_item' && obj.payload?.type === 'message' && obj.payload?.role === 'user') {
        const text = cleanUserNoise(extractCodexContentText(obj.payload.content));
        if (text && !/^#\s*AGENTS\.md instructions/i.test(text) && !/^<INSTRUCTIONS>/i.test(text)) {
          title = text.replace(/\s+/g, ' ').slice(0, 120);
        }
      }
      if (cwd && title !== sessionId) break;
    }
  }

  for (const rawLine of tail.split('\n')) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('{')) continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    if ((obj.type === 'session_meta' || obj.type === 'turn_context') && !cwd && typeof obj.payload?.cwd === 'string' && obj.payload.cwd.trim()) {
      cwd = obj.payload.cwd.trim();
      continue;
    }
    if (obj.type === 'response_item' && obj.payload && typeof obj.payload === 'object') {
      const p = obj.payload;
      if (p.type === 'message' && p.role === 'user') {
        const text = cleanUserNoise(extractCodexContentText(p.content));
        if (!text || /^#\s*AGENTS\.md instructions/i.test(text) || /^<INSTRUCTIONS>/i.test(text)) continue;
        if (title === sessionId) title = text.replace(/\s+/g, ' ').slice(0, 120);
        messages.push({ role: 'user', phase: 'prompt', content: text.slice(0, MAX_MESSAGE_CHARS) });
        pendingChanges = [];
        pendingTools = [];
        continue;
      }
      if (p.type === 'message' && p.role === 'assistant') {
        const text = extractCodexContentText(p.content);
        if (!text) continue;
        const phase = p.phase === 'final_answer' ? 'final' : 'progress';
        const merged = mergeFileChanges(pendingChanges, { maxFiles: 20 });
        const msg = { role: 'assistant', phase, content: text.slice(0, MAX_MESSAGE_CHARS) };
        if (merged.length) {
          msg.fileChanges = merged;
          pendingChanges = [];
        }
        if (pendingTools.length && phase === 'final') {
          msg.tools = pendingTools.slice(-10);
          pendingTools = [];
        }
        messages.push(msg);
        continue;
      }
      if (p.type === 'custom_tool_call' && p.name === 'apply_patch' && typeof p.input === 'string') {
        const changes = parseApplyPatch(p.input);
        if (changes.length) {
          pendingChanges.push(...changes);
          allFileChanges.push(...changes);
        }
        continue;
      }
      if (p.type === 'function_call' && typeof p.name === 'string') {
        let cmdLabel = p.name;
        if (typeof p.arguments === 'string') {
          try {
            const parsed = JSON.parse(p.arguments);
            if (typeof parsed.cmd === 'string') cmdLabel = parsed.cmd.slice(0, 140);
            else if (typeof parsed.command === 'string') cmdLabel = parsed.command.slice(0, 140);
          } catch {
            // Keep tool name.
          }
        }
        const tool = {
          type: p.name === 'exec_command' || p.name === 'shell_command' ? 'command' : 'mcp',
          name: cmdLabel,
          status: 'done',
          exitCode: null,
        };
        pendingTools.push(tool);
        allTools.push(tool);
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
    agentId: 'codex',
    readOnly: !bin,
  };
}

/* ============================================================================
 * 3. Antigravity (反重力) — ~/.gemini/antigravity/brain + optional ConversationService
 * ============================================================================ */

function defaultAntigravityConfigPath(opts = {}) {
  const dir = opts?.hiveDirectory
    || process.env.HERMES_CODEX_HOME
    || path.join(process.env.HERMES_HOME || path.join(os.homedir(), '.hermes'), 'codex-supervisor');
  return path.join(dir, 'antigravity-connection.json');
}

function antigravityServiceConfig(opts = {}) {
  if (opts && Object.hasOwn(opts, 'antigravityService')) {
    if (!opts.antigravityService) return null;
    if (opts.antigravityService.address && opts.antigravityService.csrf) {
      return {
        address: String(opts.antigravityService.address).trim(),
        csrf: String(opts.antigravityService.csrf).trim(),
        projectId: typeof opts.antigravityService.projectId === 'string' ? opts.antigravityService.projectId.trim() : '',
      };
    }
    return null;
  }
  const envAddress = (process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
  const envCsrf = (process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
  if (envAddress && envCsrf) {
    return {
      address: envAddress,
      csrf: envCsrf,
      projectId: (process.env.ANTIGRAVITY_PROJECT_ID || '').trim(),
    };
  }
  try {
    const cfgPath = defaultAntigravityConfigPath(opts);
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      const address = typeof parsed?.address === 'string' ? parsed.address.trim() : '';
      const csrf = typeof parsed?.csrf === 'string' ? parsed.csrf.trim() : '';
      const projectId = typeof parsed?.projectId === 'string' ? parsed.projectId.trim() : '';
      if (address && csrf) return { address, csrf, projectId };
    }
  } catch {
    // Ignore unreadable or malformed saved Antigravity connection config.
  }
  return null;
}

async function listAntigravityDesktopConversations(cfg, { timeoutMs = 2000 } = {}) {
  if (!cfg?.address || !cfg?.csrf) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`http://${cfg.address}/product.v1.ConversationService/ListConversations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': cfg.csrf,
      },
      body: JSON.stringify({ pageSize: 50, includeArchived: false }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const data = await response.json();
    const map = new Map();
    for (const conv of (Array.isArray(data?.conversations) ? data.conversations : [])) {
      const id = typeof conv?.id === 'string' ? conv.id.trim() : '';
      if (!id || !SESSION_ID.test(id)) continue;
      const updateTimeRaw = typeof conv?.state?.updateTime === 'string' ? Date.parse(conv.state.updateTime) : 0;
      map.set(id, {
        id,
        title: typeof conv?.annotations?.title === 'string' ? conv.annotations.title.trim() : '',
        summary: typeof conv?.state?.summary === 'string' ? conv.state.summary.trim() : '',
        projectId: typeof conv?.metadata?.projectId === 'string' ? conv.metadata.projectId.trim() : '',
        environmentId: typeof conv?.metadata?.environmentId === 'string' ? conv.metadata.environmentId.trim() : '',
        runState: typeof conv?.state?.runState === 'string' ? conv.state.runState.trim() : '',
        updatedAtMs: Number.isFinite(updateTimeRaw) && updateTimeRaw > 0 ? updateTimeRaw : 0,
      });
    }
    return map;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function getAntigravityDesktopConversation(cfg, conversationId, { timeoutMs = 2500 } = {}) {
  if (!cfg?.address || !cfg?.csrf || !conversationId || !SESSION_ID.test(conversationId)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`http://${cfg.address}/product.v1.ConversationService/GetConversation`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': cfg.csrf,
      },
      body: JSON.stringify({ conversationId }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data?.conversation || data || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function unwrapAntigravityArg(val) {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === 'string') return parsed.trim();
    } catch {
      return trimmed.slice(1, -1).trim();
    }
  }
  return trimmed;
}

function cleanAntigravityUserContent(raw) {
  const str = String(raw || '');
  const reqMatch = str.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  const body = reqMatch
    ? reqMatch[1]
    : str
        .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
        .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '')
        .replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/gi, '')
        .replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi, '');
  return cleanUserNoise(body.replace(/<[^>]+>/g, '')).trim();
}

function extractAntigravityContinuation(cleanText) {
  const str = String(cleanText || '').trim();
  const m = str.match(/^\[续接 Antigravity 历史会话 ([a-zA-Z0-9_-]{1,160})\]\s*\n近期上下文：[\s\S]*?\n\n用户最新消息：\s*\n([\s\S]*)$/);
  if (!m) return { continuedFrom: '', prompt: str };
  const prompt = (m[2] || '').trim();
  return { continuedFrom: m[1] || '', prompt: prompt || str };
}

function resolveProjectRootFromPath(rawPath) {
  let clean = unwrapAntigravityArg(rawPath)
    .replace(/^file:\/\/\/?/i, '')
    .replace(/%20/g, ' ')
    .replace(/%3A/gi, ':')
    .replace(/[;,]+$/, '')
    .trim();
  if (!clean) return '';
  if (/^\/[a-zA-Z]:\//.test(clean)) clean = clean.slice(1);
  if (process.platform === 'win32') clean = clean.replace(/\//g, '\\');
  if (/\\(\.gemini|\.dsh-go|\.codex|\.claude|\.dsh|Program Files|Program Files \(x86\)|Windows|AppData\\Roaming|AppData\\LocalLow|AppData\\Local\\hermes)\\/i.test(clean)) return '';
  if (/\.gemini$/i.test(clean)) return '';
  const homeLower = os.homedir().toLowerCase();
  let cur = clean;
  try {
    if (fs.existsSync(cur)) {
      const st = fs.statSync(cur);
      if (!st.isDirectory()) cur = path.dirname(cur);
    } else if (path.extname(cur)) {
      cur = path.dirname(cur);
    }
  } catch {
    if (path.extname(cur)) cur = path.dirname(cur);
  }
  const initialDir = cur;
  let manifestRoot = '';
  for (let depth = 0; depth < 6; depth += 1) {
    const lower = cur.toLowerCase();
    if (!cur || lower === homeLower || /^[a-z]:\\?$/i.test(cur) || cur === '/') break;
    try {
      if (fs.existsSync(path.join(cur, '.git'))) {
        return cur;
      }
      if (
        !manifestRoot && (
          fs.existsSync(path.join(cur, 'package.json')) ||
          fs.existsSync(path.join(cur, 'pyproject.toml')) ||
          fs.existsSync(path.join(cur, 'Cargo.toml')) ||
          fs.existsSync(path.join(cur, 'go.mod'))
        )
      ) {
        manifestRoot = cur;
      }
    } catch {
      // Ignore permission issues while walking up.
    }
    const parent = path.dirname(cur);
    if (!parent || parent === cur) break;
    cur = parent;
  }
  return manifestRoot || initialDir;
}

function resolveAntigravityDesktopProject(projectId) {
  const raw = typeof projectId === 'string' ? projectId.trim() : '';
  if (!raw || raw === 'outside-of-project' || raw === 'default') return { cwd: '', project: '' };
  if (/^(?:file:\/\/|[a-zA-Z]:[\\/]|\/)/i.test(raw)) {
    const cwd = resolveProjectRootFromPath(raw);
    const proj = projectName(cwd);
    if (cwd || proj) return { cwd, project: proj };
  }
  const cleanName = raw.replace(/^.*[:\\/]/, '').trim();
  return { cwd: '', project: cleanName && cleanName.toLowerCase() !== 'antigravity' ? cleanName : '' };
}

function extractAntigravityWorkspaceFromLines(lines) {
  const counts = new Map();
  let explicit = '';
  const record = raw => {
    const root = resolveProjectRootFromPath(raw);
    if (!root) return;
    const key = root.toLowerCase();
    const prev = counts.get(key);
    counts.set(key, { path: prev ? prev.path : root, count: (prev ? prev.count : 0) + 1 });
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('{')) continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    if (obj.type === 'PLANNER_RESPONSE' && Array.isArray(obj.tool_calls)) {
      for (const call of obj.tool_calls) {
        if (!call || typeof call !== 'object') continue;
        let args = call.args || call.arguments;
        if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
        if (!args || typeof args !== 'object') continue;
        for (const key of [
          'Path', 'path', 'DirectoryPath', 'directory_path', 'SearchPath', 'search_path',
          'SearchDirectory', 'search_directory', 'Cwd', 'cwd', 'TargetFile', 'target_file',
          'AbsolutePath', 'absolute_path', 'file_path', 'FilePath',
        ]) {
          if (typeof args[key] === 'string' && args[key].trim()) record(args[key]);
        }
        const cmdText = args.CommandLine || args.commandLine || args.command;
        if (typeof cmdText === 'string' && cmdText.trim()) {
          for (const m of cmdText.matchAll(/"([a-zA-Z]:[\\/][^"\r\n<>|]+)"|([a-zA-Z]:[\\/][^\s"'\r\n<>|]+)|(\/(?:Users|home|var|opt|workspace|workspaces)\/[^\s"'\r\n<>|]+)/g)) {
            const matchedPath = (m[1] || m[2] || m[3] || '').trim();
            if (matchedPath) record(matchedPath);
          }
        }
      }
    }
    if (!explicit && typeof obj.content === 'string') {
      const m = obj.content.match(/(?:Command Working Directory|Active Workspaces:\s*\n-\s*|目录:\s*)([A-Za-z]:[\\/][^\r\n<>|"]+|\/[^\r\n<>|"]+)/);
      if (m && m[1]) {
        const root = resolveProjectRootFromPath(m[1].trim());
        if (root) explicit = root;
      }
    }
  }

  let best = '';
  let bestCount = 0;
  for (const entry of counts.values()) {
    if (entry.count > bestCount) {
      best = entry.path;
      bestCount = entry.count;
    }
  }
  return best || explicit || '';
}

function resolveAgyCli(agyCli) {
  return agyCli === undefined ? resolveCliBinary('agy') : agyCli;
}

function antigravityCanWrite(opts = {}) {
  return Boolean(resolveAgyCli(opts.agyCli) || antigravityServiceConfig(opts));
}

async function listAntigravitySessionsAsync(opts = {}) {
  const base = listAntigravitySessions(opts);
  const cfg = antigravityServiceConfig(opts);
  if (!cfg) return base;
  const desktopMap = await listAntigravityDesktopConversations(cfg, { timeoutMs: 2000 });
  if (!desktopMap) return base;
  const seen = new Set();
  const merged = base.map(item => {
    seen.add(item.id);
    const desk = desktopMap.get(item.id);
    if (!desk) return item;
    const isRunning = desk.runState === 'RUN_STATE_RUNNING' || desk.runState === 'RUN_STATE_CANCELLING';
    const resolvedDeskProj = resolveAntigravityDesktopProject(desk.projectId);
    const nextCwd = item.cwd || resolvedDeskProj.cwd || '';
    const nextProj = (item.project && item.project !== 'Antigravity' ? item.project : '')
      || resolvedDeskProj.project
      || item.project
      || 'Antigravity';
    const next = {
      ...item,
      cwd: nextCwd,
      project: nextProj,
      projectId: nextCwd ? `cwd:${nextCwd.toLowerCase()}` : item.projectId,
      origin: 'desktop',
      ...(desk.projectId && desk.projectId !== 'outside-of-project' ? { desktopProjectId: desk.projectId } : {}),
      ...(desk.title ? { title: desk.title } : {}),
      ...(desk.updatedAtMs > item.updatedAt ? { updatedAt: desk.updatedAtMs } : {}),
    };
    if (isRunning) {
      next.status = { type: 'active' };
      next.running = true;
      next.doing = desk.runState === 'RUN_STATE_CANCELLING' ? 'Antigravity 正在取消…' : 'Antigravity 桌面端正在运行…';
    } else if (desk.runState === 'RUN_STATE_IDLE' && next.running) {
      delete next.running;
      delete next.doing;
      next.status = { type: 'idle' };
    }
    return next;
  });
  for (const [id, desk] of desktopMap.entries()) {
    if (seen.has(id)) continue;
    const isRunning = desk.runState === 'RUN_STATE_RUNNING' || desk.runState === 'RUN_STATE_CANCELLING';
    if (!isRunning && !desk.title && !desk.summary) continue;
    const resolvedDeskProj = resolveAntigravityDesktopProject(desk.projectId);
    merged.push({
      id,
      title: desk.title || desk.summary?.replace(/\s+/g, ' ').slice(0, 100) || id,
      summary: 'Antigravity 桌面',
      cwd: resolvedDeskProj.cwd || '',
      project: resolvedDeskProj.project || 'Antigravity',
      projectId: resolvedDeskProj.cwd ? `cwd:${resolvedDeskProj.cwd.toLowerCase()}` : null,
      ...(desk.projectId && desk.projectId !== 'outside-of-project' ? { desktopProjectId: desk.projectId } : {}),
      updatedAt: desk.updatedAtMs || Date.now(),
      pinnedIndex: null,
      isUnread: false,
      status: { type: isRunning ? 'active' : 'idle' },
      ...(isRunning ? { running: true, doing: 'Antigravity 桌面端正在运行…' } : {}),
      agentId: 'antigravity',
      origin: 'desktop',
      readOnly: false,
    });
  }
  merged.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  return merged;
}

function listAntigravitySessions({ antigravityDir, agyCli, limit = 40 } = {}) {
  const roots = resolveAntigravityDirs(antigravityDir);
  const cliRootLower = antigravityDir === undefined ? path.resolve(defaultAntigravityCliDir()).toLowerCase() : '';
  const desktopRootLower = antigravityDir === undefined ? path.resolve(defaultAntigravityDir()).toLowerCase() : '';
  const canWrite = antigravityCanWrite({ agyCli });
  const byId = new Map();
  for (const rootDir of roots) {
    if (!rootDir || !fs.existsSync(rootDir)) continue;
    const rootLower = path.resolve(rootDir).toLowerCase();
    const origin = cliRootLower && rootLower === cliRootLower
      ? 'cli'
      : (desktopRootLower && rootLower === desktopRootLower ? 'desktop' : '');
    let dirs;
    try { dirs = fs.readdirSync(rootDir, { withFileTypes: true }); } catch { continue; }
    for (const dir of dirs) {
      if (!dir.isDirectory() || !SESSION_ID.test(dir.name)) continue;
      const tf = path.join(rootDir, dir.name, '.system_generated', 'logs', 'transcript.jsonl');
      try {
        const stat = fs.statSync(tf);
        if (stat.size <= 0) continue;
        const prev = byId.get(dir.name);
        if (!prev || stat.mtimeMs > prev.mtimeMs) {
          byId.set(dir.name, { id: dir.name, file: tf, mtimeMs: stat.mtimeMs, size: stat.size, origin });
        }
      } catch {
        // Ignore folders without transcripts.
      }
    }
  }
  const found = [...byId.values()];
  if (!found.length) return [];
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const sessions = [];
  for (const item of found.slice(0, limit)) {
    const summary = readCachedSummary(`agy:${item.file}`, item.mtimeMs, item.size || 0, () => {
      let title = '';
      let model = '';
      let cwd = '';
      try {
        const text = readBoundedText(item.file, 192 * 1024);
        const lines = text.split('\n');
        let tailLinesCache = null;
        const getTailLines = () => {
          if (!tailLinesCache) tailLinesCache = readTailLines(item.file, 128 * 1024);
          return tailLinesCache;
        };
        const inspectLines = sourceLines => {
          for (const rawLine of sourceLines) {
            const line = rawLine.trim();
            if (!line || !line.startsWith('{')) continue;
            let obj;
            try { obj = JSON.parse(line); } catch { continue; }
            if (!title && obj.type === 'USER_INPUT' && obj.source === 'USER_EXPLICIT' && typeof obj.content === 'string') {
              const rawCleaned = cleanAntigravityUserContent(obj.content);
              const { prompt: unwrapped } = extractAntigravityContinuation(rawCleaned);
              const cleaned = unwrapped.replace(/\s+/g, ' ').trim();
              if (cleaned) title = cleaned.slice(0, 100);
            }
            if (!model && typeof obj.model === 'string' && obj.model) model = obj.model;
            if (title && model) break;
          }
        };
        inspectLines(lines);
        if (!title || !model) {
          inspectLines(getTailLines());
        }
        if (!title) {
          const reqMatch = text.match(/<USER_REQUEST>(?:\\n|\n|\s)*([\s\S]{1,400}?)(?:\\n|\n)*<\/USER_REQUEST>/i);
          if (reqMatch && reqMatch[1]) {
            title = reqMatch[1].replace(/\\n/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
          } else {
            const rawContentMatch = text.match(/"type"\s*:\s*"USER_INPUT"[\s\S]{0,160}?"content"\s*:\s*"((?:\\.|[^"\\]){1,600})/);
            if (rawContentMatch && rawContentMatch[1]) {
              let rawStr = rawContentMatch[1];
              if (rawStr.endsWith('\\')) rawStr = rawStr.slice(0, -1);
              try { rawStr = JSON.parse(`"${rawStr}"`); } catch { rawStr = rawStr.replace(/\\n/g, ' '); }
              const rawCleaned = cleanAntigravityUserContent(rawStr);
              const { prompt: unwrapped } = extractAntigravityContinuation(rawCleaned);
              const cleaned = unwrapped.replace(/\s+/g, ' ').trim();
              if (cleaned) title = cleaned.slice(0, 100);
            }
          }
        }
        cwd = extractAntigravityWorkspaceFromLines(lines);
        if (!cwd) {
          cwd = extractAntigravityWorkspaceFromLines(getTailLines());
        }
      } catch {
        return null;
      }
      if (!title) return null;
      const proj = projectName(cwd);
      const originLabel = item.origin === 'cli'
        ? 'Antigravity CLI'
        : (item.origin === 'desktop' ? 'Antigravity 桌面' : 'Antigravity');
      return {
        id: item.id,
        title,
        summary: model ? `${originLabel} · ${model}` : originLabel,
        cwd,
        project: proj || 'Antigravity',
        projectId: cwd ? `cwd:${cwd.toLowerCase()}` : null,
        updatedAt: Math.round(item.mtimeMs),
        pinnedIndex: null,
        isUnread: false,
        status: { type: 'idle' },
        agentId: 'antigravity',
        readOnly: false,
      };
    });
    if (!summary) continue;
    const live = detectLiveDiskActivity('antigravity', summary.id, item.file, item.mtimeMs);
    sessions.push(
      live
        ? { ...summary, readOnly: !canWrite, status: { type: 'active' }, running: true, doing: live.doing }
        : { ...summary, readOnly: !canWrite },
    );
  }
  return sessions;
}

function readAntigravitySession(sessionId, { antigravityDir, agyCli, limit = 40 } = {}) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) {
    throw Object.assign(new Error('Choose one valid local Antigravity session.'), { status: 400 });
  }
  const roots = resolveAntigravityDirs(antigravityDir);
  let tf = '';
  let bestMtime = -1;
  for (const rootDir of roots) {
    const candidate = path.join(rootDir, sessionId, '.system_generated', 'logs', 'transcript.jsonl');
    try {
      const stat = fs.statSync(candidate);
      if (stat.mtimeMs >= bestMtime) {
        bestMtime = stat.mtimeMs;
        tf = candidate;
      }
    } catch {
      // Check next brain directory.
    }
  }
  if (!tf) throw Object.assign(new Error('Antigravity session not found on this host.'), { status: 404 });
  const rawText = readBoundedText(tf, MAX_SESSION_BYTES);
  const rawLines = rawText.split('\n');
  const cwd = extractAntigravityWorkspaceFromLines(rawLines);
  const messages = [];
  const allFileChanges = [];
  const allTools = [];
  let title = sessionId;
  let pendingChanges = [];
  let pendingTools = [];

  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('{')) continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    if (obj.type === 'USER_INPUT' && obj.source === 'USER_EXPLICIT' && typeof obj.content === 'string') {
      const clean = cleanAntigravityUserContent(obj.content);
      if (!clean) continue;
      const { continuedFrom, prompt: unwrapped } = extractAntigravityContinuation(clean);
      const displayContent = continuedFrom ? `[续接会话 ${continuedFrom.slice(0, 8)}]\n${unwrapped}` : unwrapped;
      if (title === sessionId) title = unwrapped.replace(/\s+/g, ' ').slice(0, 100);
      messages.push({ role: 'user', phase: 'prompt', content: displayContent.slice(0, MAX_MESSAGE_CHARS) });
      pendingChanges = [];
      pendingTools = [];
      continue;
    }
    if (obj.type === 'PLANNER_RESPONSE' && obj.source === 'MODEL') {
      let hasToolCalls = false;
      if (Array.isArray(obj.tool_calls) && obj.tool_calls.length) {
        hasToolCalls = true;
        for (const call of obj.tool_calls) {
          if (!call || typeof call !== 'object') continue;
          const name = String(call.name || '');
          let args = call.args || call.arguments;
          if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
          const cleanPath = args && typeof args.Path === 'string' ? unwrapAntigravityArg(args.Path) : '';
          if ((name === 'edit_file' || name === 'write_file') && cleanPath) {
            if (name === 'write_file') {
              const built = buildSimpleDiff('', unwrapAntigravityArg(args.Content || ''), cleanPath);
              const ch = { path: cleanPath, kind: 'add', added: built.added, removed: built.removed, diff: built.diff };
              pendingChanges.push(ch);
              allFileChanges.push(ch);
            } else if (Array.isArray(args.Edits)) {
              for (const ed of args.Edits) {
                const built = buildSimpleDiff(ed.Target || '', ed.Replacement || '', cleanPath);
                const ch = { path: cleanPath, kind: 'update', added: built.added, removed: built.removed, diff: built.diff };
                pendingChanges.push(ch);
                allFileChanges.push(ch);
              }
            } else {
              const built = buildSimpleDiff(unwrapAntigravityArg(args.Target || ''), unwrapAntigravityArg(args.Replacement || ''), cleanPath);
              const ch = { path: cleanPath, kind: 'update', added: built.added, removed: built.removed, diff: built.diff };
              pendingChanges.push(ch);
              allFileChanges.push(ch);
            }
          } else if (name && name !== 'update_focus' && name !== 'update_steps') {
            const cmdLabel = name === 'run_command' && args && typeof args.CommandLine === 'string'
              ? unwrapAntigravityArg(args.CommandLine).slice(0, 120)
              : name;
            const tool = { type: name === 'run_command' ? 'command' : 'mcp', name: cmdLabel, status: 'done', exitCode: null };
            pendingTools.push(tool);
            allTools.push(tool);
          }
        }
      }
      if (typeof obj.content === 'string' && obj.content.trim()) {
        const text = obj.content.trim();
        const phase = hasToolCalls && text.length < 360 ? 'progress' : 'final';
        const merged = mergeFileChanges(pendingChanges, { maxFiles: 20 });
        const msg = { role: 'assistant', phase, content: text.slice(0, MAX_MESSAGE_CHARS) };
        if (merged.length) msg.fileChanges = merged;
        if (pendingTools.length && phase === 'final') msg.tools = pendingTools.slice(-8);
        messages.push(msg);
        pendingChanges = [];
        if (phase === 'final') pendingTools = [];
      }
      continue;
    }
    if (obj.type === 'ERROR_MESSAGE' && typeof obj.content === 'string' && obj.content.trim()) {
      const errMsg = obj.content.trim().slice(0, 600);
      const merged = mergeFileChanges(pendingChanges, { maxFiles: 20 });
      const msg = {
        role: 'assistant',
        phase: 'final',
        content: `执行遇到错误：${errMsg}`,
      };
      if (merged.length) msg.fileChanges = merged;
      if (pendingTools.length) msg.tools = pendingTools.slice(-8);
      messages.push(msg);
      pendingChanges = [];
      pendingTools = [];
    }
  }

  // If the latest user turn has tool activity or file edits in progress without a final text reply yet,
  // surface those steps so the phone visibly shows Antigravity is working instead of looking blank.
  if (pendingTools.length || pendingChanges.length) {
    const merged = mergeFileChanges(pendingChanges, { maxFiles: 20 });
    const latestTool = pendingTools.at(-1)?.name || '';
    const msg = {
      role: 'assistant',
      phase: 'progress',
      content: latestTool ? `正在执行步骤：${latestTool}…` : '正在处理中…',
    };
    if (merged.length) msg.fileChanges = merged;
    if (pendingTools.length) msg.tools = pendingTools.slice(-8);
    messages.push(msg);
  }

  return {
    messages: messages.slice(-limit),
    status: pendingTools.length ? 'active' : 'idle',
    turnStatus: pendingTools.length ? 'inProgress' : 'completed',
    fileChanges: mergeFileChanges(allFileChanges),
    tools: allTools.slice(-24),
    hostName: hostName(),
    title,
    cwd,
    agentId: 'antigravity',
    readOnly: !antigravityCanWrite({ agyCli }),
  };
}

function parseAgyStreamOutput(stdout) {
  let conversationId = '';
  let response = '';
  let deltaAcc = '';
  let errorText = '';
  let status = '';
  for (const rawLine of String(stdout || '').split('\n')) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('{')) continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    if (!obj || typeof obj !== 'object') continue;
    if (typeof obj.conversation_id === 'string' && obj.conversation_id.trim()) {
      conversationId = obj.conversation_id.trim();
    }
    if (obj.event === 'step_update' && obj.step_update) {
      const su = obj.step_update;
      if (typeof su.conversation_id === 'string' && su.conversation_id.trim()) {
        conversationId = su.conversation_id.trim();
      }
      if (typeof su.text_delta === 'string' && su.text_delta) {
        deltaAcc += su.text_delta;
      }
    } else if (obj.event === 'result' && obj.result) {
      const r = obj.result;
      if (typeof r.conversation_id === 'string' && r.conversation_id.trim()) {
        conversationId = r.conversation_id.trim();
      }
      if (typeof r.status === 'string') status = r.status;
      if (typeof r.response === 'string' && r.response.trim()) response = r.response.trim();
      if (typeof r.error === 'string' && r.error.trim()) errorText = r.error.trim();
    } else if (typeof obj.response === 'string' && !obj.event) {
      if (typeof obj.status === 'string') status = obj.status;
      response = obj.response.trim();
      if (typeof obj.error === 'string' && obj.error.trim()) errorText = obj.error.trim();
    }
  }
  return {
    conversationId,
    status,
    response: response || deltaAcc.trim(),
    errorText,
  };
}

function isLegacyAgyModelAlias(model) {
  return !model || model === 'default' || model === 'flash' || model === 'pro' || model === 'flash_lite';
}

function snapshotAntigravityCliDirs(cliBrainDir) {
  const map = new Map();
  if (!cliBrainDir || !fs.existsSync(cliBrainDir)) return map;
  let dirs;
  try { dirs = fs.readdirSync(cliBrainDir, { withFileTypes: true }); } catch { return map; }
  for (const dir of dirs) {
    if (!dir.isDirectory() || !SESSION_ID.test(dir.name)) continue;
    const tf = path.join(cliBrainDir, dir.name, '.system_generated', 'logs', 'transcript.jsonl');
    try {
      const st = fs.statSync(tf);
      map.set(dir.name, st.mtimeMs);
    } catch {
      map.set(dir.name, 0);
    }
  }
  return map;
}

function detectCreatedAntigravityCliSession(cliBrainDir, beforeMap) {
  if (!cliBrainDir || !fs.existsSync(cliBrainDir)) return '';
  let dirs;
  try { dirs = fs.readdirSync(cliBrainDir, { withFileTypes: true }); } catch { return ''; }
  const created = [];
  const updated = [];
  for (const dir of dirs) {
    if (!dir.isDirectory() || !SESSION_ID.test(dir.name)) continue;
    const tf = path.join(cliBrainDir, dir.name, '.system_generated', 'logs', 'transcript.jsonl');
    let mtimeMs = 0;
    try {
      const st = fs.statSync(tf);
      if (st.size <= 0) continue;
      mtimeMs = st.mtimeMs;
    } catch {
      continue;
    }
    const prev = beforeMap.get(dir.name);
    if (prev === undefined) created.push({ id: dir.name, mtimeMs });
    else if (mtimeMs > prev) updated.push({ id: dir.name, mtimeMs });
  }
  const pool = created.length ? created : updated;
  pool.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return pool[0]?.id || '';
}

async function sendAntigravityCliMessage(bin, { threadId, prompt, model, cwd, permissionMode, attachments, signal, onProgress, antigravityDir } = {}) {
  const existingId = threadId && threadId !== '__new__' && SESSION_ID.test(threadId) ? threadId : '';
  const cliBrainDir = antigravityDir || defaultAntigravityCliDir();
  const hasCliSession = Boolean(
    existingId && cliBrainDir && fs.existsSync(path.join(cliBrainDir, existingId, '.system_generated', 'logs', 'transcript.jsonl')),
  );
  const beforeCliMap = hasCliSession ? null : snapshotAntigravityCliDirs(cliBrainDir);
  let resolvedCwd = cwd && fs.existsSync(cwd) ? cwd : '';
  let effectivePrompt = prompt;
  const { extraDirs } = extractAttachmentContext(attachments);

  if (existingId) {
    try {
      const prev = readAntigravitySession(existingId, { antigravityDir, agyCli: bin, limit: 8 });
      if (!resolvedCwd && prev.cwd && fs.existsSync(prev.cwd)) resolvedCwd = prev.cwd;
      if (!hasCliSession) {
        const recentTurns = (prev.messages || [])
          .slice(-4)
          .map(m => `${m.role === 'user' ? '用户' : '助手'}: ${String(m.content || '').slice(0, 800)}`)
          .join('\n\n');
        if (recentTurns) {
          effectivePrompt = `[续接 Antigravity 历史会话 ${existingId}]\n近期上下文：\n${recentTurns}\n\n用户最新消息：\n${prompt}`;
        }
      }
    } catch {
      // Proceed without prior context if transcript cannot be read.
    }
  }

  const args = ['--input-format', 'stream-json', '--output-format', 'stream-json'];
  if (hasCliSession) {
    args.push('--conversation', existingId);
  }
  for (const dir of extraDirs) {
    args.push('--add-dir', dir);
  }
  if (model && !isLegacyAgyModelAlias(model) && MODEL_NAME.test(model)) {
    args.push('--model', model);
  }
  if (permissionMode === 'fullAuto') {
    args.push('--dangerously-skip-permissions');
  } else if (permissionMode === 'autoEdit') {
    args.push('--mode', 'accept-edits');
  } else if (permissionMode === 'plan') {
    args.push('--mode', 'plan');
  } else {
    // Non-interactive stream-json mode has no TTY for approval prompts; use auto mode by default.
    args.push('--mode', 'auto');
  }

  if (typeof onProgress === 'function') {
    try { onProgress({ source: 'status', lastLine: '正在连接 Antigravity…', preview: '' }); } catch {}
  }

  const payload = `${JSON.stringify({ event: 'user', message: { content: effectivePrompt } })}\n`;
  let livePreview = '';
  let liveConversationId = hasCliSession ? existingId : '';
  let streamResponse = '';
  let streamDeltaAcc = '';
  let streamStatus = '';
  let streamError = '';
  let lineBuffer = '';

  const emitProgress = (obj, setStatusLine) => {
    if (typeof setStatusLine === 'function' && obj?.lastLine) {
      setStatusLine(obj.lastLine);
    }
    if (typeof onProgress === 'function') {
      try {
        onProgress({
          ...obj,
          ...(liveConversationId ? { sessionId: liveConversationId } : {}),
        });
      } catch {}
    }
  };

  const handleAgyJsonLine = (rawLine, setStatusLine) => {
    const line = String(rawLine || '').trim();
    if (!line) return;
    if (!line.startsWith('{')) {
      livePreview = (livePreview ? `${livePreview}\n${line}` : line).slice(-500);
      emitProgress({ source: 'stdout', lastLine: line.slice(0, 140), preview: livePreview }, setStatusLine);
      return;
    }
    let ev;
    try { ev = JSON.parse(line); } catch { return; }
    if (!ev || typeof ev !== 'object') return;
    const evCid = String(
      ev.conversation_id ||
      ev.step_update?.conversation_id ||
      ev.result?.conversation_id ||
      '',
    ).trim();
    const newlyDiscoveredCid = Boolean(evCid && SESSION_ID.test(evCid) && evCid !== liveConversationId);
    if (evCid && SESSION_ID.test(evCid)) {
      liveConversationId = evCid;
    }

    if (ev.event === 'init') {
      emitProgress({
        source: 'stdout',
        lastLine: hasCliSession ? 'Antigravity 会话已连接，执行中…' : '已创建 Antigravity CLI 会话，执行中…',
        preview: livePreview,
      }, setStatusLine);
      return;
    }
    if (ev.event === 'step_update' && ev.step_update) {
      const su = ev.step_update;
      if (typeof su.text_delta === 'string' && su.text_delta) {
        streamDeltaAcc += su.text_delta;
        livePreview = (livePreview + su.text_delta).slice(-3500);
        emitProgress({
          source: 'stdout',
          lastLine: livePreview.split('\n').filter(Boolean).at(-1)?.slice(0, 140) || 'Antigravity 正在回复…',
          preview: livePreview,
        }, setStatusLine);
        return;
      }
      if (typeof su.tool_name === 'string' && su.tool_name.trim()) {
        emitProgress({
          source: 'stdout',
          lastLine: `正在调用 ${su.tool_name.trim()}`,
          preview: livePreview,
        }, setStatusLine);
        return;
      }
      if (newlyDiscoveredCid) {
        emitProgress({
          source: 'stdout',
          lastLine: 'Antigravity 正在处理…',
          preview: livePreview,
        }, setStatusLine);
      }
      return;
    }
    if (ev.event === 'result' && ev.result) {
      const r = ev.result;
      if (typeof r.status === 'string') streamStatus = r.status;
      if (typeof r.response === 'string' && r.response.trim()) {
        streamResponse = r.response.trim();
        livePreview = streamResponse.slice(-3500);
        emitProgress({
          source: 'stdout',
          lastLine: livePreview.split('\n').filter(Boolean).at(-1)?.slice(0, 140) || '已完成回复',
          preview: livePreview,
        }, setStatusLine);
      }
      if (typeof r.error === 'string' && r.error.trim()) {
        streamError = r.error.trim();
      }
      return;
    }
    if (typeof ev.response === 'string' && !ev.event) {
      if (typeof ev.status === 'string') streamStatus = ev.status;
      if (ev.response.trim()) streamResponse = ev.response.trim();
      if (typeof ev.error === 'string' && ev.error.trim()) streamError = ev.error.trim();
    }
  };

  let stdout = '';
  try {
    const runResult = await spawnCliWithStdin(bin, args, payload, {
      cwd: resolvedCwd || undefined,
      signal,
      onProgress: info => {
        const setStatusLine = info?.setStatusLine;
        if (info?.source === 'stderr') {
          const cleaned = String(info.lastLine || '').trim();
          if (cleaned) {
            emitProgress({ source: 'stderr', lastLine: cleaned.slice(0, 140), preview: livePreview }, setStatusLine);
          }
          return;
        }
        lineBuffer += String(info?.rawChunk || '');
        const parts = lineBuffer.split(/\r?\n/);
        lineBuffer = parts.pop() || '';
        for (const rawLine of parts) {
          handleAgyJsonLine(rawLine, setStatusLine);
        }
      },
    });
    stdout = runResult.stdout || '';
    if (lineBuffer.trim()) {
      handleAgyJsonLine(lineBuffer);
      lineBuffer = '';
    }
  } catch (err) {
    if (lineBuffer.trim()) {
      handleAgyJsonLine(lineBuffer);
      lineBuffer = '';
    }
    const discoveredId = liveConversationId || (beforeCliMap ? detectCreatedAntigravityCliSession(cliBrainDir, beforeCliMap) : '');
    if (discoveredId && err && typeof err === 'object') {
      err.sessionId = discoveredId;
      err.conversationId = discoveredId;
    }
    throw err;
  }

  const parsed = parseAgyStreamOutput(stdout);
  const finalStatus = streamStatus || parsed.status;
  const finalError = streamError || parsed.errorText;
  const conversationId =
    liveConversationId ||
    parsed.conversationId ||
    (hasCliSession ? existingId : '') ||
    (beforeCliMap ? detectCreatedAntigravityCliSession(cliBrainDir, beforeCliMap) : '');
  if (finalStatus === 'ERROR' && finalError) {
    const err = new Error(finalError.slice(0, 300));
    if (conversationId) {
      err.sessionId = conversationId;
      err.conversationId = conversationId;
    }
    throw err;
  }

  let reply = (streamResponse || parsed.response || streamDeltaAcc.trim() || livePreview || '').trim();
  if (!reply && conversationId && SESSION_ID.test(conversationId)) {
    try {
      const snap = readAntigravitySession(conversationId, { antigravityDir: cliBrainDir, agyCli: bin, limit: 12 });
      const latestAssistant = (snap.messages || []).filter(m => m.role === 'assistant' && m.content).at(-1);
      if (latestAssistant?.content) reply = latestAssistant.content.trim();
    } catch {
      // Ignore fallback read failure.
    }
  }
  return {
    status: 'sent',
    ...(conversationId ? { conversationId, sessionId: conversationId } : {}),
    reply: reply.slice(0, 12000),
  };
}

function pickAntigravityServiceModel(model) {
  const clean = typeof model === 'string' ? model.trim() : '';
  if (!clean || clean === 'default') return 'flash';
  if (clean === 'flash' || clean === 'pro' || clean === 'flash_lite') return clean;
  if (clean.includes('flash_lite') || clean.includes('lite')) return 'flash_lite';
  if (clean.includes('pro') || clean.includes('neon') || clean.includes('opus') || clean.includes('high')) return 'pro';
  if (MODEL_NAME.test(clean) && !clean.includes('/')) return clean;
  return 'flash';
}

async function createAntigravityDesktopTurn(cfg, { existingId, prompt, model, cwd, signal, onProgress, effectiveDir, agyCli, antigravityDir, projectIdHint }) {
  let effectivePrompt = prompt;
  let title = '';
  let resolvedProjectId = projectIdHint || '';
  if (existingId && !resolvedProjectId) {
    const existingMeta = await getAntigravityDesktopConversation(cfg, existingId);
    const metaPid = existingMeta?.metadata?.projectId;
    if (typeof metaPid === 'string' && metaPid.trim() && metaPid.trim() !== 'outside-of-project') {
      resolvedProjectId = metaPid.trim();
    }
  }
  if (!resolvedProjectId && cwd) {
    const deskMap = await listAntigravityDesktopConversations(cfg, { timeoutMs: 2000 });
    if (deskMap) {
      const localRows = listAntigravitySessions({ antigravityDir: effectiveDir, agyCli, limit: 40 });
      const cwdLower = cwd.trim().toLowerCase();
      const matched = localRows.find(r => r.cwd && r.cwd.trim().toLowerCase() === cwdLower && deskMap.get(r.id)?.projectId && deskMap.get(r.id).projectId !== 'outside-of-project');
      if (matched) resolvedProjectId = deskMap.get(matched.id).projectId;
    }
  }
  if (!resolvedProjectId && cfg.projectId && cfg.projectId !== 'outside-of-project') {
    resolvedProjectId = cfg.projectId;
  }
  if (existingId && effectiveDir) {
    try {
      const prev = readAntigravitySession(existingId, { antigravityDir: effectiveDir, agyCli, limit: 8 });
      if (prev.title) title = `${prev.title.slice(0, 60)}（续）`;
      const recentTurns = (prev.messages || [])
        .slice(-4)
        .map(m => `${m.role === 'user' ? '用户' : '助手'}: ${String(m.content || '').slice(0, 800)}`)
        .join('\n\n');
      if (recentTurns) {
        effectivePrompt = `[续接 Antigravity 历史会话 ${existingId}]\n近期上下文：\n${recentTurns}\n\n用户最新消息：\n${prompt}`;
      }
    } catch {
      // Continue without prior context if transcript cannot be read.
    }
  }
  const reqBody = {
    ...(resolvedProjectId ? { projectId: resolvedProjectId } : {}),
    ...(title ? { title } : {}),
    model: pickAntigravityServiceModel(model),
    prompt: [{ text: effectivePrompt }],
  };
  const response = await fetch(`http://${cfg.address}/product.v1.ConversationService/CreateConversation`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'x-antigravity-csrf-token': cfg.csrf,
    },
    body: JSON.stringify(reqBody),
  });
  if (!response.ok) throw new Error(`Antigravity ConversationService returned HTTP ${response.status}`);
  const data = await response.json();
  const conversationId = String(data?.conversation?.id || '').trim();
  if (typeof onProgress === 'function') {
    try {
      onProgress({
        source: 'status',
        lastLine: existingId ? '已在 Antigravity 桌面端创建续聊，执行中…' : '已在 Antigravity 桌面端创建会话，执行中…',
        preview: '',
        ...(conversationId ? { sessionId: conversationId } : {}),
      });
    } catch {}
  }
  let reply = '';
  const searchDirs = resolveAntigravityDirs(antigravityDir);
  if (conversationId && SESSION_ID.test(conversationId)) {
    const deadline = Date.now() + 180_000;
    let lastContent = '';
    let lastChangedAt = 0;
    while (Date.now() < deadline) {
      if (signal?.aborted) throw Object.assign(new Error('已中止当前任务'), { aborted: true });
      await new Promise(r => setTimeout(r, 2000));
      if (signal?.aborted) throw Object.assign(new Error('已中止当前任务'), { aborted: true });
      const tf = searchDirs
        .map(root => path.join(root, conversationId, '.system_generated', 'logs', 'transcript.jsonl'))
        .find(candidate => fs.existsSync(candidate));
      if (tf) {
        try {
          const session = readAntigravitySession(conversationId, { antigravityDir, agyCli, limit: 20 });
          const assistants = (session.messages || []).filter(m => m.role === 'assistant' && m.content);
          const latest = assistants.at(-1)?.content || '';
          if (latest && latest !== lastContent) {
            lastContent = latest;
            lastChangedAt = Date.now();
            if (typeof onProgress === 'function') {
              try {
                onProgress({
                  source: 'stdout',
                  lastLine: latest.split('\n').filter(Boolean).at(-1)?.slice(0, 140) || '',
                  preview: latest.slice(-3500),
                  sessionId: conversationId,
                });
              } catch {}
            }
          }
        } catch {
          // Transcript may still be flushing.
        }
      }
      const liveConv = await getAntigravityDesktopConversation(cfg, conversationId, { timeoutMs: 2000 });
      const runState = liveConv?.state?.runState || '';
      if (runState === 'RUN_STATE_IDLE' && lastContent) {
        reply = lastContent;
        break;
      }
      if (!runState && lastContent && Date.now() - lastChangedAt >= 4500) {
        reply = lastContent;
        break;
      }
    }
    if (!reply && lastContent) reply = lastContent;
  }
  return {
    status: 'sent',
    conversationId,
    ...(conversationId ? { sessionId: conversationId } : {}),
    reply: reply
      ? reply.slice(0, 12000)
      : '（已发送到 Antigravity 桌面端，正在后台生成回复，可在桌面端或点开该会话查看实时进展）',
  };
}

async function sendAntigravityMessage(opts = {}) {
  const {
    threadId,
    prompt,
    model,
    cwd,
    permissionMode,
    attachments,
    signal,
    onProgress,
    antigravityDir,
    agyCli,
    allowFork = true,
  } = opts;
  const agyBin = resolveAgyCli(agyCli);
  const cfg = antigravityServiceConfig(opts);
  const effectiveDir = antigravityDir || defaultAntigravityDir();
  const cliBrainDir = antigravityDir || defaultAntigravityCliDir();
  const existingId = threadId && threadId !== '__new__' && SESSION_ID.test(threadId) ? threadId : '';
  const hasCliSession = Boolean(
    existingId && cliBrainDir && fs.existsSync(path.join(cliBrainDir, existingId, '.system_generated', 'logs', 'transcript.jsonl')),
  );
  const hasDesktopSession = Boolean(
    existingId && effectiveDir && fs.existsSync(path.join(effectiveDir, existingId, '.system_generated', 'logs', 'transcript.jsonl')),
  );
  const canResumeInPlaceCli = Boolean(
    existingId && agyBin && hasCliSession && (antigravityDir !== undefined ? !cfg : !hasDesktopSession),
  );

  // Existing agy CLI session can resume in-place via --conversation.
  if (canResumeInPlaceCli) {
    return sendAntigravityCliMessage(agyBin, {
      threadId,
      prompt,
      model,
      cwd,
      permissionMode,
      attachments,
      signal,
      onProgress,
      antigravityDir,
    });
  }

  // Any existing session that cannot resume in-place requires explicit confirmation when allowFork === false.
  if (existingId && allowFork === false) {
    throw Object.assign(
      new Error('Antigravity 桌面端暂不支持往已有会话原位追加消息。可点击「另开续聊」携带上下文在电脑桌面端新建可见会话。'),
      {
        status: 409,
        code: 'session_fork_required',
        reason: 'antigravity_no_inplace_append',
        canFork: true,
      },
    );
  }

  // For brand-new sessions OR confirmed forks, prefer Antigravity Desktop ConversationService
  // so the conversation and live progress appear directly inside Antigravity Desktop!
  if (cfg) {
    try {
      return await createAntigravityDesktopTurn(cfg, {
        existingId,
        prompt,
        model,
        cwd,
        signal,
        onProgress,
        effectiveDir,
        agyCli,
        antigravityDir,
      });
    } catch (err) {
      if (err?.aborted) throw err;
      if (!agyBin) throw err;
    }
  }

  if (agyBin) {
    return sendAntigravityCliMessage(agyBin, {
      threadId,
      prompt,
      model,
      cwd,
      permissionMode,
      attachments,
      signal,
      onProgress,
      antigravityDir,
    });
  }
  throw Object.assign(
    new Error('Antigravity 当前为只读浏览模式；请在电脑端注册 Antigravity 桌面服务（windows.ps1 -Action RegisterAntigravity）或安装 agy CLI 后重启 Companion。'),
    { status: 409 },
  );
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

function readCodexCatalogModels() {
  try {
    const codexHome = path.join(os.homedir(), '.codex');
    const rawCfg = fs.readFileSync(path.join(codexHome, 'config.toml'), 'utf8');
    const catMatch = rawCfg.match(/^\s*model_catalog_json\s*=\s*"([^"]+)"/m);
    const catalogFile = catMatch
      ? (path.isAbsolute(catMatch[1]) ? catMatch[1] : path.join(codexHome, catMatch[1]))
      : path.join(codexHome, 'magpie-desktop-models.json');
    if (!fs.existsSync(catalogFile)) return [];
    const parsed = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));
    const list = Array.isArray(parsed)
      ? parsed
      : (Array.isArray(parsed?.models) ? parsed.models : (Array.isArray(parsed?.items) ? parsed.items : []));
    return list
      .map(item => (typeof item === 'string' ? item : (item?.slug || item?.id || item?.model || '')))
      .filter(s => typeof s === 'string' && MODEL_NAME.test(s.trim()))
      .map(s => s.trim());
  } catch {
    return [];
  }
}

function readDefaultClaudeModel() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'settings.json'), 'utf8'));
    if (typeof raw?.model === 'string' && raw.model.trim()) return raw.model.trim();
    if (typeof raw?.env?.ANTHROPIC_DEFAULT_OPUS_MODEL === 'string' && raw.env.ANTHROPIC_DEFAULT_OPUS_MODEL.trim()) {
      return raw.env.ANTHROPIC_DEFAULT_OPUS_MODEL.trim();
    }
    return '';
  } catch {
    return '';
  }
}

function readClaudeCatalogModels() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'settings.json'), 'utf8'));
    const opts = Array.isArray(raw?.modelPicker?.options) ? raw.modelPicker.options : [];
    return opts
      .map(opt => (typeof opt === 'string' ? opt : (opt?.model || opt?.id || '')))
      .filter(s => typeof s === 'string' && MODEL_NAME.test(s.trim()))
      .map(s => s.trim());
  } catch {
    return [];
  }
}

function readDshCatalogModels() {
  try {
    const settingsPath = path.join(os.homedir(), '.dsh', 'settings.yaml');
    if (!fs.existsSync(settingsPath)) return [];
    const raw = fs.readFileSync(settingsPath, 'utf8');
    const out = [];
    for (const match of raw.matchAll(/^\s*-\s*id:\s*([^\r\n#]+)/gm)) {
      const id = match[1].trim().replace(/^['"]|['"]$/g, '');
      if (id && MODEL_NAME.test(id)) out.push(id);
    }
    return out;
  } catch {
    return [];
  }
}

let AGY_MODELS_CACHE = { at: 0, bin: '', models: [], refreshing: false };

function readAntigravityCatalogModels(agyBin) {
  const bin = agyBin || resolveAgyCli();
  if (!bin) return [];
  const lower = bin.toLowerCase();
  // Avoid spawning fake JS test stubs during unit tests
  if (lower.endsWith('.js') || lower.endsWith('.cjs') || lower.endsWith('.mjs')) return [];
  const now = Date.now();
  const stale = AGY_MODELS_CACHE.bin !== bin || now - AGY_MODELS_CACHE.at >= 5 * 60_000;
  if (stale && !AGY_MODELS_CACHE.refreshing) {
    AGY_MODELS_CACHE.refreshing = true;
    try {
      const child = execFile(
        bin,
        ['models'],
        { encoding: 'utf8', timeout: 5000, windowsHide: true },
        (err, stdout) => {
          AGY_MODELS_CACHE.refreshing = false;
          if (err) return;
          const parsed = [];
          for (const rawLine of String(stdout || '').split(/\r?\n/)) {
            const id = rawLine.split('\t')[0].trim();
            if (id && MODEL_NAME.test(id) && !parsed.includes(id)) {
              parsed.push(id);
            }
          }
          if (parsed.length > 0) {
            AGY_MODELS_CACHE.at = Date.now();
            AGY_MODELS_CACHE.bin = bin;
            AGY_MODELS_CACHE.models = parsed.slice(0, 60);
          }
        },
      );
      if (child && typeof child.unref === 'function') child.unref();
    } catch {
      AGY_MODELS_CACHE.refreshing = false;
    }
  }
  return AGY_MODELS_CACHE.models;
}

function modelsForAgent(agentId, opts = {}) {
  if (agentId === 'codex') {
    const def = readDefaultCodexModel();
    const catalog = readCodexCatalogModels();
    if (catalog.length) return [...new Set([def, ...catalog].filter(Boolean))].slice(0, 60);
    return [...new Set([def, 'gpt-5.4', 'gpt-5.3-codex', 'o3'].filter(Boolean))];
  }
  if (agentId === 'claude') {
    const def = readDefaultClaudeModel();
    const catalog = readClaudeCatalogModels();
    if (catalog.length) return [...new Set([def, 'default', ...catalog].filter(Boolean))].slice(0, 60);
    return [...new Set([def, 'default', 'sonnet', 'opus', 'haiku'].filter(Boolean))];
  }
  if (agentId === 'dsh') {
    const catalog = readDshCatalogModels();
    if (catalog.length) return [...new Set(['default', ...catalog])].slice(0, 60);
    return ['default', 'deepseek-chat', 'deepseek-reasoner'];
  }
  if (agentId === 'antigravity') {
    const catalog = readAntigravityCatalogModels(opts.agyBin);
    if (catalog.length) return [...new Set(['default', ...catalog])].slice(0, 60);
    return [
      'default',
      'group/gemini-4-neon:xhigh',
      'group/gemini-4-neon:high',
      'group/smart-split',
      'auto/gemini-4-neon',
      'auto/gemini-4-carbon',
      'auto/gemini-4-hydrogen',
      'auto/claude-opus-5-5',
      'auto/gpt-6.3-astra',
    ];
  }
  return [];
}

function discoverLocalAgents(opts = {}) {
  const {
    desktopAvailable = true,
    claudeDir = defaultClaudeDir(),
    dshDir = defaultDshDir(),
    antigravityDir,
    claudeCli,
    dshCli,
    agyCli,
    forceRefresh = false,
  } = opts;
  if (forceRefresh) invalidateToolDiscoveryCache();
  const claudeBin = claudeCli === undefined ? resolveCliBinary('claude', { forceRefresh }) : claudeCli;
  const dshBin = dshCli === undefined ? resolveCliBinary('dsh', { forceRefresh }) : dshCli;
  const agyBin = agyCli === undefined ? resolveCliBinary('agy', { forceRefresh }) : agyCli;
  const codexBin = resolveCliBinary('codex', { forceRefresh });
  const claudeSessions = listClaudeSessions({ claudeDir, claudeCli: claudeBin, limit: 50 });
  const dshSessions = listDshSessions({ dshDir, dshCli: dshBin, limit: 50 });
  const agySessions = listAntigravitySessions({ antigravityDir, agyCli: agyBin, limit: 40 });
  const agyDesktopCfg = antigravityServiceConfig(opts);
  const agyCanWrite = Boolean(agyBin || agyDesktopCfg);

  const agents = [
    {
      agentId: 'codex',
      displayName: 'Codex',
      hostId: 'local',
      online: Boolean(desktopAvailable || codexBin),
      readOnly: !desktopAvailable && !codexBin,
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
      displayName: 'Antigravity',
      hostId: 'local',
      online: agyCanWrite || agySessions.length > 0,
      readOnly: !agyCanWrite,
      sessionCount: agySessions.length,
      models: modelsForAgent('antigravity', { agyBin }),
      activeModel: 'default',
      note: agyDesktopCfg
        ? 'Antigravity 桌面端已连接（新建/续聊会话将直接显示在桌面客户端）'
        : (agyBin
          ? 'Antigravity CLI (agy) 已就绪，支持直接对话与续接会话'
          : '可浏览全部本地会话与文件改动（注册桌面服务或安装 agy CLI 后即可直接交互）'),
      capabilities: agyCanWrite
        ? ['listSessions', 'dispatchTask', 'observeTask', 'modelInfo']
        : ['listSessions', 'observeTask'],
    },
  ];
  return { hostName: hostName(), refreshedAt: Date.now(), agents };
}

function listAgentSessions(agentId, opts = {}) {
  if (agentId === 'claude') return { agent: 'claude', hostName: hostName(), readOnly: !(opts.claudeCli === undefined ? resolveCliBinary('claude') : opts.claudeCli), threads: listClaudeSessions(opts) };
  if (agentId === 'dsh') return { agent: 'dsh', hostName: hostName(), readOnly: !(opts.dshCli === undefined ? resolveCliBinary('dsh') : opts.dshCli), threads: listDshSessions(opts) };
  if (agentId === 'antigravity') return { agent: 'antigravity', hostName: hostName(), readOnly: !antigravityCanWrite(opts), threads: listAntigravitySessions(opts) };
  throw Object.assign(new Error('Choose a supported local agent.'), { status: 400 });
}

function deleteCodexDiskSession(sessionId, codexSessionsDir = defaultCodexSessionsDir()) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) {
    throw Object.assign(new Error('Choose one valid local Codex session.'), { status: 400 });
  }
  let removedCount = 0;
  if (codexSessionsDir && fs.existsSync(codexSessionsDir)) {
    const files = walkFiles(codexSessionsDir, name => name.endsWith('.jsonl'), MAX_SCAN_FILES * 8);
    const exactSuffix = `-${sessionId}.jsonl`;
    const splitMarker = `-${sessionId}_`;
    for (const entry of files) {
      const base = path.basename(entry.file);
      if (base.endsWith(exactSuffix) || base.includes(splitMarker) || base === `${sessionId}.jsonl`) {
        try {
          fs.unlinkSync(entry.file);
          removedCount += 1;
        } catch {
          // Ignore file-in-use or already-removed races.
        }
      }
    }
  }
  // Remove matching entries from ~/.codex/session_index.jsonl so the deleted chat never reappears.
  const idxPath = path.join(path.dirname(codexSessionsDir), 'session_index.jsonl');
  if (fs.existsSync(idxPath)) {
    try {
      const lines = fs.readFileSync(idxPath, 'utf8').split(/\r?\n/);
      const kept = [];
      let changed = false;
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const obj = JSON.parse(trimmed);
          if (obj && typeof obj.id === 'string' && obj.id.trim() === sessionId) {
            changed = true;
            continue;
          }
        } catch {
          // Preserve unparseable lines untouched.
        }
        kept.push(line);
      }
      if (changed) {
        const tmp = `${idxPath}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmp, kept.length ? `${kept.join('\n')}\n` : '', 'utf8');
        fs.renameSync(tmp, idxPath);
        if (removedCount === 0) removedCount = 1;
      }
    } catch {
      // Best-effort index cleanup.
    }
  }
  SESSION_SUMMARY_CACHE.clear();
  return { deleted: removedCount > 0, removedCount, agent: 'codex', threadId: sessionId };
}

function deleteAgentSession(agentId, threadId, opts = {}) {
  if (typeof threadId !== 'string' || !SESSION_ID.test(threadId)) {
    throw Object.assign(new Error('Choose one valid local agent session.'), { status: 400 });
  }
  if (agentId === 'codex') {
    return deleteCodexDiskSession(threadId, opts.codexSessionsDir || defaultCodexSessionsDir());
  }
  if (agentId === 'claude') {
    const claudeDir = opts.claudeDir || defaultClaudeDir();
    const entry = findClaudeSessionFile(threadId, claudeDir);
    let removedCount = 0;
    if (entry && fs.existsSync(entry.file)) {
      fs.unlinkSync(entry.file);
      removedCount += 1;
      const sidecarDir = path.join(path.dirname(entry.file), threadId);
      if (fs.existsSync(sidecarDir) && fs.statSync(sidecarDir).isDirectory()) {
        fs.rmSync(sidecarDir, { recursive: true, force: true });
      }
    }
    SESSION_SUMMARY_CACHE.clear();
    return { deleted: removedCount > 0, removedCount, agent: 'claude', threadId };
  }
  if (agentId === 'dsh') {
    const dshDir = opts.dshDir || defaultDshDir();
    const entry = findDshSessionFile(threadId, dshDir);
    let removedCount = 0;
    if (entry && fs.existsSync(entry.file)) {
      const sessionDir = path.dirname(entry.file);
      if (path.basename(sessionDir) === threadId) {
        fs.rmSync(sessionDir, { recursive: true, force: true });
        removedCount += 1;
      } else {
        fs.unlinkSync(entry.file);
        removedCount += 1;
      }
    }
    SESSION_SUMMARY_CACHE.clear();
    return { deleted: removedCount > 0, removedCount, agent: 'dsh', threadId };
  }
  if (agentId === 'antigravity') {
    const roots = resolveAntigravityDirs(opts.antigravityDir);
    let removedCount = 0;
    for (const root of roots) {
      if (!root || !fs.existsSync(root)) continue;
      const candidate = path.join(root, threadId);
      if (path.dirname(path.resolve(candidate)) === path.resolve(root) && fs.existsSync(candidate)) {
        fs.rmSync(candidate, { recursive: true, force: true });
        removedCount += 1;
      }
    }
    SESSION_SUMMARY_CACHE.clear();
    return { deleted: removedCount > 0, removedCount, agent: 'antigravity', threadId };
  }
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
  if (agentId === 'antigravity') return sendAntigravityMessage({ ...input, ...opts });
  throw Object.assign(new Error('Choose a supported interactive local agent.'), { status: 400 });
}

async function runSecondLook({ selfAgent = 'codex', reviewers = [], contextSummary = '', focus = '', cwd = '' } = {}, opts = {}) {
  const validReviewers = (Array.isArray(reviewers) ? reviewers : [])
    .filter(id => typeof id === 'string' && ['codex', 'claude', 'dsh', 'antigravity'].includes(id) && id !== selfAgent)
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
      const displayName = reviewerId === 'codex'
        ? 'Codex'
        : reviewerId === 'claude'
          ? 'Claude'
          : reviewerId === 'antigravity'
            ? 'Antigravity'
            : 'DSH';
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
  invalidateToolDiscoveryCache,
  resolveCliBinary,
  listClaudeSessions,
  readClaudeSession,
  sendClaudeMessage,
  listCodexDiskSessions,
  buildCodexDiskSidebar,
  readCodexDiskSession,
  sendCodexCliMessage,
  buildCodexExecArgs,
  runSecondLook,
  listDshSessions,
  readDshSession,
  sendDshMessage,
  listAntigravitySessions,
  listAntigravitySessionsAsync,
  listAntigravityDesktopConversations,
  antigravityServiceConfig,
  readCodexActiveParentsFromSqlite,
  readAntigravitySession,
  sendAntigravityMessage,
  listAgentSessions,
  readAgentMessages,
  deleteAgentSession,
  sendAgentMessage,
  discoverLocalAgents,
};
