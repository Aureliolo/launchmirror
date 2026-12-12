import { describe, expect, it } from 'vitest';
import { stripMarks, type ComparePool } from '../src/shared/compare';

const pool = (
  address: string,
  liq: number,
  traded: boolean,
  ours = false,
): ComparePool => ({
  address,
  name: `${address} / SOL`,
  mint: null,
  createdAt: '2026-12-07T21:27:00.000Z',
  ours,
  liquidity: liq,
  volume24h: traded ? 5000 : 0,
  fdv: 1e6,
  transactions24h: traded ? 5 : 0,
  uniqueTraders24h: traded ? 3 : 0,
  priceChange24h: 0,
});

describe('strip marks', () => {
  it('place peers among the pools that traded, not the idle ones', () => {
    const pools = [
      pool('own', 5000, true, true),
      pool('a', 9000, true),
      pool('b', 1000, true),
      pool('c', 800, true),
      ...Array.from({ length: 6 }, (_, i) =>
        pool(`idle${String(i)}`, 6000 + i, false),
      ),
    ];
    const marks = stripMarks({ pools, selected: ['b'] }, 'liquidity');
    const [lo, hi] = [Math.log10(800), Math.log10(9000)];
    expect(marks[0]?.at).toBeCloseTo((3 - lo) / (hi - lo));
  });
});
