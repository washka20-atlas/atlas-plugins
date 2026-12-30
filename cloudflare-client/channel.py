"""Испытательный транспорт Атласа. Клиенты получают разные билеты и общий ключ вне Worker."""
import os
import re
import time
from contextlib import ExitStack

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from websockets.sync.client import connect

CHUNK = 65536 - 12 - 16
# Размер подписанного JSON в macOS/transport.py. Один пакет может занять несколько кадров.
MAX_PACKET = (4 << 20) + (8 << 10)
ENDPOINT = re.compile(r'wss://atlas-pair-relay\.[a-z0-9-]+\.workers\.dev/v1/relay')
LOCAL = re.compile(r'ws://127\.0\.0\.1:[1-9]\d{0,4}/v1/relay')
TICKET = re.compile(r'v1\.([a-f0-9]{32})\.([ab])\.([1-9]\d{9})\.[a-f0-9]{64}')


class PeerLeft(ConnectionError):
    """Сервер подтвердил отключение участника."""


class Channel:
    """Один отправитель и один читатель. Для следующей пары нужны новые билеты и ключ."""

    def __init__(self, url, ticket, session_key, *, loopback=False):
        if not (LOCAL if loopback else ENDPOINT).fullmatch(url) or (
                not loopback and url != os.environ.get('ATLAS_TEST_RELAY')):
            raise ValueError('Нужен адрес тестового канала Атласа.')
        match = TICKET.fullmatch(ticket)
        if not match or int(match[3]) <= time.time():
            raise ValueError('Нужен действующий билет участника.')
        if len(session_key) != 32:
            raise ValueError('Нужен отдельный ключ сессии из 32 байт.')
        self._cipher = AESGCM(session_key)
        self._context = b'atlas-worker-v1/' + match[1].encode() + b'/'
        self._out = match[2].encode()
        self._in = b'b' if self._out == b'a' else b'a'
        self._sent = self._received = 0
        self._ready = False
        self._stack = ExitStack()
        self._ws = self._stack.enter_context(connect(
            url, additional_headers={'Authorization': 'Bearer ' + ticket},
            max_size=65536, compression=None, proxy=None, open_timeout=12, close_timeout=1))

    def wait(self, timeout=15):
        if self._ready:
            return
        try:
            if self._ws.recv(timeout=timeout) != 'ready':
                raise ValueError('Не удалось подтвердить канал.')
            self._ready = True
        except Exception:
            self.close()
            raise

    def send(self, data):
        if not self._ready or not isinstance(data, bytes) or not 1 <= len(data) <= CHUNK:
            raise ValueError('Канал не готов или неверный размер блока.')
        nonce = os.urandom(12)
        context = self._context + self._out + self._sent.to_bytes(8)
        try:
            self._ws.send(nonce + self._cipher.encrypt(nonce, data, context))
        except Exception:
            self.close()
            raise
        self._sent += 1

    def receive(self, timeout=20):
        if not self._ready:
            raise ValueError('Канал не готов.')
        try:
            frame = self._ws.recv(timeout=timeout)
            if frame == 'left':
                raise PeerLeft('Второй участник отключился.')
            if not isinstance(frame, bytes) or not 29 <= len(frame) <= 65536:
                raise ValueError('Неверный формат блока.')
            context = self._context + self._in + self._received.to_bytes(8)
            data = self._cipher.decrypt(frame[:12], frame[12:], context)
            self._received += 1
            return data
        except Exception:
            self.close()
            raise

    def send_packet(self, data):
        if not isinstance(data, bytes) or not 1 <= len(data) <= MAX_PACKET:
            raise ValueError('Неверный размер операции Атласа.')
        self.send(len(data).to_bytes(4) + data[:CHUNK-4])
        for offset in range(CHUNK-4, len(data), CHUNK):
            self.send(data[offset:offset+CHUNK])

    def receive_packet(self, timeout=30):
        deadline = time.monotonic() + timeout
        first = self.receive(timeout)
        size = int.from_bytes(first[:4])
        if not 1 <= size <= MAX_PACKET or len(first) != min(CHUNK, size+4):
            self.close()
            raise ValueError('Неверный заголовок операции Атласа.')
        body = bytearray(first[4:])
        while len(body) < size:
            block = self.receive(max(0, deadline-time.monotonic()))
            if len(block) != min(CHUNK, size-len(body)):
                self.close()
                raise ValueError('Размер блока не совпадает с размером операции.')
            body.extend(block)
        return bytes(body)

    def close(self):
        self._ready = False
        self._stack.close()
