import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { webkit } from 'playwright'
import manifest from '../src/manifest.json' with { type: 'json' }

const pkg = JSON.parse(readFileSync('dist/atlas.artifacts.atlasplugin', 'utf8'))
const order = { id: 'order', title: 'Оформление заказа', revision: 3 }
const map = { id: 'map', title: 'Карта офисов', revision: -4 }
const event = { type: 'documents.changed', documents: [order, map], selected: order.id }

for (const colorScheme of ['light', 'dark'] as const) {
  test('Панель артефактов в WebKit · ' + colorScheme, async t => {
    assert.deepEqual(pkg.manifest, manifest)
    const browser = await webkit.launch()
    t.after(() => browser.close())
    const width = colorScheme === 'light' ? 245 : 320
    const page = await browser.newPage({ viewport: { width, height: 480 }, colorScheme, reducedMotion: 'reduce' })
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
    page.on('request', req => { if (!req.url().startsWith('file:')) errors.push(req.url()) })
    const sent: unknown[] = []
    await page.exposeFunction('record', (value: unknown) => sent.push(value))
    await page.addInitScript(() => {
      Object.defineProperty(window, 'webkit', { value: { messageHandlers: {
        artifacts: { postMessage: Reflect.get(window, 'record') },
      } } })
    })
    await page.addInitScript({ content: 'document.addEventListener("DOMContentLoaded", () => {' + pkg.js + '\n})' })
    await page.goto(new URL('./host.html', import.meta.url).href)
    await page.addStyleTag({ content: pkg.css })
    assert.deepEqual(errors, [])
    const receive = (raw: unknown) => page.evaluate(message => window.atlasReceive(message), raw)
    const byName = (name: string) => page.getByRole('button', { name, exact: true })
    const search = page.getByRole('searchbox')
    const add = byName('Импортировать HTML…')
    assert.equal(await receive({ ...event, documents: [], selected: null }), true)
    assert.ok(await page.getByText('Пока нет документов').isVisible())
    await add.click()
    assert.deepEqual(sent, [{ action: 'import' }])
    assert.equal(await receive(event), true)
    assert.equal(await byName(order.title).getAttribute('aria-current'), 'true')
    await search.fill('КАРТА')
    assert.equal(await byName(order.title).count(), 0)
    await search.fill('   ')
    assert.deepEqual(await page.locator('nav button span').allTextContents(), [order.title, map.title])
    await search.fill('КАРТА')
    await byName(map.title).click()
    assert.deepEqual(sent.at(-1), { action: 'open', id: map.id, revision: map.revision })
    assert.equal(await receive({ ...event, selected: map.id }), true)
    assert.equal(await byName(map.title).getAttribute('aria-current'), 'true')
    await search.fill('Нет такого')
    assert.ok(await page.getByText('Ничего не найдено').isVisible())
    await search.press('Escape')
    assert.equal(await search.inputValue(), '')
    await search.press('ArrowDown')
    assert.ok(await byName(order.title).evaluate(el => el.matches(':focus-visible')))
    await page.keyboard.press('Enter')
    assert.deepEqual(sent.at(-1), { action: 'open', id: order.id, revision: order.revision })
    assert.equal(await receive({ ...event, documents: [{ ...order, html: '<script>' }] }), false)
    assert.equal(await byName(map.title).getAttribute('aria-current'), 'true')
    const literal = { ...order, title: '<img src=x>' + 'ы'.repeat(210) }
    assert.equal(await receive({ ...event, documents: [literal] }), true)
    assert.ok(await byName(literal.title).isVisible())
    assert.equal(await page.locator('img,iframe').count(), 0)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.ok(await add.evaluate(button => button.getBoundingClientRect().bottom <= innerHeight))
    await page.evaluate(() => window.atlasDispose())
    assert.equal(await receive(event), false)
    assert.equal(await add.count(), 0)
    assert.deepEqual(errors, [])
  })
}
