<script setup>
import { ref, onMounted } from 'vue';
import { api, fmtDate } from '../../api.js';

const data = ref({ users: [], invites: [] });
const email = ref('');
const link = ref('');
const error = ref('');

const load = async () => { data.value = await api('/admin/auth/users'); };
onMounted(load);

async function invite() {
  error.value = ''; link.value = '';
  try {
    link.value = (await api('/admin/auth/invites', { method: 'POST', body: { email: email.value } })).link;
    email.value = '';
    await load();
  } catch (err) { error.value = err.message; }
}
</script>

<template>
  <h1>Users</h1>
  <div class="card">
    <table>
      <thead><tr><th>Email</th><th>Role</th><th>Since</th></tr></thead>
      <tbody><tr v-for="u in data.users" :key="u.id"><td>{{ u.email }}</td><td>{{ u.role }}</td><td>{{ fmtDate(u.created_at) }}</td></tr></tbody>
    </table>
  </div>
  <div class="card">
    <h3>Invite someone</h3>
    <p class="muted small">Registration is invite-only. The link is valid for 7 days and works once — send it yourself.</p>
    <form class="row" @submit.prevent="invite">
      <div class="field"><label>Email</label><input v-model="email" type="email" required /></div>
      <div class="field" style="flex: 0"><button class="primary">Create invite</button></div>
    </form>
    <p v-if="error" class="error">{{ error }}</p>
    <p v-if="link">Invite link: <code>{{ link }}</code></p>
    <table v-if="data.invites.length">
      <thead><tr><th>Invited</th><th>Expires</th><th>Status</th></tr></thead>
      <tbody>
        <tr v-for="i in data.invites" :key="i.created_at">
          <td>{{ i.email }}</td><td>{{ fmtDate(i.expires_at) }}</td>
          <td>{{ i.used_at ? 'Accepted' : new Date(i.expires_at) < new Date() ? 'Expired' : 'Pending' }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
