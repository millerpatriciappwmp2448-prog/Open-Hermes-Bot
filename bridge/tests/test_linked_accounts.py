import json
import sqlite3
import unittest
from dataclasses import replace
from unittest.mock import patch

import test_bridge
from hermes_bridge.config import load
from hermes_bridge.linked_accounts import LinkedAccounts


class LinkedAccountApiTest(unittest.TestCase):
    setUp = test_bridge.BridgeTest.setUp
    tearDown = test_bridge.BridgeTest.tearDown
    call = test_bridge.BridgeTest.call

    def bind(self, provider, name='Work', activate=True):
        status, row = self.call('POST', '/v1/linked-accounts', {'provider': provider, 'name': name})
        self.assertEqual(status, 201, row)
        if activate:
            status, result = self.call('POST', '/v1/connector/connect', token=row['token'])
            self.assertEqual((status, result['id']), (200, row['id']))
        return row

    def send(self, account, target, message='Hello'):
        return self.call('POST', '/v1/connector/send', {'to': target, 'message': message}, token=account['token'])

    def test_inboxes_are_separate_and_survive_reopen(self):
        accounts = [self.bind(provider) for provider in ('cue', 'muse', 'cue', 'muse')]
        cue, muse, other_cue, other_muse = accounts
        for sender, target in ((cue, muse), (muse, cue), (cue, other_cue), (muse, other_muse)):
            status, result = self.send(sender, target['id'])
            self.assertEqual(status, 202, result)
            page = self.call('GET', '/v1/connector/inbox', token=target['token'])[1]['messages']
            self.assertEqual([(row['id'], row['sender']) for row in page], [(result['id'], sender['id'])])
            self.assertFalse(self.call('GET', f"/v1/connector/inbox?after={result['id']}", token=target['token'])[1]['messages'])
        url = '/v1/linked-accounts/' + cue['id'].replace(':', '%3A') + '/messages'
        self.assertEqual(self.call('POST', url, {'message': 'Only for you'})[0], 202)
        self.assertEqual(self.send(cue, 'owner', 'My reply')[0], 202)
        self.assertEqual(self.call('GET', url)[1]['messages'][-1]['message'], 'My reply')
        self.assertEqual(LinkedAccounts(self.config).caller(cue['token']), cue['id'])
        self.assertNotIn(cue['token'].encode(), (self.state / 'linked-accounts.sqlite3').read_bytes())
        self.assertNotIn('Only for you', json.dumps(self.call('GET', '/v1/connector/inbox', token=muse['token'])))

    def test_auth_activation_and_revocation(self):
        account = self.bind('cue', activate=False)
        url = '/v1/linked-accounts/' + account['id']
        self.assertEqual(self.call('POST', url + '/messages', {'message': 'wait'})[0], 409)
        self.assertEqual(self.call('GET', '/v1/connector/peers', token=account['token'])[0], 409)
        self.assertEqual(self.call('GET', '/v1/connector/inbox')[0], 401)
        self.assertEqual(self.call('GET', '/v1/linked-accounts', token=account['token'])[0], 401)
        self.assertEqual(self.call('GET', '/v1/linked-accounts', token=False)[0], 401)
        self.assertEqual(self.call('GET', url + '/messages', token=account['token'])[0], 401)
        self.assertEqual(self.call('POST', '/v1/connector/connect', token=account['token'])[0], 200)
        self.assertEqual(self.send(account, 'hermes:default')[0], 403)
        self.assertEqual(self.call('DELETE', url)[0], 200)
        self.assertEqual(self.send(account, 'owner')[0], 401)
        self.assertEqual(self.call('GET', url + '/messages')[0], 404)

    def test_department_metadata_is_validated_and_survives_reopen(self):
        status, account = self.call('POST', '/v1/linked-accounts', {
            'provider': 'muse', 'name': 'Research Muse', 'department': 'Research',
        })
        self.assertEqual(status, 201)
        self.assertEqual(self.call('GET', '/v1/linked-accounts')[1]['accounts'][0]['department'], 'Research')
        url = '/v1/linked-accounts/' + account['id'].replace(':', '%3A')
        status, updated = self.call('PATCH', url, {'department': 'Review'})
        self.assertEqual((status, updated['account']['department']), (200, 'Review'))
        self.assertEqual(LinkedAccounts(self.config).accounts()[0]['department'], 'Review')
        self.assertEqual(self.call('PATCH', url, {'department': 'x' * 41})[0], 400)

    def test_unlinking_sender_does_not_hide_new_mail_after_saved_cursor(self):
        reader, departing = self.bind('cue'), self.bind('muse')
        status, sent = self.send(departing, reader['id'], 'Before unlinking')
        self.assertEqual(status, 202)
        cursor = self.call('GET', '/v1/connector/inbox', token=reader['token'])[1]['messages'][-1]['id']
        self.assertEqual(cursor, sent['id'])
        self.assertEqual(self.call('DELETE', '/v1/linked-accounts/' + departing['id'])[0], 200)
        url = '/v1/linked-accounts/' + reader['id'] + '/messages'
        self.assertEqual(self.call('POST', url, {'message': 'After unlinking'})[0], 202)
        page = self.call('GET', f'/v1/connector/inbox?after={cursor}', token=reader['token'])[1]['messages']
        self.assertEqual([row['message'] for row in page], ['After unlinking'])

    def test_upgrade_preserves_old_messages_and_advances_past_deleted_cursor(self):
        reader = self.bind('cue')
        db = sqlite3.connect(self.state / 'linked-accounts.sqlite3')
        try:
            with db:
                db.execute('DROP TABLE mail_cursor')
                db.execute('INSERT INTO mail VALUES(7,?,?,?,0)', ('owner', reader['id'], 'old message'))
        finally:
            db.close()
        upgraded = LinkedAccounts(self.config)
        self.assertEqual(upgraded.messages(reader['id'])[0]['id'], 7)
        first = upgraded.send('owner', reader['id'], 'after upgrade')['id']
        self.assertGreater(first, 8)
        reopened = LinkedAccounts(self.config)
        second = reopened.send('owner', reader['id'], 'after restart')['id']
        self.assertEqual([row['id'] for row in reopened.messages(reader['id'], after=8, inbox=True)], [first, second])

    @patch('hermes_bridge.profiles.hot_serve')
    def test_hermes_bidirectional_with_opt_in(self, _hot):
        muse = self.bind('muse')
        self.assertEqual(self.call('PUT', '/v1/bots/nova/permissions', {'crossSpace': True})[0], 200)
        agent = (self.state / 'agent-tools' / 'nova.token').read_text().strip()
        listing = self.call('POST', '/v1/agents/tool', {'name': 'list_agents'}, token=agent)[1]
        self.assertIn(muse['id'], [row['id'] for row in listing['result']['agents']])
        args = {'agent': muse['id'], 'message': 'Hi Muse'}
        status, result = self.call('POST', '/v1/agents/tool', {'name': 'message_agent', 'arguments': args}, token=agent)
        self.assertEqual((status, result['result']['status']), (200, 'queued'))
        row = self.call('GET', '/v1/connector/inbox', token=muse['token'])[1]['messages'][0]
        self.assertEqual(row['sender'], 'hermes:nova')
        status, reply = self.send(muse, row['sender'], 'Hello from Muse')
        self.assertEqual((status, reply['reply']), (200, 'Deploy 412 is green.'))
        self.assertIn('a linked external agent', self.fake.last_turn['body']['message'])
        self.call('PUT', '/v1/bots/nova/permissions', {'crossSpace': False})
        self.assertEqual(self.send(muse, row['sender'])[0], 403)

    def test_connector_contract_rejects_model_and_sender_overrides(self):
        status, schema = self.call('GET', '/v1/connector/openapi.json', token=False)
        self.assertEqual(status, 200)
        self.assertTrue(all(path.startswith('/v1/connector/') for path in schema['paths']))
        self.assertEqual(self.call('POST', '/v1/linked-accounts', {'provider': 'muse', 'name': 'Me', 'model': 'override'})[0], 400)
        account = self.bind('muse')
        for extra in ({'model': 'override'}, {'sender': 'owner'}):
            self.assertEqual(self.call('POST', '/v1/connector/send', dict(to='owner', message='Hi', **extra), token=account['token'])[0], 400)

    def test_connector_origin_consistent_for_phone_and_external_tools(self):
        config_file = self.state / 'connector-config.json'
        config_file.write_text(json.dumps({'connector_origin': 'https://relay.example.test/'}))
        self.assertEqual(load(config_file).connector_origin, 'https://relay.example.test')
        with patch.dict('os.environ', {'HERMES_BRIDGE_CONNECTOR_ORIGIN': 'https://external.example.test'}):
            origin = load(config_file).connector_origin
        self.server.bridge.config = replace(self.config, connector_origin=origin)
        schema = self.call('GET', '/v1/connector/openapi.json', headers={'X-Forwarded-Host': 'untrusted.example'}, token=False)[1]
        self.assertEqual(schema['servers'], [{'url': 'https://external.example.test'}])
        self.assertEqual(self.bind('cue')['schemaUrl'], origin + '/v1/connector/openapi.json')
        for invalid in ('http://relay.example', 'https://user@relay.example', 'https://relay.example/?token=x'):
            with patch.dict('os.environ', {'HERMES_BRIDGE_CONNECTOR_ORIGIN': invalid}), self.assertRaises(ValueError):
                load(config_file)
