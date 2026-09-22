// The list of stores, shared by the nav's store switcher and the store pages.
import { defineStore } from 'pinia';
import { api } from '../api.js';

export const useStores = defineStore('stores', {
  state: () => ({ list: [], loaded: false }),
  actions: {
    async refresh() { this.list = await api('/admin/stores'); this.loaded = true; },
    async ensure() { if (!this.loaded) await this.refresh(); },
  },
});
