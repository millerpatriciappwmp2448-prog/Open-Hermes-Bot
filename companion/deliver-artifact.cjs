'use strict';

const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { ArtifactStore } = require('./artifacts.cjs');

function stateDirectory() {
  return process.env.HERMES_CODEX_HOME || path.join(process.env.HERMES_HOME || path.join(os.homedir(), '.hermes'), 'codex-supervisor');
}

function inferAgentId() {
  if (process.env.CODEX_THREAD_ID || process.env.CODEX_APP_TOOLS_PIPE_PATH) return 'codex';
  if (process.env.ANTIGRAVITY_LS_ADDRESS || process.env.ANTIGRAVITY_CSRF_TOKEN) return 'antigravity';
  if (process.env.CLAUDE_CODE || process.env.CLAUDECODE) return 'claude';
  if (process.env.DSH_SESSION_ID || process.env.DSH_HOME) return 'dsh';
  return 'manual';
}

function parseArgs(argv) {
  const opts = {
    filePath: '',
    github: false,
    repo: '',
    runId: '',
    artifactId: '',
    project: '',
    agentId: '',
    cwd: process.cwd(),
    note: '',
    deliver: undefined,
    force: false,
    ttlHours: undefined,
    webhook: (process.env.HERMES_ARTIFACT_NOTIFY_URL || '').trim(),
    port: Number(process.env.HERMES_CODEX_PORT || 8770),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--github') { opts.github = true; continue; }
    if (arg === '--notify' || arg === '--phone') { opts.deliver = true; continue; }
    if (arg === '--silent' || arg === '--inbox') { opts.deliver = false; continue; }
    if (arg === '--force') { opts.force = true; continue; }
    if (arg === '--help' || arg === '-h') { opts.help = true; continue; }
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      i += 1;
      return argv[i];
    };
    if (arg === '--repo') { opts.repo = next(); continue; }
    if (arg === '--run') { opts.runId = next(); continue; }
    if (arg === '--artifact') { opts.artifactId = next(); continue; }
    if (arg === '--project') { opts.project = next(); continue; }
    if (arg === '--agent') { opts.agentId = next(); continue; }
    if (arg === '--cwd') { opts.cwd = next(); continue; }
    if (arg === '--note') { opts.note = next(); continue; }
    if (arg === '--ttl-hours') { opts.ttlHours = Number(next()); continue; }
    if (arg === '--webhook') { opts.webhook = next().trim(); continue; }
    if (arg === '--port') { opts.port = Number(next()); continue; }
    if (!arg.startsWith('-') && !opts.filePath) {
      opts.filePath = arg;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function postJson(port, token, payload) {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/hive/artifacts/publish',
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Content-Length': body.length,
        },
        timeout: 300_000,
      },
      res => {
        let data = '';
        res.on('data', chunk => { data += chunk.toString('utf8'); });
        res.on('end', () => {
          let parsed = {};
          try { parsed = JSON.parse(data || '{}'); } catch {}
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            resolve(parsed);
          } else {
            const err = new Error(parsed?.error?.message || `Companion returned HTTP ${res.statusCode}`);
            err.status = res.statusCode;
            reject(err);
          }
        });
      },
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Request to Companion timed out.')));
    req.end(body);
  });
}

function sendArtifactNotifyWebhook(webhookUrl, item) {
  return new Promise(resolve => {
    let parsed;
    try {
      parsed = new URL(webhookUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        resolve(false);
        return;
      }
    } catch {
      resolve(false);
      return;
    }
    const sizeLabel = item.size >= 1024 * 1024
      ? `${(item.size / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round((Number(item.size) || 0) / 1024))} KB`;
    const title = `Hermes 产物已入箱 (${item.agentId || 'local'})`;
    const body = `${item.name} · ${item.project || ''} · ${sizeLabel}`;
    const isBark = /day\.app|bark/i.test(parsed.hostname + parsed.pathname);
    const isNtfy = /ntfy/i.test(parsed.hostname + parsed.pathname);

    let payload;
    let contentType = 'application/json';
    const extraHeaders = {};
    if (isBark) {
      payload = Buffer.from(JSON.stringify({ title, body, group: 'Hermes Bot' }), 'utf8');
    } else if (isNtfy) {
      payload = Buffer.from(body, 'utf8');
      contentType = 'text/plain; charset=utf-8';
      extraHeaders.Title = title.replace(/[^\x20-\x7e]/g, ' ');
    } else {
      payload = Buffer.from(JSON.stringify({ title, body, artifact: item }), 'utf8');
    }
    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        headers: {
          'Content-Type': contentType,
          'Content-Length': payload.length,
          ...extraHeaders,
        },
        timeout: 5000,
      },
      res => {
        res.resume();
        resolve(Boolean(res.statusCode && res.statusCode >= 200 && res.statusCode < 300));
      },
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.end(payload);
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || (!opts.filePath && !opts.github)) {
    console.log([
      'Usage:',
      '  node deliver-artifact.cjs <filePath> [--agent codex|dsh|antigravity|claude] [--project name] [--note text] [--notify|--silent] [--force] [--ttl-hours 72]',
      '  node deliver-artifact.cjs --github [--cwd dir] [--repo owner/repo] [--run runId] [--artifact artifactId] [--agent github] [--notify|--silent]',
    ].join('\n'));
    process.exit(opts.help ? 0 : 1);
  }
  const agentId = opts.agentId || (opts.github ? 'github' : inferAgentId());
  const payload = opts.github
    ? {
        source: 'github',
        cwd: opts.cwd,
        ...(opts.repo ? { repo: opts.repo } : {}),
        ...(opts.runId ? { runId: opts.runId } : {}),
        ...(opts.artifactId ? { artifactId: opts.artifactId } : {}),
        ...(opts.project ? { project: opts.project } : {}),
        agentId,
        ...(opts.note ? { note: opts.note } : {}),
        ...(opts.deliver !== undefined ? { deliver: opts.deliver } : {}),
        ...(opts.force ? { force: true } : {}),
        ...(Number.isFinite(opts.ttlHours) && opts.ttlHours > 0 ? { ttlHours: opts.ttlHours } : {}),
      }
    : {
        filePath: path.resolve(opts.filePath),
        cwd: opts.cwd,
        ...(opts.project ? { project: opts.project } : {}),
        agentId,
        ...(opts.note ? { note: opts.note } : {}),
        ...(opts.deliver !== undefined ? { deliver: opts.deliver } : {}),
        ...(opts.force ? { force: true } : {}),
        ...(Number.isFinite(opts.ttlHours) && opts.ttlHours > 0 ? { ttlHours: opts.ttlHours } : {}),
      };

  const dir = stateDirectory();
  const tokenFile = path.join(dir, 'token');
  const token = fs.existsSync(tokenFile) ? fs.readFileSync(tokenFile, 'utf8').trim() : '';

  let result;
  if (token) {
    try {
      result = await postJson(opts.port, token, payload);
    } catch (err) {
      if (err && (err.code === 'ECONNREFUSED' || err.code === 'ECONNRESET')) {
        const store = new ArtifactStore({ directory: dir });
        result = opts.github
          ? await store.importGithubArtifact(payload)
          : store.publishLocalFile(payload);
      } else {
        throw err;
      }
    }
  } else {
    const store = new ArtifactStore({ directory: dir });
    result = opts.github
      ? await store.importGithubArtifact(payload)
      : store.publishLocalFile(payload);
  }

  if (result.skipped) {
    console.log(JSON.stringify({ ok: true, skipped: true, reason: result.reason, project: result.project, policy: result.policy }));
    return;
  }
  const item = result.item || {};
  let webhookSent = false;
  if (opts.webhook && item.deliver === true) {
    webhookSent = await sendArtifactNotifyWebhook(opts.webhook, item);
  }
  console.log(JSON.stringify({
    ok: true,
    id: item.id,
    name: item.name,
    kind: item.kind,
    project: item.project,
    agentId: item.agentId,
    size: item.size,
    deliver: Boolean(item.deliver),
    ...(opts.webhook && item.deliver === true ? { webhookSent } : {}),
  }));
}

if (require.main === module) {
  main().catch(err => {
    console.error(err?.message || String(err));
    process.exitCode = 1;
  });
}

module.exports = { parseArgs, inferAgentId, stateDirectory };
