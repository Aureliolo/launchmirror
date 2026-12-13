import { describe, expect, it } from 'vitest';
import { fitAxis, tickLabels } from '../src/shared/chart';
import {
  linearPercentAxis,
  logPercentAxis,
  ratioLog,
  stripMarks,
  type ComparePool,
} from '../src/shared/compare';
import { ruleLevel, seededLabel, showsLine } from '../src/shared/watch-series';

describe('overlay axis', () => {
  it('never runs below -100%', () => {
    for (const [low, high] of [
      [-99.5, 20],
      [-97, 1500],
      [-60, 5],
    ] as const) {
      const lin = linearPercentAxis(low, high);
      expect(lin.lo).toBeGreaterThanOrEqual(-100);
      expect(Math.min(...lin.ticks)).toBeGreaterThanOrEqual(-100);
      const log = logPercentAxis(low, high);
      expect(log.lo).toBeGreaterThanOrEqual(-100);
      expect(Math.min(...log.ticks)).toBeGreaterThanOrEqual(-100);
    }
  });

  it('gives a line 300 times its peers a log scale where the peers keep room', () => {
    const { lo, hi, ticks } = logPercentAxis(-5, 1573);
    expect(ticks).toContain(0);
    expect(ticks.length).toBeLessThanOrEqual(7);
    expect(hi).toBeGreaterThanOrEqual(1573);
    const share = (ratioLog(5) - ratioLog(-5)) / (ratioLog(hi) - ratioLog(lo));
    const linear = 10 / (hi - lo);
    expect(share).toBeGreaterThan(linear * 5);
  });
});

describe('price ticks', () => {
  it('writes every tick with the same decimals', () => {
    const labels = tickLabels([0.0005, 0.001, 0.0015, 0.002], String);
    expect(labels).toEqual(['$0.0005', '$0.0010', '$0.0015', '$0.0020']);
  });

  it('pads subscript prices to the same digits', () => {
    const text: Record<number, string> = {
      9e-6: '$0.0₅9',
      8.5e-6: '$0.0₅85',
      8e-6: '$0.0₅8',
    };
    expect(tickLabels([9e-6, 8.5e-6, 8e-6], (v) => text[v] ?? '')).toEqual([
      '$0.0₅90',
      '$0.0₅85',
      '$0.0₅80',
    ]);
  });

  it('leaves suffixed and subscript prices to the formatter', () => {
    expect(tickLabels([12_000, 24_000], (v) => `f${String(v)}`)).toEqual([
      'f12000',
      'f24000',
    ]);
  });

  it('draws no $0 tick when the data is above zero', () => {
    const { ticks } = fitAxis(0.00007, 0.00177);
    expect(ticks).not.toContain(0);
    expect(fitAxis(-1, 1).ticks).toContain(0);
  });
});

describe('strip marks', () => {
  const pool = (address: string, ours: boolean, liquidity: number | null) =>
    ({
      address,
      name: `${address} / SOL`,
      mint: address,
      createdAt: '2026-12-12T00:00:00Z',
      ours,
      liquidity,
      volume24h: 5000,
      fdv: null,
      transactions24h: 10,
      uniqueTraders24h: 10,
      priceChange24h: 1,
    }) satisfies ComparePool;

  it('keeps a peer on its column colour when an earlier peer has no figure', () => {
    const marks = stripMarks(
      {
        pools: [
          pool('own', true, 100),
          pool('a', false, null),
          pool('b', false, 300),
        ],
        selected: ['a', 'b'],
      },
      'liquidity',
    );
    expect(marks.map((m) => [m.address, m.slot])).toEqual([['b', 2]]);
  });
});

describe('watch chart', () => {
  it('draws points, not a line or area, below five readings', () => {
    expect(showsLine(2)).toBe(false);
    expect(showsLine(4)).toBe(false);
    expect(showsLine(5)).toBe(true);
  });

  it('turns a rule bar amber as the value nears its limit', () => {
    expect(ruleLevel(false, 0.1)).toBe('');
    expect(ruleLevel(false, 0.41)).toBe('warn');
    expect(ruleLevel(false, 1)).toBe('bad');
    expect(ruleLevel(true, 0)).toBe('bad');
  });

  it('names the seeded band, shortened when it is narrow', () => {
    expect(seededLabel(300)).toMatch(/seeded days/i);
    expect(seededLabel(60)).toBe('Seeded');
  });
});
