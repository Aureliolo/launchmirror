import { describe, expect, it } from 'vitest';
import { fitAxis, toSeries } from '../src/shared/chart';
import { ownFromMirror } from '../src/shared/cohort-align';
import type { Figure } from '../src/shared/evidence';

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

describe('fitAxis', () => {
  it('hugs the data with round ticks inside it', () => {
    const axis = fitAxis(1, 2);
    expect(axis.bottom).toBeGreaterThan(0.9);
    expect(axis.top).toBeLessThan(2.1);
    expect(axis.ticks).toEqual([1, 1.5, 2]);
    expect(axis.ticks.length).toBeGreaterThanOrEqual(3);
    expect(axis.ticks.every((t) => t >= axis.bottom && t <= axis.top)).toBe(
      true,
    );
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
