<script setup>
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { CircleAlert, LoaderCircle, LogIn } from '@lucide/vue'

import { ACCOUNT_MAX_LENGTH, PASSWORD_MAX_LENGTH, setSession } from '@/auth'
import { loginAccount } from '@/api'
import AccountField from '@/components/auth/AccountField.vue'
import PasswordField from '@/components/auth/PasswordField.vue'

const loading = ref(false)
const error = ref('')
const usernameInput = ref('')
const passwordInput = ref('')
const remember = ref(true)
const blurred = ref({ username: false, password: false }) // 记录字段是否已失去焦点
const submitted = ref(false)
const route = useRoute()
const router = useRouter()

/**
 * 计算错误信息
 * 1. 用户名和密码都不能为空
 * 2. 用户名和密码长度不能超过各自配置的最大长度
 */
const errors = computed(() => {
  // 输入值保存在 ref 中，这个对象只保存各字段的校验错误信息。
  const validationErrors = {
    usernameError: '',
    passwordError: '',
  }

  const trimmedUsername = usernameInput.value.trim()

  if (!trimmedUsername) {
    validationErrors.usernameError = '请输入账号'
  } else if (trimmedUsername.length > ACCOUNT_MAX_LENGTH) {
    validationErrors.usernameError = `账号不能超过 ${ACCOUNT_MAX_LENGTH} 个字符`
  }

  if (!passwordInput.value) {
    validationErrors.passwordError = '请输入密码'
  } else if (passwordInput.value.length > PASSWORD_MAX_LENGTH) {
    validationErrors.passwordError = `密码不能超过 ${PASSWORD_MAX_LENGTH} 个字符`
  }

  return validationErrors
})

const isValid = computed(() => {
  if (errors.value.usernameError || errors.value.passwordError) {
    return false
  }

  return true
})

const submitText = computed(() => {
  if (loading.value) {
    return '登录中'
  }
  return '登录'
})

/**
 * 字段失焦或提交表单后才显示校验错误，避免刚进入页面就提示错误。
 */
function errorFor(field) {
  if (!blurred.value[field] && !submitted.value) {
    return ''
  }
  if (field === 'username') {
    return errors.value.usernameError
  }
  if (field === 'password') {
    return errors.value.passwordError
  }
  return ''
}

async function handleSubmit() {
  submitted.value = true

  if (loading.value) {
    return
  }
  error.value = ''
  if (!isValid.value) {
    return
  }

  loading.value = true

  try {
    const data = await loginAccount({
      username: usernameInput.value.trim(),
      password: passwordInput.value,
    })
    setSession(data.token, remember.value, data.user)

    const redirect = route.query.redirect
    if (isInternalRedirect(redirect)) {
      await router.replace(redirect)
      return
    }

    await router.replace('/project')
  } catch (err) {
    error.value = err.message || '登录失败'
  } finally {
    loading.value = false
  }
}

// 仅允许站内路径，避免登录后跳转到外部网站。
function isInternalRedirect(path) {
  if (typeof path !== 'string') {
    return false
  }

  return path.startsWith('/') && !path.startsWith('//')
}
</script>

<template>
  <div class="login">
    <main class="panel">
      <img class="panel__mark" src="@/assets/brand.svg" alt="" width="48" height="48" />
      <h1 class="panel__title">Bilibili 数据分析台</h1>
      <form class="form" novalidate @submit.prevent="handleSubmit">
        <AccountField
          id="username"
          v-model="usernameInput"
          placeholder="手机号 / 邮箱"
          :error="errorFor('username')"
          :disabled="loading"
          @blur="blurred.username = true"
        />

        <PasswordField
          id="password"
          v-model="passwordInput"
          :error="errorFor('password')"
          :disabled="loading"
          revealable
          @blur="blurred.password = true"
        />

        <label class="check">
          <input v-model="remember" type="checkbox" :disabled="loading" />
          <span>记住我</span>
        </label>

        <p v-if="error" class="alert" role="alert">
          <CircleAlert :size="16" aria-hidden="true" />
          <span>{{ error }}</span>
        </p>

        <button class="submit" type="submit" :disabled="loading">
          <LoaderCircle v-if="loading" class="spin" :size="16" aria-hidden="true" />
          <LogIn v-else :size="16" aria-hidden="true" />
          <span>{{ submitText }}</span>
        </button>
      </form>

      <p class="auth-switch">
        还没有账号？
        <RouterLink to="/register">注册账号</RouterLink>
      </p>
    </main>
  </div>
</template>

<style scoped>
.login {
  display: grid;
  place-items: center;
  min-height: 100%;
  padding: 40px 20px;
}

.panel {
  width: 100%;
  max-width: 380px;
  padding: 32px 28px 28px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-panel);
}

.panel__mark {
  display: block;
}

.panel__title {
  margin: 14px 0 26px;
  color: var(--text-strong);
  font-size: 18px;
  font-weight: 700;
}

.form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.check {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--text-muted);
  font-size: 13px;
  cursor: pointer;
  user-select: none;
}

.check input {
  width: 15px;
  height: 15px;
  margin: 0;
  accent-color: var(--accent);
  cursor: pointer;
}

.alert {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 10px 12px;
  color: var(--danger);
  background: var(--danger-soft);
  border-radius: var(--radius);
  font-size: 13px;
}

.alert svg {
  flex: none;
}

.submit {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 42px;
  color: #ffffff;
  background: var(--accent);
  border: 1px solid transparent;
  border-radius: var(--radius);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.submit:hover:not(:disabled) {
  background: var(--accent-strong);
}

.submit:disabled {
  cursor: default;
  opacity: 0.7;
}

.spin {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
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
  .login {
    padding: 24px 16px;
  }

  .panel {
    padding: 26px 20px 24px;
  }
}
</style>
