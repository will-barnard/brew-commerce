<script setup>
import { ref, onMounted, computed } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../../api.js';

const props = defineProps({ storeId: String });
const router = useRouter();
const products = ref([]);
const profiles = ref([]);
const selected = ref(new Set());
const bulkProfile = ref('');
const title = ref('');
const msg = ref('');
const err = ref('');
const base = computed(() => `/admin/stores/${props.storeId}`);

async function load() {
  [products.value, profiles.value] = await Promise.all([api(`${base.value}/products`), api(`${base.value}/shipping`).then((s) => s.profiles)]);
}
onMounted(load);

function toggle(id) {
  const s = new Set(selected.value);
  s.has(id) ? s.delete(id) : s.add(id);
  selected.value = s;
}

async function create() {
  err.value = '';
  try {
    const p = await api(`${base.value}/products`, { method: 'POST', body: { title: title.value } });
    router.push(`/products/${p.id}`);
  } catch (e) { err.value = e.message; }
}

async function applyProfile() {
  msg.value = ''; err.value = '';
  try {
    const r = await api(`${base.value}/products/apply-profile`, { method: 'POST', body: { productIds: [...selected.value], profileId: bulkProfile.value || null } });
    msg.value = `Updated ${r.updated} product(s).`;
    selected.value = new Set();
    await load();
  } catch (e) { err.value = e.message; }
}
</script>

<template>
  <h1>Products</h1>
  <div class="card">
    <form class="row" @submit.prevent="create">
      <div class="field"><label>New product title</label><input v-model="title" placeholder="Classic Logo Tee" required /></div>
      <div class="field" style="flex: 0"><button class="primary">Create</button></div>
    </form>
  </div>
  <div class="card">
    <div v-if="selected.size" class="row" style="margin-bottom: 1rem">
      <div class="field"><label>Apply shipping profile to {{ selected.size }} selected</label>
        <select v-model="bulkProfile"><option value="">Store default</option><option v-for="p in profiles" :key="p.id" :value="p.id">{{ p.name }}</option></select></div>
      <div class="field" style="flex: 0"><button @click="applyProfile">Apply</button></div>
    </div>
    <table>
      <thead><tr><th></th><th></th><th>Product</th><th>Status</th><th>Shipping</th><th class="num">Variants</th><th class="num">Stock</th></tr></thead>
      <tbody>
        <tr v-for="p in products" :key="p.id">
          <td><input type="checkbox" style="width: auto" :checked="selected.has(p.id)" @change="toggle(p.id)" /></td>
          <td style="width: 48px"><img v-if="p.thumb" :src="p.thumb" alt="" style="width: 40px; height: 40px; object-fit: cover; border-radius: 4px" /></td>
          <td><RouterLink :to="`/products/${p.id}`">{{ p.title }}</RouterLink></td>
          <td><span class="badge">{{ p.status }}</span></td>
          <td class="small">{{ p.shipping_profile_name || 'Store default' }}</td>
          <td class="num">{{ p.variant_count }}</td>
          <td class="num">{{ p.stock }}</td>
        </tr>
        <tr v-if="!products.length"><td colspan="7" class="muted">No products yet.</td></tr>
      </tbody>
    </table>
  </div>
  <p v-if="msg" class="ok">{{ msg }}</p>
  <p v-if="err" class="error">{{ err }}</p>
</template>
