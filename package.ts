import { readFileSync, writeFileSync } from 'node:fs'
import { parsePackage } from '@washka20-atlas/atlas-plugin-sdk/contract'
import artifacts from './src/manifest.json' with { type: 'json' }
import canvas from './src/canvas/manifest.json' with { type: 'json' }
import library from './src/library/manifest.json' with { type: 'json' }
import services from './src/services.json' with { type: 'json' }

function packagePlugin(manifest: unknown, js: string, css: string): void {
  const raw = JSON.stringify({ manifest, js, css }) + '\n'
  const { manifest: { id } } = parsePackage(raw, 'catalog')
  writeFileSync('dist/' + id + '.atlasplugin', raw)
}

for (const [manifest, script, style] of [
  [artifacts, 'panel', 'plugin'],
  [canvas, 'canvas', 'canvas'],
  [library, 'library', 'library'],
] as const) {
  const js = readFileSync('dist/' + script + '.js', 'utf8')
  const css = readFileSync('dist/' + style + '.css', 'utf8')
  packagePlugin(manifest, js, css)
}

// Services only select a known implementation in Atlas. No downloaded code runs.
for (const [key, { name, version }] of Object.entries(services)) {
  const manifest = {
    id: 'atlas.' + key, name, version, api: 1, dataVersion: 1, panel: 'service',
    permissions: [key + '.use'], dependencies: [], commands: [],
  }
  packagePlugin(manifest, '', '')
}
