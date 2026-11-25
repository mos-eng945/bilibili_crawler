<script setup>
import FavoritesPanel from '@/components/FavoritesPanel.vue'
import ProfilePanel from '@/components/ProfilePanel.vue'
</script>

<template>
  <section class="overview" aria-labelledby="user-title">
    <header class="overview-header">
      <h1 id="user-title">个人中心</h1>
    </header>
    <ProfilePanel />
    <FavoritesPanel />
  </section>
</template>

<style scoped src="@/assets/data-query.css"></style>
