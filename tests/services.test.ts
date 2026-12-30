import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import services from '../src/services.json' with { type: 'json' }

test('пакеты служб используют только заявленное право и не включают исполняемый код', () => {
  const expected = ['discussions', 'tasks', 'assistants', 'backups', 'notifications', 'tools', 'lessons', 'diagnostics', 'team']
  assert.deepEqual(Object.keys(services).sort(), expected.sort())
  for (const [key, metadata] of Object.entries(services)) {
    const id = 'atlas.' + key
    const pkg = JSON.parse(readFileSync('dist/' + id + '.atlasplugin', 'utf8'))
    assert.deepEqual(pkg, {
      manifest: { id, ...metadata, api: 1, dataVersion: 1, panel: 'service', permissions: [key + '.use'], dependencies: [], commands: [] },
      js: '', css: '',
    })
  }
})
