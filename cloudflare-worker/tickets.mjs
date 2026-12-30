import { createHmac, randomBytes } from 'node:crypto'

/** @param {string} secret @param {number} [expires] @returns {{a: string, b: string, expires: number}} */
export function issue(secret, expires = Math.floor(Date.now() / 1000) + 300) {
  if (!/^[0-9a-f]{64}$/.test(secret)) throw Error('Для ATLAS_RELAY_SECRET нужны 32 случайных байта в hex.')
  const room = randomBytes(16).toString('hex')
  const ticket = role => {
    const body = ['v1', room, role, expires].join('.')
    return body + '.' + createHmac('sha256', secret).update(body).digest('hex')
  }
  return { a: ticket('a'), b: ticket('b'), expires }
}

if (import.meta.main) process.stdout.write(JSON.stringify(issue(process.env.ATLAS_RELAY_SECRET)) + '\n')
