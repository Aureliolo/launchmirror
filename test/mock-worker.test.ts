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

describe('the mock worker', () => {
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
