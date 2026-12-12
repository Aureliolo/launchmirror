import { describe, expect, it, vi } from 'vitest';
import recorded from './fixtures/new_pools.json';
import { handleLaunches, toLaunches } from '../src/worker/launches';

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

describe('launches', () => {
  it('lists pump.fun and PumpSwap pools newest first with the token name and mint', () => {
    const launches = toLaunches(recorded.data);
    expect(launches).toHaveLength(10);
    expect(launches[0]).toMatchObject({
      mint: expect.stringMatching(/pump$/) as string,
      name: expect.any(String) as string,
      dex: 'pump-fun',
    });
    expect(launches.every((l) => typeof l.marketCapUsd === 'number')).toBe(
      true,
    );
    const times = launches.map((l) => l.createdAt ?? '');
    expect(times).toEqual([...times].sort().reverse());
  });

  it('drops a launch whose name or ticker is offensive and still lists ten', () => {
    const bad = ['f', 'u', 'c', 'k'].join('');
    const body = structuredClone(recorded.data);
    const id = body.data[0]?.relationships.base_token.data.id;
    const token = body.included.find((item) => item.id === id);
    if (!token) throw new Error('fixture has no token');
    token.attributes.name = `${bad} it`;
    const clean = toLaunches(recorded.data);
    const launches = toLaunches(body);
    expect(launches.map((l) => l.mint)).not.toContain(clean[0]?.mint);
    expect(launches).toHaveLength(10);
  });

  it('drops pools of other venues', () => {
    const body = structuredClone(recorded.data);
    const first = body.data[0];
    if (first) first.relationships.dex.data.id = 'raydium';
    const mints = toLaunches(body).map((l) => l.mint);
    expect(mints).not.toContain(
      first?.relationships.base_token.data.id.replace('solana_', ''),
    );
  });

  it('calls CoinGecko once for repeated requests within the cache lifetime', async () => {
    const fetchFn = vi.fn(() => Promise.resolve(Response.json(recorded.data)));
    const env = { CG_API_KEY: 'k', WATCH: fakeKv() };
    await handleLaunches(env, fetchFn);
    const again = await handleLaunches(env, fetchFn);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const body: {
      launches: unknown[];
      source: { endpoint: string };
    } = await again.json();
    expect(body.launches).toHaveLength(10);
    expect(body.source.endpoint).toBe('/onchain/networks/solana/new_pools');
  });

  it('answers 502 when CoinGecko fails', async () => {
    const fetchFn = vi.fn(() =>
      Promise.resolve(new Response('{}', { status: 500 })),
    );
    const response = await handleLaunches(
      { CG_API_KEY: 'k', WATCH: fakeKv() },
      fetchFn,
    );
    expect(response.status).toBe(502);
  });
});
