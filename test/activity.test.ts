/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACTIVITY_LIMIT,
  groupRuns,
  mergeActivity,
  type ActivityRow,
} from '../src/shared/activity';
import { fetchSnapshot } from '../src/worker/watch-snapshot';
import { handleActivity } from '../src/worker/activity';
import worker from '../src/worker/index';
import { runAll } from '../src/worker/watch';
import { EXAMPLE_MINTS } from '../src/shared/examples';
import { withStored } from '../src/shared/activity';

const PUMP = 'D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump';
const DBC = '2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY';

function fixtureFetch(): typeof fetch {
  return ((input: URL) => {
    const [, mint, name] =
      /tokens\/([^/]+)\/(pools|info|top_holders)$/.exec(
        new URL(input).pathname,
      ) ?? [];
    if (!mint || !name)
      return Promise.resolve(new Response('', { status: 404 }));
    const raw = JSON.parse(
      readFileSync(`test/fixtures/${mint}/${name}.json`, 'utf8'),
    ) as { data: unknown };
    return Promise.resolve(Response.json(raw.data));
  }) as typeof fetch;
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

const makeEnv = () => ({
  CG_API_KEY: 'k',
  WATCH: fakeKv(),
  AI: { run: () => Promise.reject(new Error('not used')) },
});

async function rows(env: ReturnType<typeof makeEnv>): Promise<ActivityRow[]> {
  const response = await worker.fetch(
    new Request('https://x/api/activity'),
    env,
  );
  return (await response.json<{ rows: ActivityRow[] }>()).rows;
}

const BAD = ['f', 'u', 'c', 'k'].join('');

describe('the activity log', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fixtureFetch());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is empty before any run', async () => {
    expect(await rows(makeEnv())).toEqual([]);
  });

  it('records one snapshot row per watched mint, newest first, without listing keys', async () => {
    const env = makeEnv();
    await env.WATCH.put('list', JSON.stringify([PUMP, DBC]));
    await runAll(env, fixtureFetch());
    const log = await rows(env);
    expect(log.map((row) => [row.mint, row.text])).toEqual([
      [DBC, 'Snapshot taken'],
      [PUMP, 'Snapshot taken'],
    ]);
    expect(Number.isNaN(Date.parse(log[0]?.at ?? ''))).toBe(false);
  });

  it('stores the token name and logo with each row, and no logo when it has none', async () => {
    const env = makeEnv();
    await env.WATCH.put('list', JSON.stringify([PUMP, DBC]));
    await runAll(env, fixtureFetch());
    const [dbc, pump] = await rows(env);
    expect(pump?.name).toBe('Sailor');
    expect(pump?.image).toMatch(/^https:\/\/assets\.geckoterminal\.com\//);
    expect(dbc?.name).toBe('Kosmo the Corgi');
    expect(dbc).not.toHaveProperty('image');
  });

  it('records the alert text a run raised', async () => {
    const env = makeEnv();
    await env.WATCH.put('list', JSON.stringify([PUMP]));
    const real = await fetchSnapshot(env, PUMP, fixtureFetch());
    const yesterday = new Date(Date.now() - 86_400_000)
      .toISOString()
      .slice(0, 10);
    await env.WATCH.put(
      `snap:${PUMP}:${yesterday}`,
      JSON.stringify({
        ...real,
        day: yesterday,
        liquidityUsd: real.liquidityUsd * 10,
      }),
    );
    await runAll(env, fixtureFetch());
    expect((await rows(env)).map((row) => row.text)).toEqual([
      'Liquidity fell',
      'Snapshot taken',
    ]);
  });

  it('keeps a failed mint out of the log', async () => {
    const env = makeEnv();
    await env.WATCH.put('list', JSON.stringify(['B'.repeat(40)]));
    await runAll(env, fixtureFetch());
    expect(await rows(env)).toEqual([]);
  });

  it('rebuilds the runs and alerts of watched tokens from the watch store', async () => {
    const env = makeEnv();
    await env.WATCH.put('list', JSON.stringify([PUMP]));
    const real = await fetchSnapshot(env, PUMP, fixtureFetch());
    const day = new Date().toISOString().slice(0, 10);
    const at = new Date().toISOString();
    const stamp = { ...real.sources.info, fetchedAt: at };
    await env.WATCH.put(
      `snap:${PUMP}:${day}`,
      JSON.stringify({
        ...real,
        day,
        sources: { ...real.sources, info: stamp },
      }),
    );
    await env.WATCH.put(
      `alerts:${PUMP}:${day}`,
      JSON.stringify([
        {
          kind: 'holders-down',
          before: {
            ...stamp,
            id: 'a',
            value: 2,
            label: 'Holders',
            unit: 'count',
          },
          after: {
            ...stamp,
            id: 'b',
            value: 1,
            label: 'Holders',
            unit: 'count',
          },
        },
      ]),
    );
    const log = await rows(env);
    expect(log.map((row) => [row.mint, row.at, row.text, row.name])).toEqual([
      [PUMP, at, 'Holders fell', 'Sailor'],
      [PUMP, at, 'Snapshot taken', 'Sailor'],
    ]);
  });

  it('lists a run once when both the log and the store have it', async () => {
    const env = makeEnv();
    await env.WATCH.put('list', JSON.stringify([PUMP]));
    await runAll(env, fixtureFetch());
    expect(await rows(env)).toHaveLength(1);
  });

  it('labels a token from its snapshot, with no CoinGecko call on a home load', async () => {
    const env = makeEnv();
    await env.WATCH.put('list', JSON.stringify([PUMP]));
    await runAll(env, fixtureFetch());
    const calls = vi.fn(() => Promise.reject(new Error('rate limited')));
    vi.stubGlobal('fetch', calls);
    const [first] = await rows(env);
    expect(first).toMatchObject({ name: 'Sailor', symbol: 'Sailor' });
    expect(calls).not.toHaveBeenCalled();
  });

  it('answers at once, with no call, for a token that has no kept label while CoinGecko fails', async () => {
    const env = makeEnv();
    await env.WATCH.put('list', JSON.stringify([PUMP]));
    await runAll(env, fixtureFetch());
    await env.WATCH.put(`meta:${PUMP}`, 'null');
    const calls = vi.fn(() =>
      Promise.resolve(new Response('', { status: 429 })),
    );
    vi.stubGlobal('fetch', calls);
    const [row] = await rows(env);
    expect(row).toMatchObject({ mint: PUMP, name: 'Sailor' });
    await rows(env);
    expect(calls).not.toHaveBeenCalled();
  });

  it('labels a row from its snapshot name when the label is offensive', async () => {
    const env = makeEnv();
    await env.WATCH.put('list', JSON.stringify([PUMP]));
    await runAll(env, fixtureFetch());
    await env.WATCH.put(
      `meta:${PUMP}`,
      JSON.stringify({ name: 'ok', symbol: BAD }),
    );
    const [row] = await rows(env);
    expect(row).toEqual({ at: row?.at, mint: PUMP, text: 'Snapshot taken' });
  });

  it('shows a token whose name is offensive by its short mint only', async () => {
    const env = makeEnv();
    await env.WATCH.put('list', JSON.stringify([PUMP]));
    await runAll(env, fixtureFetch());
    await env.WATCH.put(
      `meta:${PUMP}`,
      JSON.stringify({
        name: `${BAD} it`,
        symbol: 'X',
        image: 'https://i.test/a.png',
      }),
    );
    const [row] = await rows(env);
    expect(row).toEqual({ at: row?.at, mint: PUMP, text: 'Snapshot taken' });
  });

  it('keeps the two example tokens in the log however many others are watched', async () => {
    const env = makeEnv();
    const others = Array.from(
      { length: 6 },
      (_, i) => `${String(i)}${'K'.repeat(40)}`,
    );
    await env.WATCH.put('list', JSON.stringify([...EXAMPLE_MINTS, ...others]));
    const real = await fetchSnapshot(env, PUMP, fixtureFetch());
    const day = new Date().toISOString().slice(0, 10);
    const put = (mint: string, minute: number) =>
      env.WATCH.put(
        `snap:${mint}:${day}`,
        JSON.stringify({
          ...real,
          day,
          sources: {
            ...real.sources,
            info: {
              ...real.sources.info,
              fetchedAt: `${day}T00:${String(minute).padStart(2, '0')}:00.000Z`,
            },
          },
        }),
      );
    await Promise.all([
      ...EXAMPLE_MINTS.map((mint, i) => put(mint, i)),
      ...others.map((mint, i) => put(mint, 10 + i)),
    ]);
    const log = await rows(env);
    const mints = log.map((row) => row.mint);
    expect(mints).toEqual(expect.arrayContaining([...EXAMPLE_MINTS]));
    expect(mints.filter((m) => !EXAMPLE_MINTS.some((e) => e === m))).toEqual(
      others.slice(-3).toReversed(),
    );
  });

  it('serves the log through the activity handler', async () => {
    const env = makeEnv();
    expect(await (await handleActivity(env)).json()).toEqual({ rows: [] });
  });
});

describe('mergeActivity', () => {
  it('keeps the newest rows and at most the limit', () => {
    const row = (n: number): ActivityRow => ({
      at: new Date(n * 1000).toISOString(),
      mint: PUMP,
      text: String(n),
    });
    const old = Array.from({ length: ACTIVITY_LIMIT }, (_, i) => row(10 - i));
    const merged = mergeActivity(old, [row(11), row(12)]);
    expect(merged).toHaveLength(ACTIVITY_LIMIT);
    expect(merged.slice(0, 3).map((r) => r.text)).toEqual(['12', '11', '10']);
  });
});

describe('withStored', () => {
  it('keeps the newest row of each pinned token when busier tokens fill the log', () => {
    const row = (mint: string, n: number): ActivityRow => ({
      at: new Date(n * 1000).toISOString(),
      mint,
      text: 'Snapshot taken',
    });
    const busy = Array.from({ length: ACTIVITY_LIMIT }, (_, i) =>
      row(DBC, 100 + i),
    );
    const log = withStored(busy, [row(PUMP, 1)], [PUMP]);
    expect(log).toHaveLength(ACTIVITY_LIMIT);
    expect(log.map((r) => r.mint)).toContain(PUMP);
    expect(log[0]?.mint).toBe(DBC);
    expect(withStored(busy, [row(PUMP, 1)]).map((r) => r.mint)).not.toContain(
      PUMP,
    );
  });
});

describe('groupRuns', () => {
  const at = (s: string) => `2026-12-13T00:00:${s}.000Z`;
  const row = (when: string, mint: string, text = 'Snapshot taken') => ({
    at: when,
    mint,
    text,
  });

  it('puts the snapshots of one run on one line and keeps each alert on its own', () => {
    const entries = groupRuns([
      row(at('25'), 'a'),
      row(at('24'), 'b'),
      row(at('23'), 'b', 'Holders fell'),
      row(at('22'), 'c'),
    ]);
    expect(entries.map((e) => e.rows.map((r) => r.text))).toEqual([
      ['Snapshot taken', 'Snapshot taken', 'Snapshot taken'],
      ['Holders fell'],
    ]);
    expect(entries[0]?.at).toBe(at('25'));
    expect(entries[0]?.rows.map((r) => r.mint)).toEqual(['a', 'b', 'c']);
  });

  it('keeps snapshots of different days on different lines', () => {
    const entries = groupRuns([
      row(at('25'), 'a'),
      row('2026-12-12T00:00:25.000Z', 'a'),
    ]);
    expect(entries).toHaveLength(2);
  });
});
