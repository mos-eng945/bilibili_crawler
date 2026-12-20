<script setup>
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { UserPlus } from '@lucide/vue'

import {
  ACCOUNT_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  useAuthStore,
} from '@/stores'
import { registerAccount } from '@/api'
import AccountField from '@/components/auth/AccountField.vue'
import PasswordField from '@/components/auth/PasswordField.vue'

const authStore = useAuthStore()

const router = useRouter()
const account = ref('')
const password = ref('')
const confirmation = ref('')
const blurred = ref({ account: false, password: false, confirmation: false })
const submitted = ref(false)
const loading = ref(false)
const apiError = ref('')

/**
 * 前端注册校验：
 * 1. 账号不能为空，长度不能超过 ACCOUNT_MAX_LENGTH
 * 2. 密码长度不能小于 PASSWORD_MIN_LENGTH，且不能超过 PASSWORD_MAX_LENGTH
 * 3. 确认密码不能为空，不能超过 PASSWORD_MAX_LENGTH，且必须与密码一致
 */
const errors = computed(() => {
  const result = {
    account: '',
    password: '',
    confirmation: '',
  }

  const trimmedAccount = account.value.trim()

  if (!trimmedAccount) {
    result.account = '请输入邮箱或用户名'
  } else if (trimmedAccount.length > ACCOUNT_MAX_LENGTH) {
    result.account = `账号不能超过 ${ACCOUNT_MAX_LENGTH} 个字符`
  }

  if (password.value.length < PASSWORD_MIN_LENGTH) {
    result.password = `密码至少需要 ${PASSWORD_MIN_LENGTH} 位`
  } else if (password.value.length > PASSWORD_MAX_LENGTH) {
    result.password = `密码不能超过 ${PASSWORD_MAX_LENGTH} 个字符`
  }

  if (!confirmation.value) {
    result.confirmation = '请再次输入密码'
  } else if (confirmation.value.length > PASSWORD_MAX_LENGTH) {
    result.confirmation = `密码不能超过 ${PASSWORD_MAX_LENGTH} 个字符`
  } else if (confirmation.value !== password.value) {
    result.confirmation = '两次输入的密码不一致'
  }

  return result
})

const isValid = computed(() => {
  if (errors.value.account) {
    return false
  }
  if (errors.value.password) {
    return false
  }
  if (errors.value.confirmation) {
    return false
  }
  return true
})

function errorFor(field) {
  if (!blurred.value[field] && !submitted.value) {
    return ''
  }
  return errors.value[field]
}

async function handleSubmit() {
  submitted.value = true

  if (loading.value) {
    return
  }
  apiError.value = ''
  if (!isValid.value) {
    return
  }

  loading.value = true

  try {
    const data = await registerAccount({
      username: account.value.trim(),
      password: password.value,
      confirm_password: confirmation.value,
    })
    authStore.setSession(data.token, true, data.user)
    await router.replace('/overview')
  } catch (err) {
    apiError.value = err.message || '注册失败'
  } finally {
    loading.value = false
  }
}

const submitText = computed(() => {
  if (loading.value) {
    return '注册中'
  }
  return '注册并进入'
})
</script>

<template>
  <div class="register">
    <main class="panel">
      <img class="panel__mark" src="@/assets/brand.png" alt="" width="48" height="48" />
      <h1 class="panel__title">创建账号</h1>
      <p class="panel__description">注册后进入 Bilibili 数据分析台。</p>

      <form class="form" novalidate @submit.prevent="handleSubmit">
        <AccountField
          id="register-account"
          v-model="account"
          name="account"
          placeholder="邮箱或用户名"
          :error="errorFor('account')"
          :disabled="loading"
          @blur="blurred.account = true"
        />

        <PasswordField
          id="register-password"
          v-model="password"
          autocomplete="new-password"
          placeholder="至少 8 位"
          :error="errorFor('password')"
          :disabled="loading"
          @blur="blurred.password = true"
        />

        <PasswordField
          id="register-confirmation"
          v-model="confirmation"
          name="confirmation"
          label="确认密码"
          autocomplete="new-password"
          placeholder="再次输入密码"
          :error="errorFor('confirmation')"
          :disabled="loading"
          @blur="blurred.confirmation = true"
        />

        <p v-if="apiError" class="field__error">{{ apiError }}</p>

        <button class="submit" type="submit" :disabled="loading">
          <UserPlus :size="16" aria-hidden="true" />
          <span>{{ submitText }}</span>
        </button>
      </form>

      <p class="auth-switch">
        已有账号？
        <RouterLink to="/login">返回登录</RouterLink>
      </p>
    </main>
  </div>
</template>

<style scoped>
.register {
  display: grid;
  place-items: center;
  min-height: 100%;
  padding: 40px 20px;
  background-color: var(--bg);
  background-image:
    radial-gradient(circle at 18% 15%, rgba(251, 114, 153, 0.16), transparent 42%),
    radial-gradient(circle at 84% 85%, rgba(0, 174, 236, 0.14), transparent 44%),
    radial-gradient(rgba(15, 23, 42, 0.05) 1px, transparent 1px);
  background-size: 100% 100%, 100% 100%, 24px 24px;
}

.panel {
  position: relative;
  width: 100%;
  max-width: 416px;
  padding: 38px 34px 30px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(16px);
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
  box-shadow: var(--shadow-panel);
}

.panel::before {
  position: absolute;
  top: 0;
  right: 0;
  left: 0;
  height: 3px;
  background: var(--brand-stripe);
  content: '';
}

.panel__mark {
  display: block;
  filter: drop-shadow(0 6px 14px rgba(251, 114, 153, 0.3));
}

.panel__title {
  margin: 16px 0 0;
  color: var(--text-strong);
  font-size: 21px;
  font-weight: 800;
  letter-spacing: -0.02em;
}

.panel__description {
  margin: 7px 0 24px;
  color: var(--text-muted);
  font-size: 12px;
}

.form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.submit {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 44px;
  margin-top: 2px;
  color: #ffffff;
  background: var(--accent-gradient);
  border: 1px solid transparent;
  border-radius: var(--radius);
  font-size: 14px;
  font-weight: 600;
  box-shadow: var(--shadow-accent);
  cursor: pointer;
  transition: transform 0.16s ease, box-shadow 0.16s ease, opacity 0.16s ease;
}

.submit:hover:not(:disabled) {
  transform: translateY(-1px);
  box-shadow: 0 10px 22px -6px rgba(225, 77, 121, 0.54);
}

.field__error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
}

.auth-switch {
  margin: 18px 0 0;
  color: var(--text-muted);
  font-size: 12px;
  text-align: center;
}

.auth-switch a {
  color: var(--accent-strong);
  font-weight: 600;
  text-decoration: none;
}

.auth-switch a:hover {
  text-decoration: underline;
}

@media (max-width: 420px) {
  .register {
    padding: 24px 16px;
  }

  .panel {
    padding: 26px 20px 24px;
  }
}
</style>
