import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig(({ mode }) => {
  const plugin = mode === 'canvas' || mode === 'library'
  return {
    plugins: [vue()],
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      emptyOutDir: !plugin,
      lib: {
        entry: plugin ? 'src/' + mode + '/panel.ts' : 'src/panel.ts',
        name: plugin ? mode[0].toUpperCase() + mode.slice(1) : 'Artifacts',
        formats: ['iife'],
        fileName: () => plugin ? mode + '.js' : 'panel.js',
        cssFileName: plugin ? mode : 'plugin',
      },
    },
  }
})
