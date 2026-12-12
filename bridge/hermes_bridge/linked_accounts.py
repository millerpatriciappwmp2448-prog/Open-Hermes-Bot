"""Host-owned Cue and Muse connector mailboxes. No provider login or model keys."""

import hashlib
import secrets
import sqlite3
import time
from contextlib import contextmanager

from .config import ensure_state
from .profiles import BotError


class LinkedAccounts:
    def __init__(self, config):
        ensure_state(config)
        self.path = config.state_dir / 'linked-accounts.sqlite3'
        with self.db() as db:
            db.executescript('''
                CREATE TABLE IF NOT EXISTS accounts (
                    id TEXT PRIMARY KEY, provider TEXT NOT NULL, name TEXT NOT NULL,
                    digest TEXT UNIQUE NOT NULL, connected INTEGER NOT NULL DEFAULT 0,
                    window INTEGER NOT NULL DEFAULT 0, sends INTEGER NOT NULL DEFAULT 0,
                    shape TEXT NOT NULL DEFAULT 'cercle', color TEXT NOT NULL DEFAULT '#8b5cf6',
                    department TEXT NOT NULL DEFAULT '');
                CREATE TABLE IF NOT EXISTS mail (
                    id INTEGER PRIMARY KEY, sender TEXT NOT NULL, recipient TEXT NOT NULL,
                    message TEXT NOT NULL, created INTEGER NOT NULL);
                CREATE INDEX IF NOT EXISTS incoming ON mail(recipient, id);
                CREATE INDEX IF NOT EXISTS outgoing ON mail(sender, id);
                CREATE TABLE IF NOT EXISTS mail_cursor (
                    singleton INTEGER PRIMARY KEY CHECK (singleton=1), last_id INTEGER NOT NULL);
                INSERT OR IGNORE INTO mail_cursor(singleton,last_id)
                    SELECT 1, MAX(COALESCE(MAX(id),0), CAST(strftime('%s','now') AS INTEGER)*1000) FROM mail;
            ''')
            columns = {row['name'] for row in db.execute('PRAGMA table_info(accounts)')}
            if 'shape' not in columns:
                db.execute("ALTER TABLE accounts ADD COLUMN shape TEXT NOT NULL DEFAULT 'cercle'")
            if 'color' not in columns:
                db.execute("ALTER TABLE accounts ADD COLUMN color TEXT NOT NULL DEFAULT '#8b5cf6'")
            if 'department' not in columns:
                db.execute("ALTER TABLE accounts ADD COLUMN department TEXT NOT NULL DEFAULT ''")

    @contextmanager
    def db(self):
        db = sqlite3.connect(self.path)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    def create(self, body):
        provider, name = body.get('provider'), body.get('name')
        department = body.get('department', '')
        if set(body) - {'provider', 'name', 'shape', 'color', 'department'} or not {'provider', 'name'} <= set(body) or provider not in ('cue', 'muse') or not isinstance(name, str) or not 1 <= len(name.strip()) <= 80:
            raise BotError(400, 'bad_binding', 'Choose Cue or Muse and a name of 1–80 characters. Models are provider-managed.')
        if not isinstance(department, str) or len(department.strip()) > 40:
            raise BotError(400, 'bad_department', 'Department must be 40 characters or fewer.')
        shape = body.get('shape', 'cercle')
        color = body.get('color', '#8b5cf6')
        if shape not in {'cercle', 'galet', 'squircle', 'capsule', 'triangle', 'hexagone', 'nuage', 'goutte'}:
            raise BotError(400, 'bad_shape', 'Choose a supported bot shape.')
        if not isinstance(color, str) or len(color) != 7 or not color.startswith('#') or any(char not in '0123456789abcdefABCDEF' for char in color[1:]):
            raise BotError(400, 'bad_color', 'Choose a supported bot color.')
        account = 'linked:' + secrets.token_hex(12)
        token = 'hlink_' + secrets.token_urlsafe(32)
        with self.db() as db:
            db.execute('INSERT INTO accounts(id,provider,name,digest,shape,color,department) VALUES(?,?,?,?,?,?,?)',
                       (account, provider, name.strip(), hashlib.sha256(token.encode()).hexdigest(), shape, color, department.strip()))
        return {'id': account, 'token': token, 'shape': shape, 'color': color}

    def caller(self, token):
        if not token.startswith('hlink_'):
            return None
        with self.db() as db:
            row = db.execute('SELECT id FROM accounts WHERE digest=?', (hashlib.sha256(token.encode()).hexdigest(),)).fetchone()
            return row['id'] if row else None

    def accounts(self, connected_only=False):
        with self.db() as db:
            return [dict(row) for row in db.execute('SELECT id,provider,name,connected,shape,color,department FROM accounts WHERE connected OR NOT ? ORDER BY rowid', (connected_only,))]

    def connect(self, account):
        with self.db() as db:
            if not db.execute('UPDATE accounts SET connected=1 WHERE id=?', (account,)).rowcount:
                raise BotError(404, 'no_binding', 'Binding not found.')

    def update(self, account, body):
        if set(body) != {'department'} or not isinstance(body['department'], str) or len(body['department'].strip()) > 40:
            raise BotError(400, 'bad_department', 'Department must be 40 characters or fewer.')
        with self.db() as db:
            if not db.execute('UPDATE accounts SET department=? WHERE id=?', (body['department'].strip(), account)).rowcount:
                raise BotError(404, 'no_binding', 'Binding not found.')
            return dict(db.execute('SELECT id,provider,name,connected,shape,color,department FROM accounts WHERE id=?', (account,)).fetchone())

    def delete(self, account):
        with self.db() as db:
            if not db.execute('DELETE FROM accounts WHERE id=?', (account,)).rowcount:
                raise BotError(404, 'no_binding', 'Binding not found.')
            db.execute('DELETE FROM mail WHERE sender=? OR recipient=?', (account, account))

    @staticmethod
    def validate_message(message):
        if not isinstance(message, str) or not message.strip() or len(message) > 4000:
            raise BotError(400, 'bad_message', 'Send 1–4000 characters.')

    @staticmethod
    def require_connected(db, account):
        if not db.execute('SELECT 1 FROM accounts WHERE id=? AND connected', (account,)).fetchone():
            raise BotError(409, 'not_connected', 'Binding is missing or has not connected yet.')

    def reserve_send(self, account):
        with self.db() as db:
            now = int(time.time())
            if not db.execute('''UPDATE accounts SET sends=CASE WHEN window<=? THEN 1 ELSE sends+1 END,
                    window=CASE WHEN window<=? THEN ? ELSE window END
                    WHERE id=? AND connected AND (sends<30 OR window<=?)''',
                    (now, now, now+60, account, now)).rowcount:
                self.require_connected(db, account)
                raise BotError(429, 'send_limit', 'Too many messages. Try again in a minute.')

    def send(self, sender, recipient, message):
        self.validate_message(message)
        if sender == recipient:
            raise BotError(400, 'self', 'Choose a different recipient.')
        with self.db() as db:
            db.execute('BEGIN IMMEDIATE')
            for address in (sender, recipient):
                if address.startswith('linked:'):
                    self.require_connected(db, address)
            return self.enqueue(db, sender, recipient, message.strip())

    @staticmethod
    def enqueue(db, sender, recipient, message):
        db.execute('UPDATE mail_cursor SET last_id=last_id+1 WHERE singleton=1')
        cursor = db.execute('INSERT INTO mail(id,sender,recipient,message,created) SELECT last_id,?,?,?,? FROM mail_cursor WHERE singleton=1',
                            (sender, recipient, message, int(time.time())))
        return {'status': 'queued', 'id': cursor.lastrowid}

    def messages(self, account, after=None, inbox=False):
        with self.db() as db:
            if not db.execute('SELECT 1 FROM accounts WHERE id=?', (account,)).fetchone():
                raise BotError(404, 'no_binding', 'Binding not found.')
            where = 'recipient=?' if inbox else '(recipient=? OR sender=?)'
            args = [account] if inbox else [account, account]
            order = 'DESC' if after is None else 'ASC'
            rows = [dict(row) for row in db.execute(f'SELECT id,sender,recipient,message,created FROM mail WHERE {where} AND id>? ORDER BY id {order} LIMIT 50', (*args, after or 0))]
            return rows[::-1] if after is None else rows
