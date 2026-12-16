const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const harness = require('./helpers/native-screen-harness.cjs');
const { ImeTextInput } = require('../src/components/ImeTextInput.tsx');
const { NativeAccountsScreen } = require('../src/screens/NativeAccountsScreen.tsx');
const { museNative } = require('../src/museNative.ts');
const { t } = require('../src/i18n/index.ts');

test('ImeTextInput stays uncontrolled on iOS during Chinese Pinyin typing and preserves marked text', async () => {
  const prevOs = harness.native.Platform.OS;
  harness.native.Platform.OS = 'ios';
  const calls = [];
  function ControlledHost() {
    const [val, setVal] = React.useState('初始');
    return React.createElement(ImeTextInput, {
      value: val,
      onChangeText: next => {
        calls.push(next);
        setVal(next);
      },
      placeholder: 'Bot 名称',
    });
  }
  let tree;
  try {
    await act(async () => {
      tree = create(React.createElement(ControlledHost));
    });
    const hostInputBefore = tree.root.findByType('TextInput');
    assert.equal(hostInputBefore.props.value, undefined, 'iOS TextInput must not receive controlled value');
    assert.equal(hostInputBefore.props.defaultValue, '初始');

    // Simulate iOS Pinyin composition progression followed by selecting Chinese characters.
    for (const step of ['y', 'yu', 'yue', '月亮助手']) {
      await act(async () => {
        tree.root.findByType('TextInput').props.onChangeText(step);
      });
    }
    const hostInputAfter = tree.root.findByType('TextInput');
    assert.equal(hostInputAfter, hostInputBefore, 'typing Pinyin/Hanzi must not remount TextInput');
    assert.equal(hostInputAfter.props.value, undefined);
    assert.deepEqual(calls, ['y', 'yu', 'yue', '月亮助手']);
  } finally {
    if (tree) await act(async () => tree.unmount());
    harness.native.Platform.OS = prevOs;
  }
});

test('ImeTextInput syncs external programmatic value changes (preset or clear) without breaking typing', async () => {
  const prevOs = harness.native.Platform.OS;
  harness.native.Platform.OS = 'ios';
  const nativeCalls = [];
  let setExternalValue;
  function Host() {
    const [val, setVal] = React.useState('Atlas');
    setExternalValue = setVal;
    return React.createElement(ImeTextInput, {
      value: val,
      onChangeText: setVal,
    });
  }
  let tree;
  try {
    await act(async () => {
      tree = create(React.createElement(Host), {
        createNodeMock: () => ({
          setNativeProps(patch) {
            nativeCalls.push(patch);
          },
        }),
      });
    });
    assert.equal(tree.root.findByType('TextInput').props.defaultValue, 'Atlas');

    await act(async () => {
      setExternalValue('总助');
    });
    assert.equal(tree.root.findByType('TextInput').props.defaultValue, '总助');
    assert.ok(nativeCalls.some(p => p.text === '总助'));

    await act(async () => {
      setExternalValue('');
    });
    assert.equal(tree.root.findByType('TextInput').props.defaultValue, '');
    assert.ok(nativeCalls.some(p => p.text === ''));
  } finally {
    if (tree) await act(async () => tree.unmount());
    harness.native.Platform.OS = prevOs;
  }
});

test('ImeTextInput commits uncommitted native text on onEndEditing when it differs from last change', async () => {
  const prevOs = harness.native.Platform.OS;
  harness.native.Platform.OS = 'ios';
  const committed = [];
  let tree;
  try {
    await act(async () => {
      tree = create(
        React.createElement(ImeTextInput, {
          value: '初始名',
          onChangeText: text => committed.push(text),
        }),
      );
    });
    await act(async () => {
      tree.root.findByType('TextInput').props.onEndEditing({ nativeEvent: { text: '中文机器人' } });
    });
    assert.deepEqual(committed, ['中文机器人']);
  } finally {
    if (tree) await act(async () => tree.unmount());
    harness.native.Platform.OS = prevOs;
  }
});

test('NativeAccountsScreen edits existing Muse Bot name to Chinese and persists the Chinese name', async () => {
  const prevOs = harness.native.Platform.OS;
  const origReq = museNative.request;
  const origGwReq = museNative.gatewayRequest;
  harness.native.Platform.OS = 'ios';
  const bindingKey = 'hermes.native.agent-bindings';
  const accountKey = 'hermes.muse.accounts';
  const botId = 'native:muse:acc-ime-1:acc-ime-1';
  const binding = {
    id: botId,
    provider: 'muse',
    accountId: 'acc-ime-1',
    agentId: 'acc-ime-1',
    sessionId: 'sess-ime-1',
    name: 'Muse (moon)',
    avatarShape: 'cercle',
    avatarColor: '#2563eb',
    avatarStyle: 'muse-live',
  };
  harness.savedPreferences.set(bindingKey, JSON.stringify([binding]));
  harness.savedPreferences.set(accountKey, JSON.stringify([{
    accountId: 'acc-ime-1',
    displayName: 'moon',
    email: 'moon@example.com',
    agents: [{ id: 'acc-ime-1', name: 'Muse (moon)', sessionId: 'sess-ime-1', isPrimary: true }],
  }]));
  museNative.request = async () => ({ status: 200, body: '{}' });
  museNative.gatewayRequest = async () => ({ status: 200, body: '{}' });

  const botUpdates = [];
  harness.setStore({
    prefs: {},
    connection: { status: 'connected' },
    reloadNativeBindings: async () => {},
    bots: [{
      id: botId,
      name: 'Muse (moon)',
      role: 'Muse',
      shape: 'cercle',
      color: '#2563eb',
      avatarStyle: 'muse-live',
      nativeBinding: binding,
    }],
    updateBot: async (id, patch) => {
      botUpdates.push({ id, patch });
    },
  });

  let tree;
  try {
    await act(async () => {
      tree = create(React.createElement(NativeAccountsScreen, { route: { params: {} } }));
    });
    await act(async () => { await new Promise(r => setTimeout(r, 30)); });

    const editBtn = tree.root.findAllByType('Pressable').find(
      node => node.props.accessibilityLabel === t('编辑 Bot 名称与头像'),
    );
    assert.ok(editBtn, 'expected edit bot button');
    await act(async () => {
      editBtn.props.onPress();
    });

    const nameInput = tree.root.findAllByType('TextInput').find(
      node => node.props.accessibilityLabel === t('Bot 名称'),
    );
    assert.ok(nameInput, 'expected Bot name TextInput');
    assert.equal(nameInput.props.value, undefined, 'Bot name input must stay uncontrolled on iOS');
    assert.equal(nameInput.props.defaultValue, 'Muse (moon)');

    await act(async () => {
      nameInput.props.onChangeText('月亮助手');
    });

    const saveBtn = tree.root.findAllByType('Pressable').find(
      node => node.props.accessibilityLabel === t('保存更改')
        || node.findAllByType('Text').some(text => text.props.children === t('保存更改')),
    );
    assert.ok(saveBtn && !saveBtn.props.disabled, 'expected enabled save button');
    await act(async () => {
      saveBtn.props.onPress();
    });
    await act(async () => { await new Promise(r => setTimeout(r, 30)); });

    assert.equal(botUpdates.length, 1);
    assert.equal(botUpdates[0].id, botId);
    assert.equal(botUpdates[0].patch.name, '月亮助手');

    const storedBindings = JSON.parse(harness.savedPreferences.get(bindingKey) || '[]');
    assert.equal(storedBindings[0]?.name, '月亮助手');
  } finally {
    if (tree) await act(async () => tree.unmount());
    museNative.request = origReq;
    museNative.gatewayRequest = origGwReq;
    harness.native.Platform.OS = prevOs;
    harness.savedPreferences.delete(bindingKey);
    harness.savedPreferences.delete(accountKey);
  }
});
