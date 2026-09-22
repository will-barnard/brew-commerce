<script setup>
import { ref, onMounted } from 'vue';
import { api } from '../../api.js';

const p = ref(null);
onMounted(async () => { p.value = await api('/store/policies'); });
</script>

<template>
  <div v-if="p" class="policies">
    <h1>Policies</h1>
    <h2>Returns &amp; exchanges</h2>
    <p v-if="p.return_window_days">
      We accept returns within {{ p.return_window_days }} days of delivery. Items must be: {{ p.item_condition }}.
      {{ p.return_shipping_paid_by === 'store' ? 'We cover return shipping.' : 'Return shipping is paid by the customer.' }}
    </p>
    <p v-else>All sales are final.</p>
    <p>Exchanges: we refund the original item once it’s back, and you place a new order for the size you want.</p>
    <p v-if="p.final_sale_note">{{ p.final_sale_note }}</p>
    <div v-if="p.extra_md" class="md">{{ p.extra_md }}</div>

    <h2>Shipping</h2>
    <div v-if="p.shipping_policy_md" class="md">{{ p.shipping_policy_md }}</div>
    <p v-else>We ship within the US. Rates are shown at checkout once you enter your address.</p>

    <h2>Privacy</h2>
    <div v-if="p.privacy_policy_md" class="md">{{ p.privacy_policy_md }}</div>
    <p v-else>We use your name, email and address only to fulfill your order and contact you about it. Payments are processed by Stripe; we never see or store your card number.</p>

    <h2>Contact</h2>
    <p v-if="p.support_email"><a :href="`mailto:${p.support_email}`">{{ p.support_email }}</a></p>
  </div>
</template>

<style scoped>
.policies { max-width: 680px; }
/* Markdown shown as pre-wrapped text; a renderer isn't worth a dependency yet. */
.md { white-space: pre-line; }
</style>
