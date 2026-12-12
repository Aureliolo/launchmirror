import { describe, expect, it } from 'vitest';
import {
  formatDate,
  formatUtc,
  formatWindow,
  formatFetched,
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
    expect(phrase(1)).toBe('within a minute either side of');
    expect(phrase(60)).toBe('within an hour either side of');
    expect(phrase(47)).toBe('around the same time as');
  });
});

describe('formatDate', () => {
  it('writes the day in the same style as formatUtc', () => {
    expect(formatDate('2026-12-08')).toBe('8 Dec 2026');
  });
});

describe('rank display', () => {
  it('writes the position and the field size', () => {
    const figure = {
      id: 'r',
      value: 3,
      outOf: 39,
      label: 'Liquidity',
      unit: 'rank',
      source: { endpoint: '/x', fetchedAt: '2026-12-11T00:00:00.000Z' },
    };
    expect(formatFigure(figure)).toBe('#3 of 39');
  });
});

describe('formatFetched', () => {
  const now = new Date('2026-12-12T09:00:00.000Z');
  it('gives the time alone for a fetch from the same UTC day', () => {
    expect(formatFetched('2026-12-12T02:03:40.000Z', now)).toBe('02:03 UTC');
  });
  it('adds the date for an earlier day', () => {
    expect(formatFetched('2026-12-11T23:59:00.000Z', now)).toBe(
      '11 Dec 2026 23:59 UTC',
    );
  });
});
