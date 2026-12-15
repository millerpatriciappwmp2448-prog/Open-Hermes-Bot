const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const React = require('react');
const { create, act } = require('react-test-renderer');
const harness = require('./helpers/native-screen-harness.cjs');

require.extensions['.ts'] = (module, filename) => {
  module._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    filename,
  );
};

require.extensions['.tsx'] = (module, filename) => {
  module._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText,
    filename,
  );
};

const {
  MUSE_VOICE_METACONFIG_FLAG,
  parseMuseVoiceMetaConfig,
  parseMuseVmTypeFromSession,
  resolveMuseVoiceCapability,
  probeMuseVoiceCallCapability,
} = require('../src/museVoiceCapability.ts');
const { museNative } = require('../src/museNative.ts');
const { refreshMuseAccountVoiceCapability } = require('../src/nativeAgents.ts');
const { NativeAccountsScreen } = require('../src/screens/NativeAccountsScreen.tsx');

async function main() {
  assert.equal(MUSE_VOICE_METACONFIG_FLAG, '572a7c97');

  // 1. parseMuseVoiceMetaConfig across escaped RSC, unescaped JSON, and logged-out empty {}
  assert.deepEqual(
    parseMuseVoiceMetaConfig('54:{\\"values\\":{\\"572a7c97\\":true,\\"other\\":false},\\"loggingIds\\":{}}'),
    { voiceFlag: true, hasFlags: true },
  );
  assert.deepEqual(
    parseMuseVoiceMetaConfig('{"values":{"572a7c97":false,"abc":1},"loggingIds":{}}'),
    { voiceFlag: false, hasFlags: true },
  );
  assert.deepEqual(
    parseMuseVoiceMetaConfig('54:{\\"values\\":{},\\"loggingIds\\":{}}'),
    { hasFlags: false },
  );

  // 2. parseMuseVmTypeFromSession
  assert.equal(parseMuseVmTypeFromSession(JSON.stringify({ vm_type: 'hatch_vm' })), 'hatch_vm');
  assert.equal(parseMuseVmTypeFromSession(JSON.stringify({ vm_type: 'hatch_cvm' })), 'hatch_cvm');
  assert.equal(
    parseMuseVmTypeFromSession(JSON.stringify({ cvm_eligibility: { defaultVm: { vmType: 'hatch_cvm' } } })),
    'hatch_cvm',
  );
  assert.equal(
    parseMuseVmTypeFromSession(JSON.stringify({ vms: [{ vm_type: 'hatch_cvm' }, { vm_type: 'hatch_vm', is_preferred: true }] })),
    'hatch_vm',
  );

  // 3. resolveMuseVoiceCapability
  assert.deepEqual(
    resolveMuseVoiceCapability({
      html: '54:{\\"values\\":{\\"572a7c97\\":true},\\"loggingIds\\":{}}',
      sessionBody: JSON.stringify({ vm_type: 'hatch_vm' }),
    }),
    { voiceCallEnabled: true, vmType: 'hatch_vm' },
  );
  assert.deepEqual(
    resolveMuseVoiceCapability({
      html: '54:{\\"values\\":{\\"572a7c97\\":false},\\"loggingIds\\":{}}',
      sessionBody: JSON.stringify({ vm_type: 'hatch_vm' }),
    }),
    { voiceCallEnabled: false, vmType: 'hatch_vm' },
  );
  assert.deepEqual(
    resolveMuseVoiceCapability({
      html: '54:{\\"values\\":{\\"572a7c97\\":true},\\"loggingIds\\":{}}',
      sessionBody: JSON.stringify({ vm_type: 'hatch_cvm' }),
    }),
    { voiceCallEnabled: false, vmType: 'hatch_cvm' },
  );
  assert.deepEqual(
    resolveMuseVoiceCapability({
      html: '54:{\\"values\\":{},\\"loggingIds\\":{}}',
      sessionBody: '{}',
    }),
    {},
  );

  // 4. probeMuseVoiceCallCapability via mock requestFn
  const requestedPaths = [];
  const probed = await probeMuseVoiceCallCapability('acc-probe', async (_id, reqPath, method) => {
    requestedPaths.push({ reqPath, method });
    if (reqPath === '/api/session?vm_state=live') {
      return { status: 200, body: JSON.stringify({ vm_type: 'hatch_vm' }) };
    }
    if (reqPath === '/') {
      return { status: 200, body: '<script>self.__next_f.push([1,"54:{\\"values\\":{\\"572a7c97\\":true},\\"loggingIds\\":{}}"])</script>' };
    }
    return { status: 404, body: '{}' };
  });
  assert.deepEqual(probed, { voiceCallEnabled: true, vmType: 'hatch_vm' });
  assert.equal(requestedPaths.length, 2);

  // 5. refreshMuseAccountVoiceCapability persists to SecureStore and NativeAccountsScreen renders on/off/unknown badges
  harness.setStore({
    bots: [],
    threads: [],
    messages: {},
    connection: { status: 'connected', url: 'https://bridge.local', device: 'iPhone', model: '', provider: '' },
    prefs: { connected: true, host: 'https://bridge.local' },
    loadCodexStatus: async () => ({ enabled: false, state: 'stopped' }),
    loadCodexChats: async () => ({ projects: [], sections: [], threads: [] }),
    reloadNativeBindings: async () => {},
  });

  harness.savedPreferences.set('hermes.cue.accounts', JSON.stringify([]));
  harness.savedPreferences.set(
    'hermes.muse.accounts',
    JSON.stringify([
      {
        accountId: 'acc-voice-on',
        displayName: 'Alpha',
        email: 'alpha@muse.ai',
        sessionStoreId: 'store-on',
        signedInAt: Date.now(),
        sessions: [{ id: 's-on', title: 'Alpha' }],
        voiceCallEnabled: true,
        vmType: 'hatch_vm',
      },
      {
        accountId: 'acc-voice-off',
        displayName: 'Beta',
        email: 'beta@muse.ai',
        sessionStoreId: 'store-off',
        signedInAt: Date.now(),
        sessions: [{ id: 's-off', title: 'Beta' }],
        voiceCallEnabled: false,
        vmType: 'hatch_vm',
      },
      {
        accountId: 'acc-voice-unknown',
        displayName: 'Gamma',
        email: 'gamma@muse.ai',
        sessionStoreId: 'store-unk',
        signedInAt: Date.now(),
        sessions: [{ id: 's-unk', title: 'Gamma' }],
      },
    ]),
  );

  museNative.request = async (accId, reqPath) => {
    if (accId === 'acc-voice-unknown' && reqPath === '/api/session?vm_state=live') {
      return { status: 200, body: JSON.stringify({ vm_type: 'hatch_cvm' }) };
    }
    if (reqPath === '/api/session?vm_state=live') {
      return { status: 200, body: JSON.stringify({ vm_type: 'hatch_vm' }) };
    }
    if (reqPath === '/') {
      return { status: 200, body: '54:{\\"values\\":{},\\"loggingIds\\":{}}' };
    }
    return { status: 200, body: '{}' };
  };

  let tree;
  try {
    await act(async () => {
      tree = create(
        React.createElement(NativeAccountsScreen, {
          navigation: { navigate: () => {}, goBack: () => {}, setOptions: () => {}, addListener: () => () => {} },
          route: { key: 'na', name: 'NativeAccounts', params: undefined },
        }),
        { createNodeMock: harness.createNodeMock },
      );
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 60));
    });

    assert.ok(tree.root.findByProps({ testID: 'muse-voice-badge-on-acc-voice-on' }), 'Must render green phone icon when voiceCallEnabled=true');
    assert.ok(tree.root.findByProps({ testID: 'muse-voice-badge-off-acc-voice-off' }), 'Must render muted phone-off icon when voiceCallEnabled=false');
    assert.equal(tree.root.findAllByProps({ testID: 'muse-voice-badge-on-acc-voice-unknown' }).length, 0, 'Must hide on-badge when unknown');
    assert.equal(tree.root.findAllByProps({ testID: 'muse-voice-badge-off-acc-voice-unknown' }).length, 0, 'Must hide off-badge when unknown');

    const persistedChange = await refreshMuseAccountVoiceCapability('acc-voice-unknown', { force: true });
    assert.equal(persistedChange, true);
    const updatedAccounts = JSON.parse(harness.savedPreferences.get('hermes.muse.accounts'));
    const gamma = updatedAccounts.find(row => row.accountId === 'acc-voice-unknown');
    assert.equal(gamma.voiceCallEnabled, false);
    assert.equal(gamma.vmType, 'hatch_cvm');
  } finally {
    if (tree) await act(async () => tree.unmount());
    delete museNative.request;
    harness.savedPreferences.delete('hermes.muse.accounts');
    harness.savedPreferences.delete('hermes.cue.accounts');
  }

  console.log('PASS: Muse per-account voice capability parser, probe, persistence, and NativeAccountsScreen badge');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
