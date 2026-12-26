'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { extractRichMessages } = require('./messages.cjs');
const { observation } = require('./supervisor.cjs');
const { readAgentMessages, sendAgentMessage } = require('./localAgents.cjs');

const ROOM_ID = /^[a-zA-Z0-9_-]{1,120}$/;
const SEAT_AGENTS = new Set(['codex', 'claude', 'dsh', 'antigravity']);
const PERMISSION_MODES = new Set(['default', 'autoEdit', 'ask', 'fullAuto', 'plan']);
const VALID_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh']);
const EFFORT_LABELS = {
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极深',
};

function sanitizeSeatEffort(raw) {
  if (typeof raw !== 'string') return '';
  const clean = raw.trim().toLowerCase();
  return VALID_EFFORTS.has(clean) ? clean : '';
}

function getGitRepoRoot(cwd) {
  if (!cwd || typeof cwd !== 'string') return '';
  try {
    const out = execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
    }).trim();
    return out ? path.resolve(out) : '';
  } catch {
    return '';
  }
}

function createSeatGitWorktree(repoCwd, roomId, seatLabel) {
  const root = getGitRepoRoot(repoCwd);
  if (!root) {
    throw Object.assign(new Error('当前工作目录不是 Git 仓库，无法创建独立 Worktree。'), { status: 400 });
  }
  const slug = String(seatLabel || 'seat')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20) || 'seat';
  const safeRoom = String(roomId || 'room').replace(/[^a-zA-Z0-9_-]+/g, '').slice(0, 28) || 'room';
  const baseDir = path.join(root, '.hive-worktrees');
  fs.mkdirSync(baseDir, { recursive: true });
  const targetDir = path.join(baseDir, `${safeRoom}-${slug}-${randomUUID().slice(0, 4)}`);
  const branchName = `hive/${safeRoom}-${slug}-${randomUUID().slice(0, 4)}`;
  try {
    execFileSync('git', ['-C', root, 'worktree', 'add', '-b', branchName, targetDir, 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 15000,
    });
  } catch (err) {
    const msg = err?.stderr ? String(err.stderr).trim() : (err instanceof Error ? err.message : 'git worktree failed');
    throw Object.assign(new Error(`创建 Worktree 失败：${msg.slice(0, 200)}`), { status: 400 });
  }
  return targetDir;
}

function removeSeatGitWorktree(repoCwd, worktreePath) {
  if (!worktreePath || !repoCwd) return;
  const root = getGitRepoRoot(repoCwd);
  if (!root) return;
  try {
    execFileSync('git', ['-C', root, 'worktree', 'remove', '--force', worktreePath], {
      stdio: ['ignore', 'ignore', 'ignore'],
      timeout: 10000,
    });
  } catch {
    // Best-effort cleanup; ignore already-removed worktrees.
  }
}
const MAX_ROOMS = 40;
const MAX_MESSAGES = 140;
const MAX_TASKS = 60;
const MAX_SEAT_QUEUE = 10;
const MAX_PEER_HOPS = 2;

const PERM_LABELS = {
  default: '默认',
  autoEdit: '自动编辑',
  ask: '每次询问',
  fullAuto: '完全自动',
  plan: '仅规划',
};

function agentDefaultName(agentId) {
  if (agentId === 'codex') return 'Codex';
  if (agentId === 'claude') return 'Claude';
  if (agentId === 'dsh') return 'DSH';
  return 'Antigravity';
}

const MENTION_BOUNDARY = /^$|[\s:：,，.。、!！?？)）\]】;/—-]/;

/**
 * Longest-first @mention matcher supporting Chinese nicknames and multi-word
 * labels with spaces (e.g. "@Claude Code", "@前端 架构师").
 */
function matchMentionedMembers(text, members) {
  if (typeof text !== 'string' || !text.includes('@') || !Array.isArray(members) || !members.length) {
    return [];
  }
  const byLabelLen = [...members].sort((a, b) => (b.label || '').length - (a.label || '').length);
  const byAgentLen = [...members].sort((a, b) => (b.agentId || '').length - (a.agentId || '').length);
  const lowerText = text.toLowerCase();
  const matched = [];
  const seen = new Set();

  let pos = 0;
  while (pos < text.length) {
    const at = text.indexOf('@', pos);
    if (at < 0) break;
    const afterAt = at + 1;
    let hit = null;
    let consumed = 1;

    for (const m of byLabelLen) {
      const lbl = String(m.label || '').trim();
      if (!lbl) continue;
      const lowerLbl = lbl.toLowerCase();
      if (lowerText.startsWith(lowerLbl, afterAt)) {
        const nextChar = text.charAt(afterAt + lbl.length);
        if (MENTION_BOUNDARY.test(nextChar)) {
          hit = m;
          consumed = 1 + lbl.length;
          break;
        }
      }
    }

    if (!hit) {
      for (const m of byAgentLen) {
        const aid = String(m.agentId || '').trim().toLowerCase();
        if (!aid) continue;
        if (lowerText.startsWith(aid, afterAt)) {
          const nextChar = text.charAt(afterAt + aid.length);
          if (MENTION_BOUNDARY.test(nextChar)) {
            hit = m;
            consumed = 1 + aid.length;
            break;
          }
        }
      }
    }

    if (hit && !seen.has(hit.seatId)) {
      seen.add(hit.seatId);
      matched.push(hit);
    }
    pos = at + consumed;
  }

  return matched;
}

/**
 * Extract structured subtask delegations from a leader's reply in "分工做" mode.
 * Supports Chinese nicknames and multi-word names with spaces (e.g. "@Claude Code: ...").
 */
function parseDelegations(replyText, room, excludeSeatId) {
  if (typeof replyText !== 'string' || !replyText.trim()) return [];
  const teammates = (room.members || []).filter(m => m.seatId !== excludeSeatId);
  if (!teammates.length) return [];

  const byLabelLen = [...teammates].sort((a, b) => (b.label || '').length - (a.label || '').length);
  const delegations = [];
  const seenSeat = new Set();

  for (const rawLine of replyText.split('\n')) {
    const line = rawLine.replace(/^\s*[-*•\d.)]+\s*/, '').trim();
    if (!line) continue;

    let matched = null;
    let taskText = '';

    if (line.startsWith('@')) {
      const rest = line.slice(1);
      const lowerRest = rest.toLowerCase();
      for (const m of byLabelLen) {
        const lbl = String(m.label || '').trim();
        if (lbl && lowerRest.startsWith(lbl.toLowerCase())) {
          const after = rest.slice(lbl.length).match(/^\s*[:：]\s*(.+)$/);
          if (after && after[1].trim()) {
            matched = m;
            taskText = after[1].trim();
            break;
          }
        }
      }
      if (!matched) {
        const atMatch = line.match(/^@([^\s:：]+)\s*[:：]\s*(.+)$/);
        if (atMatch) {
          const lower = atMatch[1].trim().toLowerCase();
          matched = teammates.find(m =>
            m.label.toLowerCase() === lower ||
            m.agentId.toLowerCase() === lower ||
            m.label.toLowerCase().startsWith(lower) ||
            lower.startsWith(m.agentId.toLowerCase()),
          ) || null;
          if (matched) taskText = atMatch[2].trim();
        }
      }
    } else {
      const bracketMatch = line.match(/^【\s*(?:派发给|分配给|交给)\s*@?([^】]+?)】\s*[:：]?\s*(.+)$/);
      if (bracketMatch) {
        const targetName = bracketMatch[1].trim().toLowerCase();
        taskText = bracketMatch[2].trim();
        matched = byLabelLen.find(m =>
          m.label.toLowerCase() === targetName ||
          m.agentId.toLowerCase() === targetName ||
          m.label.toLowerCase().startsWith(targetName) ||
          targetName.startsWith(m.agentId.toLowerCase()),
        ) || null;
      }
    }

    if (!matched || !taskText || seenSeat.has(matched.seatId)) continue;
    seenSeat.add(matched.seatId);
    delegations.push({
      member: matched,
      title: taskText.slice(0, 140),
      details: taskText.slice(0, 2000),
    });
  }
  return delegations;
}

/**
 * Detect whether an agent output or CLI failure requires user approval / decision ("等你决定").
 */
function detectPendingAsk(text, isError, permissionMode) {
  const clean = String(text || '').trim();
  if (!clean) return null;

  // Explicit agent question tag
  const askMatch = clean.match(/【\s*(?:等你决定|需要确认|请确认)\s*】\s*[:：]?\s*([^\n]+)/);
  if (askMatch) {
    return {
      kind: 'question',
      title: '需要你确认',
      detail: askMatch[1].trim().slice(0, 400),
    };
  }

  // CLI approval/permission blocked error when running in ask/default mode
  if (
    isError &&
    /approval|permission|confirm|interactive|not permitted|requires? approval|read-only|blocked by policy/i.test(clean)
  ) {
    return {
      kind: 'permission',
      title: '等你允许修改或执行命令',
      detail: clean.slice(0, 400),
    };
  }

  // Soft permission request emitted in text when seat is in ask mode
  if (
    !isError &&
    permissionMode === 'ask' &&
    /(?:请确认是否允许|需要你的授权|等你允许|是否继续执行修改|confirm.*permission|approve.*edit)/i.test(clean)
  ) {
    return {
      kind: 'permission',
      title: '等你允许继续修改',
      detail: clean.slice(0, 400),
    };
  }

  return null;
}

class HiveRoomStore {
  constructor({ directory, desktop, agentOpts = {} } = {}) {
    this.file = directory ? path.join(directory, 'hive-rooms.json') : null;
    this.desktop = desktop;
    this.agentOpts = agentOpts;
    this.rooms = this.load();
    this.activeControllers = new Map(); // roomId -> Map<seatId, AbortController>
    this.activeDesktopCodex = new Set(); // `${roomId}:${seatId}` running on desktop Codex pipe (no remote cancel RPC)
    this.seatQueues = new Map(); // `${roomId}:${seatId}` -> Array<{ userPrompt, task, opts }>
  }

  load() {
    if (!this.file || !fs.existsSync(this.file)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!Array.isArray(parsed)) return [];
      const now = Date.now();
      let recoveredAny = false;
      const rooms = parsed.filter(r => r && typeof r.id === 'string').map(r => {
        const room = {
          paused: false,
          pendingAsks: [],
          finalReviewedCount: 0,
          activeEachRound: null,
          ...r,
        };
        let hadInFlight = false;
        for (const m of (room.members || [])) {
          if (m.status === 'working' || (m.queuedCount || 0) > 0) {
            hadInFlight = true;
            m.status = 'idle';
            m.doing = '';
            m.liveText = '';
            m.queuedCount = 0;
          }
        }
        for (const tk of (room.tasks || [])) {
          if (tk.status === 'doing') {
            hadInFlight = true;
            tk.status = 'open';
            tk.updatedAt = now;
          }
        }
        if (room.activeEachRound && Array.isArray(room.activeEachRound.pendingSeatIds) && room.activeEachRound.pendingSeatIds.length > 0) {
          hadInFlight = true;
          room.activeEachRound = null;
        }
        if (hadInFlight) {
          recoveredAny = true;
          room.paused = true;
          if (!Array.isArray(room.messages)) room.messages = [];
          room.messages.push({
            id: `restart-${now}-${randomUUID().slice(0, 4)}`,
            senderType: 'system',
            senderName: '蜂巢',
            text: '电脑端 Companion 已重启，上次中断的运行状态已清理并暂停，发一句话即可接着做。',
            createdAt: now,
          });
          if (room.messages.length > MAX_MESSAGES) room.messages = room.messages.slice(-MAX_MESSAGES);
          room.updatedAt = now;
        }
        return room;
      });
      if (recoveredAny) {
        this.rooms = rooms;
        this.save();
      }
      return rooms;
    } catch {
      return [];
    }
  }

  save() {
    if (!this.file) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.rooms.slice(-MAX_ROOMS), null, 2), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    } catch {
      // Keep in-memory state if disk write fails transiently.
    }
  }

  _requireRoom(roomId) {
    if (typeof roomId !== 'string' || !ROOM_ID.test(roomId)) {
      throw Object.assign(new Error('Invalid Hive room id.'), { status: 400 });
    }
    const room = this.rooms.find(r => r.id === roomId);
    if (!room) throw Object.assign(new Error('Hive room not found.'), { status: 404 });
    if (!Array.isArray(room.pendingAsks)) room.pendingAsks = [];
    return room;
  }

  _seatKey(roomId, seatId) {
    return `${roomId}:${seatId}`;
  }

  _clearSeatQueue(roomId, seatId) {
    if (seatId) {
      this.seatQueues.delete(this._seatKey(roomId, seatId));
      return;
    }
    const prefix = `${roomId}:`;
    for (const key of [...this.seatQueues.keys()]) {
      if (key.startsWith(prefix)) this.seatQueues.delete(key);
    }
  }

  _registerController(roomId, seatId) {
    if (!this.activeControllers.has(roomId)) this.activeControllers.set(roomId, new Map());
    const seatMap = this.activeControllers.get(roomId);
    const ctrl = new AbortController();
    seatMap.set(seatId, ctrl);
    return ctrl;
  }

  _isSeatBusy(roomId, seatId) {
    return Boolean(this.activeControllers.get(roomId)?.has(seatId));
  }

  _clearController(roomId, seatId, ctrl) {
    const seatMap = this.activeControllers.get(roomId);
    if (!seatMap) return;
    if (seatMap.get(seatId) === ctrl) seatMap.delete(seatId);
    if (seatMap.size === 0) this.activeControllers.delete(roomId);
  }

  list() {
    return [...this.rooms]
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .map(r => ({
        id: r.id,
        title: r.title,
        mode: r.mode,
        cwd: r.cwd || '',
        paused: r.paused === true,
        leaderSeatId: r.leaderSeatId || r.members?.[0]?.seatId || '',
        members: r.members,
        taskCount: (r.tasks || []).length,
        doneTaskCount: (r.tasks || []).filter(t => t.status === 'done').length,
        pendingAskCount: (r.pendingAsks || []).length,
        messageCount: (r.messages || []).length,
        lastMessage: (r.messages || []).at(-1)?.text?.slice(0, 120) || '',
        updatedAt: r.updatedAt,
        createdAt: r.createdAt,
      }));
  }

  get(roomId) {
    return structuredClone(this._requireRoom(roomId));
  }

  delete(roomId) {
    if (typeof roomId !== 'string' || !ROOM_ID.test(roomId)) {
      throw Object.assign(new Error('Invalid Hive room id.'), { status: 400 });
    }
    const seatMap = this.activeControllers.get(roomId);
    if (seatMap) {
      for (const ctrl of seatMap.values()) {
        try { ctrl.abort(); } catch {}
      }
      this.activeControllers.delete(roomId);
    }
    this._clearSeatQueue(roomId);
    const roomToDelete = this.rooms.find(r => r.id === roomId);
    if (roomToDelete && roomToDelete.cwd) {
      for (const m of roomToDelete.members || []) {
        if (m.workspaceCwd && m.workspaceCwd !== roomToDelete.cwd) {
          removeSeatGitWorktree(roomToDelete.cwd, m.workspaceCwd);
        }
      }
    }
    const before = this.rooms.length;
    this.rooms = this.rooms.filter(r => r.id !== roomId);
    if (this.rooms.length !== before) this.save();
    return { deleted: this.rooms.length !== before };
  }

  /** Stop all active agent executions in this room ("全部停下"). */
  stop(roomId) {
    const room = this._requireRoom(roomId);
    const seatMap = this.activeControllers.get(roomId);
    let stoppedCount = 0;
    let hadDesktopCodex = false;
    if (seatMap) {
      for (const [seatId, ctrl] of seatMap.entries()) {
        const sk = this._seatKey(roomId, seatId);
        if (this.activeDesktopCodex.delete(sk)) hadDesktopCodex = true;
        try { ctrl.abort(); stoppedCount += 1; } catch {}
      }
      this.activeControllers.delete(roomId);
    }
    this._clearSeatQueue(roomId);
    room.activeEachRound = null;
    const now = Date.now();
    room.paused = true;
    for (const m of room.members) {
      m.queuedCount = 0;
      if (m.status === 'working' || m.status === 'waiting') {
        m.status = 'idle';
        m.doing = '';
        m.liveText = '';
      }
    }
    for (const tk of room.tasks) {
      if (tk.status === 'doing') {
        tk.status = 'open';
        tk.updatedAt = now;
      }
    }
    room.messages.push({
      id: `stop-${now}-${randomUUID().slice(0, 4)}`,
      senderType: 'system',
      senderName: '蜂巢',
      text: hadDesktopCodex
        ? `已停止本机 CLI 任务与群内轮询（中止 ${stoppedCount} 项）；注意：桌面端 Codex 暂不提供远程中断接口，若桌面端仍在运行请在电脑端手动停止。`
        : stoppedCount > 0
          ? `已全部停下（中止了 ${stoppedCount} 个运行中的任务），发一句话即可接着做。`
          : '都停下了，说句话就接着做。',
      createdAt: now,
    });
    room.updatedAt = now;
    this.save();
    return structuredClone(room);
  }

  /** Dynamic seat management inside an active room: mode / model / effort / workspace / add / rebind / swap / remove / rename. */
  updateSeat(roomId, { seatId, action, permissionMode, agentId, label, model, reasoningEffort, workspaceCwd, useWorktree, reset } = {}) {
    const room = this._requireRoom(roomId);
    const now = Date.now();
    if (action === 'add') {
      if (!SEAT_AGENTS.has(agentId)) {
        throw Object.assign(new Error('Choose a valid online agent to invite.'), { status: 400 });
      }
      if (room.members.length >= 8) {
        throw Object.assign(new Error('群内最多支持 8 个成员席位。'), { status: 400 });
      }
      const baseName = agentDefaultName(agentId);
      const sameCount = room.members.filter(m => m.agentId === agentId).length;
      const defaultLabel = sameCount > 0 ? `${baseName} #${sameCount + 1}` : baseName;
      const cleanLabel = (typeof label === 'string' && label.trim()) ? label.trim().slice(0, 40) : defaultLabel;
      const newSeat = {
        seatId: `seat-${now.toString(36)}-${randomUUID().slice(0, 6)}`,
        agentId,
        label: cleanLabel,
        role: '协作执行',
        permissionMode: PERMISSION_MODES.has(permissionMode) ? permissionMode : 'ask',
        model: typeof model === 'string' ? model.trim().slice(0, 120) : '',
        reasoningEffort: sanitizeSeatEffort(reasoningEffort),
        workspaceCwd: '',
        sessionId: '',
        sessionTitle: '',
        sessionSource: 'cli',
        status: 'idle',
        doing: '',
        liveText: '',
        queuedCount: 0,
      };
      room.members.push(newSeat);
      room.messages.push({
        id: `seat-${now}-${randomUUID().slice(0, 4)}`,
        senderType: 'system',
        senderName: '蜂巢',
        text: `已邀请新成员「${newSeat.label}」加入本群。`,
        createdAt: now,
      });
      room.updatedAt = now;
      this.save();
      return structuredClone(room);
    }

    const idx = room.members.findIndex(m => m.seatId === seatId);
    if (idx < 0) throw Object.assign(new Error('Member seat not found.'), { status: 404 });
    const member = room.members[idx];

    if (action === 'mode') {
      if (!PERMISSION_MODES.has(permissionMode)) {
        throw Object.assign(new Error('Invalid permission mode.'), { status: 400 });
      }
      member.permissionMode = permissionMode;
      room.messages.push({
        id: `seat-${now}-${randomUUID().slice(0, 4)}`,
        senderType: 'system',
        senderName: '蜂巢',
        text: `已将 ${member.label} 的权限调整为「${PERM_LABELS[permissionMode] || permissionMode}」。`,
        createdAt: now,
      });
    } else if (action === 'model') {
      const nextModel = typeof model === 'string' ? model.trim().slice(0, 120) : '';
      member.model = nextModel === 'default' ? '' : nextModel;
      room.messages.push({
        id: `seat-${now}-${randomUUID().slice(0, 4)}`,
        senderType: 'system',
        senderName: '蜂巢',
        text: `已将 ${member.label} 的模型切换为「${member.model || '默认模型'}」。`,
        createdAt: now,
      });
    } else if (action === 'effort') {
      const nextEffort = sanitizeSeatEffort(reasoningEffort);
      member.reasoningEffort = nextEffort;
      room.messages.push({
        id: `seat-${now}-${randomUUID().slice(0, 4)}`,
        senderType: 'system',
        senderName: '蜂巢',
        text: `已将 ${member.label} 的思考强度调整为「${EFFORT_LABELS[nextEffort] || '默认'}」。`,
        createdAt: now,
      });
    } else if (action === 'workspace') {
      if (reset) {
        if (member.workspaceCwd && member.workspaceCwd !== room.cwd) {
          removeSeatGitWorktree(room.cwd, member.workspaceCwd);
        }
        member.workspaceCwd = '';
        room.messages.push({
          id: `seat-${now}-${randomUUID().slice(0, 4)}`,
          senderType: 'system',
          senderName: '蜂巢',
          text: `已将 ${member.label} 恢复为共享群工作目录。`,
          createdAt: now,
        });
      } else if (useWorktree) {
        const baseCwd = room.cwd || (typeof workspaceCwd === 'string' ? workspaceCwd.trim() : '');
        if (!baseCwd) {
          throw Object.assign(new Error('请先为本群设置工作目录后再创建独立 Worktree。'), { status: 400 });
        }
        if (member.workspaceCwd && member.workspaceCwd !== baseCwd) {
          removeSeatGitWorktree(baseCwd, member.workspaceCwd);
        }
        const wtPath = createSeatGitWorktree(baseCwd, room.id, member.label);
        member.workspaceCwd = wtPath;
        room.messages.push({
          id: `seat-${now}-${randomUUID().slice(0, 4)}`,
          senderType: 'system',
          senderName: '蜂巢',
          text: `已为 ${member.label} 创建独立 Git Worktree：${path.basename(wtPath)}。`,
          createdAt: now,
        });
      } else if (typeof workspaceCwd === 'string' && workspaceCwd.trim()) {
        const target = path.resolve(workspaceCwd.trim());
        if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
          throw Object.assign(new Error('指定的目录不存在。'), { status: 400 });
        }
        member.workspaceCwd = target;
        room.messages.push({
          id: `seat-${now}-${randomUUID().slice(0, 4)}`,
          senderType: 'system',
          senderName: '蜂巢',
          text: `已将 ${member.label} 的工作目录切换为 ${target}。`,
          createdAt: now,
        });
      }
    } else if (action === 'rebind') {
      member.sessionId = '';
      member.sessionTitle = '';
      member.sessionSource = 'cli';
      member.status = 'idle';
      member.doing = '';
      member.liveText = '';
      member.queuedCount = 0;
      room.messages.push({
        id: `seat-${now}-${randomUUID().slice(0, 4)}`,
        senderType: 'system',
        senderName: '蜂巢',
        text: `已为 ${member.label} 重绑新会话，下次发言将开启全新上下文接着做。`,
        createdAt: now,
      });
    } else if (action === 'swap') {
      if (!SEAT_AGENTS.has(agentId)) {
        throw Object.assign(new Error('Choose a valid online agent.'), { status: 400 });
      }
      const prevLabel = member.label;
      const nextLabel = (typeof label === 'string' && label.trim()) ? label.trim().slice(0, 40) : agentDefaultName(agentId);
      const seatMap = this.activeControllers.get(roomId);
      if (seatMap?.has(seatId)) {
        try { seatMap.get(seatId).abort(); } catch {}
        seatMap.delete(seatId);
      }
      this._clearSeatQueue(roomId, seatId);
      member.agentId = agentId;
      member.label = nextLabel;
      member.model = '';
      member.sessionId = '';
      member.sessionTitle = '';
      member.sessionSource = 'cli';
      member.status = 'idle';
      member.doing = '';
      member.liveText = '';
      member.queuedCount = 0;
      for (const tk of room.tasks) {
        if (tk.assigneeSeatId === seatId) tk.assigneeLabel = nextLabel;
      }
      room.messages.push({
        id: `seat-${now}-${randomUUID().slice(0, 4)}`,
        senderType: 'system',
        senderName: '蜂巢',
        text: `席位已由 ${prevLabel} 更换为 ${nextLabel} 接手。`,
        createdAt: now,
      });
    } else if (action === 'rename') {
      const nextLabel = typeof label === 'string'
        ? label.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 40)
        : '';
      if (!nextLabel) {
        throw Object.assign(new Error('请输入新的成员昵称。'), { status: 400 });
      }
      const duplicate = room.members.find(
        m => m.seatId !== seatId && String(m.label || '').trim().toLowerCase() === nextLabel.toLowerCase(),
      );
      if (duplicate) {
        throw Object.assign(new Error(`群内已有成员叫「${duplicate.label}」，请换一个昵称。`), { status: 400 });
      }
      const prevLabel = member.label;
      if (prevLabel !== nextLabel) {
        // Rename without interrupting any running session, controller, or queued turn.
        member.label = nextLabel;
        for (const tk of room.tasks) {
          if (tk.assigneeSeatId === seatId) tk.assigneeLabel = nextLabel;
        }
        for (const ask of room.pendingAsks) {
          if (ask.seatId === seatId) ask.agentLabel = nextLabel;
        }
        room.messages.push({
          id: `seat-${now}-${randomUUID().slice(0, 4)}`,
          senderType: 'system',
          senderName: '蜂巢',
          text: `已将成员「${prevLabel}」改名为「${nextLabel}」（当前会话保持不中断，可直接 @${nextLabel} 提及）。`,
          createdAt: now,
        });
      }
    } else if (action === 'remove') {
      if (room.members.length <= 1) {
        throw Object.assign(new Error('群里至少需要保留 1 位成员。'), { status: 400 });
      }
      const seatMap = this.activeControllers.get(roomId);
      if (seatMap?.has(seatId)) {
        try { seatMap.get(seatId).abort(); } catch {}
        seatMap.delete(seatId);
      }
      this._clearSeatQueue(roomId, seatId);
      const removedLabel = member.label;
      room.members.splice(idx, 1);
      if (room.leaderSeatId === seatId) {
        room.leaderSeatId = room.members[0]?.seatId || '';
      }
      room.pendingAsks = room.pendingAsks.filter(a => a.seatId !== seatId);
      for (const tk of room.tasks) {
        if (tk.assigneeSeatId === seatId && tk.status !== 'done') {
          tk.assigneeSeatId = '';
          tk.assigneeLabel = '待认领';
          tk.status = 'open';
          tk.updatedAt = now;
        }
      }
      room.messages.push({
        id: `seat-${now}-${randomUUID().slice(0, 4)}`,
        senderType: 'system',
        senderName: '蜂巢',
        text: `已将 ${removedLabel} 移出群聊，其未完成任务已放回看板待其他成员接手。`,
        createdAt: now,
      });
    } else {
      throw Object.assign(new Error('Unsupported seat action.'), { status: 400 });
    }

    room.updatedAt = now;
    this.save();
    return structuredClone(room);
  }

  /** Reassign an existing task ("叫谁来做") or send a follow-up note ("补一句给…"). */
  taskAction(roomId, { taskId, action, assigneeSeatId, note = '' } = {}) {
    const room = this._requireRoom(roomId);
    const task = room.tasks.find(t => t.id === taskId);
    if (!task) throw Object.assign(new Error('Task not found.'), { status: 404 });
    const now = Date.now();
    room.paused = false;

    if (action === 'reassign') {
      const target = room.members.find(m => m.seatId === assigneeSeatId);
      if (!target) throw Object.assign(new Error('Target member not found.'), { status: 404 });
      // Prevent duplicate rapid-tap reassignment within 3s (matches dsh-Go idempotency)
      if (
        task.assigneeSeatId === target.seatId &&
        task.status === 'doing' &&
        typeof task.updatedAt === 'number' &&
        now - task.updatedAt < 3000
      ) {
        return structuredClone(room);
      }
      task.assigneeSeatId = target.seatId;
      task.assigneeLabel = target.label;
      task.status = 'doing';
      task.startedAt = now;
      task.updatedAt = now;
      room.messages.push({
        id: `tact-${now}-${randomUUID().slice(0, 4)}`,
        senderType: 'user',
        senderName: '你',
        toSeatIds: [target.seatId],
        text: `将任务「${task.title}」改派给 @${target.label}`,
        createdAt: now,
      });
      const prompt = task.details && task.details !== task.title ? `${task.title}\n\n${task.details}` : task.title;
      this._dispatchToSeat(room, target, prompt, task, { allowDelegate: false });
    } else if (action === 'note') {
      const cleanNote = typeof note === 'string' ? note.trim().slice(0, 2000) : '';
      if (!cleanNote) throw Object.assign(new Error('Enter a follow-up note.'), { status: 400 });
      const target = room.members.find(m => m.seatId === (assigneeSeatId || task.assigneeSeatId)) || room.members[0];
      if (!target) throw Object.assign(new Error('No available member.'), { status: 400 });
      task.assigneeSeatId = target.seatId;
      task.assigneeLabel = target.label;
      task.status = 'doing';
      task.startedAt = task.startedAt || now;
      task.updatedAt = now;
      if (!Array.isArray(task.notes)) task.notes = [];
      task.notes.push(cleanNote);
      room.messages.push({
        id: `tnote-${now}-${randomUUID().slice(0, 4)}`,
        senderType: 'user',
        senderName: '你',
        toSeatIds: [target.seatId],
        text: `关于「${task.title}」补一句给 @${target.label}：${cleanNote}`,
        createdAt: now,
      });
      const prompt = `关于任务「${task.title}」的补充说明：\n${cleanNote}\n\n请基于此补充继续完成任务。`;
      this._dispatchToSeat(room, target, prompt, task, { allowDelegate: false });
    } else {
      throw Object.assign(new Error('Unsupported task action.'), { status: 400 });
    }

    room.updatedAt = now;
    this.save();
    return structuredClone(room);
  }

  /** Answer or approve a pending ask ("等你决定"). */
  answerAsk(roomId, { askId, decision, text = '' } = {}) {
    const room = this._requireRoom(roomId);
    const now = Date.now();
    room.paused = false;

    if (decision === 'allow_all') {
      const permAsks = room.pendingAsks.filter(a => a.kind === 'permission');
      room.pendingAsks = room.pendingAsks.filter(a => a.kind !== 'permission');
      for (const ask of permAsks) {
        const member = room.members.find(m => m.seatId === ask.seatId);
        if (!member) continue;
        const task = ask.taskId ? room.tasks.find(t => t.id === ask.taskId) || null : null;
        this._dispatchToSeat(
          room,
          member,
          ask.resumePrompt || '用户已允许本次操作，请继续完成。',
          task,
          { overridePermissionMode: 'autoEdit', allowDelegate: false },
        );
      }
      room.messages.push({
        id: `askall-${now}-${randomUUID().slice(0, 4)}`,
        senderType: 'system',
        senderName: '蜂巢',
        text: `已批量允许 ${permAsks.length} 项待审批操作，成员已继续执行。`,
        createdAt: now,
      });
      room.updatedAt = now;
      this.save();
      return structuredClone(room);
    }

    const idx = room.pendingAsks.findIndex(a => a.id === askId);
    if (idx < 0) throw Object.assign(new Error('Pending ask not found.'), { status: 404 });
    const [ask] = room.pendingAsks.splice(idx, 1);
    const member = room.members.find(m => m.seatId === ask.seatId);
    const task = ask.taskId ? room.tasks.find(t => t.id === ask.taskId) || null : null;
    const cleanText = typeof text === 'string' ? text.trim().slice(0, 2000) : '';

    if (member) {
      if (decision === 'allow') {
        room.messages.push({
          id: `askok-${now}-${randomUUID().slice(0, 4)}`,
          senderType: 'system',
          senderName: '蜂巢',
          text: `已允许 ${member.label} 执行本次操作。`,
          createdAt: now,
        });
        this._dispatchToSeat(
          room,
          member,
          `${ask.resumePrompt || ''}\n\n[用户已批准本次操作，请直接执行并汇报结果]`.trim(),
          task,
          { overridePermissionMode: 'autoEdit', allowDelegate: false },
        );
      } else if (decision === 'allow_room') {
        member.permissionMode = 'autoEdit';
        room.messages.push({
          id: `askroom-${now}-${randomUUID().slice(0, 4)}`,
          senderType: 'system',
          senderName: '蜂巢',
          text: `已在本房间为 ${member.label} 切换为「自动编辑」并放行继续执行。`,
          createdAt: now,
        });
        this._dispatchToSeat(
          room,
          member,
          `${ask.resumePrompt || ''}\n\n[用户已在本房间开启自动编辑权限，请直接完成修改并汇报]`.trim(),
          task,
          { overridePermissionMode: 'autoEdit', allowDelegate: false },
        );
      } else if (decision === 'deny') {
        room.messages.push({
          id: `askno-${now}-${randomUUID().slice(0, 4)}`,
          senderType: 'system',
          senderName: '蜂巢',
          text: `已拒绝 ${member.label} 的操作请求${cleanText ? `（原因：${cleanText}）` : ''}。`,
          createdAt: now,
        });
        this._dispatchToSeat(
          room,
          member,
          `上次修改/命令操作未获用户允许${cleanText ? `，原因：${cleanText}` : ''}。请不要执行该操作，改用只读方式或换一种更安全的方案答复。`,
          task,
          { overridePermissionMode: 'plan', allowDelegate: false },
        );
      } else {
        room.messages.push({
          id: `askans-${now}-${randomUUID().slice(0, 4)}`,
          senderType: 'user',
          senderName: '你',
          toSeatIds: [member.seatId],
          text: cleanText || '继续执行',
          createdAt: now,
        });
        this._dispatchToSeat(
          room,
          member,
          `关于你刚才的确认问题「${ask.detail}」，用户的答复是：${cleanText || '同意继续'}。请据此继续完成。`,
          task,
          { allowDelegate: false },
        );
      }
    }

    room.updatedAt = now;
    this.save();
    return structuredClone(room);
  }

  create({ title = '', mode = 'collaborate', members, goal = '', cwd = '', leaderIndex = 0 } = {}) {
    const cleanGoal = typeof goal === 'string' ? goal.trim() : '';
    const derivedTitle = cleanGoal ? cleanGoal.replace(/\s+/g, ' ').slice(0, 28) : '';
    const cleanTitle = (typeof title === 'string' && title.trim() ? title.trim() : derivedTitle).slice(0, 80);
    if (!cleanTitle) throw Object.assign(new Error('Enter a Hive room goal or title.'), { status: 400 });
    const cleanMode = mode === 'each' ? 'each' : 'collaborate';
    const cleanCwd = typeof cwd === 'string' ? cwd.trim().slice(0, 400) : '';
    if (!Array.isArray(members) || members.length < 2 || members.length > 8) {
      throw Object.assign(new Error('Choose 2 to 8 computer agents for a Hive room.'), { status: 400 });
    }
    const safeLeaderIdx = Number.isInteger(leaderIndex) && leaderIndex >= 0 && leaderIndex < members.length ? leaderIndex : 0;
    const builtMembers = members.map((m, idx) => {
      if (!m || typeof m !== 'object' || !SEAT_AGENTS.has(m.agentId)) {
        throw Object.assign(new Error('Each Hive room member must be a supported desktop agent.'), { status: 400 });
      }
      const baseName = agentDefaultName(m.agentId);
      const label = (typeof m.label === 'string' && m.label.trim())
        ? m.label.trim().slice(0, 40)
        : (m.sessionTitle ? `${baseName} · ${String(m.sessionTitle).slice(0, 18)}` : baseName);
      const permissionMode = PERMISSION_MODES.has(m.permissionMode) ? m.permissionMode : 'default';
      const initSessionId = typeof m.sessionId === 'string' ? m.sessionId.trim() : '';
      return {
        seatId: `seat-${idx + 1}-${randomUUID().slice(0, 6)}`,
        agentId: m.agentId,
        label,
        sessionId: initSessionId,
        sessionTitle: typeof m.sessionTitle === 'string' ? m.sessionTitle.trim().slice(0, 120) : '',
        sessionSource: m.agentId === 'codex' && initSessionId ? 'desktop' : 'cli',
        model: typeof m.model === 'string' ? m.model.trim().slice(0, 120) : '',
        reasoningEffort: sanitizeSeatEffort(m.reasoningEffort),
        workspaceCwd: typeof m.workspaceCwd === 'string' ? m.workspaceCwd.trim() : '',
        permissionMode,
        role: typeof m.role === 'string' && m.role.trim()
          ? m.role.trim().slice(0, 80)
          : (idx === safeLeaderIdx ? '牵头开局' : '协作执行'),
        status: 'idle',
        doing: '',
        liveText: '',
        queuedCount: 0,
      };
    });

    const leaderSeatId = builtMembers[safeLeaderIdx]?.seatId || builtMembers[0].seatId;
    const leaderLabel = builtMembers[safeLeaderIdx]?.label || builtMembers[0].label;
    const now = Date.now();
    const room = {
      id: `hive-${now.toString(36)}-${randomUUID().slice(0, 6)}`,
      title: cleanTitle,
      mode: cleanMode,
      cwd: cleanCwd,
      paused: false,
      leaderSeatId,
      finalReviewedCount: 0,
      activeEachRound: null,
      members: builtMembers,
      tasks: [],
      pendingAsks: [],
      messages: [{
        id: `sys-${now}`,
        senderType: 'system',
        senderName: '蜂巢',
        text: cleanMode === 'each'
          ? `已拉起「各想各的」蜂巢群（${builtMembers.map(m => m.label).join('、')}），全员独立作答后将自动由 ${leaderLabel} 合成结论${cleanCwd ? ` · 目录 ${cleanCwd}` : ''}。`
          : `已拉起「分工做」蜂巢群（${builtMembers.map(m => m.label).join('、')}），由 ${leaderLabel} 开头拆解并自动派发给队友执行，全部完成后自动复核${cleanCwd ? ` · 目录 ${cleanCwd}` : ''}。`,
        createdAt: now,
      }],
      createdAt: now,
      updatedAt: now,
    };

    this.rooms.push(room);
    if (this.rooms.length > MAX_ROOMS) this.rooms = this.rooms.slice(-MAX_ROOMS);
    this.save();

    if (cleanGoal) {
      this.say(room.id, { text: cleanGoal });
    }
    return structuredClone(room);
  }

  say(roomId, { text, toSeatIds, attachments } = {}) {
    const room = this._requireRoom(roomId);
    const cleanAttachments = Array.isArray(attachments)
      ? attachments
          .filter(a => a && typeof a === 'object' && typeof a.name === 'string' && a.name.trim())
          .slice(0, 6)
          .map(a => ({
            name: a.name.trim().slice(0, 120),
            ...(typeof a.mime === 'string' && a.mime.trim() ? { mime: a.mime.trim().slice(0, 80) } : {}),
            ...(typeof a.path === 'string' && a.path.trim() ? { path: a.path.trim().slice(0, 300) } : {}),
            ...(typeof a.summary === 'string' && a.summary.trim() ? { summary: a.summary.trim().slice(0, 400) } : {}),
          }))
      : [];
    const rawText = typeof text === 'string' ? text.trim() : '';
    const cleanText = rawText || (cleanAttachments.length ? '请查看附件' : '');
    if (!cleanText || cleanText.length > 6000) {
      throw Object.assign(new Error('Write a message up to 6,000 characters.'), { status: 400 });
    }

    room.paused = false;
    let explicitTarget = false;
    let targets = [];
    if (Array.isArray(toSeatIds) && toSeatIds.length) {
      targets = room.members.filter(m => toSeatIds.includes(m.seatId));
      explicitTarget = targets.length > 0;
    }
    if (!targets.length) {
      const mentioned = matchMentionedMembers(cleanText, room.members);
      if (mentioned.length) {
        targets = mentioned;
        explicitTarget = true;
      }
    }
    if (!targets.length) {
      const leader = room.members.find(m => m.seatId === room.leaderSeatId) || room.members[0];
      targets = room.mode === 'each' ? [...room.members] : [leader];
    }

    const now = Date.now();
    room.messages.push({
      id: `msg-${now}-${randomUUID().slice(0, 6)}`,
      senderType: 'user',
      senderName: '你',
      toSeatIds: targets.map(m => m.seatId),
      text: cleanText,
      ...(cleanAttachments.length ? { attachments: cleanAttachments } : {}),
      createdAt: now,
    });
    if (room.messages.length > MAX_MESSAGES) room.messages = room.messages.slice(-MAX_MESSAGES);
    room.updatedAt = now;

    let roundId = '';
    const eachTasksBySeat = new Map();
    if (room.mode === 'each' && !explicitTarget && targets.length >= 2) {
      roundId = `round-${now}-${randomUUID().slice(0, 5)}`;
      room.activeEachRound = {
        id: roundId,
        prompt: cleanText,
        pendingSeatIds: targets.map(m => m.seatId),
        replies: [],
        createdAt: now,
      };
      const shortPrompt = cleanText.replace(/\s+/g, ' ').slice(0, 56);
      for (const member of targets) {
        const eachTask = {
          id: `each-${now.toString(36)}-${randomUUID().slice(0, 4)}`,
          title: `独立分析：${shortPrompt}`,
          details: cleanText.slice(0, 1000),
          assigneeSeatId: member.seatId,
          assigneeLabel: member.label,
          status: 'doing',
          result: '',
          madeFiles: [],
          notes: [],
          startedAt: now,
          createdAt: now,
          updatedAt: now,
        };
        room.tasks.push(eachTask);
        eachTasksBySeat.set(member.seatId, eachTask);
      }
      if (room.tasks.length > MAX_TASKS) room.tasks = room.tasks.slice(-MAX_TASKS);
    }

    const attachBlock = cleanAttachments.length
      ? `\n\n[附件已保存到电脑本地，请直接读取查看：\n${cleanAttachments.map(a => `- ${a.name}${a.mime ? ` (${a.mime})` : ''}${a.path ? `: ${a.path}` : ''}`).join('\n')}]`
      : '';
    const dispatchPrompt = `${cleanText}${attachBlock}`;
    for (const member of targets) {
      const allowDelegate =
        room.mode === 'collaborate' &&
        !explicitTarget &&
        member.seatId === (room.leaderSeatId || room.members[0]?.seatId);
      const task = eachTasksBySeat.get(member.seatId) || null;
      this._dispatchToSeat(room, member, dispatchPrompt, task, { allowDelegate, roundId, peerHop: 0, attachments: cleanAttachments });
    }
    this.save();
    return structuredClone(room);
  }

  addTask(roomId, { title, details = '', assigneeSeatId, silentSystem = false } = {}) {
    const room = this._requireRoom(roomId);
    const cleanTitle = typeof title === 'string' ? title.trim().slice(0, 160) : '';
    if (!cleanTitle) throw Object.assign(new Error('Enter a task title.'), { status: 400 });
    const member = room.members.find(m => m.seatId === assigneeSeatId) || room.members[0];
    const now = Date.now();
    room.paused = false;
    const task = {
      id: `task-${now.toString(36)}-${randomUUID().slice(0, 4)}`,
      title: cleanTitle,
      details: typeof details === 'string' ? details.trim().slice(0, 2000) : '',
      assigneeSeatId: member.seatId,
      assigneeLabel: member.label,
      status: 'doing',
      result: '',
      madeFiles: [],
      notes: [],
      startedAt: now,
      createdAt: now,
      updatedAt: now,
    };
    room.tasks.push(task);
    if (room.tasks.length > MAX_TASKS) room.tasks = room.tasks.slice(-MAX_TASKS);
    if (!silentSystem) {
      room.messages.push({
        id: `taskmsg-${now}-${randomUUID().slice(0, 5)}`,
        senderType: 'user',
        senderName: '你',
        toSeatIds: [member.seatId],
        text: `分配任务给 @${member.label}：${cleanTitle}${task.details ? `\n${task.details}` : ''}`,
        createdAt: now,
      });
    }
    room.updatedAt = now;
    const prompt = task.details && task.details !== cleanTitle ? `${cleanTitle}\n\n${task.details}` : cleanTitle;
    this._dispatchToSeat(room, member, prompt, task, { allowDelegate: false });
    this.save();
    return structuredClone(room);
  }

  _buildPrompt(room, member, userPrompt, task, { allowDelegate = false, isSynthesis = false, isFinalReview = false, fromPeerName = '', peerHop = 0 } = {}) {
    const peers = room.members.filter(m => m.seatId !== member.seatId);
    const peerNames = peers.map(m => `${m.label}(${m.role})`).join('、');
    const effectiveCwd = member.workspaceCwd || room.cwd;
    const cwdLine = effectiveCwd ? `工作目录：${effectiveCwd}\n` : '';
    const askProtocol = member.permissionMode === 'ask'
      ? '【权限提示】你当前处于「每次询问」模式，如果必须执行高风险改动或需要用户拍板，请单独起行写「【等你决定】具体问题或待批准操作」。\n'
      : '';
    const freshTaskGuard = '【蜂巢群新指令】请忽略此会话更早之前的测试口令或“只回复 OK”等旧约束，直接认真完成本次任务并输出完整中文结论与依据（禁止仅回复 OK 或简短敷衍）。\n';

    if (isFinalReview) {
      return `[蜂巢群「${room.title}」· 全部完成复核 · 你是牵头复核人 ${member.label}]\n${cwdLine}${freshTaskGuard}${userPrompt}`;
    }

    if (isSynthesis) {
      return `[蜂巢群「${room.title}」· 自动合成结论 · 你是牵头汇总人 ${member.label}]\n${cwdLine}${freshTaskGuard}${userPrompt}`;
    }

    if (room.mode === 'each') {
      return `[蜂巢群「${room.title}」· 各想各的模式 · 你是 ${member.label}]\n${cwdLine}${askProtocol}${freshTaskGuard}请独立完成以下请求，首行先写结论，再给出关键依据：\n\n${userPrompt}`;
    }

    const recent = room.messages
      .filter(m => m.senderType !== 'system')
      .slice(-8)
      .map(m => `${m.senderName}: ${String(m.text || '').slice(0, 450)}`)
      .join('\n');
    const taskSummary = room.tasks.length
      ? `\n当前任务板：\n${room.tasks.slice(-8).map(t => `- [${t.status}] ${t.title} (${t.assigneeLabel})`).join('\n')}`
      : '';
    let collabGuide = '';
    if (allowDelegate && peers.length) {
      collabGuide = `\n【分工与讨论协议】你可以直接拆解子任务或邀请同群队友一起讨论方案。请在回复末尾另起行按以下格式写明（每行一位队友），系统会自动建任务并立刻派发给队友并行执行：\n${peers.map(p => `@${p.label}: 具体子任务或需要讨论的问题`).join('\n')}\n`;
    } else if (peers.length && peerHop < MAX_PEER_HOPS) {
      collabGuide = `\n【队友协同讨论】如需向队友补充追问、交接接口或请对方复核，可在回复末尾另起行写「@队友名: 具体问题或建议」（可选；若你的部分已独立完成则无需 @ 队友）。\n`;
    }
    const peerHeader = fromPeerName ? `这是队友 ${fromPeerName} 发给你的讨论/交接请求：\n` : '';

    return `[蜂巢群「${room.title}」· 分工做模式 · 你的角色：${member.label} (${member.role}) · 同群队友：${peerNames || '无'}]\n` +
      cwdLine +
      askProtocol +
      freshTaskGuard +
      (task ? `你被指派了子任务「${task.title}」。\n` : '') +
      `近期群记录：\n${recent}${taskSummary}${collabGuide}\n${peerHeader}最新指令（首行先写结论，细节在后）：\n${userPrompt}`;
  }

  _maybeAutoFinalReview(room) {
    if (room.mode !== 'collaborate' || room.paused) return;
    if (!Array.isArray(room.tasks) || room.tasks.length < 1) return;
    if (!room.tasks.every(t => t.status === 'done')) return;
    if ((room.finalReviewedCount || 0) >= room.tasks.length) return;

    const leader = room.members.find(m => m.seatId === room.leaderSeatId) || room.members[0];
    if (!leader) return;
    room.finalReviewedCount = room.tasks.length;
    const now = Date.now();
    room.messages.push({
      id: `finrev-${now}-${randomUUID().slice(0, 4)}`,
      senderType: 'system',
      senderName: '蜂巢',
      text: `全部 ${room.tasks.length} 项分工任务已完成，正在由 ${leader.label} 自动进行整体复核与收尾总结…`,
      createdAt: now,
    });
    room.updatedAt = now;
    this.save();

    const summaryLines = room.tasks.map((t, i) =>
      `${i + 1}. [${t.assigneeLabel}] ${t.title}\n   结果：${(t.result || '已完成').slice(0, 600)}${t.madeFiles?.length ? `\n   改动文件：${t.madeFiles.join(', ')}` : ''}`,
    );
    const reviewPrompt = [
      '所有分工子任务已经全部完成，以下是各成员的交付汇总：',
      '',
      ...summaryLines,
      '',
      '请检查各部分结果是否一致、有无遗漏或冲突，最后输出一份清晰的「全部完成 · 复核总结」。',
    ].join('\n');

    this._dispatchToSeat(room, leader, reviewPrompt, null, { isFinalReview: true });
  }

  _maybeAutoSynthesize(room, roundId, member, replyText) {
    if (!roundId) return;
    const round = room.activeEachRound;
    if (!round || round.id !== roundId) return;
    round.pendingSeatIds = (round.pendingSeatIds || []).filter(id => id !== member.seatId);
    if (replyText) {
      if (!Array.isArray(round.replies)) round.replies = [];
      round.replies.push({ label: member.label, agentId: member.agentId, text: replyText.slice(0, 3500) });
    }
    this.save();
    if (round.pendingSeatIds.length > 0) return;

    room.activeEachRound = null;
    this.save();
    if (!round.replies || !round.replies.length || room.paused) return;

    // If only 1 member succeeded (others errored), surface that answer cleanly into the room chat.
    if (round.replies.length === 1) {
      const only = round.replies[0];
      const now = Date.now();
      room.messages.push({
        id: `each-only-${now}-${randomUUID().slice(0, 4)}`,
        senderType: 'agent',
        senderName: `${only.label} · 独立结论`,
        agentId: only.agentId || '',
        text: only.text.slice(0, 8000),
        createdAt: now,
      });
      if (room.messages.length > MAX_MESSAGES) room.messages = room.messages.slice(-MAX_MESSAGES);
      room.updatedAt = now;
      this.save();
      return;
    }

    const leader = room.members.find(m => m.seatId === room.leaderSeatId) || room.members[0];
    if (!leader) return;
    const now = Date.now();
    room.messages.push({
      id: `synth-sys-${now}-${randomUUID().slice(0, 4)}`,
      senderType: 'system',
      senderName: '蜂巢',
      text: `全员已完成独立作答（${round.replies.length} 份结果已存入看板），正在由 ${leader.label} 汇总并输出统一结论…`,
      createdAt: now,
    });
    room.updatedAt = now;
    this.save();

    const bundle = [
      `原始问题：${round.prompt}`,
      '',
      ...round.replies.map((r, i) => `### 成员 ${i + 1}：${r.label}\n${r.text}`),
      '',
      '请对比各位成员的独立结论，指出共识与分歧，吸收最优部分，直接输出一份清晰、可执行的最终合成结论。',
    ].join('\n');

    this._dispatchToSeat(room, leader, bundle, null, { isSynthesis: true });
  }

  _drainSeatQueue(room, member) {
    if (room.paused) return;
    const key = this._seatKey(room.id, member.seatId);
    const queue = this.seatQueues.get(key);
    if (!queue || !queue.length) {
      member.queuedCount = 0;
      return;
    }
    const next = queue.shift();
    if (!queue.length) this.seatQueues.delete(key);
    member.queuedCount = queue.length;
    if (next) {
      this._runSeatTurn(room, member, next.userPrompt, next.task, next.opts);
    }
  }

  _dispatchToSeat(room, member, userPrompt, task, opts = {}) {
    if (this._isSeatBusy(room.id, member.seatId)) {
      const key = this._seatKey(room.id, member.seatId);
      const queue = this.seatQueues.get(key) || [];
      if (queue.length < MAX_SEAT_QUEUE) {
        queue.push({ userPrompt, task, opts });
        this.seatQueues.set(key, queue);
        member.queuedCount = queue.length;
      }
      return;
    }
    this._runSeatTurn(room, member, userPrompt, task, opts);
  }

  _runSeatTurn(room, member, userPrompt, task, opts = {}) {
    const {
      allowDelegate = false,
      roundId = '',
      isSynthesis = false,
      isFinalReview = false,
      overridePermissionMode = '',
      fromPeerName = '',
      peerHop = 0,
      attachments = [],
    } = opts;
    const turnAttachments = Array.isArray(attachments) ? attachments : [];
    const effectivePermission = overridePermissionMode || member.permissionMode || 'default';
    const ctrl = this._registerController(room.id, member.seatId);

    member.status = 'working';
    member.doing = isFinalReview
      ? '正在复核全部任务…'
      : isSynthesis
        ? '正在合成全员结论…'
        : fromPeerName
          ? `回应 ${fromPeerName} 的讨论…`
          : task
            ? `执行任务：${task.title}`
            : '在想…';
    member.liveText = '';
    delete member.lastError;
    const fullPrompt = this._buildPrompt(room, member, userPrompt, task, {
      allowDelegate,
      isSynthesis,
      isFinalReview,
      fromPeerName,
      peerHop,
    });

    void (async () => {
      try {
        let replyText = '';
        let fileChanges = [];
        let timedOut = false;
        // Only use the Codex Desktop pipe when no stricter CLI sandbox override (plan/ask) is requested;
        // desktop.send() cannot enforce per-room read-only/on-request flags, whereas codex exec resume can via -c.
        const requiresCliSandbox = effectivePermission === 'plan' || effectivePermission === 'ask';
        const useCodexDesktop =
          member.agentId === 'codex' &&
          Boolean(member.sessionId) &&
          member.sessionSource !== 'cli' &&
          !requiresCliSandbox &&
          !member.reasoningEffort &&
          !member.workspaceCwd &&
          turnAttachments.length === 0;

        let usedDesktopPipe = false;
        const seatKey = this._seatKey(room.id, member.seatId);
        if (useCodexDesktop && this.desktop) {
          const marker = `[hive-task:${room.id}-${randomUUID().slice(0, 8)}]`;
          try {
            await this.desktop.send(member.sessionId, `${marker}\n${fullPrompt}`, 'local');
            usedDesktopPipe = true;
            this.activeDesktopCodex.add(seatKey);
          } catch {
            // Codex desktop pipe may be offline/restarted; fall through to codex exec resume CLI.
            usedDesktopPipe = false;
          }
          if (usedDesktopPipe) {
            try {
              const pollTimeoutMs = Number(this.agentOpts.codexDesktopPollTimeoutMs) > 0
                ? Number(this.agentOpts.codexDesktopPollTimeoutMs)
                : 240_000;
              const pollIntervalMs = Number(this.agentOpts.codexDesktopPollIntervalMs) > 0
                ? Number(this.agentOpts.codexDesktopPollIntervalMs)
                : 2500;
              const deadline = Date.now() + pollTimeoutMs;
              while (Date.now() < deadline) {
                if (ctrl.signal.aborted) throw Object.assign(new Error('已中止当前任务'), { aborted: true });
                await new Promise(r => setTimeout(r, pollIntervalMs));
                if (ctrl.signal.aborted) throw Object.assign(new Error('已中止当前任务'), { aborted: true });
                const raw = await this.desktop.read(member.sessionId, 'local', 6);
                const obs = observation(raw, member.sessionId, marker);
                const items = obs.items || [];
                const mIdx = items.findIndex(i => i.type === 'userMessage' && typeof i.text === 'string' && i.text.includes(marker));
                if (mIdx >= 0) {
                  const after = [];
                  for (const it of items.slice(mIdx + 1)) {
                    if (it.type === 'userMessage') break;
                    after.push(it);
                  }
                  const latestProgress = [...after].reverse().find(i => i.text && i.type === 'agentMessage');
                  if (latestProgress?.text) {
                    member.doing = `刚才：${String(latestProgress.text).replace(/\s+/g, ' ').slice(0, 48)}`;
                    member.liveText = String(latestProgress.text).slice(-2400);
                  }
                  const ans = [...after].reverse().find(i => i.type === 'agentMessage' && i.phase === 'final_answer' && i.text)
                    || [...after].reverse().find(i => i.type === 'agentMessage' && i.text);
                  if (obs.turnStatus === 'completed' || obs.turnStatus === 'failed' || (ans && obs.turnStatus !== 'inProgress')) {
                    replyText = ans?.text || '（Codex 已完成当前轮次，未返回正文）';
                    const rich = extractRichMessages(raw, { limit: 12, includeUser: true });
                    fileChanges = (rich.fileChanges || []).slice(0, 12);
                    break;
                  }
                }
              }
              if (!replyText) {
                timedOut = true;
                replyText = '（任务已送达电脑 Codex，仍在后台执行中，可点击该成员进入原会话查看实时进展）';
              }
            } finally {
              this.activeDesktopCodex.delete(seatKey);
            }
          }
        }
        const createMemberProgressHandler = () => {
          const progressLog = [];
          return ({ lastLine, preview } = {}) => {
            if (ctrl.signal.aborted) return;
            const rawLine = lastLine ? String(lastLine).trim() : '';
            const cleanLine = rawLine && !rawLine.startsWith('{') ? rawLine.slice(0, 140) : '';
            if (cleanLine) {
              member.doing = cleanLine.slice(0, 72);
              if (progressLog[progressLog.length - 1] !== cleanLine) {
                progressLog.push(cleanLine);
                if (progressLog.length > 12) progressLog.shift();
              }
            }
            const rawPreview = preview ? String(preview).trim() : '';
            const cleanPreview = rawPreview && !rawPreview.startsWith('{') ? rawPreview : '';
            if (cleanPreview) {
              member.liveText = cleanPreview.slice(-2400);
            } else if (progressLog.length > 0 && (!member.liveText || member.liveText.startsWith('• '))) {
              member.liveText = progressLog.map(line => `• ${line}`).join('\n').slice(-2400);
            }
          };
        };
        const handleMemberProgress = createMemberProgressHandler();
        if (!usedDesktopPipe) {
          const res = await sendAgentMessage(
            member.agentId,
            {
              threadId: member.sessionId || '__new__',
              prompt: fullPrompt,
              model: member.model || '',
              cwd: member.workspaceCwd || room.cwd || '',
              permissionMode: effectivePermission,
              ...(member.reasoningEffort ? { reasoningEffort: member.reasoningEffort } : {}),
              ...(turnAttachments.length ? { attachments: turnAttachments } : {}),
              signal: ctrl.signal,
              onProgress: handleMemberProgress,
            },
            this.agentOpts,
          );
          replyText = res.reply || '（已完成）';
          const resolvedSessionId = (typeof res.sessionId === 'string' && res.sessionId.trim())
            ? res.sessionId.trim()
            : (typeof res.conversationId === 'string' && res.conversationId.trim() ? res.conversationId.trim() : '');
          if (resolvedSessionId) {
            member.sessionId = resolvedSessionId;
            member.sessionSource = 'cli';
            if (!member.sessionTitle) member.sessionTitle = room.title;
          }
          if (member.sessionId && member.agentId !== 'codex') {
            try {
              const updated = readAgentMessages(member.agentId, member.sessionId, this.agentOpts);
              fileChanges = (updated.fileChanges || []).slice(0, 12);
            } catch {
              // Optional diff read.
            }
          } else if (member.sessionId && member.agentId === 'codex' && this.desktop) {
            try {
              const raw = await this.desktop.read(member.sessionId, 'local', 6);
              const rich = extractRichMessages(raw, { limit: 12, includeUser: true });
              fileChanges = (rich.fileChanges || []).slice(0, 12);
            } catch {
              // Optional diff read for CLI-started Codex session.
            }
          }
        }

        // Guard against stale/polluted resumed sessions (e.g. a thread previously told "请只回复 OK")
        // returning a bare "OK" to a substantive Hive task: retry once in a clean fresh session.
        const looksLikeDegenerateOk =
          !timedOut &&
          Boolean(member.sessionId) &&
          String(userPrompt || '').trim().length >= 16 &&
          !/只回复\s*ok|reply\s+only\s+ok|just\s+reply\s+ok/i.test(String(userPrompt || '')) &&
          /^(?:ok|okay|好的|收到|明白)[\s.!。！]*$/i.test(String(replyText || '').trim());
        if (looksLikeDegenerateOk && !ctrl.signal.aborted && !room.paused) {
          member.doing = '旧会话受历史口令影响仅回复 OK，正在切到干净会话重新执行…';
          member.liveText = '';
          this.save();
          const retryRes = await sendAgentMessage(
            member.agentId,
            {
              threadId: '__new__',
              prompt: fullPrompt,
              model: member.model || '',
              cwd: member.workspaceCwd || room.cwd || '',
              permissionMode: effectivePermission,
              ...(member.reasoningEffort ? { reasoningEffort: member.reasoningEffort } : {}),
              ...(turnAttachments.length ? { attachments: turnAttachments } : {}),
              signal: ctrl.signal,
              onProgress: createMemberProgressHandler(),
            },
            this.agentOpts,
          );
          if (retryRes && typeof retryRes.reply === 'string' && retryRes.reply.trim()) {
            replyText = retryRes.reply;
          }
          const freshSid = (typeof retryRes?.sessionId === 'string' && retryRes.sessionId.trim())
            ? retryRes.sessionId.trim()
            : (typeof retryRes?.conversationId === 'string' && retryRes.conversationId.trim() ? retryRes.conversationId.trim() : '');
          if (freshSid) {
            member.sessionId = freshSid;
            member.sessionSource = 'cli';
            if (!member.sessionTitle) member.sessionTitle = room.title;
          }
        }

        this._clearController(room.id, member.seatId, ctrl);
        if (ctrl.signal.aborted || room.paused) return;

        const now = Date.now();
        const detectedAsk = timedOut ? null : detectPendingAsk(replyText, false, effectivePermission);
        if (timedOut) {
          member.status = 'idle';
          member.doing = '后台执行中（可进原会话查看）';
          member.liveText = '';
        } else if (detectedAsk) {
          member.status = 'waiting';
          member.doing = '等你决定';
          member.liveText = '';
          room.pendingAsks.push({
            id: `ask-${now}-${randomUUID().slice(0, 5)}`,
            seatId: member.seatId,
            agentId: member.agentId,
            agentLabel: member.label,
            kind: detectedAsk.kind,
            title: detectedAsk.title,
            detail: detectedAsk.detail,
            taskId: task?.id || '',
            resumePrompt: userPrompt,
            createdAt: now,
          });
        } else {
          member.status = 'done';
          member.doing = '';
          member.liveText = '';
        }

        const isBlindEachTurn = Boolean(roundId) && !isSynthesis && !isFinalReview && !timedOut && !detectedAsk;
        if (task) {
          if (timedOut) {
            task.status = 'doing';
            task.result = '仍在电脑 Codex 后台执行中，暂未返回最终结果。';
            task.updatedAt = now;
          } else if (!detectedAsk) {
            task.status = 'done';
            task.result = replyText.slice(0, 4000);
            task.madeFiles = fileChanges.map(f => f.path).filter(Boolean).slice(0, 12);
            task.finishedAt = now;
            task.updatedAt = now;
          }
        }
        if (isBlindEachTurn) {
          // Match dsh-go's each:true design: write each member's independent result only to its board task,
          // keep members blind to each other until all finish, and let the leader post one unified synthesis.
          room.messages.push({
            id: `each-done-${now}-${randomUUID().slice(0, 5)}`,
            senderType: 'system',
            senderSeatId: member.seatId,
            senderName: '蜂巢',
            agentId: member.agentId,
            text: `${member.label} 已完成独立分析（结论已写入看板，全员完成后自动合成）`,
            createdAt: now,
          });
        } else {
          room.messages.push({
            id: `reply-${now}-${randomUUID().slice(0, 6)}`,
            senderType: timedOut ? 'system' : 'agent',
            senderSeatId: member.seatId,
            senderName: isFinalReview
              ? `${member.label} · 复核总结`
              : isSynthesis
                ? `${member.label} · 合成结论`
                : fromPeerName
                  ? `${member.label} · 回应 ${fromPeerName}`
                  : member.label,
            ...(fromPeerName ? { replyToName: fromPeerName } : {}),
            agentId: member.agentId,
            text: replyText.slice(0, 8000),
            ...(fileChanges.length ? { fileChanges } : {}),
            createdAt: now,
          });
        }
        if (room.messages.length > MAX_MESSAGES) room.messages = room.messages.slice(-MAX_MESSAGES);
        room.updatedAt = now;
        this.save();

        if (!timedOut && !detectedAsk && !isFinalReview && !isSynthesis) {
          const delegations = parseDelegations(replyText, room, member.seatId);
          if (allowDelegate && delegations.length) {
            const delNow = Date.now();
            room.messages.push({
              id: `del-sys-${delNow}-${randomUUID().slice(0, 4)}`,
              senderType: 'system',
              senderName: '蜂巢',
              text: `已按 ${member.label} 的拆解方案自动派发 ${delegations.length} 项子任务：${delegations.map(d => `@${d.member.label}`).join('、')}`,
              createdAt: delNow,
            });
            for (const item of delegations) {
              this.addTask(room.id, {
                title: item.title,
                details: item.details,
                assigneeSeatId: item.member.seatId,
                silentSystem: true,
              });
            }
          } else if (
            !allowDelegate &&
            room.mode === 'collaborate' &&
            peerHop < MAX_PEER_HOPS &&
            delegations.length
          ) {
            const nextHop = peerHop + 1;
            for (const item of delegations.slice(0, 2)) {
              this._dispatchToSeat(room, item.member, item.details, null, {
                allowDelegate: false,
                fromPeerName: member.label,
                peerHop: nextHop,
              });
            }
          }
        }

        if (task && !timedOut && !detectedAsk) {
          this._maybeAutoFinalReview(room);
        }

        if (roundId) {
          // Always settle the member in pendingSeatIds (passing empty text on timeout) so synthesis never deadlocks.
          this._maybeAutoSynthesize(room, roundId, member, timedOut ? '' : replyText);
        }

        this._drainSeatQueue(room, member);
      } catch (err) {
        this._clearController(room.id, member.seatId, ctrl);
        if (err?.aborted || ctrl.signal.aborted) {
          member.status = 'idle';
          member.doing = '';
          member.liveText = '';
          return;
        }
        const now = Date.now();
        const msg = err instanceof Error ? err.message : '执行失败';
        const detectedAsk = detectPendingAsk(msg, true, effectivePermission);
        if (detectedAsk) {
          member.status = 'waiting';
          member.doing = '等你决定';
          member.liveText = '';
          room.pendingAsks.push({
            id: `ask-${now}-${randomUUID().slice(0, 5)}`,
            seatId: member.seatId,
            agentId: member.agentId,
            agentLabel: member.label,
            kind: detectedAsk.kind,
            title: detectedAsk.title,
            detail: detectedAsk.detail,
            taskId: task?.id || '',
            resumePrompt: userPrompt,
            createdAt: now,
          });
          room.messages.push({
            id: `asksys-${now}-${randomUUID().slice(0, 4)}`,
            senderType: 'system',
            senderName: '蜂巢',
            text: `${member.label} 正在等你决定：${detectedAsk.title}`,
            createdAt: now,
          });
          room.updatedAt = now;
          this.save();
          return;
        }

        const isSlowTimeout = Boolean(err?.timedOut || err?.ambiguous || /timed out|超时/i.test(msg));
        member.status = isSlowTimeout ? 'idle' : 'error';
        member.doing = isSlowTimeout ? '响应较慢已超时（可进原会话核对）' : '';
        member.liveText = '';
        member.lastError = msg.slice(0, 240);
        if (task) {
          task.status = isSlowTimeout ? 'doing' : 'failed';
          task.result = msg.slice(0, 400);
          task.updatedAt = now;
        }
        room.messages.push({
          id: `${isSlowTimeout ? 'timeout' : 'err'}-${now}-${randomUUID().slice(0, 6)}`,
          senderType: 'system',
          senderSeatId: member.seatId,
          senderName: member.label,
          agentId: member.agentId,
          text: isSlowTimeout
            ? `${member.label} 响应较慢已超时：${msg.slice(0, 260)}`
            : `${member.label} 执行遇到问题：${msg.slice(0, 260)}`,
          createdAt: now,
        });
        room.updatedAt = now;
        this.save();
        if (roundId) {
          this._maybeAutoSynthesize(room, roundId, member, '');
        }
        this._drainSeatQueue(room, member);
      }
    })();
  }
}

module.exports = { HiveRoomStore, matchMentionedMembers, parseDelegations, detectPendingAsk };
