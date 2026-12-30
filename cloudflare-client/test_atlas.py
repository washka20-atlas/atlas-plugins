"""Подписанные правки и ответ в ветке между двумя временными библиотеками Атласа."""
from contextlib import ExitStack
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import test_channel
from channel import CHUNK, MAX_PACKET

APP = Path(__file__).resolve().parents[2] / 'ArtifactCanvas'


class AtlasChannelTest(unittest.TestCase):
    tickets = test_channel.RelayTests.tickets
    pair = test_channel.RelayTests.pair

    def test_edit_and_reply(self):
        stack = self.enterContext(ExitStack())
        stack.enter_context(patch.dict(os.environ, ATLAS_TESTING='1',
                                       ATLAS_INTERNET_BINARY='', ATLAS_RELAY_BINARY=''))
        stack.enter_context(patch.object(sys, 'path', [str(APP / 'macOS'), str(APP), *sys.path]))
        import collaboration
        import team_changes
        import team_store
        import transport

        self.assertEqual(MAX_PACKET, transport.MAX_JSON)
        self.url, self.secret = stack.enter_context(test_channel.endpoint())
        self.assertTrue(self.url.startswith('ws://127.0.0.1:') or self.url == os.environ.get('ATLAS_TEST_RELAY'))
        left, right = self.pair(stack)
        project = team_store.uid()
        board = 'shared-' + project
        original = dict(key=board, schema=1, name='Заказ', files={'pay.html': '<p>Оплата</p>'},
                        screens=[dict(id='pay', file='pay.html', title='Оплата')])

        def profile(name):
            root = Path(stack.enter_context(TemporaryDirectory()))
            team = collaboration.Team(SimpleNamespace(root=root, database=root / 'library.sqlite3',
                services=dict(team=False, assistants=False, tasks=False, lessons=False)))
            stack.callback(team.close)
            with team.store.db() as db:
                team_store.save_local(db, 'profile', dict(name=name))
                team_store.save_package(db, board, original)
                return team, transport.device(team.store.vault.seed(db))

        owner, owner_id = profile('Владелец')
        editor, editor_id = profile('Редактор')
        self.assertNotEqual(owner_id, editor_id)
        for team, peer, role, other in [(owner, editor_id, 'owner', 'editor'), (editor, owner_id, 'editor', 'owner')]:
            with team.store.db() as db:
                db.execute("INSERT INTO team_rooms(board,project,server,owner,peer,role,peer_role,state) "
                           "VALUES(?,?,?,?,?,?,?,'active')", (board, project, self.url, owner_id, peer, role, other))

        sizes = []

        def deliver(sender, outgoing, incoming, recipient):
            # Store.queue подписывает пакеты через transport.pack, Sync.receive проверяет и собирает их.
            with sender.store.db(False) as db:
                info = team_store.room(db, board)
                device = sender.store.actor(db, board)
                rows = db.execute('SELECT seq,op,data FROM team_outbox WHERE board=? ORDER BY seq', (board,)).fetchall()
            self.assertTrue(rows)
            for seq, op, body in rows:
                data = team_store.packed(dict(device=device, seq=seq, epoch=info['epoch'], op=op, body=body))
                sizes.append(len(data))
                outgoing.send_packet(data)
                packet = json.loads(incoming.receive_packet())
                with recipient.store.db() as db:
                    recipient.sync.receive(db, team_store.room(db, board), packet)

        edited = dict(original, files={'pay.html': '<button>Оплатить</button><!--' + os.urandom(CHUNK).hex() + '-->'})
        with owner.store.db() as db:
            team_store.save_package(db, board, edited)
            team_changes.after_package(owner.store, db, board, original, edited)
        question = owner.command(dict(action='message', board=board, anchor={'id': 'pay'}, text='Кнопка видна?'))
        deliver(owner, left, right, editor)
        self.assertGreater(max(sizes), CHUNK)
        with editor.store.db(False) as db:
            self.assertEqual(team_changes.snapshot(db, editor.root, board)['package']['files'], edited['files'])
        first, = editor.command(dict(action='state', board=board))['feed']
        self.assertEqual((first['id'], first['actor'], first['text']), (question['id'], owner_id, 'Кнопка видна?'))
        self.assertEqual(first['anchor']['id'], 'pay')
        editor.command(dict(action='message', board=board, thread=first['id'], text='Да, вижу.'))
        deliver(editor, right, left, owner)
        messages = owner.command(dict(action='state', board=board))['feed']
        self.assertEqual(messages, editor.command(dict(action='state', board=board))['feed'])
        self.assertEqual((messages[1]['thread'], messages[1]['actor'], messages[1]['text']),
                         (first['id'], editor_id, 'Да, вижу.'))
        self.assertEqual(messages[1]['anchor'], first['anchor'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
