'use strict';

const { execFileSync } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const VALID_POLICIES = new Set(['off', 'inbox', 'notify']);
const ARTIFACT_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;
const TICKET_RE = /^[a-f0-9]{64}$/;
const DELIVER_TAG_RE = /\[(?:phone|deliver|ipa|传手机)\]/i;
const DELIVERABLE_EXT_RE = /\.(ipa|tipa|deb|dylib|zip|7z|rar|pdf|ppt|pptx|key|doc|docx|pages|xls|xlsx|numbers|md|markdown|txt|csv|rtf|epub|html|htm|png|jpe?g|webp|gif|heic|bmp|svg|mp4|mov|m4v|mkv|mp3|m4a|wav|flac|aac|ogg)$/i;
const MIME_BY_EXT = {
  '.pdf': 'application/pdf',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.key': 'application/vnd.apple.keynote',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pages': 'application/vnd.apple.pages',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.numbers': 'application/vnd.apple.numbers',
  '.md': 'text/markdown; charset=utf-8',
  '.markdown': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.rtf': 'application/rtf',
  '.epub': 'application/epub+zip',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.zip': 'application/zip',
  '.tgz': 'application/gzip',
  '.7z': 'application/x-7z-compressed',
  '.rar': 'application/vnd.rar',
};
const DEFAULT_MAX_ITEMS = 120;
const DEFAULT_MAX_FILE_BYTES = 512 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;
const DEFAULT_TTL_MS = 72 * 60 * 60 * 1000;
const DEFAULT_TICKET_TTL_MS = 15 * 60 * 1000;
const MAX_TICKETS = 200;

let cachedProxyValue;

function classifyArtifactKind(fileName) {
  const lower = String(fileName || '').trim().toLowerCase();
  if (lower.endsWith('.ipa') || lower.endsWith('.tipa')) return 'ipa';
  if (lower.endsWith('.deb')) return 'deb';
  if (lower.endsWith('.dylib') || lower.endsWith('.framework')) return 'dylib';
  if (
    lower.endsWith('.zip') || lower.endsWith('.tar.gz') || lower.endsWith('.tgz') ||
    lower.endsWith('.7z') || lower.endsWith('.rar')
  ) return 'zip';
  if (lower.endsWith('.pdf')) return 'pdf';
  if (/\.(ppt|pptx|key|doc|docx|pages|xls|xlsx|numbers|md|markdown|txt|csv|rtf|epub|html|htm)$/.test(lower)) return 'doc';
  if (/\.(png|jpe?g|webp|gif|heic|bmp|svg)$/.test(lower)) return 'image';
  if (/\.(mp4|mov|m4v|mkv|mp3|m4a|wav|flac|aac|ogg)$/.test(lower)) return 'media';
  return 'file';
}

function mimeTypeForFileName(fileName) {
  const ext = path.extname(String(fileName || '').trim()).toLowerCase();
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

function isDeliverableFileName(fileName) {
  return DELIVERABLE_EXT_RE.test(String(fileName || '').trim());
}

function detectDeliverTag(text) {
  return DELIVER_TAG_RE.test(String(text || ''));
}

function safeArtifactFileName(name) {
  const raw = typeof name === 'string' ? path.basename(name.trim()) : '';
  const cleaned = raw.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(0, 140);
  return cleaned || 'artifact.bin';
}

function normalizeProjectKey(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/\.git$/i, '')
    .replace(/\/+$/g, '')
    .toLowerCase();
}

function isInsideDirectory(targetPath, parentDir) {
  const resolvedParent = path.resolve(parentDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedParent, resolvedTarget);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function computeFileSha256(filePath) {
  const hash = createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(64 * 1024);
  try {
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function parseGithubRepoFromRemote(remoteUrl) {
  const raw = String(remoteUrl || '').trim();
  if (!raw) return '';
  const sshMatch = /^git@github\.com:([^/]+\/[^/]+?)(?:\.git)?\/?$/i.exec(raw);
  if (sshMatch) return sshMatch[1];
  try {
    const parsed = new URL(raw);
    if (!/(^|\.)github\.com$/i.test(parsed.hostname)) return '';
    const repo = parsed.pathname.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/i, '');
    return /^[^/]+\/[^/]+$/.test(repo) ? repo : '';
  } catch {
    return '';
  }
}

function resolveGithubRepoFromCwd(cwd) {
  if (!cwd || typeof cwd !== 'string') return '';
  try {
    const resolved = path.resolve(cwd);
    if (!fs.existsSync(resolved)) return '';
    const remote = execFileSync('git', ['-C', resolved, 'remote', 'get-url', 'origin'], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    return parseGithubRepoFromRemote(remote);
  } catch {
    return '';
  }
}

function resolveGithubProxy() {
  if (cachedProxyValue !== undefined) return cachedProxyValue;
  const fromEnv = (process.env.HERMES_GITHUB_PROXY || process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '').trim();
  if (fromEnv) {
    cachedProxyValue = fromEnv;
    return fromEnv;
  }
  if (process.platform === 'win32') {
    try {
      const out = execFileSync(
        'reg',
        ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
        { encoding: 'utf8', timeout: 2500, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true },
      );
      const enableMatch = /ProxyEnable\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(out);
      const serverMatch = /ProxyServer\s+REG_SZ\s+(.+)/i.exec(out);
      const enabled = enableMatch ? parseInt(enableMatch[1], 16) === 1 : false;
      const server = serverMatch ? serverMatch[1].trim() : '';
      if (enabled && server) {
        const picked = server.includes('=')
          ? (server.match(/https=([^;]+)/i)?.[1] || server.match(/http=([^;]+)/i)?.[1] || '')
          : server;
        if (picked) {
          cachedProxyValue = /^https?:\/\//i.test(picked) ? picked : `http://${picked}`;
          return cachedProxyValue;
        }
      }
    } catch {
      // Ignore registry lookup failures.
    }
  }
  cachedProxyValue = '';
  return '';
}

function resolveGithubToken(owner = '') {
  const fromEnv = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();
  if (fromEnv) return fromEnv;
  try {
    const query = `protocol=https\nhost=github.com\n${owner ? `username=${owner}\n` : ''}\n`;
    const out = execFileSync('git', ['credential', 'fill'], {
      input: query,
      encoding: 'utf8',
      timeout: 5000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' },
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    });
    for (const line of out.split(/\r?\n/)) {
      const idx = line.indexOf('=');
      if (idx > 0 && line.slice(0, idx).trim() === 'password') {
        const val = line.slice(idx + 1).trim();
        if (val) return val;
      }
    }
  } catch {
    // No credential available.
  }
  return '';
}

function resolveCurlBinary() {
  if (process.platform === 'win32') {
    const gitCurl = 'C:\\Program Files\\Git\\mingw64\\bin\\curl.exe';
    if (fs.existsSync(gitCurl)) return gitCurl;
    return 'curl.exe';
  }
  return 'curl';
}

function escapeCurlCfg(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, '');
}

function runCurl(extraArgs, stdinConfig, maxBuffer = 16 * 1024 * 1024) {
  const args = ['-sS', '--http1.1', '--connect-timeout', '20', '--max-time', '180'];
  const proxy = resolveGithubProxy();
  if (proxy) args.push('--proxy', proxy);
  args.push(...extraArgs, '-K', '-');
  return execFileSync(resolveCurlBinary(), args, {
    input: stdinConfig,
    encoding: 'utf8',
    maxBuffer,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function githubApiGet(apiPath, token) {
  const url = `https://api.github.com${apiPath}`;
  const cfg = [
    `url = "${escapeCurlCfg(url)}"`,
    ...(token ? [`header = "Authorization: Bearer ${escapeCurlCfg(token)}"`] : []),
    'header = "Accept: application/vnd.github+json"',
    'header = "User-Agent: Hermes-Bot-Artifact-Delivery"',
  ].join('\n') + '\n';
  let stdout;
  try {
    stdout = runCurl([], cfg);
  } catch (err) {
    const msg = String(err?.stderr || err?.message || 'GitHub API request failed')
      .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
      .slice(0, 260);
    throw Object.assign(new Error(`GitHub API 请求失败：${msg}`), { status: 502 });
  }
  let parsed;
  try {
    parsed = JSON.parse(stdout || '{}');
  } catch {
    throw Object.assign(new Error('GitHub API 返回了无效的 JSON。'), { status: 502 });
  }
  if (parsed && typeof parsed.message === 'string' && !Array.isArray(parsed.workflow_runs) && !Array.isArray(parsed.artifacts) && parsed.status && Number(parsed.status) >= 400) {
    throw Object.assign(new Error(`GitHub API 错误：${parsed.message}`), { status: Number(parsed.status) || 502 });
  }
  return parsed;
}

function listGithubWorkflowArtifacts({ cwd = '', repo = '', limit = 6 } = {}) {
  const cleanRepo = (repo && /^[^/]+\/[^/]+$/.test(repo.trim())) ? repo.trim() : resolveGithubRepoFromCwd(cwd);
  if (!cleanRepo) {
    throw Object.assign(new Error('未识别到 GitHub 仓库（请传入 owner/repo 或选择绑定了 GitHub 远程的工作区）。'), { status: 400 });
  }
  const owner = cleanRepo.split('/')[0];
  const token = resolveGithubToken(owner);
  const safeLimit = Math.max(1, Math.min(15, Number(limit) || 6));
  const runsResp = githubApiGet(`/repos/${cleanRepo}/actions/runs?status=completed&per_page=${safeLimit}`, token);
  const rawRuns = Array.isArray(runsResp?.workflow_runs) ? runsResp.workflow_runs : [];
  const runs = [];
  for (const run of rawRuns) {
    if (!run || typeof run.id !== 'number') continue;
    const ok = run.conclusion === 'success';
    let artifacts = [];
    if (ok) {
      try {
        const artResp = githubApiGet(`/repos/${cleanRepo}/actions/runs/${run.id}/artifacts?per_page=20`, token);
        artifacts = (Array.isArray(artResp?.artifacts) ? artResp.artifacts : [])
          .filter(a => a && typeof a.id === 'number' && !a.expired)
          .map(a => ({
            id: a.id,
            name: String(a.name || `artifact-${a.id}`),
            size: Number(a.size_in_bytes) || 0,
            archiveDownloadUrl: String(a.archive_download_url || ''),
            createdAt: a.created_at || '',
            expiresAt: a.expires_at || '',
          }));
      } catch {
        artifacts = [];
      }
    }
    const displayTitle = String(run.display_title || run.name || '');
    const commitMsg = String(run.head_commit?.message || '');
    runs.push({
      id: run.id,
      name: String(run.name || 'Workflow'),
      displayTitle,
      conclusion: String(run.conclusion || ''),
      branch: String(run.head_branch || ''),
      commitSha: String(run.head_sha || '').slice(0, 7),
      createdAt: run.created_at || '',
      updatedAt: run.updated_at || '',
      htmlUrl: String(run.html_url || ''),
      deliverTagDetected: detectDeliverTag(`${displayTitle}\n${commitMsg}`),
      artifacts,
    });
  }
  return { repo: cleanRepo, runs };
}

function downloadGithubArtifactToFile({ repo, artifactId, destPath, token }) {
  const owner = String(repo || '').split('/')[0] || '';
  const authToken = token || resolveGithubToken(owner);
  if (!authToken) {
    throw Object.assign(new Error('未找到可用的 GitHub 凭据（请配置 GITHUB_TOKEN 或 Git Credential Manager）。'), { status: 401 });
  }
  const url = `https://api.github.com/repos/${repo}/actions/artifacts/${artifactId}/zip`;
  const cfg = [
    `url = "${escapeCurlCfg(url)}"`,
    `header = "Authorization: Bearer ${escapeCurlCfg(authToken)}"`,
    'header = "Accept: application/vnd.github+json"',
    'header = "User-Agent: Hermes-Bot-Artifact-Delivery"',
  ].join('\n') + '\n';
  let headerOut;
  try {
    headerOut = runCurl(['-D', '-', '-o', process.platform === 'win32' ? 'NUL' : '/dev/null'], cfg);
  } catch (err) {
    const msg = String(err?.stderr || err?.message || 'redirect failed')
      .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
      .slice(0, 220);
    throw Object.assign(new Error(`获取 GitHub 产物下载地址失败：${msg}`), { status: 502 });
  }
  let location = '';
  for (const line of headerOut.split(/\r?\n/)) {
    if (line.toLowerCase().startsWith('location:')) {
      location = line.slice(line.indexOf(':') + 1).trim();
      break;
    }
  }
  if (!location) {
    throw Object.assign(new Error('GitHub 未返回产物下载重定向地址。'), { status: 502 });
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  // Do NOT forward the GitHub credential to the signed storage URL.
  const dlCfg = [
    `url = "${escapeCurlCfg(location)}"`,
    'header = "User-Agent: Hermes-Bot-Artifact-Delivery"',
  ].join('\n') + '\n';
  try {
    runCurl(['--max-time', '300', '-f', '-o', destPath], dlCfg);
  } catch (err) {
    try { if (fs.existsSync(destPath)) fs.unlinkSync(destPath); } catch {}
    const msg = String(err?.stderr || err?.message || 'download failed').slice(0, 220);
    throw Object.assign(new Error(`下载 GitHub 产物失败：${msg}`), { status: 502 });
  }
  if (!fs.existsSync(destPath) || fs.statSync(destPath).size === 0) {
    throw Object.assign(new Error('下载到的 GitHub 产物文件为空。'), { status: 502 });
  }
  return destPath;
}

const EXTRACT_PRIORITY = ['.ipa', '.tipa', '.deb', '.dylib'];

function priorityOfEntry(name) {
  const lower = String(name || '').toLowerCase();
  for (let i = 0; i < EXTRACT_PRIORITY.length; i += 1) {
    if (lower.endsWith(EXTRACT_PRIORITY[i])) return i;
  }
  return -1;
}

function findEocdOffset(buf) {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}

function extractPrimaryViaTarFallback(zipPath, outDir) {
  const tempDir = fs.mkdtempSync(path.join(outDir, '.zip-extract-'));
  try {
    execFileSync('tar', ['-xf', zipPath, '-C', tempDir], {
      stdio: 'ignore',
      timeout: 60_000,
      windowsHide: true,
    });
    let best = null;
    const stack = [tempDir];
    while (stack.length) {
      const dir = stack.pop();
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          if (ent.name !== '__MACOSX') stack.push(full);
        } else if (ent.isFile()) {
          const prio = priorityOfEntry(ent.name);
          if (prio < 0) continue;
          const size = fs.statSync(full).size;
          if (!best || prio < best.prio || (prio === best.prio && size > best.size)) {
            best = { full, name: ent.name, prio, size };
          }
        }
      }
    }
    if (!best) return { extracted: false, filePath: zipPath, fileName: path.basename(zipPath) };
    const safeName = safeArtifactFileName(best.name);
    const outPath = path.join(outDir, safeName);
    fs.copyFileSync(best.full, outPath);
    return { extracted: true, filePath: outPath, fileName: safeName };
  } catch {
    return { extracted: false, filePath: zipPath, fileName: path.basename(zipPath) };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function extractPrimaryFromZip(zipPath, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  let buf;
  try {
    const st = fs.statSync(zipPath);
    if (st.size > 450 * 1024 * 1024) {
      return extractPrimaryViaTarFallback(zipPath, outDir);
    }
    buf = fs.readFileSync(zipPath);
  } catch {
    return { extracted: false, filePath: zipPath, fileName: path.basename(zipPath) };
  }
  const eocdOffset = findEocdOffset(buf);
  if (eocdOffset < 0) {
    return { extracted: false, filePath: zipPath, fileName: path.basename(zipPath) };
  }
  const entryCount = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (entryCount === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    return extractPrimaryViaTarFallback(zipPath, outDir);
  }
  let pos = cdOffset;
  let best = null;
  for (let i = 0; i < entryCount && pos + 46 <= buf.length; i += 1) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const entryName = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;
    if (entryName.endsWith('/') || entryName.startsWith('__MACOSX/') || entryName.includes('/__MACOSX/')) continue;
    const baseName = path.basename(entryName);
    const prio = priorityOfEntry(baseName);
    if (prio < 0) continue;
    if (!best || prio < best.prio || (prio === best.prio && uncompSize > best.uncompSize)) {
      best = { baseName, method, compSize, uncompSize, localHeaderOffset, prio };
    }
  }
  if (!best) {
    return { extracted: false, filePath: zipPath, fileName: path.basename(zipPath) };
  }
  if (best.compSize === 0xffffffff || best.uncompSize === 0xffffffff || best.localHeaderOffset === 0xffffffff) {
    return extractPrimaryViaTarFallback(zipPath, outDir);
  }
  if (best.localHeaderOffset + 30 > buf.length || buf.readUInt32LE(best.localHeaderOffset) !== 0x04034b50) {
    return extractPrimaryViaTarFallback(zipPath, outDir);
  }
  const lhNameLen = buf.readUInt16LE(best.localHeaderOffset + 26);
  const lhExtraLen = buf.readUInt16LE(best.localHeaderOffset + 28);
  const dataStart = best.localHeaderOffset + 30 + lhNameLen + lhExtraLen;
  const compressed = buf.subarray(dataStart, dataStart + best.compSize);
  let output;
  try {
    if (best.method === 0) {
      output = compressed;
    } else if (best.method === 8) {
      output = zlib.inflateRawSync(compressed);
    } else {
      return extractPrimaryViaTarFallback(zipPath, outDir);
    }
  } catch {
    return extractPrimaryViaTarFallback(zipPath, outDir);
  }
  const safeName = safeArtifactFileName(best.baseName);
  const outPath = path.join(outDir, safeName);
  fs.writeFileSync(outPath, output);
  return { extracted: true, filePath: outPath, fileName: safeName };
}

class ArtifactStore {
  constructor({
    directory,
    stagingDir,
    maxItems = DEFAULT_MAX_ITEMS,
    maxFileBytes = DEFAULT_MAX_FILE_BYTES,
    maxTotalBytes = DEFAULT_MAX_TOTAL_BYTES,
    defaultTtlMs = DEFAULT_TTL_MS,
  } = {}) {
    this.directory = directory || null;
    this.file = directory ? path.join(directory, 'hive-artifacts.json') : null;
    this.stagingDir = stagingDir || (directory ? path.join(directory, 'artifacts-staging') : path.join(os.tmpdir(), 'hermes-artifacts-staging'));
    this.maxItems = maxItems;
    this.maxFileBytes = maxFileBytes;
    this.maxTotalBytes = maxTotalBytes;
    this.defaultTtlMs = defaultTtlMs;
    this.tickets = new Map();
    this.deferredDeleteTimers = new Map();
    const loaded = this.load();
    this.items = loaded.items;
    this.policies = loaded.policies;
  }

  load() {
    if (!this.file || !fs.existsSync(this.file)) return { items: [], policies: {} };
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const items = Array.isArray(parsed?.items) ? parsed.items.filter(x => x && typeof x.id === 'string' && typeof x.filePath === 'string') : [];
      const policies = {};
      if (parsed?.policies && typeof parsed.policies === 'object' && !Array.isArray(parsed.policies)) {
        for (const [k, v] of Object.entries(parsed.policies)) {
          const norm = normalizeProjectKey(k);
          if (norm && VALID_POLICIES.has(v)) policies[norm] = v;
        }
      }
      return { items, policies };
    } catch {
      return { items: [], policies: {} };
    }
  }

  save() {
    if (!this.file) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ items: this.items, policies: this.policies }, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    } catch {
      // Keep in-memory state if transient disk error occurs.
    }
  }

  toPublicItem(item) {
    return {
      id: item.id,
      name: item.name,
      kind: item.kind,
      project: item.project,
      agentId: item.agentId || 'manual',
      source: item.source || 'local',
      cwd: item.cwd || '',
      repo: item.repo || '',
      runId: item.runId || '',
      commitSha: item.commitSha || '',
      note: item.note || '',
      size: Number(item.size) || 0,
      sha256: item.sha256 || '',
      deliver: Boolean(item.deliver),
      installedAt: item.installedAt || null,
      createdAt: Number(item.createdAt) || 0,
      expiresAt: item.expiresAt || null,
    };
  }

  unlinkManaged(item) {
    if (!item || !item.managedFile || !item.filePath) return;
    try {
      if (isInsideDirectory(item.filePath, this.stagingDir) && fs.existsSync(item.filePath)) {
        fs.unlinkSync(item.filePath);
      }
    } catch {
      // Best-effort cleanup.
    }
  }

  invalidateTicketsFor(artifactId) {
    for (const [ticket, info] of this.tickets.entries()) {
      if (info.artifactId === artifactId) this.tickets.delete(ticket);
    }
  }

  cancelDeferredDelete(artifactId) {
    const timer = this.deferredDeleteTimers.get(artifactId);
    if (timer) {
      clearTimeout(timer);
      this.deferredDeleteTimers.delete(artifactId);
    }
  }

  scheduleDeferredDelete(artifactId, delayMs = 180_000) {
    if (!artifactId) return;
    this.cancelDeferredDelete(artifactId);
    const ms = Math.max(50, Math.min(900_000, Number(delayMs) || 180_000));
    const timer = setTimeout(() => {
      this.deferredDeleteTimers.delete(artifactId);
      try {
        this.deleteArtifacts({ artifactId });
      } catch {
        // Ignore already-deleted or missing items.
      }
    }, ms);
    if (typeof timer.unref === 'function') timer.unref();
    this.deferredDeleteTimers.set(artifactId, timer);
  }

  notifyDownloadCompleted(ticket, { statusCode = 200, end = 0, total = 0 } = {}) {
    if (typeof ticket !== 'string' || !TICKET_RE.test(ticket)) return;
    const entry = this.tickets.get(ticket);
    if (!entry || !entry.artifactId) return;
    const item = this.items.find(x => x.id === entry.artifactId);
    if (!item || item.pendingHostDelete !== true) return;
    const isComplete = statusCode === 200 || (statusCode === 206 && total > 0 && end >= total - 1);
    if (isComplete) {
      this.scheduleDeferredDelete(item.id, 5000);
    }
  }

  getPolicy(projectKey) {
    const key = normalizeProjectKey(projectKey);
    if (!key) return 'inbox';
    return this.policies[key] || 'inbox';
  }

  setPolicy(projectKey, policy) {
    const key = normalizeProjectKey(projectKey);
    if (!key || key.length > 160) {
      throw Object.assign(new Error('请提供有效的项目或仓库名称。'), { status: 400 });
    }
    if (!VALID_POLICIES.has(policy)) {
      throw Object.assign(new Error('投递策略仅支持 off / inbox / notify。'), { status: 400 });
    }
    this.policies[key] = policy;
    this.save();
    return { projectKey: key, policy, policies: { ...this.policies } };
  }

  computeStagingBytes() {
    let total = 0;
    for (const item of this.items) {
      if (item.managedFile && item.filePath && fs.existsSync(item.filePath)) {
        total += Number(item.size) || 0;
      }
    }
    return total;
  }

  pruneExpired(now = Date.now()) {
    let changed = false;
    const kept = [];
    let totalBytes = 0;
    for (const item of this.items) {
      const expired = Boolean(item.expiresAt && now > item.expiresAt);
      const missing = !item.filePath || !fs.existsSync(item.filePath);
      const overCount = kept.length >= this.maxItems;
      const itemSize = Number(item.size) || 0;
      const overBytes = item.managedFile && totalBytes + itemSize > this.maxTotalBytes;
      if (expired || missing || overCount || overBytes) {
        this.cancelDeferredDelete(item.id);
        this.unlinkManaged(item);
        this.invalidateTicketsFor(item.id);
        changed = true;
      } else {
        if (item.managedFile) totalBytes += itemSize;
        kept.push(item);
      }
    }
    if (changed) {
      this.items = kept;
      this.save();
    }
    // Prune expired download tickets too.
    for (const [ticket, info] of this.tickets.entries()) {
      if (now > info.expiresAt) this.tickets.delete(ticket);
    }
    return changed;
  }

  list() {
    this.pruneExpired();
    const publicItems = this.items.map(item => this.toPublicItem(item));
    const pendingDeliverCount = publicItems.filter(item => item.deliver && !item.installedAt).length;
    return {
      items: publicItems,
      policies: { ...this.policies },
      stagingBytes: this.computeStagingBytes(),
      pendingDeliverCount,
    };
  }

  publishLocalFile({
    filePath,
    displayName,
    project,
    agentId,
    source = 'local',
    cwd = '',
    repo = '',
    runId = '',
    commitSha = '',
    note = '',
    deliver,
    force = false,
    ttlHours,
  } = {}) {
    if (typeof filePath !== 'string' || !filePath.trim()) {
      throw Object.assign(new Error('请提供产物文件路径。'), { status: 400 });
    }
    const resolved = path.resolve(filePath.trim());
    if (!fs.existsSync(resolved)) {
      throw Object.assign(new Error(`找不到产物文件：${resolved}`), { status: 404 });
    }
    const st = fs.statSync(resolved);
    if (!st.isFile()) {
      throw Object.assign(new Error('指定的产物路径不是文件。'), { status: 400 });
    }
    if (st.size <= 0) {
      throw Object.assign(new Error('产物文件为空，跳过入箱。'), { status: 400 });
    }
    if (st.size > this.maxFileBytes) {
      throw Object.assign(new Error(`产物文件超过大小上限（${Math.round(this.maxFileBytes / 1024 / 1024)} MB）。`), { status: 413 });
    }

    const cleanRepo = typeof repo === 'string' && repo.trim()
      ? repo.trim().replace(/\.git$/i, '').slice(0, 160)
      : (cwd ? resolveGithubRepoFromCwd(cwd) : '');
    const cleanCwd = typeof cwd === 'string' ? cwd.trim().slice(0, 400) : '';
    const inferredProject = (typeof project === 'string' && project.trim())
      || (cleanRepo ? cleanRepo.split('/').pop() : '')
      || (cleanCwd ? path.basename(cleanCwd) : path.basename(path.dirname(resolved)))
      || 'default';
    const cleanProject = String(inferredProject).slice(0, 120);
    const policyKey = normalizeProjectKey(cleanRepo || cleanProject);
    const policy = this.getPolicy(policyKey);
    if (policy === 'off' && !force && deliver !== true) {
      return { skipped: true, reason: 'policy_off', project: cleanProject, policy };
    }
    const shouldDeliver = typeof deliver === 'boolean' ? deliver : (policy === 'notify');

    const safeName = safeArtifactFileName(displayName || path.basename(resolved));
    const id = `art-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
    fs.mkdirSync(this.stagingDir, { recursive: true });
    const stagedPath = path.join(this.stagingDir, `${id}-${safeName}`);
    fs.copyFileSync(resolved, stagedPath);
    const sha256 = computeFileSha256(stagedPath);
    const now = Date.now();
    const numericTtlHours = Number(ttlHours);
    const ttlMs = Number.isFinite(numericTtlHours) && numericTtlHours > 0
      ? Math.min(30 * 24, numericTtlHours) * 60 * 60 * 1000
      : this.defaultTtlMs;

    const record = {
      id,
      name: safeName,
      kind: classifyArtifactKind(safeName),
      project: cleanProject,
      agentId: typeof agentId === 'string' && agentId.trim() ? agentId.trim().slice(0, 40) : 'manual',
      source: typeof source === 'string' && source.trim() ? source.trim().slice(0, 40) : 'local',
      cwd: cleanCwd,
      repo: cleanRepo,
      runId: runId ? String(runId).slice(0, 40) : '',
      commitSha: commitSha ? String(commitSha).slice(0, 16) : '',
      note: typeof note === 'string' ? note.trim().slice(0, 300) : '',
      size: st.size,
      sha256,
      deliver: shouldDeliver,
      installedAt: null,
      createdAt: now,
      expiresAt: now + ttlMs,
      filePath: stagedPath,
      managedFile: true,
    };

    this.items.unshift(record);
    this.pruneExpired(now);
    this.save();
    return { skipped: false, item: this.toPublicItem(record) };
  }

  publishWorkspaceFile({ cwd, relPath, ...rest } = {}) {
    if (typeof cwd !== 'string' || !cwd.trim()) {
      throw Object.assign(new Error('请提供工作区目录。'), { status: 400 });
    }
    if (typeof relPath !== 'string' || !relPath.trim()) {
      throw Object.assign(new Error('请提供相对文件路径。'), { status: 400 });
    }
    const root = path.resolve(cwd.trim());
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
      throw Object.assign(new Error('工作区目录不存在。'), { status: 400 });
    }
    const target = path.resolve(root, relPath.trim());
    if (!isInsideDirectory(target, root)) {
      throw Object.assign(new Error('禁止访问工作区目录之外的文件。'), { status: 400 });
    }
    return this.publishLocalFile({
      ...rest,
      filePath: target,
      source: 'workspace',
      cwd: root,
    });
  }

  async listGithubRuns({ cwd = '', repo = '', limit = 6 } = {}) {
    return listGithubWorkflowArtifacts({ cwd, repo, limit });
  }

  async importGithubArtifact({
    cwd = '',
    repo = '',
    runId,
    artifactId,
    project = '',
    agentId = 'github',
    note = '',
    deliver,
    force = true,
    extractPrimary = true,
    ttlHours,
  } = {}) {
    const cleanRepo = (repo && /^[^/]+\/[^/]+$/.test(repo.trim())) ? repo.trim() : resolveGithubRepoFromCwd(cwd);
    if (!cleanRepo) {
      throw Object.assign(new Error('未识别到 GitHub 仓库。'), { status: 400 });
    }
    const owner = cleanRepo.split('/')[0];
    const token = resolveGithubToken(owner);
    if (!token) {
      throw Object.assign(new Error('未找到可用的 GitHub 凭据（请配置 GITHUB_TOKEN 或 Git Credential Manager）。'), { status: 401 });
    }
    let pickedRunId = runId ? Number(runId) : 0;
    let pickedArtifact = null;
    let pickedCommitSha = '';
    let autoDeliver = deliver;

    if (!pickedRunId || !artifactId) {
      const listing = listGithubWorkflowArtifacts({ cwd, repo: cleanRepo, limit: 8 });
      const candidates = listing.runs.filter(r => r.conclusion === 'success' && r.artifacts.length > 0);
      const targetRun = pickedRunId ? candidates.find(r => r.id === pickedRunId) : candidates[0];
      if (!targetRun) {
        throw Object.assign(new Error('未找到带有可用产物的成功 GitHub 构建。'), { status: 404 });
      }
      pickedRunId = targetRun.id;
      pickedCommitSha = targetRun.commitSha || '';
      if (autoDeliver === undefined && targetRun.deliverTagDetected) {
        autoDeliver = true;
      }
      pickedArtifact = artifactId
        ? targetRun.artifacts.find(a => a.id === Number(artifactId))
        : (targetRun.artifacts.find(a => /ipa|ios|tweak|deb|dylib|plugin/i.test(a.name)) || targetRun.artifacts[0]);
      if (!pickedArtifact) {
        throw Object.assign(new Error('指定的 GitHub 构建中未找到该产物或已过期。'), { status: 404 });
      }
    } else {
      pickedArtifact = { id: Number(artifactId), name: `artifact-${artifactId}` };
    }

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-gh-art-'));
    try {
      const zipName = safeArtifactFileName(
        pickedArtifact.name.toLowerCase().endsWith('.zip') ? pickedArtifact.name : `${pickedArtifact.name}.zip`,
      );
      const zipPath = path.join(tempDir, zipName);
      downloadGithubArtifactToFile({
        repo: cleanRepo,
        artifactId: pickedArtifact.id,
        destPath: zipPath,
        token,
      });
      const finalFile = extractPrimary
        ? extractPrimaryFromZip(zipPath, path.join(tempDir, 'out'))
        : { extracted: false, filePath: zipPath, fileName: zipName };
      return this.publishLocalFile({
        filePath: finalFile.filePath,
        displayName: finalFile.fileName,
        project: project || cleanRepo.split('/').pop(),
        agentId: agentId || 'github',
        source: 'github',
        cwd,
        repo: cleanRepo,
        runId: String(pickedRunId),
        commitSha: pickedCommitSha,
        note: note || `GitHub Run #${pickedRunId}`,
        deliver: autoDeliver,
        force,
        ttlHours,
      });
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  issueDownloadTicket(artifactId, { ttlMs = DEFAULT_TICKET_TTL_MS } = {}) {
    if (typeof artifactId !== 'string' || !ARTIFACT_ID_RE.test(artifactId.trim())) {
      throw Object.assign(new Error('Invalid artifact id.'), { status: 400 });
    }
    this.pruneExpired();
    const item = this.items.find(x => x.id === artifactId.trim());
    if (!item || !item.filePath || !fs.existsSync(item.filePath)) {
      throw Object.assign(new Error('产物不存在或已被清理。'), { status: 404 });
    }
    const st = fs.statSync(item.filePath);
    while (this.tickets.size >= MAX_TICKETS) {
      const oldest = this.tickets.keys().next().value;
      if (!oldest) break;
      this.tickets.delete(oldest);
    }
    const ticket = randomBytes(32).toString('hex');
    const expiresAt = Date.now() + Math.max(60_000, Math.min(60 * 60_000, Number(ttlMs) || DEFAULT_TICKET_TTL_MS));
    this.tickets.set(ticket, {
      ticket,
      artifactId: item.id,
      filePath: item.filePath,
      fileName: item.name,
      size: st.size,
      kind: item.kind,
      expiresAt,
    });
    return {
      ticket,
      artifactId: item.id,
      fileName: item.name,
      kind: item.kind,
      size: st.size,
      expiresAt,
      path: `/hive/artifacts/dl/${ticket}/${encodeURIComponent(item.name)}`,
    };
  }

  issueWorkspaceFileTicket({ cwd, relPath, ttlMs = DEFAULT_TICKET_TTL_MS } = {}) {
    if (typeof cwd !== 'string' || !cwd.trim()) {
      throw Object.assign(new Error('请提供工作区目录。'), { status: 400 });
    }
    if (typeof relPath !== 'string' || !relPath.trim()) {
      throw Object.assign(new Error('请提供相对文件路径。'), { status: 400 });
    }
    const root = path.resolve(cwd.trim());
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
      throw Object.assign(new Error('工作区目录不存在。'), { status: 400 });
    }
    const target = path.resolve(root, relPath.trim());
    if (!isInsideDirectory(target, root)) {
      throw Object.assign(new Error('禁止访问工作区目录之外的文件。'), { status: 400 });
    }
    if (!fs.existsSync(target)) {
      throw Object.assign(new Error('工作区文件不存在。'), { status: 404 });
    }
    const st = fs.statSync(target);
    if (!st.isFile()) {
      throw Object.assign(new Error('指定路径不是文件。'), { status: 400 });
    }
    if (st.size <= 0) {
      throw Object.assign(new Error('文件内容为空。'), { status: 400 });
    }
    if (st.size > this.maxFileBytes) {
      throw Object.assign(new Error(`文件超过大小上限（${Math.round(this.maxFileBytes / 1024 / 1024)} MB）。`), { status: 413 });
    }
    this.pruneExpired();
    while (this.tickets.size >= MAX_TICKETS) {
      const oldest = this.tickets.keys().next().value;
      if (!oldest) break;
      this.tickets.delete(oldest);
    }
    const fileName = safeArtifactFileName(path.basename(target));
    const kind = classifyArtifactKind(fileName);
    const ticket = randomBytes(32).toString('hex');
    const expiresAt = Date.now() + Math.max(60_000, Math.min(60 * 60_000, Number(ttlMs) || DEFAULT_TICKET_TTL_MS));
    this.tickets.set(ticket, {
      ticket,
      artifactId: '',
      filePath: target,
      fileName,
      size: st.size,
      kind,
      expiresAt,
    });
    return {
      ticket,
      artifactId: '',
      fileName,
      kind,
      size: st.size,
      expiresAt,
      path: `/hive/artifacts/dl/${ticket}/${encodeURIComponent(fileName)}`,
    };
  }

  resolveDownloadTicket(ticket) {
    if (typeof ticket !== 'string' || !TICKET_RE.test(ticket)) return null;
    const entry = this.tickets.get(ticket);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.tickets.delete(ticket);
      return null;
    }
    if (!entry.filePath || !fs.existsSync(entry.filePath)) {
      this.tickets.delete(ticket);
      return null;
    }
    return entry;
  }

  markUsed(artifactId, { deleteHostCopy = false, deferDeleteMs = 0 } = {}) {
    if (typeof artifactId !== 'string' || !ARTIFACT_ID_RE.test(artifactId.trim())) {
      throw Object.assign(new Error('Invalid artifact id.'), { status: 400 });
    }
    const idx = this.items.findIndex(x => x.id === artifactId.trim());
    if (idx < 0) {
      throw Object.assign(new Error('产物不存在或已被清理。'), { status: 404 });
    }
    const item = this.items[idx];
    item.installedAt = Date.now();
    item.deliver = false;
    const deferMs = Number(deferDeleteMs) || 0;
    if (deleteHostCopy && deferMs > 0) {
      item.pendingHostDelete = true;
      this.scheduleDeferredDelete(item.id, deferMs);
      this.save();
      return {
        ok: true,
        deleted: false,
        scheduledDelete: true,
        item: this.toPublicItem(item),
        stagingBytes: this.computeStagingBytes(),
      };
    }
    if (deleteHostCopy) {
      this.cancelDeferredDelete(item.id);
      this.unlinkManaged(item);
      this.invalidateTicketsFor(item.id);
      this.items.splice(idx, 1);
      this.save();
      return {
        ok: true,
        deleted: true,
        scheduledDelete: false,
        item: this.toPublicItem(item),
        stagingBytes: this.computeStagingBytes(),
      };
    }
    this.save();
    return {
      ok: true,
      deleted: false,
      scheduledDelete: false,
      item: this.toPublicItem(item),
      stagingBytes: this.computeStagingBytes(),
    };
  }

  deleteArtifacts({ artifactId = '', clearAll = false, clearUsedOnly = false } = {}) {
    let removedCount = 0;
    const cleanId = typeof artifactId === 'string' ? artifactId.trim() : '';
    if (cleanId) {
      if (!ARTIFACT_ID_RE.test(cleanId)) {
        throw Object.assign(new Error('Invalid artifact id.'), { status: 400 });
      }
      const idx = this.items.findIndex(x => x.id === cleanId);
      if (idx >= 0) {
        const [removed] = this.items.splice(idx, 1);
        this.cancelDeferredDelete(removed.id);
        this.unlinkManaged(removed);
        this.invalidateTicketsFor(removed.id);
        removedCount = 1;
      }
    } else if (clearAll) {
      for (const item of this.items) {
        this.cancelDeferredDelete(item.id);
        this.unlinkManaged(item);
        this.invalidateTicketsFor(item.id);
        removedCount += 1;
      }
      this.items = [];
    } else if (clearUsedOnly) {
      const keep = [];
      for (const item of this.items) {
        if (item.installedAt) {
          this.cancelDeferredDelete(item.id);
          this.unlinkManaged(item);
          this.invalidateTicketsFor(item.id);
          removedCount += 1;
        } else {
          keep.push(item);
        }
      }
      this.items = keep;
    } else {
      throw Object.assign(new Error('请指定要清理的产物或清理范围。'), { status: 400 });
    }
    if (removedCount > 0) this.save();
    return { ok: true, removedCount, stagingBytes: this.computeStagingBytes() };
  }
}

module.exports = {
  ARTIFACT_ID_RE,
  ArtifactStore,
  VALID_POLICIES,
  classifyArtifactKind,
  detectDeliverTag,
  downloadGithubArtifactToFile,
  extractPrimaryFromZip,
  isDeliverableFileName,
  listGithubWorkflowArtifacts,
  mimeTypeForFileName,
  normalizeProjectKey,
  parseGithubRepoFromRemote,
  resolveGithubRepoFromCwd,
  safeArtifactFileName,
};
