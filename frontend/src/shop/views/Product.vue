<script setup>
import { ref, computed, inject, onMounted } from 'vue';
import { api, money } from '../../api.js';
import { useCart } from '../../stores/cart.js';

const props = defineProps({ slug: String });
const ctx = inject('ctx');
const cart = useCart();
const p = ref(null);
const error = ref('');
const chosen = ref({});
const qty = ref(1);
const imgIdx = ref(0);
const added = ref(false);

onMounted(async () => {
  try {
    p.value = await api(`/store/products/${props.slug}`);
    document.title = `${p.value.title} — ${ctx.store.name}`;
    const first = p.value.variants.find((v) => v.available > 0) || p.value.variants[0];
    if (first) chosen.value = { ...first.options };
  } catch (err) { error.value = err.status === 404 ? 'That product isn’t available.' : err.message; }
});

// Values for each option, in variant order.
const optionValues = computed(() => Object.fromEntries((p.value?.optionNames || []).map((n) => [n, [...new Set(p.value.variants.map((v) => v.options[n]).filter(Boolean))]])));
const variant = computed(() => p.value?.variants.find((v) => (p.value.optionNames || []).every((n) => (v.options[n] || '') === (chosen.value[n] || ''))) || null);
const isAvailable = (name, value) => p.value.variants.some((v) => v.options[name] === value && v.available > 0);

function add() {
  const v = variant.value;
  cart.add({ variantId: v.id, title: p.value.title, variantTitle: v.title, priceCents: v.priceCents, image: p.value.images[0]?.url, slug: p.value.slug, available: v.available }, qty.value);
  added.value = true;
  setTimeout(() => { added.value = false; }, 2500);
}
</script>

<template>
  <p v-if="error" class="muted">{{ error }}</p>
  <div v-if="p" class="product">
    <div>
      <div class="main-img"><img v-if="p.images[imgIdx]" :src="p.images[imgIdx].url" :alt="p.images[imgIdx].alt" /></div>
      <div v-if="p.images.length > 1" class="thumbs">
        <button v-for="(img, i) in p.images" :key="img.url" :class="{ on: i === imgIdx }" @click="imgIdx = i"><img :src="img.url" :alt="img.alt" /></button>
      </div>
    </div>
    <div>
      <h1>{{ p.title }}</h1>
      <p class="price">{{ variant ? money(variant.priceCents, ctx.store.currency) : '' }}</p>
      <div v-for="n in p.optionNames" :key="n" class="field">
        <label>{{ n }}</label>
        <div class="opts">
          <button v-for="val in optionValues[n]" :key="val" :class="{ on: chosen[n] === val, out: !isAvailable(n, val) }" @click="chosen = { ...chosen, [n]: val }; qty = 1">{{ val }}</button>
        </div>
      </div>
      <template v-if="variant && variant.available > 0">
        <div class="field" style="max-width: 6rem"><label>Qty</label>
          <select v-model.number="qty"><option v-for="n in variant.available" :key="n" :value="n">{{ n }}</option></select></div>
        <button class="primary big" @click="add">Add to cart</button>
        <p v-if="added" class="ok">Added. <RouterLink to="/cart">View cart →</RouterLink></p>
      </template>
      <p v-else-if="variant" class="muted"><strong>Sold out</strong> in this {{ p.optionNames.join('/').toLowerCase() }}.</p>
      <p v-else class="muted">That combination isn’t available.</p>
      <div class="desc">{{ p.description }}</div>
    </div>
  </div>
</template>

<style scoped>
.product { display: grid; grid-template-columns: 1.1fr 1fr; gap: 2.5rem; }
@media (max-width: 760px) { .product { grid-template-columns: 1fr; gap: 1.25rem; } }
.main-img { aspect-ratio: 1; background: var(--border); border-radius: var(--radius); overflow: hidden; }
.main-img img { width: 100%; height: 100%; object-fit: cover; }
.thumbs { display: flex; gap: 0.5rem; margin-top: 0.5rem; }
.thumbs button { padding: 0; width: 64px; height: 64px; overflow: hidden; }
.thumbs button.on { border-color: var(--text); }
.thumbs img { width: 100%; height: 100%; object-fit: cover; }
h1 { margin-top: 0; }
.price { font-size: 1.25rem; }
.opts { display: flex; gap: 0.4rem; flex-wrap: wrap; }
.opts button { min-width: 3rem; justify-content: center; }
.opts button.on { border-color: var(--text); font-weight: 700; }
.opts button.out { color: var(--muted); text-decoration: line-through; }
.big { padding: 0.75rem 1.5rem; font-size: 1rem; }
.desc { margin-top: 1.5rem; white-space: pre-line; }
</style>
