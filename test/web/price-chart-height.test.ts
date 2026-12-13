import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  MIN_PLOT_PHONE,
  plotHeight,
  rangesFor,
  volumeBarHeight,
} from '../../src/web/price-chart';

describe('chart box minimum height', () => {
  it('fits the smallest chart at every width, so the drawing never spills over the legend', () => {
    const css = readFileSync('src/web/style.css', 'utf8');
    const smallest = (volume: number, plot = 160) =>
      12 + plot + 12 + 18 + volume + 40;
    const rules = [
      ...css.matchAll(/\.chart-box\s*\{[^}]*min-height:\s*([\d.]+)rem/g),
    ];
    expect(rules.length).toBeGreaterThan(0);
    for (const m of rules) {
      const media = css.lastIndexOf('@media', m.index);
      const scope = css.slice(media, m.index);
      const short = scope.includes('max-height');
      const phone = scope.includes('max-width: 40rem');
      expect(Number(m[1]) * 16).toBeGreaterThanOrEqual(
        smallest(
          short || phone ? volumeBarHeight(300) : volumeBarHeight(0),
          phone ? MIN_PLOT_PHONE : 160,
        ),
      );
    }
  });
});

describe('rangesFor', () => {
  const now = Date.parse('2026-12-12T00:00:00Z') / 1000;

  it('adds minute ranges for a pool under a week old', () => {
    expect(rangesFor('2026-12-10T00:00:00Z', now)).toEqual([
      '1h',
      '6h',
      '24h',
      '7d',
      '30d',
    ]);
  });

  it('keeps the day, week and month for an older or undated pool', () => {
    expect(rangesFor('2026-11-01T00:00:00Z', now)).toEqual([
      '24h',
      '7d',
      '30d',
    ]);
    expect(rangesFor(null, now)).toEqual(['24h', '7d', '30d']);
  });
});

describe('plotHeight', () => {
  it('keeps a share of the width when the box has no measured height', () => {
    expect(plotHeight(1000, 0, 72)).toBe(300);
    expect(plotHeight(300, 0, 72)).toBe(240);
  });

  it('fills the box, leaving room for volume and the axis', () => {
    expect(plotHeight(1000, 700, 72)).toBe(700 - 12 - 12 - 72 - 40);
    expect(plotHeight(1000, 700, 0)).toBe(700 - 12 - 12 - 40);
  });

  it('never goes below a readable plot', () => {
    expect(plotHeight(1000, 100, 72)).toBe(160);
  });

  it('allows a shorter plot on a phone only', () => {
    expect(plotHeight(360, 100, 56)).toBe(MIN_PLOT_PHONE);
    expect(plotHeight(600, 100, 56)).toBe(160);
  });
});

describe('volumeBarHeight', () => {
  it('keeps full bars when the box is unmeasured or tall', () => {
    expect(volumeBarHeight(0)).toBe(110);
    expect(volumeBarHeight(520)).toBe(110);
  });

  it('shortens the bars in a short box so the legend stays clear of the plot', () => {
    expect(volumeBarHeight(297)).toBe(56);
  });
});
