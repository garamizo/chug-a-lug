import PocketBase, { BaseAuthStore, getTokenPayload, type AuthRecord } from 'pocketbase';
import { writable } from 'svelte/store';
import * as env from '$app/env/public';
import { track, trackWrites } from './sends';
import type { UserRecord } from './types';

export type { UserRecord } from './types';

const COOKIE = env.PUBLIC_SIM === '1' ? 'pb_auth_rehearsal' : 'pb_auth';
const ONE_YEAR = 60 * 60 * 24 * 365;

/** Keeps the PocketBase session in a cookie on the app's origin instead of localStorage. */
class CookieAuthStore extends BaseAuthStore {
  constructor() {
    super();
    if (typeof window === 'undefined') return;
    this.reconcile();
    window.addEventListener('pageshow', () => this.reconcile());
    window.addEventListener('focus', () => this.reconcile());
    window.addEventListener('storage', event => { if (event.key === COOKIE) this.reconcile(); });
    if ('BroadcastChannel' in window) {
      this.channel = new BroadcastChannel(COOKIE);
      this.channel.onmessage = () => this.reconcile();
    }
  }
  private channel?: BroadcastChannel;
  reconcile() {
    if (typeof document === 'undefined') return;
    const shared = new BaseAuthStore();
    shared.loadFromCookie(document.cookie, COOKIE);
    if (shared.token === this.token) return;
    if (shared.isValid) super.save(shared.token, shared.record);
    else super.clear();
  }
  private notify() {
    if (this.channel) this.channel.postMessage(null);
    else try { localStorage.setItem(COOKIE, crypto.randomUUID()); } catch { /* reconcile on focus */ }
  }
  save(token: string, record?: AuthRecord | null): void {
    const changed = token !== this.token;
    // The same token is a record refresh (the SDK saves every update of the signed-in user). If
    // another tab has since signed out or switched accounts, follow it instead of writing back.
    if (!changed && token && typeof document !== 'undefined') {
      const shared = new BaseAuthStore();
      shared.loadFromCookie(document.cookie, COOKIE);
      if (shared.token !== token) { this.reconcile(); return; }
    }
    super.save(token, record);
    this.persist();
    if (changed) this.notify();
  }
  clear(): void {
    super.clear();
    this.persist();
    this.notify();
  }
  private persist(): void {
    if (typeof document === 'undefined') return;
    if (!this.isValid) {
      document.cookie = `${COOKIE}=; Max-Age=0; Path=/; SameSite=Lax`;
      return;
    }
    document.cookie = this.exportToCookie(
      { httpOnly: false, secure: location.protocol === 'https:', sameSite: 'Lax', path: '/', maxAge: ONE_YEAR },
      COOKIE
    );
  }
}

const sessions = new CookieAuthStore();
export function currentSession(token: string) {
  sessions.reconcile();
  return !!token && sessions.token === token;
}
export const pb = new PocketBase(env.PUBLIC_PB_URL || 'http://127.0.0.1:18089', sessions);
pb.autoCancellation(false);
// A full load (the version switch) waits for every write, so none is cut between its steps.
trackWrites(pb as unknown as Parameters<typeof trackWrites>[0], track);
if ((env.PUBLIC_SIM === '1' || env.PUBLIC_CLOCK === '1')) pb.beforeSend = (url, options) => ({ url, options: { ...options, cache: 'no-store' } });

export const auth = writable<{ user: UserRecord | null }>({
  user: pb.authStore.isValid ? (pb.authStore.record as UserRecord) : null
});

pb.authStore.onChange(() => {
  auth.set({ user: pb.authStore.isValid ? (pb.authStore.record as UserRecord) : null });
});

/** Rehearsal only (PUBLIC_SIM=1): shared-password login that creates the identity for this name. */
export async function rehearsalLogin(name: string, password: string): Promise<void> {
  const res = await pb.send('/api/crawl/login', { method: 'POST', body: { name, password } });
  pb.authStore.save(res.token, res.record);
}

/** Email + password sign-in (password spec §2.1). Lowercased: addresses are stored lowercased. */
export async function signInWithPassword(email: string, password: string): Promise<void> {
  await pb.collection('users').authWithPassword(email.trim().toLowerCase(), password);
}
/** Always resolves the same way for any address (PocketBase answers 204), so nothing is revealed. */
export async function requestPasswordReset(email: string): Promise<void> {
  await pb.collection('users').requestPasswordReset(email.trim().toLowerCase());
}
export async function confirmPasswordReset(token: string, password: string): Promise<void> {
  await pb.collection('users').confirmPasswordReset(token, password, password);
}
/** Join link spec §4.2. The server's refusals carry `{message}`; the page shows it. */
export const checkJoinLink = (token: string): Promise<void> =>
  pb.send('/api/crawl/join/link', { method: 'POST', body: { token } }).then(() => undefined);
export const startSignup = (token: string, name: string, email: string, password: string) =>
  pb.send<{ signup_id: string; secret: string }>('/api/crawl/join', { method: 'POST', body: { token, name, email, password } });
export async function verifySignup(signupId: string, secret: string, code: string): Promise<void> {
  const res = await pb.send<{ token: string; record: Parameters<typeof pb.authStore.save>[1] }>('/api/crawl/join/verify',
    { method: 'POST', body: { signup_id: signupId, secret, code } });
  pb.authStore.save(res.token, res.record);
}
export const resendSignup = (signupId: string, secret: string): Promise<void> =>
  pb.send('/api/crawl/join/resend', { method: 'POST', body: { signup_id: signupId, secret } }).then(() => undefined);
const DAY_MS = 86400e3;
/** users.authToken.duration, set by the crew-access migration. */
const TOKEN_SECONDS = 90 * 86400;

/** PocketBase itself said no: a JSON error with a message. A challenge page from the edge (Cloudflare
 *  Bot Fight Mode answers 403 with HTML) or a dead network is no reason to end a session. */
function refusedByPocketBase(e: unknown): boolean {
  const err = e as { status?: number; response?: { message?: unknown } };
  return (err?.status === 401 || err?.status === 403) && typeof err.response?.message === 'string' && err.response.message !== '';
}

/** When the token was minted: `iat` if it carries one, else its expiry minus the lifetime. */
function issuedAt(token: string): number {
  const p = getTokenPayload(token);
  return typeof p.iat === 'number' ? p.iat * 1000 : (Number(p.exp ?? 0) - TOKEN_SECONDS) * 1000;
}

/**
 * Spec §5, on every app open: ask who we are (GET /api/crawl/me, which mints nothing), apply the
 * record it returns (a promotion or a rename shows without signing in again), and renew a token
 * issued more than a day ago, so anyone who opens the app now and then stays aboard for the event.
 *
 * Only PocketBase's own 401/403 from /me ends the session; no signal keeps it (offline event day),
 * and a failed renewal never does (impersonated test sessions cannot be refreshed). Every answer is
 * applied only while the store still holds the token it was asked about: a logout or a switch of
 * account in the meantime is never undone, and its outcome is then 'ok' (nothing to do).
 */
export async function refreshSession(): Promise<'ok' | 'signed_out' | 'offline'> {
  if (!pb.authStore.isValid) return 'signed_out';
  const token = pb.authStore.token;
  const current = () => currentSession(token);
  let me: { record?: AuthRecord } | undefined;
  try {
    me = await pb.send('/api/crawl/me', { method: 'GET', headers: { Authorization: token } });
  } catch (e) {
    if (!current()) return 'ok';
    return refusedByPocketBase(e) ? 'signed_out' : 'offline';
  }
  if (!current()) return 'ok';
  if (me?.record) pb.authStore.save(token, me.record);
  if (getTokenPayload(token).refreshable !== false && Date.now() - issuedAt(token) > DAY_MS) {
    try {
      // A raw call, not authRefresh(): the SDK would save its answer into the shared store whatever
      // happened to the session meanwhile.
      const fresh = await pb.send<{ token?: string; record?: AuthRecord }>('/api/collections/users/auth-refresh',
        { method: 'POST', headers: { Authorization: token } });
      if (current() && fresh?.token) pb.authStore.save(fresh.token, fresh.record ?? pb.authStore.record);
    } catch { /* keep the current token; the next open tries again */ }
  }
  return 'ok';
}

export function logout(): void {
  pb.authStore.clear();
}

/**
 * The SDK (pocketbase 0.28) reports "not connected" until its first subscription POST answers. A second
 * listener added in that window to a topic it has already sent is kept in its list but never attached to
 * the event stream, so that subscriber hears nothing until the next reconnect. Re-attaching the whole
 * list once a subscription resolves is idempotent (the SDK removes each listener before adding it back).
 */
function attachAllListeners() {
  const realtime = pb.realtime as unknown as { addAllSubscriptionListeners?: () => void };
  realtime.addAllSubscriptionListeners?.();
}

/** Realtime subscription that refires `onChange` on any create/update/delete matching the filter.
 *  `onReady` fires once the subscription is live, for a catch-up read of anything missed before it. */
export function subscribe(collection: string, filter: string, onChange: () => void, onReady?: () => void): () => void {
  let unsub: (() => void) | null = null;
  let active = true;
  pb.collection(collection)
    .subscribe('*', () => onChange(), filter ? { filter } : {})
    .then((u) => { if (active) { attachAllListeners(); unsub = u; onReady?.(); } else u(); })
    .catch(() => { /* offline: the page still works from its last fetch */ });
  return () => { active = false; unsub?.(); };
}
