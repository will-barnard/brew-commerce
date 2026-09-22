<script setup>
import { computed } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useAuth } from '../stores/auth.js';

const auth = useAuth();
const router = useRouter();
const route = useRoute();
const signedIn = computed(() => Boolean(auth.user));

async function logout() {
  await auth.logout();
  router.push('/login');
}
</script>

<template>
  <div class="admin">
    <header v-if="signedIn" class="topbar no-print">
      <strong class="brand">brew-commerce</strong>
      <nav>
        <RouterLink to="/orders">Orders</RouterLink>
        <RouterLink to="/stores">Stores</RouterLink>
        <RouterLink to="/users">Users</RouterLink>
        <RouterLink to="/system">System</RouterLink>
      </nav>
      <span class="spacer" />
      <span class="muted small">{{ auth.user.email }}</span>
      <button class="link" @click="logout">Sign out</button>
    </header>
    <main :class="{ narrow: !signedIn }">
      <RouterView :key="route.fullPath" />
    </main>
  </div>
</template>

<style scoped>
.topbar { display: flex; align-items: center; gap: 1.25rem; padding: 0.7rem 1.5rem; border-bottom: 1px solid var(--border); background: var(--surface); flex-wrap: wrap; }
.brand { font-weight: 700; }
nav { display: flex; gap: 1rem; }
nav a { color: var(--muted); text-decoration: none; }
nav a.router-link-active { color: var(--text); font-weight: 600; }
.spacer { flex: 1; }
main { max-width: 1100px; margin: 0 auto; padding: 1.5rem; }
main.narrow { max-width: 420px; padding-top: 12vh; }
</style>
