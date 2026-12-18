import unittest
from unittest.mock import patch

import test_bridge
import test_linked_accounts


class WorkgroupTests(unittest.TestCase):
    setUp = test_bridge.BridgeTest.setUp
    tearDown = test_bridge.BridgeTest.tearDown
    call = test_bridge.BridgeTest.call
    bind = test_linked_accounts.LinkedAccountApiTest.bind
    send = test_linked_accounts.LinkedAccountApiTest.send

    def group(self):
        cue,muse = self.bind('cue'), self.bind('muse')
        status,row=self.call('POST','/v1/workgroups',{'name':'Work','members':[cue['id'],muse['id']],'thread':'codex-chat'})
        self.assertEqual(status,201)
        return '/v1/workgroups/'+row['id'],row['id'],cue,muse

    def test_read_and_create_never_dispatch(self):
        with patch.object(self.server.bridge.codex,'call') as companion:
            self.assertEqual(self.call('GET','/v1/workgroups')[1],{'rooms':[]})
            path,room,cue,muse=self.group()
            self.assertEqual(self.call('GET',path)[1]['events'],[])
            self.assertEqual(self.call('GET',path,token=cue['token'])[0],401)
            self.assertEqual(self.call('GET','/v1/connector/inbox',token=cue['token'])[1]['messages'],[])
            self.assertEqual(self.call('POST',path+'/messages',{'message':'hello'})[0],202)
            self.assertEqual(self.send(muse,room,'hi all')[0],202)
            self.assertEqual([row['sender'] for row in self.call('GET',path)[1]['events']],['owner',muse['id']]);companion.assert_not_called()

    def test_group_can_select_and_dispatch_multiple_codex_sessions(self):
        cue=self.bind('cue')
        with patch.object(self.server.bridge.codex,'call') as companion:
            companion.side_effect=[
                {'observed':{'threadId':'chat-one','title':'Project One'}},
                {'observed':{'threadId':'chat-two','title':'Project Two'}},
                {'status':'sent'},
                {'status':'sent'},
            ]
            status,row=self.call('POST','/v1/workgroups',{
                'name':'Multi Codex','members':[cue['id']],'thread':'',
                'codexThreads':[{'id':'chat-one','title':'stale title'},{'id':'chat-two','title':'stale title'}],
            })
            self.assertEqual(status,201)
            room=row['id'];path='/v1/workgroups/'+room
            detail=self.call('GET',path)[1]
            self.assertEqual([(item['id'],item['name'],item['available']) for item in detail['members']], [
                (cue['id'],f"Cue · Work · {cue['id'][-6:]}",1),
                ('codex:chat-one','Codex · Project One',1),
                ('codex:chat-two','Codex · Project Two',1),
            ])
            one=self.call('POST',path+'/tasks',{'assignee':'codex:chat-one','message':'inspect one','requestId':'multi-chat-request-01'})
            two=self.call('POST',path+'/tasks',{'assignee':'codex:chat-two','message':'inspect two','requestId':'multi-chat-request-02'})
            self.assertEqual([call.args[2]['threadId'] for call in companion.call_args_list[2:]],['chat-one','chat-two'])
            self.assertNotEqual(one[1]['task'],two[1]['task'])
            self.assertTrue(one[1]['task'].startswith('hive-task:'))
            self.assertTrue(two[1]['task'].startswith('hive-task:'))

    def test_group_creation_validates_codex_selection_and_keeps_legacy_shape(self):
        cue=self.bind('cue')
        status,row=self.call('POST','/v1/workgroups',{'name':'Legacy','members':[cue['id']],'thread':'codex-chat'})
        self.assertEqual(status,201)
        self.assertEqual([m['id'] for m in self.call('GET','/v1/workgroups/'+row['id'])[1]['members']], [cue['id'],'codex'])
        bad=self.call('POST','/v1/workgroups',{'name':'Bad','members':[cue['id']],'thread':'','codexThreads':[{'id':'bad/id','title':'Bad'}]})
        self.assertEqual(bad[0],400)
        duplicate=self.call('POST','/v1/workgroups',{'name':'Dup','members':[],'thread':'','codexThreads':[{'id':'same','title':'One'},{'id':'same','title':'Two'}]})
        self.assertEqual(duplicate[0],400)

    def test_multichat_codex_task_result_sync_is_scoped_to_selected_thread(self):
        cue=self.bind('cue')
        with patch.object(self.server.bridge.codex,'call') as companion:
            companion.side_effect=[{'observed':{'threadId':'chat-one','title':'Project One'}},{'status':'sent'},
                                   {'observed':{'threadId':'chat-one','turnStatus':'completed','items':[
                                       {'type':'userMessage','text':'[task-outside]: unrelated'},
                                       {'type':'agentMessage','phase':'final_answer','text':'unrelated result'}]}},
                                   {'observed':{'threadId':'chat-one','turnStatus':'completed','items':[
                                       {'type':'userMessage','text':'[hive-task:00000000-0000-4000-8000-000000000001]\nOwner assignment'},
                                       {'type':'agentMessage','phase':'final_answer','text':'verified result'}]}}]
            status,row=self.call('POST','/v1/workgroups',{'name':'One','members':[cue['id']],'thread':'','codexThreads':[{'id':'chat-one','title':'Project One'}]})
            self.assertEqual(status,201)
            path='/v1/workgroups/'+row['id']
            with patch('hermes_bridge.workgroups.uuid.uuid4',return_value=__import__('uuid').UUID('00000000-0000-4000-8000-000000000001')):
                created=self.call('POST',path+'/tasks',{'assignee':'codex:chat-one','message':'check','requestId':'result-sync-01'})
            task=created[1]['task']
            self.assertEqual(task,'hive-task:00000000-0000-4000-8000-000000000001')
            self.assertEqual(self.call('POST',path+'/sync',{'task':task})[1]['status'],'unconfirmed')
            self.assertEqual(self.call('POST',path+'/sync',{'task':task})[1]['status'],'done')
            self.assertEqual(self.call('GET',path)[1]['events'][-1]['result'],'verified result')

    def test_membership_isolation_and_task_correlation(self):
        path,room,cue,muse=self.group();outsider=self.bind('cue')
        self.assertNotIn(room,[row['id'] for row in self.call('GET','/v1/connector/peers',token=outsider['token'])[1]['peers']])
        self.assertEqual(self.send(outsider,room)[0],403)
        self.assertEqual(self.call('POST',path+'/tasks',{'assignee':outsider['id'],'message':'x','requestId':'request-test-1'})[0],400)
        body={'assignee':cue['id'],'message':'review','requestId':'request-test-2'}
        status,result=self.call('POST',path+'/tasks',body);self.assertEqual(status,201);task=result['task']
        self.assertEqual(self.call('POST',path+'/tasks',body)[1]['task'],task)
        inbox=self.call('GET','/v1/connector/inbox',token=cue['token'])[1]['messages'];self.assertEqual([row['sender'] for row in inbox],[task]);self.assertIn('review',inbox[0]['message'])
        self.assertEqual(self.send(muse,task,'wrong')[0],403)
        self.assertEqual(self.send(cue,task,'finished')[0],202);self.assertEqual(self.send(cue,task,'finished')[0],202)
        self.assertEqual(self.send(cue,task,'changed')[0],409)
        self.assertEqual(len(self.call('GET','/v1/connector/inbox',token=muse['token'])[1]['messages']),1)
        self.assertEqual(self.call('GET',path)[1]['events'][0]['result'],'finished')
        self.call('DELETE','/v1/linked-accounts/'+cue['id']);self.assertEqual(self.send(cue,room)[0],401)
        self.assertEqual(self.call('POST',path+'/tasks',dict(body,requestId='request-test-3'))[0],409)

    def test_codex_delivers_once_and_never_imports_an_unrelated_turn(self):
        path,room,cue,muse=self.group();body={'assignee':'codex','message':'summarize','requestId':'request-test-1'}
        with patch.object(self.server.bridge.codex,'call',return_value={'status':'ambiguous'}) as companion:
            self.send(cue,room,'group context');self.send(cue,'owner','private note')
            task=self.call('POST',path+'/tasks',body)[1]['task'];self.call('POST',path+'/tasks',body)
            companion.assert_called_once();args=companion.call_args.args;self.assertEqual(args[:2],('POST','/send'));self.assertEqual(args[2]['threadId'],'codex-chat')
            self.assertIn('group context',args[2]['prompt']);self.assertNotIn('private note',args[2]['prompt'])
            self.assertEqual(self.call('GET',path)[1]['events'][-1]['status'],'uncertain')
            seen={'threadId':'codex-chat','turnStatus':'completed','items':[{'type':'userMessage','text':'private'},{'type':'agentMessage','phase':'final_answer','text':'private result'}]}
            companion.return_value={'observed':seen}
            self.assertEqual(self.call('POST',path+'/sync',{'task':task})[1]['status'],'unconfirmed');self.assertIsNone(self.call('GET',path)[1]['events'][-1]['result'])
            seen['items'][0]['text']=args[2]['prompt'];seen['items'][1]['text']='final group result'
            self.assertEqual(self.call('POST',path+'/sync',{'task':task})[1]['status'],'done')
            self.assertEqual(self.call('GET',path)[1]['events'][-1]['result'],'final group result')
            self.assertEqual(self.call('POST',path+'/sync',{'task':task})[1]['status'],'done')
            self.assertEqual(len(self.call('GET','/v1/connector/inbox',token=muse['token'])[1]['messages']),2)
