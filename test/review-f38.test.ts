import { describe, expect, it } from 'vitest';
import { draftFromTemplate, render } from '../src/shared/draft';
import { stripMarks, type ComparePool } from '../src/shared/compare';
import type { Figure } from '../src/shared/evidence';
import { change, fixtureLedger, holderCount, liquidity } from './helpers';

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
  volume24h: traded ? 100 : 0,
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
    expect(marks[0]?.at).toBeCloseTo(1 / 3);
  });
});

describe('a draft with no rank', () => {
  const source = {
    endpoint: '/onchain/pools/megafilter',
    fetchedAt: '2026-12-11T21:33:05.000Z',
  };
  const peers: Figure = {
    id: 'cohort.peers',
    value: 50,
    label: 'peers',
    unit: 'pools',
    source,
  };
  const launched: Figure = {
    id: 'cohort.launched',
    value: 50,
    label: 'launched',
    unit: 'pools',
    source,
  };
  const window = {
    from: '2026-12-07T21:26:10.000Z',
    to: '2026-12-07T21:28:10.000Z',
  };
  const bodyOf = (incomplete: boolean): string => {
    const draft = draftFromTemplate({
      name: 'S',
      launchpad: 'pump-fun',
      mirror: [liquidity, holderCount],
      cohort: [],
      alerts: [change],
      peers,
      launched,
      window,
      ...(incomplete ? { incomplete } : {}),
    });
    const ledger = fixtureLedger();
    ledger.add(peers);
    ledger.add(launched);
    return render(draft, ledger).body;
  };
  it('blames the read, not thin trading, when the read stopped short', () => {
    const body = bodyOf(true);
    expect(body).toContain('too long to read to the end');
    expect(body).not.toContain('Only 50 of the 50');
  });
  it('still blames thin trading when the read was complete', () => {
    expect(bodyOf(false)).toContain('Only 50 of the 50');
  });
});
