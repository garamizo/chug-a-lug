import { env } from '$env/dynamic/public';
import { pb } from '$lib/pb';
import { isWrite, track } from '$lib/sends';

/** A failed `api()` call: the server's message, with its HTTP status. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** Calls our SvelteKit /api/* routes with the PocketBase token. Throws ApiError(message) on failure.
 *  A write counts as a send until it settles (see `$lib/sends`). */
export function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const p = request<T>(path, init);
  return isWrite(init.method) ? track(p) : p;
}

async function request<T>(path: string, init: RequestInit & { json?: unknown }): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', pb.authStore.token);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(init.json);
  }
  const res = await fetch(path, { ...init, ...((env.PUBLIC_SIM === '1' || env.PUBLIC_CLOCK === '1') ? { cache: 'no-store' as const } : {}), headers, body });
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try { message = (await res.json()).message ?? message; } catch { /* not json */ }
    throw new ApiError(message, res.status);
  }
  return (await res.json()) as T;
}
