import { describe, expect, it } from 'vitest';
import { draftFromTemplate, render, weakestRank } from '../src/shared/draft';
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
const launched: Figure = {
  id: 'cohort.launched',
  value: 51,
  label: '51 pump-fun pools launched beside yours',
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
  const draft = draftFromTemplate({
    ...input,
    cohort,
    peers,
    launched,
    window,
  });
  const ledger = fixtureLedger();
  for (const f of [peers, launched, ...cohort]) ledger.add(f);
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

  it('renders clean values, one summary line and the sources apart', () => {
    const rendered = render(draftFromTemplate(input), fixtureLedger());
    expect(rendered.body).toContain('Liquidity $5.26k,');
    expect(rendered.body).not.toMatch(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/);
    expect(rendered.body).not.toContain('[1]');
    const when = formatUtc(liquidity.source.fetchedAt);
    expect(rendered.summary).toBe(`All figures: CoinGecko, ${when}`);
    expect(rendered.footnotes.slice(0, 2)).toEqual([
      `Liquidity $5.26k, CoinGecko, ${when}`,
      `${holderCount.label} 41, CoinGecko, ${when}`,
    ]);
    expect(rendered.text).toContain(`\n${rendered.summary}\nLiquidity $5.26k`);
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
      'Against 38 other pump.fun pools that traded in the last day, out of 51 launched within a minute either side of ours, we are #1 of 39 for 24h volume.',
    );
    expect(rendered.body).toContain('Our liquidity ranks #3 of 39.');
    expect(rendered.body).not.toContain('beats');
    expect(rendered.body).not.toContain('yours');
    expect(rendered.body.match(/pump\.fun/g)).toHaveLength(1);
    expect(rendered.body).not.toContain('pump-fun');
    expect(verifyNumbers(rendered.body, ledger, draft.literals)).toEqual([]);
  });

  it('merges the ranks we lead into one sentence and lists each source', () => {
    const { draft, ledger, rendered } = withRanks([
      rank('liquidity', 'Liquidity', 14),
      rank('volume24h', '24h volume', 1),
      rank('transactions24h', '24h transaction count', 1),
      rank('traders24h', '24h trader count', 1),
    ]);
    expect(rendered.body).toContain(
      'we are #1 of 39 for 24h volume, 24h transaction count and 24h trader count.',
    );
    expect(rendered.body.match(/#1 of 39/g)).toHaveLength(1);
    expect(rendered.body).toContain(
      'Our weakest rank: our liquidity ranks #14 of 39',
    );
    expect(
      rendered.footnotes.filter((n) => n.includes(' rank #')),
    ).toHaveLength(4);
    expect(verifyNumbers(rendered.body, ledger, draft.literals)).toEqual([]);
  });

  it('writes no weakest line when every rank is first', () => {
    const { rendered } = withRanks([
      rank('liquidity', 'Liquidity', 1),
      rank('volume24h', '24h volume', 1),
    ]);
    expect(rendered.body).toContain('for liquidity and 24h volume');
    expect(rendered.body).not.toContain('weakest');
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
      /we are #1 of 39 for 24h volume\. Most peers had no trades in the last day\./,
    );
    expect(body.match(/Most peers had no trades/g)).toHaveLength(1);
    expect(body).not.toContain('eer median');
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
    expect(body).toMatch(/Peer median: 24h volume \$120\S/);
    expect(body).toMatch(/Our weakest rank: .*\(peer median \$120/);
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
      /Ours against the peer median: 24h volume \$783 vs \$120/,
    );
    expect(verifyNumbers(body, ledger, draft.literals)).toEqual([]);
    const forged = body.replace('$120', '$999');
    expect(
      verifyNumbers(forged, ledger, draft.literals).map((n) => n.text),
    ).toEqual(['$999']);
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
      `Liquidity $5.26k, CoinGecko, ${formatUtc(liquidity.source.fetchedAt)}`,
      `${holderCount.label} 41, CoinGecko, 11 Dec 2026 18:45 UTC`,
    ]);
  });

  it('lists a value once as a source even when two figures show it', () => {
    const own: Figure = { ...liquidity, id: 'cohort.liquidity.own' };
    const draft = {
      ...draftFromTemplate(input),
      lines: ['Now {fig:liquidity_usd}, ours {fig:cohort.liquidity.own}.'],
    };
    const ledger = fixtureLedger();
    ledger.add(own);
    const { lines, footnotes } = render(draft, ledger);
    expect(lines[0]).toBe('Now $5.26k, ours $5.26k.');
    expect(footnotes).toHaveLength(1);
  });

  it('lists separate sources for different figures that print alike', () => {
    const a: Figure = { ...change, value: 0 };
    const b: Figure = {
      ...change,
      id: 'cohort.change.median',
      label: 'Peer median 24h price change',
      value: 0,
      source,
    };
    const ledger = new EvidenceLedger();
    ledger.add(a);
    ledger.add(b);
    const draft = {
      ...draftFromTemplate(input),
      lines: ['{fig:change_h24} vs {fig:cohort.change.median}'],
    };
    const { lines, footnotes } = render(draft, ledger);
    expect(lines[0]).toBe('0.0% vs 0.0%');
    expect(footnotes.filter((n) => n.includes(' 0.0%, '))).toHaveLength(2);
  });

  it('says how many pools traded and how many were left out, and boasts of no rank without them', () => {
    const idleOnly = Object.fromEntries(ranks.map((r) => [r.id, r]));
    expect(Object.keys(idleOnly)).toHaveLength(3);
    const few: Figure = { ...peers, value: 2 };
    const draft = draftFromTemplate({
      ...input,
      cohort: [],
      peers: few,
      launched,
      window,
    });
    const ledger = fixtureLedger();
    for (const f of [few, launched]) ledger.add(f);
    const { body } = render(draft, ledger);
    expect(body).toContain(
      'Only 2 of the 51 pump.fun pools launched within a minute either side of ours traded in the last day, so we claim no rank.',
    );
    expect(body).not.toContain('#1');
    expect(verifyNumbers(body, ledger, draft.literals)).toEqual([]);
  });

  it('leaves the peer count unmarked, since the rank footnotes source it', () => {
    const { rendered } = withRanks();
    expect(rendered.body).toContain('Against 38 other');
    expect(rendered.footnotes.join('\n')).not.toContain('Peer pools');
  });

  it('spells the dex as the dex does', () => {
    const { rendered } = withRanks();
    const named = (launchpad: string) =>
      draftFromTemplate({
        ...input,
        cohort: [rank('volume24h', '24h volume', 1)],
        launchpad,
        peers,
        window,
      }).lines.join(' ');
    expect(named('pumpswap')).toContain('other PumpSwap pools');
    expect(rendered.body).not.toContain('pumpswap');
  });

  it('lists a separate source for each rank', () => {
    const { rendered } = withRanks([
      rank('liquidity', 'Liquidity', 1),
      rank('volume24h', '24h volume', 1),
    ]);
    expect(
      rendered.footnotes.filter((n) => n.includes(' rank #')),
    ).toHaveLength(2);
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

  it('opens without naming CoinGecko and keeps the attribution in the summary', () => {
    const rendered = render(draftFromTemplate(input), fixtureLedger());
    expect(rendered.lines[0]).toBe(
      'Sailor update: here is how traders see us right now.',
    );
    expect(rendered.lines.join(' ')).not.toContain('CoinGecko');
    expect(rendered.summary).toMatch(/^All figures: CoinGecko, /);
  });

  it('always states the top 10 holder share', () => {
    const draft = draftFromTemplate({
      ...input,
      mirror: [liquidity],
      cohort: [],
      alerts: [],
      concentration: top10,
    });
    const rendered = render(draft, fixtureLedger());
    expect(rendered.body).toContain(
      'Concentration: Top 10 holders 91.6%, not counting pool wallets.',
    );
    expect(
      verifyNumbers(rendered.body, fixtureLedger(), draft.literals),
    ).toEqual([]);
  });

  it('names the truly lowest rank as weakest and never repeats it in the opening', () => {
    const { draft, ledger, rendered } = withRanks();
    expect(rendered.body).toContain(
      'Our weakest rank: our 24h transaction count ranks #20 of 39',
    );
    const [opening] = rendered.lines.filter((l) => l.startsWith('Against'));
    expect(opening).not.toContain('transaction count');
    expect(verifyNumbers(rendered.body, ledger, draft.literals)).toEqual([]);
  });

  it('keeps a lone rank in the opening and writes no weakest line', () => {
    const { rendered } = withRanks([rank('liquidity', 'Liquidity', 3)]);
    expect(rendered.body).toContain('Our liquidity ranks #3 of 39');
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
    const opening = rendered.lines.find((l) => l.startsWith('Our ')) ?? '';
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
    expect(rendered.summary).toMatch(/^All figures: Solana devnet RPC, /);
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

describe('weakestRank', () => {
  it('keeps the first of tied lowest ranks', () => {
    const a = rank('liquidity', 'Liquidity', 14, 64);
    const b = rank('fdv', 'Fully diluted value', 14, 64);
    const c = rank('volume24h', '24h volume', 1, 64);
    expect(weakestRank([c, a, b])).toBe(a);
  });
  it('names none when every rank is in the top tenth', () => {
    const ranks = [
      rank('liquidity', 'Liquidity', 3, 64),
      rank('volume24h', '24h volume', 6, 64),
    ];
    expect(weakestRank(ranks)).toBeUndefined();
    expect(weakestRank([...ranks, rank('fdv', 'FDV', 7, 64)])).toBeDefined();
  });
  it('names none when the lowest rank is #1 or there is only one', () => {
    const a = rank('liquidity', 'Liquidity', 1, 64);
    const b = rank('fdv', 'Fully diluted value', 1, 64);
    expect(weakestRank([a, b])).toBeUndefined();
    expect(weakestRank([rank('x', 'X', 3)])).toBeUndefined();
  });
  it('skips a #1 in a smaller field and names the worst of the rest', () => {
    const holders = rank('holders', 'Holders', 1, 11);
    const volume = rank('volume24h', '24h volume', 12, 64);
    expect(weakestRank([holders, volume])).toBe(volume);
  });
  it('drafts the same weakest rank on a tie', () => {
    const ranks = [
      rank('liquidity', 'Liquidity', 14, 64),
      rank('fdv', 'Fully diluted value', 14, 64),
      rank('volume24h', '24h volume', 1, 64),
    ];
    const peers: Figure = {
      id: 'cohort.peers',
      value: 63,
      label: 'x',
      unit: 'pools',
      source,
    };
    const ledger = fixtureLedger();
    for (const f of [peers, ...ranks]) ledger.add(f);
    const draft = draftFromTemplate({
      name: 'T',
      launchpad: 'pumpswap',
      mirror: [liquidity, holderCount],
      alerts: [],
      cohort: ranks,
      peers,
      window: {
        from: '2026-12-07T21:26:10.000Z',
        to: '2026-12-07T21:28:10.000Z',
      },
    });
    expect(render(draft, ledger).body).toMatch(
      /Our weakest rank: our liquidity/i,
    );
  });
});
