/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_LIMIT,
  mergeActivity,
  type ActivityRow,
} from '../src/shared/activity';
import { fetchSnapshot } from '../src/worker/watch-snapshot';
import { handleActivity } from '../src/worker/activity';
import worker from '../src/worker/index';
import { runAll } from '../src/worker/watch';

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

describe('the activity log', () => {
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
