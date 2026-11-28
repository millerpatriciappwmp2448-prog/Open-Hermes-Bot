const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const harness = require('./helpers/native-screen-harness.cjs');
const { DepartmentsScreen } = require('../src/screens/DepartmentsScreen.tsx');
const { PrimaryButton, Field, Row } = require('../src/components/UI.tsx');
const { t } = require('../src/i18n/index.ts');

test('departments can be created, renamed, assigned and deleted without changing the chat list', async () => {
  harness.savedPreferences.clear();
  const bots = [{ id: 'native:cue:a:one', name: 'Cue One', role: 'Cue', section: undefined }];
  const updates = [];
  harness.setStore({ bots, updateBot: async (id, patch) => { updates.push([id, patch]); Object.assign(bots.find(bot => bot.id === id), patch); } });
  let tree;
  await act(async () => { tree = create(React.createElement(DepartmentsScreen)); });
  const find = (type, key, value) => tree.root.findAllByType(type).find(item => item.props[key] === value);
  const press = async (type, key, value) => {
    const item = find(type, key, value);
    assert.ok(item && !item.props.disabled, `expected enabled ${type} ${key}=${value}`);
    await act(async () => item.props.onPress());
  };
  try {
    await act(async () => find(Field, 'label', t('新部门名称')).props.onChange('研究组'));
    await press(PrimaryButton, 'label', t('创建部门'));
    assert.deepEqual(JSON.parse(harness.savedPreferences.get('hermes.mobile.departments')), ['研究组']);
    await press('Pressable', 'accessibilityLabel', `Cue One · 研究组`);
    assert.deepEqual(updates.at(-1), ['native:cue:a:one', { section: '研究组' }]);
    await press('Pressable', 'accessibilityLabel', `${t('重命名部门')} 研究组`);
    await act(async () => find(Field, 'label', t('重命名部门')).props.onChange('产品组'));
    await press(PrimaryButton, 'label', t('保存部门名称'));
    assert.deepEqual(updates.at(-1), ['native:cue:a:one', { section: '产品组' }]);
    assert.deepEqual(JSON.parse(harness.savedPreferences.get('hermes.mobile.departments')), ['产品组']);
    await press('Pressable', 'accessibilityLabel', `${t('重命名部门')} 产品组`);
    await press('Pressable', 'accessibilityLabel', `${t('删除部门')} 产品组`);
    const alert = harness.alerts.at(-1);
    assert.equal(alert[0], t('删除部门'));
    await act(async () => alert[2][1].onPress());
    assert.deepEqual(updates.at(-1), ['native:cue:a:one', { section: '' }]);
    assert.deepEqual(JSON.parse(harness.savedPreferences.get('hermes.mobile.departments')), []);
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});