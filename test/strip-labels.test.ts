import { describe, expect, it } from 'vitest';
import {
  logPercentAxis,
  placeStripLabels,
  ratioLog,
  spacedTicks,
  type StripLabelInput,
} from '../src/shared/compare';

const label = (key: string, at: number): StripLabelInput => ({
  key,
  text: key,
  at,
});

/** The c13 and c14 frames of the demo video: peers bunched beside the median. */
const BUNCHED = [
  label('Median', 0.5),
  label('CALYPSO', 0.82),
  label('BEAT', 0.83),
  label('OPENAI', 0.74),
];

function boxes(labels: readonly StripLabelInput[], stripPx: number) {
  return placeStripLabels(labels, stripPx, 0.01).map((spot) => {
    const input = labels.find((l) => l.key === spot.key);
    if (!input) throw new Error('unknown label');
    const width = Math.min(input.text.length * 8, 80);
    const centre = (0.01 + input.at * 0.98) * stripPx;
    const left =
      spot.anchor === 'start'
        ? centre
        : spot.anchor === 'end'
          ? centre - width
          : centre - width / 2;
    return { row: spot.row, left, right: left + width };
  });
}

describe('placeStripLabels', () => {
  it.each([128, 300, 750])(
    'keeps every label clear of the others on a strip %i px wide',
    (px) => {
      const placed = boxes(BUNCHED, px);
      placed.forEach((a, i) => {
        placed.slice(i + 1).forEach((b) => {
          if (a.row === b.row)
            expect(a.right <= b.left || b.right <= a.left).toBe(true);
        });
      });
      for (const p of placed) {
        expect(p.left).toBeGreaterThanOrEqual(0);
        expect(p.right).toBeLessThanOrEqual(px);
      }
    },
  );

  it('stacks labels that cannot share a row, which the old width guess did not at 128 px', () => {
    const rows = placeStripLabels(BUNCHED, 128, 0.01).map((s) => s.row);
    expect(new Set(rows).size).toBeGreaterThan(2);
  });

  it('anchors a label at an end of the strip to that end', () => {
    const spots = placeStripLabels(
      [label('LOWEST', 0), label('HIGHEST', 1)],
      300,
      0.01,
    );
    expect(spots.map((s) => s.anchor)).toEqual(['start', 'end']);
  });
});

describe('spacedTicks', () => {
  it('drops the log ticks that would print over the zero line, and keeps zero', () => {
    const { lo, hi, ticks } = logPercentAxis(-5, 100_000);
    const y = (v: number) =>
      300 * (1 - (ratioLog(v) - ratioLog(lo)) / (ratioLog(hi) - ratioLog(lo)));
    expect(ticks).toContain(10);
    const kept = spacedTicks(ticks, y, 16);
    expect(kept).toContain(0);
    expect(kept).not.toContain(10);
    expect(kept).not.toContain(-10);
    kept.slice(1).forEach((t, i) => {
      expect(Math.abs(y(t) - y(kept[i] ?? 0))).toBeGreaterThanOrEqual(16);
    });
  });
});
