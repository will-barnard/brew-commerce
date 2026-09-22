<script setup>
import { ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, money, fmtDate } from '../../api.js';
import { useStores } from '../../stores/adminStores.js';

const route = useRoute();
const router = useRouter();
const stores = useStores();
const orders = ref([]);
const status = ref(route.query.status || 'to_ship');
const storeId = ref(route.query.storeId || '');
stores.ensure();

async function load() {
  const q = new URLSearchParams();
  if (status.value) q.set('status', status.value);
  if (storeId.value) q.set('storeId', storeId.value);
  orders.value = await api(`/admin/orders?${q}`);
  router.replace({ query: { status: status.value || undefined, storeId: storeId.value || undefined } });
}
watch([status, storeId], load, { immediate: true });
</script>

<template>
  <h1>Orders</h1>
  <div class="row" style="margin-bottom: 1rem">
    <div class="field"><label>Show</label>
      <select v-model="status">
        <option value="to_ship">To ship (paid, oldest first)</option><option value="">All</option>
        <option value="pending">In checkout</option><option value="fulfilled">Fulfilled</option>
        <option value="refunded">Refunded</option><option value="expired">Expired</option><option value="canceled">Canceled</option>
      </select></div>
    <div class="field"><label>Store</label>
      <select v-model="storeId"><option value="">All stores</option><option v-for="s in stores.list" :key="s.id" :value="String(s.id)">{{ s.name }}</option></select></div>
  </div>
  <div class="card">
    <table>
      <thead><tr><th>Order</th><th>Store</th><th>Customer</th><th>Ship to</th><th class="num">Units</th><th class="num">Total</th><th>Status</th><th>Placed</th></tr></thead>
      <tbody>
        <tr v-for="o in orders" :key="o.id">
          <td><RouterLink :to="`/orders/${o.id}`">#{{ o.number }}</RouterLink></td>
          <td class="small">{{ o.store_name }}</td>
          <td class="small">{{ o.email }}</td>
          <td class="small">{{ o.ship_to?.name }}<br><span class="muted">{{ o.ship_to?.address?.city }}{{ o.ship_to ? ', ' : '' }}{{ o.ship_to?.address?.state }}</span></td>
          <td class="num">{{ o.units }}</td>
          <td class="num">{{ money(o.total_cents, o.currency) }}</td>
          <td><span class="badge" :class="o.status">{{ o.status }}</span> <span v-if="o.livemode === false" class="badge">test</span> <span v-if="o.flag" class="badge flag" :title="o.flag">!</span></td>
          <td class="small">{{ fmtDate(o.paid_at || o.created_at) }}</td>
        </tr>
        <tr v-if="!orders.length"><td colspan="8" class="muted">{{ status === 'to_ship' ? 'Nothing to ship.' : 'No orders.' }}</td></tr>
      </tbody>
    </table>
  </div>
</template>
