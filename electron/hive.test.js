import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createHive, markedAnswer, normalizeEndpoint, validateToken } = require('./hive.js');

const TOKEN = 'a'.repeat(64);
const dirs = [];

function temporaryDirectory() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-hive-'));
  dirs.push(directory);
  return directory;
}

function response(value, status = 200) {
  const raw = JSON.stringify(value);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => name === 'content-length' ? String(Buffer.byteLength(raw)) : null },
    text: async () => raw,
  };
}

afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop(), { recursive: true, force: true });
});

describe('Hive companion boundary', () => {
  it('only accepts loopback HTTP or Tailscale HTTPS roots', () => {
    expect(normalizeEndpoint('http://127.0.0.1:8770')).toBe('http://127.0.0.1:8770');
    expect(normalizeEndpoint('https://codex.example.ts.net')).toBe('https://codex.example.ts.net');
    expect(() => normalizeEndpoint('https://codex.example.ts.net/path')).toThrow();
    expect(() => normalizeEndpoint('http://192.168.1.4:8770')).toThrow();
    expect(() => normalizeEndpoint('https://ts.net')).toThrow();
    expect(() => normalizeEndpoint('http://127.0.0.1:8770/?token=x')).toThrow();
  });

  it('does not write the companion token into connection.json', async () => {
    const directory = temporaryDirectory();
    const tokenStore = { value: '', get() { return this.value; }, set(value) { this.value = value; return true; }, delete() { this.value = ''; } };
    const fetchImpl = vi.fn(async () => response({ state: 'stopped' }));
    const hive = createHive({ directory, tokenStore, fetchImpl });
    await hive.connect({ endpoint: 'http://127.0.0.1:8770', token: TOKEN });
    const config = JSON.parse(fs.readFileSync(path.join(directory, 'connection.json'), 'utf8'));
    expect(config).toEqual({ endpoint: 'http://127.0.0.1:8770' });
    expect(JSON.stringify(config)).not.toContain(TOKEN);
    expect(tokenStore.value).toBe(TOKEN);
  });

  it('reuses the keychain token when changing endpoint', async () => {
    const directory = temporaryDirectory();
    const tokenStore = { value: TOKEN, get() { return this.value; }, set: vi.fn(() => true), delete() {} };
    const fetchImpl = vi.fn(async () => response({ state: 'stopped' }));
    const hive = createHive({ directory, tokenStore, fetchImpl });
    const result = await hive.connect({ endpoint: 'http://127.0.0.1:8770', token: '' });
    expect(result.ok).toBe(true);
    expect(tokenStore.set).not.toHaveBeenCalled();
  });

  it('treats ambiguous delivery and timeout as unknown without retrying', async () => {
    const directory = temporaryDirectory();
    const tokenStore = { value: TOKEN, get() { return this.value; }, set() { return true; }, delete() {} };
    const fetchImpl = vi.fn(async (_url, options) => {
      if (options.method === 'GET') return response({ state: 'stopped' });
      if (options.method === 'POST' && _url.endsWith('/read')) return response({ observed: { threadId: 'thread-1', title: 'Chat', turnStatus: 'empty', items: [] } });
      return response({ status: 'ambiguous' });
    });
    const hive = createHive({ directory, tokenStore, fetchImpl, now: () => 123 });
    await hive.connect({ endpoint: 'http://127.0.0.1:8770', token: TOKEN });
    const result = await hive.createRoom({ threadId: 'thread-1', goal: 'Do one thing' });
    expect(result.ok).toBe(true);
    expect(result.deliveryUnknown).toBe(true);
    expect(result.room.status).toBe('delivery_unknown');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    const refreshed = await hive.refreshRoom(result.room.id);
    expect(refreshed.room.status).toBe('delivery_unknown');
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('recognizes a completed marked task and bounds stored output', async () => {
    const directory = temporaryDirectory();
    const tokenStore = { value: TOKEN, get() { return this.value; }, set() { return true; }, delete() {} };
    let readCount = 0;
    const fetchImpl = vi.fn(async (_url, options) => {
      if (options.method === 'GET') return response({ state: 'stopped' });
      if (_url.endsWith('/send')) return response({ status: 'sent' });
      readCount += 1;
      if (readCount === 1) return response({ observed: { threadId: 'thread-1', title: 'Chat', turnStatus: 'empty', items: [] } });
      return response({ observed: { threadId: 'thread-1', title: 'Chat', turnStatus: 'completed', items: [
        { type: 'userMessage', text: '[hive-task:room-marker]\nDo one thing' },
        { type: 'agentMessage', phase: 'final_answer', text: 'x'.repeat(30000) },
      ] } });
    });
    const hive = createHive({ directory, tokenStore, fetchImpl });
    await hive.connect({ endpoint: 'http://127.0.0.1:8770', token: TOKEN });
    const result = await hive.createRoom({ threadId: 'thread-1', goal: 'Do one thing' });
    // The generated UUID is the marker; replace the read response with the
    // actual marker by using the stored room id in a second mock pass.
    expect(result.room.status).toBe('running');
    const rooms = hive.rooms().rooms;
    expect(rooms).toHaveLength(1);
    const original = fetchImpl.mockImplementation(async (_url, options) => {
      if (_url.endsWith('/read')) return response({ observed: { threadId: 'thread-1', title: 'Chat', turnStatus: 'completed', items: [
        { type: 'userMessage', text: `[hive-task:${rooms[0].id}]\nDo one thing` },
        { type: 'agentMessage', phase: 'final_answer', text: 'x'.repeat(30000) },
      ] } });
      return response({ state: 'stopped' });
    });
    const refreshed = await hive.refreshRoom(rooms[0].id);
    expect(refreshed.room.status).toBe('completed');
    expect(refreshed.room.latest).toHaveLength(20000);
    void original;
  });

  it('rejects malformed tokens', () => {
    expect(() => validateToken('short')).toThrow();
    expect(() => validateToken(`${'a'.repeat(32)} bad`)).toThrow();
  });

  it('keeps a task result within its marked Codex turn', () => {
    const entries = [
      { type: 'userMessage', text: '[hive-task:one]\nDo one thing' },
      { type: 'agentMessage', phase: 'final_answer', text: 'Task result' },
      { type: 'userMessage', text: 'A later unrelated question' },
      { type: 'agentMessage', phase: 'final_answer', text: 'Unrelated result' },
    ];
    expect(markedAnswer(entries, '[hive-task:one]')).toEqual({ delivered: true, latest: 'Task result' });
    expect(markedAnswer(entries, '[hive-task:missing]')).toEqual({ delivered: false, latest: null });
  });
});
