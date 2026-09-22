<script setup>
import { ref, computed } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useAuth } from '../../stores/auth.js';

const props = defineProps({ mode: { type: String, default: 'login' }, token: String });
const auth = useAuth();
const router = useRouter();
const route = useRoute();
const email = ref('');
const password = ref('');
const error = ref('');
const busy = ref(false);

const title = computed(() => ({ setup: 'Create the owner account', invite: 'Accept your invite', login: 'Sign in' }[props.mode]));

async function submit() {
  error.value = ''; busy.value = true;
  try {
    if (props.mode === 'setup') await auth.setup(email.value, password.value);
    else if (props.mode === 'invite') await auth.acceptInvite(props.token, password.value);
    else await auth.login(email.value, password.value);
    router.push(props.mode === 'setup' ? '/system' : route.query.next || '/orders');
  } catch (err) {
    error.value = err.message;
  } finally { busy.value = false; }
}
</script>

<template>
  <div class="card">
    <h1>{{ title }}</h1>
    <p v-if="mode === 'setup'" class="muted small">This is the first account, so it becomes the owner. Everyone after this joins by invite.</p>
    <form @submit.prevent="submit">
      <div v-if="mode !== 'invite'" class="field">
        <label for="email">Email</label>
        <input id="email" v-model="email" type="email" autocomplete="username" required />
      </div>
      <div class="field">
        <label for="pw">Password <span v-if="mode !== 'login'">(10+ characters)</span></label>
        <input id="pw" v-model="password" type="password" :autocomplete="mode === 'login' ? 'current-password' : 'new-password'" required />
      </div>
      <p v-if="error" class="error">{{ error }}</p>
      <button class="primary" :disabled="busy">{{ mode === 'login' ? 'Sign in' : 'Create account' }}</button>
    </form>
  </div>
</template>
