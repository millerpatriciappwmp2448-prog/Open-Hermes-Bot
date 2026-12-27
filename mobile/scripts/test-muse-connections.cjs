const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadTsModule(filePath, mocks = {}) {
  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    fileName: filePath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  const req = (spec) => {
    if (Object.prototype.hasOwnProperty.call(mocks, spec)) return mocks[spec];
    if (spec.startsWith('./') || spec.startsWith('../')) {
      const resolved = path.resolve(path.dirname(filePath), spec);
      for (const candidate of [`${resolved}.ts`, `${resolved}.tsx`, path.join(resolved, 'index.ts')]) {
        if (fs.existsSync(candidate)) return loadTsModule(candidate, mocks);
      }
    }
    throw new Error(`Unexpected require in test: ${spec}`);
  };
  const fn = vm.runInNewContext(`(function(require, module, exports){${transpiled}\n})`, {
    console,
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams,
    JSON,
    Promise,
    Date,
    Number,
    String,
    Array,
    Object,
    Map,
    Set,
    Error,
    Math,
    encodeURIComponent,
    decodeURIComponent,
  });
  fn(req, mod, mod.exports);
  return mod.exports;
}

const i18nMock = {
  t: (key, vars) => {
    if (!vars) return key;
    return key.replace(/\{(\w+)\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : `{${k}}`));
  },
  useTranslation: () => ({}),
};

const museNativeMock = {
  museJson: (raw) => {
    if (!raw || typeof raw !== 'string') return null;
    try { return JSON.parse(raw); } catch { return null; }
  },
  museNative: {
    gatewayRequest: async () => ({ status: 500, body: '{}' }),
  },
  wakeMuseVm: async () => true,
};

const api = loadTsModule(path.resolve(__dirname, '../src/museConnections.ts'), {
  './i18n': i18nMock,
  './museNative': museNativeMock,
});

async function run() {
  // 1. extractMuseInviteFragment
  {
    const a = api.extractMuseInviteFragment('https://muse.ai/connect#abc123def456');
    assert.equal(a.url, 'https://muse.ai/connect#abc123def456');
    assert.equal(a.fragment, 'abc123def456');

    const b = api.extractMuseInviteFragment('#tok-999');
    assert.equal(b.fragment, 'tok-999');

    const c = api.extractMuseInviteFragment('plain_code_xyz');
    assert.equal(c.fragment, 'plain_code_xyz');

    const d = api.extractMuseInviteFragment('https://muse.ai/i/short123');
    assert.equal(d.url, 'https://muse.ai/i/short123');
    assert.equal(d.fragment, '');
  }

  // 2. createMusePeerInvite + short link fetch
  {
    const calls = [];
    const gw = async (accountId, reqPath, method, body) => {
      calls.push({ accountId, reqPath, method, body });
      if (method === 'POST' && reqPath === '/peers/invites') {
        return {
          status: 200,
          body: JSON.stringify({
            id: 'inv-1',
            fragment: 'frag-1',
            relationship_generation_id: 'gen-1',
            offered_preset: 'restricted',
          }),
        };
      }
      if (method === 'GET' && reqPath === '/peers/invites/inv-1/link?short_link=true') {
        return { status: 200, body: JSON.stringify({ url: 'https://muse.ai/i/inv1#frag-1' }) };
      }
      return { status: 404, body: '{}' };
    };
    const inv = await api.createMusePeerInvite('acc-a', { offeredPreset: 'restricted', shortLink: true }, gw);
    assert.equal(inv.inviteId, 'inv-1');
    assert.equal(inv.fragment, 'frag-1');
    assert.equal(inv.url, 'https://muse.ai/i/inv1#frag-1');
    assert.equal(inv.relationshipGenerationId, 'gen-1');
    assert.equal(calls.length, 2);
  }

  // 3. acceptMusePeerInvite prefers /peers/invites/accept when fragment present
  {
    const seen = [];
    const gw = async (accountId, reqPath, method, body) => {
      seen.push({ accountId, reqPath, method, body });
      return {
        status: 200,
        body: JSON.stringify({ status: 'accepted', muse_id: 'muse-a', relationship_generation_id: 'gen-1' }),
      };
    };
    const res = await api.acceptMusePeerInvite('acc-b', 'https://muse.ai/i/x#frag-xyz', gw);
    assert.equal(res.status, 'accepted');
    assert.equal(res.museId, 'muse-a');
    assert.equal(seen[0].reqPath, '/peers/invites/accept');
    assert.deepEqual(JSON.parse(seen[0].body), { fragment: 'frag-xyz' });
  }

  // 4. pairTwoLocalMuseAccounts happy path with matching SAS digits
  {
    const confirmed = [];
    const gw = async (accountId, reqPath, method, body) => {
      if (method === 'GET' && reqPath === '/peers/status') {
        return { status: 200, body: JSON.stringify({ muse_id: accountId === 'acc-a' ? 'muse-a' : 'muse-b' }) };
      }
      if (method === 'GET' && reqPath.startsWith('/peers/connections')) {
        return { status: 200, body: JSON.stringify({ connections: [] }) };
      }
      if (method === 'POST' && reqPath === '/peers/invites') {
        return {
          status: 200,
          body: JSON.stringify({
            id: 'inv-2',
            fragment: 'frag-2',
            url: 'https://muse.ai/c#frag-2',
            relationship_generation_id: 'gen-2',
          }),
        };
      }
      if (method === 'POST' && reqPath === '/peers/invites/accept') {
        return {
          status: 200,
          body: JSON.stringify({ status: 'accepted', muse_id: 'muse-a', relationship_generation_id: 'gen-2' }),
        };
      }
      if (method === 'GET' && reqPath === '/peers/requests/gen-2/sas') {
        return {
          status: 200,
          body: JSON.stringify({
            ceremony_id: `cer-${accountId}`,
            digits: '1234 5678',
            words: ['alpha', 'beta'],
          }),
        };
      }
      if (method === 'POST' && reqPath === '/peers/requests/gen-2/sas/confirm') {
        confirmed.push({ accountId, payload: JSON.parse(body) });
        return { status: 200, body: JSON.stringify({ status: 'verified' }) };
      }
      return { status: 200, body: '{}' };
    };

    const out = await api.pairTwoLocalMuseAccounts('acc-a', 'acc-b', { gatewayRequest: gw, sasPollDelayMs: 1 });
    assert.equal(out.status, 'paired');
    assert.equal(out.digits, '1234 5678');
    assert.equal(confirmed.length, 2);
    assert.equal(confirmed[0].payload.ceremony_id, 'cer-acc-a');
    assert.equal(confirmed[1].payload.ceremony_id, 'cer-acc-b');
  }

  // 5. pairTwoLocalMuseAccounts aborts if SAS digits mismatch
  {
    let confirmCalls = 0;
    const gw = async (accountId, reqPath, method) => {
      if (method === 'GET' && reqPath === '/peers/status') {
        return { status: 200, body: JSON.stringify({ muse_id: accountId === 'acc-a' ? 'muse-a' : 'muse-b' }) };
      }
      if (method === 'GET' && reqPath.startsWith('/peers/connections')) {
        return { status: 200, body: JSON.stringify({ connections: [] }) };
      }
      if (method === 'POST' && reqPath === '/peers/invites') {
        return { status: 200, body: JSON.stringify({ id: 'inv-3', fragment: 'frag-3', relationship_generation_id: 'gen-3' }) };
      }
      if (method === 'POST' && reqPath === '/peers/invites/accept') {
        return { status: 200, body: JSON.stringify({ status: 'accepted', relationship_generation_id: 'gen-3' }) };
      }
      if (method === 'GET' && reqPath === '/peers/requests/gen-3/sas') {
        return {
          status: 200,
          body: JSON.stringify({
            ceremony_id: `cer-${accountId}`,
            digits: accountId === 'acc-a' ? '1111 2222' : '9999 8888',
          }),
        };
      }
      if (reqPath.includes('/confirm')) {
        confirmCalls += 1;
        return { status: 200, body: '{}' };
      }
      return { status: 200, body: '{}' };
    };
    await assert.rejects(
      () => api.pairTwoLocalMuseAccounts('acc-a', 'acc-b', { gatewayRequest: gw, sasPollDelayMs: 1 }),
      /不一致/,
    );
    assert.equal(confirmCalls, 0);
  }

  // 6. interconnectMuseGroupAccounts pairs unique pairs and counts alreadyPaired
  {
    const gw = async (accountId, reqPath, method) => {
      if (method === 'GET' && reqPath === '/peers/status') {
        return { status: 200, body: JSON.stringify({ muse_id: `id-${accountId}` }) };
      }
      if (method === 'GET' && reqPath.startsWith('/peers?')) {
        if (accountId === 'a') {
          return {
            status: 200,
            body: JSON.stringify({
              contacts: [{ muse_id: 'id-b', status: 'verified' }],
            }),
          };
        }
        return { status: 200, body: JSON.stringify({ contacts: [] }) };
      }
      if (method === 'POST' && reqPath === '/peers/invites') {
        return { status: 200, body: JSON.stringify({ id: 'inv-g', fragment: 'fg', relationship_generation_id: 'gen-g' }) };
      }
      if (method === 'POST' && reqPath === '/peers/invites/accept') {
        return { status: 200, body: JSON.stringify({ status: 'accepted', relationship_generation_id: 'gen-g' }) };
      }
      if (method === 'GET' && reqPath === '/peers/requests/gen-g/sas') {
        return { status: 200, body: JSON.stringify({ ceremony_id: `c-${accountId}`, digits: '5555 6666' }) };
      }
      if (method === 'POST' && reqPath === '/peers/requests/gen-g/sas/confirm') {
        return { status: 200, body: JSON.stringify({ status: 'verified' }) };
      }
      return { status: 200, body: '{}' };
    };

    const summary = await api.interconnectMuseGroupAccounts(
      [
        { accountId: 'a', name: 'A' },
        { accountId: 'a', name: 'A-dup' },
        { accountId: 'b', name: 'B' },
        { accountId: 'c', name: 'C' },
      ],
      { gatewayRequest: gw },
    );
    assert.equal(summary.totalPairs, 3);
    assert.equal(summary.alreadyPaired, 1);
    assert.equal(summary.paired, 2);
    assert.equal(summary.errors.length, 0);
  }

  // 7. updateMusePeerTrustPreset & disconnectMusePeer
  {
    const hits = [];
    const gw = async (accountId, reqPath, method, body) => {
      hits.push({ reqPath, method, body });
      return { status: 200, body: '{}' };
    };
    const okPatch = await api.updateMusePeerTrustPreset('acc-a', 'muse-b', 'trusted', gw);
    assert.equal(okPatch, true);
    assert.equal(hits[0].method, 'PATCH');
    assert.equal(hits[0].reqPath, '/peers/muse-b');
    assert.deepEqual(JSON.parse(hits[0].body), { muse_id: 'muse-b', trust_preset: 'trusted' });

    const okDel = await api.disconnectMusePeer('acc-a', {
      museId: 'muse-b',
      displayName: 'B',
      status: 'verified',
      trustPreset: 'trusted',
      relationshipGenerationId: 'gen-x',
      relationshipRevision: 4,
    }, gw);
    assert.equal(okDel, true);
    assert.equal(hits[1].method, 'DELETE');
    assert.match(hits[1].reqPath, /^\/peers\/muse-b\?.*relationship_generation_id=gen-x.*relationship_revision=4/);
  }

  // 8. museAutoInterconnect: baseline on first run, incremental pairing for new accounts, retry gating
  {
    const auto = loadTsModule(path.resolve(__dirname, '../src/museAutoInterconnect.ts'), {
      './i18n': i18nMock,
      './museNative': museNativeMock,
      'expo-secure-store': { getItemAsync: async () => null, setItemAsync: async () => undefined },
    });
    const store = new Map();
    const kvMock = {
      get: async k => (store.has(k) ? store.get(k) : null),
      set: async (k, v) => { store.set(k, v); },
    };
    const pairs = [];
    let failFor = '';
    auto.__setMuseAutoInterconnectDeps({
      kv: kvMock,
      pair: async (a, b) => {
        if (b === failFor) throw new Error('boom');
        pairs.push(`${a}<->${b}`);
        return { status: 'paired' };
      },
    });

    // default enabled
    assert.equal(await auto.isMuseAutoInterconnectEnabled(), true);

    // first run: baseline only, no pairing
    const r1 = await auto.runMuseAutoInterconnect([{ accountId: 'a', name: 'A' }, { accountId: 'b', name: 'B' }], { now: 1000 });
    assert.equal(r1.baseline, true);
    assert.equal(pairs.length, 0);

    // nothing new → null
    const r2 = await auto.runMuseAutoInterconnect([{ accountId: 'a', name: 'A' }, { accountId: 'b', name: 'B' }], { now: 2000 });
    assert.equal(r2, null);

    // new account c → paired with a and b
    const r3 = await auto.runMuseAutoInterconnect(
      [{ accountId: 'a', name: 'A' }, { accountId: 'b', name: 'B' }, { accountId: 'c', name: 'C' }],
      { now: 3000 },
    );
    assert.deepEqual(pairs, ['a<->c', 'b<->c']);
    assert.equal(r3.paired, 2);
    assert.deepEqual(JSON.parse(store.get('hermes.mobile.muse-auto-interconnect.known.v1')).sort(), ['a', 'b', 'c']);
    assert.match(auto.describeMuseAutoInterconnect(r3), /C/);

    // failing new account d stays unknown and respects 10-min cooldown (even across fresh process restarts)
    failFor = 'd';
    const accts = [{ accountId: 'a', name: 'A' }, { accountId: 'b', name: 'B' }, { accountId: 'c', name: 'C' }, { accountId: 'd', name: 'D' }];
    const r4 = await auto.runMuseAutoInterconnect(accts, { now: 10_000 });
    assert.equal(r4.errors.length, 3);
    assert.ok(!JSON.parse(store.get('hermes.mobile.muse-auto-interconnect.known.v1')).includes('d'));
    assert.equal(JSON.parse(store.get('hermes.mobile.muse-auto-interconnect.attempts.v1')).d, 10_000);
    // Simulate process restart clearing in-memory Map while keeping persisted KV store
    auto.__setMuseAutoInterconnectDeps({ kv: kvMock });
    const r5 = await auto.runMuseAutoInterconnect(accts, { now: 20_000 });
    assert.equal(r5, null, 'persisted cooldown should skip retry even after restart');
    failFor = '';
    const r6 = await auto.runMuseAutoInterconnect(accts, { now: 10_000 + 11 * 60 * 1000 });
    assert.equal(r6.paired, 3);
    assert.ok(JSON.parse(store.get('hermes.mobile.muse-auto-interconnect.known.v1')).includes('d'));

    // disabled → no-op
    await auto.setMuseAutoInterconnectEnabled(false);
    const before = pairs.length;
    const r7 = await auto.runMuseAutoInterconnect([...accts, { accountId: 'e', name: 'E' }], { now: 99_999_999 });
    assert.equal(r7, null);
    assert.equal(pairs.length, before);
  }

  console.log('test-muse-connections: all 8 groups passed');
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
