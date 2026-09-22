// Cart lives in the browser only (no server cart table in v1), keyed per
// store so two stores on different domains never share one anyway.
import { defineStore } from 'pinia';

const KEY = (slug) => `cart:${slug}`;
function load(slug) {
  try { return JSON.parse(localStorage.getItem(KEY(slug)) || '[]'); } catch { return []; }
}

export const useCart = defineStore('cart', {
  state: () => ({ slug: null, items: [] }), // [{variantId, qty, title, variantTitle, priceCents, image, slug, available}]
  getters: {
    count: (s) => s.items.reduce((n, i) => n + i.qty, 0),
    subtotal: (s) => s.items.reduce((n, i) => n + i.qty * i.priceCents, 0),
  },
  actions: {
    init(slug) { this.slug = slug; this.items = load(slug); },
    save() { try { localStorage.setItem(KEY(this.slug), JSON.stringify(this.items)); } catch { /* private mode: cart lasts the tab */ } },
    add(item, qty = 1) {
      const existing = this.items.find((i) => i.variantId === item.variantId);
      const max = item.available ?? 20;
      if (existing) existing.qty = Math.min(existing.qty + qty, max);
      else this.items.push({ ...item, qty: Math.min(qty, max) });
      this.save();
    },
    setQty(variantId, qty) {
      const i = this.items.find((x) => x.variantId === variantId);
      if (!i) return;
      if (qty <= 0) this.items = this.items.filter((x) => x.variantId !== variantId);
      else i.qty = Math.min(qty, i.available ?? 20);
      this.save();
    },
    remove(variantId) { this.setQty(variantId, 0); },
    clear() { this.items = []; this.save(); },
  },
});
