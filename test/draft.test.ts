import { describe, expect, it } from 'vitest';
import { draftFromTemplate, render } from '../src/shared/draft';
import { formatUtc } from '../src/shared/cohort-wording';
import { EvidenceLedger } from '../src/shared/evidence';
import { verifyNumbers } from '../src/shared/verify-numbers';
import type { Figure } from '../src/shared/evidence';
import {
  change,
  fdv,
  fixtureLedger,
  holderCount,
  liquidity,
  top10,
} from './helpers';

const source = {
  endpoint: '/onchain/pools/megafilter',
  fetchedAt: '2026-12-11T21:33:05.000Z',
};
const rank = (id: string, label: string, value: number): Figure => ({
  id: `cohort.${id}.percentile`,
  value,
  label,
  unit: 'percentile',
  source,
});
const peers: Figure = {
  id: 'cohort.peers',
  value: 38,
  label: '38 pump-fun pools launched within 1 minute of yours',
  unit: 'pools',
  source,
};
const ranks = [
  rank('liquidity', 'Liquidity', 94.74),
  rank('volume24h', '24h volume', 99.6),
];
const window = {
  from: '2026-12-07T21:26:10.000Z',
  to: '2026-12-07T21:28:10.000Z',
};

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
      `[1] Liquidity, CoinGecko ${liquidity.source.endpoint}, fetched ${formatUtc(liquidity.source.fetchedAt)}`,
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

  it('shortens a footnote to the endpoint and a UTC time', () => {
    const draft = draftFromTemplate({ ...input, cohort: ranks, peers, window });
    const ledger = fixtureLedger();
    for (const f of [peers, ...ranks]) ledger.add(f);
    expect(render(draft, ledger).footnotes).toContain(
      '[4] Liquidity, CoinGecko /onchain/pools/megafilter, fetched 11 Dec 2026 21:33 UTC',
    );
  });

  it('names the cohort once with whole percentiles and sources every number', () => {
    const draft = draftFromTemplate({ ...input, cohort: ranks, peers, window });
    const ledger = fixtureLedger();
    for (const f of [peers, ...ranks]) ledger.add(f);
    const rendered = render(draft, ledger);
    expect(rendered.body).toContain(
      'Against 38 [3] pump-fun pools launched within a minute of ours: our liquidity beats 95% of peers [4], 24h volume beats 99% of peers [5].',
    );
    expect(rendered.body.match(/pump-fun/g)).toHaveLength(1);
    expect(verifyNumbers(rendered.body, ledger, draft.literals)).toEqual([]);
  });

  it('blocks an unsourced percentile in the cohort line', () => {
    const draft = draftFromTemplate({ ...input, cohort: ranks, peers, window });
    const ledger = fixtureLedger();
    for (const f of [peers, ...ranks]) ledger.add(f);
    const forged = render(draft, ledger).body.replace('95%', '96%');
    expect(
      verifyNumbers(forged, ledger, draft.literals).map((n) => n.text),
    ).toEqual(['96%']);
  });

  it('stays vague about a window that needs another number', () => {
    const wide = {
      from: '2026-12-07T21:00:00.000Z',
      to: '2026-12-07T22:30:00.000Z',
    };
    const text = render(
      draftFromTemplate({ ...input, cohort: ranks, peers, window: wide }),
      (() => {
        const l = fixtureLedger();
        for (const f of [peers, ...ranks]) l.add(f);
        return l;
      })(),
    ).body;
    expect(text).toContain('launched around the same time as ours');
  });

  it('opens without naming CoinGecko and keeps the attribution in the footer', () => {
    const rendered = render(draftFromTemplate(input), fixtureLedger());
    expect(rendered.lines[0]).toBe(
      'Sailor update: here is how traders see us right now.',
    );
    expect(rendered.lines[0]).not.toContain('CoinGecko');
    expect(rendered.lines.at(-1)).toBe(
      'Every number links to its CoinGecko source below.',
    );
  });

  it('always states the top 10 holder share with a footnote', () => {
    const draft = draftFromTemplate({
      ...input,
      mirror: [liquidity],
      cohort: [],
      alerts: [],
      concentration: top10,
    });
    const rendered = render(draft, fixtureLedger());
    expect(rendered.body).toContain('Concentration: Top 10 holders 91.6% [2].');
    expect(rendered.footnotes[1]).toContain('Top 10 holders, CoinGecko');
    expect(
      verifyNumbers(rendered.body, fixtureLedger(), draft.literals),
    ).toEqual([]);
  });

  it('names the weakest peer rank with "only" when it beats under half', () => {
    const weak = rank('change24h', '24h price change', 40);
    const cohort = [...ranks, weak];
    const draft = draftFromTemplate({ ...input, cohort, peers, window });
    const ledger = fixtureLedger();
    for (const f of [peers, ...cohort]) ledger.add(f);
    const rendered = render(draft, ledger);
    expect(rendered.body).toContain(
      'Our weakest rank: our 24h price change beats only 40% of peers [',
    );
    expect(rendered.footnotes.join('\n')).toContain('24h price change');
    expect(verifyNumbers(rendered.body, ledger, draft.literals)).toEqual([]);
  });

  it('names the weakest rank without "only" when it beats most peers', () => {
    const ledger = fixtureLedger();
    for (const f of [peers, ...ranks]) ledger.add(f);
    const rendered = render(
      draftFromTemplate({ ...input, cohort: ranks, peers, window }),
      ledger,
    );
    expect(rendered.body).toContain(
      'Our weakest rank: our liquidity beats 95% of peers [',
    );
  });

  it('names another source in the footer and footnotes', () => {
    const rendered = render(
      draftFromTemplate({ ...input, provider: 'Solana devnet RPC' }),
      fixtureLedger(),
    );
    expect(rendered.text).not.toContain('CoinGecko');
    expect(rendered.lines.at(-1)).toContain('its Solana devnet RPC source');
    expect(rendered.footnotes[0]).toContain('Solana devnet RPC');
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
