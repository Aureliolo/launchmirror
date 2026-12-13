import { expect, it } from 'vitest';
import {
  labelPeers,
  stripMarks,
  type ComparePool,
} from '../src/shared/compare';

const pool = (address: string, name: string, ours = false): ComparePool => ({
  address,
  name,
  mint: null,
  createdAt: '2026-12-07T21:27:50.000Z',
  ours,
  liquidity: 1000,
  volume24h: 2000,
  fdv: 5000,
  transactions24h: 10,
  uniqueTraders24h: 4,
  priceChange24h: 1,
});

const own = { name: 'Heartbeat', symbol: 'BEAT' };

it('tells a peer whose ticker is ours apart from ours, whatever the case', () => {
  const data = labelPeers(
    {
      pools: [
        pool('OURS1111', 'BEAT / SOL', true),
        pool('CbZX44qB', 'beat / SOL'),
        pool('Other999', 'ADAM / SOL'),
      ],
    },
    own,
  );
  expect(data.pools.map((p) => p.name)).toEqual([
    'BEAT / SOL',
    'beat (CbZX) / SOL',
    'ADAM / SOL',
  ]);
});

it('tells two peers with one ticker apart and leaves unique ones alone', () => {
  const data = labelPeers(
    {
      pools: [
        pool('OURS1111', 'BEAT / SOL', true),
        pool('AAAA1111', 'HORSE / SOL'),
        pool('BBBB2222', 'Horse / SOL'),
        pool('CCCC3333', 'Fog / SOL'),
      ],
    },
    own,
  );
  expect(data.pools.map((p) => p.name)).toEqual([
    'BEAT / SOL',
    'HORSE (AAAA) / SOL',
    'Horse (BBBB) / SOL',
    'Fog / SOL',
  ]);
});

it('gives the strip marks of a clashing peer a name that differs from ours', () => {
  const data = labelPeers(
    {
      pools: [
        pool('OURS1111', 'BEAT / SOL', true),
        pool('CbZX44qB', 'BEAT / SOL'),
      ],
      selected: ['CbZX44qB'],
    },
    own,
  );
  const [mark] = stripMarks(data, 'fdv');
  expect(mark?.name).toBe('BEAT (CbZX)');
});
