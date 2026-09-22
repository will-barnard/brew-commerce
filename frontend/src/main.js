// One build serves the admin (store.brew.rip) and every storefront. The
// backend tells us which we are from the Host header.
import { createApp, h } from 'vue';
import { createPinia } from 'pinia';
import { createRouter, createWebHistory } from 'vue-router';
import { api } from './api.js';
import './styles.css';

async function boot() {
  let ctx;
  try {
    ctx = await api('/context');
  } catch (err) {
    document.title = 'Not found';
    const NotFound = (await import('./components/NotFound.vue')).default;
    createApp({ render: () => h(NotFound, { message: err.status === 404 ? 'There’s no store at this address.' : err.message }) }).mount('#app');
    return;
  }

  const pinia = createPinia();
  let App; let routes;
  if (ctx.mode === 'admin') {
    document.title = 'brew-commerce admin';
    document.documentElement.dataset.mode = 'admin';
    ({ default: App } = await import('./admin/AdminApp.vue'));
    ({ routes } = await import('./admin/routes.js'));
  } else {
    document.title = ctx.store.name;
    document.documentElement.dataset.mode = 'store';
    ({ default: App } = await import('./shop/ShopApp.vue'));
    ({ routes } = await import('./shop/routes.js'));
  }

  const router = createRouter({ history: createWebHistory(), routes, scrollBehavior: () => ({ top: 0 }) });
  const app = createApp(App);
  app.provide('ctx', ctx);
  app.use(pinia);
  // The guard must exist before app.use(router): that call starts the first
  // navigation, and a guard added afterwards misses it.
  if (ctx.mode === 'admin') {
    const { installAuthGuard } = await import('./admin/routes.js');
    installAuthGuard(router);
  }
  app.use(router);
  app.mount('#app');
}

boot();
