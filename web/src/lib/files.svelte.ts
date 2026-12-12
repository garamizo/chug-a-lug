import { pb } from '$lib/pb';
import { getTokenPayload, type RecordModel } from 'pocketbase';

// One short-lived file token per signed-in layout. Never persist it or pass it across accounts.
let token = $state('');
export function watchFiles(user: string) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  let request = 0;
  async function refresh() {
    const seq = ++request;
    clearTimeout(timer);
    let delay = 10_000;
    try {
      const next = await pb.files.getToken();
      if (stopped || seq !== request || user !== pb.authStore.record?.id) return;
      token = next;
      const ttl = getTokenPayload(next).exp * 1000 - Date.now();
      delay = Math.max(5000, Math.floor(ttl * 0.75));
    } catch { /* retry after a short outage */ }
    if (!stopped && seq === request) timer = setTimeout(refresh, delay);
  }
  void refresh();
  window.addEventListener('online', refresh);
  window.addEventListener('pageshow', refresh);
  return () => {
    stopped = true;
    clearTimeout(timer);
    window.removeEventListener('online', refresh);
    window.removeEventListener('pageshow', refresh);
    token = '';
  };
}

export function privateUrl(record: RecordModel, file: string, options: { thumb?: string } = {}) {
  return token ? pb.files.getURL(record, file, { ...options, token }) : '';
}
