<script setup>
import { ref, reactive, onMounted, computed } from 'vue';
import { api } from '../../api.js';
import { useStores } from '../../stores/adminStores.js';

const props = defineProps({ storeId: String });
const stores = useStores();
const tab = ref('general');
const store = ref(null);
const profiles = ref([]);
const form = reactive({});
const policies = reactive({});
const shipFrom = reactive({ name: '', line1: '', line2: '', city: '', state: '', postal_code: '' });
const newDomain = ref('');
const resendKey = ref('');
const testTo = ref('');
const msg = ref('');
const err = ref('');
const base = computed(() => `/admin/stores/${props.storeId}`);

async function load() {
  const s = await api(base.value);
  store.value = s;
  Object.assign(form, {
    name: s.name, currency: s.currency, descriptor_suffix: s.descriptor_suffix || '', active: s.active,
    support_email: s.support_email || '', from_name: s.from_name || '', from_email: s.from_email || '',
    default_shipping_profile_id: s.default_shipping_profile_id || '',
  });
  Object.assign(shipFrom, s.ship_from_address || {});
  Object.assign(policies, s.policies || {});
  profiles.value = (await api(`${base.value}/shipping`)).profiles;
}
onMounted(load);

async function run(fn, ok = 'Saved.') {
  msg.value = ''; err.value = '';
  try { await fn(); msg.value = ok; await load(); stores.refresh(); } catch (e) { err.value = e.message; }
}
const saveStore = (fields) => run(() => api(base.value, { method: 'PATCH', body: fields }));
const saveGeneral = () => saveStore({ name: form.name, currency: form.currency, descriptor_suffix: form.descriptor_suffix, active: form.active });
const saveContact = () => saveStore({ support_email: form.support_email, from_name: form.from_name, from_email: form.from_email, ship_from_address: { ...shipFrom } });
const saveDefaultProfile = () => saveStore({ default_shipping_profile_id: form.default_shipping_profile_id || null });
const savePolicies = () => run(() => api(`${base.value}/policies`, { method: 'PUT', body: { ...policies } }));
const addDomain = () => run(async () => { await api(`${base.value}/domains`, { method: 'POST', body: { hostname: newDomain.value } }); newDomain.value = ''; }, 'Domain added.');
const removeDomain = (d) => confirm(`Remove ${d.hostname}? Shoppers there will get a 404.`) && run(() => api(`${base.value}/domains/${d.id}`, { method: 'DELETE' }), 'Domain removed.');
const saveKey = () => run(async () => { await api(`${base.value}/secrets/resend_api_key`, { method: 'PUT', body: { value: resendKey.value } }); resendKey.value = ''; }, 'Key saved.');
const removeKey = () => run(() => api(`${base.value}/secrets/resend_api_key`, { method: 'DELETE' }), 'Key removed.');
const sendTest = () => run(() => api(`${base.value}/test-email`, { method: 'POST', body: { to: testTo.value } }), 'Test email sent — check the inbox.');
</script>

<template>
  <template v-if="store">
    <h1>{{ store.name }} <span class="badge">{{ store.active ? 'live' : 'not open' }}</span></h1>
    <div class="tabs">
      <button v-for="[k, l] in [['general','General'],['domains','Domains'],['contact','Contact'],['email','Email'],['returns','Returns & exchanges'],['policies','Other policies'],['shipping','Shipping']]"
        :key="k" :class="{ active: tab === k }" @click="tab = k; msg = ''; err = ''">{{ l }}</button>
    </div>

    <div v-if="tab === 'general'" class="card">
      <div class="field"><label>Name</label><input v-model="form.name" /></div>
      <div class="row">
        <div class="field"><label>Currency</label><input v-model="form.currency" maxlength="3" /></div>
        <div class="field"><label>Statement descriptor suffix</label><input v-model="form.descriptor_suffix" maxlength="22" placeholder="HOTDOG COMP" /></div>
      </div>
      <p class="muted small">Card statements read <code>PREFIX* SUFFIX</code>; the prefix is set once in Stripe. Keep the whole thing ≤ 22 characters.</p>
      <div class="field"><label><input v-model="form.active" type="checkbox" style="width: auto" /> Open for orders</label>
        <span class="muted small">While closed, the storefront renders as a preview and checkout is refused.</span></div>
      <button class="primary" @click="saveGeneral">Save</button>
    </div>

    <div v-if="tab === 'domains'" class="card">
      <table><tbody>
        <tr v-for="d in store.domains" :key="d.id"><td><a :href="`https://${d.hostname}`" target="_blank">{{ d.hostname }}</a></td>
          <td class="num"><button class="danger" @click="removeDomain(d)">Remove</button></td></tr>
      </tbody></table>
      <form class="row" style="margin-top: 1rem" @submit.prevent="addDomain">
        <div class="field"><label>Add hostname</label><input v-model="newDomain" placeholder="store.hotdogcompetition.com" /></div>
        <div class="field" style="flex: 0"><button class="primary">Add</button></div>
      </form>
      <p class="muted small">Also needed, outside this app: DNS for the hostname pointing at the brew.rip host, and an Additional Endpoint on <code>frontend</code> (port 80) in Beachhead, which issues the certificate.</p>
    </div>

    <div v-if="tab === 'contact'" class="card">
      <div class="row">
        <div class="field"><label>Support email (shown on site, reply-to on emails)</label><input v-model="form.support_email" type="email" /></div>
        <div class="field"><label>From name</label><input v-model="form.from_name" /></div>
        <div class="field"><label>From address (on the verified sending domain)</label><input v-model="form.from_email" type="email" /></div>
      </div>
      <h3>Ship-from address</h3>
      <p class="muted small">Shown on packing slips. Stripe Tax uses the origin address set in Stripe's own tax settings.</p>
      <div class="row">
        <div class="field"><label>Name</label><input v-model="shipFrom.name" /></div>
        <div class="field"><label>Line 1</label><input v-model="shipFrom.line1" /></div>
        <div class="field"><label>Line 2</label><input v-model="shipFrom.line2" /></div>
      </div>
      <div class="row">
        <div class="field"><label>City</label><input v-model="shipFrom.city" /></div>
        <div class="field"><label>State</label><input v-model="shipFrom.state" maxlength="2" /></div>
        <div class="field"><label>ZIP</label><input v-model="shipFrom.postal_code" /></div>
      </div>
      <button class="primary" @click="saveContact">Save</button>
    </div>

    <div v-if="tab === 'email'" class="card">
      <p v-if="!store.secretsConfigured" class="notice">SECRETS_KEY isn't set — see the System page before saving keys.</p>
      <p>Resend API key:
        <strong v-if="store.secrets.resend_api_key">••••{{ store.secrets.resend_api_key.last4 }}</strong>
        <span v-else class="muted">not set — order emails won't send</span></p>
      <form class="row" @submit.prevent="saveKey">
        <div class="field"><label>{{ store.secrets.resend_api_key ? 'Replace key' : 'Paste a sending-only key restricted to this store’s domain' }}</label>
          <input v-model="resendKey" type="password" autocomplete="off" placeholder="re_…" /></div>
        <div class="field" style="flex: 0"><button class="primary" :disabled="!resendKey">Save key</button></div>
      </form>
      <button v-if="store.secrets.resend_api_key" class="danger" @click="removeKey">Remove key</button>
      <h3>Send a test</h3>
      <p class="muted small">Sending-only keys can't read domain status, so a test send is how you confirm the domain is verified.</p>
      <form class="row" @submit.prevent="sendTest">
        <div class="field"><label>To</label><input v-model="testTo" type="email" /></div>
        <div class="field" style="flex: 0"><button>Send test email</button></div>
      </form>
    </div>

    <div v-if="tab === 'returns'" class="card">
      <div class="row">
        <div class="field"><label>Return window (days, 0 = final sale)</label><input v-model.number="policies.return_window_days" type="number" min="0" /></div>
        <div class="field"><label>Return shipping paid by</label>
          <select v-model="policies.return_shipping_paid_by"><option value="customer">Customer</option><option value="store">Store</option></select></div>
        <div class="field"><label>Exchanges</label><select v-model="policies.exchange_method"><option value="refund_reorder">Refund, then reorder</option></select></div>
      </div>
      <div class="field"><label>Required item condition</label><input v-model="policies.item_condition" /></div>
      <div class="field"><label>Final-sale note</label><input v-model="policies.final_sale_note" /></div>
      <div class="field"><label>Extra policy text (markdown)</label><textarea v-model="policies.extra_md" /></div>
      <button class="primary" @click="savePolicies">Save</button>
    </div>

    <div v-if="tab === 'policies'" class="card">
      <div class="field"><label>Shipping policy (markdown)</label><textarea v-model="policies.shipping_policy_md" /></div>
      <div class="field"><label>Privacy policy (markdown)</label><textarea v-model="policies.privacy_policy_md" /></div>
      <button class="primary" @click="savePolicies">Save</button>
      <p class="muted small">Served at <code>/policies</code> on each store domain along with the return policy and support email.</p>
    </div>

    <div v-if="tab === 'shipping'" class="card">
      <div class="row">
        <div class="field"><label>Default profile for products without one</label>
          <select v-model="form.default_shipping_profile_id"><option value="">None</option>
            <option v-for="p in profiles" :key="p.id" :value="p.id">{{ p.name }}</option></select></div>
        <div class="field" style="flex: 0"><button class="primary" @click="saveDefaultProfile">Save</button></div>
      </div>
      <RouterLink :to="`/stores/${storeId}/shipping`">Edit zones, profiles and rates →</RouterLink>
    </div>

    <p v-if="msg" class="ok">{{ msg }}</p>
    <p v-if="err" class="error">{{ err }}</p>
  </template>
</template>
