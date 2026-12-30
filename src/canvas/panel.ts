import { createApp, h, shallowRef, type App } from 'vue'
import { z } from 'zod'
import Canvas from './Canvas.vue'
import { attachEngine, payload, send } from './engine.ts'

z.config({ jitless: true })
const state = z.strictObject({
  type: z.literal('canvas.changed'),
  zoom: z.number().positive(),
  ids: z.array(z.string().min(1)).max(10_000),
  id: z.string(),
  page: z.string(),
  language: z.enum(['ru', 'en']),
})
const controller = new AbortController()
const { signal } = controller
const current = shallowRef<z.infer<typeof state>>()
let app: App | undefined

function mount(): void {
  if (app || signal.aborted) return
  const stage = document.getElementById('stage')
  const root = document.getElementById(stage ? 'atlasCanvasPanel' : 'panel')
  if (!root) return
  root.dataset.noI18n = ''
  app = createApp(() => h(Canvas, {
    zoom: current.value?.zoom ?? 1,
    count: current.value?.ids.length ?? 0,
    language: current.value?.language ?? 'ru',
  }))
  app.mount(root)
  if (stage) attachEngine(stage, signal)
  send({ type: 'ready' })
}

window.atlasReceive = (input: unknown): boolean => {
  if (signal.aborted) return false
  const result = state.safeParse(input)
  if (!result.success) return false
  current.value = result.data
  return true
}
window.atlasDispose = () => {
  controller.abort()
  app?.unmount()
  app = undefined
  current.value = undefined
}
document.addEventListener('atlas-canvas-state', e => window.atlasReceive(payload(e)), { signal })
document.addEventListener('atlas-canvas-mount', mount, { signal })
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true, signal })
mount()
