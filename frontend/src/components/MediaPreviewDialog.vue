<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Check, Copy, ExternalLink, X } from '@lucide/vue'

const props = defineProps({
  open: {
    type: Boolean,
    default: false,
  },
  title: {
    type: String,
    default: '图片预览',
  },
  src: {
    type: String,
    default: '',
  },
  alt: {
    type: String,
    default: '',
  },
})

const emit = defineEmits(['close'])

const imageFailed = ref(false)
const copied = ref(false)
let copyResetTimer = null

const normalizedSrc = computed(() => {
  if (!props.src) {
    return ''
  }
  return String(props.src).trim()
})

const canOpenExternal = computed(() => {
  if (!normalizedSrc.value) {
    return false
  }
  return normalizedSrc.value.startsWith('http://') || normalizedSrc.value.startsWith('https://')
})

function closeDialog() {
  emit('close')
}

function handleKeydown(event) {
  if (event.key === 'Escape' && props.open) {
    closeDialog()
  }
}

async function copyUrl() {
  if (!normalizedSrc.value) {
    return
  }

  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(normalizedSrc.value)
      copied.value = true
      if (copyResetTimer) {
        clearTimeout(copyResetTimer)
      }
      copyResetTimer = setTimeout(() => {
        copied.value = false
      }, 1800)
    }
  } catch {
    copied.value = false
  }
}

watch(
  () => props.src,
  () => {
    imageFailed.value = false
    copied.value = false
  },
)

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      imageFailed.value = false
      copied.value = false
      document.addEventListener('keydown', handleKeydown)
    } else {
      document.removeEventListener('keydown', handleKeydown)
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  document.removeEventListener('keydown', handleKeydown)
  if (copyResetTimer) {
    clearTimeout(copyResetTimer)
  }
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="media-backdrop"
      role="dialog"
      aria-modal="true"
      :aria-label="title"
      @click.self="closeDialog"
    >
      <section class="media-dialog">
        <header class="media-dialog__header">
          <h2>{{ title }}</h2>
          <button
            class="media-dialog__close"
            type="button"
            aria-label="关闭预览"
            @click="closeDialog"
          >
            <X :size="18" aria-hidden="true" />
          </button>
        </header>

        <figure class="media-dialog__preview">
          <img
            v-if="normalizedSrc && !imageFailed"
            :src="normalizedSrc"
            :alt="alt || title"
            decoding="async"
            referrerpolicy="no-referrer"
            @error="imageFailed = true"
          />
          <p v-else class="media-dialog__empty">暂无法加载图片预览</p>
        </figure>

        <div class="media-dialog__url-box">
          <label class="media-dialog__label" for="media-preview-url">图片地址</label>
          <input
            id="media-preview-url"
            class="media-dialog__input"
            type="text"
            readonly
            :value="normalizedSrc || '暂无地址'"
            @focus="$event.target.select()"
          />
        </div>

        <footer class="media-dialog__actions">
          <button
            class="media-btn media-btn--primary"
            type="button"
            :disabled="!normalizedSrc"
            @click="copyUrl"
          >
            <Check v-if="copied" :size="15" aria-hidden="true" />
            <Copy v-else :size="15" aria-hidden="true" />
            <span v-if="copied">已复制地址</span>
            <span v-else>复制地址</span>
          </button>

          <a
            v-if="canOpenExternal"
            class="media-btn media-btn--secondary"
            :href="normalizedSrc"
            target="_blank"
            rel="noopener noreferrer"
          >
            <ExternalLink :size="15" aria-hidden="true" />
            <span>新标签打开</span>
          </a>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.media-backdrop {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgba(15, 23, 42, 0.56);
  backdrop-filter: blur(4px);
}

.media-dialog {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: min(560px, 100%);
  max-height: calc(100vh - 40px);
  padding: 18px 20px 20px;
  overflow-y: auto;
  color: var(--text-strong, #0f172a);
  background: var(--surface, #ffffff);
  border: 1px solid var(--border, rgba(15, 23, 42, 0.1));
  border-radius: 16px;
  box-shadow: 0 24px 60px rgba(15, 23, 42, 0.24);
}

.media-dialog__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.media-dialog__header h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
}

.media-dialog__close {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  color: var(--text-muted, #64748b);
  background: transparent;
  border: 0;
  border-radius: 8px;
  cursor: pointer;
}

.media-dialog__close:hover {
  color: var(--text-strong, #0f172a);
  background: var(--surface-hover, #f1f5fb);
}

.media-dialog__preview {
  display: grid;
  place-items: center;
  min-height: 180px;
  max-height: 340px;
  margin: 0;
  padding: 12px;
  overflow: hidden;
  background: var(--bg, #f5f7fc);
  border: 1px solid var(--border, rgba(15, 23, 42, 0.08));
  border-radius: 12px;
}

.media-dialog__preview img {
  max-width: 100%;
  max-height: 312px;
  object-fit: contain;
  border-radius: 8px;
}

.media-dialog__empty {
  margin: 0;
  color: var(--text-muted, #64748b);
  font-size: 13px;
}

.media-dialog__url-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.media-dialog__label {
  color: var(--text-muted, #64748b);
  font-size: 12px;
  font-weight: 600;
}

.media-dialog__input {
  width: 100%;
  height: 38px;
  padding: 0 12px;
  color: var(--text-strong, #0f172a);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  background: var(--bg, #f5f7fc);
  border: 1px solid var(--border, rgba(15, 23, 42, 0.12));
  border-radius: 8px;
}

.media-dialog__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 10px;
}

.media-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 14px;
  font-size: 13px;
  font-weight: 600;
  text-decoration: none;
  border-radius: 9px;
  cursor: pointer;
}

.media-btn--primary {
  color: #ffffff;
  background: var(--accent-gradient, #fb7299);
  border: 1px solid transparent;
}

.media-btn--primary:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

.media-btn--secondary {
  color: var(--text-strong, #0f172a);
  background: var(--surface, #ffffff);
  border: 1px solid var(--border-strong, rgba(15, 23, 42, 0.16));
}

.media-btn--secondary:hover {
  background: var(--surface-hover, #f1f5fb);
}

@media (max-width: 480px) {
  .media-dialog-backdrop {
    padding: 12px;
  }

  .media-dialog {
    padding: 16px;
  }

  .media-dialog__actions {
    flex-direction: column;
  }

  .media-btn {
    justify-content: center;
    width: 100%;
  }
}
</style>
