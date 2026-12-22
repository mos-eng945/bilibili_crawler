<script setup>
import BilibiliCookiePanel from '@/components/BilibiliCookiePanel.vue'
import PageBackButton from '@/components/PageBackButton.vue'
</script>

<template>
  <section class="overview" aria-labelledby="settings-title">
    <header class="overview-header section-toolbar">
      <h1 id="settings-title">Cookie 管理</h1>
      <PageBackButton />
    </header>
    <BilibiliCookiePanel />
  </section>
</template>
