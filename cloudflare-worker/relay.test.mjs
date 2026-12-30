import assert from 'node:assert/strict'
import { createHmac, randomBytes, webcrypto } from 'node:crypto'
import { on, once } from 'node:events'
import { get } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { after, test } from 'node:test'
import WebSocket from 'ws'
import { localRelay } from './dev.mjs'
import { issue } from './tickets.mjs'

const secret = randomBytes(32).toString('hex')
const relay = localRelay(secret)
after(() => relay.dispose())
const origin = 'ws://' + (await relay.ready).host
const endpoint = origin + '/v1/relay'
const live = origin + '/v2/relay'
const revokeUrl = origin.replace('ws:', 'http:') + '/v2/revoke'

function connect(t, ticket, url = endpoint) {
  const headers = ticket && { Authorization: 'Bearer ' + ticket }
  // Bound the TCP shutdown wait after workerd has sent its close frame.
  const socket = new WebSocket(url, { headers, handshakeTimeout: 4_000, closeTimeout: 1000 })
  t.after(() => socket.terminate())
  return socket
}

async function reject(t, ticket, status, url) {
  await assert.rejects(once(connect(t, ticket, url), 'open'), new RegExp('Unexpected server response: ' + status))
}

async function pair(t, tickets = issue(secret)) {
  const sockets = [connect(t, tickets.a), connect(t, tickets.b)]
  await Promise.all(sockets.map(async socket => {
    const [frame, binary] = await once(socket, 'message')
    assert.equal(binary, false)
    assert.equal(frame.toString(), 'ready')
  }))
  return sockets
}

test('Недействительные билеты и произвольные адреса не открывают комнату', async t => {
  const now = Math.floor(Date.now() / 1000)
  const { a } = issue(secret)
  assert.equal((await fetch(endpoint.replace('ws:', 'http:'))).status, 426)
  for (const ticket of [undefined, 'bad', a.replace('.a.', '.b.'), issue(randomBytes(32).toString('hex')).a,
    issue(secret, now - 1).a, issue(secret, now + 600).a]) {
    await reject(t, ticket, 401)
  }
  await reject(t, a, 404, endpoint + '?other=yes')
  await reject(t, a, 404, endpoint + '/elsewhere')
  assert.throws(() => issue('short'))
})

test('Шифрованные фрагменты передаются в обе стороны и не смешиваются с соседней парой', async t => {
  const [a, b] = await pair(t)
  const [c, d] = await pair(t)
  for (const socket of [a, b, c, d]) {
    socket.on('message', () => { socket.delivered = (socket.delivered ?? 0) + 1 })
  }
  const key = await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  for (const [sender, receiver] of [[a, b], [c, d], [b, a], [d, c]]) {
    for (const size of [1, 8192, 65_536 - 28]) {
      const data = randomBytes(size)
      const iv = randomBytes(12)
      const sealed = await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data)
      const received = once(receiver, 'message')
      sender.send(Buffer.concat([iv, Buffer.from(sealed)]))
      const [packet, binary] = await received
      assert.equal(binary, true)
      const clear = await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: packet.subarray(0, 12) }, key, packet.subarray(12))
      assert.deepEqual(Buffer.from(clear), data)
    }
  }
  assert.deepEqual([a, b, c, d].map(socket => socket.delivered), [3, 3, 3, 3])
})

test('Роль одноразовая, повторное подключение не вытесняет участника', async t => {
  const tickets = issue(secret)
  const a = connect(t, tickets.a)
  await once(a, 'open')
  await reject(t, tickets.a, 409)
  const b = connect(t, tickets.b)
  await Promise.all([once(a, 'message'), once(b, 'message')])
  await reject(t, tickets.b, 409)
  const closed = once(b, 'close')
  const left = once(b, 'message')
  a.close(1000, 'local close reason')
  const [notice, binary] = await left
  assert.equal(binary, false)
  assert.equal(notice.toString(), 'left')
  const [code, reason] = await closed
  assert.equal(code, 1000)
  assert.equal(reason.length, 0)
  await reject(t, tickets.a, 409)
  await reject(t, tickets.b, 409)
})

test('Без второй стороны Worker закрывает отправителя и не копит кадры', async t => {
  const { a, b } = issue(secret)
  const socket = connect(t, a)
  await once(socket, 'open')
  const closed = once(socket, 'close')
  socket.send(randomBytes(64))
  assert.equal((await closed)[0], 1008)
  await reject(t, b, 409)
})

test('Обрыв одного клиента закрывает второй', async t => {
  const [a, b] = await pair(t)
  const closed = once(b, 'close')
  a.terminate()
  assert.equal((await closed)[0], 1001)
})

test('Текстовые и выходящие за лимиты кадры завершают сеанс обеих сторон', async t => {
  for (const [frame, code] of [['no', 1008], [randomBytes(28), 1009], [randomBytes(65_537), 1009]]) {
    const [a, b] = await pair(t)
    const closed = Promise.all([once(a, 'close'), once(b, 'close')])
    a.send(frame)
    assert.deepEqual((await closed).map(([status]) => status), [code, code])
  }
})

test('Срок действия закрывает даже неактивную пару', async t => {
  const tickets = issue(secret, Math.floor(Date.now() / 1000) + 2)
  const sockets = await pair(t, tickets)
  const closed = await Promise.all(sockets.map(socket => once(socket, 'close')))
  assert.deepEqual(closed.map(([code]) => code), [1008, 1008])
  await reject(t, tickets.a, 401)
})

test('Лимит комнат сохраняет место для второй стороны существующей пары', async t => {
  const separate = localRelay(secret)
  t.after(() => separate.dispose())
  const url = 'ws://' + (await separate.ready).host + '/v1/relay'
  const tickets = Array.from({ length: 16 }, () => issue(secret))
  const sockets = tickets.map(({ a }) => connect(t, a, url))
  await Promise.all(sockets.map(socket => once(socket, 'open')))
  await reject(t, issue(secret).a, 429, url)
  const b = connect(t, tickets[0].b, url)
  assert.equal((await once(b, 'message'))[0].toString(), 'ready')
})

function liveTickets(room = randomBytes(16).toString('hex')) {
  const generation = randomBytes(16).toString('hex')
  const ticket = role => {
    const body = ['v2', room, role, generation].join('.')
    return body + '.' + createHmac('sha256', secret).update(body).digest('hex')
  }
  return { room, a: ticket('a'), b: ticket('b') }
}

async function notice(socket, expected) {
  const [frame, binary] = await once(socket, 'message')
  assert.equal(binary, false)
  assert.equal(frame.toString(), expected)
}

async function livePair(t, tickets) {
  const host = connect(t, tickets.a, live)
  await notice(host, 'host-ready')
  const hostReady = notice(host, 'ready')
  const guest = connect(t, tickets.b, live)
  await Promise.all([hostReady, notice(guest, 'ready')])
  return [host, guest]
}

async function transfer(from, to, size) {
  const payload = randomBytes(size)
  const result = once(to, 'message')
  from.send(payload)
  const [got, binary] = await result
  assert.equal(binary, true)
  assert.deepEqual(got, payload)
}

test('v2 сообщает готовность без создания комнаты', async () => {
  const url = origin.replace('ws:', 'http:') + '/v2/health'
  const response = await fetch(url)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), { ok: true, version: 2 })
  assert.equal((await fetch(url + '?secret=x')).status, 404)
  assert.equal((await fetch(url, { method: 'POST' })).status, 405)
})

test('v2 требует хоста, отклоняет гостя другого поколения и не вытесняет участника', async t => {
  const tickets = liveTickets()
  await reject(t, tickets.b, 409, live)
  const host = connect(t, tickets.a, live)
  await notice(host, 'host-ready')
  await reject(t, liveTickets(tickets.room).b, 409, live)
  const hostReady = notice(host, 'ready')
  const guest = connect(t, tickets.b, live)
  await Promise.all([hostReady, notice(guest, 'ready')])
  await reject(t, tickets.b, 409, live)
  await transfer(host, guest, 5)
  await transfer(guest, host, 65_536)
})

test('v2 разделяет маршруты, отклоняет подмену роли и адрес с параметрами', async t => {
  const tickets = liveTickets()
  for (const ticket of [issue(secret).a, undefined, tickets.b.replace('.b.', '.a.'), tickets.a + '0']) {
    await reject(t, ticket, 401, live)
  }
  await reject(t, tickets.a, 401, endpoint)
  await reject(t, tickets.a, 404, live + '?room=other')
  await reject(t, tickets.a, 404, live + '/other')
  assert.equal((await fetch(live.replace('ws:', 'http:'))).status, 426)
})

test('v2 замена хоста не пропускает запоздалые кадры и закрытия в новую пару', async t => {
  const tickets = liveTickets()
  const [old, guest] = await livePair(t, tickets)
  const closing = Promise.all([once(old, 'close'), once(guest, 'close'), notice(guest, 'left')])
  const replacement = liveTickets(tickets.room)
  const [a, b] = await livePair(t, replacement)
  await closing
  await transfer(a, b, 800)
  await transfer(b, a, 17)
  await reject(t, tickets.b, 409, live)
})

test('v2 при обрыве любой стороны завершает обе и допускает повтор с теми же билетами', async t => {
  const tickets = liveTickets()
  const [c, d] = await livePair(t, liveTickets())
  for (const index of [0, 1]) {
    const sockets = await livePair(t, tickets)
    const other = sockets[1 - index]
    const terminated = Promise.all([notice(other, 'left'), once(other, 'close')])
    sockets[index].terminate()
    await terminated
    await reject(t, tickets.b, 409, live)
    await transfer(c, d, 512)
  }
  const [a, b] = await livePair(t, tickets)
  await transfer(a, b, 24)
})

test('v2 до появления гостя и при недопустимом кадре закрывает канал', async t => {
  const host = connect(t, liveTickets().a, live)
  await notice(host, 'host-ready')
  const before = once(host, 'close')
  host.send(randomBytes(128))
  assert.equal((await before)[0], 1008)
  for (const [data, code] of [['left', 1008], [randomBytes(4), 1009], [randomBytes(65_537), 1009]]) {
    const [a, b] = await livePair(t, liveTickets())
    const closed = Promise.all([once(a, 'close'), once(b, 'close')])
    b.send(data)
    assert.deepEqual((await closed).map(([status]) => status), [code, code])
  }
})

test('v2 сохраняет соединение после передачи более 128 МиБ', { timeout: 45_000 }, async t => {
  const [a, b] = await livePair(t, liveTickets())
  const frame = randomBytes(65_536)
  const received = on(b, 'message')
  t.after(() => received.return())
  for (let window = 0; window < 2; window++) {
    if (window) await delay(1100)
    for (let batch = 0; batch < 32; batch++) {
      for (let i = 0; i < 32; i++) a.send(frame)
      for (let i = 0; i < 32; i++) {
        const [packet, binary] = (await received.next()).value
        assert.ok(binary)
        assert.deepEqual(packet, frame)
      }
    }
  }
  await transfer(a, b, 5)
  await transfer(b, a, 17)
})

function revoke(ticket, signature, body) {
  const headers = { Authorization: 'Bearer ' + ticket }
  if (signature !== undefined) headers['X-Atlas-Revocation'] = signature
  return fetch(revokeUrl, { method: 'POST', headers, body })
}

async function checkRevoked(ticket, signature) {
  const request = get(live.replace('ws:', 'http:'), {
    headers: {
      Authorization: 'Bearer ' + ticket, Connection: 'Upgrade', Upgrade: 'websocket',
      'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
    },
  })
  request.on('upgrade', (_, socket) => socket.destroy())
  const [response] = await once(request, 'response')
  response.resume()
  assert.equal(response.statusCode, 410)
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.equal(response.headers['x-atlas-revocation'], signature)
}

test('v2 гость не отзывает доступ, битые запросы не нарушают действующую связь', async t => {
  const tickets = liveTickets()
  const [a, b] = await livePair(t, tickets)
  const signature = randomBytes(64).toString('hex')
  assert.equal((await fetch(revokeUrl)).status, 405)
  assert.equal((await revoke(tickets.b, signature)).status, 403)
  assert.equal((await revoke(tickets.b.replace('.b.', '.a.'), signature)).status, 401)
  assert.equal((await revoke(issue(secret).a, signature)).status, 401)
  for (const bad of [undefined, 'A'.repeat(128), signature.slice(1), signature + '1', 'x'.repeat(128)]) {
    assert.equal((await revoke(tickets.a, bad)).status, 400)
  }
  assert.equal((await revoke(tickets.a, signature, 'data')).status, 400)
  await transfer(a, b, 64)
})

test('v2 отзыв закрывает оба сокета и возвращает подтверждение даже без хоста', async t => {
  const tickets = liveTickets()
  const [a, b] = await livePair(t, tickets)
  const closed = Promise.all([once(a, 'close'), once(b, 'close'), notice(a, 'left'), notice(b, 'left')])
  const signature = randomBytes(64).toString('hex')
  const response = await revoke(tickets.a, signature)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true })
  const [hostClose, guestClose] = await closed
  assert.equal(hostClose[0], 1008)
  assert.equal(guestClose[0], 1008)
  await checkRevoked(tickets.a, signature)
  await checkRevoked(tickets.b, signature)
  await reject(t, tickets.b + '0', 401, live)
})

test('v2 повтор отзыва прежнего поколения не прерывает новую пару и соседнюю комнату', async t => {
  const old = liveTickets()
  const [a, b] = await livePair(t, liveTickets(old.room))
  const [c, d] = await livePair(t, liveTickets())
  const signature = randomBytes(64).toString('hex')
  assert.equal((await revoke(old.a, signature)).status, 200)
  assert.equal((await revoke(old.a, signature)).status, 200)
  assert.equal((await revoke(old.a, randomBytes(64).toString('hex'))).status, 200)
  await checkRevoked(old.b, signature)
  await transfer(a, b, 42)
  await transfer(c, d, 42)
})
