import { pb } from '$lib/pb';
import { ideas } from '$lib/labels';

export type Total = { topic: string; likes: number; liked: boolean; comments: number };
export type Thread = {
  comments: { id: string; name: string; member: boolean; body: string; created: string }[];
  next: string;
};

export function readLocal(key: string) {
  try { return localStorage.getItem('ideas.' + key) ?? ''; } catch { return ''; }
}

export function writeLocal(key: string, value: string) {
  try { localStorage.setItem('ideas.' + key, value); } catch { /* private browsing */ }
}

export function guestKey() {
  const saved = readLocal('voter');
  if (/^[a-f0-9-]{36}$/.test(saved)) return saved;
  const key = crypto.randomUUID();
  writeLocal('voter', key);
  return key;
}

type Actions = {
  read: { totals: Total[] };
  thread: Thread & { totals: Total[] };
  like: { totals: Total[] };
  comment: Thread & { totals: Total[] };
  remove: Thread & { totals: Total[] };
};

export function request<A extends keyof Actions>(action: A, guest: string, data: object = {}) {
  return pb.send<Actions[A]>('/api/crawl/ideas/' + action, {
    method: 'POST', body: { guest, ...data }, cache: 'no-store'
  });
}

export function failure(err: unknown) {
  switch ((err as { status?: number })?.status) {
    case 429: return ideas.limited;
    case 401: return ideas.expired;
    case 403: return ideas.refused;
    case 400: return ideas.invalid;
    default: return ideas.failed;
  }
}
