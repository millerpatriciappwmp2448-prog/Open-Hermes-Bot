const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const harness = require('./helpers/native-screen-harness.cjs');
const { DepartmentsScreen } = require('../src/screens/DepartmentsScreen.tsx');
const {
  COLLAPSED_SECTIONS_KEY,
  DEPARTMENTS_KEY,
  departmentAccent,
  normalizeDepartmentName,
  readLocalBotSections,
  registerDepartment,
  writeLocalBotSection,
} = require('../src/departments.ts');
const { PrimaryButton, Field } = require('../src/components/UI.tsx');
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
    assert.deepEqual(JSON.parse(harness.savedPreferences.get(DEPARTMENTS_KEY)), ['研究组']);
    await press('Pressable', 'accessibilityLabel', `Cue One · 研究组`);
    assert.deepEqual(updates.at(-1), ['native:cue:a:one', { section: '研究组' }]);

    // Collapsed section state should migrate on rename and clear on delete.
    harness.savedPreferences.set(COLLAPSED_SECTIONS_KEY, JSON.stringify({ '研究组': true }));

    await press('Pressable', 'accessibilityLabel', `${t('重命名部门')} 研究组`);
    await act(async () => find(Field, 'label', t('重命名部门')).props.onChange('产品组'));
    await press(PrimaryButton, 'label', t('保存部门名称'));
    assert.deepEqual(updates.at(-1), ['native:cue:a:one', { section: '产品组' }]);
    assert.deepEqual(JSON.parse(harness.savedPreferences.get(DEPARTMENTS_KEY)), ['产品组']);
    assert.deepEqual(JSON.parse(harness.savedPreferences.get(COLLAPSED_SECTIONS_KEY)), { '产品组': true });

    // Deleting the department currently being renamed exits rename mode cleanly.
    await press('Pressable', 'accessibilityLabel', `${t('重命名部门')} 产品组`);
    assert.ok(find(Field, 'label', t('重命名部门')));
    await press('Pressable', 'accessibilityLabel', `${t('删除部门')} 产品组`);
    const alert = harness.alerts.at(-1);
    assert.equal(alert[0], t('删除部门'));
    await act(async () => alert[2][1].onPress());
    assert.deepEqual(updates.at(-1), ['native:cue:a:one', { section: '' }]);
    assert.deepEqual(JSON.parse(harness.savedPreferences.get(DEPARTMENTS_KEY)), []);
    assert.deepEqual(JSON.parse(harness.savedPreferences.get(COLLAPSED_SECTIONS_KEY)), {});
    assert.ok(find(Field, 'label', t('新部门名称')), 'deleting the edited department should exit rename mode');
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});

test('existing bot departments load even when hermes.mobile.departments is initially empty, and cancel/duplicate guards work', async () => {
  harness.savedPreferences.clear();
  const bots = [
    { id: 'bot-a', name: 'Atlas', role: 'Hermes', section: '运营组', shape: 'capsule', color: '#8b5cf6' },
    { id: 'bot-b', name: 'Muse One', role: 'Muse', section: undefined, shape: 'cercle', color: '#2563eb' },
  ];
  const updates = [];
  harness.setStore({
    bots,
    updateBot: async (id, patch) => {
      updates.push([id, patch]);
      Object.assign(bots.find(bot => bot.id === id), { section: patch.section || undefined });
    },
  });
  let tree;
  await act(async () => { tree = create(React.createElement(DepartmentsScreen)); });
  const find = (type, key, value) => tree.root.findAllByType(type).find(item => item.props[key] === value);
  try {
    // Existing bot.section must appear even though DEPARTMENTS_KEY was never written.
    const renameBtn = find('Pressable', 'accessibilityLabel', `${t('重命名部门')} 运营组`);
    assert.ok(renameBtn, 'existing bot section must render even when SecureStore key is empty');

    // Duplicate name disables creation and renders validation feedback.
    await act(async () => find(Field, 'label', t('新部门名称')).props.onChange('  运营组  '));
    assert.equal(find(PrimaryButton, 'label', t('创建部门')).props.disabled, true);
    const validation = tree.root.findAllByType('Text').find(node => node.props.children === t('该部门名称已存在。'));
    assert.ok(validation, 'duplicate department name should show inline validation feedback');

    // Enter rename mode, then cancel back to create mode cleanly.
    await act(async () => renameBtn.props.onPress());
    assert.ok(find(Field, 'label', t('重命名部门')));
    const cancelBtn = find('Pressable', 'accessibilityLabel', t('取消编辑'));
    assert.ok(cancelBtn, 'cancel edit button should appear in rename mode');
    await act(async () => cancelBtn.props.onPress());
    assert.ok(find(Field, 'label', t('新部门名称')));

    // Assign another bot to the discovered department.
    const assignBtn = find('Pressable', 'accessibilityLabel', 'Muse One · 运营组');
    assert.ok(assignBtn && !assignBtn.props.disabled);
    await act(async () => assignBtn.props.onPress());
    assert.deepEqual(updates.at(-1), ['bot-b', { section: '运营组' }]);
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});

test('department storage helpers normalize, deduplicate, color-hash, and persist local bot sections', async () => {
  harness.savedPreferences.clear();
  assert.equal(normalizeDepartmentName('  AI   研究组  '), 'AI 研究组');
  assert.equal(departmentAccent('研究组'), departmentAccent('  研究组 '));

  await registerDepartment('研究组');
  await registerDepartment('  研究组  ');
  await registerDepartment('产品组');
  assert.deepEqual(JSON.parse(harness.savedPreferences.get(DEPARTMENTS_KEY)), ['产品组', '研究组']);

  await writeLocalBotSection('bot-1', '研究组');
  assert.deepEqual(await readLocalBotSections(), { 'bot-1': '研究组' });
  await writeLocalBotSection('bot-1', '');
  assert.deepEqual(await readLocalBotSections(), {});
});
