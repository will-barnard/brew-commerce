<script setup>
import { ref, onMounted } from 'vue';
import { api, fmtDate } from '../../api.js';

const s = ref(null);
const msg = ref('');
const err = ref('');
const load = async () => { s.value = await api('/admin/system'); };
onMounted(load);

async function backupNow() {
  msg.value = ''; err.value = '';
  try { msg.value = `Backup written: ${(await api('/admin/system/backup', { method: 'POST' })).key}`; } catch (e) { err.value = e.message; }
  await load();
}
async function archiveTest() {
  if (!confirm('Archive every test-mode order? They stay in the database but leave the order lists.')) return;
  const r = await api('/admin/system/archive-test-orders', { method: 'POST' });
  msg.value = `Archived ${r.archived} test orders.`;
}
const job = (name) => s.value?.jobs.find((j) => j.name === name);
</script>

<template>
  <h1>System</h1>
  <template v-if="s">
    <div class="card">
      <h3>Secrets key</h3>
      <p v-if="s.secretsKey.configured" class="ok">SECRETS_KEY is set. Store API keys can be saved.</p>
      <template v-else>
        <p class="notice">{{ s.secretsKey.status.reason }} Store keys (Resend) can't be saved until it's fixed.</p>
        <p v-if="s.secretsKey.status.set" class="small">
          The container did receive a value, so this is the value itself, not the plumbing — no redeploy needed beyond correcting it.
        </p>
        <p v-else class="small">
          If you already added it in Beachhead: env vars are written at deploy time, so it only reaches the app on the
          <strong>next deploy</strong>. Redeploy, then reload this page.
        </p>
        <ol class="small">
          <li>Save this generated key in your password manager <strong>first</strong> — without it every stored key is unreadable.</li>
          <li>Add it in Beachhead as a targeted env var <code>SECRETS_KEY</code> on <code>backend</code>, then redeploy.</li>
        </ol>
        <p><code>{{ s.secretsKey.suggested }}</code></p>
        <p class="muted small">A new key is suggested on every page load; use whichever one you saved.</p>
      </template>
    </div>

    <div class="card">
      <h3>Stripe</h3>
      <p>Mode: <strong>{{ s.stripe.mode }}</strong> · API {{ s.stripe.apiVersion }} · Stripe Tax: {{ s.stripe.automaticTax ? 'on' : 'off' }}</p>
      <p v-if="s.stripe.mode === 'off'" class="notice">Set STRIPE_SECRET_KEY and STRIPE_PUBLISHABLE_KEY (test keys through Phase 3) on backend.</p>
      <p>Webhook endpoint: <code>{{ s.webhookUrl }}</code> <span v-if="!s.stripe.webhookSecret" class="error">— STRIPE_WEBHOOK_SECRET not set</span></p>
      <p class="muted small">Events: checkout.session.completed, checkout.session.expired, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, charge.refunded, charge.dispute.created.</p>
      <button @click="archiveTest">Archive test orders</button>
    </div>

    <div class="card">
      <h3>brew-bucket</h3>
      <p v-if="!s.brewBucket.configured" class="notice">BREW_BUCKET_URL / BREW_BUCKET_KEY not set — images are local-only and nightly backups are off.</p>
      <template v-else>
        <p>{{ s.brewBucket.url }} · media bucket <code>{{ s.brewBucket.mediaBucket }}</code> · {{ s.brewBucket.imagesPendingSync }} image(s) waiting for their durable copy</p>
        <p>Last backup: {{ job('backup')?.last_ok_at ? fmtDate(job('backup').last_ok_at) : 'never' }}
          <span v-if="job('backup')?.last_error" class="error">· last error: {{ job('backup').last_error }}</span></p>
        <button @click="backupNow">Back up now</button>
      </template>
    </div>
    <p v-if="msg" class="ok">{{ msg }}</p>
    <p v-if="err" class="error">{{ err }}</p>
  </template>
</template>
