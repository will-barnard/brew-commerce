<script setup>
import { inject } from 'vue';
import { useCart } from '../stores/cart.js';

const ctx = inject('ctx');
const cart = useCart();
cart.init(ctx.store.slug);
</script>

<template>
  <div class="shop">
    <div v-if="!ctx.store.active" class="preview">Preview — this store isn't taking orders yet.</div>
    <header class="shop-header">
      <RouterLink to="/" class="shop-name">{{ ctx.store.name }}</RouterLink>
      <RouterLink to="/cart" class="cart-link">Cart<span v-if="cart.count"> ({{ cart.count }})</span></RouterLink>
    </header>
    <main><RouterView /></main>
    <footer class="shop-footer">
      <RouterLink to="/policies">Shipping, returns &amp; privacy</RouterLink>
      <a v-if="ctx.store.supportEmail" :href="`mailto:${ctx.store.supportEmail}`">{{ ctx.store.supportEmail }}</a>
    </footer>
  </div>
</template>

<style scoped>
.preview { background: var(--warn); color: #fff; text-align: center; padding: 0.35rem; font-size: 0.85rem; }
.shop-header { display: flex; justify-content: space-between; align-items: center; max-width: 1040px; margin: 0 auto; padding: 1.2rem 1.25rem; }
.shop-name { font-size: 1.35rem; font-weight: 800; color: var(--text); text-decoration: none; letter-spacing: -0.01em; }
.cart-link { color: var(--text); text-decoration: none; font-weight: 600; }
main { max-width: 1040px; margin: 0 auto; padding: 1rem 1.25rem 3rem; min-height: 60vh; }
.shop-footer { border-top: 1px solid var(--border); padding: 1.5rem 1.25rem; display: flex; gap: 1.5rem; justify-content: center; font-size: 0.9rem; flex-wrap: wrap; }
.shop-footer a { color: var(--muted); }

/* Desktop: give the top bar room to breathe before the first section. */
@media (min-width: 768px) {
  .shop-header { padding: 2rem 1.25rem; }
  .shop-name { font-size: 1.6rem; }
  main { padding-top: 2.5rem; padding-bottom: 5rem; }
}
</style>
