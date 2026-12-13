import { describe, expect, it } from 'vitest';
import {
  fitAxis,
  rangeSummary,
  scaleSeries,
  supplyOf,
  toSeries,
} from '../src/shared/chart';
import { ownFromMirror } from '../src/shared/cohort-align';
import type { Figure } from '../src/shared/evidence';

describe('rangeSummary', () => {
  const series = toSeries(
    {
      points: [
        [3600, 10],
        [7200, 12],
      ],
      volumes: [1, 1],
      ohlc: [
        [10, 11, 9],
        [10, 14, 8],
      ],
    },
    7200,
    3600,
  );

  it('reads low and high from the candle wicks, not only the closes', () => {
    const s = rangeSummary(series, 7200, 3600);
    expect([s.low, s.high]).toEqual([8, 14]);
  });

  it('flags a history shorter than the range and gives its real span', () => {
    expect(rangeSummary(series, 604_800, 3600)).toMatchObject({
      short: true,
      spanSeconds: 3600,
    });
    expect(rangeSummary(series, 7200, 3600).short).toBe(false);
  });
});

describe('toSeries', () => {
  const chart = {
    points: [
      [900, 1],
      [1800, 2],
      [2700, 3],
    ] as const,
    volumes: [5, 4, 0],
  };

  it('carries the last price forward to the current candle', () => {
    const s = toSeries(chart, 4000, 900);
    expect(s.points.at(-1)).toEqual([3600, 3]);
    expect(s.real).toBe(3);
    expect(s.volumes.at(-1)).toBe(0);
    expect(s.lastTrade).toBe(2700);
  });

  it('adds nothing when the chart already reaches now', () => {
    const s = toSeries(chart, 2800, 900);
    expect(s.points).toHaveLength(3);
    expect(s.real).toBe(3);
  });

  it('has no last trade when nothing traded', () => {
    expect(toSeries({ points: [[900, 1]] }, 900, 900).lastTrade).toBeNull();
  });
});

describe('market cap view', () => {
  it('takes supply from a value and its price', () => {
    expect(supplyOf(8730, 0.00000873)).toBeCloseTo(1e9, -3);
    expect(supplyOf(undefined, 1)).toBeNull();
    expect(supplyOf(5, 0)).toBeNull();
  });

  it('scales every price and keeps volume and timing', () => {
    const s = toSeries(
      { points: [[900, 2]], volumes: [4], ohlc: [[1, 3, 1]] },
      900,
      900,
    );
    const cap = scaleSeries(s, 10);
    expect(cap.points).toEqual([[900, 20]]);
    expect(cap.ohlc).toEqual([[10, 30, 10]]);
    expect(cap.volumes).toEqual([4]);
    expect(cap.lastTrade).toBe(s.lastTrade);
  });
});

describe('fitAxis', () => {
  it('hugs the data with round ticks inside it', () => {
    const axis = fitAxis(1, 2);
    expect(axis.bottom).toBeGreaterThan(0.9);
    expect(axis.top).toBeLessThan(2.1);
    expect(axis.ticks).toEqual([1, 1.2, 1.4, 1.6, 1.8, 2]);
    expect(axis.ticks.length).toBeGreaterThanOrEqual(3);
    expect(axis.ticks.every((t) => t >= axis.bottom && t <= axis.top)).toBe(
      true,
    );
  });

  it('gives 4 to 6 ticks for ranges from a few percent to many times', () => {
    for (const [low, high] of [
      [8.6e-6, 8.8e-6],
      [0.001, 0.0015],
      [1, 2],
      [3, 3.2],
      [0.5, 90],
      [100, 101.3],
      [12_000, 53_000],
    ] as const) {
      const { ticks } = fitAxis(low, high);
      expect(
        ticks.length,
        `${String(low)} to ${String(high)}`,
      ).toBeGreaterThanOrEqual(4);
      expect(ticks.length).toBeLessThanOrEqual(6);
    }
  });

  it('has a tick at or below the low end of the data', () => {
    for (const [low, high] of [
      [0.00052, 0.0013],
      [1.03, 2],
      [12_300, 53_000],
    ] as const) {
      const { ticks, bottom } = fitAxis(low, high);
      expect(ticks[0], String(low)).toBeLessThanOrEqual(low);
      expect(bottom).toBeLessThanOrEqual(ticks[0] ?? 0);
    }
  });

  it('copes with a flat series', () => {
    const axis = fitAxis(5, 5);
    expect(axis.top).toBeGreaterThan(axis.bottom);
  });
});

describe('ownFromMirror', () => {
  const fig = (id: string, value: number): Figure => ({
    id,
    value,
    label: id,
    unit: 'USD',
    source: { endpoint: '/mirror', fetchedAt: '2026-12-12T00:00:00.000Z' },
  });
  const rank = (id: string, value: number, outOf: number): Figure => ({
    ...fig(id, value),
    unit: 'rank',
    outOf,
  });
  const cohort = {
    owns: {
      'cohort.liquidity.rank': fig('own.liquidity', 1),
      'cohort.transactions24h.rank': fig('own.tx', 1),
      'cohort.other.rank': fig('own.other', 9),
    },
    ranks: [
      rank('cohort.liquidity.rank', 1, 4),
      rank('cohort.transactions24h.rank', 1, 4),
    ],
    peerValues: {
      'cohort.liquidity.rank': [100, 400, 900],
      'cohort.transactions24h.rank': [20, 30, 40],
    },
  };
  const mirror = [
    fig('liquidity_usd', 500),
    fig('buys_24h', 3),
    fig('sells_24h', 4),
  ];

  it('takes our own values from the mirror figures', () => {
    const out = ownFromMirror(cohort, mirror);
    expect(out.owns['cohort.liquidity.rank'].value).toBe(500);
    expect(out.owns['cohort.liquidity.rank'].source.endpoint).toBe('/mirror');
    expect(out.owns['cohort.transactions24h.rank'].value).toBe(7);
    expect(out.owns['cohort.other.rank'].value).toBe(9);
  });

  it('ranks the page value against the peers again', () => {
    const out = ownFromMirror(cohort, mirror);
    expect(out.ranks.map((r) => [r.value, r.outOf])).toEqual([
      [2, 4],
      [4, 4],
    ]);
  });
});
