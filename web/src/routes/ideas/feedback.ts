import { derived, get, writable } from 'svelte/store';
import { pb, auth } from '$lib/pb';
import { ideas, type Emoji } from '$lib/labels';

export type Total = { topic: string; likes: number; liked: boolean; comments: number };
export type Cheers = { likes: number; liked: boolean; reaction: Emoji | ''; counts: Partial<Record<Emoji, number>> };
export type Reply = Cheers & {
  id: string; name: string; member: boolean; mine: boolean; body: string; created: string; photo: string;
};
export type Thread = {
  comments: Reply[];
  next: string;
};

function readLocal(key: string) {
  try { return localStorage.getItem('ideas.' + key); } catch { return null; }
}

function writeLocal(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem('ideas.' + key);
    else localStorage.setItem('ideas.' + key, value);
  } catch { /* private browsing */ }
}

export function guestKey() {
  const saved = readLocal('voter');
  if (saved && /^[a-f0-9-]{36}$/.test(saved)) return saved;
  const key = crypto.randomUUID();
  writeLocal('voter', key);
  return key;
}

// An empty value explicitly opts out of the account name. Keep this preference
// local to the ideas page and distinct for each account on a shared device.
const choice = writable<{ key: string; name: string | null }>();
const profileKey = (id?: string) => id ? 'name.' + id : 'name';
export const identity = derived([auth, choice], ([{ user }, current]) => {
  const key = profileKey(user?.id);
  const value = current?.key === key ? current.name : readLocal(key);
  const member = !!user && value === null;
  return { name: value ?? user?.name ?? '', member, chosen: member || value !== null };
});

export function setIdentity(id: string | undefined, name?: string) {
  const key = profileKey(id);
  const value = name === undefined ? null : name.trim().replace(/\s+/g, ' ');
  writeLocal(key, value);
  choice.set({ key, name: value });
}

type FirstAction = keyof typeof ideas.confirmName;
export type IdentityDialog = { mode: 'login' | 'ticket' } | {
  mode: 'first'; action: FirstAction; finish: (confirmed: boolean) => void;
};
export const identityDialog = writable<IdentityDialog | null>(null);

// Leave reading open. A guest who explicitly picked Anonymous has already chosen.
export function identify(action: FirstAction): Promise<boolean> {
  if (get(identity).chosen) return Promise.resolve(true);
  if (get(identityDialog)) return Promise.resolve(false);
  return new Promise(finish => identityDialog.set({ mode: 'first', action, finish }));
}

type Actions = {
  cheer: Cheers;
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

// Only send a fresh rendering to the public page. Never fall back to the
// original phone file, its name or its embedded location metadata.
export async function sharePhoto(topic: string, guest: string, file: File, stillMember: () => boolean) {
  if (!file.type.startsWith('image/')) throw new Error();
  const image = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  try {
    const scale = Math.min(1, 1800 / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  } finally { image.close(); }
  const photo = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (!photo || !stillMember()) throw new Error();
  const form = new FormData();
  form.set('photo', photo, 'photo.jpg');
  form.set('topic', topic);
  form.set('guest', guest);
  return pb.send<Actions['comment']>('/api/crawl/ideas/photo', { method: 'POST', body: form, cache: 'no-store' });
}

export function photoUrl(comment: Reply, thumb = false) {
  return pb.files.getURL({ collectionName: 'idea_feedback', id: comment.id }, comment.photo,
    thumb ? { thumb: '400x300' } : {});
}
