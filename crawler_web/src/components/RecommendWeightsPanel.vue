<script setup>
import { computed } from 'vue'
import { SlidersHorizontal } from '@lucide/vue'
import {
  WEIGHT_FIELDS,
  WEIGHT_PRESETS,
  normalizeRecommendWeights,
} from '@/config/recommendOptions'

const weights = defineModel('weights', {
  type: Object,
  required: true,
})

const props = defineProps({
  loading: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['apply'])

const normalizedWeights = computed(() => normalizeRecommendWeights(weights.value))

function formatPercent(value) {
  return `${Math.round((Number(value) || 0) * 100)}%`
}

function isPresetActive(preset) {
  const current = normalizedWeights.value
  for (const field of WEIGHT_FIELDS) {
    const diff = Math.abs((current[field.key] || 0) - (preset.weights[field.key] || 0))
    if (diff > 0.02) {
      return false
    }
  }
  return true
}

function selectPreset(preset) {
  if (props.loading) {
    return
  }
  weights.value = { ...preset.weights }
  emit('apply')
}

function updateWeightField(fieldKey, event) {
  const nextValue = Number(event.target.value)
  if (!Number.isFinite(nextValue)) {
    return
  }
  weights.value = {
    ...weights.value,
    [fieldKey]: nextValue,
  }
}

function handleApply() {
  if (props.loading) {
    return
  }
  weights.value = normalizeRecommendWeights(weights.value)
  emit('apply')
}
</script>

<template>
  <details class="weights-panel">
    <summary class="weights-panel__summary">
      <SlidersHorizontal :size="15" aria-hidden="true" />
      <span>推荐权重调节</span>
      <span class="weights-panel__preview">
        相关 {{ formatPercent(normalizedWeights.semantic_similarity) }} ·
        热度 {{ formatPercent(normalizedWeights.popularity) }} ·
        弹幕 {{ formatPercent(normalizedWeights.sentiment) }} ·
        评论 {{ formatPercent(normalizedWeights.comment_quality) }}
      </span>
    </summary>

    <div class="weights-panel__body">
      <div class="weights-presets" role="group" aria-label="推荐权重预设">
        <button
          v-for="preset in WEIGHT_PRESETS"
          :key="preset.key"
          type="button"
          class="weights-preset"
          :class="{ 'is-active': isPresetActive(preset) }"
          :disabled="loading"
          @click="selectPreset(preset)"
        >
          {{ preset.label }}
        </button>
      </div>

      <div class="weights-sliders">
        <div v-for="field in WEIGHT_FIELDS" :key="field.key" class="weights-slider">
          <div class="weights-slider__header">
            <label :for="'weight-' + field.key">{{ field.label }}</label>
            <span>{{ formatPercent(normalizedWeights[field.key]) }}</span>
          </div>
          <input
            :id="'weight-' + field.key"
            type="range"
            min="0"
            max="1"
            step="0.05"
            :value="weights[field.key]"
            :disabled="loading"
            @input="updateWeightField(field.key, $event)"
          />
        </div>
      </div>

      <div class="weights-panel__footer">
        <button
          type="button"
          class="query-button"
          :disabled="loading"
          @click="handleApply"
        >
          应用权重重新排序
        </button>
      </div>
    </div>
  </details>
</template>

<style scoped>
.weights-panel {
  background: var(--overview-panel);
  border: 1px solid var(--overview-border);
  border-radius: 14px;
  box-shadow: var(--shadow-sm);
}

.weights-panel__summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 11px 16px;
  color: var(--overview-text);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  list-style: none;
}

.weights-panel__summary::-webkit-details-marker {
  display: none;
}

.weights-panel__preview {
  margin-left: auto;
  color: var(--overview-muted);
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.weights-panel__body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 0 16px 16px;
  border-top: 1px solid var(--overview-border);
}

.weights-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 12px;
}

.weights-preset {
  height: 30px;
  padding: 0 12px;
  color: var(--overview-muted);
  font-size: 12px;
  font-weight: 600;
  background: var(--overview-surface);
  border: 1px solid var(--overview-border-strong);
  border-radius: 999px;
  cursor: pointer;
  transition: color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;
}

.weights-preset:hover:not(:disabled) {
  color: var(--overview-accent-strong);
  border-color: var(--overview-accent-border);
  background: var(--overview-accent-soft);
}

.weights-preset.is-active {
  color: #ffffff;
  background: var(--accent-gradient);
  border-color: transparent;
}

.weights-sliders {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
}

.weights-slider {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.weights-slider__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.weights-slider__header label {
  color: var(--overview-muted);
  font-weight: 600;
}

.weights-slider__header span {
  color: var(--overview-text);
  font-weight: 700;
}

.weights-slider input[type='range'] {
  width: 100%;
  accent-color: var(--overview-accent);
}

.weights-panel__footer {
  display: flex;
  justify-content: flex-end;
}

.weights-panel__footer .query-button {
  height: 32px;
  padding: 0 14px;
  font-size: 12px;
}

@media (max-width: 900px) {
  .weights-sliders {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 520px) {
  .weights-sliders {
    grid-template-columns: 1fr;
  }

  .weights-panel__preview {
    margin-left: 0;
    width: 100%;
  }
}
</style>
