<script setup>
defineProps({ message: { type: String, default: 'Page not found.' } });
</script>

<template>
  <main class="notfound">
    <h1>404</h1>
    <p>{{ message }}</p>
  </main>
</template>

<style scoped>
.notfound { max-width: 480px; margin: 20vh auto; text-align: center; color: var(--muted); }
h1 { font-size: 3rem; margin: 0; color: var(--text); }
</style>
