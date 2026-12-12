// Local UI preview only: run with `wrangler dev -c dev/wrangler.mock.jsonc`. Never deployed.
// It runs the real mirror and watch handlers against the recorded test fixtures.
import { buildCohort } from '../src/worker/cohort';
import { activityRows, type ActivityRow } from '../src/shared/activity';
import { handleMirror } from '../src/worker/mirror';
import { handleReword } from '../src/worker/reword';
import { handleWatch } from '../src/worker/watch';
import pumpHolders from '../test/fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/holders_chart.json';
import pumpInfo from '../test/fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/info.json';
import pumpPools from '../test/fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/pools.json';
import pumpTop from '../test/fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/top_holders.json';
import pumpMega from '../test/fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/megafilter.json';
import pumpPool from '../test/fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/pool.json';
import dbcInfo from '../test/fixtures/2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/info.json';
import dbcMega from '../test/fixtures/2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/megafilter.json';
import dbcPool from '../test/fixtures/2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/pool.json';
import dbcPools from '../test/fixtures/2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/pools.json';
import dbcTop from '../test/fixtures/2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/top_holders.json';

const FIXTURES: Record<string, { data: unknown }> = {
  'D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/info': pumpInfo,
  'D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/pools': pumpPools,
  'D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/top_holders': pumpTop,
  'D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/holders_chart': pumpHolders,
  '2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/info': dbcInfo,
  '2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/pools': dbcPools,
  '2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/top_holders': dbcTop,
};

const fixtureFetch = ((input: URL | string) => {
  const parts = new URL(input).pathname.split('/');
  const found = FIXTURES[`${parts.at(-2) ?? ''}/${parts.at(-1) ?? ''}`];
  return Promise.resolve(
    found ? Response.json(found.data) : new Response('{}', { status: 404 }),
  );
}) as typeof fetch;

interface Recording {
  times: string[];
  calls: { search: string; data: unknown }[];
}

/** Replays the recorded megafilter replies by query, with the clock readings of the recording. */
function cohortReplay(pool: { data: unknown }, recording: Recording) {
  let reads = 0;
  const clock = () =>
    new Date(
      recording.times[Math.min(reads++, recording.times.length - 1)] ?? '',
    );
  const fetchFn = ((input: URL | string) => {
    const url = new URL(input);
    const call = recording.calls.find((c) => c.search === url.search);
    return Promise.resolve(
      Response.json(
        url.pathname.includes('/megafilter') ? call?.data : pool.data,
      ),
    );
  }) as typeof fetch;
  return { clock, fetchFn };
}

const COHORTS: Record<
  string,
  { pool: { data: unknown }; recording: Recording }
> = {
  '8tSLThUbsT56ipHzu2DfUStqas3GH1yvfNtzUb5U6cfy': {
    pool: pumpPool,
    recording: pumpMega,
  },
  '2CTdi27HQwdxvjrMGJfBb6ma8CJi68xuHHu6xGzuYBAj': {
    pool: dbcPool,
    recording: dbcMega,
  },
};

const MOCK_MINTS = [
  'D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump',
  '2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY',
] as const;

function mockActivity(): ActivityRow[] {
  const hour = 3_600_000;
  return MOCK_MINTS.flatMap((mint, i) =>
    [0, 1, 2].flatMap((ago) => {
      const at = new Date(Date.now() - (ago * 2 + i) * hour).toISOString();
      return activityRows(mint, at, []);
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
    if (pathname === '/api/activity')
      return Response.json({ rows: mockActivity() });
    if (pathname === '/api/cohort') {
      const pool = new URL(request.url).searchParams.get('pool') ?? '';
      const replay = COHORTS[pool];
      if (!replay)
        return Response.json({ error: 'pool not found' }, { status: 404 });
      const { clock, fetchFn } = cohortReplay(replay.pool, replay.recording);
      return Response.json(await buildCohort(env, pool, fetchFn, clock));
    }
    return (
      (await handleWatch(request, env, fixtureFetch)) ??
      Response.json({ error: 'not found' }, { status: 404 })
    );
  },
};
