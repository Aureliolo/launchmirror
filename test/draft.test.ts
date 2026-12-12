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
const rank = (
  id: string,
  label: string,
  value: number,
  outOf = 39,
): Figure => ({
  id: `cohort.${id}.rank`,
  value,
  outOf,
  label,
  unit: 'rank',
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
  rank('liquidity', 'Liquidity', 3),
  rank('volume24h', '24h volume', 1),
  rank('transactions24h', '24h transaction count', 20),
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

const withRanks = (cohort: Figure[] = ranks) => {
  const draft = draftFromTemplate({ ...input, cohort, peers, window });
  const ledger = fixtureLedger();
  for (const f of [peers, ...cohort]) ledger.add(f);
  return { draft, ledger, rendered: render(draft, ledger) };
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

  it('renders values with compact numbered footnotes', () => {
    const rendered = render(draftFromTemplate(input), fixtureLedger());
    expect(rendered.body).toContain('Liquidity $5.26k [1]');
    expect(rendered.footnotes).toEqual([
      `Source: CoinGecko, ${formatUtc(liquidity.source.fetchedAt)}`,
    ]);
    expect(rendered.text).not.toContain('/onchain/');
  });

  it('passes its own number check', () => {
    const draft = draftFromTemplate(input);
    const rendered = render(draft, fixtureLedger());
    expect(
      verifyNumbers(rendered.body, fixtureLedger(), draft.literals),
    ).toEqual([]);
  });

  it('adds one source link when the figures carry a public page', () => {
    const page = 'https://www.geckoterminal.com/solana/pools/POOL';
    const paged = { ...liquidity, source: { ...liquidity.source, page } };
    const ledger = new EvidenceLedger();
    ledger.add(paged);
    const rendered = render(
      draftFromTemplate({ ...input, mirror: [paged], cohort: [], alerts: [] }),
      ledger,
    );
    expect(rendered.footnotes.at(-1)).toBe(`Sources: ${page}`);
    expect(rendered.footnotes.filter((n) => n.includes(page))).toHaveLength(1);
  });

  it('names the cohort once with positions and sources every number', () => {
    const { draft, ledger, rendered } = withRanks();
    expect(rendered.body).toContain(
      'Against 38 [3] pump-fun pools launched within a minute either side of ours: our 24h volume ranks #1 of 39 [',
    );
    expect(rendered.body).toContain('our liquidity ranks #3 of 39 [');
    expect(rendered.body).not.toContain('beats');
    expect(rendered.body).not.toContain('yours');
    expect(rendered.body.match(/pump-fun/g)).toHaveLength(1);
    expect(verifyNumbers(rendered.body, ledger, draft.literals)).toEqual([]);
  });

  it('says what a zero peer median means and keeps the rank sourced', () => {
    const zero = Object.fromEntries(
      ranks.map((r) => [
        r.id,
        {
          id: r.id.replace('.rank', '.median'),
          value: 0,
          label: `Peer median ${r.label}`,
          unit: 'USD',
          source,
        } satisfies Figure,
      ]),
    );
    const draft = draftFromTemplate({
      ...input,
      cohort: ranks,
      peers,
      window,
      medians: zero,
    });
    const ledger = fixtureLedger();
    for (const f of [peers, ...ranks]) ledger.add(f);
    const { body } = render(draft, ledger);
    expect(body).toMatch(
      /our 24h volume ranks #1 of 39 \[\d+\] \(most peers had no trades in the last day\)/,
    );
    expect(body).not.toContain('peer median');
  });

  it('states the peer median beside each rank and only as its own figure', () => {
    const medians = Object.fromEntries(
      ranks.map((r) => [
        r.id,
        {
          id: r.id.replace('.rank', '.median'),
          value: 120.4,
          label: `Peer median ${r.label}`,
          unit: 'USD',
          source,
        } satisfies Figure,
      ]),
    );
    const draft = draftFromTemplate({
      ...input,
      cohort: ranks,
      peers,
      window,
      medians,
    });
    const ledger = fixtureLedger();
    for (const f of [peers, ...ranks]) ledger.add(f);
    expect(() => render(draft, ledger)).toThrow(/cohort.volume24h.median/);
    for (const f of Object.values(medians)) ledger.add(f);
    const { body } = render(draft, ledger);
    expect(body).toMatch(
      /our 24h volume ranks #1 of 39 \[\d+\] \(peer median \$120.40 \[\d+\]\)/,
    );
    expect(body).toMatch(/Our weakest rank: .*\(peer median \$120.40/);
    const owns = Object.fromEntries(
      ranks.map((r) => [
        r.id,
        {
          id: r.id.replace('.rank', '.own'),
          value: 783,
          label: `Our ${r.label}`,
          unit: 'USD',
          source,
        } satisfies Figure,
      ]),
    );
    const withOwn = draftFromTemplate({
      ...input,
      cohort: ranks,
      peers,
      window,
      medians,
      owns,
    });
    expect(() => render(withOwn, ledger)).toThrow(/cohort.volume24h.own/);
    for (const f of Object.values(owns)) ledger.add(f);
    expect(render(withOwn, ledger).body).toMatch(
      /our 24h volume ranks #1 of 39 \[\d+\] \(\$783.00 \[\d+\] vs peer median \$120.40 \[\d+\]\)/,
    );
    expect(verifyNumbers(body, ledger, draft.literals)).toEqual([]);
    const forged = body.replace('$120.40', '$999.00');
    expect(
      verifyNumbers(forged, ledger, draft.literals).map((n) => n.text),
    ).toEqual(['$999.00']);
  });

  it('keeps a fetch time per source when the sources were read at different times', () => {
    const later = {
      ...holderCount,
      source: { ...holderCount.source, fetchedAt: '2026-12-11T18:45:00.000Z' },
    };
    const ledger = new EvidenceLedger();
    for (const f of [liquidity, later]) ledger.add(f);
    const { footnotes } = render(
      draftFromTemplate({
        ...input,
        mirror: [liquidity, later],
        cohort: [],
        alerts: [],
      }),
      ledger,
    );
    expect(footnotes).toEqual([
      `[1] CoinGecko, fetched ${formatUtc(liquidity.source.fetchedAt)}`,
      '[2] CoinGecko, fetched 11 Dec 2026 18:45 UTC',
    ]);
  });

  it('blocks an unsourced position in the cohort line', () => {
    const { draft, ledger, rendered } = withRanks();
    const forged = rendered.body.replace('#3 of 39', '#2 of 39');
    expect(
      verifyNumbers(forged, ledger, draft.literals).map((n) => n.text),
    ).toEqual(['2']);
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
      'Every number is footnoted with its CoinGecko source.',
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
    expect(rendered.body).toContain(
      'Concentration: Top 10 holders 91.6% [2], not counting pool wallets.',
    );
    expect(
      verifyNumbers(rendered.body, fixtureLedger(), draft.literals),
    ).toEqual([]);
  });

  it('names the truly lowest rank as weakest and never repeats it in the opening', () => {
    const { draft, ledger, rendered } = withRanks();
    expect(rendered.body).toContain(
      'Our weakest rank: our 24h transaction count ranks #20 of 39 [',
    );
    const [opening] = rendered.lines.filter((l) => l.startsWith('Against'));
    expect(opening).not.toContain('transaction count');
    expect(verifyNumbers(rendered.body, ledger, draft.literals)).toEqual([]);
  });

  it('keeps a lone rank in the opening and writes no weakest line', () => {
    const { rendered } = withRanks([rank('liquidity', 'Liquidity', 3)]);
    expect(rendered.body).toContain('our liquidity ranks #3 of 39 [');
    expect(rendered.body).not.toContain('weakest');
  });

  it('opens with the best three of many ranks', () => {
    const many = [
      rank('a', 'Fully diluted value', 30),
      rank('b', 'Liquidity', 2),
      rank('c', '24h volume', 5),
      rank('d', '24h trader count', 9),
      rank('e', '24h price change', 38),
    ];
    const { rendered } = withRanks(many);
    const opening = rendered.lines.find((l) => l.startsWith('Against')) ?? '';
    expect(opening.indexOf('liquidity')).toBeLessThan(
      opening.indexOf('volume'),
    );
    expect(opening).toContain('trader count');
    expect(opening).not.toContain('price change');
    expect(opening).not.toContain('diluted');
    expect(rendered.body).toContain('Our weakest rank: our 24h price change');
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
