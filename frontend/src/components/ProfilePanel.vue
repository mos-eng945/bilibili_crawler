<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { getProfile, updateProfile } from '@/api'
import { useAuthStore } from '@/stores'

const authStore = useAuthStore()
const { currentUser, token } = storeToRefs(authStore)

const avatar = ref('')
const loading = ref(false)
const error = ref('')
const saving = ref(false)
const saveError = ref('')
const message = ref('')

let profileRequest = null

const usernameText = computed(() => {
  if (currentUser.value && currentUser.value.username) {
    return currentUser.value.username
  }
  return '—'
})

const createdAtText = computed(() => {
  if (currentUser.value && currentUser.value.created_at) {
    return currentUser.value.created_at
  }
  return '—'
})

function cancelProfileRequest() {
  if (profileRequest) {
    profileRequest.abort()
    profileRequest = null
  }
}

function isValidHttpUrl(value) {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

async function loadProfile() {
  if (loading.value || saving.value) {
    return
  }

  cancelProfileRequest()
  const request = new AbortController()
  profileRequest = request
  loading.value = true
  error.value = ''

  const requestToken = token.value

  try {
    const result = await getProfile(requestToken, { signal: request.signal })
    if (profileRequest !== request) {
      return
    }

    authStore.updateSessionUser(result, requestToken)
    avatar.value = result.avatar || ''
  } catch (err) {
    if (profileRequest === request && !request.signal.aborted) {
      error.value = err.message || '加载失败，请重试'
    }
  } finally {
    if (profileRequest === request) {
      profileRequest = null
      loading.value = false
    }
  }
}

async function saveProfile() {
  if (loading.value || saving.value) {
    return
  }

  message.value = ''
  saveError.value = ''
  const avatarUrl = avatar.value.trim()

  if (!isValidHttpUrl(avatarUrl)) {
    saveError.value = '请输入有效的 HTTP 或 HTTPS 头像地址'
    return
  }

  saving.value = true
  const requestToken = token.value

  try {
    const result = await updateProfile(requestToken, { avatar: avatarUrl })
    authStore.updateSessionUser(result, requestToken)
    message.value = '资料已保存'
  } catch (err) {
    saveError.value = err.message || '保存资料失败'
  } finally {
    saving.value = false
  }
}

onMounted(loadProfile)
onBeforeUnmount(cancelProfileRequest)
</script>

<template>
  <section class="query-panel" aria-labelledby="profile-title">
    <h2 id="profile-title">账号资料</h2>
    <p v-if="loading" role="status">正在加载资料…</p>
    <p v-if="error" class="query-error" role="alert">
      {{ error }}
      <button class="query-button" type="button" :disabled="loading || saving" @click="loadProfile">
        重试
      </button>
    </p>
    <dl class="profile-details">
      <div><dt>账号</dt><dd>{{ usernameText }}</dd></div>
      <div><dt>注册时间</dt><dd>{{ createdAtText }}</dd></div>
    </dl>
    <form class="profile-form" @submit.prevent="saveProfile">
      <label for="avatar-url">头像地址</label>
      <input
        id="avatar-url"
        v-model="avatar"
        type="url"
        maxlength="512"
        required
        :disabled="loading || saving"
      />
      <button class="query-button" type="submit" :disabled="loading || saving">保存资料</button>
    </form>
    <p v-if="saveError" class="query-error" role="alert">{{ saveError }}</p>
    <p v-if="message" class="query-note" role="status">{{ message }}</p>
  </section>
</template>
