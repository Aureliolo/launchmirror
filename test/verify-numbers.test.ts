import { describe, expect, it } from 'vitest';
import { EvidenceLedger } from '../src/shared/evidence';
import { rawNumbers, verifyNumbers } from '../src/shared/verify-numbers';
import { fixtureLedger } from './helpers';

const ledger = fixtureLedger();

describe('rawNumbers', () => {
  it('ignores tokens and literals but not dates, day counts or markers', () => {
    expect(rawNumbers('{fig:holders} of Token2', ['Token2'])).toEqual([]);
    expect(
      rawNumbers('7 days, [3], 2027-01-15, twice').map((n) => n.text),
    ).toEqual(['7', '3', '2027', '01', '15', 'twice']);
  });

  it('allows the fixed metric labels but not a figure beside them', () => {
    const found = (t: string) => rawNumbers(t).map((n) => n.text);
    const labels = ['24h price change', 'Top 10 holders'];
    const known = (t: string) => rawNumbers(t, labels).map((n) => n.text);
    expect(
      known('24-hour price change, 24 hour price change, top 10 holders'),
    ).toEqual([]);
    expect(known('24 hours ago 24% up')).toEqual(['24', '24']);
    expect(known('top 10 hold 24%')).toEqual(['10', '24']);
    expect(known('top 10% and top 10,000 holders and 24 hours')).toEqual([
      '10',
      '10',
      '000',
      '24',
    ]);
    expect(found('24-hour price change, top 10')).toEqual(['24', '10']);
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

  it('matches a rank figure by its position and its field size', () => {
    const l = fixtureLedger();
    l.add({
      id: 'r',
      value: 3,
      outOf: 39,
      label: 'Liquidity',
      unit: 'rank',
      source: { endpoint: '/x', fetchedAt: '2026-12-11T00:00:00.000Z' },
    });
    expect(verifyNumbers('ranks #3 of 39', l)).toEqual([]);
    expect(verifyNumbers('ranks #2 of 39', l)).toHaveLength(1);
    expect(verifyNumbers('ranks #3 of 40', l)).toHaveLength(1);
  });

  it('refuses a rank written as a percent, a dollar or a decimal', () => {
    const l = new EvidenceLedger();
    l.add({
      id: 'r',
      value: 3,
      outOf: 39,
      label: 'Liquidity',
      unit: 'rank',
      source: { endpoint: '/x', fetchedAt: '2026-12-11T00:00:00.000Z' },
    });
    expect(verifyNumbers('up 3%', l)).toHaveLength(1);
    expect(verifyNumbers('worth $39', l)).toHaveLength(1);
    expect(verifyNumbers('about 3.0', l)).toHaveLength(1);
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
