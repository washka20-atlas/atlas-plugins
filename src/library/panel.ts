import { createApp, h, shallowRef } from 'vue'
import Library from './Library.vue'
import { orderedIds, state, type Filter, type LibraryState } from './contract.ts'

const controller = new AbortController()
const { signal } = controller
const current = shallowRef<LibraryState>()
let mounted = false
let trashFilter: Filter = 'all'

function payload(event: Event): unknown {
  if (!(event instanceof CustomEvent) || typeof event.detail !== 'string' || event.detail.length > 8_000_000) return
  try { return JSON.parse(event.detail) } catch { return }
}

function send(message: { type: 'ready' } | { type: 'filter', kind: Filter }): void {
  if (!signal.aborted) document.dispatchEvent(new CustomEvent('atlas-library-command', { detail: JSON.stringify(message) }))
}

const app = createApp(() => h(Library, {
  state: current.value,
  probe: !document.getElementById('atlasLibraryPanel'),
  onFilter(kind: Filter) {
    trashFilter = kind
    send({ type: 'filter', kind })
  },
}))

window.atlasReceive = (input: unknown): boolean => {
  if (signal.aborted) return false
  const result = state.safeParse(input)
  if (!result.success) return false
  current.value = result.data
  trashFilter = result.data.filter
  return true
}
window.atlasDispose = () => {
  if (signal.aborted) return
  controller.abort()
  if (mounted) app.unmount()
  current.value = undefined
}
function mount(): void {
  if (mounted || signal.aborted) return
  const root = document.getElementById('atlasLibraryPanel') ?? (!document.getElementById('library') && document.getElementById('panel'))
  if (!root) return
  mounted = true
  document.addEventListener('atlas-library-state', e => window.atlasReceive(payload(e)), { signal })
  document.addEventListener('atlas-library-query', e => {
    const ids = orderedIds(payload(e), trashFilter)
    if (ids) document.dispatchEvent(new CustomEvent('atlas-library-results', { detail: JSON.stringify(ids) }))
  }, { signal })
  root.dataset.noI18n = ''
  app.mount(root)
  send({ type: 'ready' })
}
document.addEventListener('atlas-library-mount', mount, { signal })
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true, signal })
mount()
