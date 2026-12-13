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
    window,
  });
  const ledger = fixtureLedger();
  for (const f of [peers, ...cohort]) ledger.add(f);
  return { draft, ledger, rendered: render(draft, ledger) };
};

describe('draftFromTemplate and render', () => {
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

  it('writes the labels after the first in sentence case', () => {
    const draft = draftFromTemplate({
      ...input,
      mirror: [liquidity, holderCount, fdv],
    });
    const first = draft.lines[0] ?? '';
    expect(first).toMatch(/^Right now: Liquidity \{fig:\w+\}, holders \{/);
    expect(first).toContain(', FDV {');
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

  it('opens with the figures, with no filler line and at most four lines', () => {
    const { draft, rendered } = withRanks();
    expect(rendered.lines[0]).toMatch(/^Right now: Liquidity \$5\.26k, /);
    expect(rendered.body).not.toContain('here is how');
    expect(draft.lines.length).toBeLessThanOrEqual(4);
    expect(draft.lines.join(' ')).toContain('{fig:liquidity_usd}');
  });

  it('keeps the top 10 share in the first line, not counting pool wallets', () => {
    const rendered = render(
      draftFromTemplate({
        ...input,
        mirror: [liquidity],
        cohort: [],
        alerts: [],
        concentration: top10,
      }),
      fixtureLedger(),
    );
    expect(rendered.lines).toHaveLength(1);
    expect(rendered.lines[0]).toContain(
      'Top 10 holders 91.6%, not counting pool wallets.',
    );
  });

  it('posts the two ranks where we lead most, each with its basis in words', () => {
    const many = [
      rank('a', 'Fully diluted value', 30),
      rank('b', 'Liquidity', 2),
      rank('c', '24h volume', 1),
      rank('d', '24h trader count', 9),
      rank('e', '24h price change', 38),
    ];
    const { draft, ledger, rendered } = withRanks(many);
    const comparisons = rendered.lines.filter((l) => l.startsWith('We rank'));
    expect(comparisons).toEqual([
      'We rank #1 of 39 for 24h volume among pump.fun pools launched within a minute either side of ours that traded at least $1,000 in the last day (our peers).',
      'We rank #2 of 39 for liquidity among peers.',
    ]);
    expect(rendered.body).not.toContain('Only');
    expect(verifyNumbers(rendered.body, ledger, draft.literals)).toEqual([]);
  });

  const fig = (id: string, value: number): Figure => ({
    id,
    value,
    label: id,
    unit: 'USD',
    source,
  });

  it('breaks a tie in rank by the bigger lead over the peer median', () => {
    const ids = ['liquidity', 'volume24h', 'fdv'];
    const gaps = [
      [200, 100],
      [900, 3],
      [500, 100],
    ] as const;
    const draft = draftFromTemplate({
      ...input,
      cohort: ids.map((id) => rank(id, id, 1)),
      peers,
      window,
      owns: Object.fromEntries(
        ids.map((id, i) => [
          `cohort.${id}.rank`,
          fig(`cohort.${id}.own`, gaps[i]?.[0] ?? 0),
        ]),
      ),
      medians: Object.fromEntries(
        ids.map((id, i) => [
          `cohort.${id}.rank`,
          fig(`cohort.${id}.median`, gaps[i]?.[1] ?? 0),
        ]),
      ),
    });
    const text = draft.lines.join(' ');
    expect(text).toContain('for volume24h among');
    expect(text).toContain(
      '{fig:cohort.volume24h.own}, against a peer median of {fig:cohort.volume24h.median}',
    );
    expect(text).toContain('for fdv among');
    expect(text).not.toContain('{fig:cohort.liquidity.own}');
  });

  it('says most peers had no trades when the peer median is zero, never "vs 0"', () => {
    const volume = rank('volume24h', '24h volume', 1);
    const own = fig('cohort.volume24h.own', 783);
    const draft = draftFromTemplate({
      ...input,
      cohort: [volume],
      peers,
      window,
      owns: { [volume.id]: own },
      medians: { [volume.id]: fig('cohort.volume24h.median', 0) },
    });
    const ledger = fixtureLedger();
    for (const f of [peers, volume, own]) ledger.add(f);
    const { body } = render(draft, ledger);
    expect(body).toContain(
      'for 24h volume among pump.fun pools launched within a minute either side of ours that traded at least $1,000 in the last day (our peers): $783, while most peers had no trades in the last day.',
    );
    expect(body).not.toContain('median');
  });

  it('leaves ranking out of the draft when no peer traded', () => {
    const none: Figure = { ...peers, value: 0 };
    const draft = draftFromTemplate({
      ...input,
      cohort: ranks,
      peers: none,
      window,
    });
    const ledger = fixtureLedger();
    for (const f of [none, ...ranks]) ledger.add(f);
    const { body } = render(draft, ledger);
    expect(body).not.toMatch(/rank|Only|#\d|no rank/i);
    expect(draft.lines.join(' ')).not.toContain('cohort.');
  });

  it('posts no rank that sits in the bottom half', () => {
    const { rendered } = withRanks([
      rank('liquidity', 'Liquidity', 30),
      rank('volume24h', '24h volume', 20),
    ]);
    expect(rendered.body).not.toContain('We rank');
  });

  it('writes a gain with its plus sign and keeps the sign out of share figures', () => {
    const gain: Figure = { ...change, value: 82.04 };
    const loss: Figure = { ...change, id: 'loss', value: -29.1 };
    const ledger = new EvidenceLedger();
    for (const f of [gain, loss, top10]) ledger.add(f);
    const draft = draftFromTemplate({
      ...input,
      mirror: [liquidity],
      cohort: [],
      alerts: [gain, loss],
      concentration: top10,
    });
    ledger.add(liquidity);
    const rendered = render(draft, ledger);
    expect(rendered.body).toContain(
      '24h price change +82.0%, 24h price change -29.1%',
    );
    expect(rendered.body).toContain('Top 10 holders 91.6%');
    expect(rendered.footnotes.join('\n')).toContain(
      '24h price change +82.0%, CoinGecko',
    );
    expect(verifyNumbers(rendered.body, ledger, draft.literals)).toEqual([]);
  });

  it('spells the dex as the dex does', () => {
    const named = (launchpad: string) =>
      draftFromTemplate({
        ...input,
        cohort: [rank('volume24h', '24h volume', 1)],
        launchpad,
        peers,
        window,
      }).lines.join(' ');
    expect(named('pumpswap')).toContain('among PumpSwap pools');
    expect(named('pumpswap')).not.toContain('pumpswap');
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
});
