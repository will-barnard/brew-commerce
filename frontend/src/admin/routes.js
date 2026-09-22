import { useAuth } from '../stores/auth.js';

const PUBLIC = new Set(['login', 'setup', 'invite']);

export const routes = [
  { path: '/', redirect: '/orders' },
  { path: '/login', name: 'login', component: () => import('./views/Login.vue') },
  { path: '/setup', name: 'setup', component: () => import('./views/Login.vue'), props: { mode: 'setup' } },
  { path: '/invite/:token', name: 'invite', component: () => import('./views/Login.vue'), props: (r) => ({ mode: 'invite', token: r.params.token }) },
  { path: '/orders', name: 'orders', component: () => import('./views/Orders.vue') },
  { path: '/orders/:id', name: 'order', component: () => import('./views/OrderDetail.vue'), props: true },
  { path: '/stores', name: 'stores', component: () => import('./views/Stores.vue') },
  { path: '/stores/:storeId', name: 'store-settings', component: () => import('./views/StoreSettings.vue'), props: true },
  { path: '/stores/:storeId/products', name: 'products', component: () => import('./views/Products.vue'), props: true },
  { path: '/stores/:storeId/shipping', name: 'shipping', component: () => import('./views/Shipping.vue'), props: true },
  { path: '/products/:id', name: 'product', component: () => import('./views/ProductEdit.vue'), props: true },
  { path: '/system', name: 'system', component: () => import('./views/System.vue') },
  { path: '/users', name: 'users', component: () => import('./views/Users.vue') },
  { path: '/:pathMatch(.*)*', component: () => import('../components/NotFound.vue') },
];

export function installAuthGuard(router) {
  router.beforeEach(async (to) => {
    const auth = useAuth();
    if (!auth.loaded) await auth.load();
    if (auth.needsSetup && to.name !== 'setup') return { name: 'setup' };
    if (!auth.needsSetup && to.name === 'setup') return { name: 'login' };
    if (!auth.user && !PUBLIC.has(to.name)) return { name: 'login', query: { next: to.fullPath } };
    if (auth.user && PUBLIC.has(to.name)) return { path: '/orders' };
    return true;
  });
}
