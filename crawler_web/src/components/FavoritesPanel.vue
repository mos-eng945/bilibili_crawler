<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { addFavorite, getFavorites, removeFavorite } from '@/api'
import { token } from '@/auth'
import DataTable from '@/components/DataTable.vue'
import VideoLinks from '@/components/VideoLinks.vue'

const columns = [
  { key: 'bvid', label: 'BV 号' },
  { key: 'title', label: '标题' },
  { key: 'up_name', label: 'UP 主' },
  { key: 'favorited_at', label: '收藏时间' },
  { key: 'actions', label: '操作' },
]

const bvid = ref('')
const rows = ref([])
const loading = ref(false)
const error = ref('')
const saving = ref(false)
const saveError = ref('')
const message = ref('')

let favoritesRequest = null

function cancelFavoritesRequest() {
  if (favoritesRequest) {
    favoritesRequest.abort()
    favoritesRequest = null
  }
}

async function loadFavorites() {
  if (loading.value || saving.value) {
    return
  }

  cancelFavoritesRequest()
  const request = new AbortController()
  favoritesRequest = request
  loading.value = true
  error.value = ''

  try {
    const result = await getFavorites(token.value, { signal: request.signal })
    if (favoritesRequest !== request) {
      return
    }

    if (Array.isArray(result.favorites)) {
      rows.value = result.favorites
    } else {
      rows.value = []
    }
  } catch (err) {
    if (favoritesRequest === request && !request.signal.aborted) {
      error.value = err.message || '加载失败，请重试'
    }
  } finally {
    if (favoritesRequest === request) {
      favoritesRequest = null
      loading.value = false
    }
  }
}

async function handleAddFavorite() {
  if (loading.value || saving.value) {
    return
  }

  message.value = ''
  saveError.value = ''
  const normalizedBvid = bvid.value.trim()
  if (!normalizedBvid) {
    saveError.value = '请输入视频 BV 号'
    return
  }

  saving.value = true
  let succeeded = false

  try {
    const result = await addFavorite(token.value, normalizedBvid)
    message.value = result.message || ''
    bvid.value = ''
    succeeded = true
  } catch (err) {
    saveError.value = err.message || '收藏失败，请重试'
  } finally {
    saving.value = false
  }

  if (succeeded) {
    // 写操作成功后先清空旧列表再重新读取，避免刷新失败时展示过期收藏。
    rows.value = []
    await loadFavorites()
  }
}

async function handleRemoveFavorite(videoId) {
  if (loading.value || saving.value) {
    return
  }

  message.value = ''
  saveError.value = ''
  const normalizedBvid = String(videoId || '').trim()
  if (!normalizedBvid) {
    saveError.value = '请输入视频 BV 号'
    return
  }

  saving.value = true
  let succeeded = false

  try {
    const result = await removeFavorite(token.value, normalizedBvid)
    message.value = result.message || ''
    succeeded = true
  } catch (err) {
    saveError.value = err.message || '取消收藏失败，请重试'
  } finally {
    saving.value = false
  }

  if (succeeded) {
    rows.value = []
    await loadFavorites()
  }
}

onMounted(loadFavorites)
onBeforeUnmount(cancelFavoritesRequest)
</script>

<template>
  <section class="query-panel" aria-labelledby="favorites-title">
    <header class="section-toolbar">
      <h2 id="favorites-title">我的收藏</h2>
      <button class="query-button" type="button" :disabled="loading || saving" @click="loadFavorites">
        刷新
      </button>
    </header>
    <form class="data-search" @submit.prevent="handleAddFavorite">
      <label class="sr-only" for="favorite-bvid">收藏视频 BV 号</label>
      <input
        id="favorite-bvid"
        v-model="bvid"
        placeholder="输入 BV 号收藏视频"
        :disabled="loading || saving"
      />
      <button type="submit" :disabled="loading || saving">收藏</button>
    </form>
    <p v-if="saveError" class="query-error" role="alert">{{ saveError }}</p>
    <p v-if="message" class="query-note" role="status">{{ message }}</p>
    <DataTable :columns="columns" :rows="rows" :loading="loading" :error="error" empty-text="暂无收藏">
      <template #cell-actions="{ row }">
        <div class="row-actions">
          <VideoLinks :bvid="row.bvid" />
          <button
            class="query-button"
            type="button"
            :disabled="loading || saving"
            @click="handleRemoveFavorite(row.bvid)"
          >
            取消收藏
          </button>
        </div>
      </template>
    </DataTable>
  </section>
</template>

<style scoped src="@/assets/data-query.css"></style>
