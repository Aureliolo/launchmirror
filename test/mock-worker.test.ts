import { describe, expect, it } from 'vitest';
import mock from '../dev/mock-worker';

const kv = (): KVNamespace => {
  const store = new Map<string, string>();
  return {
    get: (key: string, type?: string) => {
      const value = store.get(key) ?? null;
      return Promise.resolve(
        value !== null && type === 'json'
          ? (JSON.parse(value) as unknown)
          : value,
      );
    },
    put: (key: string, value: string) => {
      store.set(key, value);
      return Promise.resolve();
    },
  } as unknown as KVNamespace;
};

const HEARTBEAT = '3yEaiiDXzAsvSkEpoksMH6UPMhoMym1bwDTfqyd4pump';

describe('the mock worker', () => {
  it('ranks the recorded Heartbeat against live peers and offers them side by side', async () => {
    const env = { CG_API_KEY: 'k', WATCH: kv() };
    interface Reply {
      name?: string;
      mainPool?: { address: string };
      ranks?: { outOf: number }[];
      pools?: { ours: boolean; address?: string }[];
    }
    const get = async (path: string): Promise<Reply> => {
      const response = await mock.fetch(
        new Request(`https://mock.invalid${path}`),
        env,
      );
      return response.json<Reply>();
    };
    const mirror = await get(`/api/mirror?mint=${HEARTBEAT}`);
    const pool = mirror.mainPool?.address ?? '';
    expect(mirror.name).toBe('Heartbeat');
    expect(pool).toBe('12y22NrWKkEM7evms59xr8VFcBoLu1aqspmtv77DQXv2');
    const cohort = await get(`/api/cohort?pool=${pool}`);
    expect(cohort.ranks?.length).toBeGreaterThan(0);
    expect(cohort.ranks?.[0]?.outOf).toBeGreaterThan(3);
    const compare = await get(`/api/compare?pool=${pool}`);
    expect(compare.pools?.filter((p) => !p.ours).length).toBeGreaterThan(3);
    expect(compare.pools?.find((p) => p.ours)?.address).toBe(pool);
    expect(JSON.stringify(cohort)).toMatch(/PumpSwap/);
    expect(JSON.stringify(cohort)).not.toMatch(/Meteora/);
  });

  it('ranks Heartbeat against a field as full as the live one', async () => {
    const response = await mock.fetch(
      new Request(
        'https://mock.invalid/api/cohort?pool=12y22NrWKkEM7evms59xr8VFcBoLu1aqspmtv77DQXv2',
      ),
      { CG_API_KEY: 'k', WATCH: kv() },
    );
    const cohort = await response.json<{
      thin?: boolean;
      ranks: { outOf: number }[];
    }>();
    expect(cohort.thin).not.toBe(true);
    expect(cohort.ranks[0]?.outOf).toBeGreaterThanOrEqual(20);
  });

  it('watches TwoStrangers with seeded days and several daily snapshots', async () => {
    const response = await mock.fetch(
      new Request(
        'https://mock.invalid/api/watch?mint=7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump',
      ),
      { CG_API_KEY: 'k', WATCH: kv() },
    );
    const watch = await response.json<{
      seeded: { day: string }[];
      snapshots: { day: string }[];
    }>();
    expect(watch.seeded).toHaveLength(3);
    expect(watch.snapshots.length).toBeGreaterThanOrEqual(4);
    const first = watch.snapshots[0]?.day ?? '';
    expect(watch.seeded.every((point) => point.day < first)).toBe(true);
  });

  it('answers the Trades tab of the DBC token with an empty list', async () => {
    const response = await mock.fetch(
      new Request(
        'https://mock.invalid/api/trades?mint=2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY&pool=2CTdi27HQwdxvjrMGJfBb6ma8CJi68xuHHu6xGzuYBAj',
      ),
      { CG_API_KEY: 'k', WATCH: kv() },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ trades: [] });
  });
});
