<script setup>
import { computed, ref } from 'vue'
import { Eye, EyeOff } from '@lucide/vue'

// 输入值由父表单管理，本组件只负责字段展示与密码可见性。
const model = defineModel({ type: String, default: '' })
const props = defineProps({
  id: { type: String, required: true },
  name: { type: String, required: true },
  label: { type: String, required: true },
  type: { type: String, default: 'text' },
  autocomplete: { type: String, default: '' },
  placeholder: { type: String, default: '' },
  error: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  revealable: { type: Boolean, default: false },
})
defineEmits(['blur'])

const revealed = ref(false)

const inputType = computed(() => {
  if (props.revealable && revealed.value) {
    return 'text'
  }
  return props.type
})

const toggleText = computed(() => {
  if (revealed.value) {
    return '隐藏密码'
  }
  return '显示密码'
})
</script>

<template>
  <div class="field">
    <label class="field__label" :for="id">{{ label }}</label>
    <div class="field__box" :class="{ 'is-invalid': error }">
      <span class="field__icon">
        <slot name="icon" />
      </span>
      <input
        :id="id"
        v-model="model"
        :name="name"
        :type="inputType"
        :autocomplete="autocomplete"
        :placeholder="placeholder"
        :disabled="disabled"
        :aria-invalid="Boolean(error)"
        :aria-describedby="`${id}-error`"
        @blur="$emit('blur')"
      />
      <button
        v-if="revealable"
        class="field__toggle"
        type="button"
        :aria-label="toggleText"
        :title="toggleText"
        :disabled="disabled"
        @click="revealed = !revealed"
      >
        <EyeOff v-if="revealed" :size="16" aria-hidden="true" />
        <Eye v-else :size="16" aria-hidden="true" />
      </button>
    </div>
    <p :id="`${id}-error`" v-show="error" class="field__error">{{ error }}</p>
  </div>
</template>

<style scoped>
.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field__label {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
}

.field__box {
  position: relative;
  display: flex;
  align-items: center;
  height: 40px;
  background: var(--surface);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.field__box:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.field__box.is-invalid {
  border-color: var(--danger);
}

.field__box.is-invalid:focus-within {
  box-shadow: 0 0 0 3px var(--danger-soft);
}

.field__icon {
  display: flex;
  flex: none;
  margin-left: 12px;
  color: var(--text-faint);
}

.field__box input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0 10px;
  background: transparent;
  border: 0;
  outline: none;
}

.field__box input::placeholder {
  color: var(--text-faint);
}

.field__box:has(.field__toggle) input {
  padding-right: 0;
}

.field__toggle {
  display: grid;
  place-items: center;
  flex: none;
  width: 34px;
  height: 100%;
  margin-right: 3px;
  color: var(--text-faint);
  background: transparent;
  border: 0;
  border-radius: var(--radius);
  cursor: pointer;
}

.field__toggle:hover:not(:disabled) {
  color: var(--text-muted);
}

.field__error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
}

</style>
