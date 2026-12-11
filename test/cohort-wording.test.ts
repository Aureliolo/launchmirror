import { describe, expect, it } from 'vitest';
import {
  formatUtc,
  formatWindow,
  windowPhrase,
} from '../src/shared/cohort-wording';
import { formatFigure } from '../src/shared/format';

describe('formatUtc', () => {
  it('writes day, month, year and UTC time', () => {
    expect(formatUtc('2026-12-11T21:33:05.000Z')).toBe('11 Dec 2026 21:33 UTC');
  });
});

describe('formatWindow', () => {
  it('gives UTC times for a window under a day', () => {
    expect(
      formatWindow('2026-12-07T21:26:10.000Z', '2026-12-07T21:28:10.000Z'),
    ).toBe('7 Dec 2026, 21:26 to 21:28 UTC');
  });

  it('names both days when it crosses midnight', () => {
    expect(
      formatWindow('2026-12-07T23:50:00.000Z', '2026-12-08T00:10:00.000Z'),
    ).toBe('7 Dec 2026, 23:50 to 8 Dec 2026, 00:10 UTC');
  });

  it('keeps the times for the widest window of 24 hours', () => {
    expect(
      formatWindow('2026-12-07T09:27:00.000Z', '2026-12-08T09:27:00.000Z'),
    ).toBe('7 Dec 2026, 09:27 to 8 Dec 2026, 09:27 UTC');
  });
});

describe('windowPhrase', () => {
  it('uses a word for 1 minute and 1 hour, and stays vague otherwise', () => {
    const phrase = (minutes: number) =>
      windowPhrase(
        '2026-12-07T10:00:00.000Z',
        new Date(
          Date.parse('2026-12-07T10:00:00.000Z') + minutes * 120_000,
        ).toISOString(),
      );
    expect(phrase(1)).toBe('within a minute of');
    expect(phrase(60)).toBe('within an hour of');
    expect(phrase(47)).toBe('around the same time as');
  });
});

describe('percentile display', () => {
  it('rounds to a whole number', () => {
    const figure = {
      id: 'p',
      value: 94.74,
      label: 'Liquidity',
      unit: 'percentile',
      source: { endpoint: '/x', fetchedAt: '2026-12-11T00:00:00.000Z' },
    };
    expect(formatFigure(figure)).toBe('95%');
    for (const [value, shown] of [
      [99.5, '99%'],
      [99.6, '99%'],
      [100, '100%'],
      [0.2, '1%'],
      [0, '0%'],
    ] as const) {
      expect(formatFigure({ ...figure, value })).toBe(shown);
    }
    expect(figure.value).toBe(94.74);
  });
});
