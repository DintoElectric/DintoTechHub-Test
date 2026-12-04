import { getStore } from '@netlify/blobs';

// One store holds everything the Hub saves: users, modules, projects, prefs.
// Strong consistency: always read the latest saved data, never a stale cached copy.
export function hubStore() {
  return getStore({ name: 'dinto-hub', consistency: 'strong' });
}
