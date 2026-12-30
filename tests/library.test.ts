import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { webkit, type Page } from 'playwright'
import manifest from '../src/library/manifest.json' with { type: 'json' }
import { orderedIds } from '../src/library/contract.ts'

const pkg = JSON.parse(readFileSync('dist/atlas.library.atlasplugin', 'utf8'))
const meta = { kind: 'board', shared: false, unread: false, trashed: false }
const rows = [
  { ...meta, title: 'Выплаты', id: 'personal' },
  { ...meta, title: 'Мой отчёт', id: 'html', kind: 'artifact', unread: true },
  { ...meta, title: 'Анализ выплат', id: 'team', shared: true, unread: true },
  { ...meta, title: 'Архив', id: 'old', trashed: true },
  { ...meta, title: 'Старый отчёт', id: 'oldHtml', trashed: true, kind: 'artifact' },
]
const query = { rows, language: 'ru', sort: 'time', kind: 'all', query: '' }
const state = {
  type: 'library.changed', language: 'ru', trash: false, filter: 'all',
  pins: [{ id: 'team', title: 'Анализ выплат', href: 'index.html?item=team' }],
  resume: { title: 'Продолжить · Выплаты', href: '/index.html?item=personal', compare: 'index.html?item=personal#compare=%5B%22A%22%2C%22B%22%5D' },
  recent: [{ id: 'a', title: 'Сводка', boardTitle: 'Выплаты', href: 'index.html?item=personal#frame=a' }],
  pages: [{ id: 'b', title: 'Детали', boardTitle: 'Анализ выплат', href: '/index.html?item=team#frame=b' }],
}

test('библиотека сохраняет порядок времени и сортирует только видимые карточки', () => {
  assert.deepEqual(orderedIds(query, 'all'), ['personal', 'html', 'team'])
  assert.deepEqual(orderedIds({ ...query, sort: 'name' }, 'all'), ['team', 'personal', 'html'])
  assert.deepEqual(orderedIds({ ...query, sort: 'unread' }, 'all'), ['html', 'team', 'personal'])
  assert.deepEqual(orderedIds({ ...query, query: ' ВЫПЛАТ ' }, 'all'), ['personal', 'team'])
  assert.deepEqual(orderedIds({ ...query, kind: 'personal' }, 'all'), ['personal', 'html'])
  assert.deepEqual(orderedIds({ ...query, kind: 'shared' }, 'all'), ['team'])
  assert.deepEqual(orderedIds({ ...query, kind: 'board' }, 'all'), ['personal', 'team'])
  assert.deepEqual(orderedIds({ ...query, kind: 'artifact' }, 'all'), ['html'])
})

test('библиотека не расширяет корзину при поиске или некорректном вводе', () => {
  const trash = { ...query, kind: 'trash' }
  assert.deepEqual(orderedIds(trash, 'all'), ['old', 'oldHtml'])
  assert.deepEqual(orderedIds(trash, 'board'), ['old'])
  assert.deepEqual(orderedIds(trash, 'artifact'), ['oldHtml'])
  assert.deepEqual(orderedIds({ ...trash, query: 'Архив' }, 'artifact'), [])
  assert.equal(orderedIds({ ...trash, rows: [rows[3], rows[3]] }, 'all'), undefined)
  assert.equal(orderedIds({ ...trash, rows: [{ ...rows[3], files: {} }] }, 'all'), undefined)
  assert.equal(orderedIds({ ...trash, kind: 'private' }, 'all'), undefined)
})

declare global {
  interface Window { libraryCommands: unknown[], libraryResults: unknown[] }
}

async function setup(t: TestContext, probe = false) {
  const browser = await webkit.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 360, height: 600 }, reducedMotion: 'reduce' })
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', req => { if (!req.url().startsWith('file:')) errors.push(req.url()) })
  t.after(() => assert.deepEqual(errors, []))
  await page.addInitScript(() => {
    window.libraryCommands = []
    window.libraryResults = []
    document.addEventListener('atlas-library-command', e => window.libraryCommands.push(JSON.parse((e as CustomEvent).detail)))
    document.addEventListener('atlas-library-results', e => window.libraryResults.push(JSON.parse((e as CustomEvent).detail)))
  })
  await page.addInitScript({ content: pkg.js })
  await page.goto(new URL(probe ? './host.html' : './library/index.html?library', import.meta.url).href)
  await page.addStyleTag({ content: pkg.css })
  return page
}

const receive = (page: Page, obj: unknown) => page.evaluate(payload => window.atlasReceive(payload), obj)

test('при проверке обновления используется отдельная панель без документа', async t => {
  const page = await setup(t, true)
  assert.deepEqual(pkg.manifest, manifest)
  assert.equal(await receive(page, { ...state, pins: [], resume: null, recent: [], pages: [] }), true)
  assert.equal(await page.locator('#panel').innerText(), 'Библиотека')
  assert.deepEqual(await page.evaluate(() => window.libraryCommands), [{ type: 'ready' }])
})

test('библиотека монтирует избранное и недавние документы, отклоняет внешние ссылки', async t => {
  const page = await setup(t)
  const data = await page.evaluate(value => ({
    ...value, resume: { ...value.resume, href: 'index.html?item=personal' },
    pages: value.pages.map(item => ({ ...item, href: item.href.slice(1) })),
  }), state)
  assert.equal(await receive(page, data), true)
  const pinned = page.getByRole('navigation').getByRole('link', { name: 'Анализ выплат' })
  assert.equal(await pinned.getAttribute('href'), data.pins[0].href)
  assert.equal(await page.getByRole('link', { name: 'Сравнить' }).getAttribute('href'), data.resume.compare)
  assert.equal(await page.locator('#hub-recent .hub-screen').getAttribute('href'), data.recent[0].href)
  assert.equal(await page.getByRole('region', { name: 'Страницы' }).getByRole('link').getAttribute('href'), data.pages[0].href)
  for (const href of ['javascript:alert(1)', '//outside.example', 'https://outside.example/index.html', 'index.html?token=x', 'index.html#invite=abc', 'exports/..%2fapi.html']) {
    assert.equal(await receive(page, { ...data, pins: [{ ...data.pins[0], href }] }), false)
  }
  assert.equal(await pinned.getAttribute('href'), data.pins[0].href)
  assert.equal(await receive(page, { ...data, pins: [{ ...data.pins[0], title: '<img src=x>' }], language: 'en' }), true)
  assert.ok(await page.getByRole('heading', { name: 'Recent screens' }).isVisible())
  assert.equal(await page.locator('img,iframe').count(), 0)
  await page.evaluate(() => window.atlasDispose())
  assert.equal(await page.getByRole('link').count(), 0)
  assert.equal(await receive(page, data), false)
})

test('команда фильтра синхронно меняет результат, повторное подключение не оставляет подписок', async t => {
  const page = await setup(t)
  const request = () => page.evaluate(value => {
    document.dispatchEvent(new CustomEvent('atlas-library-query', { detail: JSON.stringify(value) }))
    return window.libraryResults.splice(0)
  }, { ...query, kind: 'trash' })
  await page.evaluate(value => {
    document.dispatchEvent(new CustomEvent('atlas-library-state', { detail: JSON.stringify(value) }))
  }, { ...state, pages: [], recent: [], resume: null, trash: true })
  const select = page.getByRole('combobox', { name: 'Тип элемента в корзине' })
  await select.selectOption('artifact')
  assert.deepEqual(await request(), [['oldHtml']])
  await select.selectOption('board')
  assert.deepEqual(await request(), [['old']])
  assert.deepEqual(await page.evaluate(() => window.libraryCommands), [
    { type: 'ready' }, { type: 'filter', kind: 'artifact' }, { type: 'filter', kind: 'board' },
  ])
  await page.evaluate(() => window.atlasDispose())
  assert.deepEqual(await request(), [])
  await page.evaluate(() => {
    window.atlasDispose()
    document.dispatchEvent(new Event('atlas-library-mount'))
  })
  assert.equal(await receive(page, state), false)
  await page.evaluate(pkg.js)
  await page.evaluate(() => document.dispatchEvent(new Event('atlas-library-mount')))
  assert.deepEqual(await request(), [['old', 'oldHtml']])
  assert.deepEqual(await page.evaluate(() => window.libraryCommands.slice(3)), [{ type: 'ready' }])
})
