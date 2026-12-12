const assert = require('node:assert/strict');
const {test} = require('node:test');
const React = require('react');
const {act,create} = require('react-test-renderer');
const harness = require('./helpers/native-screen-harness.cjs');
const {WorkgroupsScreen} = require('../src/screens/WorkgroupsScreen.tsx');
const {PrimaryButton,Field,Row} = require('../src/components/UI.tsx');
const {CodexChatPicker} = require('../src/components/CodexChatPicker.tsx');
const {t} = require('../src/i18n/index.ts');

test('workgroups need explicit creation, selected membership and an explicit assignment', async () => {
  const writes=[];
  const accounts=['cue','muse'].map(provider=>({provider,id:`linked:${provider}`,name:'Same',connected:1}));
  const api={rooms:async()=>({rooms:[]}), list:async()=>({accounts}), room:async()=>({events:[],members:[{id:'codex',name:'Codex',available:1}]}),
    createRoom:async(...args)=>{writes.push(args);return {id:'room:test'};}, roomAction:async(...args)=>{writes.push(args);return {};}};
  harness.setStore({connection:{status:'connected',url:'https://bridge.test'}, withLinkedAccounts:run=>run(api),loadCodexChats:async()=>({threads:[],sections:[],projects:[]})});
  let tree;
  await act(async()=>{tree=create(React.createElement(WorkgroupsScreen,{route:{params:{}},navigation:{}}));});
  const find=(type,key,value)=>tree.root.findAllByType(type).find(item=>item.props[key]===value);
  const press=async(type,key,value)=>{const item=find(type,key,value);assert.ok(item && !item.props.disabled);await act(async()=>item.props.onPress());};
  try {
    await press(PrimaryButton,'label',t('新建任务群'));
    await act(async()=>find(Field,'label',t('群组名称')).props.onChange('Room'));
    for(const account of accounts) await press(Row,'name',`${account.provider.toUpperCase()} · Same`);
    await press(Row,'name','Codex');await act(async()=>tree.root.findByType(CodexChatPicker).props.onSelect({id:'desktop-chat',title:'Project'}));
    assert.deepEqual(writes,[]); await press(PrimaryButton,'label',t('创建任务群'));
    assert.deepEqual(writes,[['Room',['linked:cue','linked:muse'],'desktop-chat']]);
    await press(Row,'name','Codex'); await act(async()=>find(Field,'label',t('任务内容')).props.onChange('review'));
    await press(PrimaryButton,'label',t('分配任务'));assert.equal(writes.length,2);
    assert.equal(writes[1][1],'tasks');assert.equal(writes[1][2].assignee,'codex');assert.equal(writes[1][2].message,'review');assert.ok(writes[1][2].requestId);
  } finally { await act(async()=>tree.unmount()); }
});
