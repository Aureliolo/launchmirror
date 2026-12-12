import { expect, it, vi } from 'vitest';
import poolFixture from './fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/pool.json';
import { buildCohort } from '../src/worker/cohort';
import { buildCompare } from '../src/worker/compare';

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

const own = poolFixture.data.data as { attributes: { address: string } };
const OWN = own.attributes.address;

const peer = (n: number) => {
  const copy = JSON.parse(JSON.stringify(own)) as {
    attributes: Record<string, unknown>;
  };
  copy.attributes['address'] = 'Peer' + String(n).repeat(40);
  copy.attributes['name'] = 'P' + String(n) + ' / SOL';
  return copy;
};

it('compare agrees with the cohort that three peers are too few', async () => {
  const fetchFn = vi.fn((url: URL) => {
    if (url.pathname.includes('/ohlcv/'))
      return Promise.resolve(new Response('{}', { status: 404 }));
    if (url.pathname.includes('/megafilter'))
      return Promise.resolve(
        Response.json({
          data:
            url.searchParams.get('page') === '1'
              ? [peer(1), peer(2), peer(3)]
              : [],
        }),
      );
    return Promise.resolve(Response.json(poolFixture.data));
  }) as unknown as typeof fetch;
  const clock = () => new Date('2026-12-08T00:00:00Z');
  const env = { CG_API_KEY: 'k', WATCH: fakeKv() };
  const cohort = await buildCohort(env, OWN, fetchFn, clock);
  const compare = await buildCompare(env, OWN, null, fetchFn, clock);
  expect(cohort.status).toBe('too_small');
  expect(compare.status).toBe('too_small');
  expect(compare.selected).toEqual([]);
});
