<script setup>
import { ref, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { api } from '../../api.js';
import { useCart } from '../../stores/cart.js';

const route = useRoute();
const cart = useCart();
const state = ref('loading'); // loading | paid | processing | failed
const order = ref(null);

async function check(attempt = 0) {
  try {
    order.value = await api(`/store/checkout/status?session_id=${encodeURIComponent(route.query.session_id || '')}`);
  } catch { state.value = 'failed'; return; }
  const o = order.value;
  if (['paid', 'fulfilled'].includes(o.status)) { state.value = 'paid'; cart.clear(); return; }
  if (o.stripe?.status === 'complete') {
    // Paid at Stripe; our webhook may be a second behind.
    cart.clear();
    state.value = o.stripe.paymentStatus === 'paid' ? 'paid' : 'processing';
    if (attempt < 5) setTimeout(() => check(attempt + 1), 2000);
    return;
  }
  state.value = 'failed';
}
onMounted(() => check());
</script>

<template>
  <div class="card" style="max-width: 560px">
    <p v-if="state === 'loading'" class="muted">Checking your order…</p>
    <template v-else-if="state === 'paid'">
      <h1>Thank you!</h1>
      <p>Order <strong>#{{ order.orderNumber }}</strong> is confirmed.<span v-if="order.email"> A confirmation is on its way to {{ order.email }}.</span></p>
      <p>We’ll email tracking as soon as it ships.</p>
      <RouterLink to="/">Keep shopping</RouterLink>
    </template>
    <template v-else-if="state === 'processing'">
      <h1>Payment processing</h1>
      <p>Order #{{ order.orderNumber }} will be confirmed by email as soon as your payment clears.</p>
    </template>
    <template v-else>
      <h1>Payment not completed</h1>
      <p>Your card wasn’t charged. <RouterLink to="/cart">Return to your cart</RouterLink> to try again.</p>
    </template>
  </div>
</template>
