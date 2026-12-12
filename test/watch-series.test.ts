import { describe, expect, it } from 'vitest';
import { ageText } from '../src/shared/launches';
import {
  lastFired,
  niceAxis,
  percentAxis,
  percentFrom,
  visibleSeeded,
} from '../src/shared/watch-series';
import type { Alert } from '../src/shared/watch-diff';

const alertOn = (kind: Alert['kind'], day: string): Alert => {
  const figure = { id: `x.after.${day}`, value: 1, label: 'x', unit: 'USD' };
  return {
    kind,
    before: figure,
    after: figure,
  } as unknown as Alert;
};

describe('percentFrom', () => {
  it('measures a value from the first value of its series', () => {
    expect(percentFrom(200, 150)).toBe(-25);
    expect(percentFrom(50, 100)).toBe(100);
  });

  it('has no answer without a positive base', () => {
    expect(percentFrom(undefined, 5)).toBeUndefined();
    expect(percentFrom(0, 5)).toBeUndefined();
  });
});

describe('percentAxis', () => {
  it('holds zero and spans at least ten points for a small drift', () => {
    const axis = percentAxis([-4, -2]);
    expect(axis.lo).toBeLessThanOrEqual(-4);
    expect(axis.hi).toBeGreaterThanOrEqual(0);
    expect(axis.hi - axis.lo).toBeGreaterThanOrEqual(10);
  });

  it('covers a large move with round ticks', () => {
    const axis = percentAxis([3753]);
    expect(axis.hi).toBeGreaterThanOrEqual(3753);
    expect(axis.lo).toBeLessThanOrEqual(0);
    expect(niceAxis(0, 7514).step % 500).toBe(0);
  });
});

describe('visibleSeeded', () => {
  it('drops the seeded days a snapshot replaces', () => {
    const seeded = [{ day: '2026-12-07' }, { day: '2026-12-08' }];
    expect(visibleSeeded(seeded, [{ day: '2026-12-07' }])).toEqual([
      { day: '2026-12-08' },
    ]);
  });
});

describe('lastFired', () => {
  it('returns the latest day a rule fired and nothing for a rule that never did', () => {
    const alerts = [
      alertOn('liquidity-down', '2026-12-09'),
      alertOn('liquidity-down', '2026-12-11'),
      alertOn('holders-down', '2026-12-10'),
    ];
    expect(lastFired(alerts, 'liquidity-down')).toBe('2026-12-11');
    expect(lastFired(alerts, 'top10-share-up')).toBeUndefined();
  });
});

describe('ageText', () => {
  const now = Date.parse('2026-12-12T12:00:00Z');
  it('uses the largest whole unit', () => {
    expect(ageText('2026-12-12T11:59:40Z', now)).toBe('just now');
    expect(ageText('2026-12-12T11:15:00Z', now)).toBe('45 min ago');
    expect(ageText('2026-12-12T07:00:00Z', now)).toBe('5 h ago');
    expect(ageText('2026-12-09T12:00:00Z', now)).toBe('3 d ago');
  });

  it('is empty without a date', () => {
    expect(ageText(null, now)).toBe('');
  });
});
