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
