import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { webkit } from 'playwright'
import manifest from '../src/canvas/manifest.json' with { type: 'json' }

const pkg = JSON.parse(readFileSync('dist/atlas.canvas.atlasplugin', 'utf8'))
const pair = { type: 'canvas.changed', zoom: 1.25, language: 'ru', ids: ['a', 'b'], id: 'b', page: 'Доставка' }
declare global {
  interface Window { commands: unknown[], visibility: unknown[] }
}

async function setup(t: TestContext, fixture = 'canvas.html') {
  const browser = await webkit.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 840, height: 460 }, reducedMotion: 'reduce' })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => { if (!request.url().startsWith('file:')) errors.push(request.url()) })
  await page.addInitScript(() => {
    window.commands = []
    window.visibility = []
    document.addEventListener('atlas-canvas-command', e => window.commands.push(JSON.parse((e as CustomEvent).detail)))
    document.addEventListener('atlas-canvas-visible', e => window.visibility.push(JSON.parse((e as CustomEvent).detail)))
  })
  await page.addInitScript({ content: pkg.js })
  await page.goto(new URL('./' + fixture, import.meta.url).href)
  await page.addStyleTag({ content: pkg.css })
  t.after(() => assert.deepEqual(errors, []))
  assert.deepEqual(await page.evaluate(() => window.commands.splice(0)), [{ type: 'ready' }])
  return page
}

test('обновление без холста проверяет контракт, останавливает панель', async t => {
  assert.deepEqual(pkg.manifest, manifest)
  const page = await setup(t, 'host.html')
  assert.equal(await page.evaluate(value => window.atlasReceive(value), pair), true)
  assert.equal(await page.getByRole('status').innerText(), '125%')
  assert.equal(await page.evaluate(value => window.atlasReceive(value), { ...pair, files: {} }), false)
  await page.evaluate(() => window.atlasDispose())
  assert.equal(await page.evaluate(value => window.atlasReceive(value), pair), false)
  assert.equal(await page.getByRole('button').count(), 0)
})

test('клавиатура, масштаб, сравнение и вписывание выделения', async t => {
  const page = await setup(t)
  const state = (value: unknown) => page.evaluate(payload => {
    document.dispatchEvent(new CustomEvent('atlas-canvas-state', { detail: JSON.stringify(payload) }))
  }, value)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  assert.ok(await button('Вписать выделение').isDisabled())
  await state(pair)
  await button('Уменьшить масштаб').focus()
  await page.keyboard.press('ArrowLeft')
  assert.ok(await button('Уменьшить масштаб').evaluate(el => el.matches(':focus-visible')))
  await page.keyboard.press('Enter')
  await button('Увеличить масштаб').click()
  await button('Вписать выделение').click()
  await button('Сравнить выбранные экраны').click()
  await state({ ...pair, language: 'en', ids: ['b'] })
  await button('Fit all').click()
  assert.equal(await button('Compare selected screens').count(), 0)
  assert.deepEqual(await page.evaluate(() => window.commands), [
    { type: 'step', factor: 1 / 1.3 }, { type: 'step', factor: 1.3 },
    { type: 'fitSelection' }, { type: 'compare' }, { type: 'fit' },
  ])
  await page.setViewportSize({ width: 320, height: 460 })
  await state(pair)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})

test('колесо, pinch, блокировка, прерывание и повторный монтаж', async t => {
  const page = await setup(t)
  const wheel = (options: Pick<WheelEventInit,'deltaMode' | 'ctrlKey' | 'deltaY'> = {}) => page.evaluate(init => {
    const event = new WheelEvent('wheel', { cancelable: true, deltaX: 2, deltaY: 3, clientX: 90, clientY: 120, ...init })
    document.getElementById('stage')!.dispatchEvent(event)
    return { prevented: event.defaultPrevented, commands: window.commands.splice(0) }
  }, options)
  const pan = (dx: number, dy: number) => ({ prevented: true, commands: [{ type: 'interrupt' }, { type: 'pan', dx, dy }] })
  assert.deepEqual(await wheel({ deltaMode: 1 }), pan(-32, -48))
  assert.deepEqual(await wheel({ deltaMode: 2 }), pan(-1680, -900))
  const zoom = (factor: number) => ({ type: 'zoom', factor, x: 90, y: 80 })
  assert.deepEqual((await wheel({ ctrlKey: true })).commands, [{ type: 'interrupt' }, zoom(Math.exp(-3 * 0.009))])
  await page.getByRole('checkbox').check()
  assert.deepEqual((await wheel({ deltaY: -800 })).commands, [{ type: 'interrupt' }, zoom(Math.exp(0.4))])
  await page.getByRole('checkbox').uncheck()
  await page.evaluate(() => {
    const stage = document.getElementById('stage')!
    for (const [type, scale] of [['gesturestart', 1], ['gesturechange', 1.25], ['gesturechange', 1.5]] as const) {
      stage.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { scale, clientX: 90, clientY: 120 }))
    }
  })
  assert.deepEqual(await page.evaluate(() => window.commands.splice(0)), [{ type: 'interrupt' }, zoom(1.25), zoom(1.2)])
  assert.deepEqual((await wheel()).commands, [])
  await page.evaluate(() => {
    window.dispatchEvent(new Event('blur'))
    document.getElementById('stage')!.setAttribute('data-canvas-busy', '')
  })
  assert.deepEqual(await wheel(), { prevented: false, commands: [] })
  await page.evaluate(() => document.getElementById('stage')!.removeAttribute('data-canvas-busy'))
  assert.deepEqual(await wheel(), pan(-2, -3))
  await page.evaluate(() => window.atlasDispose())
  assert.deepEqual(await wheel(), { prevented: false, commands: [] })
  await page.evaluate(pkg.js)
  assert.deepEqual(await page.evaluate(() => window.commands.splice(0)), [{ type: 'ready' }])
  assert.deepEqual(await wheel(), pan(-2, -3))
})

test('граница видимости в 100 пикселей и повтор последней геометрии', async t => {
  const page = await setup(t)
  const send = (payload: unknown) => page.evaluate(value => {
    document.dispatchEvent(new CustomEvent('atlas-canvas-viewport', { detail: JSON.stringify(value) }))
    return window.visibility.splice(0)
  }, payload)
  const camera = { x: 0, y: 0, k: 1, width: 300, height: 200 }
  const frames = [-120, -119, 399, 400].map(x => ({ x, y: 0, w: 20, h: 10 }))
  assert.deepEqual(await send(camera), [])
  assert.deepEqual(await send({ ...camera, frames }), [[1, 2]])
  assert.deepEqual(await send({ ...camera, x: 120 }), [[0, 1]])
  assert.deepEqual(await send({ ...camera, frames: [{ ...frames[0], html: 'private' }] }), [])
  assert.deepEqual(await send({ ...camera, k: 0.5 }), [[0, 1, 2, 3]])
  assert.deepEqual(await send({ ...camera, frames: [] }), [[]])
  await page.evaluate(() => window.atlasDispose())
  assert.deepEqual(await send({ ...camera, frames }), [])
})
