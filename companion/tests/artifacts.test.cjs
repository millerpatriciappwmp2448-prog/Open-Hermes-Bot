'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const {
  ArtifactStore,
  classifyArtifactKind,
  detectDeliverTag,
  extractPrimaryFromZip,
  mimeTypeForFileName,
  parseGithubRepoFromRemote,
} = require('../artifacts.cjs');
const { createServer } = require('../server.cjs');

/** Minimal CRC-32 + ZIP32 builder for testing extractPrimaryFromZip with store & deflate entries. */
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildTestZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const ent of entries) {
    const nameBuf = Buffer.from(ent.name, 'utf8');
    const raw = Buffer.isBuffer(ent.data) ? ent.data : Buffer.from(ent.data, 'utf8');
    const method = ent.deflate ? 8 : 0;
    const comp = ent.deflate ? zlib.deflateRawSync(raw) : raw;
    const crc = crc32(raw);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, comp);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    centralParts.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + comp.length;
  }
  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test('classifyArtifactKind, detectDeliverTag, and parseGithubRepoFromRemote handle expected inputs', () => {
  assert.equal(classifyArtifactKind('App.IPA'), 'ipa');
  assert.equal(classifyArtifactKind('Tool.tipa'), 'ipa');
  assert.equal(classifyArtifactKind('tweak.deb'), 'deb');
  assert.equal(classifyArtifactKind('hook.dylib'), 'dylib');
  assert.equal(classifyArtifactKind('bundle.zip'), 'zip');
  assert.equal(classifyArtifactKind('notes.txt'), 'doc');
  assert.equal(classifyArtifactKind('report.PDF'), 'pdf');
  assert.equal(classifyArtifactKind('季度汇报.pptx'), 'doc');
  assert.equal(classifyArtifactKind('方案.docx'), 'doc');
  assert.equal(classifyArtifactKind('数据.xlsx'), 'doc');
  assert.equal(classifyArtifactKind('readme.md'), 'doc');
  assert.equal(classifyArtifactKind('cover.png'), 'image');
  assert.equal(classifyArtifactKind('demo.mp4'), 'media');
  assert.equal(classifyArtifactKind('voice.mp3'), 'media');
  assert.equal(classifyArtifactKind('unknown.bin'), 'file');

  assert.equal(mimeTypeForFileName('report.pdf'), 'application/pdf');
  assert.equal(mimeTypeForFileName('deck.pptx'), 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  assert.equal(mimeTypeForFileName('doc.docx'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(mimeTypeForFileName('sheet.xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(mimeTypeForFileName('notes.md'), 'text/markdown; charset=utf-8');
  assert.equal(mimeTypeForFileName('shot.png'), 'image/png');
  assert.equal(mimeTypeForFileName('demo.mp4'), 'video/mp4');
  assert.equal(mimeTypeForFileName('clip.mp3'), 'audio/mpeg');

  assert.equal(detectDeliverTag('build: release [phone]'), true);
  assert.equal(detectDeliverTag('feat: tweak [IPA]'), true);
  assert.equal(detectDeliverTag('fix: ui [传手机]'), true);
  assert.equal(detectDeliverTag('chore: update readme'), false);

  assert.equal(parseGithubRepoFromRemote('https://github.com/owner/repo.git'), 'owner/repo');
  assert.equal(parseGithubRepoFromRemote('git@github.com:owner/repo.git'), 'owner/repo');
  assert.equal(parseGithubRepoFromRemote('https://gitlab.com/owner/repo.git'), '');
});

test('extractPrimaryFromZip extracts primary ipa/dylib cleanly and keeps plain multi-file zips intact', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-art-zip-'));
  try {
    const outDir = path.join(tmpDir, 'out');
    const ipaPayload = Buffer.from('FAKE_IPA_BINARY_CONTENT_1234567890');
    const ipaZipPath = path.join(tmpDir, 'build-artifact.zip');
    fs.writeFileSync(ipaZipPath, buildTestZip([
      { name: 'verification.json', data: '{"ok":true}', deflate: true },
      { name: '__MACOSX/._Demo.ipa', data: 'junk', deflate: false },
      { name: 'Payload/Demo.ipa', data: ipaPayload, deflate: true },
    ]));
    const extracted = extractPrimaryFromZip(ipaZipPath, outDir);
    assert.equal(extracted.extracted, true);
    assert.equal(extracted.fileName, 'Demo.ipa');
    assert.deepEqual(fs.readFileSync(extracted.filePath), ipaPayload);

    const plainZipPath = path.join(tmpDir, 'plain-assets.zip');
    fs.writeFileSync(plainZipPath, buildTestZip([
      { name: 'readme.txt', data: 'hello', deflate: false },
      { name: 'config.json', data: '{}', deflate: true },
    ]));
    const kept = extractPrimaryFromZip(plainZipPath, outDir);
    assert.equal(kept.extracted, false);
    assert.equal(kept.filePath, plainZipPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ArtifactStore enforces policies, staging copy isolation, path traversal guard, and expiry pruning', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-art-store-'));
  try {
    const wsDir = path.join(tmpDir, 'workspace');
    const stateDir = path.join(tmpDir, 'state');
    fs.mkdirSync(wsDir, { recursive: true });
    const srcIpa = path.join(wsDir, 'Demo.ipa');
    const srcDeb = path.join(wsDir, 'Plugin.deb');
    fs.writeFileSync(srcIpa, Buffer.from('IPA-DATA-0123456789'));
    fs.writeFileSync(srcDeb, Buffer.from('DEB-DATA-ABCDEFGHIJ'));

    const store = new ArtifactStore({ directory: stateDir });

    // Path traversal blocked
    assert.throws(
      () => store.publishWorkspaceFile({ cwd: wsDir, relPath: '../outside.ipa' }),
      err => err && err.status === 400,
    );

    // Policy 'off' skips unless force/deliver=true
    store.setPolicy('myproj', 'off');
    const skipped = store.publishLocalFile({ filePath: srcIpa, project: 'MyProj', agentId: 'codex' });
    assert.equal(skipped.skipped, true);
    assert.equal(skipped.reason, 'policy_off');

    const forced = store.publishLocalFile({ filePath: srcIpa, project: 'MyProj', agentId: 'codex', force: true, deliver: true });
    assert.equal(forced.skipped, false);
    assert.equal(forced.item.deliver, true);
    assert.equal(forced.item.kind, 'ipa');

    // Policy 'notify' marks deliver=true automatically
    store.setPolicy('tweakapp', 'notify');
    const autoNotify = store.publishWorkspaceFile({ cwd: wsDir, relPath: 'Plugin.deb', project: 'TweakApp', agentId: 'dsh' });
    assert.equal(autoNotify.item.deliver, true);
    assert.equal(autoNotify.item.kind, 'deb');

    // Delete removes staged copy while keeping original workspace files intact
    const delRes = store.deleteArtifacts({ artifactId: forced.item.id });
    assert.equal(delRes.removedCount, 1);
    assert.equal(fs.existsSync(srcIpa), true, 'original workspace file must stay intact');

    // Mark used + deleteHostCopy removes record and staged copy
    const usedRes = store.markUsed(autoNotify.item.id, { deleteHostCopy: true });
    assert.equal(usedRes.deleted, true);
    assert.equal(store.list().items.length, 0);
    assert.equal(store.list().stagingBytes, 0);
    assert.equal(fs.existsSync(srcDeb), true, 'original deb must stay intact');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Companion HTTP artifact endpoints support ticket HEAD/GET/Range, policies, cleanup, and CLI publisher', async t => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-art-http-'));
  const prevHome = process.env.HERMES_CODEX_HOME;
  try {
    const stateDir = path.join(tmpDir, 'state');
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(path.join(stateDir, 'token'), 'art-secret-token', 'utf8');

    const srcFile = path.join(tmpDir, 'Sample.ipa');
    const payload = Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ');
    fs.writeFileSync(srcFile, payload);

    const server = createServer({
      token: 'art-secret-token',
      hiveDirectory: stateDir,
      desktop: null,
      supervisor: { status: () => ({ enabled: false }) },
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;
    const authHeaders = { Authorization: 'Bearer art-secret-token', 'Content-Type': 'application/json' };

    // Unauthenticated list blocked
    assert.equal((await fetch(`${base}/hive/artifacts`)).status, 401);

    // Publish via CLI (deliver-artifact.cjs) against running test server (async so the in-process HTTP server event loop stays free!)
    process.env.HERMES_CODEX_HOME = stateDir;
    const { stdout: cliOut } = await execFileAsync(
      process.execPath,
      [
        path.join(__dirname, '..', 'deliver-artifact.cjs'),
        srcFile,
        '--agent', 'dsh',
        '--project', 'CliDemo',
        '--note', 'build ok',
        '--notify',
        '--port', String(port),
      ],
      { encoding: 'utf8', env: { ...process.env, HERMES_CODEX_HOME: stateDir } },
    );
    const cliJson = JSON.parse(cliOut.trim());
    assert.equal(cliJson.ok, true);
    assert.equal(cliJson.kind, 'ipa');
    assert.equal(cliJson.agentId, 'dsh');
    assert.equal(cliJson.deliver, true);

    // List reflects published artifact
    const listed = await (await fetch(`${base}/hive/artifacts`, { headers: authHeaders })).json();
    assert.equal(listed.items.length, 1);
    assert.equal(listed.pendingDeliverCount, 1);
    assert.equal(listed.items[0].filePath, undefined, 'internal filePath must not leak');

    // Policy endpoint validates & saves
    const polBad = await fetch(`${base}/hive/artifacts/policy`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ projectKey: 'clidemo', policy: 'bogus' }),
    });
    assert.equal(polBad.status, 400);
    const polOk = await (await fetch(`${base}/hive/artifacts/policy`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ projectKey: 'clidemo', policy: 'notify' }),
    })).json();
    assert.equal(polOk.policy, 'notify');

    // Ticket issuance & unauthenticated HEAD/GET/Range download
    const ticket = await (await fetch(`${base}/hive/artifacts/ticket`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ artifactId: cliJson.id }),
    })).json();
    assert.ok(ticket.path.startsWith('/hive/artifacts/dl/'));

    const headRes = await fetch(`${base}${ticket.path}`, { method: 'HEAD' });
    assert.equal(headRes.status, 200);
    assert.equal(Number(headRes.headers.get('content-length')), payload.length);

    const rangeRes = await fetch(`${base}${ticket.path}`, { headers: { Range: 'bytes=0-9' } });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('content-range'), `bytes 0-9/${payload.length}`);
    assert.equal(await rangeRes.text(), '0123456789');

    const fullRes = await fetch(`${base}${ticket.path}`);
    assert.equal(fullRes.status, 200);
    assert.deepEqual(Buffer.from(await fullRes.arrayBuffer()), payload);

    // Invalid ticket rejected
    const badTicket = await fetch(`${base}/hive/artifacts/dl/${'0'.repeat(64)}/Sample.ipa`);
    assert.equal(badTicket.status, 404);

    // Mark used keeps record, then clearUsedOnly removes it and invalidates ticket
    await fetch(`${base}/hive/artifacts/mark-used`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ artifactId: cliJson.id, deleteHostCopy: false }),
    });
    const markCleanRes = await (await fetch(`${base}/hive/artifacts/delete`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ clearUsedOnly: true }),
    })).json();
    assert.equal(markCleanRes.removedCount, 1);
    assert.equal((await fetch(`${base}${ticket.path}`)).status, 404, 'ticket must be invalidated after cleanup');

    // Non-GitHub Chinese-named document (PPTX) returns proper MIME type & RFC 5987 UTF-8 filename header
    const pptxPath = path.join(tmpDir, '项目方案.pptx');
    const pptxPayload = Buffer.from('FAKE_PPTX_BYTES_CONTENT');
    fs.writeFileSync(pptxPath, pptxPayload);
    const pubDoc = await (await fetch(`${base}/hive/artifacts/publish`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ filePath: pptxPath, agentId: 'claude', project: 'Reports', deliver: true }),
    })).json();
    assert.equal(pubDoc.item.kind, 'doc');
    const docTicket = await (await fetch(`${base}/hive/artifacts/ticket`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ artifactId: pubDoc.item.id }),
    })).json();
    const docRes = await fetch(`${base}${docTicket.path}`);
    assert.equal(docRes.status, 200);
    assert.equal(
      docRes.headers.get('content-type'),
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    );
    assert.match(docRes.headers.get('content-disposition') || '', /filename\*=UTF-8''/);
    assert.ok((docRes.headers.get('content-disposition') || '').includes(encodeURIComponent('项目方案.pptx')));
    assert.deepEqual(Buffer.from(await docRes.arrayBuffer()), pptxPayload);

    // Direct workspace file ticket (/hive/files/ticket) serves PDF without staging or polluting inbox
    const wsDir = path.join(tmpDir, 'ws-direct');
    fs.mkdirSync(wsDir, { recursive: true });
    const pdfPayload = Buffer.from('%PDF-1.4\nFAKE_PDF_CONTENT');
    fs.writeFileSync(path.join(wsDir, 'spec.pdf'), pdfPayload);
    const beforeList = await (await fetch(`${base}/hive/artifacts`, { headers: authHeaders })).json();

    const wsBad = await fetch(`${base}/hive/files/ticket`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ cwd: wsDir, relPath: '../outside.pdf' }),
    });
    assert.equal(wsBad.status, 400);

    const wsTicket = await (await fetch(`${base}/hive/files/ticket`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ cwd: wsDir, relPath: 'spec.pdf' }),
    })).json();
    assert.equal(wsTicket.kind, 'pdf');
    const wsDl = await fetch(`${base}${wsTicket.path}`);
    assert.equal(wsDl.status, 200);
    assert.equal(wsDl.headers.get('content-type'), 'application/pdf');
    assert.deepEqual(Buffer.from(await wsDl.arrayBuffer()), pdfPayload);

    const afterList = await (await fetch(`${base}/hive/artifacts`, { headers: authHeaders })).json();
    assert.equal(afterList.items.length, beforeList.items.length, 'direct workspace ticket must not add inbox record');
    assert.equal(afterList.stagingBytes, beforeList.stagingBytes, 'direct workspace ticket must not duplicate into staging');

    // CLI --notify --webhook posts JSON notification to configured webhook server
    const http = require('node:http');
    let webhookBody = null;
    const hookServer = http.createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk.toString('utf8');
      try { webhookBody = JSON.parse(raw); } catch { webhookBody = raw; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
    await new Promise(resolve => hookServer.listen(0, '127.0.0.1', resolve));
    t.after(() => hookServer.close());
    const hookUrl = `http://127.0.0.1:${hookServer.address().port}/notify`;
    const { stdout: hookCliOut } = await execFileAsync(
      process.execPath,
      [
        path.join(__dirname, '..', 'deliver-artifact.cjs'),
        srcFile,
        '--agent', 'codex',
        '--project', 'HookDemo',
        '--notify',
        '--webhook', hookUrl,
        '--port', String(port),
      ],
      { encoding: 'utf8', env: { ...process.env, HERMES_CODEX_HOME: stateDir } },
    );
    const hookCliJson = JSON.parse(hookCliOut.trim());
    assert.equal(hookCliJson.webhookSent, true);
    assert.ok(webhookBody && typeof webhookBody === 'object');
    assert.match(webhookBody.title, /codex/);
    assert.match(webhookBody.body, /Sample\.ipa/);
    assert.equal(webhookBody.artifact?.project, 'HookDemo');

    // Deferred host cleanup for TrollStore direct install avoids race 404
    const trollPub = await (await fetch(`${base}/hive/artifacts/publish`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ filePath: srcFile, agentId: 'codex', project: 'TrollDemo', deliver: true, force: true }),
    })).json();
    const trollTicket = await (await fetch(`${base}/hive/artifacts/ticket`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ artifactId: trollPub.item.id }),
    })).json();
    const deferredMark = await (await fetch(`${base}/hive/artifacts/mark-used`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ artifactId: trollPub.item.id, deleteHostCopy: true, deferDeleteMs: 60000 }),
    })).json();
    assert.equal(deferredMark.ok, true);
    assert.equal(deferredMark.deleted, false);
    assert.equal(deferredMark.scheduledDelete, true);

    const stillAlive = await fetch(`${base}${trollTicket.path}`);
    assert.equal(stillAlive.status, 200, 'ticket must stay downloadable during deferred grace window');
    assert.deepEqual(Buffer.from(await stillAlive.arrayBuffer()), payload);

    // Short deferred delete timer removes staged copy and invalidates ticket after firing
    const shortPub = await (await fetch(`${base}/hive/artifacts/publish`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ filePath: srcFile, agentId: 'codex', project: 'TrollShort', deliver: true, force: true }),
    })).json();
    const shortTicket = await (await fetch(`${base}/hive/artifacts/ticket`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ artifactId: shortPub.item.id }),
    })).json();
    const shortMark = await (await fetch(`${base}/hive/artifacts/mark-used`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ artifactId: shortPub.item.id, deleteHostCopy: true, deferDeleteMs: 80 }),
    })).json();
    assert.equal(shortMark.scheduledDelete, true);
    await new Promise(resolve => setTimeout(resolve, 180));
    const afterTimer = await fetch(`${base}${shortTicket.path}`);
    assert.equal(afterTimer.status, 404, 'ticket must be invalidated once deferred delete fires');
  } finally {
    if (prevHome === undefined) delete process.env.HERMES_CODEX_HOME;
    else process.env.HERMES_CODEX_HOME = prevHome;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
