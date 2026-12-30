<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Artifact } from './panel.ts'

const props = defineProps<{ documents: Artifact[], selected: string | null }>()
defineEmits<{ open: [document: Artifact], import: [] }>()
const query = ref('')
const documentsList = ref<HTMLElement>()
const title = (doc: Artifact) => doc.title || 'Без названия'
const visible = computed(() => {
  const match = query.value.trim().toLowerCase()
  if (!match) return props.documents
  return props.documents.filter(doc => title(doc).toLowerCase().includes(match))
})

watch(() => props.selected, id => {
  if (!id || !visible.value.some(doc => doc.id === id)) query.value = ''
})
watch(() => props.selected, () => {
  documentsList.value?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
}, { flush: 'post' })
</script>

<template>
  <header>
    <h1>Артефакты</h1>
    <span v-if="documents.length" class="count">{{ documents.length }}</span>
    <label v-if="documents.length">
      <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="m12 12 5 5"/></svg>
      <input v-model="query" type="search" aria-label="Поиск по названию" placeholder="Поиск по названию"
        @keydown.esc="query = ''" @keydown.down.prevent="documentsList?.querySelector('button')?.focus()">
    </label>
  </header>
  <nav v-if="visible.length" ref="documentsList" aria-label="Документы">
    <button v-for="doc in visible" :key="doc.id" type="button" :aria-current="doc.id === selected" @click="$emit('open', doc)">
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M4 3a1 1 0 0 1 1-1h6l5 5v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM11 2v5h5M7 10h6M7 13h4"/>
      </svg>
      <span>{{ title(doc) }}</span>
      <svg v-if="doc.id === selected" viewBox="0 0 20 20" aria-hidden="true"><path d="m4 10 4 4 8-9"/></svg>
    </button>
  </nav>
  <section v-else role="status">
    <strong>{{ documents.length ? 'Ничего не найдено' : 'Пока нет документов' }}</strong>
    <p>{{ documents.length ? 'Попробуйте другое название.' : 'Импортируйте HTML-файл, чтобы открыть его здесь.' }}</p>
  </section>
  <footer>
    <button type="button" @click="$emit('import')">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2v10m-4-4 4 4 4-4M3 12v4a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4"/></svg>
      Импортировать HTML…
    </button>
  </footer>
</template>

<style>
:root {
  color-scheme: light dark;
  --surface: #f7f7fa; --ink: #20212b; --muted: #656572; --field: #fff;
  --accent: #555d97; --on-accent: white; --tint: #e9eaf6;
  --line: #d7d7df; --hover: #eeeef2; --gap: 12px; --radius: 8px;
  font: 13px/1.35 system-ui, sans-serif;
  background: var(--surface); color: var(--ink);
}
@media (prefers-color-scheme: dark) {
  :root {
    --surface: #222328; --ink: #f2f2f5; --muted: #b6b6c0; --field: #303136;
    --accent: #b6bdf7; --on-accent: #1b203d; --tint: #33394f;
    --line: #454650; --hover: #2e2f36;
  }
}
* { box-sizing: border-box }
body, h1, p { margin: 0 }
#panel { height: 100vh; display: grid; grid-template-rows: auto minmax(0, 1fr) auto }
header { display: flex; flex-wrap: wrap; align-items: center; gap: var(--gap); padding: 16px var(--gap) 8px }
h1 { font-size: 17px; letter-spacing: -.025em; font-weight: 650; margin-left: 3px }
.count { font-variant-numeric: tabular-nums; color: var(--muted); margin-left: auto; margin-right: 4px }
label { width: 100%; position: relative; display: flex; align-items: center }
svg { width: 17px; height: 17px; flex: none; stroke: currentColor; fill: none; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.5 }
label svg { position: absolute; left: 8px; color: var(--muted); pointer-events: none }
button, input { width: 100%; color: inherit; font: inherit; border-radius: var(--radius); appearance: none }
input { background: var(--field); border: 1px solid var(--line); padding: 6px 6px 6px 31px }
input::placeholder { color: var(--muted) }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px }
nav, section { overflow-y: auto; padding: 4px 8px; scroll-padding: 4px }
button { display: flex; align-items: center; gap: 8px; cursor: pointer; border: 0; padding: 9px 8px; background: transparent; text-align: left }
button span { overflow-wrap: anywhere; flex: 1; min-width: 0 }
nav svg { color: var(--muted) }
button:hover { background: var(--hover) }
button[aria-current="true"] { background: var(--tint); font-weight: 600 }
button[aria-current="true"] svg { color: var(--accent) }
button:active { opacity: .8 }
section { align-self: center; text-align: center; max-width: 240px; justify-self: center; color: var(--muted); padding: 16px }
strong { display: block; color: var(--ink); margin-bottom: 5px }
footer { border-top: 1px solid var(--line); padding: var(--gap) }
footer button { background: var(--accent); color: var(--on-accent); font-weight: 550; justify-content: center }
footer button:hover { background: color-mix(in srgb, var(--accent), var(--ink) 12%) }
</style>
