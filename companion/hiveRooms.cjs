'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { extractRichMessages } = require('./messages.cjs');
const { observation } = require('./supervisor.cjs');
const { readAgentMessages, sendAgentMessage } = require('./localAgents.cjs');

const ROOM_ID = /^[a-zA-Z0-9_-]{1,120}$/;
const SEAT_AGENTS = new Set(['codex', 'claude', 'dsh', 'antigravity']);
const MAX_ROOMS = 40;
const MAX_MESSAGES = 120;
const MAX_TASKS = 60;

class HiveRoomStore {
  constructor({ directory, desktop, agentOpts = {} } = {}) {
    this.file = directory ? path.join(directory, 'hive-rooms.json') : null;
    this.desktop = desktop;
    this.agentOpts = agentOpts;
    this.rooms = this.load();
  }

  load() {
    if (!this.file || !fs.existsSync(this.file)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return Array.isArray(parsed) ? parsed.filter(r => r && typeof r.id === 'string') : [];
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

  list() {
    return [...this.rooms]
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .map(r => ({
        id: r.id,
        title: r.title,
        mode: r.mode,
        members: r.members,
        taskCount: (r.tasks || []).length,
        doneTaskCount: (r.tasks || []).filter(t => t.status === 'done').length,
        messageCount: (r.messages || []).length,
        lastMessage: (r.messages || []).at(-1)?.text?.slice(0, 120) || '',
        updatedAt: r.updatedAt,
        createdAt: r.createdAt,
      }));
  }

  get(roomId) {
    if (typeof roomId !== 'string' || !ROOM_ID.test(roomId)) {
      throw Object.assign(new Error('Invalid Hive room id.'), { status: 400 });
    }
    const room = this.rooms.find(r => r.id === roomId);
    if (!room) throw Object.assign(new Error('Hive room not found.'), { status: 404 });
    return structuredClone(room);
  }

  delete(roomId) {
    if (typeof roomId !== 'string' || !ROOM_ID.test(roomId)) {
      throw Object.assign(new Error('Invalid Hive room id.'), { status: 400 });
    }
    const before = this.rooms.length;
    this.rooms = this.rooms.filter(r => r.id !== roomId);
    if (this.rooms.length !== before) this.save();
    return { deleted: this.rooms.length !== before };
  }

  create({ title, mode = 'collaborate', members, goal = '' } = {}) {
    const cleanTitle = typeof title === 'string' ? title.trim().slice(0, 80) : '';
    if (!cleanTitle) throw Object.assign(new Error('Enter a Hive room title.'), { status: 400 });
    const cleanMode = mode === 'each' ? 'each' : 'collaborate';
    if (!Array.isArray(members) || members.length < 2 || members.length > 8) {
      throw Object.assign(new Error('Choose 2 to 8 computer agents for a Hive room.'), { status: 400 });
    }
    const builtMembers = members.map((m, idx) => {
      if (!m || typeof m !== 'object' || !SEAT_AGENTS.has(m.agentId)) {
        throw Object.assign(new Error('Each Hive room member must be a supported desktop agent.'), { status: 400 });
      }
      if (m.agentId === 'codex' && (!m.sessionId || typeof m.sessionId !== 'string')) {
        throw Object.assign(new Error('Select an existing Codex chat for each Codex member.'), { status: 400 });
      }
      const baseName = m.agentId === 'codex' ? 'Codex'
        : m.agentId === 'claude' ? 'Claude'
          : m.agentId === 'dsh' ? 'DSH' : '反重力';
      const label = (typeof m.label === 'string' && m.label.trim())
        ? m.label.trim().slice(0, 40)
        : (m.sessionTitle ? `${baseName} · ${String(m.sessionTitle).slice(0, 18)}` : `${baseName} #${idx + 1}`);
      return {
        seatId: `seat-${idx + 1}-${randomUUID().slice(0, 6)}`,
        agentId: m.agentId,
        label,
        sessionId: typeof m.sessionId === 'string' ? m.sessionId.trim() : '',
        sessionTitle: typeof m.sessionTitle === 'string' ? m.sessionTitle.trim().slice(0, 120) : '',
        model: typeof m.model === 'string' ? m.model.trim().slice(0, 120) : '',
        role: typeof m.role === 'string' ? m.role.trim().slice(0, 80) : (idx === 0 && cleanMode === 'collaborate' ? '主责分工' : '协作执行'),
        status: 'idle',
        doing: '',
      };
    });

    const now = Date.now();
    const room = {
      id: `hive-${now.toString(36)}-${randomUUID().slice(0, 6)}`,
      title: cleanTitle,
      mode: cleanMode,
      members: builtMembers,
      tasks: [],
      messages: [{
        id: `sys-${now}`,
        senderType: 'system',
        senderName: '蜂巢',
        text: cleanMode === 'each'
          ? `已拉起「各答各的」蜂巢群（${builtMembers.map(m => m.label).join('、')}），发消息后每位成员独立作答。`
          : `已拉起「分工协作」蜂巢群（${builtMembers.map(m => m.label).join('、')}），可用 @成员 点名指派或在任务板分工。`,
        createdAt: now,
      }],
      createdAt: now,
      updatedAt: now,
    };

    this.rooms.push(room);
    if (this.rooms.length > MAX_ROOMS) this.rooms = this.rooms.slice(-MAX_ROOMS);
    this.save();

    const cleanGoal = typeof goal === 'string' ? goal.trim() : '';
    if (cleanGoal) {
      this.say(room.id, { text: cleanGoal });
    }
    return structuredClone(room);
  }

  say(roomId, { text, toSeatIds } = {}) {
    const room = this.rooms.find(r => r.id === roomId);
    if (!room) throw Object.assign(new Error('Hive room not found.'), { status: 404 });
    const cleanText = typeof text === 'string' ? text.trim() : '';
    if (!cleanText || cleanText.length > 6000) {
      throw Object.assign(new Error('Write a message up to 6,000 characters.'), { status: 400 });
    }

    // Resolve targeted seats: explicit toSeatIds -> @label mentions -> mode default
    let targets = [];
    if (Array.isArray(toSeatIds) && toSeatIds.length) {
      targets = room.members.filter(m => toSeatIds.includes(m.seatId));
    }
    if (!targets.length) {
      const mentioned = room.members.filter(m =>
        cleanText.includes(`@${m.label}`) || cleanText.toLowerCase().includes(`@${m.agentId}`),
      );
      if (mentioned.length) targets = mentioned;
    }
    if (!targets.length) {
      targets = room.mode === 'each' ? [...room.members] : [room.members[0]];
    }

    const now = Date.now();
    room.messages.push({
      id: `msg-${now}-${randomUUID().slice(0, 6)}`,
      senderType: 'user',
      senderName: '你',
      toSeatIds: targets.map(m => m.seatId),
      text: cleanText,
      createdAt: now,
    });
    if (room.messages.length > MAX_MESSAGES) room.messages = room.messages.slice(-MAX_MESSAGES);
    room.updatedAt = now;

    for (const member of targets) {
      this._dispatchToSeat(room, member, cleanText, null);
    }
    this.save();
    return structuredClone(room);
  }

  addTask(roomId, { title, details = '', assigneeSeatId } = {}) {
    const room = this.rooms.find(r => r.id === roomId);
    if (!room) throw Object.assign(new Error('Hive room not found.'), { status: 404 });
    const cleanTitle = typeof title === 'string' ? title.trim().slice(0, 160) : '';
    if (!cleanTitle) throw Object.assign(new Error('Enter a task title.'), { status: 400 });
    const member = room.members.find(m => m.seatId === assigneeSeatId) || room.members[0];
    const now = Date.now();
    const task = {
      id: `task-${now.toString(36)}-${randomUUID().slice(0, 4)}`,
      title: cleanTitle,
      details: typeof details === 'string' ? details.trim().slice(0, 2000) : '',
      assigneeSeatId: member.seatId,
      assigneeLabel: member.label,
      status: 'doing',
      result: '',
      createdAt: now,
      updatedAt: now,
    };
    room.tasks.push(task);
    if (room.tasks.length > MAX_TASKS) room.tasks = room.tasks.slice(-MAX_TASKS);
    room.messages.push({
      id: `taskmsg-${now}-${randomUUID().slice(0, 5)}`,
      senderType: 'user',
      senderName: '你',
      toSeatIds: [member.seatId],
      text: `📋 分配任务给 @${member.label}：${cleanTitle}${task.details ? `\n${task.details}` : ''}`,
      createdAt: now,
    });
    room.updatedAt = now;
    const prompt = task.details ? `${cleanTitle}\n\n${task.details}` : cleanTitle;
    this._dispatchToSeat(room, member, prompt, task);
    this.save();
    return structuredClone(room);
  }

  _buildPrompt(room, member, userPrompt, task) {
    const peers = room.members.filter(m => m.seatId !== member.seatId).map(m => `${m.label}(${m.role})`).join('、');
    if (room.mode === 'each') {
      return `[蜂巢群「${room.title}」· 各答各的模式 · 你是 ${member.label}]\n请独立完成以下请求，首行先写结论：\n\n${userPrompt}`;
    }
    const recent = room.messages
      .filter(m => m.senderType !== 'system')
      .slice(-8)
      .map(m => `${m.senderName}: ${String(m.text || '').slice(0, 400)}`)
      .join('\n');
    const taskSummary = room.tasks.length
      ? `\n当前任务板：\n${room.tasks.slice(-8).map(t => `- [${t.status}] ${t.title} (${t.assigneeLabel})`).join('\n')}`
      : '';
    return `[蜂巢群「${room.title}」· 分工协作模式 · 你的角色：${member.label} (${member.role}) · 同群队友：${peers || '无'}]\n` +
      (task ? `你被指派了任务「${task.title}」。\n` : '') +
      `近期群记录：\n${recent}${taskSummary}\n\n最新指令（首行先写结论，细节在后）：\n${userPrompt}`;
  }

  _dispatchToSeat(room, member, userPrompt, task) {
    member.status = 'working';
    member.doing = task ? `执行任务：${task.title}` : '思考与执行中…';
    delete member.lastError;
    const fullPrompt = this._buildPrompt(room, member, userPrompt, task);

    void (async () => {
      try {
        let replyText = '';
        let fileChanges = [];
        if (member.agentId === 'codex') {
          if (!this.desktop) throw new Error('Codex desktop companion is unavailable.');
          const marker = `[hive-task:${room.id}-${randomUUID().slice(0, 8)}]`;
          await this.desktop.send(member.sessionId, `${marker}\n${fullPrompt}`, 'local');
          // Poll up to 90s for Codex to finish this marked turn
          const deadline = Date.now() + 90_000;
          while (Date.now() < deadline) {
            await new Promise(r => setTimeout(r, 3000));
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
          if (!replyText) replyText = '（任务已送达电脑 Codex，仍在后台执行中，可点击该成员进入原会话查看实时进展）';
        } else {
          const res = await sendAgentMessage(
            member.agentId,
            { threadId: member.sessionId || '__new__', prompt: fullPrompt, model: member.model || '' },
            this.agentOpts,
          );
          replyText = res.reply || '（已完成）';
          if (member.sessionId) {
            try {
              const updated = readAgentMessages(member.agentId, member.sessionId, this.agentOpts);
              fileChanges = (updated.fileChanges || []).slice(0, 12);
            } catch {
              // Optional diff read.
            }
          }
        }

        const now = Date.now();
        member.status = 'done';
        member.doing = '';
        if (task) {
          task.status = 'done';
          task.result = replyText.slice(0, 1500);
          task.updatedAt = now;
        }
        room.messages.push({
          id: `reply-${now}-${randomUUID().slice(0, 6)}`,
          senderType: 'agent',
          senderSeatId: member.seatId,
          senderName: member.label,
          agentId: member.agentId,
          text: replyText.slice(0, 8000),
          ...(fileChanges.length ? { fileChanges } : {}),
          createdAt: now,
        });
        if (room.messages.length > MAX_MESSAGES) room.messages = room.messages.slice(-MAX_MESSAGES);
        room.updatedAt = now;
        this.save();
      } catch (err) {
        const now = Date.now();
        const msg = err instanceof Error ? err.message : '执行失败';
        member.status = 'error';
        member.doing = '';
        member.lastError = msg.slice(0, 240);
        if (task) {
          task.status = 'failed';
          task.result = msg.slice(0, 400);
          task.updatedAt = now;
        }
        room.messages.push({
          id: `err-${now}-${randomUUID().slice(0, 6)}`,
          senderType: 'system',
          senderSeatId: member.seatId,
          senderName: member.label,
          agentId: member.agentId,
          text: `${member.label} 执行遇到问题：${msg.slice(0, 260)}`,
          createdAt: now,
        });
        room.updatedAt = now;
        this.save();
      }
    })();
  }
}

module.exports = { HiveRoomStore };
