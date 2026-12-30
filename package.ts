import { readFileSync, writeFileSync } from 'node:fs'
import artifacts from './src/manifest.json' with { type: 'json' }
import canvas from './src/canvas/manifest.json' with { type: 'json' }
import library from './src/library/manifest.json' with { type: 'json' }
import services from './src/services.json' with { type: 'json' }

for (const [manifest, script, style] of [
  [artifacts, 'panel', 'plugin'],
  [canvas, 'canvas', 'canvas'],
  [library, 'library', 'library'],
] as const) {
  const js = readFileSync('dist/' + script + '.js', 'utf8')
  const css = readFileSync('dist/' + style + '.css', 'utf8')
  writeFileSync('dist/' + manifest.id + '.atlasplugin', JSON.stringify({ manifest, js, css }) + '\n')
}

// Services only select a known implementation in Atlas. No downloaded code runs.
for (const [key, { name, version }] of Object.entries(services)) {
  const manifest = {
    id: 'atlas.' + key, name, version, api: 1, dataVersion: 1, panel: 'service',
    permissions: [key + '.use'], dependencies: [], commands: [],
  }
  writeFileSync('dist/' + manifest.id + '.atlasplugin', JSON.stringify({ manifest, js: '', css: '' }) + '\n')
}
