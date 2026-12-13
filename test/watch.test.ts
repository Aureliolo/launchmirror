/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Alert, Snapshot } from '../src/shared/watch-diff';
import { diffSnapshots } from '../src/shared/watch-diff';
import { handleActivity } from '../src/worker/activity';
import { handleWatch, MAX_WATCHED, runAll } from '../src/worker/watch';
import { fetchSeed, fetchSnapshot } from '../src/worker/watch-snapshot';

const PUMP = 'D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump';
const DBC = '2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY';

function fixture(mint: string, name: string): unknown {
  const raw = JSON.parse(
    readFileSync(`test/fixtures/${mint}/${name}.json`, 'utf8'),
  ) as { data: unknown };
  return raw.data;
}

function fixtureFetch(
  overrides: Record<string, (body: unknown) => unknown> = {},
): { fetchFn: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const fetchFn = ((input: URL) => {
    const url = new URL(input);
    calls.push(url.pathname);
    const [, mint, name] =
      /tokens\/([^/]+)\/(pools|info|top_holders|holders_chart)$/.exec(
        url.pathname,
      ) ?? [];
    if (!mint || !name)
      return Promise.resolve(new Response('', { status: 404 }));
    const body = fixture(mint, name);
    const patch = overrides[name];
    return Promise.resolve(Response.json(patch ? patch(body) : body));
  }) as typeof fetch;
  return { fetchFn, calls };
}

function fakeKv(): KVNamespace {
  const store = new Map<string, string>();
  return {
    get: (key: string) =>
      Promise.resolve(store.get(key) ?? null).then((v) =>
        v === null ? null : (JSON.parse(v) as unknown),
      ),
    put: (key: string, value: string) => {
      store.set(key, value);
      return Promise.resolve();
    },
    list: () => Promise.reject(new Error('KV list quota is too small to use')),
  } as unknown as KVNamespace;
}

async function jsonOf(response: Response | null | undefined): Promise<unknown> {
  return response ? await response.json() : undefined;
}

const makeEnv = (): { CG_API_KEY: string; WATCH: KVNamespace } => ({
  CG_API_KEY: 'test-key',
  WATCH: fakeKv(),
});

const post = (path: string, body?: unknown): Request =>
  new Request(`https://x${path}`, {
    method: 'POST',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

describe('fetchSnapshot', () => {
  it('leaves an implausible pool out of the totals and takes the main pool by volume, as the header does', async () => {
    const add = (body: unknown) => {
      const pools = structuredClone(body) as {
        data: { attributes: Record<string, unknown> }[];
      };
      const first = pools.data[0];
      if (!first) throw new Error('fixture has no pool');
      const odd = structuredClone(first);
      Object.assign(odd.attributes, {
        address: 'InflatedPool',
        reserve_in_usd: '900000000',
        volume_usd: { h24: '99' },
        transactions: { h24: { buys: 1, sells: 0 } },
      });
      pools.data.unshift(odd);
      return pools;
    };
    const base = await fetchSnapshot(
      { CG_API_KEY: 'k' },
      PUMP,
      fixtureFetch().fetchFn,
    );
    const spoofed = await fetchSnapshot(
      { CG_API_KEY: 'k' },
      PUMP,
      fixtureFetch({ pools: add }).fetchFn,
    );
    expect(spoofed.liquidityUsd).toBe(base.liquidityUsd);
    expect(spoofed.volume24hUsd).toBe(base.volume24hUsd);
    expect(spoofed.fdvUsd).toBe(base.fdvUsd);
  });

  it('reads liquidity, volume, fdv, holders and top 10 from the fixtures', async () => {
    const { fetchFn } = fixtureFetch();
    const snapshot = await fetchSnapshot({ CG_API_KEY: 'k' }, PUMP, fetchFn);
    expect(snapshot.liquidityUsd).toBeCloseTo(
      5258.8754 + 0.000000420335038858241,
    );
    expect(snapshot.volume24hUsd).toBeCloseTo(2490.8269424486);
    expect(snapshot.fdvUsd).toBeCloseTo(8716.2340166996);
    expect(snapshot.holders).toBe(41);
    expect(snapshot.top).toHaveLength(10);
    expect(snapshot.top[0]).toEqual({
      address: '8tSLThUbsT56ipHzu2DfUStqas3GH1yvfNtzUb5U6cfy',
      share: 55.7155,
      label: 'LP',
    });
    expect(snapshot.top[1]?.label).toBeNull();
    expect(snapshot.sources.topHolders.endpoint).toBe(
      `/onchain/networks/solana/tokens/${PUMP}/top_holders`,
    );
    expect(snapshot.sources.info.page).toBe(
      'https://www.geckoterminal.com/solana/pools/8tSLThUbsT56ipHzu2DfUStqas3GH1yvfNtzUb5U6cfy',
    );
  });

  it('works for the second launchpad fixture', async () => {
    const { fetchFn } = fixtureFetch();
    const snapshot = await fetchSnapshot({ CG_API_KEY: 'k' }, DBC, fetchFn);
    expect(snapshot.liquidityUsd).toBeCloseTo(9943.2073);
    expect(snapshot.top).toHaveLength(10);
  });
});

describe('fetchSeed', () => {
  it('turns the holders chart into sourced seeded figures', async () => {
    const { fetchFn } = fixtureFetch();
    const seed = await fetchSeed({ CG_API_KEY: 'k' }, PUMP, fetchFn);
    expect(seed).toHaveLength(5);
    expect(seed[0]?.day).toBe('2026-12-07');
    expect(seed[0]?.seeded).toBe(true);
    expect(seed[0]?.holders).toMatchObject({ value: 160, unit: 'holders' });
    expect(seed[0]?.holders.label).toContain('seeded');
    expect(seed[0]?.holders.source.endpoint).toContain('/holders_chart');
    expect(seed[0]?.holders.source.page).toBe(
      `https://www.geckoterminal.com/solana/tokens/${PUMP}`,
    );
  });
});

describe('POST /api/watch', () => {
  it('rejects bad mints', async () => {
    const env = makeEnv();
    const { fetchFn } = fixtureFetch();
    for (const mint of [
      'short',
      'O'.repeat(40),
      'A'.repeat(45),
      5,
      undefined,
    ]) {
      const response = await handleWatch(
        post('/api/watch', { mint }),
        env,
        fetchFn,
      );
      expect(response?.status).toBe(400);
    }
    const bad = await handleWatch(
      new Request('https://x/api/watch', { method: 'POST', body: 'nope' }),
      env,
      fetchFn,
    );
    expect(bad?.status).toBe(400);
  });

  it('adds once, seeds history, and is idempotent', async () => {
    const env = makeEnv();
    const { fetchFn, calls } = fixtureFetch();
    const first = await handleWatch(
      post('/api/watch', { mint: PUMP }),
      env,
      fetchFn,
    );
    expect(first?.status).toBe(201);
    expect(await first?.json()).toMatchObject({ added: true, seeded: 5 });
    const again = await handleWatch(
      post('/api/watch', { mint: PUMP }),
      env,
      fetchFn,
    );
    expect(await again?.json()).toMatchObject({ added: false });
    expect(calls).toHaveLength(2);
    expect(await env.WATCH.get(`meta:${PUMP}`, 'json')).toMatchObject({
      name: 'Sailor',
      symbol: 'Sailor',
      image: expect.stringMatching(/^https:/) as string,
    });

    const read = await handleWatch(
      new Request(`https://x/api/watch?mint=${PUMP}`),
      env,
      fetchFn,
    );
    const body = (await jsonOf(read)) as {
      seeded: unknown[];
      snapshots: unknown[];
    };
    expect(body.seeded).toHaveLength(5);
    expect(body.snapshots).toEqual([]);
  });

  it('keeps the day the mint was added and returns it on every read', async () => {
    const env = makeEnv();
    const { fetchFn } = fixtureFetch();
    const before = Date.now();
    await handleWatch(post('/api/watch', { mint: PUMP }), env, fetchFn);
    const read = await handleWatch(
      new Request(`https://x/api/watch?mint=${PUMP}`),
      env,
      fetchFn,
    );
    const { since } = (await jsonOf(read)) as { since: string };
    expect(Date.parse(since)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(since)).toBeLessThanOrEqual(Date.now());
  });

  it('reads a mint watched before the date was kept without one', async () => {
    const env = makeEnv();
    await env.WATCH.put('list', JSON.stringify([PUMP]));
    const read = await handleWatch(
      new Request(`https://x/api/watch?mint=${PUMP}`),
      env,
    );
    expect(await jsonOf(read)).not.toHaveProperty('since');
  });

  it('caps the list at 300 mints', async () => {
    const env = makeEnv();
    const { fetchFn } = fixtureFetch();
    await env.WATCH.put(
      'list',
      JSON.stringify(
        Array.from({ length: MAX_WATCHED }, (_, i) =>
          String(i).padStart(32, '1'),
        ),
      ),
    );
    const response = await handleWatch(
      post('/api/watch', { mint: PUMP }),
      env,
      fetchFn,
    );
    expect(response?.status).toBe(409);
  });

  it('returns null for other paths and a plain null, not a 404, for unwatched reads', async () => {
    const env = makeEnv();
    expect(
      await handleWatch(new Request('https://x/api/other'), env),
    ).toBeNull();
    const response = await handleWatch(
      new Request(`https://x/api/watch?mint=${PUMP}`),
      env,
    );
    expect(response?.status).toBe(200);
    expect(await response?.json()).toBeNull();
  });
});

describe('daily run and live run', () => {
  it('snapshots every watched mint and keeps going when one fails', async () => {
    const env = makeEnv();
    await env.WATCH.put('list', JSON.stringify([PUMP, 'B'.repeat(40), DBC]));
    const { fetchFn } = fixtureFetch();
    const result = await runAll(env, fetchFn);
    expect(result).toEqual({ ok: 2, failed: ['B'.repeat(40)] });
    expect(
      await env.WATCH.get(
        `snap:${PUMP}:${new Date().toISOString().slice(0, 10)}`,
      ),
    ).not.toBeNull();
  });

  it('shows a live diff and rate limits to once per hour per mint', async () => {
    const env = makeEnv();
    await handleWatch(
      post('/api/watch', { mint: PUMP }),
      env,
      fixtureFetch().fetchFn,
    );
    await runAll(env, fixtureFetch().fetchFn);

    const drained = fixtureFetch({
      pools: (body) => {
        const copy = structuredClone(body) as {
          data: { attributes: { reserve_in_usd: string } }[];
        };
        for (const pool of copy.data) pool.attributes.reserve_in_usd = '10';
        return copy;
      },
    });
    const run = await handleWatch(
      post(`/api/watch/run?mint=${PUMP}`),
      env,
      drained.fetchFn,
    );
    expect(run?.status).toBe(200);
    const { snapshot, alerts } = (await jsonOf(run)) as {
      snapshot: Snapshot;
      alerts: Alert[];
    };
    expect(snapshot.liquidityUsd).toBe(20);
    expect(alerts.map((a) => a.kind)).toEqual(['liquidity-down']);
    expect(alerts[0]?.after.source.endpoint).toContain('/pools');
    const activity = (await jsonOf(await handleActivity(env))) as {
      rows: { mint: string }[];
    };
    expect(activity.rows.some((row) => row.mint === PUMP)).toBe(true);

    const again = await handleWatch(
      post(`/api/watch/run?mint=${PUMP}`),
      env,
      drained.fetchFn,
    );
    expect(again?.status).toBe(429);
    const limited = (await jsonOf(again)) as {
      error: string;
      lastCheckedAt: string;
    };
    expect(limited.error).toBe('Check now runs at most once an hour per token');
    expect(Date.now() - Date.parse(limited.lastCheckedAt)).toBeLessThan(60_000);

    const read = await handleWatch(
      new Request(`https://x/api/watch?mint=${PUMP}`),
      env,
    );
    const body = (await jsonOf(read)) as { alerts: Alert[] };
    expect(body.alerts.map((a) => a.kind)).toEqual(['liquidity-down']);
  });

  it('refuses a live run for an unwatched mint', async () => {
    const response = await handleWatch(
      post(`/api/watch/run?mint=${PUMP}`),
      makeEnv(),
    );
    expect(response?.status).toBe(404);
  });
});

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const distinctMint = (i: number): string =>
  `${'A'.repeat(30)}${ALPHA[Math.floor(i / ALPHA.length)] ?? 'A'}${ALPHA[i % ALPHA.length] ?? 'A'}`;

describe('review fixes', () => {
  const shift = (address: string, delta: number) => (body: unknown) => {
    const copy = structuredClone(body) as {
      data: {
        attributes: { holders: { address: string; percentage: string }[] };
      };
    };
    for (const holder of copy.data.attributes.holders)
      if (holder.address === address)
        holder.percentage = String(Number(holder.percentage) + delta);
    return copy;
  };
  const LP = '8tSLThUbsT56ipHzu2DfUStqas3GH1yvfNtzUb5U6cfy';

  it('does not alert when the labelled pool gains share', async () => {
    const env = { CG_API_KEY: 'k' };
    const before = await fetchSnapshot(env, PUMP, fixtureFetch().fetchFn);
    const after = await fetchSnapshot(
      env,
      PUMP,
      fixtureFetch({ top_holders: shift(LP, 6) }).fetchFn,
    );
    expect(diffSnapshots(before, after)).toEqual([]);
  });

  it('runs 300 mints at 50 subrequests or fewer per run and covers all in 24 runs', async () => {
    const env = makeEnv();
    const mints = Array.from({ length: MAX_WATCHED }, (_, i) =>
      distinctMint(i),
    );
    await env.WATCH.put('list', JSON.stringify(mints));
    const { fetchFn } = fixtureFetch();
    let calls = 0;
    const counting = ((input: URL) => {
      calls += 1;
      return fetchFn(
        new URL(input.toString().replace(/tokens\/[^/]+/, `tokens/${PUMP}`)),
      );
    }) as typeof fetch;
    let done = 0;
    for (let run = 0; run < 24; run += 1) {
      calls = 0;
      done += (await runAll(env, counting)).ok;
      expect(calls).toBeLessThanOrEqual(50);
    }
    expect(done).toBe(MAX_WATCHED);
  });

  it('answers 404 or 502 instead of crashing when CoinGecko fails', async () => {
    const env = makeEnv();
    const notFound = (() =>
      Promise.resolve(new Response('', { status: 404 }))) as typeof fetch;
    const broken = (() =>
      Promise.resolve(new Response('', { status: 500 }))) as typeof fetch;
    expect(
      (await handleWatch(post('/api/watch', { mint: PUMP }), env, notFound))
        ?.status,
    ).toBe(404);
    expect(
      (await handleWatch(post('/api/watch', { mint: PUMP }), env, broken))
        ?.status,
    ).toBe(502);
    await handleWatch(
      post('/api/watch', { mint: PUMP }),
      env,
      fixtureFetch().fetchFn,
    );
    const run = await handleWatch(
      post(`/api/watch/run?mint=${PUMP}`),
      env,
      broken,
    );
    expect(run?.status).toBe(502);
    const retry = await handleWatch(
      post(`/api/watch/run?mint=${PUMP}`),
      env,
      fixtureFetch().fetchFn,
    );
    expect(retry?.status).toBe(200);
  });

  it('caps live runs across all mints per hour', async () => {
    const env = makeEnv();
    const mints = Array.from({ length: 21 }, (_, i) => distinctMint(i));
    await env.WATCH.put('list', JSON.stringify(mints));
    const { fetchFn } = fixtureFetch();
    const any = ((input: URL) =>
      fetchFn(
        new URL(input.toString().replace(/tokens\/[^/]+/, `tokens/${PUMP}`)),
      )) as typeof fetch;
    const statuses: number[] = [];
    for (const mint of mints) {
      const response = await handleWatch(
        post(`/api/watch/run?mint=${mint}`),
        env,
        any,
      );
      statuses.push(response?.status ?? 0);
    }
    expect(statuses.filter((s) => s === 200)).toHaveLength(20);
    expect(statuses.at(-1)).toBe(429);
  });
});
