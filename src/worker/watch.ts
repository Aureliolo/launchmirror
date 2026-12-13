import type { Alert, Snapshot } from '../shared/watch-diff';
import { diffSnapshots } from '../shared/watch-diff';
import { activityRows, type ActivityRow } from '../shared/activity';
import { EXAMPLE_MINTS } from '../shared/examples';
import { recordActivity } from './activity';
import { CoinGeckoError } from './coingecko';
import type { Env } from './index';
import { storeMeta, storeSnapshotMeta } from './labels';
import { fetchSeed, fetchSnapshot, type SeededPoint } from './watch-snapshot';

export const MAX_WATCHED = 300;
const KEEP_SECONDS = 30 * 24 * 3600;
const RUN_COOLDOWN_SECONDS = 3600;
const HISTORY_DAYS = 30;
const RUN_NOW_PER_HOUR = 20;
// Workers Free allows 50 subrequests per invocation. One mint costs 3, or 6 after a 429 retry.
const SUBREQUEST_LIMIT = 50;
const MINT_COST_WORST = 6;
const CURSOR_KEY = 'cursor';
const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const LIST_KEY = 'list';
const snapKey = (mint: string, day: string): string => `snap:${mint}:${day}`;
const alertsKey = (mint: string, day: string): string =>
  `alerts:${mint}:${day}`;
const seedKey = (mint: string): string => `seed:${mint}`;
const sinceKey = (mint: string): string => `since:${mint}`;

type WatchEnv = Pick<Env, 'CG_API_KEY' | 'WATCH'>;

async function readList(env: WatchEnv): Promise<string[]> {
  return (await env.WATCH.get<string[]>(LIST_KEY, 'json')) ?? [];
}

const today = (): string => new Date().toISOString().slice(0, 10);

// KV list calls have a tiny free quota, so history is read by key for known days.
function recentDays(): string[] {
  const now = Date.now();
  return Array.from({ length: HISTORY_DAYS }, (_, i) =>
    new Date(now - (HISTORY_DAYS - 1 - i) * 86_400_000)
      .toISOString()
      .slice(0, 10),
  );
}

async function latestSnapshot(
  env: WatchEnv,
  mint: string,
): Promise<Snapshot | null> {
  const found = await Promise.all(
    recentDays().map((day) =>
      env.WATCH.get<Snapshot>(snapKey(mint, day), 'json'),
    ),
  );
  return found.findLast((snapshot) => snapshot !== null) ?? null;
}

export async function snapshotMint(
  env: WatchEnv,
  mint: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ snapshot: Snapshot; alerts: Alert[] }> {
  const [previous, snapshot] = await Promise.all([
    latestSnapshot(env, mint),
    fetchSnapshot(env, mint, fetchFn),
  ]);
  const alerts = previous ? diffSnapshots(previous, snapshot) : [];
  const stored = alerts.length
    ? [
        ...((await env.WATCH.get<Alert[]>(
          alertsKey(mint, snapshot.day),
          'json',
        )) ?? []),
        ...alerts,
      ]
    : null;
  await env.WATCH.put(snapKey(mint, snapshot.day), JSON.stringify(snapshot), {
    expirationTtl: KEEP_SECONDS,
  });
  await storeSnapshotMeta(env, mint, snapshot);
  if (stored)
    await env.WATCH.put(alertsKey(mint, snapshot.day), JSON.stringify(stored), {
      expirationTtl: KEEP_SECONDS,
    });
  return { snapshot, alerts };
}

/**
 * One hourly slice of the daily snapshot. It stops before the subrequest limit,
 * skips mints already done today and resumes from a cursor, so every mint gets one
 * snapshot a day however long the list is.
 */
export async function runAll(
  env: WatchEnv,
  fetchFn: typeof fetch = fetch,
): Promise<{ ok: number; failed: string[] }> {
  const failed: string[] = [];
  const activity: ActivityRow[] = [];
  let ok = 0;
  let used = 0;
  const counted = ((...args: Parameters<typeof fetch>) => {
    used += 1;
    return fetchFn(...args);
  }) as typeof fetch;
  const list = await readList(env);
  const start =
    ((await env.WATCH.get<number>(CURSOR_KEY, 'json')) ?? 0) %
    (list.length || 1);
  let visited = 0;
  for (; visited < list.length; visited += 1) {
    if (used + MINT_COST_WORST > SUBREQUEST_LIMIT) break;
    const mint = list[(start + visited) % list.length];
    if (mint === undefined) break;
    if ((await env.WATCH.get(snapKey(mint, today()))) !== null) continue;
    try {
      const { alerts, snapshot } = await snapshotMint(env, mint, counted);
      activity.push(
        ...activityRows(mint, new Date().toISOString(), alerts, snapshot),
      );
      ok += 1;
    } catch {
      failed.push(mint);
    }
  }
  await recordActivity(env, activity);
  if (list.length > 0)
    await env.WATCH.put(
      CURSOR_KEY,
      JSON.stringify((start + visited) % list.length),
    );
  return { ok, failed };
}

const HOME_MINTS = 3;
const HOME_DAYS = 3;

/** The latest runs and alerts of the two examples and the newest other watched tokens, read from the keys the token watch panel reads. */
export async function storedActivity(env: WatchEnv): Promise<ActivityRow[]> {
  const list = await readList(env);
  const mints = [
    ...EXAMPLE_MINTS.filter((mint) => list.includes(mint)),
    ...list
      .filter((mint) => !EXAMPLE_MINTS.some((m) => m === mint))
      .slice(-HOME_MINTS),
  ];
  const days = recentDays().slice(-HOME_DAYS);
  const runs = await Promise.all(
    mints.flatMap((mint) =>
      days.map(async (day) => {
        const [snapshot, alerts] = await Promise.all([
          env.WATCH.get<Snapshot>(snapKey(mint, day), 'json'),
          env.WATCH.get<Alert[]>(alertsKey(mint, day), 'json'),
        ]);
        return snapshot === null
          ? []
          : activityRows(
              mint,
              snapshot.sources.info.fetchedAt,
              alerts ?? [],
              snapshot,
            ).toReversed();
      }),
    ),
  );
  return runs.flat();
}

const error = (message: string, status: number): Response =>
  Response.json({ error: message }, { status });

function upstreamError(cause: unknown): Response {
  return cause instanceof CoinGeckoError && cause.status === 404
    ? error('token not found on CoinGecko', 404)
    : error('CoinGecko request failed', 502);
}

async function addMint(
  env: WatchEnv,
  mint: string,
  fetchFn: typeof fetch,
): Promise<Response> {
  const list = await readList(env);
  if (list.includes(mint)) return Response.json({ mint, added: false });
  if (list.length >= MAX_WATCHED) return error('watch list is full', 409);
  let seed: Awaited<ReturnType<typeof fetchSeed>>;
  try {
    seed = await fetchSeed(env, mint, fetchFn);
  } catch (cause) {
    return upstreamError(cause);
  }
  await env.WATCH.put(seedKey(mint), JSON.stringify(seed));
  await env.WATCH.put(sinceKey(mint), JSON.stringify(new Date().toISOString()));
  await storeMeta(env, mint, fetchFn);
  await env.WATCH.put(LIST_KEY, JSON.stringify([...list, mint]));
  return Response.json(
    { mint, added: true, seeded: seed.length },
    { status: 201 },
  );
}

/** An unwatched mint answers null, not 404, so the browser logs no failed request on every token page. */
async function readMint(env: WatchEnv, mint: string): Promise<Response> {
  if (!(await readList(env)).includes(mint)) return Response.json(null);
  const days = recentDays();
  const [snapshots, alertsByDay] = await Promise.all([
    Promise.all(
      days.map((day) => env.WATCH.get<Snapshot>(snapKey(mint, day), 'json')),
    ),
    Promise.all(
      days.map((day) => env.WATCH.get<Alert[]>(alertsKey(mint, day), 'json')),
    ),
  ]);
  const alerts = alertsByDay.flatMap((day) => day ?? []);
  const since = await env.WATCH.get<string>(sinceKey(mint), 'json');
  return Response.json({
    mint,
    ...(since === null ? {} : { since }),
    seeded: (await env.WATCH.get<SeededPoint[]>(seedKey(mint), 'json')) ?? [],
    snapshots: snapshots.filter((snapshot) => snapshot !== null),
    alerts,
  });
}

async function runNow(
  env: WatchEnv,
  mint: string,
  fetchFn: typeof fetch,
): Promise<Response> {
  if (!(await readList(env)).includes(mint)) return error('not watched', 404);
  const limitKey = `limit:${mint}`;
  const lastRun = await env.WATCH.get<string>(limitKey, 'json');
  if (lastRun !== null)
    return Response.json(
      {
        error: 'Check now runs at most once an hour per token',
        lastCheckedAt: Number.isNaN(Date.parse(lastRun)) ? undefined : lastRun,
      },
      { status: 429 },
    );
  const budgetKey = `budget:${new Date().toISOString().slice(0, 13)}`;
  const spent = (await env.WATCH.get<number>(budgetKey, 'json')) ?? 0;
  if (spent >= RUN_NOW_PER_HOUR)
    return error('live runs are busy, try again later', 429);
  let result: Awaited<ReturnType<typeof snapshotMint>>;
  try {
    result = await snapshotMint(env, mint, fetchFn);
  } catch (cause) {
    return upstreamError(cause);
  }
  await recordActivity(
    env,
    activityRows(
      mint,
      new Date().toISOString(),
      result.alerts,
      result.snapshot,
    ),
  );
  await env.WATCH.put(limitKey, JSON.stringify(new Date().toISOString()), {
    expirationTtl: RUN_COOLDOWN_SECONDS,
  });
  await env.WATCH.put(budgetKey, JSON.stringify(spent + 1), {
    expirationTtl: RUN_COOLDOWN_SECONDS,
  });
  return Response.json(result);
}

/** Returns null for paths this module does not own. */
export async function handleWatch(
  request: Request,
  env: WatchEnv,
  fetchFn: typeof fetch = fetch,
): Promise<Response | null> {
  const url = new URL(request.url);
  const run = url.pathname === '/api/watch/run';
  if (!run && url.pathname !== '/api/watch') return null;

  if (request.method === 'POST' && !run) {
    const body: unknown = await request.json().catch(() => null);
    const mint =
      typeof body === 'object' && body !== null && 'mint' in body
        ? body.mint
        : undefined;
    if (typeof mint !== 'string' || !MINT.test(mint))
      return error('mint must be base58, 32 to 44 characters', 400);
    return addMint(env, mint, fetchFn);
  }
  const mint = url.searchParams.get('mint') ?? '';
  const wanted =
    (request.method === 'GET' && !run) || (request.method === 'POST' && run);
  if (!wanted) return error('method not allowed', 405);
  if (!MINT.test(mint))
    return error('mint must be base58, 32 to 44 characters', 400);
  return run ? runNow(env, mint, fetchFn) : readMint(env, mint);
}
