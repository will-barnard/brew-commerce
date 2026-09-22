<script setup>
import { ref, reactive, onMounted, computed } from 'vue';
import { api, money, fmtDate, toCents } from '../../api.js';

const props = defineProps({ id: String });
const o = ref(null);
const shipForm = reactive({ carrier: 'usps', tracking: '', label_cost: '' });
const msg = ref('');
const err = ref('');
const load = async () => { o.value = await api(`/admin/orders/${props.id}`); };
onMounted(load);

const units = computed(() => o.value?.items.reduce((n, i) => n + i.qty, 0) || 0);
const addr = (a) => (a ? [a.line1, a.line2, `${a.city}, ${a.state} ${a.postal_code}`].filter(Boolean) : []);

async function ship() {
  msg.value = ''; err.value = '';
  const cost = shipForm.label_cost === '' ? null : toCents(shipForm.label_cost);
  if (Number.isNaN(cost)) { err.value = 'Label cost must be a dollar amount'; return; }
  try {
    o.value = await api(`/admin/orders/${props.id}/ship`, { method: 'POST', body: { carrier: shipForm.carrier, tracking: shipForm.tracking, label_cost_cents: cost } });
    await load();
    msg.value = 'Marked fulfilled. The shipped email is on its way to the customer.';
  } catch (e) { err.value = e.message; }
}
const print = () => window.print();
async function refund() {
  err.value = '';
  try { await api(`/admin/orders/${props.id}/refund`, { method: 'POST' }); } catch (e) { err.value = e.message; }
}
</script>

<template>
  <template v-if="o">
    <div class="no-print">
      <RouterLink to="/orders" class="small">← Orders</RouterLink>
      <h1>Order #{{ o.number }} <span class="badge" :class="o.status">{{ o.status }}</span> <span v-if="o.livemode === false" class="badge">test</span></h1>
      <p v-if="o.flag" class="notice">{{ o.flag }}</p>
      <p class="muted small">{{ o.store_name }} · placed {{ fmtDate(o.created_at) }}<span v-if="o.paid_at"> · paid {{ fmtDate(o.paid_at) }}</span>
        <span v-if="o.stripe_payment_intent"> · <a :href="`https://dashboard.stripe.com/${o.livemode ? '' : 'test/'}payments/${o.stripe_payment_intent}`" target="_blank">Stripe</a></span></p>
      <p class="small">
        Confirmation email: {{ o.confirmation_sent_at ? fmtDate(o.confirmation_sent_at) : 'not sent' }}
        <span v-if="o.status === 'fulfilled'"> · shipped email: {{ o.shipped_email_sent_at ? fmtDate(o.shipped_email_sent_at) : 'not sent' }}</span>
      </p>
    </div>

    <!-- Packing slip: prints cleanly on its own -->
    <div class="card slip">
      <div class="row" style="justify-content: space-between; align-items: flex-start">
        <div>
          <h2 style="margin: 0">{{ o.store_name }}</h2>
          <div class="small">Packing slip · Order #{{ o.number }}</div>
          <div class="small muted" v-if="o.ship_from_address">
            <div v-for="l in [o.ship_from_address.name, ...addr(o.ship_from_address)]" :key="l">{{ l }}</div>
          </div>
        </div>
        <div v-if="o.ship_to">
          <strong>Ship to</strong>
          <div>{{ o.ship_to.name }}</div>
          <div v-for="l in addr(o.ship_to.address)" :key="l">{{ l }}</div>
        </div>
      </div>
      <table style="margin-top: 1rem">
        <thead><tr><th>Item</th><th>SKU</th><th class="num">Qty</th><th class="num no-print">Price</th></tr></thead>
        <tbody>
          <tr v-for="i in o.items" :key="i.id"><td>{{ i.title }} — {{ i.variant_title }}</td><td>{{ i.sku }}</td><td class="num">{{ i.qty }}</td>
            <td class="num no-print">{{ money(i.unit_price_cents * i.qty, o.currency) }}</td></tr>
        </tbody>
      </table>
      <p class="small">{{ units }} unit(s)<span v-if="o.weight_oz"> · approx. {{ o.weight_oz }} oz before packaging</span></p>
      <p v-if="o.support_email" class="small muted">Questions? {{ o.support_email }}</p>
      <table class="no-print" style="max-width: 320px; margin-left: auto">
        <tr><td>Subtotal</td><td class="num">{{ money(o.subtotal_cents, o.currency) }}</td></tr>
        <tr><td>Shipping</td><td class="num">{{ money(o.shipping_cents, o.currency) }}</td></tr>
        <tr><td>Tax</td><td class="num">{{ money(o.tax_cents, o.currency) }}</td></tr>
        <tr><td><strong>Total</strong></td><td class="num"><strong>{{ money(o.total_cents, o.currency) }}</strong></td></tr>
        <tr v-if="o.refunded_cents"><td class="error">Refunded</td><td class="num error">−{{ money(o.refunded_cents, o.currency) }}</td></tr>
      </table>
    </div>

    <div class="no-print">
      <button @click="print">Print packing slip</button>

      <div v-if="o.status === 'paid'" class="card" style="margin-top: 1rem">
        <h3>Mark shipped</h3>
        <p class="muted small">Buy the label wherever you normally do, then enter the tracking here.</p>
        <form class="row" @submit.prevent="ship">
          <div class="field"><label>Carrier</label><select v-model="shipForm.carrier"><option value="usps">USPS</option><option value="ups">UPS</option><option value="fedex">FedEx</option><option value="other">Other</option></select></div>
          <div class="field"><label>Tracking number</label><input v-model="shipForm.tracking" required /></div>
          <div class="field"><label>Label cost ($, optional)</label><input v-model="shipForm.label_cost" inputmode="decimal" /></div>
          <div class="field" style="flex: 0"><button class="primary">Mark fulfilled</button></div>
        </form>
      </div>

      <div v-if="o.shipments.length" class="card" style="margin-top: 1rem">
        <h3>Shipments</h3>
        <p v-for="s in o.shipments" :key="s.id">{{ s.carrier.toUpperCase() }} ·
          <a v-if="s.url" :href="s.url" target="_blank">{{ s.tracking }}</a><span v-else>{{ s.tracking }}</span>
          · {{ fmtDate(s.shipped_at) }}<span v-if="s.label_cost_cents != null"> · label {{ money(s.label_cost_cents) }}</span></p>
      </div>

      <div v-if="['paid', 'fulfilled'].includes(o.status)" style="margin-top: 1rem">
        <button class="danger" @click="refund">Refund…</button>
      </div>
      <p v-if="msg" class="ok">{{ msg }}</p>
      <p v-if="err" class="error">{{ err }}</p>
    </div>
  </template>
</template>
