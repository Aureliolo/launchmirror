// Local UI preview only: run with `wrangler dev -c dev/wrangler.mock.jsonc`. Never deployed.
// It runs the real mirror and watch handlers against the recorded test fixtures.
import { buildCohort } from '../src/worker/cohort';
import { buildCompare } from '../src/worker/compare';
import { activityRows, type ActivityRow } from '../src/shared/activity';
import {
  diffSnapshots,
  type Alert,
  type Snapshot,
} from '../src/shared/watch-diff';
import { handleChart, handleMirror } from '../src/worker/mirror';
import { handleLaunches } from '../src/worker/launches';
import { handleSearch } from '../src/worker/search';
import { handleHolderTrend, handleTrades } from '../src/worker/panels';
import { handleReword } from '../src/worker/reword';
import { handleWatch } from '../src/worker/watch';
import { fetchSnapshot, type SeededPoint } from '../src/worker/watch-snapshot';
import newPools from '../test/fixtures/new_pools.json';
import searchPools from '../test/fixtures/search_pools.json';
import { tradedRecording } from '../test/traded';
import heartbeatHolders from '../test/fixtures/3yEaiiDXzAsvSkEpoksMH6UPMhoMym1bwDTfqyd4pump/holders_chart.json';
import heartbeatInfo from '../test/fixtures/3yEaiiDXzAsvSkEpoksMH6UPMhoMym1bwDTfqyd4pump/info.json';
import heartbeatPools from '../test/fixtures/3yEaiiDXzAsvSkEpoksMH6UPMhoMym1bwDTfqyd4pump/pools.json';
import heartbeatTrades from '../test/fixtures/3yEaiiDXzAsvSkEpoksMH6UPMhoMym1bwDTfqyd4pump/trades.json';
import heartbeatTop from '../test/fixtures/3yEaiiDXzAsvSkEpoksMH6UPMhoMym1bwDTfqyd4pump/top_holders.json';
import heartbeatMega from '../test/fixtures/3yEaiiDXzAsvSkEpoksMH6UPMhoMym1bwDTfqyd4pump/megafilter.json';
import heartbeatPool from '../test/fixtures/3yEaiiDXzAsvSkEpoksMH6UPMhoMym1bwDTfqyd4pump/pool.json';
import dbcInfo from '../test/fixtures/2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/info.json';
import dbcMega from '../test/fixtures/2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/megafilter.json';
import dbcPool from '../test/fixtures/2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/pool.json';
import dbcPools from '../test/fixtures/2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/pools.json';
import dbcTop from '../test/fixtures/2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/top_holders.json';

const EXAMPLE_MINT = '3yEaiiDXzAsvSkEpoksMH6UPMhoMym1bwDTfqyd4pump';
const HEARTBEAT_POOL = 'EPkvEGjiavXW1qEMkuktppg7rQciBjAo1JR63HnwFByN';
/** The pool with the most 24h volume, so the page picks it as the main pool. */
const HEARTBEAT_MAIN_POOL = '12y22NrWKkEM7evms59xr8VFcBoLu1aqspmtv77DQXv2';
const TWO_STRANGERS_MINT = '7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump';

/** Gives a recorded token the name and mint of a home example, so the preview never shows the fixture's own. */
const rename = <T>(fixture: T, swaps: [string, string][]): T =>
  JSON.parse(
    swaps.reduce(
      (text, [from, to]) => text.replaceAll(from, to),
      JSON.stringify(fixture),
    ),
  ) as T;
const twoStrangers = <T>(fixture: T) =>
  rename(fixture, [
    ['Kosmo the Corgi', 'TwoStrangers'],
    ['KOSMO', 'TWOSTRANGERS'],
    ['2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY', TWO_STRANGERS_MINT],
  ]);
const FIXTURES: Record<string, { data: unknown }> = {
  [`${EXAMPLE_MINT}/info`]: heartbeatInfo,
  [`${EXAMPLE_MINT}/pools`]: heartbeatPools,
  [`${EXAMPLE_MINT}/top_holders`]: heartbeatTop,
  [`${EXAMPLE_MINT}/holders_chart`]: heartbeatHolders,
  [`${HEARTBEAT_POOL}/trades`]: heartbeatTrades,
  [`${HEARTBEAT_MAIN_POOL}/trades`]: heartbeatTrades,
  // No recorded trades for this pool, so the Trades tab shows its empty state.
  '2CTdi27HQwdxvjrMGJfBb6ma8CJi68xuHHu6xGzuYBAj/trades': { data: { data: [] } },
  '2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/info': dbcInfo,
  '2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/pools': dbcPools,
  '2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/top_holders': dbcTop,
  'solana/new_pools': newPools,
  'search/pools': searchPools,
};

FIXTURES[`${TWO_STRANGERS_MINT}/holders_chart`] = {
  ...heartbeatHolders,
  data: {
    ...heartbeatHolders.data,
    data: {
      ...heartbeatHolders.data.data,
      attributes: {
        token_holders_list: [2000, 2100, 2238].map((count, i) => [
          `2026-12-0${String(i + 1)}T00:00:00.000Z`,
          count,
        ]),
      },
    },
  },
};
for (const part of ['info', 'pools', 'top_holders'])
  FIXTURES[`${TWO_STRANGERS_MINT}/${part}`] = twoStrangers(
    FIXTURES[`2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/${part}`] ?? {
      data: {},
    },
  );

/** A seeded random walk, newest candle first like CoinGecko, so charts have something to draw. */
function mockCandles(url: URL): unknown {
  const parts = url.pathname.split('/');
  const step =
    (parts.at(-1) === 'hour' ? 3600 : 60) *
    Number(url.searchParams.get('aggregate') ?? 1);
  const limit = Number(url.searchParams.get('limit') ?? 100);
  const latest = Math.floor(Date.now() / 1000 / step) * step;
  let seed = [...(parts.at(-2) ?? '')].reduce(
    (a, c) => (a * 31 + c.charCodeAt(0)) >>> 0,
    7,
  );
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  let price = 8.7e-6;
  const list = Array.from({ length: limit }, (_, i) => {
    const open = price;
    price *= 1 + (random() - 0.47) * 0.06;
    const spread = 1 + random() * 0.03;
    const volume = random() < 0.2 ? 0 : random() ** 3 * 900;
    return [
      latest - (limit - 1 - i) * step,
      open,
      Math.max(open, price) * spread,
      Math.min(open, price) / spread,
      price,
      volume,
    ];
  });
  return { data: { attributes: { ohlcv_list: list.reverse() } } };
}

const fixtureFetch = ((input: URL | string) => {
  const url = new URL(input);
  if (url.pathname.includes('/ohlcv/'))
    return Promise.resolve(Response.json(mockCandles(url)));
  const parts = url.pathname.split('/');
  const found = FIXTURES[`${parts.at(-2) ?? ''}/${parts.at(-1) ?? ''}`];
  return Promise.resolve(
    found ? Response.json(found.data) : new Response('{}', { status: 404 }),
  );
}) as typeof fetch;

interface Recording {
  times: string[];
  calls: { search: string; data: unknown }[];
}

/** Most pools of the Meteora recording never traded. The preview gives them a volume from their liquidity so the scatter has something to draw. */
function withVolume(data: unknown): unknown {
  const rows = (data as { data?: unknown }).data;
  if (!Array.isArray(rows) || !url_isPools(rows)) return data;
  return {
    data: rows.map((row: Pool, i) => {
      const volume = Number(row.attributes.volume_usd.h24);
      return volume > 0
        ? row
        : {
            ...row,
            attributes: {
              ...row.attributes,
              volume_usd: {
                h24: String(
                  Number(row.attributes.reserve_in_usd) * ((i % 7) + 0.3) * 0.4,
                ),
              },
            },
          };
    }),
  };
}
interface Pool {
  attributes: { reserve_in_usd: string; volume_usd: { h24: string } };
}
const url_isPools = (rows: unknown[]): rows is Pool[] =>
  rows.every((r) => typeof (r as Pool).attributes?.volume_usd === 'object');

/** A repeatable 24h walk per pool, so the overlay has lines to draw offline. */
function syntheticChart(path: string) {
  let seed = [...path].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
  const next = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const start = Math.floor(Date.now() / 900_000) * 900;
  let close = 0.001;
  const list = Array.from({ length: 96 }, (_, i) => {
    close *= 1 + (next() - 0.47) * 0.08;
    return [start - (95 - i) * 900, close, close, close, close, 100];
  });
  return { data: { attributes: { ohlcv_list: list.reverse() } } };
}

/** Replays the recorded megafilter replies by query, with the clock readings of the recording. */
function cohortReplay(
  pool: { data: unknown },
  recording: Recording,
  synthetic: boolean,
) {
  let reads = 0;
  const clock = () =>
    new Date(
      recording.times[Math.min(reads++, recording.times.length - 1)] ?? '',
    );
  const fetchFn = ((input: URL | string) => {
    const url = new URL(input);
    if (url.pathname.includes('/ohlcv/'))
      return Promise.resolve(Response.json(syntheticChart(url.pathname)));
    const page = url.searchParams.get('page');
    const call =
      recording.calls.find((c) => c.search === url.search) ??
      recording.calls.find(
        (c) => new URLSearchParams(c.search).get('page') === page,
      );
    const data = url.pathname.includes('/megafilter')
      ? (call?.data ?? { data: [] })
      : pool.data;
    return Promise.resolve(Response.json(synthetic ? withVolume(data) : data));
  }) as typeof fetch;
  return { clock, fetchFn };
}

/** The pool the page picks as main, from the recorded pools list, so its own cohort is PumpSwap's. */
const heartbeatMainPool = heartbeatPools.data.data.find(
  (pool) => pool.attributes.address === HEARTBEAT_MAIN_POOL,
);

const COHORTS: Record<
  string,
  { pool: { data: unknown }; recording: Recording; synthetic: boolean }
> = {
  [HEARTBEAT_POOL]: {
    pool: heartbeatPool,
    recording: heartbeatMega as never,
    synthetic: false,
  },
  [HEARTBEAT_MAIN_POOL]: {
    pool: { data: { data: heartbeatMainPool } },
    recording: tradedRecording(
      rename(heartbeatMega, [['"meteora"', '"pumpswap"']]) as never,
    ),
    synthetic: true,
  },
  '2CTdi27HQwdxvjrMGJfBb6ma8CJi68xuHHu6xGzuYBAj': {
    pool: dbcPool,
    recording: tradedRecording(dbcMega as never),
    synthetic: true,
  },
};

const MOCK_TOKENS: Record<string, { name: string; image?: string }> = {
  [EXAMPLE_MINT]: {
    name: 'Heartbeat',
    image: heartbeatInfo.data.data.attributes.image_url,
  },
  '2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY': { name: 'Kosmo the Corgi' },
};

const MOCK_MINTS = [
  EXAMPLE_MINT,
  '2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY',
] as const;

const MOCK_ALERT: Alert = {
  kind: 'liquidity-down',
  before: {
    id: 'liquidity.before',
    value: 2,
    label: 'Liquidity',
    unit: 'USD',
    source: { endpoint: '', fetchedAt: '' },
  },
  after: {
    id: 'liquidity.after',
    value: 1,
    label: 'Liquidity',
    unit: 'USD',
    source: { endpoint: '', fetchedAt: '' },
  },
};

const DAY = 86_400_000;
/** Minutes past 00:00 UTC at which each mock daily run finished, so the times look like real runs. */
const RUN_MINUTES = [4, 11, 7, 19, 2, 14, 9, 6, 16, 3];

const stampAt = (source: Snapshot['sources']['info'], at: Date) => ({
  ...source,
  fetchedAt: at.toISOString(),
});

interface MockWatch {
  readonly mint: string;
  readonly created: string;
  /** Daily runs after the seeded days, at most. */
  readonly runs: number;
  /** Seeded days to keep, newest ones, placed just before the first run. Null keeps the days since creation. */
  readonly seededDays: number | null;
}

const MOCK_WATCHES: readonly MockWatch[] = [
  {
    mint: EXAMPLE_MINT,
    created: heartbeatPool.data.data.attributes.pool_created_at,
    runs: 10,
    seededDays: null,
  },
  // Like the live TwoStrangers: three seeded days, then several daily runs.
  {
    mint: TWO_STRANGERS_MINT,
    created: dbcPool.data.data.attributes.pool_created_at,
    runs: 5,
    seededDays: 3,
  },
];

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Snapshots from the pool's creation day to today, with a liquidity drop three days after it. */
async function seedMockWatch(
  env: { CG_API_KEY: string; WATCH: KVNamespace },
  watch: MockWatch,
): Promise<void> {
  const { mint } = watch;
  await handleWatch(
    new Request('https://mock.invalid/api/watch', {
      method: 'POST',
      body: JSON.stringify({ mint }),
    }),
    env,
    fixtureFetch,
  );
  const created = new Date(watch.created);
  const base = await fetchSnapshot(env, mint, fixtureFetch);
  const first = Date.UTC(
    created.getUTCFullYear(),
    created.getUTCMonth(),
    created.getUTCDate(),
  );
  const today = Math.floor(Date.now() / DAY) * DAY;
  const days = Math.min(Math.floor((today - first) / DAY), watch.runs - 1);
  const seed = await env.WATCH.get<SeededPoint[]>(`seed:${mint}`, 'json');
  if (seed !== null)
    await env.WATCH.put(
      `seed:${mint}`,
      JSON.stringify(
        watch.seededDays === null
          ? seed.filter((point) => point.day >= isoDay(first))
          : seed.slice(-watch.seededDays).map((point, i, kept) => ({
              ...point,
              day: isoDay(today - (days + kept.length - i) * DAY),
            })),
      ),
    );
  let previous: Snapshot | null = null;
  for (let i = 0; i <= days; i += 1) {
    const midnight = today - (days - i) * DAY;
    const at = new Date(
      i === 0 && midnight === first
        ? created.getTime() + 35 * 60_000
        : midnight + (RUN_MINUTES[i % RUN_MINUTES.length] ?? 5) * 60_000,
    );
    const day = at.toISOString().slice(0, 10);
    const snapshot: Snapshot = {
      ...base,
      day,
      holders: Math.round(base.holders * (0.9 + i * 0.012)),
      liquidityUsd: base.liquidityUsd * (i < 3 ? 1 + i * 0.02 : 0.62),
      top: base.top.map((holder, rank) => ({
        ...holder,
        share: holder.share + (rank === 0 ? i * 0.7 : 0),
      })),
      sources: {
        pools: stampAt(base.sources.pools, at),
        info: stampAt(base.sources.info, at),
        topHolders: stampAt(base.sources.topHolders, at),
      },
    };
    await env.WATCH.put(`snap:${mint}:${day}`, JSON.stringify(snapshot));
    const alerts = previous ? diffSnapshots(previous, snapshot) : [];
    if (alerts.length > 0)
      await env.WATCH.put(`alerts:${mint}:${day}`, JSON.stringify(alerts));
    previous = snapshot;
  }
}

async function seedMockWatches(env: {
  CG_API_KEY: string;
  WATCH: KVNamespace;
}): Promise<void> {
  if ((await env.WATCH.get('list')) !== null) return;
  for (const watch of MOCK_WATCHES) await seedMockWatch(env, watch);
}

function mockActivity(): ActivityRow[] {
  const hour = 3_600_000;
  return MOCK_MINTS.flatMap((mint, i) =>
    [0, 1, 2].flatMap((ago) => {
      const at = new Date(Date.now() - (ago * 2 + i) * hour).toISOString();
      return activityRows(
        mint,
        at,
        ago === 0 && i === 0 ? [MOCK_ALERT] : [],
        MOCK_TOKENS[mint],
      );
    }),
  ).slice(0, 5);
}

export default {
  async fetch(
    request: Request,
    env: { CG_API_KEY: string; WATCH: KVNamespace },
  ) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/reword')
      return handleReword(request, {
        ...env,
        AI: {
          run: (_model, input) =>
            Promise.resolve({
              response: (input as { messages: { content: string }[] })
                .messages[1]?.content,
            }),
        },
      });
    if (pathname === '/api/mirror')
      return handleMirror(request, env, fixtureFetch);
    if (pathname === '/api/chart')
      return handleChart(request, env, fixtureFetch);
    if (pathname === '/api/trades')
      return handleTrades(request, env, fixtureFetch);
    if (pathname === '/api/holders-trend')
      return handleHolderTrend(request, env, fixtureFetch);
    if (pathname === '/api/launches') return handleLaunches(env, fixtureFetch);
    if (pathname === '/api/search')
      return handleSearch(request, env, fixtureFetch);
    if (pathname === '/api/activity')
      return Response.json({ rows: mockActivity() });
    if (pathname === '/api/cohort') {
      const pool = new URL(request.url).searchParams.get('pool') ?? '';
      const replay = COHORTS[pool];
      if (!replay)
        return Response.json({ error: 'pool not found' }, { status: 404 });
      const { clock, fetchFn } = cohortReplay(
        replay.pool,
        replay.recording,
        replay.synthetic,
      );
      return Response.json(await buildCohort(env, pool, fetchFn, clock));
    }
    if (pathname === '/api/compare') {
      const params = new URL(request.url).searchParams;
      const pool = params.get('pool') ?? '';
      const replay = COHORTS[pool];
      if (!replay)
        return Response.json({ error: 'pool not found' }, { status: 404 });
      const { clock, fetchFn } = cohortReplay(
        replay.pool,
        replay.recording,
        replay.synthetic,
      );
      const peers = params.get('peers');
      return Response.json(
        await buildCompare(
          env,
          pool,
          peers === null ? null : peers.split(',').filter(Boolean),
          fetchFn,
          clock,
        ),
      );
    }
    if (pathname === '/api/watch' && request.method === 'GET')
      await seedMockWatches(env);
    return (
      (await handleWatch(request, env, fixtureFetch)) ??
      Response.json({ error: 'not found' }, { status: 404 })
    );
  },
};
