import { createApp, h, shallowRef } from 'vue'
import { z } from 'zod'
import Artifacts from './Artifacts.vue'

z.config({ jitless: true })
const item = z.strictObject({
  id: z.string().min(1),
  title: z.string(),
  revision: z.int(),
})
const update = z.strictObject({
  type: z.literal('documents.changed'),
  documents: z.array(item),
  selected: z.string().nullable(),
})

export type Artifact = z.infer<typeof item>
type Action = { action: 'open', id: string, revision: number } | { action: 'import' }

declare global {
  interface Window {
    atlasReceive(input: unknown): boolean
    atlasDispose(): void
    webkit: { messageHandlers: { artifacts: { postMessage(message: Action): void } } }
  }
}

const state = shallowRef<z.infer<typeof update>>()
let active = true
function send(message: Action): void {
  if (active) window.webkit.messageHandlers.artifacts.postMessage(message)
}
const app = createApp(() => h(Artifacts, {
  documents: state.value?.documents ?? [],
  selected: state.value?.selected ?? null,
  onOpen: ({ id, revision }: Artifact) => send({ action: 'open', id, revision }),
  onImport: () => send({ action: 'import' }),
}))
app.mount('#panel')

window.atlasReceive = input => {
  if (!active) return false
  const result = update.safeParse(input)
  if (!result.success) return false
  const { documents, selected } = result.data
  const ids = new Set(documents.map(doc => doc.id))
  if (ids.size !== documents.length || (selected !== null && !ids.has(selected))) return false
  state.value = result.data
  return true
}

window.atlasDispose = () => {
  if (!active) return
  active = false
  app.unmount()
  state.value = undefined
}
