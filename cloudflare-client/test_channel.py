"""Два клиента, только синтетические данные. Для удалённой проверки URL задаётся явно."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, ExitStack, contextmanager
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import time
import unittest

from cryptography.exceptions import InvalidTag
from websockets.exceptions import InvalidStatus

from channel import CHUNK, MAX_PACKET, Channel, ENDPOINT, PeerLeft

WORKER = Path(__file__).resolve().parents[1] / 'cloudflare-worker'
TOTAL = 70 * 1024 * 1024


@contextmanager
def endpoint():
    remote = os.environ.get('ATLAS_TEST_RELAY')
    if remote:
        if not ENDPOINT.fullmatch(remote):
            raise ValueError('Ожидался адрес WSS тестового Worker.')
        yield remote, os.environ['ATLAS_RELAY_SECRET']
        return
    secret = secrets.token_hex(32)
    process = subprocess.Popen(['node', 'dev.mjs'], cwd=WORKER, text=True, stdout=subprocess.PIPE,
                               env={'PATH': os.environ['PATH'], 'PORT': '0', 'ATLAS_RELAY_SECRET': secret})
    try:
        yield json.loads(process.stdout.readline())['url'], secret
    finally:
        process.stdout.close()
        process.terminate()
        try:
            process.wait(5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


class RelayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.url, cls.secret = cls.enterClassContext(endpoint())

    def tickets(self):
        return json.loads(subprocess.check_output(['node', 'tickets.mjs'], cwd=WORKER,
                            env={'PATH': os.environ['PATH'], 'ATLAS_RELAY_SECRET': self.secret}))

    def pair(self, stack, mismatch=False):
        ids = self.tickets()
        loopback = self.url.startswith('ws:')
        key = secrets.token_bytes(32)
        a = stack.enter_context(closing(Channel(self.url, ids['a'], key, loopback=loopback)))
        b = stack.enter_context(closing(Channel(self.url, ids['b'], secrets.token_bytes(32) if mismatch else key,
                                                loopback=loopback)))
        a.wait()
        b.wait()
        return a, b

    def test_transfer(self):
        with ExitStack() as stack:
            a, b = self.pair(stack)
            b.send(b'ping')
            self.assertEqual(a.receive(), b'ping')
            started = time.monotonic()

            def send():
                digest = hashlib.sha256()
                for pos in range(0, TOTAL, CHUNK):
                    chunk = os.urandom(min(CHUNK, TOTAL - pos))
                    digest.update(chunk)
                    a.send(chunk)
                    # Ограничиваем объём неподтверждённых данных в очереди сервера.
                    if pos // CHUNK % 32 == 31:
                        self.assertEqual(a.receive(), b'ack')
                return digest.digest()

            with ThreadPoolExecutor(1) as pool:
                sender = pool.submit(send)
                digest = hashlib.sha256()
                for pos in range(0, TOTAL, CHUNK):
                    chunk = b.receive()
                    self.assertEqual(len(chunk), min(CHUNK, TOTAL - pos))
                    digest.update(chunk)
                    if pos // CHUNK % 32 == 31:
                        b.send(b'ack')
                self.assertEqual(sender.result(), digest.digest())
            print(f'70 МиБ за {time.monotonic()-started:.2f} с, SHA-256 совпадает', flush=True)

    def test_wrong_recipient_key(self):
        with ExitStack() as stack:
            a, b = self.pair(stack, mismatch=True)
            a.send(b'synthetic')
            with self.assertRaises(InvalidTag):
                b.receive()

    def test_disconnect_and_new_pair(self):
        for side in (0, 1):
            with ExitStack() as stack:
                peers = self.pair(stack)
                peers[side].close()
                peers[side].close()
                with self.assertRaises(PeerLeft):
                    peers[1-side].receive(6)
        with ExitStack() as stack:
            a, b = self.pair(stack)
            with self.assertRaises(ValueError):
                a.send(b'x' * (CHUNK + 1))
            a.send(b'new')
            self.assertEqual(b.receive(), b'new')

    def test_packet_boundaries(self):
        with ExitStack() as stack:
            a, b = self.pair(stack)
            for size in (1, CHUNK - 4, CHUNK - 3, 2 * CHUNK, MAX_PACKET):
                packet = os.urandom(size)
                a.send_packet(packet)
                self.assertEqual(b.receive_packet(), packet)
            with self.assertRaises(ValueError):
                a.send_packet(b'x' * (MAX_PACKET + 1))
            a.send((MAX_PACKET + 1).to_bytes(4))
            with self.assertRaises(ValueError):
                b.receive_packet()

    def test_partial_packet_is_not_delivered(self):
        with ExitStack() as stack:
            a, b = self.pair(stack)
            a.send(CHUNK.to_bytes(4) + b'x' * (CHUNK - 4))
            a.close()
            with self.assertRaises(PeerLeft):
                b.receive_packet(6)

    def test_invalid_ticket_and_url(self):
        ticket = self.tickets()['a']
        altered = ticket[:-1] + ('1' if ticket[-1] == '0' else '0')
        key = secrets.token_bytes(32)
        with self.assertRaises(InvalidStatus) as ctx:
            Channel(self.url, altered, key, loopback=self.url.startswith('ws:'))
        self.assertEqual(ctx.exception.response.status_code, 401)
        for url in ('ws://127.0.0.1:8080/v1/relay', self.url+'?ticket=a', 'wss://example.org/v1/relay',
                    'wss://atlas-pair-relay.wrong-account.workers.dev/v1/relay'):
            with self.assertRaises(ValueError):
                Channel(url, ticket, key)


if __name__ == '__main__':
    unittest.main(verbosity=2)
