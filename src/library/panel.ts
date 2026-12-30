import { createApp, h, shallowRef } from 'vue'
import { createPanel } from '@washka20-atlas/atlas-plugin-sdk/panel'
import Library from './Library.vue'
import { orderedIds, state, type Filter, type LibraryState } from './contract.ts'

const current = shallowRef<LibraryState>()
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

const panel = createPanel({
  schema: state,
  receive(value) {
    current.value = value
    trashFilter = value.filter
  },
  mount(root, { signal, onCleanup }) {
    document.addEventListener('atlas-library-state', e => panel.receive(payload(e)), { signal })
    document.addEventListener('atlas-library-query', e => {
      const ids = orderedIds(payload(e), trashFilter)
      if (ids) document.dispatchEvent(new CustomEvent('atlas-library-results', { detail: JSON.stringify(ids) }))
    }, { signal })
    root.dataset.noI18n = ''
    app.mount(root)
    onCleanup(() => app.unmount())
    send({ type: 'ready' })
  },
})
const { signal } = panel
panel.onCleanup(() => { current.value = undefined })
window.atlasReceive = panel.receive
window.atlasDispose = panel.dispose

function mount(): void {
  const root = document.getElementById('atlasLibraryPanel') ?? (!document.getElementById('library') && document.getElementById('panel'))
  panel.mount(root)
}
document.addEventListener('atlas-library-mount', mount, { signal })
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true, signal })
mount()
