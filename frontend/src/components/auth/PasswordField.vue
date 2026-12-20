<script setup>
import { Lock } from '@lucide/vue'
import AuthField from './AuthField.vue'

// 登录密码、注册密码和确认密码共用结构，各自传入标签和自动填充方式。
const model = defineModel({ type: String, default: '' })
defineProps({
  id: { type: String, required: true },
  name: { type: String, default: 'password' },
  label: { type: String, default: '密码' },
  autocomplete: { type: String, default: 'current-password' },
  placeholder: { type: String, default: '请输入密码' },
  error: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  revealable: { type: Boolean, default: false },
})
defineEmits(['blur'])
</script>

<template>
  <AuthField
    :id="id"
    v-model="model"
    :name="name"
    :label="label"
    type="password"
    :autocomplete="autocomplete"
    :placeholder="placeholder"
    :error="error"
    :disabled="disabled"
    :revealable="revealable"
    @blur="$emit('blur')"
  >
    <template #icon>
      <Lock :size="16" aria-hidden="true" />
    </template>
  </AuthField>
</template>
