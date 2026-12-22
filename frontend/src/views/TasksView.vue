<script setup>
import PageBackButton from '@/components/PageBackButton.vue'
import TaskHistoryPanel from '@/components/TaskHistoryPanel.vue'
</script>

<template>
  <section class="overview" aria-labelledby="tasks-title">
    <header class="overview-header section-toolbar">
      <h1 id="tasks-title">任务列表</h1>
      <PageBackButton />
    </header>
    <TaskHistoryPanel />
  </section>
</template>
