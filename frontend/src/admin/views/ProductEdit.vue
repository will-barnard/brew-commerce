<script setup>
import { ref, reactive, onMounted } from 'vue';
import { api, toCents, toDollars, fmtDate } from '../../api.js';

const props = defineProps({ id: String });
const p = ref(null);
const profiles = ref([]);
const sections = ref([]);
const form = reactive({});
const newVariant = reactive({ options: {}, price: '', sku: '', weight_oz: '', stock_on_hand: 0 });
const variantEdits = ref({});
const history = ref({ variantId: null, rows: [] });
const uploading = ref(false);
const msg = ref('');
const err = ref('');

async function load() {
  p.value = await api(`/admin/products/${props.id}`);
  Object.assign(form, {
    title: p.value.title, slug: p.value.slug, description: p.value.description, status: p.value.status,
    option_names: p.value.option_names.join(', '), shipping_profile_id: p.value.shipping_profile_id || '', section_id: p.value.section_id || '', tax_code: p.value.tax_code,
  });
  variantEdits.value = Object.fromEntries(p.value.variants.map((v) => [v.id, { ...v, price: toDollars(v.price_cents), options: { ...v.options } }]));
  [profiles.value, sections.value] = await Promise.all([
    api(`/admin/stores/${p.value.store_id}/shipping`).then((s) => s.profiles),
    api(`/admin/stores/${p.value.store_id}/sections`),
  ]);
}
onMounted(load);

async function run(fn, ok = 'Saved.') {
  msg.value = ''; err.value = '';
  try { await fn(); msg.value = ok; await load(); } catch (e) { err.value = e.message; }
}
const optionNames = () => form.option_names.split(',').map((s) => s.trim()).filter(Boolean);

const save = () => run(() => api(`/admin/products/${props.id}`, { method: 'PATCH', body: {
  title: form.title, slug: form.slug, description: form.description, status: form.status,
  option_names: optionNames(), shipping_profile_id: form.shipping_profile_id || null, section_id: form.section_id || null, tax_code: form.tax_code,
} }));

function addVariant() {
  const cents = toCents(newVariant.price);
  if (Number.isNaN(cents)) { err.value = 'Price must be a dollar amount'; return; }
  return run(async () => {
    await api(`/admin/products/${props.id}/variants`, { method: 'POST', body: {
      options: { ...newVariant.options }, price_cents: cents, sku: newVariant.sku, weight_oz: newVariant.weight_oz,
      stock_on_hand: newVariant.stock_on_hand, sort: p.value.variants.length,
    } });
    Object.assign(newVariant, { options: {}, sku: '', stock_on_hand: 0 });
  }, 'Variant added.');
}

function saveVariant(v) {
  const e = variantEdits.value[v.id];
  const cents = toCents(e.price);
  if (Number.isNaN(cents)) { err.value = 'Price must be a dollar amount'; return; }
  return run(() => api(`/admin/variants/${v.id}`, { method: 'PATCH', body: { options: e.options, price_cents: cents, sku: e.sku, weight_oz: e.weight_oz, sort: v.sort } }));
}
const archiveVariant = (v) => confirm('Remove this variant from sale? Past orders keep their record.') && run(() => api(`/admin/variants/${v.id}`, { method: 'DELETE' }), 'Variant removed.');

function adjust(v, reason) {
  const label = reason === 'restock' ? 'Units received (positive number)' : 'Correction (+/-, e.g. -1 for a damaged shirt)';
  const d = prompt(label);
  if (!d) return;
  const note = reason === 'adjust' ? prompt('Note (why?)') || '' : '';
  return run(() => api(`/admin/variants/${v.id}/adjust`, { method: 'POST', body: { delta: Number(d), reason, note } }), 'Stock updated.');
}
async function showHistory(v) {
  history.value = { variantId: v.id, rows: await api(`/admin/variants/${v.id}/movements`) };
}

async function upload(e) {
  const files = [...e.target.files];
  uploading.value = true; err.value = '';
  try {
    for (const f of files) {
      await api(`/admin/products/${props.id}/images?alt=${encodeURIComponent(form.title)}`, { method: 'POST', raw: f, headers: { 'Content-Type': f.type } });
    }
    await load();
  } catch (e2) { err.value = e2.message; } finally { uploading.value = false; e.target.value = ''; }
}
const removeImage = (img) => run(() => api(`/admin/images/${img.id}`, { method: 'DELETE' }), 'Image removed.');
function moveImage(i, dir) {
  const ids = p.value.images.map((x) => x.id);
  const j = i + dir;
  if (j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  return run(() => api(`/admin/products/${props.id}/images/order`, { method: 'PUT', body: { ids } }), 'Order saved.');
}
</script>

<template>
  <template v-if="p">
    <RouterLink :to="`/stores/${p.store_id}/products`" class="small">← Products</RouterLink>
    <h1>{{ p.title }}</h1>

    <div class="card">
      <div class="row">
        <div class="field"><label>Title</label><input v-model="form.title" /></div>
        <div class="field"><label>URL slug</label><input v-model="form.slug" /></div>
        <div class="field"><label>Status</label><select v-model="form.status"><option>draft</option><option>active</option><option>archived</option></select></div>
        <div class="field"><label>Storefront section</label>
          <select v-model="form.section_id"><option value="">No section</option><option v-for="sec in sections" :key="sec.id" :value="sec.id">{{ sec.title }}</option></select></div>
      </div>
      <div class="field"><label>Description</label><textarea v-model="form.description" /></div>
      <div class="row">
        <div class="field"><label>Option names (comma separated)</label><input v-model="form.option_names" placeholder="Size, Color" /></div>
        <div class="field"><label>Shipping profile</label>
          <select v-model="form.shipping_profile_id"><option value="">Store default</option><option v-for="sp in profiles" :key="sp.id" :value="sp.id">{{ sp.name }}</option></select></div>
        <div class="field"><label>Stripe tax code</label><input v-model="form.tax_code" /></div>
      </div>
      <button class="primary" @click="save">Save product</button>
    </div>

    <div class="card">
      <h3>Images</h3>
      <div class="row" style="align-items: flex-start">
        <div v-for="(img, i) in p.images" :key="img.id" style="width: 120px">
          <img :src="img.url" alt="" style="width: 120px; height: 120px; object-fit: cover; border-radius: 6px" />
          <div class="small row" style="gap: 0.3rem; margin-top: 0.3rem">
            <button class="link" @click="moveImage(i, -1)">←</button><button class="link" @click="moveImage(i, 1)">→</button>
            <button class="link" @click="removeImage(img)">Remove</button>
          </div>
          <div v-if="!img.bucket_synced_at" class="muted small">Local only (bucket copy pending)</div>
        </div>
      </div>
      <p><input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" multiple :disabled="uploading" @change="upload" /></p>
      <p v-if="uploading" class="muted small">Uploading…</p>
    </div>

    <div class="card">
      <h3>Variants</h3>
      <table>
        <thead><tr><th v-for="n in p.option_names" :key="n">{{ n }}</th><th>Price ($)</th><th>SKU</th><th>Weight (oz)</th><th class="num">On hand</th><th></th></tr></thead>
        <tbody>
          <tr v-for="v in p.variants" :key="v.id">
            <td v-for="n in p.option_names" :key="n"><input v-model="variantEdits[v.id].options[n]" /></td>
            <td><input v-model="variantEdits[v.id].price" inputmode="decimal" /></td>
            <td><input v-model="variantEdits[v.id].sku" /></td>
            <td><input v-model="variantEdits[v.id].weight_oz" inputmode="decimal" /></td>
            <td class="num"><strong>{{ v.stock_on_hand }}</strong></td>
            <td style="white-space: nowrap">
              <button @click="saveVariant(v)">Save</button>
              <button @click="adjust(v, 'restock')">Restock</button>
              <button @click="adjust(v, 'adjust')">Adjust</button>
              <button class="link" @click="showHistory(v)">History</button>
              <button class="link danger" @click="archiveVariant(v)">Remove</button>
            </td>
          </tr>
          <tr>
            <td v-for="n in p.option_names" :key="n"><input v-model="newVariant.options[n]" :placeholder="n" /></td>
            <td><input v-model="newVariant.price" inputmode="decimal" placeholder="25.00" /></td>
            <td><input v-model="newVariant.sku" placeholder="SKU" /></td>
            <td><input v-model="newVariant.weight_oz" inputmode="decimal" /></td>
            <td><input v-model.number="newVariant.stock_on_hand" type="number" min="0" title="Opening stock" /></td>
            <td><button class="primary" @click="addVariant">Add variant</button></td>
          </tr>
        </tbody>
      </table>
      <p class="muted small">Stock only changes through the ledger: opening stock, restocks, adjustments, and checkout reservations.</p>
    </div>

    <div v-if="history.variantId" class="card">
      <h3>Stock history</h3>
      <table>
        <thead><tr><th>When</th><th>Reason</th><th class="num">Change</th><th>Order</th><th>Note</th></tr></thead>
        <tbody><tr v-for="m in history.rows" :key="m.id">
          <td class="small">{{ fmtDate(m.created_at) }}</td><td>{{ m.reason }}</td><td class="num">{{ m.delta > 0 ? '+' : '' }}{{ m.delta }}</td>
          <td>{{ m.order_number ? `#${m.order_number}` : '' }}</td><td class="small">{{ m.note }} <span class="muted">{{ m.admin_email }}</span></td>
        </tr></tbody>
      </table>
    </div>
    <p v-if="msg" class="ok">{{ msg }}</p>
    <p v-if="err" class="error">{{ err }}</p>
  </template>
</template>
