import { z } from 'zod'

export type CanvasCommand =
  | { type: 'ready' | 'interrupt' | 'fit' | 'fitSelection' | 'compare' | 'clear' }
  | { type: 'step', factor: number }
  | { type: 'pan', dx: number, dy: number }
  | { type: 'zoom', factor: number, x: number, y: number }

const point = { x: z.number(), y: z.number() }
const size = z.number().nonnegative()
const frame = z.strictObject({ ...point, w: size, h: size })
type Frame = z.infer<typeof frame>
const viewport = z.strictObject({
  ...point, k: z.number().positive(), width: size, height: size,
  frames: z.array(frame).max(10_000).optional(),
})

export function send(command: CanvasCommand): void {
  document.dispatchEvent(new CustomEvent('atlas-canvas-command', { detail: JSON.stringify(command) }))
}

export function payload(event: Event): unknown {
  if (!(event instanceof CustomEvent) || typeof event.detail !== 'string' || event.detail.length > 2_000_000) return
  try { return JSON.parse(event.detail) } catch { return }
}

export function attachEngine(stage: HTMLElement, signal: AbortSignal): void {
  let frames: Frame[] | undefined
  document.addEventListener('atlas-canvas-viewport', e => {
    const result = viewport.safeParse(payload(e))
    if (!result.success) return
    const { x, y, k, width, height } = result.data
    if (result.data.frames) frames = result.data.frames
    if (!frames) return
    const visible: number[] = []
    const margin = 100
    frames.forEach((f, index) => {
      const left = f.x * k + x, top = f.y * k + y
      if (left < width + margin && top < height + margin &&
          left + f.w * k > -margin && top + f.h * k > -margin) visible.push(index)
    })
    document.dispatchEvent(new CustomEvent('atlas-canvas-visible', { detail: JSON.stringify(visible) }))
  }, { signal })

  type Gesture = Event & { clientX: number, clientY: number, scale: number }
  let scale = 0
  const options = { signal, passive: false }
  function accepts(e: Event): boolean {
    return !stage.hasAttribute('data-canvas-busy') && e.target instanceof Element &&
      !e.target.closest('.controls,.selection-tools')
  }
  function zoom(e: WheelEvent | Gesture, factor: number): void {
    if (!Number.isFinite(factor) || factor <= 0) return
    const rect = stage.getBoundingClientRect()
    const x = Number.isFinite(e.clientX) ? e.clientX - rect.left : rect.width / 2
    const y = Number.isFinite(e.clientY) ? e.clientY - rect.top : rect.height / 2
    send({ type: 'zoom', factor, x, y })
  }
  stage.addEventListener('wheel', e => {
    if (!accepts(e)) return
    e.preventDefault()
    if (scale) return
    send({ type: 'interrupt' })
    const mode = e.deltaMode
    const unit = mode === WheelEvent.DOM_DELTA_LINE ? 16 : 1
    const dx = e.deltaX * (mode === WheelEvent.DOM_DELTA_PAGE ? stage.clientWidth : unit)
    const dy = e.deltaY * (mode === WheelEvent.DOM_DELTA_PAGE ? stage.clientHeight : unit)
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return
    if (e.ctrlKey || e.metaKey || document.querySelector<HTMLInputElement>('#wheelZoom')?.checked) {
      zoom(e, Math.exp(-Math.max(-200, Math.min(200, dy)) * (e.ctrlKey ? 0.009 : 0.002)))
    } else send({ type: 'pan', dx: -dx, dy: -dy })
  }, options)
  stage.addEventListener('gesturestart', e => {
    if (!accepts(e)) return
    e.preventDefault()
    send({ type: 'interrupt' })
    const value = (e as Gesture).scale
    scale = Number.isFinite(value) && value > 0 ? value : 1
  }, options)
  stage.addEventListener('gesturechange', e => {
    if (!scale || !accepts(e)) return
    e.preventDefault()
    const value = (e as Gesture).scale
    if (!Number.isFinite(value) || value <= 0) return
    zoom(e as Gesture, value / scale)
    scale = value
  }, options)
  window.addEventListener('gestureend', e => {
    if (scale) e.preventDefault()
    scale = 0
  }, options)
  window.addEventListener('blur', () => { scale = 0 }, { signal })
}
