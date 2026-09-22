<script setup>
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../../api.js';
import { useStores } from '../../stores/adminStores.js';

const stores = useStores();
const router = useRouter();
const name = ref('');
const slug = ref('');
const error = ref('');
onMounted(() => stores.refresh());

const autoSlug = () => { slug.value = name.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); };

async function create() {
  error.value = '';
  try {
    const s = await api('/admin/stores', { method: 'POST', body: { name: name.value, slug: slug.value } });
    await stores.refresh();
    router.push(`/stores/${s.id}`);
  } catch (err) { error.value = err.message; }
}
</script>

<template>
  <h1>Stores</h1>
  <div class="card" v-for="s in stores.list" :key="s.id">
    <div class="row" style="align-items: center">
      <div style="flex: 1">
        <h3 style="margin: 0">{{ s.name }} <span class="badge">{{ s.active ? 'live' : 'not open' }}</span></h3>
        <div class="muted small">{{ s.domains.length ? s.domains.join(', ') : 'No domain yet' }}</div>
      </div>
      <RouterLink class="btn" :to="`/stores/${s.id}/products`">Products</RouterLink>
      <RouterLink class="btn" :to="`/stores/${s.id}/shipping`">Shipping</RouterLink>
      <RouterLink class="btn" :to="`/stores/${s.id}`">Settings</RouterLink>
      <RouterLink class="btn" :to="{ path: '/orders', query: { storeId: s.id } }">Orders</RouterLink>
    </div>
  </div>
  <div class="card">
    <h3>Add a store</h3>
    <p class="muted small">Creates the store with default US zones and a "Shirts" shipping profile. Then add its domain in Settings and as an Additional Endpoint on <code>frontend</code> in Beachhead.</p>
    <form class="row" @submit.prevent="create">
      <div class="field"><label>Name</label><input v-model="name" @input="autoSlug" required /></div>
      <div class="field"><label>Slug</label><input v-model="slug" pattern="[a-z0-9-]+" required /></div>
      <div class="field" style="flex: 0"><button class="primary">Create</button></div>
    </form>
    <p v-if="error" class="error">{{ error }}</p>
  </div>
</template>
