import { describe, expect, it } from 'vitest';
import seeded from './web/fixtures/seeded-pump-fun.json';
import {
  diffSnapshots,
  measure,
  replayHolders,
  type Snapshot,
} from '../src/shared/watch-diff';

const source = { endpoint: '/x', fetchedAt: '2026-12-11T00:00:00.000Z' };
const base: Snapshot = {
  day: '2026-12-10',
  liquidityUsd: 1000,
  volume24hUsd: 500,
  fdvUsd: 9000,
  holders: 100,
  top: [{ address: 'A', share: 10 }],
  sources: { pools: source, info: source, topHolders: source },
};
const next = (changes: Partial<Snapshot>): Snapshot => ({
  ...base,
  day: '2026-12-11',
  ...changes,
});
const kinds = (s: Snapshot): string[] =>
  diffSnapshots(base, s).map((a) => a.kind);

describe('replayHolders', () => {
  it('flags the recorded holder drop of Sailor from 8 to 9 Dec and nothing else', () => {
    const replayed = replayHolders(seeded);
    expect(replayed.map((r) => [r.from, r.to, r.alert.kind])).toEqual([
      ['2026-12-08', '2026-12-09', 'holders-down'],
    ]);
    expect(replayed[0]?.alert.before.value).toBe(156);
    expect(replayed[0]?.alert.after.value).toBe(38);
  });
});

describe('measure', () => {
  it('gives how far each rule is from firing, without firing it', () => {
    const m = measure(
      { ...base, top: [{ address: 'A', share: 10 }] },
      next({
        liquidityUsd: 960,
        holders: 95,
        top: [{ address: 'A', share: 12 }],
      }),
    );
    expect(m).toEqual({
      liquidityDrop: 0.04,
      holdersDrop: 0.05,
      top10Rise: 2,
      walletRise: 2,
    });
  });

  it('has no drop to report when the earlier value was zero', () => {
    const m = measure({ ...base, liquidityUsd: 0, holders: 0 }, next({}));
    expect([m.liquidityDrop, m.holdersDrop]).toEqual([null, null]);
  });

  it('never reports a negative wallet rise', () => {
    expect(measure(base, next({ top: [] })).walletRise).toBe(0);
  });
});

describe('diffSnapshots', () => {
  it('reports nothing when nothing moved', () => {
    expect(diffSnapshots(base, next({}))).toEqual([]);
  });

  it('flags an existing wallet rising 5 points, not 4.9', () => {
    expect(kinds(next({ top: [{ address: 'A', share: 15 }] }))).toEqual([
      'wallet-share-up',
    ]);
    expect(kinds(next({ top: [{ address: 'A', share: 14.9 }] }))).toEqual([]);
  });

  it('flags a new top holder from zero, with sourced before and after', () => {
    const alerts = diffSnapshots(
      base,
      next({
        top: [
          { address: 'A', share: 10 },
          { address: 'B', share: 5 },
        ],
      }),
    );
    const [alert] = alerts;
    expect(alerts).toHaveLength(1);
    expect(alert).toMatchObject({ kind: 'wallet-share-up', wallet: 'B' });
    expect(alert?.before).toMatchObject({ value: 0, unit: '%', source });
    expect(alert?.after).toMatchObject({ value: 5, unit: '%', source });
  });

  it('handles decimal shares exactly at the threshold', () => {
    const prev = { ...base, top: [{ address: 'A', share: 2.665 }] };
    const after = next({ top: [{ address: 'A', share: 7.665 }] });
    expect(diffSnapshots(prev, after).map((a) => a.kind)).toEqual([
      'wallet-share-up',
    ]);
  });

  it('flags liquidity down 30%, not 29.9%', () => {
    const alerts = diffSnapshots(base, next({ liquidityUsd: 700 }));
    expect(alerts.map((a) => a.kind)).toEqual(['liquidity-down']);
    expect(alerts[0]?.before.value).toBe(1000);
    expect(alerts[0]?.after.value).toBe(700);
    expect(kinds(next({ liquidityUsd: 701 }))).toEqual([]);
  });

  it('flags holders down 10%, not 9%', () => {
    const alerts = diffSnapshots(base, next({ holders: 90 }));
    expect(alerts.map((a) => a.kind)).toEqual(['holders-down']);
    expect(alerts[0]?.after.source).toEqual(source);
    expect(kinds(next({ holders: 91 }))).toEqual([]);
  });

  it('flags top 10 share up 10 points, not 9.9', () => {
    const spread = (...shares: number[]): Partial<Snapshot> => ({
      top: [
        { address: 'A', share: 10 },
        ...shares.map((share, i) => ({ address: `N${String(i)}`, share })),
      ],
    });
    expect(kinds(next(spread(3.3, 3.3, 3.3)))).toEqual([]);
    const alerts = diffSnapshots(base, next(spread(3.4, 3.3, 3.3)));
    expect(alerts.map((a) => a.kind)).toEqual(['top10-share-up']);
    expect(alerts[0]?.before.value).toBe(10);
    expect(alerts[0]?.after.value).toBe(20);
  });

  it('ignores ratio alerts when the previous value was zero', () => {
    const empty = { ...base, liquidityUsd: 0, holders: 0 };
    expect(diffSnapshots(empty, next({ liquidityUsd: 0, holders: 0 }))).toEqual(
      [],
    );
  });
});

describe('diffSnapshots review fixes', () => {
  const full = (shares: number[], label?: string): Snapshot['top'] =>
    shares.map((share, i) => ({
      address: `H${String(i)}`,
      share,
      ...(i === 0 && label ? { label } : {}),
    }));
  const prev: Snapshot = {
    ...base,
    top: full([40, 10, 9, 8, 7, 6, 5, 4, 3, 1.1]),
  };

  it('ignores labelled pool addresses in wallet and top 10 alerts', () => {
    const grown = {
      ...prev,
      top: full([60, 10, 9, 8, 7, 6, 5, 4, 3, 1.1], 'LP'),
    };
    const before = {
      ...prev,
      top: full([40, 10, 9, 8, 7, 6, 5, 4, 3, 1.1], 'LP'),
    };
    expect(diffSnapshots(before, next(grown))).toEqual([]);
  });

  it('bounds a wallet that entered the top 10 by the old rank 10 share', () => {
    const entered = (share: number): Snapshot =>
      next({ top: [...prev.top.slice(0, 9), { address: 'NEW', share }] });
    expect(diffSnapshots(prev, entered(5.5))).toEqual([]);
    const [alert] = diffSnapshots(prev, entered(6.2));
    expect(alert).toMatchObject({ kind: 'wallet-share-up', wallet: 'NEW' });
    expect(alert?.before.value).toBe(1.1);
  });

  it('keeps the old source and day on before figures', () => {
    const old = { endpoint: '/old', fetchedAt: '2026-12-10T06:00:00.000Z' };
    const alerts = diffSnapshots(
      { ...base, sources: { pools: old, info: old, topHolders: old } },
      next({ liquidityUsd: 100 }),
    );
    expect(alerts[0]?.before.source).toEqual(old);
    expect(alerts[0]?.after.source).toEqual(source);
    expect(alerts[0]?.before.id).toBe('liquidity.before.2026-12-10');
    expect(alerts[0]?.after.id).toBe('liquidity.after.2026-12-11');
  });
});
