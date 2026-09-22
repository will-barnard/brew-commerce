<script setup>
import { ref, inject, onMounted } from 'vue';
import { api, money } from '../../api.js';

const ctx = inject('ctx');
const products = ref(null);
onMounted(async () => { products.value = await api('/store/products'); });
const from = (p) => Math.min(...p.variants.map((v) => v.priceCents));
const soldOut = (p) => p.variants.every((v) => v.available === 0);
</script>

<template>
  <p v-if="products && !products.length" class="muted">Nothing for sale yet — check back soon.</p>
  <div class="grid">
    <RouterLink v-for="p in products || []" :key="p.slug" :to="`/p/${p.slug}`" class="tile">
      <div class="img"><img v-if="p.images[0]" :src="p.images[0].url" :alt="p.images[0].alt" loading="lazy" /></div>
      <div class="t">{{ p.title }}</div>
      <div class="muted">{{ soldOut(p) ? 'Sold out' : (p.variants.length > 1 ? 'From ' : '') + money(from(p), ctx.store.currency) }}</div>
    </RouterLink>
  </div>
</template>

<style scoped>
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 1.5rem; }
.tile { color: var(--text); text-decoration: none; }
.img { aspect-ratio: 1; background: var(--border); border-radius: var(--radius); overflow: hidden; margin-bottom: 0.5rem; }
.img img { width: 100%; height: 100%; object-fit: cover; }
.t { font-weight: 600; }
</style>
