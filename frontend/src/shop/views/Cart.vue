<script setup>
import { inject } from 'vue';
import { money } from '../../api.js';
import { useCart } from '../../stores/cart.js';

const ctx = inject('ctx');
const cart = useCart();
</script>

<template>
  <h1>Cart</h1>
  <p v-if="!cart.items.length" class="muted">Your cart is empty. <RouterLink to="/">Keep shopping</RouterLink></p>
  <template v-else>
    <table>
      <tbody>
        <tr v-for="i in cart.items" :key="i.variantId">
          <td style="width: 72px"><img v-if="i.image" :src="i.image" alt="" style="width: 64px; height: 64px; object-fit: cover; border-radius: 6px" /></td>
          <td><RouterLink :to="`/p/${i.slug}`">{{ i.title }}</RouterLink><div class="muted small">{{ i.variantTitle }}</div></td>
          <td style="width: 6rem"><select :value="i.qty" @change="cart.setQty(i.variantId, Number($event.target.value))">
            <option v-for="n in Math.max(i.available || 1, i.qty)" :key="n" :value="n">{{ n }}</option></select></td>
          <td class="num">{{ money(i.priceCents * i.qty, ctx.store.currency) }}</td>
          <td class="num"><button class="link" @click="cart.remove(i.variantId)">Remove</button></td>
        </tr>
      </tbody>
    </table>
    <p class="num" style="text-align: right; font-size: 1.1rem">Subtotal <strong>{{ money(cart.subtotal, ctx.store.currency) }}</strong></p>
    <p class="muted small" style="text-align: right">Shipping and tax are calculated at checkout.</p>
    <p style="text-align: right">
      <RouterLink v-if="ctx.store.active" to="/checkout" class="btn primary">Check out</RouterLink>
      <span v-else class="muted">This store isn’t taking orders yet.</span>
    </p>
  </template>
</template>
