'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAX_WORKSPACES = 60;
const MAX_BROWSE_ENTRIES = 80;

function normalizeDir(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 400) return '';
  try {
    return path.resolve(trimmed);
  } catch {
    return '';
  }
}

function isRealDirectory(dirPath) {
  if (!dirPath) return false;
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function folderDisplayName(dirPath) {
  const clean = dirPath.replace(/[\\/]+$/, '');
  if (!clean) return dirPath;
  const base = path.basename(clean);
  return base || clean;
}

class WorkspaceStore {
  constructor({ directory } = {}) {
    this.file = directory ? path.join(directory, 'hive-workspaces.json') : null;
    this.custom = this.load();
  }

  load() {
    if (!this.file || !fs.existsSync(this.file)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return Array.isArray(parsed)
        ? parsed.filter(item => item && typeof item.path === 'string' && item.path.trim())
        : [];
    } catch {
      return [];
    }
  }

  save() {
    if (!this.file) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.custom.slice(0, MAX_WORKSPACES), null, 2), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    } catch {
      // Keep in-memory state if disk write fails transiently.
    }
  }

  list(discoveredCwds = []) {
    const map = new Map();
    for (const raw of discoveredCwds) {
      const resolved = normalizeDir(raw);
      if (!resolved) continue;
      const key = resolved.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(key, {
          id: key,
          name: folderDisplayName(resolved),
          path: resolved,
          count: 1,
          exists: isRealDirectory(resolved),
          custom: false,
        });
      }
    }

    for (const item of this.custom) {
      const resolved = normalizeDir(item.path);
      if (!resolved) continue;
      const key = resolved.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.custom = true;
        if (item.name && item.name.trim()) existing.name = item.name.trim();
      } else {
        map.set(key, {
          id: key,
          name: (item.name && item.name.trim()) || folderDisplayName(resolved),
          path: resolved,
          count: 0,
          exists: isRealDirectory(resolved),
          custom: true,
        });
      }
    }

    return [...map.values()]
      .filter(item => item.exists || item.count > 0)
      .sort((a, b) => Number(b.custom) - Number(a.custom) || b.count - a.count || a.name.localeCompare(b.name));
  }

  add({ path: rawPath, name = '' } = {}, discoveredCwds = []) {
    const resolved = normalizeDir(rawPath);
    if (!resolved) {
      throw Object.assign(new Error('请输入有效的电脑文件夹路径。'), { status: 400 });
    }
    if (!isRealDirectory(resolved)) {
      throw Object.assign(new Error(`电脑上找不到该文件夹：${resolved}`), { status: 400 });
    }
    const cleanName = typeof name === 'string' && name.trim()
      ? name.trim().slice(0, 60)
      : folderDisplayName(resolved);
    const key = resolved.toLowerCase();
    this.custom = [
      ...this.custom.filter(item => normalizeDir(item.path).toLowerCase() !== key),
      { name: cleanName, path: resolved },
    ].slice(0, MAX_WORKSPACES);
    this.save();
    return {
      workspace: { id: key, name: cleanName, path: resolved, count: 0, exists: true, custom: true },
      workspaces: this.list(discoveredCwds),
    };
  }

  remove({ path: rawPath } = {}, discoveredCwds = []) {
    const resolved = normalizeDir(rawPath);
    const key = resolved ? resolved.toLowerCase() : String(rawPath || '').trim().toLowerCase();
    const before = this.custom.length;
    this.custom = this.custom.filter(item => normalizeDir(item.path).toLowerCase() !== key && item.path.trim().toLowerCase() !== key);
    if (this.custom.length !== before) this.save();
    return {
      removed: this.custom.length !== before,
      workspaces: this.list(discoveredCwds),
    };
  }

  browse({ path: rawPath = '' } = {}) {
    const trimmed = typeof rawPath === 'string' ? rawPath.trim() : '';
    if (!trimmed) {
      const home = os.homedir();
      const entries = [];
      const seen = new Set();
      const pushDir = (label, dirPath) => {
        const resolved = normalizeDir(dirPath);
        if (!resolved || seen.has(resolved.toLowerCase()) || !isRealDirectory(resolved)) return;
        seen.add(resolved.toLowerCase());
        entries.push({ name: label, path: resolved });
      };

      pushDir(`主目录 (${folderDisplayName(home)})`, home);
      for (const sub of ['Desktop', 'Documents', 'Projects', 'Code']) {
        pushDir(sub, path.join(home, sub));
      }
      if (process.platform === 'win32') {
        for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
          const drive = `${letter}:\\`;
          if (isRealDirectory(drive)) {
            pushDir(`${letter}: 盘`, drive);
          }
        }
      } else {
        pushDir('/', '/');
      }
      return { currentPath: '', parentPath: '', entries };
    }

    const resolved = normalizeDir(trimmed);
    if (!resolved || !isRealDirectory(resolved)) {
      throw Object.assign(new Error(`电脑上找不到该目录：${trimmed}`), { status: 400 });
    }
    const parent = path.dirname(resolved);
    const parentPath = parent && parent !== resolved ? parent : '';
    let dirents = [];
    try {
      dirents = fs.readdirSync(resolved, { withFileTypes: true });
    } catch (err) {
      throw Object.assign(new Error(`无法读取目录内容：${err instanceof Error ? err.message : resolved}`), { status: 403 });
    }
    const entries = dirents
      .filter(d => d.isDirectory() && !d.name.startsWith('.') && d.name !== '$RECYCLE.BIN' && d.name !== 'System Volume Information')
      .map(d => ({ name: d.name, path: path.join(resolved, d.name) }))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, MAX_BROWSE_ENTRIES);
    return { currentPath: resolved, parentPath, entries };
  }
}

const MAX_TEXT_FILE_BYTES = 256 * 1024;
const SKIP_DIRS = new Set(['node_modules', '.git', '.hive-worktrees', '$RECYCLE.BIN', 'System Volume Information']);

function resolveSafeWorkspaceTarget(rawCwd, rawRelPath = '') {
  const root = normalizeDir(rawCwd);
  if (!root || !isRealDirectory(root)) {
    throw Object.assign(new Error('工作目录不存在或无法访问。'), { status: 400 });
  }
  let realRoot;
  try {
    realRoot = fs.realpathSync(root);
  } catch {
    realRoot = path.resolve(root);
  }
  const rel = typeof rawRelPath === 'string' ? rawRelPath.replace(/\\/g, '/').trim() : '';
  if (rel.includes('\0')) {
    throw Object.assign(new Error('非法的路径字符。'), { status: 400 });
  }
  if (rel && (path.isAbsolute(rel) || rel.split('/').some(seg => seg === '..'))) {
    throw Object.assign(new Error('不允许访问工作目录之外的路径。'), { status: 400 });
  }
  const joined = rel ? path.resolve(realRoot, rel) : realRoot;
  const relCheck = path.relative(realRoot, joined);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    throw Object.assign(new Error('不允许访问工作目录之外的路径。'), { status: 400 });
  }
  if (fs.existsSync(joined)) {
    const realTarget = fs.realpathSync(joined);
    const realRel = path.relative(realRoot, realTarget);
    if (realRel.startsWith('..') || path.isAbsolute(realRel)) {
      throw Object.assign(new Error('不允许通过符号链接访问工作目录之外的路径。'), { status: 400 });
    }
    return { root: realRoot, target: realTarget, relPath: realRel.replace(/\\/g, '/') };
  }
  return { root: realRoot, target: joined, relPath: relCheck.replace(/\\/g, '/') };
}

function listWorkspaceDirectory({ cwd, relPath = '' } = {}) {
  const { root, target, relPath: cleanRel } = resolveSafeWorkspaceTarget(cwd, relPath);
  if (!isRealDirectory(target)) {
    throw Object.assign(new Error('找不到指定的目录。'), { status: 404 });
  }
  let dirents = [];
  try {
    dirents = fs.readdirSync(target, { withFileTypes: true });
  } catch (err) {
    throw Object.assign(new Error(`无法读取目录内容：${err instanceof Error ? err.message : cleanRel}`), { status: 403 });
  }
  const entries = [];
  for (const d of dirents) {
    if (d.name === '$RECYCLE.BIN' || d.name === 'System Volume Information') continue;
    if (d.isDirectory() && SKIP_DIRS.has(d.name)) continue;
    const full = path.join(target, d.name);
    let stat = null;
    try { stat = fs.statSync(full); } catch { continue; }
    const isDir = stat.isDirectory();
    const entryRel = cleanRel ? `${cleanRel}/${d.name}` : d.name;
    entries.push({
      name: d.name,
      relPath: entryRel,
      isDir,
      size: isDir ? 0 : stat.size,
      mtime: Math.round(stat.mtimeMs || 0),
    });
  }
  entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  const parentRel = cleanRel && cleanRel.includes('/')
    ? cleanRel.slice(0, cleanRel.lastIndexOf('/'))
    : '';
  return {
    cwd: root,
    relPath: cleanRel,
    parentRelPath: parentRel,
    entries: entries.slice(0, 400),
  };
}

function readWorkspaceTextFile({ cwd, relPath } = {}) {
  if (!relPath || typeof relPath !== 'string' || !relPath.trim()) {
    throw Object.assign(new Error('请指定要读取的文件路径。'), { status: 400 });
  }
  const { root, target, relPath: cleanRel } = resolveSafeWorkspaceTarget(cwd, relPath);
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    throw Object.assign(new Error('找不到指定的文件。'), { status: 404 });
  }
  const stat = fs.statSync(target);
  const readBytes = Math.min(stat.size, MAX_TEXT_FILE_BYTES);
  const fd = fs.openSync(target, 'r');
  const buf = Buffer.alloc(readBytes);
  try {
    fs.readSync(fd, buf, 0, readBytes, 0);
  } finally {
    fs.closeSync(fd);
  }
  const probeLen = Math.min(buf.length, 4096);
  for (let i = 0; i < probeLen; i += 1) {
    if (buf[i] === 0) {
      throw Object.assign(new Error('该文件是二进制文件，不支持文本预览。'), { status: 400 });
    }
  }
  return {
    cwd: root,
    relPath: cleanRel,
    name: path.basename(target),
    size: stat.size,
    truncated: stat.size > MAX_TEXT_FILE_BYTES,
    content: buf.toString('utf8'),
  };
}

function revertWorkspaceGitFile({ cwd, relPath } = {}) {
  if (!relPath || typeof relPath !== 'string' || !relPath.trim()) {
    throw Object.assign(new Error('请指定要回退的文件路径。'), { status: 400 });
  }
  const { root, relPath: cleanRel } = resolveSafeWorkspaceTarget(cwd, relPath);
  if (!cleanRel) {
    throw Object.assign(new Error('请指定具体文件路径。'), { status: 400 });
  }
  try {
    execFileSync('git', ['-C', root, 'ls-files', '--error-unmatch', '--', cleanRel], {
      stdio: ['ignore', 'ignore', 'ignore'],
      timeout: 5000,
    });
  } catch {
    throw Object.assign(new Error('该文件未被 Git 跟踪，无法通过 Git 回退。'), { status: 400 });
  }
  try {
    execFileSync('git', ['-C', root, 'checkout', '--', cleanRel], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 10000,
    });
  } catch (err) {
    const msg = err?.stderr ? String(err.stderr).trim() : (err instanceof Error ? err.message : 'git checkout failed');
    throw Object.assign(new Error(`回退文件失败：${msg.slice(0, 200)}`), { status: 400 });
  }
  return { ok: true, cwd: root, relPath: cleanRel };
}

module.exports = {
  WorkspaceStore,
  normalizeDir,
  isRealDirectory,
  listWorkspaceDirectory,
  readWorkspaceTextFile,
  revertWorkspaceGitFile,
};
