<script setup>
import { User } from '@lucide/vue'
import AuthField from './AuthField.vue'

// 统一账号字段的图标和输入配置，校验结果由父表单传入。
const model = defineModel({ type: String, default: '' })
defineProps({
  id: { type: String, required: true },
  name: { type: String, default: 'username' },
  placeholder: { type: String, default: '请输入账号' },
  error: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
})
defineEmits(['blur'])
</script>

<template>
  <AuthField
    :id="id"
    v-model="model"
    :name="name"
    label="账号"
    type="text"
    autocomplete="username"
    :placeholder="placeholder"
    :error="error"
    :disabled="disabled"
    @blur="$emit('blur')"
  >
    <template #icon>
      <User :size="16" aria-hidden="true" />
    </template>
  </AuthField>
</template>
