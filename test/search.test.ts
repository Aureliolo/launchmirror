import { describe, expect, it, vi } from 'vitest';
import recorded from './fixtures/search_pools.json';
import { RATE_LIMIT } from '../src/worker/cache';
import { handleSearch, toHits } from '../src/worker/search';

function fakeKv(): KVNamespace {
  const store = new Map<string, string>();
  return {
    get: (key: string, type?: string) => {
      const value = store.get(key);
      return Promise.resolve(
        value !== undefined && type === 'json'
          ? JSON.parse(value)
          : (value ?? null),
      );
    },
    put: (key: string, value: string) => {
      store.set(key, value);
      return Promise.resolve();
    },
  } as unknown as KVNamespace;
}

const ask = (q: string) => new Request(`https://x/api/search?q=${q}`);

describe('search', () => {
  it('lists each base token once, the most liquid first', () => {
    const hits = toHits(recorded.data);
    const mints = hits.map((h) => h.mint);
    expect(new Set(mints).size).toBe(mints.length);
    expect(hits.length).toBeGreaterThan(0);
    const liquidity = hits.map((h) => h.liquidityUsd ?? 0);
    expect(liquidity).toEqual([...liquidity].sort((a, b) => b - a));
    expect(hits[0]).toMatchObject({
      mint: expect.any(String) as string,
      name: expect.any(String) as string,
    });
  });

  it('drops a hit whose name or ticker is offensive', () => {
    const bad = ['f', 'u', 'c', 'k'].join('');
    const body = structuredClone(recorded.data);
    const clean = toHits(recorded.data);
    const token = body.included.find(
      (item) => item.attributes.address === clean[0]?.mint,
    );
    if (!token) throw new Error('fixture has no token');
    token.attributes.symbol = bad;
    expect(toHits(body).map((h) => h.mint)).not.toContain(clean[0]?.mint);
    expect(toHits(body).length).toBe(clean.length - 1);
  });

  it('calls CoinGecko once for the same query in any case, with the Solana network', async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json(recorded.data)),
    );
    const env = { CG_API_KEY: 'k', WATCH: fakeKv() };
    await handleSearch(ask('Bonk'), env, fetchFn);
    const again = await handleSearch(ask('bonk'), env, fetchFn);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const url = new URL(fetchFn.mock.calls[0]?.[0] as string);
    expect(url.pathname).toBe('/api/v3/onchain/search/pools');
    expect(url.searchParams.get('network')).toBe('solana');
    expect(url.searchParams.get('query')).toBe('bonk');
    const body: { hits: unknown[]; source: { endpoint: string } } =
      await again.json();
    expect(body.hits.length).toBeGreaterThan(0);
    expect(body.source.endpoint).toBe('/onchain/search/pools');
  });

  it('answers 429 past the rate limit without calling CoinGecko', async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json(recorded.data)),
    );
    const env = { CG_API_KEY: 'k', WATCH: fakeKv() };
    const send = (q: string) =>
      handleSearch(
        new Request(`https://x/api/search?q=${q}`, {
          headers: { 'cf-connecting-ip': '5.4.3.2' },
        }),
        env,
        fetchFn,
      );
    for (let i = 0; i < RATE_LIMIT; i += 1)
      expect((await send(`aa${String(i)}`)).status).toBe(200);
    const calls = fetchFn.mock.calls.length;
    expect((await send('zzz')).status).toBe(429);
    expect(fetchFn).toHaveBeenCalledTimes(calls);
  });

  it('rejects a query that is too short or too long without calling CoinGecko', async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const env = { CG_API_KEY: 'k', WATCH: fakeKv() };
    for (const q of ['a', 'x'.repeat(65)]) {
      const response = await handleSearch(ask(q), env, fetchFn);
      expect(response.status).toBe(400);
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('answers 502 when CoinGecko fails', async () => {
    const response = await handleSearch(
      ask('bonk'),
      { CG_API_KEY: 'k', WATCH: fakeKv() },
      () => Promise.resolve(new Response('', { status: 500 })),
    );
    expect(response.status).toBe(502);
  });
});
