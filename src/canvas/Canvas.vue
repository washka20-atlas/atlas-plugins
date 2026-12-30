<script setup lang="ts">
import { computed } from 'vue'
import { send } from './engine.ts'

const props = defineProps<{ zoom: number, count: number, language: 'ru' | 'en' }>()
const pairSlot = document.querySelector<HTMLElement>('#selectionTools span#comparePair')
const label = computed(() => props.language === 'en'
  ? { out: 'Zoom out', in: 'Zoom in', fit: 'Fit all', selected: 'Fit selection', compare: 'Compare selected screens' }
  : { out: 'Уменьшить масштаб', in: 'Увеличить масштаб', fit: 'Вписать всё', selected: 'Вписать выделение', compare: 'Сравнить выбранные экраны' })
</script>

<template>
  <button id="minus" type="button" :aria-label="label.out" :title="label.out" @click="send({ type: 'step', factor: 1 / 1.3 })">
    <svg class="ico" aria-hidden="true"><use href="#atlas-icon-minus"/></svg>
  </button>
  <output id="zoom">{{ Math.round(zoom * 100) }}%</output>
  <button id="plus" type="button" :aria-label="label.in" :title="label.in" @click="send({ type: 'step', factor: 1.3 })">
    <svg class="ico" aria-hidden="true"><use href="#atlas-icon-plus"/></svg>
  </button>
  <i class="divider"></i>
  <button id="fit" type="button" :aria-label="label.fit" :title="label.fit" @click="send({ type: 'fit' })">
    <svg class="ico" aria-hidden="true"><use href="#atlas-icon-scan"/></svg>{{ label.fit }}
  </button>
  <button id="fitSelection" type="button" :aria-label="label.selected" :title="label.selected" :disabled="!count" @click="send({ type: 'fitSelection' })">
    <svg class="ico" aria-hidden="true"><use href="#atlas-icon-maximize-2"/></svg>
  </button>
  <Teleport :to="pairSlot ?? '#panel'" :disabled="!pairSlot">
    <button v-if="count === 2" id="canvasCompare" type="button" :class="{ primary: pairSlot }"
      :aria-label="pairSlot ? undefined : label.compare" :title="label.compare" @click="send({ type: 'compare' })">
      {{ pairSlot ? (language === 'en' ? 'Compare' : 'Сравнить') : 'A/B' }}
    </button>
  </Teleport>
</template>

<style>
#atlasCanvasPanel { display: contents; color: var(--ink) }
#atlasCanvasPanel #zoom { font-variant-numeric: tabular-nums }
@container (max-width: 470px) {
  #atlasCanvasPanel #canvasCompare { display: none }
}
@container (max-width: 340px) {
  #atlasCanvasPanel #zoom { width: 36px; font-size: 11px }
  #stage .controls:has(#atlasCanvasPanel) { gap: 0 }
}
</style>
