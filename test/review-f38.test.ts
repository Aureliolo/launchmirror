import { describe, expect, it } from 'vitest';
import { stripMarks, type ComparePool } from '../src/shared/compare';
import type { Figure } from '../src/shared/evidence';
import type { CohortResult } from '../src/web/api';
import { buildUpdate } from '../src/web/update-draft';
import pumpMirror from './web/fixtures/mirror-pump-fun.json';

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

describe('a draft with no rank', () => {
  const source = {
    endpoint: '/onchain/pools/megafilter',
    fetchedAt: '2026-12-11T21:33:05.000Z',
  };
  const count = (id: string, value: number): Figure => ({
    id,
    value,
    label: id,
    unit: 'pools',
    source,
  });
  const lead: Figure = {
    id: 'cohort.liquidity.rank',
    value: 1,
    outOf: 51,
    label: 'Liquidity',
    unit: 'rank',
    source,
  };
  const cohort = (incomplete: boolean): CohortResult => ({
    dex: 'pump-fun',
    window: {
      from: '2026-12-07T21:26:10.000Z',
      to: '2026-12-07T21:28:10.000Z',
    },
    peers: count('cohort.peers', 50),
    launched: count('cohort.launched', 50),
    capped: false,
    incomplete,
    ranks: incomplete ? [] : [lead],
    medians: {},
    status: incomplete ? 'too_small' : 'ranked',
  });
  const bodyOf = (read: CohortResult): string =>
    buildUpdate(pumpMirror, read, []).rendered.body;

  it('claims no rank when the read stopped before our pool', () => {
    expect(bodyOf(cohort(true))).not.toMatch(/rank|Only \d|#\d/i);
  });
  it('still claims the rank when the read reached our pool', () => {
    expect(bodyOf(cohort(false))).toContain('We rank');
  });
});
