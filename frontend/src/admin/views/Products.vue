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
const bulkSection = ref('');
const sections = ref([]);
const sectionEdits = ref({});
const newSection = ref({ title: '', intro: '' });
const title = ref('');
const msg = ref('');
const err = ref('');
const base = computed(() => `/admin/stores/${props.storeId}`);

async function load() {
  [products.value, profiles.value, sections.value] = await Promise.all([
    api(`${base.value}/products`), api(`${base.value}/shipping`).then((s) => s.profiles), api(`${base.value}/sections`),
  ]);
  sectionEdits.value = Object.fromEntries(sections.value.map((s) => [s.id, { title: s.title, intro: s.intro }]));
}

async function run(fn, ok = 'Saved.') {
  msg.value = ''; err.value = '';
  try { await fn(); msg.value = ok; await load(); } catch (e) { err.value = e.message; }
}

const addSection = () => run(async () => {
  await api(`${base.value}/sections`, { method: 'POST', body: newSection.value });
  newSection.value = { title: '', intro: '' };
}, 'Section added.');
const saveSection = (sec) => run(() => api(`${base.value}/sections/${sec.id}`, { method: 'PATCH', body: sectionEdits.value[sec.id] }));
const deleteSection = (sec) => confirm(`Delete "${sec.title}"? Its products stay on sale, just without a section.`)
  && run(() => api(`${base.value}/sections/${sec.id}`, { method: 'DELETE' }), 'Section deleted.');
function moveSection(i, dir) {
  const ids = sections.value.map((x) => x.id);
  const j = i + dir;
  if (j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  return run(() => api(`${base.value}/sections/order`, { method: 'PUT', body: { ids } }), 'Order saved.');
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

const applySection = () => run(async () => {
  const r = await api(`${base.value}/products/apply-section`, { method: 'POST', body: { productIds: [...selected.value], sectionId: bulkSection.value || null } });
  selected.value = new Set();
  return r;
}, 'Moved.');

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
      <div class="field"><label>Move {{ selected.size }} selected to section</label>
        <select v-model="bulkSection"><option value="">No section</option><option v-for="sec in sections" :key="sec.id" :value="sec.id">{{ sec.title }}</option></select></div>
      <div class="field" style="flex: 0"><button @click="applySection">Move</button></div>
    </div>
    <table>
      <thead><tr><th></th><th></th><th>Product</th><th>Status</th><th>Section</th><th>Shipping</th><th class="num">Variants</th><th class="num">Stock</th></tr></thead>
      <tbody>
        <tr v-for="p in products" :key="p.id">
          <td><input type="checkbox" style="width: auto" :checked="selected.has(p.id)" @change="toggle(p.id)" /></td>
          <td style="width: 48px"><img v-if="p.thumb" :src="p.thumb" alt="" style="width: 40px; height: 40px; object-fit: cover; border-radius: 4px" /></td>
          <td><RouterLink :to="`/products/${p.id}`">{{ p.title }}</RouterLink></td>
          <td><span class="badge">{{ p.status }}</span></td>
          <td class="small">{{ p.section_title || '—' }}</td>
          <td class="small">{{ p.shipping_profile_name || 'Store default' }}</td>
          <td class="num">{{ p.variant_count }}</td>
          <td class="num">{{ p.stock }}</td>
        </tr>
        <tr v-if="!products.length"><td colspan="8" class="muted">No products yet.</td></tr>
      </tbody>
    </table>
  </div>
  <div class="card">
    <h3>Storefront sections</h3>
    <p class="muted small">Each section is a heading with optional intro text above its products on the store's home page, in this order.
      Products without a section show last, with no heading. Sections with no active products are hidden.</p>
    <div v-for="(sec, i) in sections" :key="sec.id" class="section-row">
      <div class="row">
        <div class="field"><label>Title</label><input v-model="sectionEdits[sec.id].title" maxlength="80" /></div>
        <div class="field" style="flex: 0; white-space: nowrap">
          <span class="muted small">{{ sec.product_count }} product{{ sec.product_count === 1 ? '' : 's' }}</span>
          <button class="link" :disabled="i === 0" @click="moveSection(i, -1)">↑</button>
          <button class="link" :disabled="i === sections.length - 1" @click="moveSection(i, 1)">↓</button>
        </div>
      </div>
      <div class="field"><label>Intro (plain text, optional)</label><textarea v-model="sectionEdits[sec.id].intro" maxlength="2000" rows="2" /></div>
      <button @click="saveSection(sec)">Save</button>
      <button class="link danger" @click="deleteSection(sec)">Delete</button>
    </div>
    <form class="section-row" @submit.prevent="addSection">
      <div class="field"><label>New section title</label><input v-model="newSection.title" maxlength="80" placeholder="Hats" required /></div>
      <div class="field"><label>Intro (optional)</label><textarea v-model="newSection.intro" maxlength="2000" rows="2" placeholder="Embroidered caps and beanies." /></div>
      <button class="primary">Add section</button>
    </form>
  </div>
  <p v-if="msg" class="ok">{{ msg }}</p>
  <p v-if="err" class="error">{{ err }}</p>
</template>

<style scoped>
.section-row { border-top: 1px solid var(--border); padding-top: 1rem; margin-top: 1rem; }
.section-row textarea { min-height: 3.5rem; }
</style>
