import { describe, expect, it } from 'vitest';
import { rawNumbers, verifyNumbers } from '../src/shared/verify-numbers';
import { fixtureLedger } from './helpers';

const ledger = fixtureLedger();

describe('rawNumbers', () => {
  it('ignores tokens, literals and exempt patterns', () => {
    expect(
      rawNumbers('{fig:holders} of Token2 over 7 days, [3]', ['Token2']),
    ).toEqual([]);
  });

  it('finds digits, other scripts, spelled numbers and scale words', () => {
    const found = (t: string) => rawNumbers(t).map((n) => n.text);
    expect(found('41 000 000')).toEqual(['41', '000', '000']);
    expect(found('٩٠٠ and ９００')).toEqual(['٩٠٠', '９００']);
    expect(found('nine hundred, a thousand')).toEqual([
      'nine',
      'hundred',
      'thousand',
    ]);
    expect(found('tenfold and doubled')).toEqual(['tenfold', 'doubled']);
  });
});

describe('verifyNumbers', () => {
  it('passes a text whose numbers are all ledger figures', () => {
    expect(
      verifyNumbers('Liquidity $5.26k, 41 holders, up 31.5%.', ledger),
    ).toEqual([]);
  });

  it('passes a true figure rounded coarsely, comma groups included', () => {
    expect(
      verifyNumbers('About $5.3k, 32%, and 41 holders, FDV $8,716.', ledger),
    ).toEqual([]);
  });

  it('matches a whole percent to a percentile figure', () => {
    const l = fixtureLedger();
    l.add({
      id: 'p',
      value: 94.74,
      label: 'Liquidity',
      unit: 'percentile',
      source: { endpoint: '/x', fetchedAt: '2026-12-11T00:00:00.000Z' },
    });
    expect(verifyNumbers('beats 95% of peers', l)).toEqual([]);
    expect(verifyNumbers('beats 90% of peers', l)).toHaveLength(1);
  });

  it('refuses a plain percent backed only by a percentile', () => {
    const l = fixtureLedger();
    l.add({
      id: 'p',
      value: 94.74,
      label: 'Liquidity',
      unit: 'percentile',
      source: { endpoint: '/x', fetchedAt: '2026-12-11T00:00:00.000Z' },
    });
    expect(verifyNumbers('Price is up 95% today', l)).toHaveLength(1);
    expect(verifyNumbers('beats 95.0% of peers', l)).toHaveLength(1);
    expect(verifyNumbers('up 31.5% of peers', l)).toHaveLength(1);
  });

  it('accepts only the percentile the display shows at a tie', () => {
    const l = fixtureLedger();
    l.add({
      id: 'p',
      value: 94.5,
      label: 'Liquidity',
      unit: 'percentile',
      source: { endpoint: '/x', fetchedAt: '2026-12-11T00:00:00.000Z' },
    });
    expect(verifyNumbers('beats 95% of peers', l)).toEqual([]);
    expect(verifyNumbers('beats 94% of peers', l)).toHaveLength(1);
  });

  it('fails an invented figure with its position', () => {
    const text = 'Liquidity is $9.9M today';
    expect(verifyNumbers(text, ledger)).toEqual([{ text: '$9.9M', index: 13 }]);
  });

  it('fails a real value written with the wrong unit', () => {
    expect(verifyNumbers('Holders: 41%', ledger)).toHaveLength(1);
    expect(verifyNumbers('Holders: $41', ledger)).toHaveLength(1);
  });

  it('fails a rounding that is not the figure', () => {
    expect(verifyNumbers('Liquidity $5.4k', ledger)).toHaveLength(1);
  });

  it('skips ISO dates, footnote markers and day counts', () => {
    const text = 'On 2026-12-11 over 7 days and 24h, 2 hours ago [3]';
    expect(verifyNumbers(text, ledger)).toEqual([]);
  });

  it('skips allowed literals such as a token name', () => {
    expect(verifyNumbers('Token2 holds', ledger, ['Token2'])).toEqual([]);
    expect(verifyNumbers('Token2 holds', ledger)).toHaveLength(1);
  });
});
