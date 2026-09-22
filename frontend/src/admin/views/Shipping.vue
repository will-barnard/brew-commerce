<script setup>
import { ref, onMounted, computed } from 'vue';
import { api, toCents, toDollars } from '../../api.js';

const props = defineProps({ storeId: String });
const base = computed(() => `/admin/stores/${props.storeId}/shipping`);
const data = ref(null);
const edits = ref({}); // `${profileId}:${zoneId}` → {first, additional, min, max}
const newZone = ref({ name: '', states: '' });
const newProfile = ref('');
const msg = ref('');
const err = ref('');

async function load() {
  data.value = await api(base.value);
  const e = {};
  for (const p of data.value.profiles) {
    for (const z of data.value.zones) {
      const r = p.rates.find((x) => x.zone_id === z.id);
      e[`${p.id}:${z.id}`] = r
        ? { first: toDollars(r.first_item_cents), additional: toDollars(r.additional_item_cents), min: r.delivery_min_days ?? '', max: r.delivery_max_days ?? '' }
        : { first: '', additional: '', min: '', max: '' };
    }
  }
  edits.value = e;
}
onMounted(load);

async function run(fn, ok = 'Saved.') {
  msg.value = ''; err.value = '';
  try { await fn(); msg.value = ok; await load(); } catch (e) { err.value = e.message; }
}

function saveRate(p, z) {
  const e = edits.value[`${p.id}:${z.id}`];
  if (e.first === '' && e.additional === '') {
    return run(() => api(`${base.value}/profiles/${p.id}/rates/${z.id}`, { method: 'DELETE' }), `No ${p.name} rate for ${z.name} — checkout there will say "we don't ship there yet".`);
  }
  const first = toCents(e.first); const additional = toCents(e.additional || '0');
  if (Number.isNaN(first) || Number.isNaN(additional)) { err.value = 'Rates must be dollar amounts'; return; }
  return run(() => api(`${base.value}/profiles/${p.id}/rates/${z.id}`, {
    method: 'PUT', body: { first_item_cents: first, additional_item_cents: additional, delivery_min_days: e.min, delivery_max_days: e.max },
  }));
}

const parseStates = (s) => s.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
const addZone = () => run(async () => {
  await api(`${base.value}/zones`, { method: 'POST', body: { name: newZone.value.name, states: parseStates(newZone.value.states) } });
  newZone.value = { name: '', states: '' };
}, 'Zone added.');
const editZoneStates = (z) => {
  const s = prompt(`States in "${z.name}" (comma separated)`, z.states.join(', '));
  if (s !== null) run(() => api(`${base.value}/zones/${z.id}`, { method: 'PATCH', body: { states: parseStates(s) } }));
};
const deleteZone = (z) => confirm(`Delete zone "${z.name}" and its rates?`) && run(() => api(`${base.value}/zones/${z.id}`, { method: 'DELETE' }), 'Zone deleted.');
const addProfile = () => run(async () => { await api(`${base.value}/profiles`, { method: 'POST', body: { name: newProfile.value } }); newProfile.value = ''; }, 'Profile added.');
const deleteProfile = (p) => confirm(`Delete profile "${p.name}"? Products using it fall back to the store default.`) && run(() => api(`${base.value}/profiles/${p.id}`, { method: 'DELETE' }), 'Profile deleted.');
</script>

<template>
  <h1>Shipping</h1>
  <p class="muted">US only. Each product uses a profile (or the store default). Mixed carts: first-item price once plus the additional-item price for each extra unit, per profile, summed across profiles.</p>
  <template v-if="data">
    <div class="card">
      <h3>Zones</h3>
      <table>
        <thead><tr><th>Zone</th><th>States</th><th></th></tr></thead>
        <tbody>
          <tr v-for="z in data.zones" :key="z.id">
            <td>{{ z.name }}</td><td class="small">{{ z.states.join(', ') }}</td>
            <td class="num" style="white-space: nowrap"><button class="link" @click="editZoneStates(z)">Edit states</button> · <button class="link" @click="deleteZone(z)">Delete</button></td>
          </tr>
        </tbody>
      </table>
      <p v-if="data.unzoned.length" class="notice small">Not in any zone (checkout refuses these): {{ data.unzoned.join(', ') }}</p>
      <form class="row" style="margin-top: 1rem" @submit.prevent="addZone">
        <div class="field"><label>New zone name</label><input v-model="newZone.name" required /></div>
        <div class="field"><label>States</label><input v-model="newZone.states" placeholder="AK, HI" /></div>
        <div class="field" style="flex: 0"><button>Add zone</button></div>
      </form>
    </div>

    <div v-for="p in data.profiles" :key="p.id" class="card">
      <div class="row" style="align-items: center">
        <h3 style="flex: 1; margin: 0">{{ p.name }} <span class="muted small">· {{ p.product_count }} product(s) assigned</span>
          <span v-if="p.id === data.defaultProfileId" class="badge">store default — also used by products with no profile</span></h3>
        <button class="danger" @click="deleteProfile(p)">Delete profile</button>
      </div>
      <table>
        <thead><tr><th>Zone</th><th>First item ($)</th><th>Each additional ($)</th><th>Delivery (business days)</th><th></th></tr></thead>
        <tbody>
          <tr v-for="z in data.zones" :key="z.id">
            <td>{{ z.name }}</td>
            <td><input v-model="edits[`${p.id}:${z.id}`].first" inputmode="decimal" placeholder="—" /></td>
            <td><input v-model="edits[`${p.id}:${z.id}`].additional" inputmode="decimal" placeholder="0.00" /></td>
            <td><div class="row" style="flex-wrap: nowrap">
              <input v-model="edits[`${p.id}:${z.id}`].min" type="number" min="1" placeholder="min" />
              <input v-model="edits[`${p.id}:${z.id}`].max" type="number" min="1" placeholder="max" /></div></td>
            <td><button @click="saveRate(p, z)">Save</button></td>
          </tr>
        </tbody>
      </table>
      <p class="muted small">Blank first-item price = no rate: checkout in that zone says "we don't ship there yet".</p>
    </div>

    <form class="card row" @submit.prevent="addProfile">
      <div class="field"><label>New profile</label><input v-model="newProfile" placeholder="Posters" required /></div>
      <div class="field" style="flex: 0"><button>Add profile</button></div>
    </form>
    <p v-if="msg" class="ok">{{ msg }}</p>
    <p v-if="err" class="error">{{ err }}</p>
  </template>
</template>
