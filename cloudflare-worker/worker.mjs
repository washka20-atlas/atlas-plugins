import { DurableObject } from 'cloudflare:workers'

const TICKET = /^Bearer (v1\.([0-9a-f]{32})\.([ab])\.([1-9]\d{9}))\.([0-9a-f]{64})$/
const LIVE_TICKET = /^Bearer (v2\.([0-9a-f]{32})\.([ab])\.([0-9a-f]{32}))\.([0-9a-f]{64})$/
const REVOCATION = 'X-Atlas-Revocation'
const MAX_LIFETIME = 300_000
const MAX_ROOMS = 16
const MAX_FRAMES = 32_768
const MAX_BYTES = 128 * 1024 * 1024
const MIN_FRAME = 12 + 1 + 16
const MAX_FRAME = 65_536
const LIVE_MIN_FRAME = 5
const LIVE_FRAMES_PER_SECOND = 8192
const LIVE_BYTES_PER_SECOND = 128 * 1024 * 1024
const denied = status => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } })

async function authenticate(header, secret, live) {
  const match = (live ? LIVE_TICKET : TICKET).exec(header)
  if (!match) return null
  const [, body, room, role, value, mac] = match
  const identity = { room, role }
  if (live) {
    identity.generation = value
  } else {
    const expires = Number(value) * 1000
    const ttl = expires - Date.now()
    if (ttl <= 0 || ttl > MAX_LIFETIME) return null
    identity.expires = String(expires)
  }
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  const signature = Uint8Array.from(mac.match(/../g), byte => parseInt(byte, 16))
  if (!await crypto.subtle.verify('HMAC', key, signature, encoder.encode(body))) return null
  return identity
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.search) return denied(404)
    if (url.pathname === '/v2/health') {
      if (request.method !== 'GET') return denied(405)
      return Response.json({ ok: true, version: 2 }, { headers: { 'Cache-Control': 'no-store' } })
    }
    const revoke = url.pathname === '/v2/revoke'
    const live = revoke || url.pathname === '/v2/relay'
    if (!live && url.pathname !== '/v1/relay') return denied(404)
    if (revoke) {
      if (request.method !== 'POST') return denied(405)
      if (request.headers.has('Upgrade')) return denied(400)
    } else if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return denied(426)
    if (url.protocol !== 'https:' && url.hostname !== '127.0.0.1') return denied(403)
    if (!/^[0-9a-f]{64}$/.test(env.ATLAS_RELAY_SECRET)) return denied(503)
    const identity = await authenticate(request.headers.get('Authorization'), env.ATLAS_RELAY_SECRET, live)
    if (!identity) return denied(401)
    // Never pass the bearer token, client headers or a user-supplied target to the relay.
    const name = live ? 'live:' + identity.room : 'pairs-v1'
    if (revoke) {
      if (identity.role !== 'a') return denied(403)
      const signature = request.headers.get(REVOCATION)
      if (!/^[0-9a-f]{128}$/.test(signature)) return denied(400)
      // workerd can provide an empty stream for a POST with Content-Length: 0.
      if (request.body && !(await request.body.getReader().read()).done) return denied(400)
      return env.RELAY.getByName(name).fetch('https://relay.internal/v2/revoke', {
        method: 'POST', headers: { ...identity, [REVOCATION]: signature },
      })
    }
    return env.RELAY.getByName(name).fetch('https://relay.internal' + url.pathname, {
      headers: { Upgrade: 'websocket', ...identity },
    })
  },
}

export class AtlasRelay extends DurableObject {
  async fetch(request) {
    const room = request.headers.get('room')
    const role = request.headers.get('role')
    const generation = request.headers.get('generation')
    if (generation) {
      const key = 'revoked:' + generation
      const saved = this.ctx.storage.kv.get(key)
      if (request.method === 'POST') {
        if (role !== 'a') return denied(403)
        if (!saved) this.ctx.storage.kv.put(key, request.headers.get(REVOCATION))
        for (const socket of this.ctx.getWebSockets()) {
          if (socket.readyState === WebSocket.OPEN && socket.deserializeAttachment().generation === generation) {
            socket.send('left')
            socket.close(1008)
          }
        }
        return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
      }
      if (saved) return new Response(null, {
        status: 410, headers: { [REVOCATION]: saved, 'Cache-Control': 'no-store' },
      })
      return this.live(role, generation)
    }
    const expires = Number(request.headers.get('expires'))
    if (expires <= Date.now()) return denied(401)
    const { storage } = this.ctx
    const rooms = new Map(storage.kv.list())
    const prior = rooms.get(room)
    const [peer] = this.ctx.getWebSockets(room)
    if (prior) {
      if (prior.paired || prior.expires !== expires || peer?.readyState !== WebSocket.OPEN ||
          peer.deserializeAttachment().role === role) return denied(409)
    } else if (rooms.size >= MAX_ROOMS) return denied(429)

    // A disconnected pair still consumes its tickets until expiry, including after hibernation.
    storage.kv.put(room, { expires, paired: Boolean(prior) })
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server, [room])
    server.serializeAttachment({ room, role, expires, frames: 0, bytes: 0 })
    if (peer) {
      peer.send('ready')
      server.send('ready')
    } else if (![...rooms.values()].some(entry => entry.expires <= expires)) {
      await storage.setAlarm(expires)
    }
    return new Response(null, { status: 101, webSocket: client })
  }

  live(role, generation) {
    const host = this.ctx.getWebSockets('a').find(ws => ws.readyState === WebSocket.OPEN)
    // A socket's late close must never reach the next pair, even on a same-ticket reconnect.
    let room
    if (role === 'a') {
      if (host) this.disconnect(host, 1000)
      room = crypto.randomUUID()
    } else {
      const state = host?.deserializeAttachment()
      if (!state || state.paired || state.generation !== generation) return denied(409)
      room = state.room
      host.serializeAttachment({ ...state, paired: true })
    }
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server, [room, role])
    server.serializeAttachment({ room, generation, paired: role === 'b' })
    if (role === 'a') {
      server.send('host-ready')
    } else {
      host.send('ready')
      server.send('ready')
    }
    return new Response(null, { status: 101, webSocket: client })
  }

  webSocketMessage(socket, payload) {
    const state = socket.deserializeAttachment()
    const { room, expires } = state
    const live = Boolean(state.generation)
    const now = Date.now()
    if ((live ? !state.paired : now >= expires) || !(payload instanceof ArrayBuffer)) return this.end(room, 1008)
    if (payload.byteLength < (live ? LIVE_MIN_FRAME : MIN_FRAME) || payload.byteLength > MAX_FRAME) return this.end(room, 1009)
    const peer = this.ctx.getWebSockets(room).find(ws => ws !== socket && ws.readyState === WebSocket.OPEN)
    if (!peer) return this.end(room, 1008)
    if (live && (!state.resetAt || now >= state.resetAt)) {
      state.resetAt = now + 1000
      state.frames = state.bytes = 0
    }
    state.bytes += payload.byteLength
    if (++state.frames > (live ? LIVE_FRAMES_PER_SECOND : MAX_FRAMES) ||
        state.bytes > (live ? LIVE_BYTES_PER_SECOND : MAX_BYTES)) return this.end(room, 1008)
    socket.serializeAttachment(state)
    peer.send(payload)
  }

  end(room, code) {
    for (const socket of this.ctx.getWebSockets(room)) {
      if (socket.readyState !== WebSocket.CLOSED) socket.close(code)
    }
  }

  disconnect(socket, code) {
    const { room } = socket.deserializeAttachment()
    try {
      // Some clients wait for TCP termination long after receiving a WebSocket close.
      for (const peer of this.ctx.getWebSockets(room)) {
        if (peer !== socket && peer.readyState === WebSocket.OPEN) peer.send('left')
      }
    } finally {
      this.end(room, code)
    }
  }

  webSocketClose(socket, code) {
    this.disconnect(socket, code === 1000 ? 1000 : 1001)
  }

  webSocketError(socket) {
    this.disconnect(socket, 1011)
  }

  async alarm() {
    const { storage } = this.ctx
    let next = Infinity
    for (const [room, { expires }] of [...storage.kv.list()]) {
      if (expires > Date.now()) next = Math.min(next, expires)
      else {
        this.end(room, 1008)
        storage.kv.delete(room)
      }
    }
    if (next < Infinity) await storage.setAlarm(next)
  }
}
