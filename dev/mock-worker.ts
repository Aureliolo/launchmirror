// Local UI preview only: run with `wrangler dev -c dev/wrangler.mock.jsonc`. Never deployed.
// It runs the real mirror and watch handlers against the recorded test fixtures.
import { handleMirror } from '../src/worker/mirror';
import { handleWatch } from '../src/worker/watch';
import pumpHolders from '../test/fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/holders_chart.json';
import pumpInfo from '../test/fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/info.json';
import pumpPools from '../test/fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/pools.json';
import pumpTop from '../test/fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/top_holders.json';
import dbcInfo from '../test/fixtures/2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/info.json';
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
    found
      ? Response.json(found.data)
      : new Response('{}', { status: 404 }),
  );
}) as typeof fetch;

export default {
  async fetch(request: Request, env: { CG_API_KEY: string; WATCH: KVNamespace }) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/mirror')
      return handleMirror(request, env, fixtureFetch);
    if (pathname === '/api/cohort')
      return Response.json({ error: 'no cohort in the preview' }, { status: 502 });
    return (
      (await handleWatch(request, env, fixtureFetch)) ??
      Response.json({ error: 'not found' }, { status: 404 })
    );
  },
};
