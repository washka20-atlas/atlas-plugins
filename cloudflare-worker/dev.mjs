import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import config from './wrangler.json' with { type: 'json' }

/** @param {string} secret @param {number} [port] @returns {Miniflare} */
export function localRelay(secret, port = 0) {
  if (!/^[0-9a-f]{64}$/.test(secret)) throw Error('Для ATLAS_RELAY_SECRET нужны 32 случайных байта в hex.')
  const [binding] = config.durable_objects.bindings
  return new Miniflare(convertV4MiniflareOptions({
    cf: false, logRequests: false,
    host: '127.0.0.1', port, modules: true, rootPath: import.meta.dirname,
    scriptPath: config.main, compatibilityDate: config.compatibility_date,
    bindings: { ATLAS_RELAY_SECRET: secret },
    durableObjects: { [binding.name]: { className: binding.class_name, useSQLite: true } },
  }))
}

if (import.meta.main) {
  const relay = localRelay(process.env.ATLAS_RELAY_SECRET, Number(process.env.PORT ?? 8787))
  const { host } = await relay.ready
  process.stdout.write(JSON.stringify({ url: 'ws://' + host + '/v1/relay' }) + '\n')
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => relay.dispose())
}
