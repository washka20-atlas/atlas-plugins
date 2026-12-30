import { z } from 'zod'

z.config({ jitless: true })
const language = z.enum(['ru', 'en'])
const id = z.string().min(1).max(4096)
const title = z.string()
const filter = z.enum(['all', 'board', 'artifact'])
const row = z.strictObject({
  id, title,
  kind: z.enum(['board', 'artifact']),
  trashed: z.boolean(),
  shared: z.boolean(),
  unread: z.boolean(),
})

const query = z.strictObject({
  rows: z.array(row).max(50_000),
  kind: z.enum(['all', 'board', 'artifact', 'shared', 'personal', 'trash']),
  sort: z.enum(['time', 'name', 'unread']),
  query: z.string(),
  language,
})

function localLink(value: string): boolean {
  if (value !== value.trim() || /[\u0000-\u001f\\]/.test(value) || value.startsWith('//')) return false
  try {
    const url = new URL(value, document.baseURI)
    if (url.protocol !== location.protocol || url.origin !== location.origin || url.username || url.password) return false
    const base = new URL('.', document.baseURI)
    if (!url.pathname.startsWith(base.pathname)) return false
    const path = decodeURIComponent(url.pathname.slice(base.pathname.length))
    if (/[\\%?#\u0000-\u001f]/.test(path) || path.split('/').some(part => !part || part.startsWith('.'))) return false
    if (path !== 'index.html' && path !== 'examples/live.html' && !/^(exports|artifacts)\/.+\.html?$/i.test(path)) return false
    if (url.search && (path !== 'index.html' || !/^\?(?:item=[^&]+|workspace=1|library)$/.test(url.search))) return false
    return !url.hash || /^#(?:frame|compare|page)=[^&]+$/.test(url.hash)
  } catch { return false }
}

const href = z.string().min(1).max(32768).refine(localLink)
const pin = z.strictObject({ id, title, href })
const entry = z.strictObject({ id, title, href, boardTitle: title })
export const state = z.strictObject({
  type: z.literal('library.changed'),
  language,
  pins: z.array(pin),
  resume: z.strictObject({ title, href, compare: href.optional() }).nullable(),
  recent: z.array(entry),
  pages: z.array(entry),
  trash: z.boolean(),
  filter,
})
export type LibraryState = z.infer<typeof state>
export type Filter = z.infer<typeof filter>

export function orderedIds(raw: unknown, trashFilter: Filter): string[] | undefined {
  const result = query.safeParse(raw)
  if (!result.success) return
  const { rows, kind, query: text, sort, language } = result.data
  const term = text.trim().toLocaleLowerCase()
  const found = rows.filter(item => {
    if (item.trashed !== (kind === 'trash')) return false
    if (kind === 'trash' && trashFilter !== 'all' && item.kind !== trashFilter) return false
    if (kind === 'shared' && !item.shared || kind === 'personal' && item.shared) return false
    if ((kind === 'board' || kind === 'artifact') && item.kind !== kind) return false
    return !term || item.title.toLocaleLowerCase().includes(term)
  })
  if (sort === 'name') {
    const collator = new Intl.Collator(language)
    found.sort((a, b) => collator.compare(a.title, b.title))
  }
  if (sort === 'unread') found.sort((a, b) => Number(b.unread) - Number(a.unread))
  const ids = found.map(item => item.id)
  if (new Set(ids).size === ids.length) return ids
}
