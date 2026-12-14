<script setup>
import { ref, inject, onMounted, nextTick } from 'vue';
import { api, money } from '../../api.js';

const ctx = inject('ctx');
const sections = ref(null);
onMounted(async () => {
  sections.value = (await api('/store/home')).sections;
  // The router always scrolls to top and the sections arrive after mount,
  // so a #hats link has to be honoured here once they've rendered.
  if (location.hash) {
    await nextTick();
    document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
  }
});
const from = (p) => Math.min(...p.variants.map((v) => v.priceCents));
const soldOut = (p) => p.variants.every((v) => v.available === 0);
// Anchor ids so a band site can link straight to store.example.com/#hats.
const anchor = (s) => String(s.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
</script>

<template>
  <p v-if="sections && !sections.length" class="muted">Nothing for sale yet — check back soon.</p>
  <section v-for="s in sections || []" :key="s.id ?? 'more'" :id="s.title ? anchor(s) : undefined" class="section">
    <header v-if="s.title" class="section-head">
      <h2>{{ s.title }}</h2>
      <p v-if="s.intro" class="intro">{{ s.intro }}</p>
    </header>
    <div class="grid">
      <RouterLink v-for="p in s.products" :key="p.slug" :to="`/p/${p.slug}`" class="tile">
        <div class="img"><img v-if="p.images[0]" :src="p.images[0].url" :alt="p.images[0].alt" loading="lazy" /></div>
        <div class="t">{{ p.title }}</div>
        <div class="muted">{{ soldOut(p) ? 'Sold out' : (p.variants.length > 1 ? 'From ' : '') + money(from(p), ctx.store.currency) }}</div>
      </RouterLink>
    </div>
  </section>
</template>

<style scoped>
.section + .section { margin-top: 3rem; }
.section-head { margin-bottom: 1.25rem; max-width: 42rem; }
.section-head h2 { font-size: 1.5rem; font-weight: 800; letter-spacing: -0.01em; margin: 0; }
/* Intro is plain text from the admin; keep its line breaks. */
.intro { margin: 0.5rem 0 0; color: var(--muted); white-space: pre-line; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 1.5rem; }
.tile { color: var(--text); text-decoration: none; }
.img { aspect-ratio: 1; background: var(--border); border-radius: var(--radius); overflow: hidden; margin-bottom: 0.5rem; }
.img img { width: 100%; height: 100%; object-fit: cover; }
.t { font-weight: 600; }

@media (min-width: 768px) {
  .section + .section { margin-top: 4.5rem; }
  .section-head { margin-bottom: 1.75rem; }
  .section-head h2 { font-size: 1.9rem; }
}
</style>
