import { describe, expect, it } from 'vitest';
import { dexName, formatFigure } from '../src/shared/format';

const usd = (value: number) =>
  formatFigure({
    id: 'x',
    value,
    label: 'X',
    unit: 'USD',
    source: { endpoint: '/x', fetchedAt: '2026-12-12T00:00:00.000Z' },
  });

describe('formatFigure for USD', () => {
  it('prints every amount of a dollar or more to three significant figures', () => {
    expect(usd(99_110)).toBe('$99.1k');
    expect(usd(1_300)).toBe('$1.3k');
    expect(usd(1_150)).toBe('$1.15k');
    expect(usd(533.56)).toBe('$534');
    expect(usd(5_420)).toBe('$5.42k');
    expect(usd(1_370_000)).toBe('$1.37M');
    expect(usd(12.34)).toBe('$12.3');
    expect(usd(1.5)).toBe('$1.50');
    expect(usd(999.6)).toBe('$1k');
  });

  it('keeps four significant digits below a dollar so meme prices stay readable', () => {
    expect(usd(0.001424)).toBe('$0.001424');
    expect(usd(0)).toBe('$0');
  });
});

describe('formatFigure with subscript zeros', () => {
  const sub = (value: number) =>
    formatFigure(
      {
        id: 'x',
        value,
        label: 'X',
        unit: 'USD',
        source: { endpoint: '/x', fetchedAt: '2026-12-12T00:00:00.000Z' },
      },
      true,
    );

  it('folds four or more zeros after the point and leaves the plain form alone', () => {
    expect(sub(0.000008731)).toBe('$0.0₅8731');
    expect(sub(0.00001)).toBe('$0.0₄1');
    expect(usd(0.000008731)).toBe('$0.000008731');
  });

  it('keeps shorter runs of zeros and larger prices as they are', () => {
    expect(sub(0.001424)).toBe('$0.001424');
    expect(sub(1.5)).toBe('$1.50');
  });
});

describe('formatFigure for SOL', () => {
  it('keeps a tiny price readable and names the unit', () => {
    const sol = (value: number) =>
      formatFigure({
        id: 'x',
        value,
        label: 'X',
        unit: 'SOL',
        source: { endpoint: '/x', fetchedAt: '2026-12-12T00:00:00.000Z' },
      });
    expect(sol(0.000000151950084)).toBe('0.0000001520 SOL');
    expect(sol(1.5)).toBe('1.50 SOL');
  });
});

describe('dexName', () => {
  it('spells each venue one way and leaves an unknown id alone', () => {
    expect(dexName('pump-fun')).toBe('pump.fun');
    expect(dexName('pumpswap')).toBe('PumpSwap');
    expect(dexName('meteora-damm-v2')).toBe('Meteora DAMM v2');
    expect(dexName('meteora-dlmm-pro')).toBe('Meteora DLMM Pro');
    expect(dexName('raydium-clmm')).toBe('Raydium CLMM');
    expect(dexName('somenewdex')).toBe('somenewdex');
  });
});

describe('one figure, one rounding', () => {
  it('writes an amount of a dollar or more the same on the page and in a draft', () => {
    for (const value of [3835, 3834.5, 3465.27, 999.6, 12.345, 1_575_161.09]) {
      const figure = {
        id: 'x',
        value,
        label: 'X',
        unit: 'USD',
        source: { endpoint: '/x', fetchedAt: '2026-12-12T00:00:00.000Z' },
      };
      expect(formatFigure(figure, true)).toBe(formatFigure(figure, false));
    }
  });
});
