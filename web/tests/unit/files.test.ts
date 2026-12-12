import { afterEach, expect, it, vi } from 'vitest';

const files = vi.hoisted(() => ({
  getToken: vi.fn(),
  getURL: (_record: unknown, file: string, opts: { thumb?: string; token: string }) =>
    [file, opts.thumb, opts.token].join('/')
}));
vi.mock('$lib/pb', () => ({ pb: { authStore: { record: { id: 'rider' } }, files } }));
vi.mock('pocketbase', () => ({ getTokenPayload: () => ({ exp: Date.now() / 1000 + 120 }) }));
const { watchFiles, privateUrl } = await import('$lib/files.svelte');
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('renews originals and thumbnails while a gallery is open and drops the token on logout', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
  files.getToken.mockResolvedValueOnce('first').mockResolvedValueOnce('second');
  const stop = watchFiles('rider');
  const url = (thumb?: string) => privateUrl({} as never, 'photo.jpg', { thumb });
  await vi.advanceTimersByTimeAsync(0);
  expect(url()).toBe('photo.jpg//first');
  expect(url('400x300')).toBe('photo.jpg/400x300/first');
  await vi.advanceTimersByTimeAsync(90_000);
  expect(url()).toBe('photo.jpg//second');
  expect(url('400x300')).toBe('photo.jpg/400x300/second');
  stop();
  expect(url()).toBe('');
  await vi.advanceTimersByTimeAsync(120_000);
  expect(files.getToken).toHaveBeenCalledTimes(2);
});
