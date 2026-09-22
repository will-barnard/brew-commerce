<script setup>
// Stripe Checkout Elements (ui_mode: elements): Stripe's address and payment
// fields mount inside this page, so the shopper stays on the store's domain.
// Shipping is priced by our server from the address (server_only updates).
import { ref, inject, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useRouter, onBeforeRouteLeave } from 'vue-router';
import { loadStripe } from '@stripe/stripe-js';
import { api, money } from '../../api.js';
import { useCart } from '../../stores/cart.js';

const ctx = inject('ctx');
const cart = useCart();
const router = useRouter();

const step = ref('loading'); // loading | address | pay | error
const error = ref('');
const shipError = ref('');
const payError = ref('');
const email = ref('');
const busy = ref(false);
const session = ref(null);
let checkout = null;
let actions = null;
let sessionId = null;
let paying = false;

onMounted(async () => {
  if (!cart.items.length) return router.replace('/cart');
  if (!ctx.stripePublishableKey) { step.value = 'error'; error.value = 'Payments aren’t set up for this store yet.'; return; }
  let started;
  try {
    started = await api('/store/checkout', { method: 'POST', body: { items: cart.items.map((i) => ({ variantId: i.variantId, qty: i.qty })) } });
  } catch (err) {
    step.value = 'error';
    error.value = err.message;
    // Drop the item that can't be bought so the cart is right when they go back.
    const vid = err.body?.details?.variantId;
    if (vid) cart.remove(vid);
    return;
  }
  sessionId = started.sessionId;

  const stripe = await loadStripe(ctx.stripePublishableKey);
  checkout = stripe.initCheckoutElementsSdk({
    clientSecret: started.clientSecret,
    elementsOptions: { appearance: { theme: 'stripe', variables: { colorPrimary: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#c2410c' } } },
  });
  checkout.on('change', (s) => { session.value = s; });
  const loaded = await checkout.loadActions();
  if (loaded.type !== 'success') { step.value = 'error'; error.value = loaded.error?.message || 'Couldn’t load checkout'; return; }
  actions = loaded.actions;
  session.value = actions.getSession();

  step.value = 'address';
  await nextTick();
  checkout.createShippingAddressElement().mount('#shipping-address');
});

// Our server prices shipping for the address and writes it to the session.
async function priceShipping(shippingDetails) {
  const result = await api('/store/checkout/shipping', { method: 'POST', body: { sessionId, shippingDetails } });
  if (result.type === 'error') shipError.value = result.message;
  return result;
}

async function continueToPayment() {
  shipError.value = '';
  const el = checkout.getShippingAddressElement();
  const v = await el.getValue();
  if (!v.complete) { shipError.value = 'Please complete your address.'; return; }
  busy.value = true;
  try {
    // Our endpoint returns {type:'error', message} for "we don't ship there";
    // runServerUpdate reports Stripe-side failures as {type:'error', error}.
    const result = await actions.runServerUpdate(() => priceShipping(v.value));
    if (result?.type === 'error') { shipError.value ||= result.error?.message || 'Couldn’t update shipping — try again.'; return; }
    if (shipError.value) return;
    step.value = 'pay';
    await nextTick();
    if (!checkout.getPaymentElement?.()) checkout.createPaymentElement().mount('#payment-element');
  } catch (err) {
    shipError.value = err?.message || 'Couldn’t calculate shipping — try again.';
  } finally { busy.value = false; }
}

function editAddress() { step.value = 'address'; }

async function pay() {
  payError.value = '';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.value)) { payError.value = 'Enter your email for the receipt and tracking.'; return; }
  busy.value = true; paying = true;
  try {
    const e = await actions.updateEmail(email.value);
    if (e?.type === 'error') { payError.value = e.error.message; paying = false; return; }
    // On success Stripe redirects to return_url (/checkout/complete on this domain).
    const r = await actions.confirm();
    if (r.type === 'error') { payError.value = r.error.message; paying = false; }
  } finally { busy.value = false; }
}

// Leaving checkout inside the app gives the stock back right away instead of
// holding sizes for 30 minutes. A full-page unload (3-D Secure redirect) doesn't.
function abandon() {
  if (!sessionId || paying) return;
  const body = JSON.stringify({ sessionId });
  navigator.sendBeacon?.('/api/store/checkout/abandon', new Blob([body], { type: 'application/json' }))
    || fetch('/api/store/checkout/abandon', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true });
  sessionId = null;
}
onBeforeRouteLeave(() => { abandon(); });
onBeforeUnmount(() => { checkout = null; });

const amt = (x) => x?.amount ?? null;
</script>

<template>
  <h1>Checkout</h1>
  <div v-if="step === 'error'" class="card">
    <p class="error">{{ error }}</p>
    <RouterLink to="/cart">← Back to cart</RouterLink>
  </div>
  <p v-if="step === 'loading'" class="muted">Loading secure checkout…</p>

  <div v-show="step === 'address' || step === 'pay'" class="layout">
    <div>
      <section class="card">
        <h3>Shipping address</h3>
        <div v-show="step === 'address'">
          <div id="shipping-address" />
          <p v-if="shipError" class="error">{{ shipError }}</p>
          <button class="primary" style="margin-top: 1rem" :disabled="busy" @click="continueToPayment">{{ busy ? 'Calculating shipping…' : 'Continue to payment' }}</button>
        </div>
        <div v-if="step === 'pay' && session?.shippingAddress">
          <div>{{ session.shippingAddress.name }}</div>
          <div class="muted small">{{ session.shippingAddress.address.line1 }}, {{ session.shippingAddress.address.city }}, {{ session.shippingAddress.address.state }} {{ session.shippingAddress.address.postal_code }}</div>
          <button class="link small" @click="editAddress">Change</button>
        </div>
      </section>

      <section v-show="step === 'pay'" class="card">
        <h3>Contact</h3>
        <div class="field"><label for="email">Email</label><input id="email" v-model="email" type="email" autocomplete="email" /></div>
        <h3>Payment</h3>
        <div id="payment-element" />
        <p v-if="payError" class="error">{{ payError }}</p>
        <button class="primary big" style="margin-top: 1rem" :disabled="busy || !session?.canConfirm" @click="pay">
          {{ busy ? 'Processing…' : `Pay ${amt(session?.total?.total) || ''}` }}
        </button>
      </section>
    </div>

    <aside class="card summary">
      <h3>Order summary</h3>
      <div v-for="i in cart.items" :key="i.variantId" class="line">
        <span>{{ i.title }} <span class="muted small">{{ i.variantTitle }} × {{ i.qty }}</span></span>
        <span>{{ money(i.priceCents * i.qty, ctx.store.currency) }}</span>
      </div>
      <hr />
      <div class="line"><span>Subtotal</span><span>{{ amt(session?.total?.subtotal) || money(cart.subtotal, ctx.store.currency) }}</span></div>
      <div class="line"><span>Shipping</span><span>{{ step === 'pay' ? amt(session?.total?.shippingRate) : 'Enter address' }}</span></div>
      <div v-if="amt(session?.total?.taxExclusive)" class="line"><span>Tax</span><span>{{ amt(session.total.taxExclusive) }}</span></div>
      <div class="line total"><span>Total</span><span>{{ amt(session?.total?.total) }}</span></div>
      <p class="muted small">Your items are held for 30 minutes while you check out.</p>
    </aside>
  </div>
</template>

<style scoped>
.layout { display: grid; grid-template-columns: 1.4fr 1fr; gap: 1.5rem; align-items: start; }
@media (max-width: 800px) { .layout { grid-template-columns: 1fr; } .summary { order: -1; } }
.line { display: flex; justify-content: space-between; gap: 1rem; padding: 0.2rem 0; }
.total { font-weight: 700; font-size: 1.1rem; border-top: 1px solid var(--border); margin-top: 0.4rem; padding-top: 0.5rem; }
hr { border: none; border-top: 1px solid var(--border); }
.big { padding: 0.75rem 1.5rem; font-size: 1rem; width: 100%; justify-content: center; }
</style>
