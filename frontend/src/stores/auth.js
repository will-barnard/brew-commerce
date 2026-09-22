import { defineStore } from 'pinia';
import { api } from '../api.js';

export const useAuth = defineStore('auth', {
  state: () => ({ user: null, needsSetup: false, loaded: false }),
  actions: {
    async load() {
      const s = await api('/admin/auth/state');
      this.user = s.user; this.needsSetup = s.needsSetup; this.loaded = true;
    },
    async login(email, password) { this.user = (await api('/admin/auth/login', { method: 'POST', body: { email, password } })).user; },
    async setup(email, password) {
      this.user = (await api('/admin/auth/setup', { method: 'POST', body: { email, password } })).user;
      this.needsSetup = false;
    },
    async acceptInvite(token, password) { this.user = (await api('/admin/auth/accept-invite', { method: 'POST', body: { token, password } })).user; },
    async logout() { await api('/admin/auth/logout', { method: 'POST' }); this.user = null; },
  },
});
