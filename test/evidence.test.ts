import { describe, expect, it } from 'vitest';
import {
  EvidenceLedger,
  type Figure,
  type Profile,
} from '../src/shared/evidence';

const good: Figure = {
  id: 'price',
  value: 1.5,
  label: 'Price',
  unit: 'USD',
  source: {
    endpoint: '/onchain/networks/solana/tokens/x/info',
    fetchedAt: '2026-12-11T10:00:00.000Z',
  },
};

describe('EvidenceLedger', () => {
  it('stores and looks up a sourced figure', () => {
    const ledger = new EvidenceLedger();
    ledger.add(good);
    expect(ledger.get('price')).toEqual(good);
  });

  it('refuses a figure without a source', () => {
    const ledger = new EvidenceLedger();
    const unsourced = { ...good, source: undefined } as unknown as Figure;
    expect(() => {
      ledger.add(unsourced);
    }).toThrow(/no valid source/);
    expect(ledger.get('price')).toBeUndefined();
  });

  it('refuses a source with a host or a bad time', () => {
    const ledger = new EvidenceLedger();
    expect(() => {
      ledger.add({
        ...good,
        source: {
          endpoint: 'https://pro-api.coingecko.com/x',
          fetchedAt: good.source.fetchedAt,
        },
      });
    }).toThrow();
    expect(() => {
      ledger.add({
        ...good,
        source: { endpoint: '/x', fetchedAt: 'yesterday' },
      });
    }).toThrow();
  });
});

describe('Profile', () => {
  it('carries the figures of one launched token', () => {
    const profile: Profile = {
      mint: 'M',
      launchpad: 'pump',
      dex: 'pumpswap',
      pool: 'P',
      figures: [],
    };
    expect(profile.figures).toHaveLength(0);
  });
});
