<script setup>
import PageBackButton from '@/components/PageBackButton.vue'
import ProfilePanel from '@/components/ProfilePanel.vue'
</script>

<template>
  <section class="overview" aria-labelledby="user-title">
    <header class="overview-header section-toolbar">
      <h1 id="user-title">个人中心</h1>
      <PageBackButton />
    </header>
    <ProfilePanel />
  </section>
</template>
