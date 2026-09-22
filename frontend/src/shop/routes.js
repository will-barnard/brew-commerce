export const routes = [
  { path: '/', name: 'home', component: () => import('./views/Home.vue') },
  { path: '/p/:slug', name: 'product', component: () => import('./views/Product.vue'), props: true },
  { path: '/cart', name: 'cart', component: () => import('./views/Cart.vue') },
  { path: '/checkout', name: 'checkout', component: () => import('./views/Checkout.vue') },
  { path: '/checkout/complete', name: 'complete', component: () => import('./views/Complete.vue') },
  { path: '/policies', name: 'policies', component: () => import('./views/Policies.vue') },
  { path: '/:pathMatch(.*)*', component: () => import('../components/NotFound.vue') },
];
