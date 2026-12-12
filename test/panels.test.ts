import { describe, expect, it, vi } from 'vitest';
import {
  handleHolderTrend,
  handleTrades,
  parseTrades,
} from '../src/worker/panels';
import trades from './fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/trades.json';
import holdersChart from './fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/holders_chart.json';

const PUMP = 'D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump';
const POOL = '8tSLThUbsT56ipHzu2DfUStqas3GH1yvfNtzUb5U6cfy';

function kvStub(): KVNamespace {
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
}

const env = () => ({ CG_API_KEY: 'k', WATCH: kvStub() });
const request = (path: string, params: Record<string, string>) =>
  new Request(
    `https://x.test${path}?${new URLSearchParams(params).toString()}`,
  );

describe('parseTrades', () => {
  const list = parseTrades(trades, PUMP, 'page');

  it('reads side from the direction the token moved, newest first', () => {
    expect(list.trades.length).toBeGreaterThan(0);
    const [first] = list.trades;
    expect(first).toMatchObject({
      time: '2026-12-11T23:33:07Z',
      side: 'sell',
      wallet: 'EHZrLMpP9qQpKrRhrfmwjEj8FETFBarSA7CouXCXAQgM',
      tokens: 1188929.199093,
    });
    expect(first?.usd).toBeCloseTo(10.38, 2);
    expect(first?.priceUsd).toBeCloseTo(0.00000873, 8);
    const times = list.trades.map((t) => Date.parse(t.time));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(list.trades.some((t) => t.side === 'buy')).toBe(true);
  });

  it('takes the token amount and price from the side the token is on', () => {
    const buy = list.trades.find((t) => t.side === 'buy');
    const raw = trades.data.data.find(
      (row) => row.attributes.tx_hash === buy?.tx,
    );
    expect(buy?.tokens).toBe(Number(raw?.attributes.to_token_amount));
  });

  it('keeps at most 50 trades and skips rows without a wallet', () => {
    const row = trades.data.data[0];
    const many = {
      ...trades,
      data: {
        data: [
          ...Array.from({ length: 60 }, () => row),
          { attributes: { block_timestamp: row?.attributes.block_timestamp } },
        ],
      },
    };
    expect(parseTrades(many, PUMP, 'page').trades).toHaveLength(50);
  });
});

describe('handleTrades', () => {
  it('rejects a bad pool and fetches once for repeat views', async () => {
    const e = env();
    const bad = await handleTrades(
      request('/api/trades', { mint: PUMP, pool: 'x' }),
      e,
    );
    expect(bad.status).toBe(400);
    const fetchFn = vi.fn(() => Promise.resolve(Response.json(trades.data)));
    const call = () =>
      handleTrades(
        request('/api/trades', { mint: PUMP, pool: POOL }),
        e,
        fetchFn,
      );
    const body = await (await call()).json<{ trades: unknown[] }>();
    await call();
    expect(body.trades.length).toBeGreaterThan(0);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(String((fetchFn.mock.calls[0] as unknown[])[0])).toContain(
      `/pools/${POOL}/trades`,
    );
  });

  it('answers 502 when CoinGecko fails', async () => {
    const fetchFn = vi.fn(() =>
      Promise.resolve(new Response('{}', { status: 500 })),
    );
    const response = await handleTrades(
      request('/api/trades', { mint: PUMP, pool: POOL }),
      env(),
      fetchFn,
    );
    expect(response.status).toBe(502);
  });
});

describe('handleHolderTrend', () => {
  it('returns the 30-day holder counts by day', async () => {
    const fetchFn = vi.fn(() =>
      Promise.resolve(Response.json(holdersChart.data)),
    );
    const response = await handleHolderTrend(
      request('/api/holders-trend', { mint: PUMP }),
      env(),
      fetchFn,
    );
    const body = await response.json<{
      points: [string, number][];
      source: { endpoint: string };
    }>();
    expect(body.points.length).toBeGreaterThan(1);
    expect(body.points[0]?.[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(body.source.endpoint).toMatch(/holders_chart$/);
    expect(String((fetchFn.mock.calls[0] as unknown[])[0])).toContain(
      'days=30',
    );
  });

  it('returns null when there is too little history', async () => {
    const fetchFn = vi.fn(() =>
      Promise.resolve(
        Response.json({
          data: {
            attributes: { token_holders_list: [['2026-12-01T00:00:00Z', 3]] },
          },
        }),
      ),
    );
    const response = await handleHolderTrend(
      request('/api/holders-trend', { mint: PUMP }),
      env(),
      fetchFn,
    );
    expect(await response.json()).toBeNull();
  });
});
