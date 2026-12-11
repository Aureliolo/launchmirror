import { describe, expect, it, vi } from 'vitest';
import { cgGet, cgGetAllPages, CoinGeckoError } from '../src/worker/coingecko';

const env = { CG_API_KEY: 'test-key' };

describe('cgGet', () => {
  it('sends the key header and builds the URL', async () => {
    const fetchFn = vi.fn(() => Promise.resolve(Response.json({ ok: 1 })));
    const result = await cgGet(
      env,
      '/onchain/pools/megafilter',
      { networks: 'solana', page: 2 },
      fetchFn,
    );
    const [url, init] = fetchFn.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.toString()).toBe(
      'https://pro-api.coingecko.com/api/v3/onchain/pools/megafilter?networks=solana&page=2',
    );
    expect(init.headers).toEqual({ 'x-cg-pro-api-key': 'test-key' });
    expect(result.data).toEqual({ ok: 1 });
    expect(result.endpoint).toBe('/onchain/pools/megafilter');
    expect(Number.isNaN(Date.parse(result.fetchedAt))).toBe(false);
  });

  it('throws a typed error on non-200', async () => {
    const fetchFn = vi.fn(() =>
      Promise.resolve(new Response('nope', { status: 500 })),
    );
    const error = await cgGet(env, '/x', {}, fetchFn as typeof fetch).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(CoinGeckoError);
    expect(error).toMatchObject({ status: 500, endpoint: '/x' });
  });
});

describe('cgGet rate limit', () => {
  it('retries once after retry-after seconds', async () => {
    vi.useFakeTimers();
    let n = 0;
    const fetchFn = vi.fn(() =>
      Promise.resolve(
        n++ === 0
          ? new Response('', { status: 429, headers: { 'retry-after': '2' } })
          : Response.json({}),
      ),
    );
    const p = cgGet(env, '/x', {}, fetchFn);
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(fetchFn).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('caps a long retry-after at 10 seconds', async () => {
    vi.useFakeTimers();
    let n = 0;
    const fetchFn = vi.fn(() =>
      Promise.resolve(
        n++ === 0
          ? new Response('', {
              status: 429,
              headers: { 'retry-after': '3600' },
            })
          : Response.json({}),
      ),
    );
    const p = cgGet(env, '/x', {}, fetchFn);
    await vi.advanceTimersByTimeAsync(10_000);
    await p;
    expect(fetchFn).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('throws on a second 429 without a third call', async () => {
    vi.useFakeTimers();
    const fetchFn = vi.fn(() =>
      Promise.resolve(
        new Response('', { status: 429, headers: { 'retry-after': '0' } }),
      ),
    );
    const p = cgGet(env, '/x', {}, fetchFn as typeof fetch).catch(
      (e: unknown) => e,
    );
    await vi.advanceTimersByTimeAsync(2000);
    expect(await p).toMatchObject({ status: 429 });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});

describe('cgGetAllPages', () => {
  it('collects pages until an empty one', async () => {
    const pages = [[1, 2], [3], []];
    const fetchFn = vi.fn((url: URL) =>
      Promise.resolve(
        Response.json({
          data: pages[Number(url.searchParams.get('page')) - 1] ?? [],
        }),
      ),
    );
    const result = await cgGetAllPages(
      env,
      '/list',
      {},
      fetchFn as unknown as typeof fetch,
    );
    expect(result.data).toEqual({ data: [1, 2, 3] });
    expect(result.endpoint).toBe('/list');
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });
});
