<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useRouter } from 'vue-router'
import {
  ChevronDown,
  ChevronRight,
  LogOut,
  Settings,
  UserRound,
} from '@lucide/vue'

import { useAuthStore } from '@/stores'
import { logoutAccount } from '@/api'
import brandImage from '@/assets/brand.png'
import MediaPreviewDialog from '@/components/MediaPreviewDialog.vue'

const authStore = useAuthStore()
const { currentUser, token } = storeToRefs(authStore)

const accountOpen = ref(false)
const avatarPreviewOpen = ref(false)
const accountMenu = ref(null)
const accountButton = ref(null)
const router = useRouter()
const signingOut = ref(false)
const avatarFailed = ref(false)
const avatarSource = computed(() => {
  if (!avatarFailed.value && currentUser.value && currentUser.value.avatar) {
    return currentUser.value.avatar
  }

  return brandImage
})

const accountLabel = computed(() => {
  if (currentUser.value && currentUser.value.username) {
    return currentUser.value.username
  }

  return '账号'
})

const cardUsername = computed(() => {
  if (currentUser.value && currentUser.value.username) {
    return currentUser.value.username
  }

  return '未登录'
})

watch(
  () => {
    if (currentUser.value) {
      return currentUser.value.avatar
    }
    return ''
  },
  () => {
    avatarFailed.value = false
  },
)

const rawAvatarUrl = computed(() => {
  if (currentUser.value && currentUser.value.avatar) {
    return currentUser.value.avatar
  }
  return ''
})

function openAvatarPreview() {
  avatarPreviewOpen.value = true
}

function closeAccountMenu(restoreFocus = false) {
  accountOpen.value = false
  if (restoreFocus && accountButton.value) {
    accountButton.value.focus()
  }
}

function handleAccountPointerDown(event) {
  if (accountMenu.value && !accountMenu.value.contains(event.target)) {
    closeAccountMenu()
  }
}

function handleAccountKeydown(event) {
  if (event.key === 'Escape' && accountOpen.value) {
    closeAccountMenu(true)
  }
}

async function handleSignOut() {
  if (signingOut.value) {
    return
  }

  signingOut.value = true
  closeAccountMenu()
  const requestToken = token.value

  try {
    await logoutAccount(requestToken)
  } catch {
    // 退出接口不撤销 JWT；即使网络失败也应清理本地凭证。
  } finally {
    if (token.value === requestToken) {
      authStore.signOut()
      router.replace('/login')
    }
    signingOut.value = false
  }
}

onMounted(() => {
  document.addEventListener('pointerdown', handleAccountPointerDown)
  document.addEventListener('keydown', handleAccountKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handleAccountPointerDown)
  document.removeEventListener('keydown', handleAccountKeydown)
})
</script>

<template>
  <div ref="accountMenu" class="account-menu">
    <button
      ref="accountButton"
      class="account"
      :class="{ 'is-open': accountOpen }"
      type="button"
      aria-label="打开账号菜单"
      aria-haspopup="menu"
      :aria-expanded="accountOpen"
      aria-controls="account-panel"
      @click="accountOpen = !accountOpen"
    >
      <span class="account__avatar">
        <img
          :src="avatarSource"
          alt=""
          width="26"
          height="26"
          referrerpolicy="no-referrer"
          @error="avatarFailed = true"
        />
      </span>
      <span class="account__label">{{ accountLabel }}</span>
      <ChevronDown
        class="account__chevron"
        :class="{ 'is-open': accountOpen }"
        :size="14"
        aria-hidden="true"
      />
    </button>

    <Transition name="account-menu">
      <section
        v-if="accountOpen"
        id="account-panel"
        class="account-card"
        role="menu"
        aria-label="账号菜单"
      >
        <button
          class="account-card__avatar"
          type="button"
          aria-label="查看账号头像与地址"
          title="点击查看头像与地址"
          @click="openAvatarPreview"
        >
          <img
            :src="avatarSource"
            alt=""
            width="82"
            height="82"
            referrerpolicy="no-referrer"
            @error="avatarFailed = true"
          />
        </button>

        <div class="account-card__identity">
          <h2>{{ cardUsername }}</h2>
        </div>

        <nav class="account-links" aria-label="账号功能">
          <RouterLink role="menuitem" to="/user" @click="closeAccountMenu()">
            <UserRound :size="19" aria-hidden="true" />
            <span>个人中心</span>
            <ChevronRight :size="17" aria-hidden="true" />
          </RouterLink>
          <RouterLink role="menuitem" to="/settings" @click="closeAccountMenu()">
            <Settings :size="19" aria-hidden="true" />
            <span>Cookie 管理</span>
            <ChevronRight :size="17" aria-hidden="true" />
          </RouterLink>
        </nav>

        <div class="account-card__empty" aria-hidden="true"></div>

        <div class="account-link-divider"></div>

        <button
          class="account-signout"
          type="button"
          role="menuitem"
          :disabled="signingOut"
          @click="handleSignOut"
        >
          <LogOut :size="19" aria-hidden="true" />
          <span>退出登录</span>
        </button>
      </section>
    </Transition>

    <MediaPreviewDialog
      :open="avatarPreviewOpen"
      title="账号头像"
      :src="rawAvatarUrl"
      :alt="cardUsername + ' 头像'"
      @close="avatarPreviewOpen = false"
    />
  </div>
</template>

<style scoped>
.account-menu {
  position: relative;
}

.account {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 38px;
  padding: 0 13px 0 6px;
  color: var(--text-muted);
  font-weight: 500;
  text-decoration: none;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 999px;
  box-shadow: var(--shadow-sm);
  cursor: pointer;
  transition: color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
}

.account:hover,
.account.is-open {
  color: var(--text-strong);
  background: var(--surface-subtle);
  border-color: var(--accent-border);
  box-shadow: 0 4px 12px rgba(251, 114, 153, 0.12);
}

.account__avatar {
  display: grid;
  flex: none;
  width: 28px;
  height: 28px;
  overflow: hidden;
  background: var(--accent-soft);
  border-radius: 50%;
  place-items: center;
}

.account__avatar img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.account__label {
  font-size: 13px;
  line-height: 1;
}

.account__chevron {
  transition: transform 0.18s ease;
}

.account__chevron.is-open {
  transform: rotate(180deg);
}

.account-card {
  position: absolute;
  top: calc(100% + 14px);
  right: 0;
  z-index: 40;
  width: min(340px, calc(100vw - 24px));
  padding: 0 20px 14px;
  overflow: hidden;
  color: var(--text);
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(16px);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-panel);
}

/* 顶部柔和渐变横幅，衬托居中头像 */
.account-card::before {
  display: block;
  height: 64px;
  margin: 0 -20px;
  background: linear-gradient(120deg, rgba(251, 114, 153, 0.16) 0%, rgba(0, 174, 236, 0.12) 100%);
  content: '';
}

.account-card__avatar {
  position: relative;
  display: grid;
  width: 76px;
  height: 76px;
  margin: -38px auto 10px;
  padding: 0;
  overflow: hidden;
  background: var(--accent-soft);
  border: 4px solid var(--surface);
  border-radius: 50%;
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.12);
  place-items: center;
  cursor: pointer;
  transition: transform 0.16s ease, box-shadow 0.16s ease;
}

.account-card__avatar:hover {
  transform: scale(1.04);
  box-shadow: 0 8px 22px rgba(251, 114, 153, 0.25);
}

.account-card__avatar img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.account-card__identity {
  text-align: center;
}

.account-card__identity h2 {
  margin: 0;
  color: var(--text);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.4;
}

.account-links {
  display: flex;
  flex-direction: column;
  margin-top: 10px;
}

.account-card__empty {
  min-height: 320px;
}

.account-links a,
.account-signout {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) 18px;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 44px;
  padding: 0 8px;
  color: var(--text-muted);
  font-size: 13px;
  text-align: left;
  text-decoration: none;
  background: transparent;
  border: 0;
  border-radius: 4px;
  cursor: pointer;
}

.account-links a:hover,
.account-signout:hover {
  color: var(--text);
  background: var(--bg);
}

.account-links a svg,
.account-signout svg {
  justify-self: center;
}

.account-links a svg:last-child {
  color: var(--text-faint);
}

.account-link-divider {
  height: 1px;
  margin: 5px 8px;
  background: var(--border);
}

.account-signout {
  grid-template-columns: 24px minmax(0, 1fr);
}

.account-menu-enter-active,
.account-menu-leave-active {
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.account-menu-enter-from,
.account-menu-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.98);
}

@media (max-width: 480px) {
  .account {
    width: 36px;
    padding: 0;
    justify-content: center;
  }

  .account__label,
  .account__chevron {
    display: none;
  }

  .account-card {
    position: fixed;
    top: 66px;
    right: 12px;
    left: 12px;
    width: auto;
    max-height: calc(100vh - 78px);
    padding-top: 14px;
    overflow-y: auto;
  }

  .account-card__avatar {
    width: 72px;
    height: 72px;
    margin: 0 auto 9px;
  }

  .account-card__empty {
    min-height: 220px;
  }
}
</style>
