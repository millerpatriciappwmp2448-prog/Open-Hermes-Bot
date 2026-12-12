const assert = require('node:assert/strict');
const {test} = require('node:test');
const React = require('react');
const {act, create} = require('react-test-renderer');
const harness = require('./helpers/native-screen-harness.cjs');
const {LinkedAccountsScreen} = require('../src/screens/LinkedAccountsScreen.tsx');
const {PrimaryButton, Field, Segmented, ConfirmBlock, Row} = require('../src/components/UI.tsx');
const {t} = require('../src/i18n/index.ts');

test('binds separate external accounts without model selection, addresses chat by id and confirms revocation', async () => {
  const rows = [{id: 'linked:first', provider: 'muse', name: 'Work', connected: 1}];
  const calls = [];
  const api = {
    list: async () => ({accounts: [...rows]}), history: async () => ({messages: []}),
    create: async (provider, name) => { rows.push({id: 'linked:second', provider, name, connected: 0}); return {id: 'linked:second', token: 'fixture-only'}; },
    send: async (...args) => calls.push(args), remove: async id => { calls.push(id); rows.splice(rows.findIndex(row => row.id === id), 1); },
  };
  harness.setStore({connection: {status: 'connected', url: 'https://bridge.test'}, withLinkedAccounts: run => run(api)});
  let tree;
  await act(async () => { tree = create(React.createElement(LinkedAccountsScreen, {route: {params: undefined}})); });
  const control = (type, prop, value) => tree.root.findAllByType(type).find(item => item.props[prop] === value);
  const button = text => control(PrimaryButton, 'label', t(text));
  try {
    await act(async () => tree.root.findByType(Segmented).props.onChange('muse'));
    await act(async () => control(Field, 'label', t('账号备注')).props.onChange('Work'));
    await act(async () => button('创建绑定').props.onPress());
    assert.deepEqual(rows.map(row => row.provider), ['muse', 'muse']);
    assert.ok(!JSON.stringify(tree.toJSON()).includes('fixture-only'));
    await act(async () => button('显示绑定密钥').props.onPress());
    assert.ok(JSON.stringify(tree.toJSON()).includes('fixture-only'));
    assert.equal(control(Field, 'label', t('发给此账号')), undefined);
    await act(async () => tree.root.findAllByType(Row).find(row => row.props.meta?.includes('first')).props.onPress());
    await act(async () => control(Field, 'label', t('发给此账号')).props.onChange('hello'));
    await act(async () => button('发送').props.onPress());
    assert.deepEqual(calls, [['linked:first', 'hello']]);
    await act(async () => button('解除绑定').props.onPress());
    assert.equal(calls.length, 1);
    await act(async () => tree.root.findByType(ConfirmBlock).props.onConfirm());
    assert.deepEqual(calls[1], 'linked:first');
    assert.deepEqual(rows.map(row => row.id), ['linked:second']);
  } finally { await act(async () => tree.unmount()); }
});
