<script setup lang="ts">
import { computed } from 'vue'
import type { Filter, LibraryState } from './contract.ts'

const props = defineProps<{ state?: LibraryState, probe: boolean }>()
const emit = defineEmits<{ filter: [kind: Filter] }>()
const pins = document.getElementById('hub-pins')
const recent = document.getElementById('hub-recent')
const label = computed(() => props.state?.language === 'en'
  ? { library: 'Library', all: 'All types', board: 'Boards', artifact: 'Artifacts', filter: 'Item type in Trash',
      empty: 'Pin projects from the ••• menu.', screens: 'Recent screens', compare: 'Compare', pages: 'Pages' }
  : { library: 'Библиотека', all: 'Все типы', board: 'Холсты', artifact: 'Артефакты', filter: 'Тип элемента в корзине',
      empty: 'Закрепляйте проекты через меню «•••».', screens: 'Недавние экраны', compare: 'Сравнить', pages: 'Страницы' })
function tone(id: string): number {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.codePointAt(0)!) % 360
  return hash
}
function change(event: Event): void {
  if (!(event.target instanceof HTMLSelectElement)) return
  const kind = event.target.value
  if (kind === 'all' || kind === 'board' || kind === 'artifact') emit('filter', kind)
}
</script>

<template>
  <span v-if="probe">{{ label.library }}</span>
  <template v-if="state">
    <Teleport v-if="pins" :to="pins">
      <a v-for="pin in state.pins" :key="pin.id" :href="pin.href" :title="pin.title" :aria-label="pin.title" translate="no" data-no-i18n>
        <span class="hub-letter" :style="{ '--tone': tone(pin.id) }" aria-hidden="true">{{ Array.from(pin.title)[0] || '•' }}</span>
        <span class="hub-name">{{ pin.title }}</span>
      </a>
      <p v-if="!state.pins.length" class="hub-quiet" data-no-i18n>{{ label.empty }}</p>
    </Teleport>
    <Teleport v-if="recent && !state.trash" :to="recent">
      <div v-if="state.resume" class="hub-resume" data-no-i18n>
        <a class="libworkspace" :href="state.resume.href" :title="state.resume.title" translate="no">{{ state.resume.title }}</a>
        <a v-if="state.resume.compare" :href="state.resume.compare">{{ label.compare }}</a>
      </div>
      <template v-if="state.recent.length">
        <div class="hub-title" data-no-i18n><h2>{{ label.screens }}</h2></div>
        <div class="hub-screens" data-no-i18n>
          <a v-for="item in state.recent" :key="item.href" class="hub-screen" :href="item.href" :title="item.title + ' · ' + item.boardTitle" translate="no">
            <svg class="hub-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3H15l4 4v14H5V3z M14 3v5h5 M9 12h6 M9 16h6"/></svg>
            <span class="hub-name">{{ item.title }}</span><small class="hub-name">{{ item.boardTitle }}</small>
          </a>
        </div>
      </template>
    </Teleport>
    <select v-if="state.trash" id="libraryTrashFilter" :aria-label="label.filter" :value="state.filter" @change="change">
      <option value="all">{{ label.all }}</option>
      <option value="board">{{ label.board }}</option>
      <option value="artifact">{{ label.artifact }}</option>
    </select>
    <section v-if="state.pages.length && !state.trash" id="libraryPages" aria-labelledby="libraryPagesTitle">
      <div class="hub-title"><h2 id="libraryPagesTitle">{{ label.pages }}</h2></div>
      <div class="hub-screens">
        <a v-for="item in state.pages" :key="item.href" class="hub-screen" :href="item.href" :title="item.title + ' · ' + item.boardTitle" translate="no">
          <svg class="hub-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v14H3z M9 5v14"/></svg>
          <span class="hub-name">{{ item.title }}</span><small class="hub-name">{{ item.boardTitle }}</small>
        </a>
      </div>
    </section>
  </template>
</template>

<style>
#atlasLibraryPanel { display: contents }
#library #hub-recent .hub-resume a + a { flex: none }
#library #libraryTrashFilter {
  color: var(--ink); background: var(--surface); border: 1px solid var(--line); min-height: 32px;
  max-width: 100%; padding: 0 8px; border-radius: 7px; font-size: 13px;
}
#library #libraryPages { flex: 1 0 100%; min-width: 0; order: 1; margin-block: 10px 12px }
#library #libraryPages .hub-name { overflow: hidden; white-space: nowrap; text-overflow: ellipsis }
</style>
