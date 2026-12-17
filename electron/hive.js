'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const MAX_RESPONSE = 1024 * 1024;
const THREAD_ID = /^[a-zA-Z0-9_-]{1,160}$/;
const MAX_PROMPT = 8000;
const MAX_TEXT = 20000;
const TERMINAL = new Set(['completed', 'failed', 'interrupted', 'cancelled']);

function safeName(value, fallback) {
  const name = typeof value === 'string' ? value.trim() : '';
  return name && name.length <= 80 && !/[\x00-\x1f]/.test(name) ? name : fallback;
}

function normalizeEndpoint(value) {
  let url;
  try {
    url = new URL(value || 'http://127.0.0.1:8770');
  } catch {
    throw new Error('Enter the local companion address or a Tailscale HTTPS address.');
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('The companion address cannot include credentials, paths, or query parameters.');
  }
  const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  const tailnet = url.protocol === 'https:' && url.hostname.toLowerCase().endsWith('.ts.net');
  if (!local && !tailnet) {
    throw new Error('Use local HTTP or HTTPS on a *.ts.net Tailscale hostname.');
  }
  return url.origin;
}

function validateToken(token) {
  const value = typeof token === 'string' ? token.trim() : '';
  if (value.length < 32 || value.length > 512 || /\s/.test(value)) {
    throw new Error('The companion token must contain 32–512 non-space characters.');
  }
  return value;
}

function atomicWrite(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = path.join(path.dirname(file), `hive-${randomUUID()}.tmp`);
  const descriptor = fs.openSync(temporary, 'wx', 0o600);
  try {
    fs.writeFileSync(descriptor, JSON.stringify(value, null, 2));
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
  fs.renameSync(temporary, file);
}

class HiveStore {
  constructor(directory) {
    this.directory = directory;
    this.configFile = path.join(directory, 'connection.json');
    this.roomsFile = path.join(directory, 'rooms.json');
  }

  endpoint() {
    try {
      const value = JSON.parse(fs.readFileSync(this.configFile, 'utf8'));
      return normalizeEndpoint(value.endpoint);
    } catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
      throw error;
    }
  }

  saveEndpoint(value) {
    const endpoint = normalizeEndpoint(value);
    atomicWrite(this.configFile, { endpoint });
    return endpoint;
  }

  clearEndpoint() {
    try { fs.unlinkSync(this.configFile); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }

  rooms() {
    try {
      const rows = JSON.parse(fs.readFileSync(this.roomsFile, 'utf8'));
      return Array.isArray(rows) ? rows.filter((row) => row && typeof row.id === 'string') : [];
    } catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError) return [];
      throw error;
    }
  }

  writeRooms(rows) {
    atomicWrite(this.roomsFile, rows.slice(-100));
  }
}

function boundedText(value, maximum = MAX_TEXT) {
  return typeof value === 'string' ? value.slice(0, maximum) : '';
}

function markedAnswer(entries, marker) {
  const markerIndex = entries.findIndex((entry) => entry?.type === 'userMessage' &&
    typeof entry.text === 'string' && entry.text.includes(marker));
  if (markerIndex < 0) return { delivered: false, latest: null };
  const taskItems = [];
  for (const entry of entries.slice(markerIndex + 1)) {
    if (entry?.type === 'userMessage') break;
    taskItems.push(entry);
  }
  const answer = [...taskItems].reverse().find((entry) => entry?.type === 'agentMessage' &&
    entry.phase === 'final_answer' && typeof entry.text === 'string') ||
    [...taskItems].reverse().find((entry) => entry?.type === 'agentMessage' && typeof entry.text === 'string');
  return { delivered: true, latest: answer ? boundedText(answer.text) : null };
}

function createHive({ directory, tokenStore, fetchImpl = globalThis.fetch, now = Date.now }) {
  if (!tokenStore || typeof tokenStore.get !== 'function' || typeof tokenStore.set !== 'function' || typeof tokenStore.delete !== 'function') {
    throw new Error('A secure Codex companion credential store is required.');
  }
  const store = new HiveStore(directory);
  const configured = () => {
    const endpoint = store.endpoint();
    if (!endpoint) throw new Error('Connect the Codex companion to use Hive.');
    const token = validateToken(tokenStore.get());
    return { endpoint, token };
  };

  async function companion(method, pathname, body) {
    const config = configured();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetchImpl(`${config.endpoint}${pathname}`, {
        method,
        headers: { Authorization: `Bearer ${config.token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'error',
        signal: controller.signal,
      });
      const length = Number(response.headers?.get?.('content-length'));
      if (Number.isFinite(length) && length > MAX_RESPONSE) throw new Error('The Codex companion response was too large.');
      if (response.body?.getReader) {
        const reader = response.body.getReader();
        const chunks = [];
        let size = 0;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > MAX_RESPONSE) {
              await reader.cancel();
              throw new Error('The Codex companion response was too large.');
            }
            chunks.push(value);
          }
        } finally {
          reader.releaseLock();
        }
        const raw = new TextDecoder().decode(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))));
        return parseResponse(response, raw);
      }
      const raw = await response.text();
      if (Buffer.byteLength(raw) > MAX_RESPONSE) throw new Error('The Codex companion response was too large.');
      return parseResponse(response, raw);
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('The Codex companion did not answer in time. Check task delivery before retrying.');
      if (error instanceof TypeError) throw new Error('Cannot reach the Codex companion. Check that it is running and that Tailscale is connected.');
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  function parseResponse(response, raw) {
    let result;
    try { result = raw ? JSON.parse(raw) : {}; } catch { throw new Error('The Codex companion returned an unreadable response.'); }
    if (!response.ok) {
      const message = result?.error?.message;
      throw new Error(typeof message === 'string' ? message.slice(0, 300) : `The Codex companion refused the request (${response.status}).`);
    }
    return result;
  }

  async function connect(value) {
    const supplied = typeof value?.token === 'string' ? value.token.trim() : '';
    const token = supplied ? validateToken(supplied) : validateToken(tokenStore.get());
    const endpoint = normalizeEndpoint(value?.endpoint);
    if (supplied && tokenStore.set(token) !== true) throw new Error('The companion token could not be stored in the system keychain.');
    store.saveEndpoint(endpoint);
    try {
      const status = await companion('GET', '/status');
      return { ok: true, connected: true, endpoint, state: status.state || 'connected' };
    } catch (error) {
      return { ok: false, endpoint, error: boundedText(error.message, 300) };
    }
  }

  async function readStatus() {
    const endpoint = store.endpoint();
    if (!endpoint) return { ok: true, connected: false, state: 'not_configured' };
    if (!tokenStore.get()) return { ok: true, connected: false, state: 'credential_missing', credentialStored: false, endpoint };
    const response = await companion('GET', '/status');
    return { ok: true, connected: true, credentialStored: true, endpoint, companion: { state: response.state || 'connected' } };
  }

  async function listThreads(cursor) {
    if (cursor !== undefined && (typeof cursor !== 'string' || !cursor || cursor.length > 16000)) {
      throw new Error('The Codex history cursor is invalid.');
    }
    const result = cursor
      ? await companion('POST', '/threads', { cursor })
      : await companion('GET', '/threads');
    const threads = Array.isArray(result.threads) ? result.threads.slice(0, 100).flatMap((thread) => {
      if (!thread || typeof thread.id !== 'string' || !THREAD_ID.test(thread.id)) return [];
      return [{ id: thread.id, title: safeName(thread.title, thread.id), updatedAt: Number(thread.updatedAt) || 0,
        status: safeName(thread.status?.type, typeof thread.status === 'string' ? thread.status : 'unknown'),
        cwd: boundedText(thread.cwd, 300), projectId: boundedText(thread.projectId, 160) }];
    }) : [];
    return { ok: true, threads, nextCursor: typeof result.nextCursor === 'string' ? result.nextCursor.slice(0, 16000) : null };
  }

  async function createRoom(value) {
    const name = safeName(value?.name, 'Codex task');
    const threadId = typeof value?.threadId === 'string' ? value.threadId : '';
    const goal = typeof value?.goal === 'string' ? value.goal.trim() : '';
    if (!THREAD_ID.test(threadId) || !goal || goal.length > MAX_PROMPT) throw new Error('Choose a Codex chat and enter a task of up to 8,000 characters.');
    const thread = await companion('POST', '/read', { threadId });
    if (!thread.observed || thread.observed.threadId !== threadId) throw new Error('Codex did not confirm the selected chat.');
    const existing = store.rooms();
    const timestamp = now();
    const item = { id: randomUUID(), name, agent: 'codex', threadId, threadTitle: safeName(thread.observed.title, threadId), goal,
      status: 'sending', createdAt: timestamp, updatedAt: timestamp, latest: null, delivery: 'pending' };
    store.writeRooms([...existing, item]);
    const marker = `[hive-task:${item.id}]`;
    try {
      const sent = await companion('POST', '/send', { threadId, prompt: `${marker}\n${goal}` });
      const rows = store.rooms();
      const current = rows.find((row) => row.id === item.id);
      current.delivery = sent.status === 'sent' ? 'sent' : 'unknown';
      current.status = current.delivery === 'sent' ? 'running' : 'delivery_unknown';
      current.updatedAt = now();
      store.writeRooms(rows);
      return { ok: true, room: current, deliveryUnknown: current.delivery === 'unknown' };
    } catch (error) {
      const rows = store.rooms();
      const current = rows.find((row) => row.id === item.id);
      if (current) { current.delivery = 'unknown'; current.status = 'delivery_unknown'; current.error = boundedText(error.message, 300); current.updatedAt = now(); }
      store.writeRooms(rows);
      return { ok: false, room: current || item, error: boundedText(error.message, 300), deliveryUnknown: true };
    }
  }

  async function refreshRoom(id) {
    if (typeof id !== 'string') throw new Error('Choose a Hive task.');
    const rows = store.rooms();
    const room = rows.find((row) => row.id === id);
    if (!room) throw new Error('That Hive task is no longer available.');
    const marker = `[hive-task:${room.id}]`;
    const result = await companion('POST', '/read', { threadId: room.threadId, marker });
    const observed = result.observed || {};
    const entries = Array.isArray(observed.items) ? observed.items : [];
    const task = markedAnswer(entries, marker);
    if (!task.delivered) {
      room.status = 'delivery_unknown';
      room.delivery = 'unknown';
    } else {
      room.latest = task.latest;
      const turnStatus = observed.turnStatus;
      if (turnStatus === 'completed') room.status = 'completed';
      else if (TERMINAL.has(turnStatus)) room.status = turnStatus;
      else if (observed.attention) room.status = 'needs_attention';
      else room.status = room.delivery === 'sent' ? 'running' : 'delivery_unknown';
    }
    room.updatedAt = now();
    delete room.error;
    store.writeRooms(rows);
    return { ok: true, room, observed: { turnStatus: safeName(observed.turnStatus, 'unknown'), attention: Boolean(observed.attention) } };
  }

  return {
    connect,
    disconnect() { store.clearEndpoint(); tokenStore.delete(); return { ok: true }; },
    async status() {
      try { return await readStatus(); }
      catch (error) { return { ok: false, connected: false, state: 'unavailable', error: boundedText(error.message, 300) }; }
    },
    listThreads,
    rooms() { return { ok: true, rooms: store.rooms().sort((left, right) => right.updatedAt - left.updatedAt) }; },
    createRoom,
    refreshRoom,
  };
}

module.exports = { createHive, HiveStore, normalizeEndpoint, validateToken, markedAnswer };
