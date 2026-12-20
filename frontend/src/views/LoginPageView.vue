<script setup>
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { CircleAlert, LoaderCircle, LogIn } from '@lucide/vue'

import { ACCOUNT_MAX_LENGTH, PASSWORD_MAX_LENGTH, useAuthStore } from '@/stores'
import { loginAccount } from '@/api'
import AccountField from '@/components/auth/AccountField.vue'
import PasswordField from '@/components/auth/PasswordField.vue'

const authStore = useAuthStore()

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
    authStore.setSession(data.token, remember.value, data.user)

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
      <img class="panel__mark" src="@/assets/brand.png" alt="" width="48" height="48" />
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
  max-width: 404px;
  padding: 38px 34px 32px;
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
  margin: 16px 0 26px;
  color: var(--text-strong);
  font-size: 21px;
  font-weight: 800;
  letter-spacing: -0.02em;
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
  height: 44px;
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
