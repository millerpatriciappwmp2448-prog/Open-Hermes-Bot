const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
require('./helpers/native-screen-harness.cjs');

const {
  museEventArtifacts,
  museEventInteractivePrompts,
  museEventText,
  parseMuseApiKeyLinkUrl,
} = require('../src/museEvents.ts');
const { submitMuseApiKeyAuth } = require('../src/museNative.ts');
const { loadMuseThreadHistory } = require('../src/providers/museProvider.ts');
const { MarkdownMessage, tokenizeInline } = require('../src/components/MarkdownMessage.tsx');

function encodeBase64Url(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

test('parseMuseApiKeyLinkUrl decodes v2 custom connector, v1 credential, and bare api-key links', () => {
  const v2Payload = {
    version: 2,
    connector: {
      name: 'Axonhub',
      mode: 'api_key',
      hosts: ['axonhub.cc.cd'],
      token_proxy: [{ field: 'api_key', placement: 'bearer_header' }],
    },
  };
  const specV2 = encodeBase64Url(v2Payload);
  const parsedProto = parseMuseApiKeyLinkUrl(`api-key:axonhub?spec=${specV2}`);
  assert.ok(parsedProto);
  assert.equal(parsedProto.serviceName, 'Axonhub');
  assert.equal(parsedProto.specVersion, 2);
  assert.deepEqual(parsedProto.connectorSpec, v2Payload.connector);

  const parsedHttps = parseMuseApiKeyLinkUrl(`https://muse.ai/connect/api-key?spec=${specV2}`);
  assert.ok(parsedHttps);
  assert.equal(parsedHttps.specVersion, 2);
  assert.equal(parsedHttps.connectorSpec.hosts[0], 'axonhub.cc.cd');

  const v1Payload = {
    version: 1,
    credential: {
      name: 'OpenRouter',
      domains: ['openrouter.ai'],
      credentials: [{ name: 'api_key', type: 'api_key', placement: 'bearer_header' }],
    },
  };
  const parsedV1 = parseMuseApiKeyLinkUrl(`/connect/api-key?spec=${encodeBase64Url(v1Payload)}`);
  assert.ok(parsedV1);
  assert.equal(parsedV1.serviceName, 'OpenRouter');
  assert.equal(parsedV1.specVersion, 1);
  assert.deepEqual(parsedV1.dynamicCredentialSpec, v1Payload.credential);

  const bare = parseMuseApiKeyLinkUrl('api-key:github');
  assert.ok(bare);
  assert.equal(bare.serviceName, 'github');
  assert.equal(parseMuseApiKeyLinkUrl('https://example.com/docs'), null);
});

test('museEventArtifacts and museEventInteractivePrompts extract single-object delta.presentation connector cards and inline api-key links', () => {
  const spec = encodeBase64Url({
    version: 2,
    connector: {
      name: 'Axonhub',
      mode: 'api_key',
      hosts: ['axonhub.cc.cd'],
      token_proxy: [{ field: 'api_key', placement: 'bearer_header' }],
    },
  });
  const url = `api-key:axonhub?spec=${spec}`;
  const presentationEvent = {
    type: 'event',
    event: 'delta.presentation',
    payload: {
      session_id: 'sess-1',
      host_message_id: 'msg-assist-1',
      presentation: {
        presentationId: 'pres-axon-1',
        hostMessageId: 'msg-assist-1',
        kind: 'internal_link_action_card',
        data: {
          title: 'Axonhub',
          subtitle: '连接器',
          action: {
            type: 'connector',
            connectorId: 'custom_axonhub',
            url,
            actionLabel: '连接',
          },
        },
      },
    },
  };

  const prompts = museEventInteractivePrompts(presentationEvent, 'acc-1', 'sess-1');
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].kind, 'api_key');
  assert.equal(prompts[0].provider, 'Axonhub');
  assert.equal(prompts[0].actionLabel, '连接');
  assert.equal(prompts[0].connectorSpec.hosts[0], 'axonhub.cc.cd');

  const artifacts = museEventArtifacts(presentationEvent);
  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0].kind, 'action_card');
  assert.equal(artifacts[0].name, 'Axonhub');
  assert.equal(artifacts[0].subtitle, '连接器');
  assert.equal(artifacts[0].actionType, 'api_key');
  assert.equal(artifacts[0].actionLabel, '连接');
  assert.equal(artifacts[0].promptId, 'widget:pres-axon-1');

  const mdEvent = {
    event: 'message.assistant',
    payload: {
      message_id: 'msg-assist-2',
      text: `请点击 [填写 Axonhub Key](${url}) 完成配置\n[[hatch_widget:{"id":"w1"}]]\n\n\n完成通知我`,
    },
  };
  assert.equal(museEventText('message.assistant', mdEvent), '请点击 [填写 Axonhub Key](' + url + ') 完成配置\n\n完成通知我');
  const mdPrompts = museEventInteractivePrompts(mdEvent, 'acc-1', 'sess-1');
  assert.equal(mdPrompts.length, 1);
  assert.equal(mdPrompts[0].kind, 'api_key');
  const mdArtifacts = museEventArtifacts(mdEvent);
  assert.ok(mdArtifacts.some(item => item.kind === 'action_card' && item.url === url));
});

test('loadMuseThreadHistory preserves API-key action cards on earlier messages beyond 8 events', async () => {
  const spec = encodeBase64Url({
    version: 2,
    connector: { name: 'Axonhub', mode: 'api_key', hosts: ['axonhub.cc.cd'] },
  });
  const events = [
    {
      event: 'message.user',
      payload: { message_id: 'u1', text: 'https://axonhub.cc.cd/v1', created_at_ms: 1000 },
    },
    {
      event: 'message.assistant',
      payload: { message_id: 'a1', text: '点下面链接填进去就行', created_at_ms: 2000 },
    },
    {
      event: 'delta.presentation',
      payload: {
        host_message_id: 'a1',
        presentation: {
          presentationId: 'pres-1',
          kind: 'internal_link_action_card',
          data: {
            title: 'Axonhub',
            subtitle: '连接器',
            action: { type: 'connector', url: `api-key:axonhub?spec=${spec}`, actionLabel: '连接' },
          },
        },
      },
    },
  ];
  for (let i = 0; i < 14; i += 1) {
    events.push({
      event: i % 2 === 0 ? 'message.user' : 'message.assistant',
      payload: { message_id: `follow-${i}`, text: `后续消息 ${i}`, created_at_ms: 3000 + i * 100 },
    });
  }

  const mockMuseNative = {
    async gatewayRequest() {
      return { status: 200, body: JSON.stringify({ chat_events: events }) };
    },
  };
  const loaded = await loadMuseThreadHistory(
    {
      museNative: mockMuseNative,
      ensureSubscription: async () => 'sub-1',
      reloadBindings: async () => undefined,
    },
    {
      id: 'muse:acc-1',
      provider: 'muse',
      accountId: 'acc-1',
      sessionId: 'sess-1',
      name: 'Muse',
    },
  );
  assert.ok(loaded);
  assert.ok(loaded.extractedPrompts.some(p => p.kind === 'api_key' && p.provider === 'Axonhub'));
  const assistMsg = loaded.messages.find(m => m.id === 'muse-history:a1');
  assert.ok(assistMsg);
  assert.ok(assistMsg.artifacts.some(a => a.kind === 'action_card' && a.name === 'Axonhub'));
});

test('submitMuseApiKeyAuth dispatches v2 custom connector, v1 dynamic credential, and built-in callback RPCs', async () => {
  const calls = [];
  const mockGateway = async (accountId, reqPath, method, body) => {
    calls.push({ accountId, reqPath, method, body: JSON.parse(body) });
    return { status: 200, body: JSON.stringify({ ok: true }) };
  };

  const v2Spec = {
    name: 'Axonhub',
    mode: 'api_key',
    hosts: ['axonhub.cc.cd'],
    token_proxy: [{ field: 'api_key', placement: 'bearer_header' }],
  };
  await submitMuseApiKeyAuth(
    'acc-1',
    { provider: 'Axonhub', key: 'sk-test-v2', sessionId: 'sess-1', connectorSpec: v2Spec },
    mockGateway,
  );
  assert.equal(calls[0].reqPath, '/v1/custom-connectors/register');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].body.api_key.key, 'sk-test-v2');
  assert.equal(calls[0].body.connector.name, 'Axonhub');

  const v1Spec = {
    name: 'OpenRouter',
    domains: ['openrouter.ai'],
    credentials: [{ name: 'token', type: 'api_key', placement: 'bearer_header' }],
  };
  await submitMuseApiKeyAuth(
    'acc-1',
    { provider: 'OpenRouter', key: 'sk-test-v1', url: `/connect/api-key?spec=${encodeBase64Url({ version: 1, credential: v1Spec })}` },
    mockGateway,
  );
  assert.equal(calls[1].reqPath, '/v1/credentials/register');
  assert.equal(calls[1].body.credentials[0].value, 'sk-test-v1');

  await submitMuseApiKeyAuth(
    'acc-1',
    { provider: 'notion', key: 'sk-builtin', sessionId: 'sess-1' },
    mockGateway,
  );
  assert.equal(calls[2].reqPath, '/api_key_auth/callback');
  assert.equal(calls[2].body.provider, 'notion');
});

test('MarkdownMessage handles api-key links via onOpenLink and layout styles prevent blank list/scroll regions', async () => {
  const linkUrl = 'api-key:axonhub?spec=abc123';
  const tokens = tokenizeInline(`点击 [填入 Key](${linkUrl}) 完成`, []);
  assert.ok(tokens.some(tok => tok.kind === 'link' && tok.url === linkUrl && tok.label === '填入 Key'));

  const opened = [];
  let tree;
  await act(async () => {
    tree = create(React.createElement(MarkdownMessage, {
      text: `- 第一项 [填入 Key](${linkUrl})`,
      users: [],
      baseStyle: {},
      onOpenLink: (url, label) => opened.push({ url, label }),
    }));
  });
  const linkNode = tree.root.findAll(n => typeof n.props?.onPress === 'function' && n.children?.includes('填入 Key'))[0];
  assert.ok(linkNode);
  linkNode.props.onPress();
  assert.deepEqual(opened, [{ url: linkUrl, label: '填入 Key' }]);

  const mdSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'MarkdownMessage.tsx'), 'utf8');
  assert.match(mdSrc, /listCopy:\s*\{\s*flexShrink:\s*1,\s*minWidth:\s*0\s*\}/);
  assert.doesNotMatch(mdSrc, /listCopy:\s*\{\s*flex:\s*1/);
  assert.match(mdSrc, /hScroll:\s*\{\s*flexGrow:\s*0,\s*flexShrink:\s*0\s*\}/);
  assert.match(mdSrc, /tableWrap:\s*\{[^}]*flexGrow:\s*0,\s*flexShrink:\s*0/);

  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  assert.match(chatSrc, /bubbleWrap:\s*\{[^}]*minWidth:\s*0/);
  assert.match(chatSrc, /muse-action-card-/);
  assert.match(chatSrc, /onOpenLink=\{handleOpenMarkdownLink\}/);
  assert.match(chatSrc, /musePromptDismissAliases/);
  assert.match(chatSrc, /lastMatchIdx >= 0 && lastMatchIdx < latestUserIdx/);

  const promptsHookSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'store', 'useMusePrompts.ts'), 'utf8');
  assert.match(promptsHookSrc, /HERMES_MUSE_DISMISSED_PROMPTS_V1/);
  assert.match(promptsHookSrc, /SecureStore\.getItemAsync/);
  assert.match(promptsHookSrc, /SecureStore\.setItemAsync/);

  const modalSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'MusePromptModal.tsx'), 'utf8');
  assert.match(modalSrc, /setMuseWidgetState/);
  assert.match(modalSrc, /credential_capture_completed:\s*true/);
});
