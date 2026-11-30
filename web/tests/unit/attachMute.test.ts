import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ requireUser: vi.fn(), attachPlace: vi.fn() }));
vi.mock('$lib/server/pb', () => ({ requireUser: mocks.requireUser }));
vi.mock('$lib/server/places/attach', () => ({ attachPlace: mocks.attachPlace }));
import { POST } from '../../src/routes/api/places/attach/+server';

const call = () => POST({ request: new Request('http://x/api/places/attach', { method: 'POST', body: JSON.stringify({ stopId: 'abcdefghijklmno' }) }) } as never);

describe('POST /api/places/attach', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('refuses a muted user before attaching anything', async () => {
    mocks.requireUser.mockResolvedValue({ id: 'u', muted: true });
    await expect(call()).rejects.toMatchObject({ status: 403, body: { message: 'muted' } });
    expect(mocks.requireUser).toHaveBeenCalledWith(expect.any(Request), { fresh: true });
    expect(mocks.attachPlace).not.toHaveBeenCalled();
  });

  it('attaches for an unmuted user', async () => {
    mocks.requireUser.mockResolvedValue({ id: 'u', muted: false });
    mocks.attachPlace.mockResolvedValue({ ok: true });
    expect((await call()).status).toBe(200);
  });
});
