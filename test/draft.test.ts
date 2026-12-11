import { describe, expect, it } from 'vitest';
import { draftFromTemplate, render } from '../src/shared/draft';
import { EvidenceLedger } from '../src/shared/evidence';
import { verifyNumbers } from '../src/shared/verify-numbers';
import {
  change,
  fdv,
  fixtureLedger,
  holderCount,
  liquidity,
  top10,
} from './helpers';

const input = {
  name: 'Sailor',
  launchpad: 'pump-fun',
  mirror: [liquidity, holderCount],
  cohort: [top10],
  alerts: [change],
};

describe('draftFromTemplate and render', () => {
  it('builds 3 to 6 lines with tokens only', () => {
    const draft = draftFromTemplate(input);
    expect(draft.lines.length).toBeGreaterThanOrEqual(3);
    expect(draft.lines.length).toBeLessThanOrEqual(6);
    expect(draft.lines.join(' ')).toContain('{fig:liquidity_usd}');
    expect(
      verifyNumbers(
        draft.lines.join(' ').replace(/\{fig:[^}]+\}/g, ''),
        new EvidenceLedger(),
        draft.literals,
      ),
    ).toEqual([]);
  });

  it('renders values with numbered sourced footnotes', () => {
    const rendered = render(draftFromTemplate(input), fixtureLedger());
    expect(rendered.body).toContain('Liquidity $5.26k [1]');
    expect(rendered.footnotes[0]).toBe(
      `[1] Liquidity: ${liquidity.source.endpoint}, fetched ${liquidity.source.fetchedAt}`,
    );
    expect(rendered.footnotes).toHaveLength(4);
  });

  it('passes its own number check', () => {
    const draft = draftFromTemplate(input);
    const rendered = render(draft, fixtureLedger());
    expect(
      verifyNumbers(rendered.body, fixtureLedger(), draft.literals),
    ).toEqual([]);
  });

  it('refuses an unknown token, an empty mirror and an unsafe id', () => {
    const draft = { ...draftFromTemplate(input), lines: ['{fig:nope}'] };
    expect(() => render(draft, fixtureLedger())).toThrow(/nope/);
    expect(() => draftFromTemplate({ ...input, mirror: [] })).toThrow();
    expect(() =>
      draftFromTemplate({ ...input, mirror: [{ ...fdv, id: 'a b' }] }),
    ).toThrow();
  });
});
