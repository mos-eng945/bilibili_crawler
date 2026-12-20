<script setup>
import { computed, onBeforeUnmount, watch } from 'vue'
import { X } from '@lucide/vue'

const props = defineProps({
  open: {
    type: Boolean,
    default: false,
  },
  title: {
    type: String,
    default: '确认操作',
  },
  description: {
    type: String,
    default: '',
  },
  confirmText: {
    type: String,
    default: '确认',
  },
  cancelText: {
    type: String,
    default: '取消',
  },
  loading: {
    type: Boolean,
    default: false,
  },
  danger: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['confirm', 'cancel'])

const confirmButtonLabel = computed(() => {
  if (props.loading) {
    return '处理中…'
  }
  return props.confirmText
})

function handleCancel() {
  if (props.loading) {
    return
  }
  emit('cancel')
}

function handleConfirm() {
  if (props.loading) {
    return
  }
  emit('confirm')
}

function handleKeydown(event) {
  if (event.key === 'Escape' && props.open && !props.loading) {
    emit('cancel')
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      document.addEventListener('keydown', handleKeydown)
    } else {
      document.removeEventListener('keydown', handleKeydown)
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  document.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="confirm-backdrop"
      role="dialog"
      aria-modal="true"
      :aria-label="title"
      @click.self="handleCancel"
    >
      <section class="confirm-dialog">
        <header class="confirm-dialog__header">
          <h2>{{ title }}</h2>
          <button
            class="confirm-dialog__close"
            type="button"
            aria-label="关闭弹窗"
            :disabled="loading"
            @click="handleCancel"
          >
            <X :size="18" aria-hidden="true" />
          </button>
        </header>

        <p v-if="description" class="confirm-dialog__description">{{ description }}</p>

        <footer class="confirm-dialog__actions">
          <button
            class="confirm-dialog__button confirm-dialog__button--cancel"
            type="button"
            :disabled="loading"
            @click="handleCancel"
          >
            {{ cancelText }}
          </button>
          <button
            class="confirm-dialog__button"
            :class="{
              'confirm-dialog__button--danger': danger,
              'confirm-dialog__button--primary': !danger,
            }"
            type="button"
            :disabled="loading"
            @click="handleConfirm"
          >
            {{ confirmButtonLabel }}
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.confirm-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(15, 23, 42, 0.42);
  backdrop-filter: blur(3px);
}

.confirm-dialog {
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: min(420px, 100%);
  padding: 22px 24px;
  color: var(--text-strong, #0f172a);
  background: var(--surface, #ffffff);
  border: 1px solid var(--border, rgba(15, 23, 42, 0.08));
  border-radius: 16px;
  box-shadow: 0 24px 60px -16px rgba(15, 23, 42, 0.28);
}

.confirm-dialog__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.confirm-dialog__header h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  line-height: 1.3;
}

.confirm-dialog__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  color: var(--text-muted, #64748b);
  background: transparent;
  border: 0;
  border-radius: 8px;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.confirm-dialog__close:hover:not(:disabled) {
  color: var(--text-strong, #0f172a);
  background: var(--surface-hover, #f1f5fb);
}

.confirm-dialog__close:disabled {
  opacity: 0.45;
  cursor: default;
}

.confirm-dialog__description {
  margin: 0;
  color: var(--text-muted, #64748b);
  font-size: 14px;
  line-height: 1.6;
}

.confirm-dialog__actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding-top: 4px;
}

.confirm-dialog__button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 36px;
  padding: 0 16px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  border-radius: 10px;
  cursor: pointer;
  transition: transform 0.14s ease, background-color 0.14s ease, border-color 0.14s ease, opacity 0.14s ease;
}

.confirm-dialog__button--cancel {
  color: var(--text-strong, #0f172a);
  background: var(--surface-subtle, #f8fafd);
  border: 1px solid var(--border-strong, rgba(15, 23, 42, 0.14));
}

.confirm-dialog__button--cancel:hover:not(:disabled) {
  background: var(--surface-hover, #f1f5fb);
}

.confirm-dialog__button--primary {
  color: #ffffff;
  background: var(--accent-gradient, linear-gradient(135deg, #fb7299, #e14d79));
  border: 1px solid transparent;
}

.confirm-dialog__button--danger {
  color: #ffffff;
  background: var(--danger, #dc2626);
  border: 1px solid transparent;
}

.confirm-dialog__button--danger:hover:not(:disabled) {
  background: #b91c1c;
}

.confirm-dialog__button:disabled {
  opacity: 0.55;
  cursor: default;
}

@media (max-width: 480px) {
  .confirm-backdrop {
    padding: 14px;
  }

  .confirm-dialog {
    padding: 18px 16px;
  }

  .confirm-dialog__actions {
    flex-direction: column-reverse;
  }

  .confirm-dialog__button {
    width: 100%;
  }
}
</style>
