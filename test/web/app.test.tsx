// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'preact/test-utils';
import { getWallets } from '@wallet-standard/app';
import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Alert } from '../../src/shared/watch-diff';
import devnet from '../../deployments/devnet.json';
import {
  type CohortResult,
  type Mirror,
  type MemoSigner,
  type WatchData,
} from '../../src/web/api';
import { buildMemo } from '../../src/shared/attest';
import { HERO_LINE, TAGLINE } from '../../src/shared/claim';
import { formatUtc } from '../../src/shared/cohort-wording';
import { App, EXAMPLE_VERIFY, EXAMPLES } from '../../src/web/app';
import { tampered } from '../../src/web/verify-view';
import { fakeWallet } from '../fake-wallet';
import { fixtureFetch, recorded } from '../rpc-fixtures';
import dbcMirror from './fixtures/mirror-meteora-dbc.json';
import pumpMirror from './fixtures/mirror-pump-fun.json';
import seeded from './fixtures/seeded-pump-fun.json';

const sailor = pumpMirror as Mirror;
const kosmo = dbcMirror as Mirror;
const [PUMP, DBC] = [EXAMPLES[0].mint, EXAMPLES[1].mint];
const CLASSIC_MINT = '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump';
const MEMO_SIG =
  '2zYez94ehw5YsTvi47rRkXJSUgHn2wZuwT2rUVbg8Pp9NrstnuoRQaqTqDQpYcrNVCML2UCjiiHQasdZ7zuSeRjK';
const PAGE = 'https://www.geckoterminal.com/solana/pools/POOLADDRESS';
const paged: Mirror = {
  ...sailor,
  figures: sailor.figures.map((f) => ({
    ...f,
    source: { ...f.source, page: PAGE },
  })),
};

type Handler = (url: URL, init?: RequestInit) => Response;
type Routes = Record<string, Handler>;

function router(routes: Routes) {
  const calls: { url: URL; init: RequestInit | undefined }[] = [];
  const fetchFn = vi.fn((input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    calls.push({ url, init });
    const handler = routes[`${init?.method ?? 'GET'} ${url.pathname}`];
    if (!handler) throw new Error(`unexpected ${url.pathname}`);
    return Promise.resolve(handler(url, init));
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

const notWatched: Handler = () =>
  Response.json({ error: 'not watched' }, { status: 404 });

let host: HTMLElement | undefined;

async function mount(props: Parameters<typeof App>[0]) {
  const el = document.createElement('div');
  host = el;
  document.body.append(el);
  await act(() => {
    render(<App {...props} />, el);
  });
  return el;
}

async function until(check: () => boolean) {
  for (let i = 0; i < 50 && !check(); i += 1)
    await act(() => new Promise((r) => setTimeout(r, 5)));
  expect(check()).toBe(true);
}

async function click(el: Element | null | undefined) {
  if (!el) throw new Error('missing element');
  await act(() => {
    (el as HTMLElement).click();
  });
}

const button = (text: string) =>
  [...document.querySelectorAll('button')].find((b) =>
    b.textContent.includes(text),
  );

async function type(el: Element | null, value: string) {
  if (!el) throw new Error('missing field');
  await act(() => {
    (el as HTMLInputElement).value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

afterEach(() => {
  vi.useRealTimers();
  if (host) render(null, host);
  host?.remove();
  host = undefined;
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

const mirrorRoute =
  (mirror: Mirror): Handler =>
  () =>
    Response.json(mirror);

describe('the mirror', () => {
  it('labels both example mints as public tokens and loads one on click', async () => {
    const { fetchFn, calls } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn });
    expect(document.body.textContent).toContain('Try a live example');
    expect(document.body.textContent).toContain(TAGLINE);
    await click(button('Sailor'));
    await until(() => document.querySelector('.grid') !== null);
    const asked = calls.find((c) => c.url.pathname === '/api/mirror');
    expect(asked?.url.searchParams.get('mint')).toBe(PUMP);
    expect(button('TwoStrangers')).toBeDefined();
    expect(EXAMPLES[1].mint).toBe(DBC);
    expect(document.body.textContent).not.toContain('mihao');
    expect(
      [...document.querySelectorAll('.try-row .example')].map((b) => [
        b.querySelector('strong')?.textContent,
        b.getAttribute('aria-current'),
      ]),
    ).toEqual([
      ['Sailor', 'true'],
      ['TwoStrangers', null],
    ]);
    expect(document.querySelector('.try-row')?.textContent).toContain(
      'Examples:',
    );
  });

  it('draws the 24h price chart with its CoinGecko source, and none without candles', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T12:00:00Z'));
    const charted: Mirror = {
      ...sailor,
      chart: {
        points: [
          [0, 1],
          [900, 2],
          [1800, 1.5],
        ],
        source: {
          endpoint: '/onchain/networks/solana/pools/P/ohlcv/minute',
          fetchedAt: '2026-12-12T09:00:00.000Z',
          page: PAGE,
        },
      },
    };
    for (const mirror of [charted, sailor]) {
      const { fetchFn } = router({
        'GET /api/mirror': mirrorRoute(mirror),
        'GET /api/watch': notWatched,
        'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
      });
      await mount({ fetchFn });
      await click(button('Sailor'));
      await until(() => document.querySelector('.grid') !== null);
      const svg = document.querySelector('svg.price-chart');
      if (mirror === sailor) {
        expect(svg).toBeNull();
        host?.remove();
        continue;
      }
      expect(svg?.getAttribute('aria-label')).toBe(
        'Price over the last 24 hours, from $1.00 to $1.50, low $1.00, high $2.00',
      );
      expect(svg?.getAttribute('class')).toContain('up');
      const axis = [...(svg?.querySelectorAll('.axis') ?? [])].map(
        (n) => n.textContent,
      );
      expect(axis).toContain('1 Jan 00:00');
      expect(axis).toContain('1 Jan 00:30');
      expect(axis).toHaveLength(6);
      expect(svg?.querySelector('.trace')?.getAttribute('d')).toMatch(/^M/);
      expect(document.querySelector('.price-card .tip')?.textContent).toContain(
        'Price chart: GeckoTerminal pool page, fetched 09:00 UTC',
      );
      expect(document.querySelector('.price-card .tip')?.textContent).toContain(
        '/ohlcv/minute',
      );
      host?.remove();
    }
  });

  it('says when the data was fetched and refreshes it without clearing the page', async () => {
    const { fetchFn, calls } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('.grid') !== null);
    const [oldest = ''] = sailor.figures.map((f) => f.source.fetchedAt).sort();
    expect(document.querySelector('.fresh')?.textContent).toContain(
      `Updated ${formatUtc(oldest).replace(' UTC', '')}`,
    );
    const mirrorCalls = () =>
      calls.filter((c) => c.url.pathname === '/api/mirror').length;
    const before = mirrorCalls();
    await click(button('Refresh'));
    expect(document.body.textContent).not.toContain('Loading CoinGecko data');
    await until(() => mirrorCalls() === before + 1);
    expect(document.querySelector('.grid')).not.toBeNull();
  });

  it('offers no example whose logo carries a slur', () => {
    expect(JSON.stringify(EXAMPLES)).not.toContain('4CxjZyMNoF1p6eXHXHv1');
  });

  it('shows every figure with its CoinGecko endpoint and fetch time', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('.grid') !== null);
    const rows = [...document.querySelectorAll('.grid .cell')];
    const lead = ['price_usd', 'price_change_24h_pct'];
    expect(rows).toHaveLength(sailor.figures.length - lead.length);
    expect(document.querySelectorAll('.grid sup.src')).toHaveLength(0);
    const marks = [...document.querySelectorAll('.token-top .src')];
    expect(
      marks.map((m) => m.querySelector('button')?.getAttribute('aria-label')),
    ).toEqual(['Sources of Price', 'Sources of the market figures']);
    for (const figure of sailor.figures) {
      const tip =
        marks[lead.includes(figure.id) ? 0 : 1]?.querySelector('.tip');
      expect(tip?.textContent).toContain(figure.label);
      expect(tip?.textContent).toContain(figure.source.endpoint);
      expect(tip?.textContent).toContain(formatUtc(figure.source.fetchedAt));
    }
  });

  it('links each source to the public page and keeps the endpoint as detail', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(paged),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('.grid') !== null);
    const tips = [...document.querySelectorAll('.token-top .tip')];
    expect(tips).toHaveLength(2);
    for (const tip of tips) {
      expect(tip.querySelector('a')?.getAttribute('href')).toBe(PAGE);
      expect(tip.querySelector('code')?.textContent).toContain('/onchain/');
    }
  });

  it('words the source as a page and a time, with the API path as detail', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(paged),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('.grid') !== null);
    const tip = document.querySelector('.token-top .tip');
    expect(tip?.textContent).toContain('GeckoTerminal pool page, fetched');
    expect(tip?.textContent).toContain(' UTC');
    expect(tip?.querySelector('.api')?.textContent).toContain('/onchain/');
  });

  it('shows the price change with its sign and colour', async () => {
    const withChange = (value: number): Mirror => ({
      ...sailor,
      figures: sailor.figures.map((f) =>
        f.id === 'price_change_24h_pct' ? { ...f, value } : f,
      ),
    });
    for (const [value, text, cls] of [
      [8.9, '+8.9%', 'up'],
      [-3.2, '-3.2%', 'down'],
    ] as const) {
      const { fetchFn } = router({
        'GET /api/mirror': mirrorRoute(withChange(value)),
        'GET /api/watch': notWatched,
        'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
      });
      await mount({ fetchFn });
      await click(button('Sailor'));
      await until(() => document.querySelector('.grid') !== null);
      const num = document.querySelector('.price-line .num');
      expect(num?.textContent).toContain(text);
      expect(num?.classList.contains(cls)).toBe(true);
      host?.remove();
    }
  });

  it('flags a high top 10 share with its rule and explains the GT Score', async () => {
    const withShare = (value: number): Mirror => ({
      ...sailor,
      figures: sailor.figures.map((f) =>
        f.id === 'top10_holder_share_pct' ? { ...f, value } : f,
      ),
    });
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(withShare(89.2)),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('.grid') !== null);
    const rule = () =>
      [...document.querySelectorAll('.flag')].find((f) =>
        f.getAttribute('title')?.includes('more than 50%'),
      );
    expect(rule()).toBeDefined();
    const gt = [...document.querySelectorAll('.grid .cell')].find(
      (c) => c.querySelector('dt')?.textContent === 'GeckoTerminal trust score',
    );
    expect(gt?.querySelector('dt')?.getAttribute('title')).toContain(
      'out of 100',
    );
    expect(gt?.querySelector('dd')?.textContent).toMatch(/^\d+ \/ 100/);
    expect(gt?.querySelector('.flag')?.textContent).toMatch(/High|Medium|Low/);
    host?.remove();
    const low = router({
      'GET /api/mirror': mirrorRoute(withShare(30)),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn: low.fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('.grid') !== null);
    expect(rule()).toBeUndefined();
  });

  it('says what graduated means and where a graduated pump-fun token trades', async () => {
    const graduated: Mirror = {
      ...sailor,
      launchpad: { dexId: 'pump-fun', graduated: true },
    };
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(graduated),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('.grid') !== null);
    const pills = [...document.querySelectorAll('.token .chip')];
    expect(pills.map((p) => p.textContent)).toEqual(['pump.fun', 'Graduated']);
    expect(pills[1]?.getAttribute('title')).toContain('now trades on PumpSwap');
  });

  it('says so when Show me is pressed with nothing in the box', async () => {
    await mount({ fetchFn: router({}).fetchFn });
    await click(button('Show me'));
    expect(document.querySelector('[role=alert]')?.textContent).toContain(
      'Paste a mint address first',
    );
  });

  it('shows no peer rank and says why when no launchpad is detected', async () => {
    const plain: Mirror = {
      ...sailor,
      launchpad: { dexId: null, graduated: null },
    };
    const { fetchFn, calls } = router({
      'GET /api/mirror': mirrorRoute(plain),
      'GET /api/watch': notWatched,
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('.grid') !== null);
    expect(document.body.textContent).toContain('No peer rank: no launchpad');
    expect(document.querySelector('#cohort-h')).toBeNull();
    expect(calls.some((c) => c.url.pathname === '/api/cohort')).toBe(false);
    expect(document.querySelector('.update')?.textContent).not.toContain(
      'Against',
    );
  });

  it('says so when CoinGecko did not return a figure', async () => {
    const partial: Mirror = {
      ...kosmo,
      figures: kosmo.figures.filter((f) => f.id !== 'gt_score'),
      skipped: ['gt_score'],
    };
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(partial),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn });
    await click(button('TwoStrangers'));
    await until(() => document.querySelector('.skipped') !== null);
    expect(document.querySelector('.skipped')?.textContent).toContain(
      'GeckoTerminal trust score',
    );
    expect(document.querySelector('.skipped')?.textContent).toContain(
      'not available from CoinGecko',
    );
  });

  it('explains a failed call in plain words', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': () =>
        Response.json({ error: 'token not found' }, { status: 404 }),
      'GET /api/watch': notWatched,
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('[role=alert]') !== null);
    expect(document.querySelector('[role=alert]')?.textContent).toContain(
      'CoinGecko has no data for that token.',
    );
  });

  it('credits CoinGecko in the footer', async () => {
    await mount({ fetchFn: router({}).fetchFn });
    const link = document.querySelector('footer a');
    expect(link?.getAttribute('href')).toBe('https://www.coingecko.com/en/api');
    expect(document.querySelectorAll('footer a')).toHaveLength(1);
    expect(document.querySelector('footer')?.textContent).toBe(
      'Data provided by CoinGecko API.',
    );
  });
});

const cohort: CohortResult = {
  dex: 'pump-fun',
  window: { from: '2026-12-07T21:26:10.000Z', to: '2026-12-07T21:28:10.000Z' },
  peers: {
    id: 'cohort.peers',
    value: 42,
    label:
      '42 pump-fun pools launched within 1 minute of yours, each with at least $1,000 liquidity',
    unit: 'pools',
    source: {
      endpoint: '/onchain/pools/megafilter',
      fetchedAt: '2026-12-11T10:00:00.000Z',
    },
  },
  capped: false,
  ranks: [
    {
      id: 'cohort.liquidity.rank',
      value: 16,
      outOf: 43,
      label: 'Liquidity',
      unit: 'rank',
      source: {
        endpoint: '/onchain/pools/megafilter',
        fetchedAt: '2026-12-11T10:00:00.000Z',
      },
    },
  ],
  medians: {
    'cohort.liquidity.rank': {
      id: 'cohort.liquidity.median',
      value: 4200,
      label: 'Peer median Liquidity',
      unit: 'USD',
      source: {
        endpoint: '/onchain/pools/megafilter',
        fetchedAt: '2026-12-11T10:00:00.000Z',
      },
    },
  },
  status: 'ranked',
};

describe('the cohort', () => {
  const open = async (response: CohortResult) => {
    const { fetchFn, calls } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json(response),
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('#cohort-h') !== null);
    return calls;
  };

  it('renders labels from the response and one bar per metric', async () => {
    const calls = await open(cohort);
    const text = document.querySelector(
      '[aria-labelledby=cohort-h]',
    )?.textContent;
    expect(text).toContain(
      'Ranked against 42 pump.fun pools launched within 1 minute of yours, each with at least $1,000 liquidity.',
    );
    expect(text).toContain('Pools created 7 Dec 2026, 21:26 to 21:28 UTC.');
    const row = document.querySelector('.bars tbody tr')?.textContent ?? '';
    expect(row).toContain('Liquidity');
    expect(row).toContain('#16');
    expect(row).not.toContain('43');
    expect(row).toContain('$4.2k');
    expect(text).toContain('Where ours sits among 43 pools');
    expect(text).not.toContain('better than');
    expect(document.querySelectorAll('.bars tbody tr')).toHaveLength(1);
    expect(document.querySelectorAll('.bars .src')).toHaveLength(0);
    expect(
      document.querySelector('[aria-labelledby=cohort-h] .src.line button')
        ?.textContent,
    ).toBe('Data: CoinGecko');
    const asked = calls.find((c) => c.url.pathname === '/api/cohort');
    expect(asked?.url.searchParams.get('pool')).toBe(sailor.mainPool?.address);
    expect(asked?.url.searchParams.get('dex')).toBe('pump-fun');
  });

  it('says most peers had no trades when the peer median is zero', async () => {
    const [first] = cohort.ranks;
    if (!first) throw new Error('fixture has no rank');
    const zero = {
      id: 'cohort.volume24h.median',
      value: 0,
      label: 'Peer median 24h volume',
      unit: 'USD',
      source: first.source,
    };
    await open({
      ...cohort,
      ranks: [{ ...first, id: 'cohort.volume24h.rank', label: '24h volume' }],
      medians: { 'cohort.volume24h.rank': zero },
    });
    await until(() => document.querySelector('.update') !== null);
    const page =
      document.querySelector('[aria-labelledby=cohort-h]')?.textContent ?? '';
    const update = document.querySelector('.update')?.textContent ?? '';
    for (const text of [page, update]) {
      expect(text).toContain('most peers had no trades in the last day');
      expect(text).not.toContain('peer median $0');
    }
    expect(document.querySelector('.bars tbody tr .badge')?.textContent).toBe(
      '#16',
    );
  });

  it('keeps one source popup open at a time', async () => {
    await open(cohort);
    const marks = [...document.querySelectorAll('.src > button')];
    expect(marks.length).toBeGreaterThan(1);
    await click(marks[0]);
    await click(marks[1]);
    expect(document.querySelectorAll('.src.open')).toHaveLength(1);
    expect(marks[1]?.parentElement?.classList.contains('open')).toBe(true);
    await click(marks[1]);
    expect(document.querySelectorAll('.src.open')).toHaveLength(0);
  });

  it('shows a zero percentage median as 0.0%, never idle wording', async () => {
    const median = cohort.medians['cohort.liquidity.rank'];
    if (!median) throw new Error('fixture has no median');
    await open({
      ...cohort,
      medians: {
        'cohort.liquidity.rank': { ...median, value: 0, unit: '%' },
      },
    });
    const cell = document.querySelector('.bars tbody tr td:nth-child(3)');
    expect(cell?.textContent).toContain('0.0%');
    expect(cell?.textContent).not.toContain('no trades');
  });

  it('ranks with a badge and a strip with a mark per pool and ours picked out', async () => {
    const median = cohort.medians['cohort.liquidity.rank'];
    if (!median) throw new Error('fixture has no median');
    await open({
      ...cohort,
      medians: { 'cohort.liquidity.rank': { ...median, value: 0 } },
    });
    const row = document.querySelector('.bars tbody tr');
    expect(row?.querySelector('.badge')?.textContent).toBe('#16');
    expect(row?.querySelector('.badge')?.getAttribute('aria-label')).toBe(
      'Rank 16 of 43',
    );
    expect(row?.querySelectorAll('.strip rect.pool')).toHaveLength(42);
    expect(row?.querySelectorAll('.strip rect.ours')).toHaveLength(1);
  });

  it('marks the weakest rank and labels both ends of the strip', async () => {
    const [first] = cohort.ranks;
    if (!first) throw new Error('fixture has no rank');
    await open({
      ...cohort,
      ranks: [
        first,
        {
          ...first,
          id: 'cohort.volume24h.rank',
          label: '24h volume',
          value: 40,
        },
      ],
    });
    const weak = document.querySelectorAll('.bars .badge.weakest');
    expect(weak).toHaveLength(1);
    expect(weak[0]?.closest('tr')?.textContent).toContain('Weakest');
    const scale = document.querySelector('.bars thead .scale')?.textContent;
    expect(scale).toContain('Lowest');
    expect(scale).toContain('Best');
  });

  it('writes dex ids as brand names on the page', async () => {
    await open({
      ...cohort,
      peers: { ...cohort.peers, label: '42 pumpswap pools launched nearby' },
    });
    expect(
      document.querySelector('[aria-labelledby=cohort-h]')?.textContent,
    ).toContain('Ranked against 42 PumpSwap pools launched nearby.');
  });

  it('names the cohort dex, not the launchpad, in the drafted update', async () => {
    await open({
      ...cohort,
      dex: 'pumpswap',
      peers: { ...cohort.peers, label: '42 pumpswap pools launched nearby' },
    });
    await until(() => document.querySelector('.update') !== null);
    const text = document.querySelector('.update')?.textContent ?? '';
    expect(text).toContain('other PumpSwap pools launched');
    expect(text).not.toContain('pump-fun pools launched');
  });

  it('puts the concentration and weakest rank lines in the drafted update', async () => {
    const [first] = cohort.ranks;
    if (!first) throw new Error('fixture has no rank');
    await open({
      ...cohort,
      ranks: [
        first,
        {
          ...first,
          id: 'cohort.volume24h.rank',
          value: 30,
          label: '24h volume',
        },
      ],
    });
    await until(() => document.querySelector('.update') !== null);
    const text = document.querySelector('.update')?.textContent ?? '';
    expect(text).toContain('Concentration: Top 10 holder share');
    expect(text).toContain('Our weakest rank: our 24h volume ranks #30 of 43');
  });

  it('says when the cohort is too small', async () => {
    await open({ ...cohort, ranks: [], status: 'too_small' });
    expect(
      document.querySelector('[aria-labelledby=cohort-h]')?.textContent,
    ).toContain('Too few peers to rank');
    expect(document.querySelector('.bars')).toBeNull();
  });
});

const liquidity = sailor.figures.find((f) => f.id === 'liquidity_usd');
if (!liquidity) throw new Error('fixture has no liquidity');
const alert: Alert = {
  kind: 'liquidity-down',
  before: {
    ...liquidity,
    id: 'liquidity.before.2026-12-10',
    value: liquidity.value * 2,
  },
  after: { ...liquidity, id: 'liquidity.after.2026-12-11' },
};

describe('the watch', () => {
  it("labels today's bar with the time of its snapshot", async () => {
    const source = {
      endpoint: '/onchain/networks/solana/tokens/{mint}/info',
      fetchedAt: '2026-12-12T00:36:10.000Z',
    };
    const data: WatchData = {
      mint: PUMP,
      seeded: [],
      snapshots: [
        {
          day: '2026-12-12',
          liquidityUsd: 1,
          volume24hUsd: 1,
          fdvUsd: 1,
          holders: 49,
          top: [],
          sources: { pools: source, info: source, topHolders: source },
        },
      ],
      alerts: [],
    };
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
      'GET /api/watch': () => Response.json(data),
    });
    await mount({
      fetchFn,
      location: { pathname: '/', search: `?mint=${PUMP}` },
    });
    await until(() => document.querySelector('.history li') !== null);
    expect(document.querySelector('.history li .tag')?.textContent).toBe(
      'at 00:36 UTC',
    );
  });

  it('adds the token, then shows seeded history and alerts with both values', async () => {
    let watched = false;
    const data: WatchData = {
      mint: PUMP,
      seeded: seeded as WatchData['seeded'],
      snapshots: [],
      alerts: [alert],
    };
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
      'GET /api/watch': () =>
        watched ? Response.json(data) : notWatched(new URL('http://x')),
      'POST /api/watch': () => {
        watched = true;
        return Response.json({ added: true }, { status: 201 });
      },
      'POST /api/watch/run': () => Response.json({ alerts: [] }),
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => button('Watch this token daily') !== undefined);
    await click(button('Watch this token daily'));
    await until(() => document.querySelector('.history') !== null);
    const rows = [...document.querySelectorAll('.history li')];
    expect(rows).toHaveLength(seeded.length);
    expect(rows.every((r) => r.textContent.includes('seeded'))).toBe(true);
    expect(
      document.querySelector('.history')?.closest('section')?.textContent,
    ).toContain("Seeded day, from CoinGecko's holders chart");
    const item = document.querySelector('.alerts li');
    expect(item?.textContent).toContain('Liquidity fell');
    expect(item?.textContent).toContain('before');
    expect(item?.textContent).toContain('after');
    expect(item?.querySelectorAll('.tip')).toHaveLength(2);
    expect(item?.querySelector('.tip')?.textContent).toContain(
      liquidity.source.endpoint,
    );
    expect(button('Check now')).toBeDefined();
    expect(
      document.querySelector('.history')?.closest('section')?.textContent,
    ).toContain('before the watch began and raise no alerts');
  });

  const watchedApp = async (data: WatchData, run: Handler) => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
      'GET /api/watch': () => Response.json(data),
      'POST /api/watch/run': run,
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => button('Check now') !== undefined);
  };
  const first = seeded[0] as WatchData['seeded'][number];
  const daysFrom = (skip: number[]) =>
    Array.from({ length: 20 }, (_, i) => i)
      .filter((i) => !skip.includes(i))
      .map((i) => {
        const day = new Date(Date.UTC(2026, 10, 20 + i))
          .toISOString()
          .slice(0, 10);
        return { ...first, day };
      });

  it('shows the last 14 days and marks a missing day', async () => {
    await watchedApp(
      { mint: PUMP, seeded: daysFrom([10]), snapshots: [], alerts: [] },
      () => Response.json({ alerts: [] }),
    );
    const rows = [...document.querySelectorAll('.history li')];
    expect(rows).toHaveLength(14);
    expect(rows.filter((r) => r.classList.contains('missing'))).toHaveLength(1);
    expect(rows[0]?.textContent).toContain('26 Nov 2026');
    expect(rows.at(-1)?.textContent).toContain('9 Dec 2026');
  });

  it('draws no holders chart, and no NaN, before any count is known', async () => {
    await watchedApp(
      { mint: PUMP, seeded: [], snapshots: [], alerts: [] },
      () => Response.json({ alerts: [] }),
    );
    expect(document.body.innerHTML).not.toContain('NaN');
    expect(
      document.querySelector('svg[aria-label="Holders by day"]'),
    ).toBeNull();
  });

  it('hides the seeded note when no seeded bar is in the window', async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: daysFrom([]).slice(0, 3),
        snapshots: daysFrom([])
          .slice(10)
          .map(
            (p) =>
              ({
                day: p.day,
                holders: 5,
                sources: { info: first.holders.source },
              }) as unknown as WatchData['snapshots'][number],
          ),
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    expect(document.body.textContent).not.toContain('raise no alerts');
  });

  it('says so when the seeded history would have raised no alert', async () => {
    await watchedApp(
      { mint: PUMP, seeded: daysFrom([]), snapshots: [], alerts: [] },
      () => Response.json({ alerts: [] }),
    );
    const text = document.body.textContent;
    expect(text).toContain(
      "No day in CoinGecko's holder history would have raised an alert.",
    );
    expect(text).toContain('agent activity list on the home page');
  });

  it('replays the Sailor holder drop from 8 to 9 Dec', async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: seeded as WatchData['seeded'],
        snapshots: [],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    const items = [...document.querySelectorAll('.alerts li')];
    expect(items).toHaveLength(1);
    expect(items[0]?.textContent).toContain('8 Dec 2026 to 9 Dec 2026');
    expect(items[0]?.textContent).toContain('Holders fell');
  });

  it('lists the alert rules with their thresholds and marks the one that fired', async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: daysFrom([]),
        snapshots: [],
        alerts: [alert],
      },
      () => Response.json({ alerts: [] }),
    );
    const rules = [...document.querySelectorAll('.rules li')].map(
      (li) => li.textContent,
    );
    expect(rules).toEqual([
      'Liquidity drops 30% or moreFired',
      'Holders drop 10% or moreNot triggered',
      "A wallet's share rises 5 points or moreNot triggered",
      'Top 10 share rises 10 points or moreNot triggered',
    ]);
  });

  it('shows the agent strip with the last run, what it checked, what it found and the next run', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T05:00:00Z'));
    const source = {
      endpoint: '/onchain/networks/solana/tokens/{mint}/info',
      fetchedAt: '2026-12-12T00:36:10.000Z',
    };
    await watchedApp(
      {
        mint: PUMP,
        seeded: [],
        snapshots: [
          {
            day: '2026-12-12',
            liquidityUsd: 1,
            volume24hUsd: 1,
            fdvUsd: 1,
            holders: 49,
            top: [],
            sources: { pools: source, info: source, topHolders: source },
          },
        ],
        alerts: [alert],
      },
      () => Response.json({ alerts: [] }),
    );
    const strip = document.querySelector('.agent-strip')?.textContent ?? '';
    expect(strip).toContain('Last run12 Dec 2026 00:36 UTC');
    expect(strip).toContain('Looks atLiquidity, holders, top 10 wallets');
    expect(strip).toContain('Found1 alert');
    expect(strip).toContain('Next run13 Dec 2026, 00:00 UTC');
    expect(document.querySelector('#watch-h')?.textContent).toContain(
      'Watched daily by the agent',
    );
  });

  it('says the next run is within the hour when the last snapshot is from yesterday', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-13T05:00:00Z'));
    const source = {
      endpoint: '/onchain/networks/solana/tokens/{mint}/info',
      fetchedAt: '2026-12-12T00:36:10.000Z',
    };
    await watchedApp(
      {
        mint: PUMP,
        seeded: [],
        snapshots: [
          {
            day: '2026-12-12',
            liquidityUsd: 1,
            volume24hUsd: 1,
            fdvUsd: 1,
            holders: 49,
            top: [],
            sources: { pools: source, info: source, topHolders: source },
          },
        ],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    const strip = document.querySelector('.agent-strip')?.textContent ?? '';
    expect(strip).toContain('Next runWithin the hour');
  });

  it('does not invent a run when only seeded days exist', async () => {
    await watchedApp(
      { mint: PUMP, seeded: daysFrom([]), snapshots: [], alerts: [] },
      () => Response.json({ alerts: [] }),
    );
    const strip = document.querySelector('.agent-strip')?.textContent ?? '';
    expect(strip).toContain('Last runNot yet');
    expect(strip).not.toContain('Found');
    expect(strip).toContain('Next runWithin the hour');
    expect(strip).not.toContain('hourly');
  });

  it('lists live and replayed alerts in one list, tagged, with the rules under it', async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: seeded as WatchData['seeded'],
        snapshots: [],
        alerts: [alert],
      },
      () => Response.json({ alerts: [] }),
    );
    const tags = [...document.querySelectorAll('.alerts .alert-badge')].map(
      (n) => n.textContent,
    );
    expect(tags).toEqual(['Live', 'Replay']);
    expect(document.querySelectorAll('.alerts')).toHaveLength(1);
    expect(document.body.textContent).toContain('They are not live alerts');
    expect(document.querySelector('.replay')).toBeNull();
    const list = document.querySelector('.alerts');
    expect(
      list?.compareDocumentPosition(document.querySelector('.rules') as Node),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('makes Check now a secondary button', async () => {
    await watchedApp(
      { mint: PUMP, seeded: daysFrom([]), snapshots: [], alerts: [] },
      () => Response.json({ alerts: [] }),
    );
    expect(button('Check now')?.classList.contains('ghost')).toBe(true);
  });

  it('puts round ticks on the holders axis and a date under every labelled point', async () => {
    const day = (i: number, holders: number) => ({
      ...first,
      day: new Date(Date.UTC(2026, 10, 20 + i)).toISOString().slice(0, 10),
      holders: { ...first.holders, value: holders },
    });
    await watchedApp(
      {
        mint: PUMP,
        seeded: [day(0, 195), day(1, 3855), day(2, 3855), day(3, 7514)],
        snapshots: [],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    const ticks = [...document.querySelectorAll('.axis-y')].map((n) =>
      Number(n.textContent.replaceAll(',', '')),
    );
    expect(ticks).toEqual([10000, 5000, 0]);
    expect(
      [...document.querySelectorAll('.axis-x')].map((n) => n.textContent),
    ).toEqual(['20 Nov', '21 Nov', '22 Nov', '23 Nov']);
  });

  it('renders a fired rule as an alert with rule, values, day and source', async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: seeded as WatchData['seeded'],
        snapshots: [],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    const item = document.querySelector('.alert');
    expect(item?.querySelector('.alert-badge')?.textContent).toBe('Replay');
    const text = item?.textContent ?? '';
    expect(text).toContain('Rule: Holders drop 10% or more');
    expect(text).toContain('8 Dec 2026 to 9 Dec 2026');
    expect(text).toContain('Source: CoinGecko');
    expect(item?.querySelectorAll('.num')).toHaveLength(2);
  });

  it('labels the chart axis off the plot and keeps a small drift small', async () => {
    const day = (i: number, holders: number) => ({
      ...first,
      day: new Date(Date.UTC(2026, 10, 20 + i)).toISOString().slice(0, 10),
      holders: { ...first.holders, value: holders },
    });
    await watchedApp(
      {
        mint: PUMP,
        seeded: [day(0, 50_000), day(1, 49_000), day(2, 48_000)],
        snapshots: [],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    const labels = [...document.querySelectorAll('.axis-y')].map((n) =>
      Number(n.textContent.replaceAll(',', '')),
    );
    const [high = 0, , low = 0] = labels;
    expect(high).toBeGreaterThanOrEqual(50_000);
    expect(low).toBeLessThanOrEqual(48_000);
    expect((high - low) / high).toBeGreaterThanOrEqual(0.1);
    expect(
      Number(document.querySelector('.axis-y')?.getAttribute('x')),
    ).toBeLessThan(68);
  });

  it('labels the last point with its own value and date', async () => {
    const day = (i: number, holders: number) => ({
      ...first,
      day: new Date(Date.UTC(2026, 10, 20 + i)).toISOString().slice(0, 10),
      holders: { ...first.holders, value: holders },
    });
    await watchedApp(
      {
        mint: PUMP,
        seeded: [day(0, 50_000), day(1, 48_328)],
        snapshots: [],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    expect(document.querySelector('.last-label')?.textContent).toBe(
      '48,328 on 21 Nov 2026, daily chart',
    );
  });

  it('dates a snapshot label by its fetch time, so a live count reads as a different reading', async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: [],
        snapshots: [
          {
            day: '2026-12-12',
            holders: 7140,
            sources: { info: first.holders.source },
          },
        ] as unknown as WatchData['snapshots'],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    expect(document.querySelector('.last-label')?.textContent).toMatch(
      /^7,140 on 12 Dec 2026, \d\d:\d\d UTC$/,
    );
  });

  it('draws every data mark in the data colour and keeps the lime for actions', () => {
    const css = readFileSync('src/web/style.css', 'utf8');
    const rule = (sel: string) =>
      new RegExp(`${sel.replaceAll('.', '\\.')} \\{[^}]*\\}`).exec(css)?.[0] ??
      '';
    for (const sel of ['.chart .trace', '.swatch', '.agent-strip'])
      expect(rule(sel)).not.toContain('--accent');
    expect(rule('.chart .trace')).toContain('var(--good)');
    expect(rule('.agent-strip')).toContain('var(--good)');
  });

  it('explains the chart colours with a legend that lists only what is drawn', async () => {
    await watchedApp(
      { mint: PUMP, seeded: daysFrom([]), snapshots: [], alerts: [] },
      () => Response.json({ alerts: [] }),
    );
    const legend = document.querySelector('.legend')?.textContent ?? '';
    expect(legend).toContain("Seeded day, from CoinGecko's holders chart");
    expect(legend).not.toContain('Watch snapshot');
    expect(legend).not.toContain('Day a rule would have fired');
  });

  it('shows when the next check is possible and keeps the earlier result and the section', async () => {
    let calls = 0;
    await watchedApp(
      { mint: PUMP, seeded: daysFrom([]), snapshots: [], alerts: [] },
      () =>
        calls++ === 0
          ? Response.json({ alerts: [] })
          : Response.json(
              {
                error: 'Check now runs at most once an hour per token',
                lastCheckedAt: '2026-12-12T02:04:30.000Z',
              },
              { status: 429 },
            ),
    );
    await click(button('Check now'));
    await until(() => document.body.textContent.includes('Checked'));
    await click(button('Check now'));
    await until(() => document.body.textContent.includes('Last checked'));
    const text = document.body.textContent;
    expect(text).toContain(
      'Last checked 02:04 UTC. Next check possible at 03:04 UTC',
    );
    expect(text).toMatch(/Checked \d\d:\d\d UTC, no alert/);
    expect(text).not.toContain('Too many requests');
    expect(text).not.toContain('Loading watch');
  });

  it('keeps the section on screen while a check reloads it', async () => {
    let finish: (r: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    let reads = 0;
    const data: WatchData = {
      mint: PUMP,
      seeded: daysFrom([]),
      snapshots: [],
      alerts: [],
    };
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
      'GET /api/watch': () => {
        reads += 1;
        return Response.json(data);
      },
      'POST /api/watch/run': () => pending as unknown as Response,
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => button('Check now') !== undefined);
    await click(button('Check now'));
    await act(() => {
      finish(Response.json({ alerts: [] }));
    });
    expect(document.body.textContent).not.toContain('Loading watch');
    await until(() => reads === 2);
    expect(document.body.textContent).not.toContain('Loading watch');
  });

  it('says the cadence once, as one snapshot a day and one check an hour', async () => {
    await watchedApp(
      { mint: PUMP, seeded: daysFrom([]), snapshots: [], alerts: [] },
      () => Response.json({ alerts: [] }),
    );
    expect(document.body.textContent).toContain(
      'The watch takes one snapshot a day. Check now runs at most once an hour per token.',
    );
  });

  it('labels Check now while it runs, then says when it checked and what it found', async () => {
    let finish: (r: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    await watchedApp(
      { mint: PUMP, seeded: daysFrom([]), snapshots: [], alerts: [] },
      () => pending as unknown as Response,
    );
    await click(button('Check now'));
    expect(button('Checking...')).toBeDefined();
    await act(() => {
      finish(Response.json({ alerts: [alert] }));
    });
    await until(() => button('Check now') !== undefined);
    expect(document.body.textContent).toMatch(
      /Checked \d\d:\d\d UTC, 1 alert found/,
    );
  });
});

function reply(text: string) {
  return Response.json({
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
  });
}

function dump(storage: Storage): string[] {
  return Array.from({ length: storage.length }, (_, i) => {
    const key = storage.key(i) ?? '';
    return `${key}=${storage.getItem(key) ?? ''}`;
  });
}

const SECRET = 'sk-test-secret-key-0123';

describe('the update and the bring-your-own-key rewrite', () => {
  const open = async (provider: Handler) => {
    const { fetchFn, calls } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
      'POST /v1/messages': provider,
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('.update') !== null);
    await click(document.querySelector('summary'));
    await type(document.querySelector('input[type=password]'), SECRET);
    await click(button('Reword'));
    return calls;
  };

  it('numbers the footnotes of the drafted update', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(paged),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('.update') !== null);
    const notes = [...document.querySelectorAll('.footnotes li')];
    expect(notes.length).toBeGreaterThan(0);
    expect(notes[0]?.textContent).toMatch(/^1 .+, CoinGecko, /);
    expect(document.querySelector('.sources summary')?.textContent).toMatch(
      /^All figures: CoinGecko, /,
    );
    expect(document.querySelector('.sources')?.hasAttribute('open')).toBe(
      false,
    );
    expect(notes[0]?.textContent).not.toContain('/onchain/');
    expect(document.querySelector('.footnotes a')?.getAttribute('href')).toBe(
      PAGE,
    );
    expect(document.querySelector('.update p sup')?.textContent).toBe('1');
    expect(document.querySelector('.update')?.textContent).not.toContain('[1]');
  });

  it('rewrites on the site with no key and names the model', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
      'POST /api/reword': (_url, init) => {
        const { lines } = JSON.parse(init?.body as string) as {
          lines: string[];
        };
        return Response.json({
          reply: ['Sailor is steady.', ...lines.slice(1)].join('\n'),
          model: 'Test model',
        });
      },
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('.update') !== null);
    await until(() =>
      document.body.textContent.includes(
        'Reworded by Test model on Cloudflare Workers AI',
      ),
    );
  });

  it('shows no AI version when the reply is the draft apart from whitespace', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
      'POST /api/reword': (_url, init) => {
        const { lines } = JSON.parse(init?.body as string) as {
          lines: string[];
        };
        return Response.json({
          reply: [lines[0]?.replace(' ', '  '), ...lines.slice(1)].join('\n'),
          model: 'Test model',
        });
      },
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('.update') !== null);
    await new Promise((r) => setTimeout(r, 100));
    expect(document.body.textContent).not.toContain('AI version');
    expect(button('Use the AI version')).toBeUndefined();
  });

  it('signs the original draft until the reader picks the AI version', async () => {
    const { fetchFn, calls } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
      'POST /api/reword': (_url, init) => {
        const { lines } = JSON.parse(init?.body as string) as {
          lines: string[];
        };
        return Response.json({
          reply: ['Sailor is steady.', ...lines.slice(1)].join('\n'),
          model: 'Test model',
        });
      },
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => button('Use the AI version') !== undefined);
    const signed = () =>
      document.querySelector<HTMLTextAreaElement>('.sign textarea')?.value;
    const original = signed();
    expect(original).toContain('Sailor update: here is how traders see us');
    expect(document.body.textContent).toContain(
      'Reworded by Test model on Cloudflare Workers AI. Every number checked against CoinGecko.',
    );
    await click(button('Use the AI version'));
    expect(signed()).not.toBe(original);
    expect(signed()).not.toContain('here is how traders see us');
    expect(signed()).toContain('Sailor is steady.');
    await click(button('Use the original draft'));
    expect(signed()).toBe(original);
    expect(calls.filter((c) => c.url.pathname === '/api/reword')).toHaveLength(
      1,
    );
  });

  it('asks for one rewrite when the cohort arrives after the first draft', async () => {
    const { fetchFn, calls } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json(cohort),
      'POST /api/reword': () =>
        Response.json({ error: 'busy' }, { status: 429 }),
    });
    const slow = ((input: URL | string, init?: RequestInit) =>
      String(input).includes('/api/cohort')
        ? new Promise((r) => setTimeout(r, 60)).then(() => fetchFn(input, init))
        : fetchFn(input, init)) as typeof fetch;
    await mount({ fetchFn: slow });
    await click(button('Sailor'));
    await until(() => calls.some((c) => c.url.pathname === '/api/reword'));
    await new Promise((r) => setTimeout(r, 150));
    expect(calls.filter((c) => c.url.pathname === '/api/reword')).toHaveLength(
      1,
    );
  });

  it('keeps the draft and says why when the site AI is busy', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
      'POST /api/reword': () =>
        Response.json({ error: 'busy for today' }, { status: 429 }),
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('.update') !== null);
    await until(() => document.querySelector('.notice[role=status]') !== null);
    expect(document.querySelector('.notice')?.textContent).toContain(
      'busy for today',
    );
  });

  it('shows the blocked numbers when the rewrite is not used', async () => {
    await open((_url, init) => {
      const { messages } = JSON.parse(init?.body as string) as {
        messages: { content: string }[];
      };
      const tail = (messages[0]?.content ?? '').split('\n').slice(1);
      return reply(['Sailor grew 777% this week.', ...tail].join('\n'));
    });
    await until(() => document.body.textContent.includes('Blocked numbers'));
    const notice = document.querySelector('.notice[role=status]');
    expect(notice?.textContent).toContain('not used');
    expect(notice?.textContent).toContain('Blocked numbers');
    expect(notice?.textContent).toContain('777');
    expect(document.querySelector('.update')?.textContent).not.toContain('777');
  });

  it('shows the plain draft with no error line when the site AI reply is rejected', async () => {
    const { fetchFn, calls } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
      'POST /api/reword': (_url, init) => {
        const { lines } = JSON.parse(init?.body as string) as {
          lines: string[];
        };
        return Response.json({
          reply: ['Sailor grew 777% this week.', ...lines.slice(1)].join('\n'),
          model: 'Test model',
        });
      },
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => calls.some((c) => c.url.pathname === '/api/reword'));
    await new Promise((r) => setTimeout(r, 100));
    expect(document.querySelector('.update')).not.toBeNull();
    expect(document.querySelector('.notice[role=status]')).toBeNull();
    expect(document.body.textContent).not.toContain('outside the evidence');
  });

  it('keeps the key out of storage and away from our own API', async () => {
    const calls = await open(() => reply('nope'));
    await until(() => calls.some((c) => c.url.pathname === '/v1/messages'));
    const everything = JSON.stringify({
      local: dump(localStorage),
      session: dump(sessionStorage),
      cookie: document.cookie,
    });
    expect(everything).not.toContain(SECRET);
    const own = calls.filter((c) => c.url.pathname.startsWith('/api/'));
    expect(own.length).toBeGreaterThan(0);
    for (const call of own)
      expect(JSON.stringify([call.url.href, call.init])).not.toContain(SECRET);
    const provider = calls.find((c) => c.url.pathname === '/v1/messages');
    expect(JSON.stringify(provider?.init)).toContain(SECRET);
    expect(document.querySelector('input[type=password]')).not.toBeNull();
  });
});

describe('signing', () => {
  const signature = '5'.repeat(88);
  const signer: MemoSigner = {
    wallets: () => [{ name: 'Test Wallet' }],
    sign: vi.fn(() => Promise.resolve(signature)),
  };

  it('shows the signature, an Explorer link and a verify link', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn, signer });
    await click(button('Sailor'));
    await until(() => button('Sign with Test Wallet') !== undefined);
    const network = document.querySelector('.sign select');
    await act(() => {
      (network as HTMLSelectElement).value = 'devnet';
      network?.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(document.querySelector('.sign .wallet-ready')?.textContent).toBe(
      'Wallet ready: Test Wallet',
    );
    await click(button('Sign with Test Wallet'));
    await until(() => document.querySelector('.sign .signed') !== null);
    expect(document.querySelector('.signed-title')?.textContent).toBe(
      'Signed on Devnet',
    );
    expect(signer.sign).toHaveBeenCalledWith(
      { name: 'Test Wallet' },
      'devnet',
      PUMP,
      expect.stringContaining('Sailor'),
    );
    const links = [...document.querySelectorAll('.sign a')].map((a) =>
      a.getAttribute('href'),
    );
    expect(links).toContain(
      `https://explorer.solana.com/tx/${signature}?cluster=devnet`,
    );
    expect(links).toContain(`/verify?sig=${signature}&cluster=devnet`);
  });

  const rpc = fixtureFetch();
  const withRpc = (mirror: Mirror) => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(mirror),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    const both: typeof fetch = (input, init) =>
      /publicnode|solana\.com/.test(
        input instanceof Request ? input.url : String(input),
      )
        ? rpc(input, init)
        : fetchFn(input, init);
    return both;
  };

  it('says which wallet the verify page will accept before signing', async () => {
    await mount({ fetchFn: withRpc(sailor), signer });
    await click(button('Sailor'));
    await until(() =>
      (document.querySelector('.sign')?.textContent ?? '').includes(
        'can sign.',
      ),
    );
    expect(document.querySelector('.sign')?.textContent).toContain(
      "Only the token's authorised signer, its creator (BVFd...TwFg), can sign.",
    );
  });

  it('says plainly when no wallet can match the token', async () => {
    await mount({
      fetchFn: withRpc({ ...sailor, mint: CLASSIC_MINT }),
      signer,
    });
    await click(button('Sailor'));
    await until(() =>
      (document.querySelector('.sign')?.textContent ?? '').includes(
        'No wallet can match',
      ),
    );
    expect(document.querySelector('.sign')?.textContent).not.toContain(
      'can sign',
    );
  });

  it('shows Copied for two seconds after copying the text', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    await mount({ fetchFn: withRpc(sailor), signer });
    await click(button('Sailor'));
    await until(() => button('Copy text') !== undefined);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await act(async () => {
        button('Copy text')?.click();
        await Promise.resolve();
      });
      expect(button('Copied')).toBeDefined();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(button('Copy text')).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('defaults to the cluster the mirrored mint lives on', async () => {
    const sign = vi.fn(() => Promise.resolve(signature));
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({
      fetchFn,
      signer: { wallets: () => [{ name: 'Test Wallet' }], sign },
    });
    await click(button('Sailor'));
    await until(() => button('Sign with Test Wallet') !== undefined);
    await click(button('Sign with Test Wallet'));
    await until(() => document.querySelector('.sign .signed') !== null);
    expect(sign).toHaveBeenCalledWith(
      { name: 'Test Wallet' },
      'mainnet-beta',
      PUMP,
      expect.any(String),
    );
  });

  it('signs with a registered Wallet Standard wallet by default', async () => {
    const { wallet, signAndSendTransaction } = fakeWallet();
    const unregister = getWallets().register(wallet);
    try {
      const api = router({
        'GET /api/mirror': mirrorRoute(sailor),
        'GET /api/watch': notWatched,
        'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
      });
      const rpc = fixtureFetch((_cluster, method) =>
        method === 'getLatestBlockhash'
          ? recorded('devnet', method, 'latest')
          : undefined,
      );
      const fetchFn = ((input: URL | string, init?: RequestInit) =>
        String(input).startsWith('http')
          ? rpc(input, init)
          : api.fetchFn(input, init)) as typeof fetch;
      await mount({ fetchFn });
      await click(button('Sailor'));
      await until(() => button('Sign with Fake') !== undefined);
      await click(button('Sign with Fake'));
      await until(() => document.querySelector('.sign .signed') !== null);
      expect(signAndSendTransaction).toHaveBeenCalledOnce();
      const links = [...document.querySelectorAll('.sign a')].map((a) =>
        a.getAttribute('href'),
      );
      const sig = '1'.repeat(64);
      expect(links).toContain(`https://explorer.solana.com/tx/${sig}`);
      expect(links).toContain(`/verify?sig=${sig}&cluster=mainnet-beta`);
    } finally {
      unregister();
    }
  });

  it('signs on mainnet and the share link verifies against a host that refuses browser origins on api.mainnet-beta', async () => {
    const { wallet } = fakeWallet();
    const unregister = getWallets().register(wallet);
    const hosts: string[] = [];
    const memoTx = structuredClone(
      recorded(
        'mainnet-beta',
        'getTransaction',
        '2zYez94ehw5YsTvi47rRkXJSUgHn2wZuwT2rUVbg8Pp9NrstnuoRQaqTqDQpYcrNVCML2UCjiiHQasdZ7zuSeRjK',
      ),
    ) as {
      result: {
        transaction: {
          message: { instructions: { programId: string; parsed: string }[] };
        };
      };
    };
    const memo = memoTx.result.transaction.message.instructions.find(
      (ix) => ix.programId === 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr',
    );
    if (memo === undefined) throw new Error('fixture has no memo');
    memo.parsed = await buildMemo(PUMP, 'signed text');
    const sig = '1'.repeat(64);
    const rpc = fixtureFetch((cluster, method, key) => {
      if (method === 'getLatestBlockhash')
        return recorded('devnet', method, 'latest');
      return cluster === 'mainnet-beta' &&
        method === 'getTransaction' &&
        key === sig
        ? memoTx
        : undefined;
    });
    const hostAware = ((input: URL | string, init?: RequestInit) => {
      const host = new URL(String(input), 'http://localhost').host;
      if (host === 'localhost') return api.fetchFn(input, init);
      hosts.push(host);
      return host === 'api.mainnet-beta.solana.com'
        ? Promise.resolve(new Response('Access forbidden', { status: 403 }))
        : rpc(input, init);
    }) as typeof fetch;
    const api = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    try {
      const first = await mount({ fetchFn: hostAware });
      await click(button('Sailor'));
      await until(() => button('Sign with Fake') !== undefined);
      await click(button('Sign with Fake'));
      await until(() => document.querySelector('.sign .signed') !== null);
      const link = [...document.querySelectorAll('.sign a')]
        .map((a) => a.getAttribute('href'))
        .find((href) => href?.startsWith('/verify'));
      render(null, first);
      first.remove();
      await mount({
        fetchFn: hostAware,
        location: {
          pathname: '/verify',
          search: link?.slice('/verify'.length) ?? '',
        },
      });
      await until(() => document.querySelector('.facts') !== null);
      expect(
        [...document.querySelectorAll('.facts code')].map((el) =>
          el.getAttribute('title'),
        ),
      ).toContain(PUMP);
      expect(hosts).not.toContain('api.mainnet-beta.solana.com');
    } finally {
      unregister();
    }
  });

  it('warns that a devnet signature verifies only a devnet token', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    const warning = 'A devnet signature verifies only a devnet token.';
    await mount({ fetchFn, signer });
    await click(button('Sailor'));
    await until(() => button('Sign with Test Wallet') !== undefined);
    expect(document.body.textContent).not.toContain(warning);
    const network = document.querySelector('.sign select');
    await act(() => {
      (network as HTMLSelectElement).value = 'devnet';
      network?.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(document.querySelector('.sign')?.textContent).toContain(warning);
  });

  it('shows a wallet that registers after the sign view mounts', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('.sign') !== null);
    expect(button('Sign with Fake')).toBeUndefined();
    let unregister: (() => void) | undefined;
    await act(() => {
      unregister = getWallets().register(fakeWallet().wallet);
    });
    try {
      await until(() => button('Sign with Fake') !== undefined);
    } finally {
      unregister?.();
    }
  });

  it('shows one line and the signed example when no wallet is installed', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('.sign') !== null);
    expect(document.querySelector('.sign-button')).toBeNull();
    expect(document.querySelector('.sign select')).toBeNull();
    const example = [...document.querySelectorAll('.sign a')].find(
      (a) => a.textContent === 'See a signed devnet example',
    );
    expect(example?.getAttribute('href')).toBe(EXAMPLE_VERIFY);
    expect(document.querySelector('.sign .notice')).toBeNull();
  });
});

describe('the verify view', () => {
  it('verifies the devnet demo in the browser and checks pasted text locally', async () => {
    const hosts: string[] = [];
    const rpc = fixtureFetch();
    const fetchFn: typeof fetch = (input, init) => {
      hosts.push(new URL(input instanceof Request ? input.url : input).host);
      return rpc(input, init);
    };
    await mount({
      fetchFn,
      location: {
        pathname: '/verify',
        search: `?sig=${devnet.update.signature}&cluster=devnet`,
      },
    });
    expect(document.body.textContent).toContain('runs in your browser');
    await until(() => document.querySelector('.facts') !== null);
    const full = [...document.querySelectorAll('.facts code')].map((el) =>
      el.getAttribute('title'),
    );
    expect(full).toContain(devnet.mint);
    expect(full).toContain(devnet.authority);
    expect(document.querySelector('.verdict')?.textContent).toContain(
      "the token's authorised signer, its update authority",
    );
    expect(new Set(hosts)).toEqual(new Set(['api.devnet.solana.com']));
    const calls = hosts.length;
    await type(document.querySelector('textarea'), devnet.update.text);
    await click(button('Check text'));
    await until(
      () => document.querySelector('.verdict.text.verified') !== null,
    );
    await type(document.querySelector('textarea'), 'edited');
    expect(document.querySelector('.verdict.text.verified')).toBeNull();
    await click(button('Check text'));
    await until(() => document.body.textContent.includes('does not match'));
    expect(hosts).toHaveLength(calls);
  });

  it('links to Solana Explorer when mainnet history no longer holds the transaction', async () => {
    const sig = '1'.repeat(64);
    await mount({
      fetchFn: fixtureFetch(),
      location: {
        pathname: '/verify',
        search: `?sig=${sig}&cluster=mainnet-beta`,
      },
    });
    await until(() => document.querySelector('[role="alert"]') !== null);
    expect(document.body.textContent).toContain('keeps only recent history');
    const link = [...document.querySelectorAll('a')].find((a) =>
      a.getAttribute('href')?.startsWith('https://explorer.solana.com/tx/'),
    );
    expect(link?.getAttribute('href')).toBe(
      `https://explorer.solana.com/tx/${sig}`,
    );
  });

  it('keeps the plain message and no Explorer link on devnet', async () => {
    const sig = '1'.repeat(64);
    await mount({
      fetchFn: fixtureFetch((cluster, method) =>
        cluster === 'devnet' && method === 'getTransaction'
          ? { jsonrpc: '2.0', id: 1, result: null }
          : undefined,
      ),
      location: { pathname: '/verify', search: `?sig=${sig}&cluster=devnet` },
    });
    await until(() => document.querySelector('[role="alert"]') !== null);
    expect(document.body.textContent).toContain(
      'No such transaction on devnet.',
    );
    expect(document.body.textContent).not.toContain('keeps only recent');
    expect(
      document.querySelector('a[href^="https://explorer.solana"]'),
    ).toBeNull();
  });

  it('links to the example recorded in deployments/devnet.json', async () => {
    await mount({
      fetchFn: router({}).fetchFn,
      location: { pathname: '/verify', search: '' },
    });
    const link = [...document.querySelectorAll('a')].find(
      (a) => a.textContent === 'See a devnet example',
    );
    expect(link?.getAttribute('href')).toBe(EXAMPLE_VERIFY);
    const url = new URL(EXAMPLE_VERIFY, 'http://x');
    expect(url.pathname).toBe('/verify');
    expect(url.searchParams.get('sig')).toBe(devnet.update.signature);
    expect(url.searchParams.get('cluster')).toBe('devnet');
    expect(document.body.textContent).toContain(
      'devnet test token signed by its own update authority',
    );
  });

  it('hides the example link on the example itself and links the explorer', async () => {
    await mount({
      fetchFn: fixtureFetch(),
      location: new URL(EXAMPLE_VERIFY, 'http://x'),
    });
    await until(() => document.querySelector('.facts') !== null);
    expect(document.body.textContent).not.toContain('devnet example');
    const hrefs = [...document.querySelectorAll('.facts a')].map((a) =>
      a.getAttribute('href'),
    );
    const cluster = '?cluster=devnet';
    expect(hrefs).toEqual([
      `https://explorer.solana.com/tx/${devnet.update.signature}${cluster}`,
      `https://explorer.solana.com/address/${devnet.mint}${cluster}`,
      `https://explorer.solana.com/address/${devnet.authority}${cluster}`,
    ]);
    expect(
      document.querySelector('.facts')?.nextElementSibling?.className,
    ).not.toBe('muted');
    expect(document.querySelector('.verdict [role=status]')?.textContent).toBe(
      "Signed by the token's authorised signer, its update authority.",
    );
    expect(document.querySelector('.verdict.text')).toBeNull();
    await click(button('Paste the example text'));
    await until(
      () => document.querySelector('.verdict.text.verified') !== null,
    );
    expect(document.querySelector('.result')).toBeNull();
  });

  it('badges the devnet cluster on the title only and explains the test token', async () => {
    await mount({
      fetchFn: fixtureFetch(),
      location: new URL(EXAMPLE_VERIFY, 'http://x'),
    });
    await until(() => document.querySelector('.facts') !== null);
    expect(document.querySelector('#verify-h .badge')?.textContent).toBe(
      'Devnet',
    );
    expect(document.querySelector('.facts .badge')).toBeNull();
    const note = document.querySelector('.devnet-note')?.textContent ?? '';
    expect(note).toContain("Solana's practice network");
    expect(note).toContain('CoinGecko has no prices');
    expect(note).toContain('total supply');
  });

  it('makes Check text the one primary button and the helpers plain links', async () => {
    await mount({
      fetchFn: fixtureFetch(),
      location: new URL(EXAMPLE_VERIFY, 'http://x'),
    });
    await until(() => document.querySelector('.facts') !== null);
    expect(button('Check text')?.className).toBe('');
    expect(button('Paste the example text')?.className).toBe('link');
    expect(button('Try a tampered copy')?.className).toBe('link');
  });

  it('shows a big verdict that turns from verified to does not match', async () => {
    await mount({
      fetchFn: fixtureFetch(),
      location: new URL(EXAMPLE_VERIFY, 'http://x'),
    });
    await until(() => document.querySelector('.verdict.signer') !== null);
    expect(document.querySelector('.verdict.text')).toBeNull();
    await click(button('Paste the example text'));
    await until(
      () => document.querySelector('.verdict.text.verified') !== null,
    );
    expect(
      document.querySelector('.verdict.text .verdict-title')?.textContent,
    ).toBe('Verified');
    const check = button('Check text') as Node;
    const shown = document.querySelector('.verdict.text') as Node;
    expect(
      check.compareDocumentPosition(shown) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await click(button('Try a tampered copy'));
    await until(() => document.querySelector('.verdict.mismatch') !== null);
    expect(
      document.querySelector('.verdict.text .verdict-title')?.textContent,
    ).toBe('Does not match');
  });

  it('accepts the signed text with a trailing newline', async () => {
    await mount({
      fetchFn: fixtureFetch(),
      location: new URL(EXAMPLE_VERIFY, 'http://x'),
    });
    await until(() => document.querySelector('.facts') !== null);
    await type(document.querySelector('textarea'), devnet.update.text + '\n');
    await click(button('Check text'));
    await until(
      () => document.querySelector('.verdict.text.verified') !== null,
    );
  });

  it('says in plain words when the signature has the wrong size', async () => {
    await mount({
      fetchFn: fixtureFetch((cluster, method) =>
        cluster === 'devnet' && method === 'getTransaction'
          ? {
              jsonrpc: '2.0',
              id: 1,
              error: { code: -32602, message: 'Invalid param: WrongSize' },
            }
          : undefined,
      ),
      location: { pathname: '/verify', search: '?sig=abc&cluster=devnet' },
    });
    await until(() => document.querySelector('[role="alert"]') !== null);
    expect(document.body.textContent).toContain(
      'That is not a valid transaction signature.',
    );
    expect(document.body.textContent).not.toContain('WrongSize');
  });

  it('leaves the example box empty and offers the text and a tampered copy', async () => {
    await mount({
      fetchFn: fixtureFetch(),
      location: new URL(EXAMPLE_VERIFY, 'http://x'),
    });
    await until(() => document.querySelector('.facts') !== null);
    const box = document.querySelector('textarea');
    expect(box?.value).toBe('');
    expect(box?.getAttribute('placeholder')).toBe('Paste the posted text');
    await click(button('Paste the example text'));
    await until(
      () => document.querySelector('.verdict.text.verified') !== null,
    );
    expect(box?.value).toBe(devnet.update.text);
    expect(document.body.textContent).toContain(
      'This is exactly the text that was signed.',
    );
    await click(button('Try a tampered copy'));
    await until(() => document.body.textContent.includes('does not match'));
    expect(box?.value).toContain('1,000,001');
    expect(box?.value).not.toBe(devnet.update.text);
  });

  it('offers no example buttons on another signature', async () => {
    const memoTx = structuredClone(
      recorded('mainnet-beta', 'getTransaction', MEMO_SIG),
    ) as {
      result: {
        transaction: {
          message: { instructions: { programId: string; parsed: string }[] };
        };
      };
    };
    const memo = memoTx.result.transaction.message.instructions.find(
      (ix) => ix.programId === 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr',
    );
    if (memo === undefined) throw new Error('fixture has no memo');
    memo.parsed = await buildMemo(PUMP, 'another text');
    await mount({
      fetchFn: fixtureFetch((_cluster, method, key) =>
        method === 'getTransaction' && key === MEMO_SIG ? memoTx : undefined,
      ),
      location: {
        pathname: '/verify',
        search: `?sig=${MEMO_SIG}&cluster=mainnet-beta`,
      },
    });
    await until(() => document.querySelector('.facts') !== null);
    expect(button('Paste the example text')).toBeUndefined();
    expect(button('Try a tampered copy')).toBeUndefined();
  });

  it.each([
    'Price $0.00000783 [1], Volume $783.31 [2], 24 traders.',
    'Supply 1,000,000 [1]',
    'no digits here',
  ])('changes a text whatever its figures look like: %s', (text) => {
    expect(tampered(text)).not.toBe(text);
  });
  it('shows a message for an empty verify submit and none for a filled one', async () => {
    await mount({
      fetchFn: router({}).fetchFn,
      location: { pathname: '/verify', search: '' },
    });
    const form = document.querySelector<HTMLFormElement>('form.verify-form');
    if (form === null) throw new Error('missing form');
    const submit = (): boolean => {
      const event = new Event('submit', { bubbles: true, cancelable: true });
      form.dispatchEvent(event);
      return event.defaultPrevented;
    };
    await act(() => {
      expect(submit()).toBe(true);
    });
    expect(document.querySelector('[role=alert]')?.textContent).toBe(
      'Paste a transaction signature first.',
    );
    await type(form.querySelector('input'), 'abc');
    expect(document.querySelector('[role=alert]')).toBeNull();
    await act(() => {
      expect(submit()).toBe(false);
    });
  });

  it('puts the example above the form, names the networks and says who posts the signature', async () => {
    await mount({
      fetchFn: router({}).fetchFn,
      location: { pathname: '/verify', search: '' },
    });
    expect(document.body.textContent).toContain('the team posts');
    const form = document.querySelector('form.verify-form');
    const link = document.querySelector('a.button');
    expect(link?.getAttribute('href')).toBe(EXAMPLE_VERIFY);
    expect(link?.compareDocumentPosition(form as Node) ?? 0).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(
      [...(form?.querySelectorAll('option') ?? [])].map((o) => o.textContent),
    ).toEqual(['Mainnet', 'Devnet']);
  });

  it('links back to the token finder from the verify header', async () => {
    await mount({
      fetchFn: router({}).fetchFn,
      location: { pathname: '/verify', search: '' },
    });
    const link = document.querySelector('header p a[href="/"]');
    expect(link?.textContent).toBe('Check a token');
    expect(document.querySelector('header a[href="/verify"]')).toBeNull();
  });

  it('rejects a link with an unknown network', async () => {
    await mount({
      fetchFn: router({}).fetchFn,
      location: { pathname: '/verify', search: '?sig=abc&cluster=testnet' },
    });
    expect(document.querySelector('[role=alert]')).not.toBeNull();
  });

  it('explains the bare page and offers a signature field and a network', async () => {
    await mount({
      fetchFn: router({}).fetchFn,
      location: { pathname: '/verify', search: '' },
    });
    expect(document.querySelector('[role=alert]')).toBeNull();
    expect(document.body.textContent).toContain('Paste the signature');
    const form = document.querySelector('form.verify-form');
    expect(form?.getAttribute('action')).toBe('/verify');
    expect(form?.getAttribute('method')).toBe('get');
    expect(form?.querySelector('input')?.getAttribute('name')).toBe('sig');
    expect(
      [...(form?.querySelectorAll('option') ?? [])].map((o) => o.value),
    ).toEqual(['mainnet-beta', 'devnet']);
  });

  it('links to the verify page from the main page header', async () => {
    await mount({ fetchFn: router({}).fetchFn });
    const link = document.querySelector('header a[href="/verify"]');
    expect(link?.textContent).toBe('Verify an update');
  });
});

describe('review fixes', () => {
  it('hides the peer comparison when the worker has no cohort route', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () =>
        Response.json({ error: 'not found' }, { status: 404 }),
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('.update') !== null);
    await until(
      () => !document.body.textContent.includes('Loading peer comparison'),
    );
    expect(document.body.textContent).not.toContain('peer comparison');
    expect(document.body.textContent).not.toContain('CoinGecko has no data');
  });

  it('shows the exact signed text in a read-only field', async () => {
    let signed = '';
    const signer: MemoSigner = {
      wallets: () => [{ name: 'W' }],
      sign: (_w, _c, _m, text) => {
        signed = text;
        return Promise.resolve('5'.repeat(88));
      },
    };
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn, signer });
    await click(button('Sailor'));
    await until(() => button('Sign with W') !== undefined);
    await click(button('Sign with W'));
    await until(() => signed !== '');
    const field =
      document.querySelector<HTMLTextAreaElement>('textarea[readonly]');
    expect(field?.value).toBe(signed);
  });
});

describe('the home page', () => {
  const rows = [
    { at: '2026-12-11T10:00:00.000Z', mint: PUMP, text: 'Snapshot taken' },
  ];

  it('leads with the headline for token teams and lists what the agent did', async () => {
    const { fetchFn } = router({
      'GET /api/activity': () => Response.json({ rows }),
    });
    await mount({ fetchFn });
    expect(document.querySelector('.headline')?.textContent).toBe(HERO_LINE);
    await until(() => document.querySelector('.activity li') !== null);
    const item = document.querySelector('.activity li');
    expect(item?.textContent).toContain('Snapshot taken');
    expect(item?.querySelector('a')?.getAttribute('href')).toBe(
      `/?mint=${PUMP}`,
    );
  });

  it('says the agent has not run yet when the activity list is empty', async () => {
    const { fetchFn } = router({
      'GET /api/activity': () => Response.json({ rows: [] }),
    });
    await mount({ fetchFn });
    await until(() => document.querySelector('#activity-h') !== null);
    expect(document.querySelector('.agent-log')?.textContent).toContain(
      'No runs yet',
    );
    expect(document.querySelector('.activity')).toBeNull();
  });

  it('marks an alert row in the activity list', async () => {
    const { fetchFn } = router({
      'GET /api/activity': () =>
        Response.json({
          rows: [
            {
              at: '2026-12-12T00:36:00.000Z',
              mint: PUMP,
              text: 'Holders fell',
            },
            {
              at: '2026-12-12T00:36:00.000Z',
              mint: PUMP,
              text: 'Snapshot taken',
            },
          ],
        }),
    });
    await mount({ fetchFn });
    await until(() => document.querySelector('.activity li') !== null);
    const items = [...document.querySelectorAll('.activity li')];
    expect(items.map((li) => li.classList.contains('alerted'))).toEqual([
      true,
      false,
    ]);
  });

  it('opens a deep link on the mirror and fetches no activity', async () => {
    const { fetchFn, calls } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json(cohort),
    });
    await mount({
      fetchFn,
      location: { pathname: '/', search: `?mint=${PUMP}` },
    });
    await until(() => document.querySelector('.grid') !== null);
    expect(document.querySelector('.activity')).toBeNull();
    expect(calls.some((c) => c.url.pathname === '/api/activity')).toBe(false);
    expect(
      calls.find((c) => c.url.pathname === '/api/mirror')?.url.search,
    ).toBe(`?mint=${PUMP}`);
  });

  it('shows the token heading, then the peer rank, then the figures', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json(cohort),
    });
    await mount({
      fetchFn,
      location: { pathname: '/', search: `?mint=${PUMP}` },
    });
    await until(
      () =>
        document.querySelector('#cohort-h') !== null &&
        document.querySelector('.grid') !== null,
    );
    const follows = (a: string, b: string) =>
      document
        .querySelector(a)
        ?.compareDocumentPosition(document.querySelector(b) as Node);
    expect(
      (follows('#mirror-h', '.grid') ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      (follows('.grid', '#cohort-h') ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('moves the mint search into the top bar once a token is open', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
      'GET /api/activity': () => Response.json({ rows: [] }),
    });
    await mount({ fetchFn });
    expect(document.querySelector('header .finder')).toBeNull();
    expect(document.querySelector('.hero .finder')).not.toBeNull();
    await click(button('Sailor'));
    await until(() => document.querySelector('.grid') !== null);
    expect(document.querySelector('header .finder input')).not.toBeNull();
    expect(document.querySelector('.hero')).toBeNull();
  });

  it('puts the late peer card after the figures so nothing read moves', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => new Promise<Response>(() => undefined) as never,
    });
    await mount({
      fetchFn,
      location: { pathname: '/', search: `?mint=${PUMP}` },
    });
    await until(() => document.querySelector('.grid') !== null);
    const slot = document.querySelector('.peers');
    expect(slot).not.toBeNull();
    expect(
      (document.querySelector('.grid')?.compareDocumentPosition(slot as Node) ??
        0) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(document.body.textContent).toContain('Loading peer comparison');
  });

  it('writes the mint to the address bar and follows Back', async () => {
    window.history.replaceState(null, '', '/');
    const { fetchFn, calls } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/activity': () => Response.json({ rows: [] }),
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('.grid') !== null);
    expect(window.location.search).toBe(`?mint=${PUMP}`);
    await act(() => {
      window.history.back();
      return new Promise((r) => setTimeout(r, 20));
    });
    await until(() => document.querySelector('.grid') === null);
    expect(
      document.querySelector<HTMLInputElement>('.finder input')?.value,
    ).toBe('');
    expect(
      calls.filter(
        (c) =>
          c.url.pathname === '/api/mirror' &&
          c.url.searchParams.get('mint') === PUMP,
      ).length,
    ).toBeGreaterThan(0);
  });

  it('checks the address format before any fetch', async () => {
    const { fetchFn, calls } = router({
      'GET /api/activity': () => Response.json({ rows: [] }),
    });
    await mount({ fetchFn });
    await type(document.querySelector('.finder input'), 'hello');
    await act(() => {
      document
        .querySelector('form.finder')
        ?.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
    });
    expect(document.querySelector('[role=alert]')?.textContent).toBe(
      'That is not a Solana mint address.',
    );
    expect(
      calls.some(
        (c) =>
          c.url.pathname === '/api/mirror' &&
          c.url.searchParams.get('mint') === 'hello',
      ),
    ).toBe(false);
  });
});

describe('the page entry', () => {
  it('clears the static crawler text before it renders the app', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(Response.json({ rows: [] }))),
    );
    document.body.innerHTML = '<div id="app"><p id="static">crawler</p></div>';
    try {
      await import('../../src/web/main');
      await until(() => document.querySelector('h1') !== null);
      expect(document.querySelector('#static')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      document.body.innerHTML = '';
    }
  });
});
