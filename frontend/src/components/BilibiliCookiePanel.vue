<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import {
  deleteBilibiliCookie,
  generateBilibiliQrLogin,
  getBilibiliCookies,
  pollBilibiliQrLogin,
  updateBilibiliCookie,
} from '@/api'
import { useAuthStore } from '@/stores'

const authStore = useAuthStore()
const { token } = storeToRefs(authStore)

const items = ref([])
const loading = ref(false)
const loadError = ref('')

const editingId = ref(null)
const formName = ref('')
const formRemark = ref('')
const formIsActive = ref(true)

const submitting = ref(false)
const qrLoading = ref(false)
const qrCodeKey = ref('')
const qrImageUrl = ref('')
const qrStatusText = ref('')
const busyRowId = ref(null)
const formError = ref('')
const statusMessage = ref('')

let listController = null
let qrPollTimer = null
let qrPollInFlight = false

const isEditing = computed(() => {
  return editingId.value !== null
})

const isQrActive = computed(() => {
  return qrCodeKey.value !== '' && qrImageUrl.value !== ''
})

const formHeading = computed(() => {
  if (isEditing.value) {
    return '编辑账号备注与状态'
  }
  return '通过 B 站二维码扫码登录获取 Cookie'
})

const submitButtonText = computed(() => {
  if (isEditing.value) {
    if (submitting.value) {
      return '保存中…'
    }
    return '保存修改'
  }
  if (qrLoading.value) {
    return '生成二维码中…'
  }
  if (isQrActive.value) {
    return '刷新二维码'
  }
  return '获取扫码登录二维码'
})

const isBusy = computed(() => {
  return submitting.value || qrLoading.value
})

function cancelListRequest() {
  if (listController) {
    listController.abort()
    listController = null
  }
}

function clearFormError() {
  formError.value = ''
}

function handleRefresh() {
  formError.value = ''
  if (!isBusy.value) {
    statusMessage.value = ''
  }
  loadCookies()
}

function resetForm() {
  editingId.value = null
  formName.value = ''
  formRemark.value = ''
  formIsActive.value = true
  formError.value = ''
}

function getStatusLabel(isActive) {
  if (isActive) {
    return '已启用'
  }
  return '已停用'
}

function getToggleButtonLabel(isActive) {
  if (isActive) {
    return '停用'
  }
  return '启用'
}

function isRowBusy(id) {
  if (isBusy.value) {
    return true
  }
  return busyRowId.value === id
}

async function loadCookies() {
  cancelListRequest()
  const controller = new AbortController()
  listController = controller
  loading.value = true
  loadError.value = ''

  try {
    const result = await getBilibiliCookies(token.value, { signal: controller.signal })
    if (listController !== controller) {
      return
    }

    if (Array.isArray(result.items)) {
      items.value = result.items
    } else {
      items.value = []
    }
  } catch (err) {
    if (listController === controller && !controller.signal.aborted) {
      loadError.value = err.message || '加载 Cookie 列表失败'
    }
  } finally {
    if (listController === controller) {
      listController = null
      loading.value = false
    }
  }
}

function stopQrPolling(clearQr = false) {
  if (qrPollTimer !== null) {
    window.clearInterval(qrPollTimer)
    qrPollTimer = null
  }
  qrPollInFlight = false
  if (clearQr) {
    qrCodeKey.value = ''
    qrImageUrl.value = ''
    qrStatusText.value = ''
  }
}

async function pollQrStatusOnce() {
  if (!qrCodeKey.value || qrPollInFlight) {
    return
  }

  qrPollInFlight = true
  try {
    const payload = {
      qrcode_key: qrCodeKey.value,
      is_active: formIsActive.value,
    }
    const customName = formName.value.trim()
    const customRemark = formRemark.value.trim()
    if (customName) {
      payload.name = customName
    }
    if (customRemark) {
      payload.remark = customRemark
    }

    const result = await pollBilibiliQrLogin(token.value, payload)
    if (!result) {
      return
    }

    if (result.status === 'waiting') {
      qrStatusText.value = result.message || '请使用手机 B 站 App 扫描二维码'
      return
    }

    if (result.status === 'scanned') {
      qrStatusText.value = result.message || '已扫码，请在手机端点击确认登录'
      return
    }

    if (result.status === 'expired') {
      stopQrPolling(false)
      qrStatusText.value = result.message || '二维码已过期，请点击「刷新二维码」重新获取'
      return
    }

    if (result.status === 'confirmed') {
      stopQrPolling(true)
      let savedName = ''
      if (result.cookie && result.cookie.name) {
        savedName = result.cookie.name
      }

      if (result.action === 'updated') {
        statusMessage.value = `已通过扫码登录更新「${savedName}」的加密 Cookie`
      } else {
        statusMessage.value = `已通过扫码登录保存「${savedName}」的加密 Cookie`
      }

      resetForm()
      await loadCookies()
    }
  } catch (err) {
    stopQrPolling(false)
    formError.value = err.message || '检测扫码状态失败，请重试'
  } finally {
    qrPollInFlight = false
  }
}

async function handleStartQrLogin() {
  if (isBusy.value) {
    return
  }

  stopQrPolling(true)
  formError.value = ''
  statusMessage.value = ''
  qrLoading.value = true

  try {
    const result = await generateBilibiliQrLogin(token.value)
    if (!result || !result.qrcode_key || !result.qr_image) {
      throw new Error('后端未返回有效的登录二维码')
    }

    qrCodeKey.value = result.qrcode_key
    qrImageUrl.value = result.qr_image
    qrStatusText.value = '请使用手机 B 站 App 扫描下方二维码，扫码后在手机端确认登录'

    // 每 2 秒轮询一次扫码结果，避免高频请求触发 B 站风控。
    qrPollTimer = window.setInterval(() => {
      pollQrStatusOnce()
    }, 2000)
  } catch (err) {
    stopQrPolling(true)
    formError.value = err.message || '获取登录二维码失败，请重试'
  } finally {
    qrLoading.value = false
  }
}

function handleCancelQrLogin() {
  stopQrPolling(true)
}

async function handleSaveEdit() {
  if (isBusy.value) {
    return
  }

  formError.value = ''
  statusMessage.value = ''

  const name = formName.value.trim()
  const remark = formRemark.value.trim()
  if (!name) {
    formError.value = '请输入名称'
    return
  }

  submitting.value = true

  try {
    await updateBilibiliCookie(editingId.value, token.value, {
      name,
      remark,
      is_active: formIsActive.value,
    })
    statusMessage.value = '已更新配置'
    resetForm()
    await loadCookies()
  } catch (err) {
    formError.value = err.message || '保存修改失败'
  } finally {
    submitting.value = false
  }
}

async function handleSubmit() {
  if (isEditing.value) {
    await handleSaveEdit()
    return
  }
  await handleStartQrLogin()
}

function startEdit(item) {
  if (isBusy.value || busyRowId.value !== null) {
    return
  }

  formError.value = ''
  statusMessage.value = ''
  editingId.value = item.id
  formName.value = item.name || ''
  formRemark.value = item.remark || ''
  formIsActive.value = Boolean(item.is_active)
}

async function toggleActive(item) {
  if (isBusy.value || busyRowId.value !== null) {
    return
  }

  formError.value = ''
  statusMessage.value = ''
  busyRowId.value = item.id

  try {
    await updateBilibiliCookie(item.id, token.value, {
      is_active: !item.is_active,
    })
    if (item.is_active) {
      statusMessage.value = `已停用「${item.name}」`
    } else {
      statusMessage.value = `已启用「${item.name}」`
    }
    await loadCookies()
  } catch (err) {
    formError.value = err.message || '更新状态失败'
  } finally {
    busyRowId.value = null
  }
}

async function removeCookie(item) {
  if (isBusy.value || busyRowId.value !== null) {
    return
  }

  formError.value = ''
  statusMessage.value = ''
  busyRowId.value = item.id

  try {
    await deleteBilibiliCookie(item.id, token.value)
    if (editingId.value === item.id) {
      resetForm()
    }
    statusMessage.value = `已删除「${item.name}」`
    await loadCookies()
  } catch (err) {
    formError.value = err.message || '删除 Cookie 失败'
  } finally {
    busyRowId.value = null
  }
}

onMounted(loadCookies)
onBeforeUnmount(() => {
  cancelListRequest()
  stopQrPolling(false)
})
</script>

<template>
  <section class="query-panel cookie-panel" aria-labelledby="cookie-panel-title">
    <header class="cookie-panel-header">
      <div>
        <h2 id="cookie-panel-title">Bilibili Cookie 管理</h2>
        <p class="cookie-panel-desc">
          Cookie 通过 B 站官方二维码扫码登录获取，服务端采用 AES-256-GCM 加密存储，前端不展示任何凭证原文。
        </p>
      </div>
      <div class="cookie-panel-links">
        <button
          class="cookie-secondary-btn"
          type="button"
          :disabled="loading || isBusy"
          @click="handleRefresh"
        >
          刷新
        </button>
      </div>
    </header>

    <form class="cookie-form" @submit.prevent="handleSubmit">
      <h3 class="cookie-form-title">{{ formHeading }}</h3>

      <div class="cookie-form-grid">
        <div class="cookie-field">
          <label for="cookie-name">名称</label>
          <input
            id="cookie-name"
            v-model="formName"
            type="text"
            maxlength="64"
            placeholder="可选，留空自动使用 B 站昵称"
            :required="isEditing"
            :disabled="isBusy"
          />
        </div>

        <div class="cookie-field">
          <label for="cookie-remark">备注</label>
          <input
            id="cookie-remark"
            v-model="formRemark"
            type="text"
            maxlength="255"
            placeholder="可选，记录用途或账号说明"
            :disabled="isBusy"
          />
        </div>
      </div>

      <div class="cookie-form-actions">
        <label class="cookie-checkbox" for="cookie-active">
          <input
            id="cookie-active"
            v-model="formIsActive"
            type="checkbox"
            :disabled="isBusy"
          />
          <span>启用该 Cookie</span>
        </label>

        <div class="cookie-action-buttons">
          <button
            v-if="isEditing"
            class="cookie-secondary-btn"
            type="button"
            :disabled="isBusy"
            @click="resetForm"
          >
            取消编辑
          </button>
          <button class="query-button" type="submit" :disabled="isBusy">
            {{ submitButtonText }}
          </button>
        </div>
      </div>
      <div v-if="isQrActive && !isEditing" class="cookie-qr-box" aria-live="polite">
        <figure class="cookie-qr-figure">
          <img :src="qrImageUrl" alt="B 站扫码登录二维码" class="cookie-qr-image" width="200" height="200" />
          <figcaption class="cookie-qr-status">{{ qrStatusText }}</figcaption>
        </figure>
        <div class="cookie-qr-actions">
          <button
            class="cookie-secondary-btn"
            type="button"
            :disabled="isBusy"
            @click="handleCancelQrLogin"
          >
            取消扫码
          </button>
        </div>
      </div>
    </form>

    <div v-if="formError" class="query-error cookie-alert" role="alert">
      <span>{{ formError }}</span>
      <button
        class="cookie-alert-close"
        type="button"
        aria-label="关闭错误提示"
        @click="clearFormError"
      >
        关闭
      </button>
    </div>
    <p v-if="statusMessage" class="query-note" role="status">{{ statusMessage }}</p>

    <div class="cookie-list-section">
      <p v-if="loading" role="status">正在加载 Cookie 列表…</p>
      <p v-else-if="loadError" class="query-error" role="alert">{{ loadError }}</p>
      <p v-else-if="items.length === 0" class="cookie-empty">
        暂未保存 Bilibili Cookie，请点击上方「获取扫码登录二维码」完成绑定。
      </p>

      <div v-else class="cookie-table-wrap">
        <table class="cookie-table">
          <thead>
            <tr>
              <th scope="col">名称</th>
              <th scope="col">备注</th>
              <th scope="col">状态</th>
              <th scope="col">更新时间</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in items" :key="item.id">
              <td>{{ item.name }}</td>
              <td>{{ item.remark || '—' }}</td>
              <td>
                <span class="cookie-status" :class="{ 'is-active': item.is_active }">
                  {{ getStatusLabel(item.is_active) }}
                </span>
              </td>
              <td>{{ item.updated_at }}</td>
              <td>
                <div class="cookie-row-actions">
                  <button
                    class="cookie-row-btn"
                    type="button"
                    :disabled="isRowBusy(item.id)"
                    @click="startEdit(item)"
                  >
                    编辑
                  </button>
                  <button
                    class="cookie-row-btn"
                    type="button"
                    :disabled="isRowBusy(item.id)"
                    @click="toggleActive(item)"
                  >
                    {{ getToggleButtonLabel(item.is_active) }}
                  </button>
                  <button
                    class="cookie-row-btn is-danger"
                    type="button"
                    :disabled="isRowBusy(item.id)"
                    @click="removeCookie(item)"
                  >
                    删除
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </section>
</template>

<style scoped>
.cookie-panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.cookie-panel-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.cookie-panel-header h2 {
  margin: 0;
}

.cookie-panel-desc {
  margin: 4px 0 0;
  color: var(--overview-muted, #64748b);
  font-size: 13px;
}

.cookie-panel-links {
  display: flex;
  align-items: center;
  gap: 10px;
}

.cookie-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  background: var(--overview-surface, #f8fafd);
  border: 1px solid var(--overview-border, rgba(15, 23, 42, 0.08));
  border-radius: 12px;
}

.cookie-form-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
}

.cookie-form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
}

.cookie-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.cookie-field label {
  font-size: 13px;
  font-weight: 600;
}

.cookie-field input {
  width: 100%;
  padding: 8px 10px;
  font: inherit;
  font-size: 13px;
  color: var(--overview-text, #0f172a);
  background: #ffffff;
  border: 1px solid var(--overview-border-strong, rgba(15, 23, 42, 0.14));
  border-radius: 8px;
  box-sizing: border-box;
}

.cookie-form-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.cookie-checkbox {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  cursor: pointer;
}

.cookie-action-buttons {
  display: flex;
  align-items: center;
  gap: 8px;
}

.cookie-secondary-btn,
.cookie-row-btn {
  height: 32px;
  padding: 0 12px;
  color: var(--overview-text, #0f172a);
  font-size: 13px;
  font-weight: 500;
  background: #ffffff;
  border: 1px solid var(--overview-border-strong, rgba(15, 23, 42, 0.14));
  border-radius: 8px;
  cursor: pointer;
}

.cookie-secondary-btn:disabled,
.cookie-row-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.cookie-row-btn.is-danger {
  color: #be123c;
  border-color: #fecdd3;
  background: #fff1f2;
}

.cookie-empty {
  margin: 0;
  color: var(--overview-muted, #64748b);
  font-size: 13px;
}

.cookie-table-wrap {
  overflow-x: auto;
}

.cookie-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.cookie-table th,
.cookie-table td {
  padding: 10px 12px;
  text-align: left;
  border-bottom: 1px solid var(--overview-border, rgba(15, 23, 42, 0.08));
  white-space: nowrap;
}

.cookie-table th {
  color: var(--overview-muted, #64748b);
  font-weight: 600;
}

.cookie-status {
  display: inline-block;
  padding: 2px 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--overview-muted, #64748b);
  background: #f1f5f9;
  border-radius: 999px;
}

.cookie-status.is-active {
  color: #047857;
  background: #ecfdf5;
}

.cookie-row-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.cookie-alert {
  justify-content: space-between;
}

.cookie-alert-close {
  flex-shrink: 0;
  height: 26px;
  padding: 0 10px;
  color: inherit;
  font-size: 12px;
  font-weight: 500;
  background: #ffffff;
  border: 1px solid var(--danger-border, #fecaca);
  border-radius: 6px;
  cursor: pointer;
}

.cookie-qr-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  margin-top: 14px;
  padding: 16px;
  background: #f8fafc;
  border: 1px dashed var(--overview-border-strong, rgba(15, 23, 42, 0.16));
  border-radius: 10px;
}

.cookie-qr-figure {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  margin: 0;
}

.cookie-qr-image {
  display: block;
  width: 200px;
  height: 200px;
  background: #ffffff;
  border: 1px solid var(--overview-border, rgba(15, 23, 42, 0.1));
  border-radius: 8px;
}

.cookie-qr-status {
  margin: 0;
  color: var(--overview-text, #0f172a);
  font-size: 13px;
  text-align: center;
}

.cookie-qr-actions {
  display: flex;
  justify-content: center;
}
</style>
