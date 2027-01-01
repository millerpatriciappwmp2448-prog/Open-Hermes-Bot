const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const { DesktopClient } = require('./desktop.cjs');
const { Supervisor, observation } = require('./supervisor.cjs');
const { JsonStore } = require('./store.cjs');
const { createReviewer } = require('./reviewer.cjs');
const { extractMessages, extractRichMessages, projectName } = require('./messages.cjs');
const {
  buildCodexDiskSidebar,
  deleteAgentSession,
  discoverLocalAgents,
  hostName,
  invalidateToolDiscoveryCache,
  listAgentSessions,
  listAntigravitySessions,
  listAntigravitySessionsAsync,
  antigravityServiceConfig,
  readCodexActiveParentsFromSqlite,
  listClaudeSessions,
  listCodexDiskSessions,
  listDshSessions,
  readAgentMessages,
  readCodexDiskSession,
  runSecondLook,
  sendAgentMessage,
} = require('./localAgents.cjs');
const { HiveRoomStore } = require('./hiveRooms.cjs');
const {
  WorkspaceStore,
  listWorkspaceDirectory,
  readWorkspaceTextFile,
  revertWorkspaceGitFile,
} = require('./workspaces.cjs');
const { ArtifactStore, mimeTypeForFileName } = require('./artifacts.cjs');

const MAX_BODY = 64 * 1024;
const MAX_UPLOAD_BODY = 16 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
const MAX_PROMPT = 8000;

function formatHiveAttachmentsForPrompt(attachments) {
  if (!Array.isArray(attachments) || !attachments.length) return '';
  const lines = attachments
    .filter(a => a && typeof a === 'object' && typeof a.name === 'string' && a.name.trim())
    .slice(0, 6)
    .map(a => {
      const name = a.name.trim().slice(0, 120);
      const mime = typeof a.mime === 'string' && a.mime.trim() ? ` (${a.mime.trim().slice(0, 80)})` : '';
      const filePath = typeof a.path === 'string' && a.path.trim() ? `: ${a.path.trim().slice(0, 300)}` : '';
      return `- ${name}${mime}${filePath}`;
    });
  if (!lines.length) return '';
  return `\n\n[附件已保存到电脑本地，请直接读取查看：\n${lines.join('\n')}]`;
}

function pruneUploadedHiveFiles(dir, {
  maxAgeMs = 7 * 24 * 60 * 60 * 1000,
  maxFiles = 200,
  maxTotalBytes = 500 * 1024 * 1024,
  now = Date.now(),
} = {}) {
  try {
    if (!dir || !fs.existsSync(dir)) return 0;
    const entries = [];
    for (const name of fs.readdirSync(dir)) {
      const fullPath = path.join(dir, name);
      try {
        const st = fs.statSync(fullPath);
        if (!st.isFile()) continue;
        entries.push({ fullPath, mtimeMs: st.mtimeMs, size: st.size });
      } catch {}
    }
    entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
    let removed = 0;
    let totalBytes = 0;
    let kept = 0;
    for (const item of entries) {
      const expired = maxAgeMs > 0 && now - item.mtimeMs > maxAgeMs;
      const overFiles = kept >= maxFiles;
      const overBytes = totalBytes + item.size > maxTotalBytes;
      if (expired || overFiles || overBytes) {
        try {
          fs.unlinkSync(item.fullPath);
          removed += 1;
        } catch {}
      } else {
        totalBytes += item.size;
        kept += 1;
      }
    }
    return removed;
  } catch {
    return 0;
  }
}

function saveUploadedHiveFile({ name, mimeType, base64 }, uploadRoot) {
  const rawName = typeof name === 'string' ? path.basename(name.trim()) : '';
  const safeName = (rawName || 'attachment.bin').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120) || 'attachment.bin';
  const cleanMime = typeof mimeType === 'string' ? mimeType.trim().slice(0, 100) : 'application/octet-stream';
  if (typeof base64 !== 'string' || !base64.trim()) {
    throw Object.assign(new Error('Provide a non-empty base64 file payload.'), { status: 400 });
  }
  const stripped = base64.includes(',') && base64.startsWith('data:')
    ? base64.slice(base64.indexOf(',') + 1)
    : base64.trim();
  const buf = Buffer.from(stripped, 'base64');
  if (!buf.length) {
    throw Object.assign(new Error('Uploaded attachment is empty.'), { status: 400 });
  }
  if (buf.length > MAX_UPLOAD_BYTES) {
    throw Object.assign(new Error('Attachment exceeds 12 MB limit.'), { status: 413 });
  }
  const dir = uploadRoot || path.join(stateDirectory(), 'uploads');
  fs.mkdirSync(dir, { recursive: true });
  pruneUploadedHiveFiles(dir);
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const unique = `${stamp}-${randomBytes(4).toString('hex')}-${safeName}`;
  const destPath = path.join(dir, unique);
  fs.writeFileSync(destPath, buf);
  return { ok: true, name: safeName, mime: cleanMime, path: destPath, size: buf.length };
}
const THREAD_ID = /^[a-zA-Z0-9_-]{1,160}$/;
const HIVE_MARKER = /^\[hive-task:[a-zA-Z0-9_-]{1,160}\]$/;
const authorized = (actual, expected) => {
  const left = Buffer.from(actual || ''), right = Buffer.from(`Bearer ${expected}`);
  return left.length === right.length && timingSafeEqual(left, right);
};

const LOCAL_AGENTS = new Set(['claude', 'dsh', 'antigravity']);
const SENDABLE_AGENTS = new Set(['codex', 'claude', 'dsh', 'antigravity']);

function createServer({ token, desktop, supervisor, claudeDir, dshDir, antigravityDir, codexSessionsDir, claudeCli, dshCli, codexCli, agyCli, antigravityService, hiveDirectory, uploadsDir, artifactsDir }) {
  if (!token) throw new Error('A companion authentication token is required.');
  const uploadRoot = uploadsDir || (hiveDirectory ? path.join(hiveDirectory, 'uploads') : path.join(stateDirectory(), 'uploads'));
  const artifactStore = new ArtifactStore({
    directory: hiveDirectory || stateDirectory(),
    ...(artifactsDir !== undefined ? { stagingDir: artifactsDir } : {}),
  });
  const agentOpts = {
    ...(hiveDirectory !== undefined ? { hiveDirectory } : {}),
    ...(codexSessionsDir !== undefined ? { codexSessionsDir } : {}),
    ...(antigravityService !== undefined ? { antigravityService } : {}),
    ...(claudeDir !== undefined ? { claudeDir } : {}),
    ...(dshDir !== undefined ? { dshDir } : {}),
    ...(antigravityDir !== undefined ? { antigravityDir } : {}),
    ...(claudeCli !== undefined ? { claudeCli } : {}),
    ...(dshCli !== undefined ? { dshCli } : {}),
    ...(codexCli !== undefined ? { codexCli } : {}),
    ...(agyCli !== undefined ? { agyCli } : {}),
  };
  const hiveRooms = new HiveRoomStore({ directory: hiveDirectory, desktop, agentOpts });
  const workspaceStore = new WorkspaceStore({ directory: hiveDirectory });
  const agentJobs = new Map();

  function pruneAgentJobs() {
    if (agentJobs.size <= 80) return;
    const cutoff = Date.now() - 30 * 60_000;
    for (const [id, job] of agentJobs.entries()) {
      if ((job.updatedAt || 0) < cutoff && job.status !== 'running') agentJobs.delete(id);
    }
    while (agentJobs.size > 80) {
      const oldest = agentJobs.keys().next().value;
      if (!oldest) break;
      agentJobs.delete(oldest);
    }
  }

  async function runAgentWithAsyncFallback(agent, input, waitMs = 3_000) {
    pruneAgentJobs();
    const jobId = `job-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
    const controller = new AbortController();
    const job = {
      id: jobId,
      agent,
      status: 'running',
      controller,
      title: String(input.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 60) || '新对话',
      cwd: input.cwd || '',
      doing: '正在电脑端执行…',
      liveText: '',
      progressLog: [],
      reply: '',
      sessionId: input.threadId && input.threadId !== '__new__' ? input.threadId : '',
      conversationId: '',
      error: '',
      updatedAt: Date.now(),
    };
    agentJobs.set(jobId, job);

    const execPromise = sendAgentMessage(
      agent,
      {
        ...input,
        signal: controller.signal,
        onProgress: ({ lastLine, preview, sessionId }) => {
          if (controller.signal.aborted || job.status === 'aborted') return;
          const cleanLine = lastLine && !String(lastLine).trim().startsWith('{') ? String(lastLine).trim().slice(0, 140) : '';
          if (cleanLine) {
            job.doing = cleanLine.slice(0, 120);
            if (job.progressLog[job.progressLog.length - 1] !== cleanLine) {
              job.progressLog.push(cleanLine);
              if (job.progressLog.length > 18) job.progressLog.shift();
            }
          }
          const cleanPreview = preview && !String(preview).trim().startsWith('{') ? String(preview).trim() : '';
          if (cleanPreview) {
            job.liveText = cleanPreview.slice(-4000);
          } else if (job.progressLog.length > 0 && !job.liveText) {
            job.liveText = job.progressLog.map(line => `• ${line}`).join('\n').slice(-4000);
          } else if (cleanLine && job.liveText.startsWith('• ')) {
            job.liveText = job.progressLog.map(line => `• ${line}`).join('\n').slice(-4000);
          }
          if (sessionId && sessionId !== job.sessionId) {
            job.sessionId = sessionId;
            job.conversationId = sessionId;
          }
          job.updatedAt = Date.now();
        },
      },
      agentOpts,
    ).then(
      res => {
        if (controller.signal.aborted || job.status === 'aborted') {
          job.status = 'aborted';
          job.doing = '';
          job.error = '';
          job.updatedAt = Date.now();
          return { ok: false, aborted: true };
        }
        job.status = 'done';
        job.reply = res?.reply || '';
        if (res?.sessionId) job.sessionId = res.sessionId;
        if (res?.conversationId) job.conversationId = res.conversationId;
        job.doing = '';
        job.updatedAt = Date.now();
        return { ok: true, res };
      },
      err => {
        if (controller.signal.aborted || job.status === 'aborted' || err?.aborted) {
          job.status = 'aborted';
          job.doing = '';
          job.error = '';
          job.updatedAt = Date.now();
          return { ok: false, aborted: true, err };
        }
        job.status = 'error';
        job.error = err instanceof Error ? err.message.slice(0, 360) : 'Agent execution failed.';
        if (err?.code) job.code = err.code;
        if (err?.reason) job.reason = err.reason;
        if (err?.canFork !== undefined) job.canFork = Boolean(err.canFork);
        if (err?.sessionId) job.sessionId = err.sessionId;
        if (err?.conversationId) job.conversationId = err.conversationId;
        job.doing = '';
        job.updatedAt = Date.now();
        return { ok: false, err };
      },
    );

    const outcome = await Promise.race([
      execPromise,
      new Promise(resolve => setTimeout(() => resolve({ pending: true }), waitMs)),
    ]);

    if (outcome?.pending) {
      return {
        status: 'pending',
        jobId,
        doing: job.doing,
        liveText: job.liveText,
        ...(job.sessionId ? { sessionId: job.sessionId } : {}),
      };
    }
    if (!outcome.ok) {
      if (outcome.aborted) return { status: 'aborted', jobId };
      if (outcome.err?.ambiguous) return { status: 'ambiguous' };
      const errObj = new Error(job.error || 'Agent execution failed.');
      errObj.status = outcome.err?.status || 422;
      if (outcome.err?.code) errObj.code = outcome.err.code;
      if (outcome.err?.reason) errObj.reason = outcome.err.reason;
      if (outcome.err?.canFork !== undefined) errObj.canFork = Boolean(outcome.err.canFork);
      throw errObj;
    }
    return outcome.res;
  }

  function collectLiveRunsForAgent(agentId) {
    const bySession = new Map();
    const pendingNew = [];
    for (const job of agentJobs.values()) {
      if (job.status !== 'running' || job.agent !== agentId) continue;
      const sid = job.sessionId || job.conversationId || '';
      const info = {
        doing: job.doing || '正在电脑端执行…',
        updatedAt: job.updatedAt || Date.now(),
        title: job.title || '新对话',
        cwd: job.cwd || '',
        jobId: job.id,
      };
      if (sid) bySession.set(sid, info);
      else pendingNew.push(info);
    }
    try {
      for (const roomSummary of hiveRooms.list()) {
        const room = hiveRooms.get(roomSummary.id);
        for (const member of (room?.members || [])) {
          if (member.status !== 'working' || member.agentId !== agentId) continue;
          const sid = String(member.sessionId || '').trim();
          if (!sid) continue;
          if (!bySession.has(sid)) {
            bySession.set(sid, {
              doing: member.doing || `蜂巢群「${room.name || '协作群'}」执行中…`,
              updatedAt: room.updatedAt || Date.now(),
            });
          }
        }
      }
    } catch {
      // Ignore if hiveRooms state is unavailable.
    }
    return { bySession, pendingNew };
  }

  function overlayRunningSessions(agentId, payload, extraActiveParents = null) {
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.threads)) return payload;
    const { bySession, pendingNew } = collectLiveRunsForAgent(agentId);
    const activeParents = extraActiveParents || (agentId === 'codex' ? readCodexActiveParentsFromSqlite(agentOpts.codexSessionsDir) : null);
    const seenIds = new Set();
    const threads = payload.threads.map(row => {
      if (!row || typeof row !== 'object') return row;
      seenIds.add(row.id);
      const live = bySession.get(row.id);
      if (live) {
        return {
          ...row,
          status: { type: 'active' },
          running: true,
          doing: live.doing,
          updatedAt: Math.max(Number(row.updatedAt) || 0, live.updatedAt || 0),
        };
      }
      const subInfo = activeParents && activeParents.get(row.id);
      if (subInfo && subInfo.count > 0) {
        const names = subInfo.names.length ? `（${subInfo.names.join('、')}）` : '';
        return {
          ...row,
          status: { type: 'active' },
          running: true,
          doing: `正在协调 ${subInfo.count} 个子代理执行${names}`,
        };
      }
      const isAlreadyActive = row.running === true || row.status?.type === 'active' || row.status === 'active';
      if (isAlreadyActive) {
        return {
          ...row,
          status: typeof row.status === 'object' ? row.status : { type: 'active' },
          running: true,
          doing: row.doing || '正在运行…',
        };
      }
      return row;
    });

    // Surface brand-new running jobs (not yet flushed to disk) at the top of the session list
    const synthetic = [];
    for (const [sid, live] of bySession.entries()) {
      if (seenIds.has(sid)) continue;
      synthetic.push({
        id: sid,
        title: live.title || sid,
        cwd: live.cwd || '',
        updatedAt: live.updatedAt,
        status: { type: 'active' },
        running: true,
        doing: live.doing,
        agentId,
        readOnly: false,
      });
    }
    for (const live of pendingNew) {
      synthetic.push({
        id: live.jobId,
        title: live.title || '新对话',
        cwd: live.cwd || '',
        updatedAt: live.updatedAt,
        status: { type: 'active' },
        running: true,
        doing: live.doing,
        agentId,
        readOnly: false,
      });
    }
    return { ...payload, threads: synthetic.length ? [...synthetic, ...threads] : threads };
  }

  async function collectAllRunningSessions() {
    const byKey = new Map();
    const addEntry = entry => {
      if (!entry || !entry.agentId || !entry.id) return;
      const key = `${entry.agentId}:${entry.id}`;
      const existing = byKey.get(key);
      const nextCwd = entry.cwd || existing?.cwd || '';
      const rawProject = (entry.project && entry.project !== 'Antigravity' ? entry.project : '')
        || (nextCwd ? projectName(nextCwd) : '')
        || (existing?.project && existing.project !== 'Antigravity' ? existing.project : '')
        || entry.project
        || existing?.project
        || '';
      if (existing) {
        byKey.set(key, {
          ...existing,
          ...entry,
          cwd: nextCwd,
          project: rawProject,
          doing: entry.doing || existing.doing || '正在运行…',
          title: entry.title && entry.title !== entry.id ? entry.title : existing.title,
          updatedAt: Math.max(Number(existing.updatedAt) || 0, Number(entry.updatedAt) || 0),
        });
      } else {
        byKey.set(key, {
          ...entry,
          cwd: nextCwd,
          project: rawProject,
        });
      }
    };

    // 1. Companion in-flight CLI / RPC jobs
    for (const job of agentJobs.values()) {
      if (job.status !== 'running') continue;
      const sid = job.sessionId || job.conversationId || job.id;
      addEntry({
        id: sid,
        agentId: job.agent,
        title: job.title || sid,
        cwd: job.cwd || '',
        doing: job.doing || '正在电脑端执行…',
        updatedAt: job.updatedAt || Date.now(),
        jobId: job.id,
        source: 'job',
      });
    }

    // 2. Hive Room working seats
    try {
      for (const roomSummary of hiveRooms.list()) {
        const room = hiveRooms.get(roomSummary.id);
        for (const member of (room?.members || [])) {
          if (member.status !== 'working' || !member.agentId) continue;
          const sid = String(member.sessionId || '').trim();
          if (!sid) continue;
          addEntry({
            id: sid,
            agentId: member.agentId,
            title: member.sessionTitle || member.label || sid,
            cwd: member.workspaceCwd || room.cwd || '',
            doing: member.doing || `蜂巢群「${room.name || room.title || '协作群'}」执行中…`,
            updatedAt: room.updatedAt || Date.now(),
            source: 'room',
          });
        }
      }
    } catch {
      // Ignore if hiveRooms state is unavailable.
    }

    // 3. Codex desktop sidebar + disk + subagent parents
    let codexPipeOnline = false;
    const activeParents = readCodexActiveParentsFromSqlite(agentOpts.codexSessionsDir);
    if (desktop) {
      try {
        const sb = await desktop.sidebar();
        codexPipeOnline = true;
        for (const row of (sb?.threads || [])) {
          if (!row?.id) continue;
          const subInfo = activeParents.get(row.id);
          const isActive = row.running === true || row.status?.type === 'active' || row.status === 'active' || Boolean(subInfo?.count);
          if (!isActive) continue;
          const names = subInfo?.names?.length ? `（${subInfo.names.join('、')}）` : '';
          addEntry({
            id: row.id,
            agentId: 'codex',
            title: row.title || row.id,
            cwd: row.cwd || '',
            project: row.project || '',
            doing: row.doing || (subInfo?.count ? `正在协调 ${subInfo.count} 个子代理执行${names}` : 'Codex 桌面端正在运行…'),
            updatedAt: Number(row.updatedAt) || Date.now(),
            source: 'desktop',
          });
        }
      } catch {
        codexPipeOnline = false;
      }
    }
    try {
      for (const row of listCodexDiskSessions({ ...agentOpts, limit: 30 })) {
        if (!row?.running && row?.status?.type !== 'active') continue;
        addEntry({
          id: row.id,
          agentId: 'codex',
          title: row.title || row.id,
          cwd: row.cwd || '',
          project: row.project || '',
          doing: row.doing || '电脑端正在运行…',
          updatedAt: Number(row.updatedAt) || Date.now(),
          source: 'disk',
        });
      }
    } catch {
      // Ignore disk scan failure.
    }

    // 4. Antigravity desktop ConversationService + disk
    const agyCfg = antigravityServiceConfig(agentOpts);
    let agyServiceOnline = Boolean(agyCfg);
    try {
      const agyRows = await listAntigravitySessionsAsync({ ...agentOpts, limit: 30 });
      for (const row of agyRows) {
        if (!row?.running && row?.status?.type !== 'active') continue;
        addEntry({
          id: row.id,
          agentId: 'antigravity',
          title: row.title || row.id,
          cwd: row.cwd || '',
          project: row.project || '',
          doing: row.doing || 'Antigravity 桌面端正在运行…',
          updatedAt: Number(row.updatedAt) || Date.now(),
          source: row.origin === 'desktop' ? 'desktop' : 'disk',
        });
      }
    } catch {
      agyServiceOnline = false;
    }

    // 5. Claude Code disk
    try {
      for (const row of listClaudeSessions({ ...agentOpts, limit: 30 })) {
        if (!row?.running && row?.status?.type !== 'active') continue;
        addEntry({
          id: row.id,
          agentId: 'claude',
          title: row.title || row.id,
          cwd: row.cwd || '',
          project: row.project || '',
          doing: row.doing || '电脑端正在运行…',
          updatedAt: Number(row.updatedAt) || Date.now(),
          source: 'disk',
        });
      }
    } catch {
      // Ignore disk scan failure.
    }

    // 6. DSH disk
    try {
      for (const row of listDshSessions({ ...agentOpts, limit: 60 })) {
        if (!row?.running && row?.status?.type !== 'active') continue;
        addEntry({
          id: row.id,
          agentId: 'dsh',
          title: row.title || row.id,
          cwd: row.cwd || '',
          project: row.project || '',
          doing: row.doing || '电脑端正在运行…',
          updatedAt: Number(row.updatedAt) || Date.now(),
          source: 'disk',
        });
      }
    } catch {
      // Ignore disk scan failure.
    }

    const running = [...byKey.values()].sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
    const counts = { codex: 0, claude: 0, dsh: 0, antigravity: 0 };
    for (const item of running) {
      if (Object.hasOwn(counts, item.agentId)) counts[item.agentId] += 1;
    }
    return {
      hostName: hostName(),
      running,
      counts,
      desktop: {
        codexPipe: codexPipeOnline,
        antigravityService: agyServiceOnline,
      },
    };
  }

  async function attachAgentRunningCounts(discovery) {
    if (!discovery || !Array.isArray(discovery.agents)) return discovery;
    const summary = await collectAllRunningSessions();
    const agents = discovery.agents.map(ag => ({
      ...ag,
      runningCount: Number(summary.counts[ag.agentId]) || 0,
      ...(ag.agentId === 'codex' ? { desktopConnected: summary.desktop.codexPipe } : {}),
      ...(ag.agentId === 'antigravity' ? { desktopConnected: summary.desktop.antigravityService } : {}),
    }));
    return { ...discovery, agents };
  }

  async function collectDiscoveredCwds() {
    const cwds = [];
    for (const s of listClaudeSessions({ ...agentOpts, limit: 40 })) {
      if (s.cwd) cwds.push(s.cwd);
    }
    for (const s of listDshSessions({ ...agentOpts, limit: 40 })) {
      if (s.cwd) cwds.push(s.cwd);
    }
    for (const s of listAntigravitySessions({ ...agentOpts, limit: 40 })) {
      if (s.cwd) cwds.push(s.cwd);
    }
    if (desktop) {
      try {
        const sb = await desktop.sidebar();
        for (const t of (sb?.threads || [])) {
          if (t.cwd) cwds.push(t.cwd);
        }
      } catch {
        for (const t of listCodexDiskSessions({ ...agentOpts, limit: 40 })) {
          if (t.cwd) cwds.push(t.cwd);
        }
      }
    } else {
      for (const t of listCodexDiskSessions({ ...agentOpts, limit: 40 })) {
        if (t.cwd) cwds.push(t.cwd);
      }
    }
    return cwds;
  }
  return http.createServer(async (request, response) => {
    function json(status, value) {
      response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Connection: 'close' });
      response.end(JSON.stringify(value));
    }
    try {
      const reqUrl = String(request.url || '');
      if (request.method === 'GET' || request.method === 'HEAD') {
        const dlMatch = /^\/hive\/artifacts\/dl\/([a-f0-9]{64})\/([^/?#]+)$/.exec(reqUrl);
        if (dlMatch) {
          const entry = artifactStore.resolveDownloadTicket(dlMatch[1]);
          if (!entry) {
            json(404, { error: { code: 'not_found', message: 'Download link expired or invalid.' } });
            return;
          }
          let st;
          try {
            st = fs.statSync(entry.filePath);
          } catch {
            json(404, { error: { code: 'not_found', message: 'Artifact file no longer available.' } });
            return;
          }
          const total = st.size;
          const rawFileName = String(entry.fileName || 'artifact.bin');
          const asciiFallbackName = rawFileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\\r\n]/g, '_') || 'artifact.bin';
          const utf8EncodedName = encodeURIComponent(rawFileName).replace(/['()]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
          const baseHeaders = {
            'Content-Type': mimeTypeForFileName(rawFileName),
            'Content-Disposition': `attachment; filename="${asciiFallbackName}"; filename*=UTF-8''${utf8EncodedName}`,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-store',
            Connection: 'close',
          };
          const rangeHeader = String(request.headers.range || '').trim();
          let start = 0;
          let end = total - 1;
          let statusCode = 200;
          if (rangeHeader) {
            const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader);
            if (!m || (!m[1] && !m[2])) {
              response.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${total}` });
              response.end();
              return;
            }
            if (m[1]) {
              start = Number(m[1]);
              end = m[2] ? Math.min(total - 1, Number(m[2])) : total - 1;
            } else {
              const suffixLen = Number(m[2]);
              start = Math.max(0, total - suffixLen);
              end = total - 1;
            }
            if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || start >= total) {
              response.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${total}` });
              response.end();
              return;
            }
            statusCode = 206;
          }
          const contentLength = total > 0 ? (end - start + 1) : 0;
          const headers = {
            ...baseHeaders,
            'Content-Length': String(contentLength),
            ...(statusCode === 206 ? { 'Content-Range': `bytes ${start}-${end}/${total}` } : {}),
          };
          response.writeHead(statusCode, headers);
          if (request.method === 'HEAD' || contentLength === 0) {
            response.end();
            return;
          }
          const stream = fs.createReadStream(entry.filePath, { start, end });
          let aborted = false;
          response.on('close', () => {
            if (!response.writableEnded) aborted = true;
            stream.destroy();
          });
          response.on('finish', () => {
            if (!aborted) {
              artifactStore.notifyDownloadCompleted(dlMatch[1], { statusCode, end, total });
            }
          });
          stream.on('error', () => { aborted = true; try { response.destroy(); } catch {} });
          stream.pipe(response);
          return;
        }
      }
      if (!authorized(request.headers.authorization, token)) { json(401, { error: { code: 'unauthorized', message: 'Companion authentication is required.' } }); return; }
      if (request.headers.origin) { json(403, { error: { code: 'origin', message: 'Use the paired Hermes bridge.' } }); return; }
      const parsedReqUrl = new URL(reqUrl || '/', 'http://localhost');
      const pathname = parsedReqUrl.pathname;
      const route = `${request.method} ${pathname}`;
      if (route === 'GET /status') { json(200, supervisor.status()); return; }
      if (route === 'GET /threads') {
        try {
          if (!desktop) throw new Error('Codex desktop unavailable');
          json(200, overlayRunningSessions('codex', await desktop.sidebar()));
        } catch {
          json(200, overlayRunningSessions('codex', buildCodexDiskSidebar(agentOpts)));
        }
        return;
      }
      if (route === 'GET /agents') {
        const forceRefresh = parsedReqUrl.searchParams.get('refresh') === '1' || parsedReqUrl.searchParams.get('force') === '1';
        if (forceRefresh) invalidateToolDiscoveryCache();
        json(200, await attachAgentRunningCounts(discoverLocalAgents({ desktopAvailable: Boolean(desktop), forceRefresh, ...agentOpts })));
        return;
      }
      if (route === 'GET /hive/running') { json(200, await collectAllRunningSessions()); return; }
      if (route === 'GET /hive/rooms') { json(200, { hostName: hostName(), rooms: hiveRooms.list() }); return; }
      if (route === 'GET /hive/artifacts') { json(200, { hostName: hostName(), ...artifactStore.list() }); return; }
      if (route === 'GET /hive/workspaces') {
        const cwds = await collectDiscoveredCwds();
        json(200, { hostName: hostName(), homeDir: os.homedir(), workspaces: workspaceStore.list(cwds) });
        return;
      }
      if (![
        'POST /threads', 'POST /watch', 'POST /pause', 'POST /read', 'POST /messages', 'POST /send',
        'POST /agents/refresh',
        'POST /agent/threads', 'POST /agent/messages', 'POST /agent/delete', 'POST /agent/send', 'POST /agent/job', 'POST /agent/stop', 'POST /agent/second-look',
        'POST /hive/rooms', 'POST /hive/room/get', 'POST /hive/room/say', 'POST /hive/room/task',
        'POST /hive/room/task-action', 'POST /hive/room/stop', 'POST /hive/room/seat', 'POST /hive/room/ask',
        'POST /hive/room/delete', 'POST /hive/workspaces', 'POST /hive/upload',
        'POST /hive/files/list', 'POST /hive/files/read', 'POST /hive/files/revert', 'POST /hive/files/ticket',
        'POST /hive/artifacts/publish', 'POST /hive/artifacts/github-runs', 'POST /hive/artifacts/ticket',
        'POST /hive/artifacts/mark-used', 'POST /hive/artifacts/delete', 'POST /hive/artifacts/policy',
      ].includes(route)) { json(404, { error: { code: 'not_found', message: 'Unknown companion operation.' } }); return; }
      const bodyLimit = route === 'POST /hive/upload' ? MAX_UPLOAD_BODY : MAX_BODY;
      let raw = '';
      for await (const chunk of request) {
        raw += chunk.toString('utf8');
        if (Buffer.byteLength(raw) > bodyLimit) { json(413, { error: { code: 'too_large', message: 'Request is too large.' } }); return; }
      }
      let body;
      try { body = JSON.parse(raw || '{}'); } catch { throw Object.assign(new Error('Send a JSON object.'), { status: 400 }); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw Object.assign(new Error('Send a JSON object.'), { status: 400 });
      if (route === 'POST /agents/refresh') {
        invalidateToolDiscoveryCache();
        json(200, await attachAgentRunningCounts(discoverLocalAgents({ desktopAvailable: Boolean(desktop), forceRefresh: true, ...agentOpts })));
        return;
      }
      if (route === 'POST /threads') {
        if (typeof body.cursor !== 'string' || !body.cursor || body.cursor.length > 16000 ||
            Object.keys(body).some(key => key !== 'cursor')) throw Object.assign(new Error('Use the next cursor returned by the chat list.'), { status: 400 });
        try {
          if (!desktop) throw new Error('Codex desktop unavailable');
          json(200, overlayRunningSessions('codex', await desktop.sidebar(body.cursor)));
        } catch {
          json(200, { threads: [], projects: [], sections: [], nextCursor: null, fallback: 'disk' });
        }
        return;
      }
      if (route === 'POST /read') {
        if (typeof body.threadId !== 'string' || !THREAD_ID.test(body.threadId) ||
            (body.marker !== undefined && (typeof body.marker !== 'string' || !HIVE_MARKER.test(body.marker))) ||
            Object.keys(body).some(key => !['threadId', 'marker'].includes(key))) throw Object.assign(new Error('Choose one local Codex chat.'), { status: 400 });
        json(200, { observed: observation(await desktop.read(body.threadId, 'local', body.marker ? 20 : 3), body.threadId, body.marker || '') }); return;
      }
      if (route === 'POST /messages') {
        if (typeof body.threadId !== 'string' || !THREAD_ID.test(body.threadId) ||
            (body.includeDetails !== undefined && typeof body.includeDetails !== 'boolean') ||
            Object.keys(body).some(key => key !== 'threadId' && key !== 'includeDetails')) throw Object.assign(new Error('Choose one local Codex chat.'), { status: 400 });
        const includeDetails = body.includeDetails === true;
        let full = null;
        if (desktop) {
          try {
            full = await desktop.read(body.threadId, 'local', includeDetails ? 12 : 6);
          } catch {
            full = null;
          }
        }
        if (!full) {
          const disk = readCodexDiskSession(body.threadId, { ...agentOpts, limit: includeDetails ? 40 : 30 });
          if (!includeDetails) {
            json(200, {
              messages: disk.messages,
              status: disk.status,
              turnStatus: disk.turnStatus,
            });
            return;
          }
          json(200, disk);
          return;
        }
        const status = full?.thread?.status;
        if (!includeDetails) {
          json(200, {
            messages: extractMessages(full, { limit: 30, includeUser: true }),
            status: typeof status === 'string' ? status : (typeof status?.type === 'string' ? status.type : 'unknown'),
            turnStatus: typeof full?.turns?.[0]?.status === 'string' ? full.turns[0].status : null,
          });
          return;
        }
        const rich = extractRichMessages(full, { limit: 40, includeUser: true });
        json(200, {
          messages: rich.messages,
          fileChanges: rich.fileChanges,
          tools: rich.tools,
          hostName: hostName(),
          title: typeof full?.thread?.title === 'string' ? full.thread.title : '',
          cwd: typeof full?.thread?.cwd === 'string' ? full.thread.cwd : '',
          status: typeof status === 'string' ? status : (typeof status?.type === 'string' ? status.type : 'unknown'),
          turnStatus: typeof full?.turns?.[0]?.status === 'string' ? full.turns[0].status : null,
        });
        return;
      }
      if (route === 'POST /agent/threads') {
        if (!LOCAL_AGENTS.has(body.agent) || Object.keys(body).some(key => key !== 'agent')) {
          throw Object.assign(new Error('Choose a supported local agent.'), { status: 400 });
        }
        if (body.agent === 'antigravity') {
          const threads = await listAntigravitySessionsAsync(agentOpts);
          json(200, overlayRunningSessions('antigravity', {
            agent: 'antigravity',
            hostName: hostName(),
            readOnly: !Boolean(antigravityServiceConfig(agentOpts) || require('./localAgents.cjs').resolveCliBinary('agy')),
            threads,
          }));
          return;
        }
        json(200, overlayRunningSessions(body.agent, listAgentSessions(body.agent, agentOpts)));
        return;
      }
      if (route === 'POST /agent/messages') {
        if (!LOCAL_AGENTS.has(body.agent) || typeof body.threadId !== 'string' || !THREAD_ID.test(body.threadId) ||
            Object.keys(body).some(key => key !== 'agent' && key !== 'threadId')) {
          throw Object.assign(new Error('Choose one valid local agent session.'), { status: 400 });
        }
        json(200, readAgentMessages(body.agent, body.threadId, agentOpts));
        return;
      }
      if (route === 'POST /agent/delete') {
        const deletableAgents = new Set(['codex', 'claude', 'dsh', 'antigravity']);
        if (!deletableAgents.has(body.agent) || typeof body.threadId !== 'string' || !THREAD_ID.test(body.threadId) ||
            Object.keys(body).some(key => key !== 'agent' && key !== 'threadId')) {
          throw Object.assign(new Error('Choose one valid local agent session to delete.'), { status: 400 });
        }
        const result = deleteAgentSession(body.agent, body.threadId, agentOpts);
        json(200, result);
        return;
      }
      if (route === 'POST /agent/send') {
        const rawPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
        const threadId = typeof body.threadId === 'string' ? body.threadId.trim() : '';
        const model = typeof body.model === 'string' ? body.model.trim() : '';
        const cwd = typeof body.cwd === 'string' ? body.cwd.trim() : '';
        const permissionMode = typeof body.permissionMode === 'string' ? body.permissionMode.trim() : '';
        const reasoningEffort = typeof body.reasoningEffort === 'string' ? body.reasoningEffort.trim() : '';
        const allowFork = body.allowFork === true;
        const attachments = Array.isArray(body.attachments) ? body.attachments : [];
        const attachNote = formatHiveAttachmentsForPrompt(attachments);
        const prompt = (rawPrompt || (attachNote ? '请查看附件' : '')) + attachNote;
        if (!SENDABLE_AGENTS.has(body.agent) || !prompt || prompt.length > MAX_PROMPT + 2500 ||
            (threadId && threadId !== '__new__' && !THREAD_ID.test(threadId)) ||
            (body.allowFork !== undefined && typeof body.allowFork !== 'boolean') ||
            Object.keys(body).some(key => !['agent', 'threadId', 'prompt', 'model', 'cwd', 'permissionMode', 'reasoningEffort', 'attachments', 'allowFork'].includes(key))) {
          throw Object.assign(new Error('Write a valid message for a local agent.'), { status: 400 });
        }
        const hasImageAttachments = attachments.some(a =>
          /^image\//i.test(String(a?.mime || a?.mimeType || ''))
          || /\.(png|jpe?g|webp|gif|bmp|heic)$/i.test(String(a?.name || a?.path || '')),
        );
        if (body.agent === 'codex' && threadId && threadId !== '__new__' && desktop && (!permissionMode || permissionMode === 'default') && !hasImageAttachments) {
          try {
            await desktop.send(threadId, prompt, 'local');
            json(200, { status: 'sent' });
            return;
          } catch (deskErr) {
            if (deskErr?.ambiguous) { json(200, { status: 'ambiguous' }); return; }
          }
        }
        const result = await runAgentWithAsyncFallback(body.agent, { threadId, prompt, model, cwd, permissionMode, reasoningEffort, attachments, allowFork });
        json(200, result);
        return;
      }
      if (route === 'POST /agent/job') {
        const jobId = typeof body.jobId === 'string' ? body.jobId.trim() : '';
        if (!jobId || !THREAD_ID.test(jobId)) {
          throw Object.assign(new Error('Provide a valid agent job id.'), { status: 400 });
        }
        const job = agentJobs.get(jobId);
        if (!job) {
          throw Object.assign(new Error('Agent job not found or expired.'), { status: 404 });
        }
        json(200, {
          jobId: job.id,
          status: job.status,
          doing: job.doing,
          liveText: job.liveText,
          ...(job.reply ? { reply: job.reply } : {}),
          ...(job.sessionId ? { sessionId: job.sessionId } : {}),
          ...(job.conversationId ? { conversationId: job.conversationId } : {}),
          ...(job.error ? { error: job.error } : {}),
          ...(job.code ? { code: job.code } : {}),
          ...(job.reason ? { reason: job.reason } : {}),
          ...(job.canFork !== undefined ? { canFork: job.canFork } : {}),
        });
        return;
      }
      if (route === 'POST /agent/stop') {
        const jobId = typeof body.jobId === 'string' ? body.jobId.trim() : '';
        const agent = typeof body.agent === 'string' ? body.agent.trim() : '';
        const threadId = typeof body.threadId === 'string' ? body.threadId.trim() : '';
        if (
          (!jobId && !agent) ||
          (jobId && !THREAD_ID.test(jobId)) ||
          (agent && !SENDABLE_AGENTS.has(agent)) ||
          (threadId && threadId !== '__new__' && !THREAD_ID.test(threadId)) ||
          Object.keys(body).some(key => !['jobId', 'agent', 'threadId'].includes(key))
        ) {
          throw Object.assign(new Error('Provide a valid agent job id or agent target to stop.'), { status: 400 });
        }
        const stoppedIds = [];
        const candidates = jobId
          ? [agentJobs.get(jobId)].filter(Boolean)
          : [...agentJobs.values()].filter(job =>
              job.status === 'running' &&
              job.agent === agent &&
              (!threadId || threadId === '__new__' || job.sessionId === threadId || job.conversationId === threadId || job.id === threadId),
            );
        for (const job of candidates) {
          if (!job || job.status !== 'running') continue;
          job.status = 'aborted';
          job.doing = '';
          job.error = '';
          job.updatedAt = Date.now();
          try { job.controller?.abort(); } catch {}
          stoppedIds.push(job.id);
        }
        json(200, {
          ok: true,
          stopped: stoppedIds.length > 0,
          stoppedJobIds: stoppedIds,
          status: stoppedIds.length > 0 ? 'aborted' : 'idle',
        });
        return;
      }
      if (route === 'POST /hive/workspaces') {
        const action = typeof body.action === 'string' ? body.action.trim() : '';
        if (action === 'browse') {
          json(200, { hostName: hostName(), ...workspaceStore.browse({ path: body.path }) });
          return;
        }
        if (action === 'add') {
          const cwds = await collectDiscoveredCwds();
          json(200, { hostName: hostName(), ...workspaceStore.add({ path: body.path, name: body.name }, cwds) });
          return;
        }
        if (action === 'remove') {
          const cwds = await collectDiscoveredCwds();
          json(200, { hostName: hostName(), ...workspaceStore.remove({ path: body.path }, cwds) });
          return;
        }
        throw Object.assign(new Error('Choose browse, add, or remove for workspaces.'), { status: 400 });
      }
      if (route === 'POST /hive/upload') {
        const savedFile = saveUploadedHiveFile({
          name: body.name,
          mimeType: body.mimeType || body.mime,
          base64: body.base64,
        }, uploadRoot);
        json(200, savedFile);
        return;
      }
      if (route === 'POST /hive/files/list') {
        json(200, listWorkspaceDirectory({ cwd: body.cwd, relPath: body.relPath }));
        return;
      }
      if (route === 'POST /hive/files/read') {
        json(200, readWorkspaceTextFile({ cwd: body.cwd, relPath: body.relPath }));
        return;
      }
      if (route === 'POST /hive/files/revert') {
        json(200, revertWorkspaceGitFile({ cwd: body.cwd, relPath: body.relPath }));
        return;
      }
      if (route === 'POST /hive/files/ticket') {
        json(200, artifactStore.issueWorkspaceFileTicket({ cwd: body.cwd, relPath: body.relPath, ttlMs: body.ttlMs }));
        return;
      }
      if (route === 'POST /hive/artifacts/publish') {
        if (body.source === 'github') {
          json(200, await artifactStore.importGithubArtifact(body));
          return;
        }
        if (body.cwd && body.relPath) {
          json(200, artifactStore.publishWorkspaceFile(body));
          return;
        }
        if (body.filePath) {
          json(200, artifactStore.publishLocalFile(body));
          return;
        }
        throw Object.assign(new Error('Provide source=github, cwd+relPath, or filePath to publish an artifact.'), { status: 400 });
      }
      if (route === 'POST /hive/artifacts/github-runs') {
        json(200, await artifactStore.listGithubRuns({ cwd: body.cwd, repo: body.repo, limit: body.limit }));
        return;
      }
      if (route === 'POST /hive/artifacts/ticket') {
        json(200, artifactStore.issueDownloadTicket(body.artifactId, { ttlMs: body.ttlMs }));
        return;
      }
      if (route === 'POST /hive/artifacts/mark-used') {
        json(200, artifactStore.markUsed(body.artifactId, {
          deleteHostCopy: body.deleteHostCopy === true,
          deferDeleteMs: Number(body.deferDeleteMs) || 0,
        }));
        return;
      }
      if (route === 'POST /hive/artifacts/delete') {
        json(200, artifactStore.deleteArtifacts({
          artifactId: body.artifactId,
          clearAll: body.clearAll === true,
          clearUsedOnly: body.clearUsedOnly === true,
        }));
        return;
      }
      if (route === 'POST /hive/artifacts/policy') {
        json(200, artifactStore.setPolicy(body.projectKey, body.policy));
        return;
      }
      if (route === 'POST /hive/rooms') {
        json(200, { room: hiveRooms.create(body) });
        return;
      }
      if (route === 'POST /hive/room/get') {
        json(200, { room: hiveRooms.get(body.roomId) });
        return;
      }
      if (route === 'POST /hive/room/say') {
        json(200, { room: hiveRooms.say(body.roomId, body) });
        return;
      }
      if (route === 'POST /hive/room/task') {
        json(200, { room: hiveRooms.addTask(body.roomId, body) });
        return;
      }
      if (route === 'POST /agent/second-look') {
        const result = await runSecondLook(body, agentOpts);
        json(200, result);
        return;
      }
      if (route === 'POST /hive/room/task-action') {
        json(200, { room: hiveRooms.taskAction(body.roomId, body) });
        return;
      }
      if (route === 'POST /hive/room/stop') {
        json(200, { room: hiveRooms.stop(body.roomId) });
        return;
      }
      if (route === 'POST /hive/room/seat') {
        json(200, { room: hiveRooms.updateSeat(body.roomId, body) });
        return;
      }
      if (route === 'POST /hive/room/ask') {
        json(200, { room: hiveRooms.answerAsk(body.roomId, body) });
        return;
      }
      if (route === 'POST /hive/room/delete') {
        json(200, hiveRooms.delete(body.roomId));
        return;
      }
      if (route === 'POST /send') {
        const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
        const allowFork = body.allowFork === true;
        if (typeof body.threadId !== 'string' || !THREAD_ID.test(body.threadId) || !prompt || prompt.length > MAX_PROMPT ||
            (body.allowFork !== undefined && typeof body.allowFork !== 'boolean') ||
            Object.keys(body).some(key => !['threadId', 'prompt', 'allowFork'].includes(key))) throw Object.assign(new Error('Write a message for one local Codex chat.'), { status: 400 });
        try {
          if (!desktop) throw new Error('Codex desktop unavailable');
          await desktop.send(body.threadId, prompt, 'local');
          json(200, { status: 'sent' });
        } catch (error) {
          // The desktop may have received the message before the reply was lost.
          // Report it so the phone does not resend and duplicate the instruction.
          if (error.ambiguous) { json(200, { status: 'ambiguous' }); return; }
          try {
            let fallbackCwd = '';
            try {
              const diskSession = readCodexDiskSession(body.threadId, { ...agentOpts, limit: 2 });
              fallbackCwd = diskSession.cwd || '';
            } catch {
              // Proceed with --all resume even if the session file wasn't in the quick scan.
            }
            const res = await runAgentWithAsyncFallback('codex', { threadId: body.threadId, prompt, cwd: fallbackCwd, allowFork });
            json(200, res);
            return;
          } catch (fallbackErr) {
            if (fallbackErr?.ambiguous) { json(200, { status: 'ambiguous' }); return; }
            throw fallbackErr;
          }
        }
        return;
      }
      json(200, route === 'POST /watch' ? await supervisor.start(body) : supervisor.pause());
    } catch (error) {
      const status = error.status || 502;
      if (status === 409 && error.code === 'session_fork_required') {
        json(409, {
          error: {
            code: 'session_fork_required',
            reason: error.reason || 'busy',
            canFork: error.canFork !== false,
            message: error.message,
          },
        });
        return;
      }
      json(status, { error: { code: status === 400 ? 'bad_watch' : 'companion_unavailable', message: status < 500 ? error.message : 'The Codex desktop connection is unavailable. Reconnect the local companion.' } });
    }
  });
}

function stateDirectory() {
  return process.env.HERMES_CODEX_HOME || path.join(process.env.HERMES_HOME || path.join(os.homedir(), '.hermes'), 'codex-supervisor');
}

function register(directory) {
  const pipePath = process.env.CODEX_APP_TOOLS_PIPE_PATH;
  const callerThreadId = process.env.CODEX_THREAD_ID;
  if (!pipePath || !callerThreadId) throw new Error('Run registration from a Codex desktop chat with app tools enabled.');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(directory, 'connection.json'), JSON.stringify({ pipePath, callerThreadId }), { mode: 0o600 });
}

function registerAntigravity(directory) {
  const address = (process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
  const csrf = (process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
  const projectId = (process.env.ANTIGRAVITY_PROJECT_ID || '').trim();
  if (!address || !csrf) throw new Error('Run Antigravity registration from an Antigravity session with ANTIGRAVITY_LS_ADDRESS and ANTIGRAVITY_CSRF_TOKEN set.');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    path.join(directory, 'antigravity-connection.json'),
    JSON.stringify({ address, csrf, ...(projectId ? { projectId } : {}), updatedAt: Date.now() }),
    { mode: 0o600 },
  );
}

function readConnection(directory) {
  const connection = JSON.parse(fs.readFileSync(path.join(directory, 'connection.json'), 'utf8'));
  if (typeof connection.pipePath !== 'string' || typeof connection.callerThreadId !== 'string') throw new Error('Register the Codex desktop connection again.');
  return connection;
}

async function main() {
  const directory = stateDirectory();
  if (process.argv.includes('--register')) { register(directory); console.log('Codex desktop connection registered.'); return; }
  if (process.argv.includes('--register-antigravity')) { registerAntigravity(directory); console.log('Antigravity desktop connection registered.'); return; }
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  pruneUploadedHiveFiles(path.join(directory, 'uploads'));
  try { new ArtifactStore({ directory }).pruneExpired(); } catch {}
  if (process.env.CODEX_APP_TOOLS_PIPE_PATH && process.env.CODEX_THREAD_ID) register(directory);
  if (process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN) registerAntigravity(directory);
  const connection = readConnection(directory);
  const tokenFile = path.join(directory, 'token');
  if (!fs.existsSync(tokenFile)) fs.writeFileSync(tokenFile, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
  const token = fs.readFileSync(tokenFile, 'utf8').trim();
  const desktop = new DesktopClient(connection);
  const review = createReviewer({ bridgeUrl: process.env.HERMES_CODEX_BRIDGE_URL,
    bridgeToken: process.env.HERMES_CODEX_BRIDGE_TOKEN });
  const supervisor = new Supervisor({ desktop, review, store: new JsonStore(directory) });
  const port = Number(process.env.HERMES_CODEX_PORT || 8770);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('HERMES_CODEX_PORT must be a valid local port.');
  const server = createServer({ token, desktop, supervisor, hiveDirectory: directory });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const timer = setInterval(() => {
    try {
      const latest = readConnection(directory);
      if (latest.pipePath !== desktop.pipePath || latest.callerThreadId !== desktop.callerThreadId) {
        desktop.close(); desktop.pipePath = latest.pipePath; desktop.callerThreadId = latest.callerThreadId;
      }
    } catch { /* A transient registration write is retried on the next poll. */ }
    void supervisor.tick();
  }, 10000);
  const stop = () => { clearInterval(timer); desktop.close(); server.close(); };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  console.log(`Codex companion listening on 127.0.0.1:${port}. No watch is enabled automatically.`);
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { createServer, register, stateDirectory, saveUploadedHiveFile, pruneUploadedHiveFiles };
