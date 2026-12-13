// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'preact/test-utils';
import { getWallets } from '@wallet-standard/app';
import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Alert } from '../../src/shared/watch-diff';
import devnet from '../../deployments/devnet.json';
import {
  type Chart,
  type CohortResult,
  type Mirror,
  type MemoSigner,
  type WatchData,
} from '../../src/web/api';
import { buildMemo } from '../../src/shared/attest';
import { HERO_LINE, TAGLINE } from '../../src/shared/claim';
import { formatUtc } from '../../src/shared/cohort-wording';
import type { CompareResult, ComparePool } from '../../src/shared/compare';
import type { Figure } from '../../src/shared/evidence';
import { formatFigure } from '../../src/shared/format';
import { App, EXAMPLE_VERIFY, EXAMPLES } from '../../src/web/app';
import { formatAge } from '../../src/web/trading-view';
import { tampered } from '../../src/web/verify-view';
import { fakeWallet } from '../fake-wallet';
import { reworded } from '../helpers';
import { fixtureFetch, recorded } from '../rpc-fixtures';
import dbcMirror from './fixtures/mirror-meteora-dbc.json';
import pumpMirror from './fixtures/mirror-pump-fun.json';
import seeded from './fixtures/seeded-pump-fun.json';

vi.stubGlobal('IntersectionObserver', undefined);

const sailor = pumpMirror as Mirror;
const kosmo = dbcMirror as Mirror;
const [PUMP, DBC] = [sailor.mint, EXAMPLES[1].mint];
const HEART = EXAMPLES[0].mint;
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

const notWatched: Handler = () => Response.json(null);

let host: HTMLElement | undefined;

async function mount(props: Parameters<typeof App>[0]) {
  if (host) {
    render(null, host);
    host.remove();
    window.history.replaceState(null, '', '/');
  }
  const el = document.createElement('div');
  host = el;
  document.body.append(el);
  await act(() => {
    render(<App {...props} />, el);
  });
  return el;
}

async function until(check: () => boolean) {
  for (let i = 0; i < 150 && !check(); i += 1)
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

describe('the header stat strip', () => {
  const valueOf = (mirror: Mirror): Figure => {
    const found = mirror.figures.find((f) => f.id === 'fdv_usd');
    if (!found) throw new Error('fixture has no fully diluted value');
    return found;
  };
  const strip = async (mirror: Mirror) => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(mirror),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({
      fetchFn,
      location: { pathname: '/', search: `?mint=${PUMP}` },
    });
    await until(() => document.querySelector('.stat-strip') !== null);
    return document.querySelector('.stat-strip')?.textContent ?? '';
  };

  it('falls back to the fully diluted value, labelled FDV, when there is no market cap', async () => {
    const fdv = valueOf(sailor);
    const text = await strip(sailor);
    expect(text).toMatch(/^FDV/);
    expect(text).toContain('(no market cap)');
    expect(
      document.querySelector('.stat-strip [data-figure="fdv_usd"] dd')
        ?.textContent,
    ).toBe(`${formatFigure(fdv)} (no market cap)`);
  });

  it('keeps the market cap when CoinGecko has one', async () => {
    const cap: Figure = {
      ...valueOf(sailor),
      id: 'market_cap_usd',
      label: 'Market cap',
      value: 12345,
    };
    const text = await strip({ ...sailor, figures: [...sailor.figures, cap] });
    expect(text).toContain('Market cap');
    expect(text).not.toContain('FDV');
  });
});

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
    await click(button('Heartbeat'));
    await until(() => document.querySelector('.grid') !== null);
    const asked = calls.find((c) => c.url.pathname === '/api/mirror');
    expect(asked?.url.searchParams.get('mint')).toBe(HEART);
    expect(EXAMPLES[1].mint).toBe(DBC);
    expect(document.body.textContent).not.toContain('mihao');
    expect(document.querySelector('.try-row')).toBeNull();
    expect(button('TwoStrangers')).toBeUndefined();
  });

  it('draws the 24h price chart with its CoinGecko source, and none without candles', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T12:00:00Z'));
    const charted: Mirror = {
      ...sailor,
      chart: {
        points: [
          [1_797_066_000 - 1800, 1],
          [1_797_066_000 - 900, 2],
          [1_797_066_000, 1.5],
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
      await click(button('Heartbeat'));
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
      expect(axis).toContain('09:00');
      expect(axis).toContain('12 Dec');
      expect(axis.filter((a) => a.startsWith('$'))).toEqual([
        '$1.0',
        '$1.2',
        '$1.4',
        '$1.6',
        '$1.8',
        '$2.0',
      ]);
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
    await click(button('Heartbeat'));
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
    await click(button('Heartbeat'));
    await until(() => document.querySelector('.grid') !== null);
    const market = ['fdv_usd', 'price_sol'];
    const rows = [
      ...document.querySelectorAll(
        '.info-card .cell, .safety-card .cell[data-figure]',
      ),
    ].filter(
      (cell) =>
        !cell.closest('.safety-card') ||
        market.includes(cell.getAttribute('data-figure') ?? ''),
    );
    const lead = ['price_usd', 'price_change_24h_pct'];
    const elsewhere = [
      'liquidity_usd',
      'volume_24h_usd',
      'buys_24h',
      'sells_24h',
      'unique_traders_24h',
      'market_cap_usd',
      'total_liquidity_usd',
      'total_volume_24h_usd',
      'holders_count',
      'top10_holder_share_pct',
      'gt_score',
    ];
    expect(rows).toHaveLength(
      sailor.figures.filter(
        (f) => !lead.includes(f.id) && !elsewhere.includes(f.id),
      ).length,
    );
    expect(document.querySelectorAll('.grid sup.src')).toHaveLength(0);
    const marks = [...document.querySelectorAll('.token-top .src')];
    expect(
      marks.map((m) => m.querySelector('button')?.getAttribute('aria-label')),
    ).toEqual(['Sources of Price', 'Source of the safety facts']);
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
    await click(button('Heartbeat'));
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
    await click(button('Heartbeat'));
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
      await click(button('Heartbeat'));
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
    await click(button('Heartbeat'));
    await until(() => document.querySelector('.grid') !== null);
    const rule = () =>
      [...document.querySelectorAll('.flag')].find((f) =>
        f.getAttribute('title')?.includes('more than 50%'),
      );
    expect(rule()).toBeDefined();
    const gt = [...document.querySelectorAll('.cell')].find(
      (c) =>
        c.querySelector('dt')?.textContent === 'GeckoTerminal trust score' &&
        c.closest('.safety-card') !== null,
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
    await click(button('Heartbeat'));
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
    await click(button('Heartbeat'));
    await until(() => document.querySelector('.grid') !== null);
    const pills = [...document.querySelectorAll('.token .chip')];
    expect(pills.map((p) => p.textContent)).toEqual(['pump.fun', 'Graduated']);
    expect(pills[1]?.getAttribute('title')).toContain('now trades on PumpSwap');
  });

  it('says so when Show me is pressed with nothing in the box', async () => {
    await mount({ fetchFn: router({}).fetchFn });
    await click(button('Show me'));
    expect(document.querySelector('[role=alert]')?.textContent).toContain(
      'Type a token name, ticker or mint address first',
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
    await click(button('Heartbeat'));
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
      figures: kosmo.figures.filter((f) => f.id !== 'fdv_usd'),
      skipped: ['fdv_usd'],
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
      'Fully diluted value',
    );
    expect(document.querySelector('.skipped')?.textContent).toContain(
      'not available from CoinGecko',
    );
  });

  it('explains a failed call in plain words', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': () =>
        Response.json({ error: 'upstream' }, { status: 502 }),
      'GET /api/watch': notWatched,
    });
    await mount({ fetchFn });
    await click(button('Heartbeat'));
    await until(() => document.querySelector('[role=alert]') !== null);
    expect(document.querySelector('[role=alert]')?.textContent).toContain(
      'CoinGecko or the network did not answer.',
    );
  });

  it('says once that an unknown address has no record and points to New on Solana', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': () =>
        Response.json({ error: 'token not found' }, { status: 404 }),
      'GET /api/watch': notWatched,
    });
    await mount({ fetchFn });
    await click(button('Heartbeat'));
    await until(() => document.querySelector('[role=alert]') !== null);
    const alerts = [...document.querySelectorAll('[role=alert]')];
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.textContent).toContain('no record of this token');
    expect(alerts[0]?.textContent).not.toContain('token not found');
    expect(alerts[0]?.querySelector('a')?.getAttribute('href')).toBe(
      '/#launches',
    );
  });

  it('shows the full address in the top bar, never the shortened form', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn });
    await click(button('Heartbeat'));
    await until(() => document.querySelector('.grid') !== null);
    expect(
      document.querySelector<HTMLInputElement>('header .finder input')?.value,
    ).toBe(HEART);
  });

  it('credits CoinGecko once on the page, in the footer', async () => {
    await mount({ fetchFn: router({}).fetchFn });
    const link = document.querySelector('footer a');
    expect(link?.getAttribute('href')).toBe('https://www.coingecko.com/en/api');
    expect(document.querySelectorAll('footer a')).toHaveLength(1);
    expect(document.querySelector('footer')?.textContent).toBe(
      'Data: CoinGecko. Prices, pools and trades are provided by the CoinGecko API. Open Sources under a section to see the call and time behind each figure.',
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
  launched: {
    id: 'cohort.launched',
    value: 60,
    label: '60 pump-fun pools launched beside yours',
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
    await click(button('Heartbeat'));
    await until(() => document.querySelector('#cohort-h') !== null);
    return calls;
  };

  it('shows one peer median in the ranking and in the update', async () => {
    const rankId = 'cohort.liquidity.rank';
    const median = cohort.medians[rankId];
    const own = cohort.ranks[0];
    if (!median || !own) throw new Error('fixture has no liquidity rank');
    const edge = {
      ...cohort,
      medians: { [rankId]: { ...median, value: 3835 } },
      owns: {
        [rankId]: { ...median, id: 'cohort.liquidity.own', value: 5260 },
      },
    };
    await open(edge);
    const cell = document.querySelector('td[data-label="Peer median"]');
    const shown = cell?.textContent.match(/\$[\d.]+k/)?.[0];
    expect(shown).toBeDefined();
    await until(() => document.querySelector('.update') !== null);
    expect(document.querySelector('.update')?.textContent).toContain(
      `against a peer median of ${shown ?? ''}`,
    );
  });

  it('renders labels from the response and one bar per metric', async () => {
    const calls = await open(cohort);
    const text = document.querySelector(
      '[aria-labelledby=cohort-h]',
    )?.textContent;
    expect(text).toContain(
      'Ranked against 43 pump.fun pools launched beside it that traded $1,000 or more in the last day, ours included.',
    );
    expect(text).not.toContain('Ranks are out of');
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
    ).toBe('Sources');
    expect(document.body.textContent.match(/Data: CoinGecko/g)).toHaveLength(1);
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
    expect(page).toContain('most peers had no trades in the last day');
    expect(page).not.toContain('peer median $0');
    expect(update).toContain('We rank #16 of 43 for 24h volume');
    expect(update).not.toContain('peer median $0');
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
      owns: {
        'cohort.liquidity.rank': {
          ...median,
          id: 'cohort.liquidity.own',
          value: 21,
        },
      },
      peerValues: {
        'cohort.liquidity.rank': Array.from({ length: 42 }, (_, i) =>
          i < 15 ? 10_000 + i : i,
        ),
      },
    });
    const row = document.querySelector('.bars tbody tr');
    expect(row?.querySelector('.badge')?.textContent).toBe('#16');
    expect(row?.querySelector('.badge')?.getAttribute('aria-label')).toBe(
      'Rank 16 of 43',
    );
    expect(row?.querySelectorAll('.strip rect.pool')).toHaveLength(42);
    expect(row?.querySelectorAll('.strip rect.ours')).toHaveLength(1);
    expect(row?.querySelector('.tick.own')?.textContent).toMatch(/\S/);
    expect(row?.querySelector('.tick.own')?.textContent).toContain(
      document
        .querySelector('.strip-legend')
        ?.textContent.split('Other pools')[0] ?? 'missing',
    );
  });

  it('names the lowest rank in words, off the chip, and labels both ends of the strip', async () => {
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
    expect(document.querySelector('.bars .weak-tag')).toBeNull();
    expect(document.querySelector('.bars')?.textContent).not.toContain(
      'Weakest',
    );
    expect(
      document.querySelector('[aria-labelledby=cohort-h]')?.textContent,
    ).toContain('Our lowest standing is 24h volume, at #40 of 43.');
    const scale = document.querySelector('.bars thead .scale')?.textContent;
    expect(scale).toContain('Lowest');
    expect(scale).toContain('Highest');
  });

  it('writes dex ids as brand names on the page', async () => {
    await open({
      ...cohort,
      dex: 'pumpswap',
    });
    expect(
      document.querySelector('[aria-labelledby=cohort-h]')?.textContent,
    ).toContain(
      'Ranked against 43 PumpSwap pools launched beside it that traded $1,000 or more in the last day',
    );
  });

  it('names the cohort dex, not the launchpad, in the drafted update', async () => {
    await open({
      ...cohort,
      dex: 'pumpswap',
      peers: { ...cohort.peers, label: '42 pumpswap pools launched nearby' },
    });
    await until(() => document.querySelector('.update') !== null);
    const text = document.querySelector('.update')?.textContent ?? '';
    expect(text).toContain('among PumpSwap pools');
    expect(text).not.toContain('pump-fun pools that traded');
  });

  it('puts the concentration in the first line and posts only ranks in the top half', async () => {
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
    expect(text).toContain(
      'Top 10 holder share 88.9%, not counting pool wallets.',
    );
    expect(text).toContain('We rank #16 of 43 for liquidity');
    expect(text).not.toContain('24h volume rank');
    expect(text).not.toContain('weakest');
  });

  it('says when the cohort is too small', async () => {
    await open({ ...cohort, ranks: [], status: 'too_small' });
    expect(
      document.querySelector('[aria-labelledby=cohort-h]')?.textContent,
    ).toContain('Too few peers traded to rank.');
    expect(document.querySelector('.bars')).toBeNull();
  });

  it('says a thin peer set is too thin to rank and keeps its ranks out of the draft', async () => {
    await open({
      ...cohort,
      thin: true,
      peers: { ...cohort.peers, value: 7 },
      launched: { ...cohort.launched, value: 113 },
    });
    const notice = document.querySelector('.peer-notice')?.textContent ?? '';
    expect(notice).toContain('Only 7 of the 113 pools launched beside it');
    expect(notice).toContain('too thin to rank: we need 20');
    expect(document.querySelector('.bars')).toBeNull();
    await until(() => document.querySelector('.update') !== null);
    expect(document.querySelector('.update')?.textContent).not.toContain(
      'We rank',
    );
  });

  it('says none of the pools traded, with no "Only 0", and offers a wider window', async () => {
    await open({
      ...cohort,
      ranks: [],
      status: 'too_small',
      peers: { ...cohort.peers, value: 0 },
      launched: { ...cohort.launched, value: 38 },
      wider: { halfMinutes: 60, label: '1 hour' },
    });
    const notice = document.querySelector('.peer-notice');
    expect(notice?.textContent).toContain(
      'None of the 38 pools launched beside it traded $1,000 or more in the last day.',
    );
    expect(notice?.textContent).not.toContain('Only 0');
    expect(document.querySelector('#compare-h')).toBeNull();
    expect(notice?.querySelector('button')?.textContent).toContain('1 hour');
  });
});

const snapSource = {
  endpoint: '/onchain/networks/solana/tokens/{mint}/info',
  fetchedAt: '2026-12-12T00:36:10.000Z',
};
const fullSnapshot = (
  day: string,
  changes: Partial<WatchData['snapshots'][number]> = {},
): WatchData['snapshots'][number] => ({
  day,
  liquidityUsd: 100_000,
  volume24hUsd: 1,
  fdvUsd: 1,
  holders: 1000,
  top: [
    { address: 'A', share: 10 },
    { address: 'B', share: 5 },
  ],
  sources: { pools: snapSource, info: snapSource, topHolders: snapSource },
  ...changes,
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
    await click(button('Heartbeat'));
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

  /** What a card prints, without the source tooltips that open on hover. */
  const shown = (card: Element | null | undefined) => {
    const copy = card?.cloneNode(true) as Element | undefined;
    for (const tip of copy?.querySelectorAll('.tip') ?? []) tip.remove();
    return copy?.textContent ?? '';
  };

  const watchedApp = async (data: WatchData, run: Handler) => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
      'GET /api/watch': () => Response.json(data),
      'POST /api/watch/run': run,
    });
    await mount({ fetchFn });
    await click(button('Heartbeat'));
    await until(() => button('Check now') !== undefined);
  };
  const first = seeded[0] as WatchData['seeded'][number];
  const daysFrom = (skip: number[], length = 20) =>
    Array.from({ length }, (_, i) => i)
      .filter((i) => !skip.includes(i))
      .map((i) => {
        const day = new Date(Date.UTC(2026, 10, 20 + i))
          .toISOString()
          .slice(0, 10);
        return { ...first, day };
      });

  it('shows the last 30 days and marks a missing day', async () => {
    await watchedApp(
      { mint: PUMP, seeded: daysFrom([30], 40), snapshots: [], alerts: [] },
      () => Response.json({ alerts: [] }),
    );
    const rows = [...document.querySelectorAll('.history li')];
    expect(rows).toHaveLength(30);
    expect(rows.filter((r) => r.classList.contains('missing'))).toHaveLength(1);
    expect(rows[0]?.textContent).toContain('30 Nov 2026');
    expect(rows.at(-1)?.textContent).toContain('29 Dec 2026');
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
        snapshots: daysFrom([], 60)
          .slice(45)
          .map((p) => fullSnapshot(p.day, { holders: 5 })),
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
    const rules = [...document.querySelectorAll('.rules li')].map((li) => [
      li.querySelector('span')?.textContent,
      li.querySelector('.rule-state')?.textContent,
    ]);
    expect(rules).toEqual([
      ['Liquidity drops 30% or more', 'Fired 11 Dec 2026'],
      ['Holders drop 10% or more', 'Not triggered'],
      ["A wallet's share rises 5 points or more", 'Not triggered'],
      ['Top 10 share rises 10 points or more', 'Not triggered'],
    ]);
  });

  it("shows each rule's current value against its threshold", async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: [],
        snapshots: [
          fullSnapshot('2026-12-10'),
          fullSnapshot('2026-12-11', {
            liquidityUsd: 96_000,
            holders: 950,
            top: [
              { address: 'A', share: 12 },
              { address: 'B', share: 5 },
            ],
          }),
        ],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    const now = [...document.querySelectorAll('.rules .rule-now')].map(
      (n) => n.textContent,
    );
    expect(now).toEqual([
      'Down 4.0% vs yesterday. Fires on a drop of 30% or more',
      'Down 5.0% vs yesterday. Fires on a drop of 10% or more',
      'Up 2.0 pts vs yesterday. Fires on a rise of 5 pts or more',
      'Up 2.0 pts vs yesterday. Fires on a rise of 10 pts or more',
    ]);
    const bars = [...document.querySelectorAll('.rules .meter span')].map(
      (n) => (n as HTMLElement).style.width,
    );
    expect(bars).toEqual(['13%', '50%', '40%', '20%']);
    expect(
      document.querySelector('.rules')?.nextElementSibling?.textContent,
    ).toBe('Snapshot of 11 Dec 2026 against 10 Dec 2026.');
  });

  it('words a rise against a drop rule as a rise and keeps its bar empty', async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: [],
        snapshots: [
          fullSnapshot('2026-12-10'),
          fullSnapshot('2026-12-11', { liquidityUsd: 255_100 }),
        ],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    expect(document.querySelector('.rules .rule-now')?.textContent).toBe(
      'Up 155.1% vs yesterday. Fires on a drop of 30% or more',
    );
    const bar = document.querySelector('.rules .meter span');
    expect((bar as HTMLElement).style.width).toBe('0%');
  });

  it('labels watched liquidity as the whole token', async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: [],
        snapshots: [fullSnapshot('2026-12-10'), fullSnapshot('2026-12-11')],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    expect(document.body.textContent).toContain('Liquidity, all pools');
  });

  it('shows the four rules with current values on a token that is not watched yet', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn });
    await click(button('Heartbeat'));
    await until(() => document.querySelector('.rules li') !== null);
    expect(document.querySelectorAll('.rules li')).toHaveLength(4);
    expect(document.querySelector('.rules')?.textContent).toContain(
      'Liquidity, all pools now $',
    );
    expect(document.body.textContent).toContain('Not watched yet');
  });

  it('says a rule needs two snapshots when there is only one', async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: [],
        snapshots: [fullSnapshot('2026-12-11')],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    const now = document.querySelector('.rules .rule-now')?.textContent;
    expect(now).toBe(
      'Liquidity, all pools now $5.26k. Needs two snapshots to measure',
    );
  });

  it('draws holders, liquidity and top 10 share each on its own chart', async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: [],
        snapshots: [
          fullSnapshot('2026-12-10'),
          fullSnapshot('2026-12-11', { liquidityUsd: 60_000 }),
          fullSnapshot('2026-12-12', { holders: 900 }),
        ],
        alerts: [
          {
            ...alert,
            after: { ...alert.after, id: 'liquidity.after.2026-12-11' },
          },
        ],
      },
      () => Response.json({ alerts: [] }),
    );
    expect(
      [...document.querySelectorAll('svg.chart')].map((n) =>
        n.getAttribute('aria-label'),
      ),
    ).toEqual([
      'Holders by day',
      'Liquidity, all pools by day',
      'Top 10 share by day',
    ]);
    expect(document.querySelectorAll('.mark-live')).toHaveLength(3);
    expect(document.querySelector('.mark-live title')?.textContent).toContain(
      'Live: Liquidity fell on 11 Dec 2026',
    );
  });

  it('hides a series with its toggle and keeps the last one on', async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: [],
        snapshots: [fullSnapshot('2026-12-10'), fullSnapshot('2026-12-11')],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    const chip = (name: string) =>
      document.querySelector<HTMLButtonElement>(`.series-chip.${name}`);
    await click(chip('liquidity'));
    await click(chip('top10'));
    expect(chip('liquidity')?.getAttribute('aria-pressed')).toBe('false');
    expect(document.querySelectorAll('svg.chart')).toHaveLength(1);
    expect(chip('holders')?.disabled).toBe(true);
    await click(chip('liquidity'));
    expect(document.querySelectorAll('svg.chart')).toHaveLength(2);
  });

  it('draws only holders when the watch has no snapshot yet', async () => {
    await watchedApp(
      { mint: PUMP, seeded: daysFrom([]), snapshots: [], alerts: [] },
      () => Response.json({ alerts: [] }),
    );
    expect(document.querySelectorAll('.series-chip')).toHaveLength(1);
    expect(document.querySelectorAll('svg.chart')).toHaveLength(1);
    expect(document.querySelector('.axis-r')).toBeNull();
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
    expect(strip).toContain('Next snapshot13 Dec 2026, 00:00 UTC');
    expect(document.querySelector('#watch-h')?.textContent).toContain(
      'Watched daily by the agent',
    );
  });

  it('says the next run is the next hourly run when the last snapshot is from yesterday', async () => {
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
    expect(strip).toContain('Next snapshot13 Dec 2026, 06:00 UTC');
  });

  it('does not invent a run when only seeded days exist', async () => {
    await watchedApp(
      { mint: PUMP, seeded: daysFrom([]), snapshots: [], alerts: [] },
      () => Response.json({ alerts: [] }),
    );
    const strip = document.querySelector('.agent-strip')?.textContent ?? '';
    expect(strip).toContain('Last runNot yet');
    expect(strip).not.toContain('Found');
    expect(strip).toMatch(/Next snapshot\d+ \w+ 20\d\d, \d\d:00 UTC/);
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
    const ticks = [...document.querySelectorAll('.axis-y')].map(
      (n) => n.textContent,
    );
    expect(ticks).toEqual(['0%', '+1000%', '+2000%', '+3000%', '+4000%']);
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
    expect(shown(item)).not.toContain('/holders_chart');
    expect(text).not.toContain('Source: CoinGecko');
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
      Number(n.textContent.replace('%', '').replace('+', '')),
    );
    const high = Math.max(...labels);
    const low = Math.min(...labels);
    expect(high).toBeGreaterThanOrEqual(0);
    expect(low).toBeLessThanOrEqual(-4);
    expect(high - low).toBeGreaterThanOrEqual(10);
    expect(
      Number(document.querySelector('.axis-y')?.getAttribute('x')),
    ).toBeLessThan(68);
  });

  it('joins a few readings, puts each over its date and keeps the seeded band out of the way', async () => {
    const earlier = Array.from({ length: 6 }, (_, i) => ({
      ...first,
      day: new Date(Date.UTC(2026, 10, 20 + i)).toISOString().slice(0, 10),
    }));
    await watchedApp(
      {
        mint: PUMP,
        seeded: earlier,
        snapshots: [
          fullSnapshot('2026-12-10'),
          fullSnapshot('2026-12-11', { liquidityUsd: 120_000 }),
        ],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    const chart = [...document.querySelectorAll('svg.chart')].find((svg) =>
      svg.querySelector('.chart-title')?.textContent.startsWith('Liquidity'),
    );
    if (!chart) throw new Error('no liquidity chart');
    expect(chart.querySelectorAll('polyline.trace')).toHaveLength(1);
    expect(chart.querySelector('.seeded-band')).toBeNull();
    const dots = [...chart.querySelectorAll('circle.dot')];
    const labels = [...chart.querySelectorAll('.axis-x')];
    expect(dots).toHaveLength(2);
    expect(labels.map((n) => n.getAttribute('x'))).toEqual(
      dots.map((n) => n.getAttribute('cx')),
    );
    expect(Number(dots[0]?.getAttribute('cx'))).toBeGreaterThan(
      Number(chart.querySelector('.axis-y')?.getAttribute('x')),
    );
  });

  it('plots the top 10 share as a change in points and leaves room for long axis labels', async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: [],
        snapshots: [
          fullSnapshot('2026-12-10'),
          fullSnapshot('2026-12-11', {
            top: [{ address: 'A', share: 17 }],
          }),
        ],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    const chart = [...document.querySelectorAll('svg.chart')].find((svg) =>
      svg.querySelector('.chart-title')?.textContent.startsWith('Top 10'),
    );
    const ticks = [...(chart?.querySelectorAll('.axis-y') ?? [])];
    expect(ticks.length).toBeGreaterThan(1);
    expect(ticks.every((n) => n.textContent.endsWith(' pts'))).toBe(true);
    const longest = Math.max(...ticks.map((n) => n.textContent.length));
    expect(Number(ticks[0]?.getAttribute('x'))).toBeGreaterThanOrEqual(
      longest * 6,
    );
  });

  it('plots percent change from each first value', async () => {
    const day = (i: number, holders: number) => ({
      ...first,
      day: new Date(Date.UTC(2026, 10, 20 + i)).toISOString().slice(0, 10),
      holders: { ...first.holders, value: holders },
    });
    await watchedApp(
      {
        mint: PUMP,
        seeded: [day(0, 100), day(1, 150)],
        snapshots: [],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    const ticks = [...document.querySelectorAll('.axis-y')].map(
      (n) => n.textContent,
    );
    expect(ticks).toContain('0%');
    expect(ticks.every((tick) => tick.endsWith('%'))).toBe(true);
  });

  it('says when a watched token is waiting for its first snapshot, with the rules and their values', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T14:20:00Z'));
    await watchedApp(
      {
        mint: PUMP,
        since: '2026-12-11T09:30:00.000Z',
        seeded: [],
        snapshots: [],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    const waiting = document.querySelector('.waiting')?.textContent;
    expect(waiting).toBe(
      'Watched since 11 Dec 2026. First snapshot 12 Dec 2026, 15:00 UTC.',
    );
    expect(document.body.textContent).not.toContain('Not watched yet');
    expect(document.querySelectorAll('.rules li')).toHaveLength(4);
    expect(document.querySelector('.rules')?.textContent).toContain(
      'Liquidity, all pools now $',
    );
  });

  it('keeps the first-snapshot wording for a mint watched before the date was kept', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T23:40:00Z'));
    await watchedApp(
      { mint: PUMP, seeded: [], snapshots: [], alerts: [] },
      () => Response.json({ alerts: [] }),
    );
    expect(document.querySelector('.waiting')?.textContent).toBe(
      'Watched. First snapshot 13 Dec 2026, 00:00 UTC.',
    );
  });

  it('shows what the server holds for a token watched before the date was kept', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T14:20:00Z'));
    const source = {
      endpoint: '/onchain/networks/solana/tokens/{mint}/info',
      fetchedAt: '2026-12-12T00:00:19.351Z',
    };
    await watchedApp(
      {
        mint: PUMP,
        seeded: ['2026-12-09', '2026-12-10', '2026-12-11'].map((day) => ({
          ...first,
          day,
        })),
        snapshots: [
          {
            day: '2026-12-12',
            liquidityUsd: 223_935,
            volume24hUsd: 3_126_152,
            fdvUsd: 1_391_768,
            holders: 7181,
            top: [],
            sources: { pools: source, info: source, topHolders: source },
          },
        ],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    const strip = document.querySelector('.agent-strip')?.textContent ?? '';
    expect(strip).toContain('Watched since12 Dec 2026');
    expect(strip).toContain('Next snapshot13 Dec 2026, 00:00 UTC');
    expect(document.querySelector('#watch-h')?.textContent).toContain(
      'Watched daily by the agent',
    );
    expect(document.body.textContent).not.toContain('Not watched yet');
    expect(document.querySelectorAll('.rules li')).toHaveLength(4);
    expect(document.querySelector('.rules')?.textContent).toContain(
      'Liquidity, all pools now $',
    );
    expect(document.querySelector('.watch')?.textContent).toContain('7,181');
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
    await click(button('Heartbeat'));
    await until(() => button('Check now') !== undefined);
    await click(button('Check now'));
    await act(() => {
      finish(Response.json({ alerts: [] }));
    });
    expect(document.body.textContent).not.toContain('Loading watch');
    await until(() => reads === 2);
    expect(document.body.textContent).not.toContain('Loading watch');
  });

  it('says the schedule once, as an hourly check and one snapshot per token per UTC day', async () => {
    await watchedApp(
      { mint: PUMP, seeded: daysFrom([]), snapshots: [], alerts: [] },
      () => Response.json({ alerts: [] }),
    );
    expect(document.body.textContent).toContain(
      'The agent checks hourly and takes one snapshot per token per UTC day. Check now runs at most once an hour per token.',
    );
  });

  it('keeps the API path off alert cards and lists the alert source under Sources', async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: seeded as WatchData['seeded'],
        snapshots: [],
        alerts: [alert],
      },
      () => Response.json({ alerts: [] }),
    );
    for (const card of document.querySelectorAll('.alert'))
      expect(shown(card)).not.toContain('/onchain/');
    const sources =
      document.querySelector('.watch .src.line .tip')?.textContent ?? '';
    expect(sources).toContain('Alert, ');
    expect(sources).toContain('Replay, ');
    expect(sources).toContain('/onchain/');
  });

  it('names the time and the basis of every snapshot figure, the same in chip and rule', async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: [],
        snapshots: [
          fullSnapshot('2026-12-10'),
          fullSnapshot('2026-12-11', { holders: 1100 }),
        ],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    const chip = document.querySelector('.series-chip.holders')?.textContent;
    expect(chip).toContain('11 Dec at 00:36 UTC');
    expect(chip).toContain('+10.0% vs yesterday');
    expect(document.querySelectorAll('.rules .rule-now')[1]?.textContent).toBe(
      'Up 10.0% vs yesterday. Fires on a drop of 10% or more',
    );
  });

  it('shows a series with one reading as a value and draws no line for it', async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: daysFrom([]),
        snapshots: [fullSnapshot('2026-12-12')],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    expect(document.querySelectorAll('svg.chart .trace')).toHaveLength(1);
    const chip = document.querySelector('.series-chip.liquidity')?.textContent;
    expect(chip).toContain('first reading, no line yet');
  });

  it('puts every mark of the chart in the legend with a swatch of its own', async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: seeded as WatchData['seeded'],
        snapshots: [fullSnapshot('2026-12-12')],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    const legend = document.querySelector('.legend');
    expect(legend?.textContent).toContain('Watch snapshot, one a day');
    expect(legend?.textContent).toContain('Replay: a rule would have fired');
    expect(
      legend?.querySelectorAll('.swatch.own, .swatch.replayed'),
    ).toHaveLength(2);
    expect(
      document.querySelectorAll('svg.chart .mark-replay'),
    ).not.toHaveLength(0);
  });

  it('says why a seeded day has no liquidity or top 10 and labels every cell', async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: daysFrom([]),
        snapshots: [fullSnapshot('2026-12-12')],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    const cells = [...document.querySelectorAll('.history li.seeded .cell')];
    expect(cells).toHaveLength(60);
    expect(cells.map((cell) => cell.getAttribute('data-label'))).toEqual(
      expect.arrayContaining(['Holders', 'Top 10 share']),
    );
    const blank = cells.filter((cell) => cell.querySelector('.num') === null);
    expect(blank).toHaveLength(40);
    expect(blank[0]?.textContent).toBe('seeded day, holders only');
  });

  it('draws the history chart at the width of its card', async () => {
    class Watcher {
      observe() {
        return undefined;
      }
      disconnect() {
        return undefined;
      }
    }
    vi.stubGlobal('ResizeObserver', Watcher);
    const width = vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockReturnValue(340);
    try {
      await watchedApp(
        { mint: PUMP, seeded: daysFrom([]), snapshots: [], alerts: [] },
        () => Response.json({ alerts: [] }),
      );
      const svg = document.querySelector('svg.chart');
      expect(svg?.getAttribute('viewBox')).toMatch(/^0 0 340 \d+$/);
      expect(document.querySelector('.chart-scroll')).not.toBeNull();
    } finally {
      width.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('draws no chart for a token with one reading and says when it starts', async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: [],
        snapshots: [fullSnapshot('2026-12-12')],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    expect(document.querySelector('svg.chart')).toBeNull();
    expect(document.querySelector('.readout')).toBeNull();
    expect(document.body.textContent).toContain(
      'The chart starts after the second daily snapshot.',
    );
    expect(document.querySelector('.series-chip .s-value')).not.toBeNull();
    expect(document.querySelectorAll('.history li')).toHaveLength(1);
  });

  it('draws the chart once a second daily snapshot exists', async () => {
    await watchedApp(
      {
        mint: PUMP,
        seeded: [],
        snapshots: [fullSnapshot('2026-12-11'), fullSnapshot('2026-12-12')],
        alerts: [],
      },
      () => Response.json({ alerts: [] }),
    );
    expect(document.querySelector('svg.chart')).not.toBeNull();
    expect(document.body.textContent).not.toContain('The chart starts after');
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
    await click(button('Heartbeat'));
    await until(() => document.querySelector('.update') !== null);
    await click(button('Use your own AI key'));
    await type(document.querySelector('input[type=password]'), SECRET);
    await click(button('Rewrite with my key'));
    return calls;
  };

  it('lists the sources of the drafted update clean of marks', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(paged),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn });
    await click(button('Heartbeat'));
    await until(() => document.querySelector('.update') !== null);
    const notes = [...document.querySelectorAll('.footnotes li')];
    expect(notes.length).toBeGreaterThan(0);
    expect(notes[0]?.textContent).toMatch(/^[A-Z].+ .+, CoinGecko, /);
    expect(document.querySelector('.sources summary')?.textContent).toBe(
      'Sources',
    );
    expect(document.querySelector('.sources')?.textContent).toMatch(
      /All figures: CoinGecko, /,
    );
    expect(document.querySelector('.sources')?.hasAttribute('open')).toBe(
      false,
    );
    expect(notes[0]?.textContent).not.toContain('/onchain/');
    expect(document.querySelector('.footnotes a')?.getAttribute('href')).toBe(
      PAGE,
    );
    expect(document.querySelector('.update p sup')).toBeNull();
    expect(
      [...document.querySelectorAll('.update > p')]
        .map((p) => p.textContent)
        .join(' '),
    ).not.toMatch(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/);
  });

  it('drops a rewrite asked for before the cohort landed and the draft grew', async () => {
    const { fetchFn: inner } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json(cohort),
      'POST /api/reword': (_url, init) => {
        const { lines } = JSON.parse(init?.body as string) as {
          lines: string[];
        };
        return Response.json({
          reply: reworded(lines).join('\n'),
          model: 'Test model',
        });
      },
    });
    const gates = new Map<string, () => void>();
    const held = (path: string) =>
      new Promise<void>((release) => {
        gates.set(path, release);
      });
    const fetchFn = (async (input: URL | string, init?: RequestInit) => {
      const path = new URL(String(input), 'http://localhost').pathname;
      if (path === '/api/cohort' || path === '/api/reword') await held(path);
      return inner(input, init);
    }) as typeof fetch;
    await mount({ fetchFn });
    await click(button('Heartbeat'));
    await until(() => document.querySelector('.update') !== null);
    await click(button('Rewrite'));
    await until(() => gates.has('/api/cohort') && gates.has('/api/reword'));
    await act(() => {
      gates.get('/api/cohort')?.();
    });
    await until(() =>
      (document.querySelector('.update')?.textContent ?? '').includes(
        'We rank',
      ),
    );
    await act(() => {
      gates.get('/api/reword')?.();
    });
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(document.body.textContent).not.toContain('Showing the AI rewrite');
    expect(document.querySelector('.update')?.textContent).not.toContain(
      'In other words:',
    );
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
          reply: reworded(lines).join('\n'),
          model: 'Test model',
        });
      },
    });
    await mount({ fetchFn });
    await click(button('Heartbeat'));
    await until(() => document.querySelector('.update') !== null);
    await click(button('Rewrite'));
    await until(() =>
      document.body.textContent.includes('Showing the AI rewrite'),
    );
    expect(document.body.textContent).not.toContain('Test model');
    expect(document.querySelector('.update')?.textContent).toContain(
      'In other words:',
    );
  });

  it('starts no AI rewrite until Rewrite is pressed', async () => {
    const { fetchFn, calls } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
      'POST /api/reword': (_url, init) => {
        const { lines } = JSON.parse(init?.body as string) as {
          lines: string[];
        };
        return Response.json({
          reply: reworded(lines).join('\n'),
          model: 'Test model',
        });
      },
    });
    await mount({ fetchFn });
    await click(button('Heartbeat'));
    await until(() => document.querySelector('.update') !== null);
    await new Promise((r) => setTimeout(r, 150));
    expect(calls.filter((c) => c.url.pathname === '/api/reword')).toHaveLength(
      0,
    );
    expect(document.body.textContent).not.toContain('Writing an AI rewrite');
    expect(document.body.textContent).not.toContain('AI rewrite is ready');
    expect(document.querySelector('.version')?.textContent).toBe(
      'Showing the draft as written.',
    );
    await click(button('Rewrite'));
    await until(() =>
      document.body.textContent.includes('Showing the AI rewrite'),
    );
    expect(calls.filter((c) => c.url.pathname === '/api/reword')).toHaveLength(
      1,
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
    await click(button('Heartbeat'));
    await until(() => document.querySelector('.update') !== null);
    await click(button('Rewrite'));
    await new Promise((r) => setTimeout(r, 100));
    expect(document.body.textContent).not.toContain('AI rewrite is ready');
    expect(document.querySelector('.version')?.textContent).toBe(
      'Showing the draft as written.',
    );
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
          reply: reworded(lines).join('\n'),
          model: 'Test model',
        });
      },
    });
    await mount({ fetchFn });
    await click(button('Heartbeat'));
    await until(() => button('Rewrite')?.disabled === false);
    const signed = () =>
      document.querySelector<HTMLTextAreaElement>('.sign textarea')?.value;
    const original = signed();
    expect(original).toContain('Right now: Liquidity');
    expect(document.querySelector('.post-card .post-head')).not.toBeNull();
    expect(document.querySelector('.version')?.textContent).toBe(
      'Showing the draft as written.',
    );
    await click(button('Rewrite'));
    await until(() =>
      (document.querySelector('.version')?.textContent ?? '').includes(
        'Showing the AI rewrite',
      ),
    );
    expect(signed()).not.toBe(original);
    expect(signed()).toContain('In other words:');
    await click(button('Use the original'));
    expect(signed()).toBe(original);
    expect(calls.filter((c) => c.url.pathname === '/api/reword')).toHaveLength(
      1,
    );
  });

  it('asks for no rewrite by itself when the cohort arrives after the first draft', async () => {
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
    await click(button('Heartbeat'));
    await until(() => document.querySelector('.update') !== null);
    await new Promise((r) => setTimeout(r, 250));
    expect(calls.filter((c) => c.url.pathname === '/api/reword')).toHaveLength(
      0,
    );
  });

  it('keeps the draft as written and says so when the site AI is busy', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
      'POST /api/reword': () =>
        Response.json({ error: 'busy for today' }, { status: 429 }),
    });
    await mount({ fetchFn });
    await click(button('Heartbeat'));
    await until(() => document.querySelector('.update') !== null);
    await click(button('Rewrite'));
    await until(() => button('Rewrite')?.disabled === false);
    expect(document.querySelector('.version')?.textContent).toBe(
      'Showing the draft as written.',
    );
    expect(document.querySelector('.notice')?.textContent).toContain(
      'Press Rewrite to try again',
    );
    expect(document.body.textContent).not.toContain('busy for today');
  });

  it('shows the blocked numbers when the rewrite is not used', async () => {
    await open((_url, init) => {
      const { messages } = JSON.parse(init?.body as string) as {
        messages: { content: string }[];
      };
      const tail = (messages[0]?.content ?? '').split('\n');
      return reply(
        ['Sailor grew 777% this week.', ...reworded(tail)].join('\n'),
      );
    });
    await until(() => document.body.textContent.includes('Blocked numbers'));
    const notice = document.querySelector('.notice[role=status]');
    expect(notice?.textContent).toContain('not used');
    expect(notice?.textContent).toContain('Blocked numbers');
    expect(notice?.textContent).toContain('777');
    expect(document.querySelector('.update')?.textContent).not.toContain('777');
  });

  it('says in one plain line that a rejected site AI reply left the draft as written', async () => {
    const { fetchFn, calls } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
      'POST /api/reword': (_url, init) => {
        const { lines } = JSON.parse(init?.body as string) as {
          lines: string[];
        };
        return Response.json({
          reply: ['Sailor grew 777% this week.', ...reworded(lines)].join('\n'),
          model: 'Test model',
        });
      },
    });
    await mount({ fetchFn });
    await click(button('Heartbeat'));
    await until(() => document.querySelector('.update') !== null);
    await click(button('Rewrite'));
    await until(() => calls.some((c) => c.url.pathname === '/api/reword'));
    await new Promise((r) => setTimeout(r, 100));
    expect(document.querySelector('.update')).not.toBeNull();
    expect(
      document.querySelector('.notice[role=status]')?.textContent,
    ).toContain('It changed a figure or left one out. Press Rewrite');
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

/** Presses Connect wallet to sign, which turns into the Sign button. */
const connectAs = async (name: string) => {
  await until(() => button('Connect wallet to sign') !== undefined);
  await click(button('Connect wallet to sign'));
  await until(() => button(`Sign with ${name}`) !== undefined);
};

const CREATOR = 'BVFdtmBqBkXdZVqQtRZpeJVDad6s6GQ56sUnNVGHTwFg';

describe('signing', () => {
  const signature = '5'.repeat(88);
  const signer: MemoSigner = {
    wallets: () => [{ name: 'Test Wallet' }],
    connect: vi.fn(() => Promise.resolve(CREATOR)),
    sign: vi.fn(() => Promise.resolve(signature)),
  };

  it('shows the signature, an Explorer link and a verify link', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn, signer });
    await click(button('Heartbeat'));
    await connectAs('Test Wallet');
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
    await click(button('Heartbeat'));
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
    await click(button('Heartbeat'));
    await until(() =>
      (document.querySelector('.sign')?.textContent ?? '').includes(
        'No wallet can match',
      ),
    );
    expect(document.querySelector('.sign')?.textContent).not.toContain(
      'can sign',
    );
  });

  it('always shows Connect wallet to sign and names the wallets that work when none is installed', async () => {
    await mount({
      fetchFn: withRpc(sailor),
      signer: { ...signer, wallets: () => [] },
    });
    await click(button('Heartbeat'));
    await until(() => button('Connect wallet to sign') !== undefined);
    expect(button('Connect wallet to sign')?.disabled).toBe(true);
    expect(document.querySelector('.sign')?.textContent).toContain(
      'Phantom, Solflare and Backpack work',
    );
    expect(document.querySelector('.enable-note')?.textContent).toContain(
      'turns on once a Solana wallet is found',
    );
  });

  it('says when the connected wallet is not the token authority and holds back signing', async () => {
    const other = { ...signer, connect: () => Promise.resolve('9'.repeat(44)) };
    await mount({ fetchFn: withRpc(sailor), signer: other });
    await click(button('Heartbeat'));
    await until(() =>
      (document.querySelector('.sign')?.textContent ?? '').includes(
        'can sign.',
      ),
    );
    await connectAs('Test Wallet');
    expect(document.querySelector('.sign [role=alert]')?.textContent).toContain(
      "is not this token's authority",
    );
    expect(document.querySelector('.sign [role=alert]')?.textContent).toContain(
      'BVFd...TwFg',
    );
    expect(button('Sign with Test Wallet')?.disabled).toBe(true);
  });

  it('lets the token authority sign after connecting', async () => {
    await mount({ fetchFn: withRpc(sailor), signer });
    await click(button('Heartbeat'));
    await until(() =>
      (document.querySelector('.sign')?.textContent ?? '').includes(
        'can sign.',
      ),
    );
    await connectAs('Test Wallet');
    expect(document.querySelector('.sign [role=alert]')).toBeNull();
    expect(button('Sign with Test Wallet')?.disabled).toBe(false);
  });

  it('shows Copied for two seconds after copying the text', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    await mount({ fetchFn: withRpc(sailor), signer });
    await click(button('Heartbeat'));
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
      signer: {
        wallets: () => [{ name: 'Test Wallet' }],
        connect: () => Promise.resolve(CREATOR),
        sign,
      },
    });
    await click(button('Heartbeat'));
    await connectAs('Test Wallet');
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
    const { wallet, signAndSendTransaction } = fakeWallet(CREATOR);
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
      await click(button('Heartbeat'));
      await connectAs('Fake');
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
    const { wallet } = fakeWallet(CREATOR);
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
      await click(button('Heartbeat'));
      await connectAs('Fake');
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
    await click(button('Heartbeat'));
    await connectAs('Test Wallet');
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
    await click(button('Heartbeat'));
    await until(() => document.querySelector('.sign') !== null);
    expect(button('Sign with Fake')).toBeUndefined();
    let unregister: (() => void) | undefined;
    await act(() => {
      unregister = getWallets().register(fakeWallet().wallet);
    });
    try {
      await connectAs('Fake');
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
    await click(button('Heartbeat'));
    await until(() => document.querySelector('.sign') !== null);
    expect(button('Connect wallet to sign')?.disabled).toBe(true);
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

  it('makes Verify the only button and the devnet example a text link below the form', async () => {
    await mount({
      fetchFn: router({}).fetchFn,
      location: { pathname: '/verify', search: '' },
    });
    expect(document.body.textContent).toContain('the team posts');
    const form = document.querySelector('form.verify-form');
    const link = [...document.querySelectorAll('a')].find(
      (a) => a.textContent === 'See a devnet example',
    );
    expect(link?.getAttribute('href')).toBe(EXAMPLE_VERIFY);
    expect(link?.classList.contains('button')).toBe(false);
    expect(document.querySelector('a.button')).toBeNull();
    expect(form?.querySelector('button[type=submit]')?.textContent).toBe(
      'Verify',
    );
    expect(link?.compareDocumentPosition(form as Node) ?? 0).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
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
    const link = document.querySelector('header .nav a[href="/"]');
    expect(link?.textContent).toBe('Home');
    expect(link?.getAttribute('aria-current')).toBeNull();
    const here = document.querySelector('header .nav a[href="/verify"]');
    expect(here?.textContent).toBe('Verify an update');
    expect(here?.getAttribute('aria-current')).toBe('page');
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
    expect(link?.getAttribute('aria-current')).toBeNull();
    const home = document.querySelector('header .nav a[href="/"]');
    expect(home?.textContent).toBe('Home');
    expect(home?.getAttribute('aria-current')).toBe('page');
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
    await click(button('Heartbeat'));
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
      connect: () => Promise.resolve(CREATOR),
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
    await click(button('Heartbeat'));
    await connectAs('W');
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

  it('lists the newest Solana launches, each opening its token page', async () => {
    const source = {
      endpoint: '/onchain/networks/solana/new_pools',
      fetchedAt: '2026-12-12T10:00:00.000Z',
    };
    const launch = (mint: string, name: string) => ({
      mint,
      name,
      symbol: name.slice(0, 3).toUpperCase(),
      image: null,
      dex: 'pump-fun',
      createdAt: new Date(Date.now() - 20 * 60_000).toISOString(),
      liquidityUsd: 2100,
      marketCapUsd: 9500,
      volume24hUsd: 0,
      changeH24Pct: -4.2,
    });
    const { fetchFn } = router({
      'GET /api/activity': () => Response.json({ rows: [] }),
      'GET /api/launches': () =>
        Response.json({
          launches: [
            launch(PUMP, 'Fresh Coin'),
            launch(CLASSIC_MINT, 'Other Coin'),
          ],
          source,
        }),
    });
    await mount({ fetchFn });
    await until(() => document.querySelector('.launch-list a') !== null);
    const links = [...document.querySelectorAll('.launch-list a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      `/?mint=${PUMP}`,
      `/?mint=${CLASSIC_MINT}`,
    ]);
    expect(links[0]?.textContent).toContain('Fresh Coin');
    expect(links[0]?.textContent).toContain('20 min ago');
    expect(links[0]?.textContent).toContain('$2.1k liquidity');
    expect(links[0]?.textContent).toContain('$9.5k market cap');
    expect(links[0]?.textContent).toContain('-4.2% 24h');
    expect(links[0]?.querySelector('.logo')?.textContent).toBe('F');
    expect(document.querySelector('.launches')?.textContent).toContain(
      'New on Solana',
    );
    expect(document.querySelector('.launches > .small')?.textContent).toContain(
      '10:00 UTC',
    );
  });

  it('shows the 24h change once a launch is a day old', async () => {
    const created = new Date(Date.now() - 30 * 3_600_000).toISOString();
    const { fetchFn } = router({
      'GET /api/activity': () => Response.json({ rows: [] }),
      'GET /api/launches': () =>
        Response.json({
          launches: [
            {
              mint: PUMP,
              name: 'Old Coin',
              symbol: null,
              image: null,
              dex: 'pump-fun',
              createdAt: created,
              liquidityUsd: null,
              marketCapUsd: null,
              volume24hUsd: null,
              changeH24Pct: 12,
            },
          ],
          source: { endpoint: '/x', fetchedAt: created },
        }),
    });
    await mount({ fetchFn });
    await until(() => document.querySelector('.launch') !== null);
    const text = document.querySelector('.launch')?.textContent;
    expect(text).toContain('+12.0% 24h');
  });

  it('shows "new" for a launch with no measured 24h change and a short mint under look-alike names', async () => {
    const source = { endpoint: '/x', fetchedAt: '2026-12-12T10:00:00.000Z' };
    const launch = (mint: string, name: string, changeH24Pct: number) => ({
      mint,
      name,
      symbol: null,
      image: null,
      dex: 'pump-fun',
      createdAt: new Date(Date.now() - 60_000).toISOString(),
      liquidityUsd: 1000,
      marketCapUsd: null,
      volume24hUsd: null,
      changeH24Pct,
    });
    const { fetchFn } = router({
      'GET /api/activity': () => Response.json({ rows: [] }),
      'GET /api/launches': () =>
        Response.json({
          launches: [
            launch(PUMP, 'Heartbeat', 0),
            launch(CLASSIC_MINT, 'Unique Coin', 5),
          ],
          source,
        }),
    });
    await mount({ fetchFn });
    await until(() => document.querySelector('.launch') !== null);
    const [first, second] = [...document.querySelectorAll('.launch')];
    expect(first?.textContent).toContain('new');
    expect(first?.textContent).not.toContain('0.0%');
    expect(first?.querySelector('code')?.textContent).toBe(
      `${PUMP.slice(0, 4)}...${PUMP.slice(-4)}`,
    );
    expect(second?.querySelector('code')).toBeNull();
    expect(second?.textContent).toContain('+5.0% 24h');
  });

  it('keeps the launch ages current without a new fetch', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    const created = new Date(Date.now() - 20 * 60_000).toISOString();
    const { fetchFn } = router({
      'GET /api/activity': () => Response.json({ rows: [] }),
      'GET /api/launches': () =>
        Response.json({
          launches: [
            {
              mint: PUMP,
              name: 'Fresh Coin',
              symbol: null,
              image: null,
              dex: 'pump-fun',
              createdAt: created,
              liquidityUsd: null,
              marketCapUsd: null,
              volume24hUsd: null,
              changeH24Pct: -0.01,
            },
          ],
          source: { endpoint: '/x', fetchedAt: created },
        }),
    });
    await mount({ fetchFn });
    await until(() => document.querySelector('.launch') !== null);
    expect(document.querySelector('.launch')?.textContent).toContain(
      '20 min ago',
    );
    expect(document.querySelector('.launch')?.textContent).toContain(
      '0.0% 24h',
    );
    expect(document.querySelector('.launch')?.textContent).not.toContain(
      '-0.0%',
    );
    await act(() => {
      vi.advanceTimersByTime(5 * 60_000);
    });
    expect(document.querySelector('.launch')?.textContent).toContain(
      '25 min ago',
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

  it('groups the snapshots of one run in one line with real times, and keeps alerts apart', async () => {
    const at = (s: string) => `2026-12-12T00:00:${s}.000Z`;
    const { fetchFn } = router({
      'GET /api/activity': () =>
        Response.json({
          rows: [
            {
              at: at('25'),
              mint: PUMP,
              text: 'Snapshot taken',
              name: 'Sailor',
            },
            { at: at('24'), mint: DBC, text: 'Holders fell', name: 'Kosmo' },
            { at: at('24'), mint: DBC, text: 'Snapshot taken', name: 'Kosmo' },
            { at: at('23'), mint: HEART, text: 'Snapshot taken' },
          ],
        }),
    });
    await mount({ fetchFn });
    await until(() => document.querySelector('.activity li') !== null);
    const items = [...document.querySelectorAll('.activity li')];
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toContain('Snapshot of 3 watched tokens');
    expect(items[0]?.textContent).toContain('Sailor, Kosmo');
    expect(items[0]?.querySelector('.when')?.textContent).toBe(
      '12 Dec 2026 00:00:25 UTC',
    );
    expect(items[1]?.classList.contains('alerted')).toBe(true);
    expect(items[1]?.textContent).toContain('Holders fell');
  });

  it('shows the token logo and name with a link to it, and the short mint without a name', async () => {
    const { fetchFn } = router({
      'GET /api/activity': () =>
        Response.json({
          rows: [
            {
              at: '2026-12-12T00:36:00.000Z',
              mint: PUMP,
              text: 'Snapshot taken',
              name: 'Sailor',
              image: 'https://example.test/sailor.png',
            },
            {
              at: '2026-12-11T00:36:00.000Z',
              mint: DBC,
              text: 'Snapshot taken',
            },
          ],
        }),
    });
    await mount({ fetchFn });
    await until(() => document.querySelector('.activity li') !== null);
    const [named, bare] = [...document.querySelectorAll('.activity li')];
    expect(named?.querySelector('.token-name')?.textContent).toBe('Sailor');
    expect(named?.querySelector('img')?.getAttribute('src')).toBe(
      'https://example.test/sailor.png',
    );
    expect(named?.textContent).toContain('Checked liquidity, holders');
    expect(named?.querySelectorAll('a')).toHaveLength(1);
    expect(named?.querySelector('a')?.getAttribute('href')).toBe(
      `/?mint=${PUMP}`,
    );
    expect(named?.querySelector('code.mint')?.textContent).toBe(
      `${PUMP.slice(0, 4)}...${PUMP.slice(-4)}`,
    );
    expect(bare?.querySelector('.token-name')?.textContent).toBe(
      `${DBC.slice(0, 4)}...${DBC.slice(-4)}`,
    );
    expect(bare?.querySelector('img')).toBeNull();
  });

  it('shows the ticker beside the name, and an initial where the token has no logo', async () => {
    const { fetchFn } = router({
      'GET /api/activity': () =>
        Response.json({
          rows: [
            {
              at: '2026-12-12T00:36:00.000Z',
              mint: PUMP,
              text: 'Snapshot taken',
              name: 'Sailor',
              symbol: 'SAIL',
            },
          ],
        }),
    });
    await mount({ fetchFn });
    await until(() => document.querySelector('.activity li') !== null);
    const link = document.querySelector('.activity .token');
    expect(link?.textContent).toContain('Sailor');
    expect(link?.textContent).not.toContain('SAIL');
    expect(
      document.querySelector('.activity .token-cell')?.textContent,
    ).toContain('SAIL');
    expect(link?.querySelector('.logo')?.textContent).toBe('S');
  });

  it('counts the lines shown, with one folded run as one snapshot run', async () => {
    const at = '2026-12-12T00:36:00.000Z';
    const snap = (mint: string) => ({ at, mint, text: 'Snapshot taken' });
    const { fetchFn } = router({
      'GET /api/activity': () =>
        Response.json({
          rows: [
            { at, mint: PUMP, text: 'Holders fell' },
            snap(PUMP),
            snap(DBC),
            snap(CLASSIC_MINT),
          ],
        }),
    });
    await mount({ fetchFn });
    await until(() => document.querySelector('.activity li') !== null);
    expect(document.querySelectorAll('.activity li')).toHaveLength(2);
    expect(document.querySelector('.log-count')?.textContent).toBe(
      '1 snapshot run, 1 alert shown',
    );
  });

  it('filters the activity list to alerts', async () => {
    const at = '2026-12-12T00:36:00.000Z';
    const { fetchFn } = router({
      'GET /api/activity': () =>
        Response.json({
          rows: [
            { at, mint: PUMP, text: 'Holders fell' },
            { at, mint: PUMP, text: 'Snapshot taken' },
          ],
        }),
    });
    await mount({ fetchFn });
    await until(() => document.querySelector('.activity li') !== null);
    expect(document.querySelector('.log-count')?.textContent).toBe(
      '1 snapshot run, 1 alert shown',
    );
    await click(button('Alerts only'));
    expect(document.querySelectorAll('.activity li')).toHaveLength(1);
    expect(button('Alerts only')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('says so when the filter leaves no alert to show', async () => {
    const { fetchFn } = router({
      'GET /api/activity': () => Response.json({ rows }),
    });
    await mount({ fetchFn });
    await until(() => button('Alerts only') !== undefined);
    await click(button('Alerts only'));
    expect(document.querySelector('.activity li')).toBeNull();
    expect(document.querySelector('.agent-log')?.textContent).toContain(
      'No alerts among the latest events.',
    );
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
    await click(button('Heartbeat'));
    await until(() => document.querySelector('.grid') !== null);
    expect(document.querySelector('header .finder input')).not.toBeNull();
    expect(document.querySelector('.hero')).toBeNull();
  });

  it('keeps the late peer card in its own view so nothing read moves', async () => {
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
    const ranking = document.querySelector<HTMLElement>('#view-ranking');
    expect(ranking?.hidden).toBe(true);
    expect(ranking?.textContent).toContain('Loading peer comparison');
    expect(
      document.querySelector('#view-overview')?.hasAttribute('hidden'),
    ).toBe(false);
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
    await click(button('Heartbeat'));
    await until(() => document.querySelector('.grid') !== null);
    expect(window.location.search).toBe(`?mint=${HEART}`);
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
          c.url.searchParams.get('mint') === HEART,
      ).length,
    ).toBeGreaterThan(0);
  });

  const submit = () =>
    act(() => {
      document
        .querySelector('form.finder')
        ?.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
    });

  it('names a malformed address inline and fetches nothing', async () => {
    const malformed = 'O'.repeat(40);
    const { fetchFn, calls } = router({
      'GET /api/activity': () => Response.json({ rows: [] }),
    });
    await mount({ fetchFn });
    await type(document.querySelector('.finder input'), malformed);
    await submit();
    expect(document.querySelector('[role=alert]')?.textContent).toContain(
      'not a valid Solana mint address',
    );
    expect(
      document.querySelector<HTMLInputElement>('.finder input')?.value,
    ).toBe(malformed);
    expect(
      calls.filter(
        (c) =>
          c.url.pathname === '/api/search' ||
          c.url.searchParams.get('mint') === malformed,
      ),
    ).toEqual([]);
  });
});

describe('searching by name or ticker', () => {
  const source = {
    endpoint: '/onchain/search/pools',
    fetchedAt: '2026-12-12T10:00:00Z',
  };
  const hit = {
    mint: CLASSIC_MINT,
    name: 'Bonk Classic',
    symbol: 'BONK',
    image: null,
    liquidityUsd: 5000,
  };
  const searchRoutes = (hits: unknown[]) =>
    router({
      'GET /api/activity': () => Response.json({ rows: [] }),
      'GET /api/search': () => Response.json({ hits, source }),
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
  const submit = () =>
    act(() => {
      document
        .querySelector('form.finder')
        ?.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
    });
  const searches = (calls: { url: URL }[]) =>
    calls.filter((c) => c.url.pathname === '/api/search');

  it('suggests matches after a pause in typing, once, and opens the chosen token', async () => {
    const { fetchFn, calls } = searchRoutes([hit]);
    await mount({ fetchFn });
    await type(document.querySelector('.finder input'), 'bon');
    await type(document.querySelector('.finder input'), 'bonk');
    expect(searches(calls)).toHaveLength(0);
    await until(() => document.querySelector('.search-hit') !== null);
    expect(searches(calls)).toHaveLength(1);
    expect(searches(calls)[0]?.url.searchParams.get('q')).toBe('bonk');
    expect(document.querySelector('.search-results')?.textContent).toContain(
      'Bonk Classic',
    );
    await click(document.querySelector('.search-hit'));
    await until(() => document.querySelector('.grid') !== null);
    expect(
      calls.some(
        (c) =>
          c.url.pathname === '/api/mirror' &&
          c.url.searchParams.get('mint') === CLASSIC_MINT,
      ),
    ).toBe(true);
    expect(document.querySelector('.search-results')).toBeNull();
  });

  it('opens search results as a dropdown under the header on a token page', async () => {
    const { fetchFn } = searchRoutes([hit]);
    await mount({
      fetchFn,
      location: { pathname: '/', search: `?mint=${PUMP}` },
    });
    await until(() => document.querySelector('.grid') !== null);
    await type(document.querySelector('.finder input'), 'bonk');
    await until(() => document.querySelector('.search-hit') !== null);
    expect(
      document.querySelector('.topbar .finder-drop .search-results'),
    ).not.toBeNull();
    expect(document.querySelector('main .search-results')).toBeNull();
  });

  it('opens the top match on Enter, with or without suggestions shown first', async () => {
    const { fetchFn, calls } = searchRoutes([hit, { ...hit, mint: PUMP }]);
    await mount({ fetchFn });
    await type(document.querySelector('.finder input'), 'bonk');
    await submit();
    await until(() => document.querySelector('.grid') !== null);
    expect(
      calls.some(
        (c) =>
          c.url.pathname === '/api/mirror' &&
          c.url.searchParams.get('mint') === CLASSIC_MINT,
      ),
    ).toBe(true);
    expect(document.querySelector('.search-results')).toBeNull();
  });

  it('asks for two characters before searching, without calling the worker', async () => {
    const { fetchFn, calls } = searchRoutes([hit]);
    await mount({ fetchFn });
    await type(document.querySelector('.finder input'), 'a');
    await submit();
    expect(document.body.textContent).toContain(
      'A name or ticker needs at least 2 characters.',
    );
    expect(searches(calls)).toHaveLength(0);
  });

  it('answers a repeated search from its own cache', async () => {
    const { fetchFn, calls } = searchRoutes([hit]);
    await mount({ fetchFn });
    await type(document.querySelector('.finder input'), 'Bonk');
    await until(() => document.querySelector('.search-hit') !== null);
    await type(document.querySelector('.finder input'), 'bonk');
    await act(() => new Promise((r) => setTimeout(r, 600)));
    expect(searches(calls)).toHaveLength(1);
    expect(document.querySelector('.search-hit')).not.toBeNull();
  });

  it('says once that nothing matched, keeps the typed text and points to New on Solana', async () => {
    const { fetchFn } = searchRoutes([]);
    await mount({ fetchFn });
    await type(document.querySelector('.finder input'), 'zzzz nothing');
    await submit();
    await until(() => document.querySelector('[role=alert]') !== null);
    const alerts = [...document.querySelectorAll('[role=alert]')];
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.textContent).toContain('zzzz nothing');
    expect(alerts[0]?.querySelector('a')?.getAttribute('href')).toBe(
      '/#launches',
    );
    expect(
      document.querySelector<HTMLInputElement>('.finder input')?.value,
    ).toBe('zzzz nothing');
  });

  it('still opens a pasted address without searching', async () => {
    const { fetchFn, calls } = searchRoutes([hit]);
    await mount({ fetchFn });
    await type(document.querySelector('.finder input'), CLASSIC_MINT);
    await submit();
    await until(() => document.querySelector('.grid') !== null);
    expect(searches(calls)).toHaveLength(0);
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

const POOL = sailor.mainPool?.address ?? '';
const SOL = 'So11111111111111111111111111111111111111112';
const SRC = {
  endpoint: '/x',
  fetchedAt: '2026-12-12T09:00:00.000Z',
  page: PAGE,
};
const candles = (n: number, volume: number): Chart => ({
  points: Array.from({ length: n }, (_, i) => [
    Date.parse(SRC.fetchedAt) / 1000 - (n - 1 - i) * 3600,
    1 + (i % 5) / 10,
  ]),
  volumes: Array.from({ length: n }, () => volume),
  source: { ...SRC, endpoint: '/ohlcv/hour' },
});
const detailed: Mirror = {
  ...sailor,
  chart: candles(10, 50),
  activity: {
    windows: [
      {
        window: '5m',
        changePct: 0,
        volumeUsd: 0,
        buys: 0,
        sells: 0,
        buyers: 0,
        sellers: 0,
      },
      {
        window: '24h',
        changePct: -3.5,
        volumeUsd: 1200,
        buys: 30,
        sells: 10,
        buyers: 12,
        sellers: null,
      },
    ],
    source: SRC,
  },
  pools: {
    pools: [
      {
        address: POOL,
        name: 'Sailor / ZEC',
        dex: 'pump-fun',
        liquidityUsd: 300,
        volume24hUsd: 5,
        trades24h: 4,
        changeH24Pct: 1,
        createdAt: '2026-12-07T21:27:50Z',
        baseMint: PUMP,
        quoteMint: 'ZecMint',
      },
      {
        address: 'OTHERPOOL',
        name: 'Sailor / SOL',
        dex: 'meteora',
        liquidityUsd: 100,
        volume24hUsd: 0,
        trades24h: null,
        changeH24Pct: null,
        createdAt: null,
        baseMint: PUMP,
        quoteMint: SOL,
      },
    ],
    source: SRC,
  },
};

const LATEST_TRADE = {
  time: '2026-12-12T07:42:11Z',
  side: 'buy',
  usd: 5,
  tokens: 1,
  priceUsd: 1,
  wallet: 'W',
  tx: null,
};

async function openDetailed(week: Handler, mirror: Mirror = detailed) {
  const { fetchFn, calls } = router({
    'GET /api/mirror': mirrorRoute(mirror),
    'GET /api/watch': notWatched,
    'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    'GET /api/chart': week,
    'GET /api/trades': () =>
      Response.json({
        trades: [
          { ...LATEST_TRADE, time: '2026-12-12T05:00:00Z' },
          LATEST_TRADE,
        ],
        source: SRC,
      }),
  });
  await mount({ fetchFn });
  await click(button('Heartbeat'));
  await until(() => document.querySelector('.price-card') !== null);
  return calls;
}

describe('the view navigation', () => {
  const open = async (hash: string) => {
    window.history.replaceState(null, '', `/?mint=${PUMP}${hash}`);
    const { fetchFn, calls } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({
      fetchFn,
      location: { pathname: '/', search: `?mint=${PUMP}` },
    });
    await until(() => document.querySelector('.side-nav') !== null);
    return calls;
  };
  const current = () =>
    document
      .querySelector('.side-nav [aria-current="page"]')
      ?.textContent.trim();
  const visible = () =>
    [...document.querySelectorAll<HTMLElement>('.pane')]
      .filter((p) => !p.hidden)
      .map((p) => p.id);

  it('opens the Overview without a hash', async () => {
    await open('');
    expect(current()).toBe('Overview');
    expect(visible()).toEqual(['view-overview']);
  });

  it('opens the view named by the hash', async () => {
    await open('#ranking');
    expect(current()).toBe('Ranking');
    expect(visible()).toEqual(['view-ranking']);
  });

  it('falls back to the Overview for an unknown hash', async () => {
    await open('#nonsense');
    expect(current()).toBe('Overview');
  });

  it('switches view, writes the hash, follows Back and does not refetch', async () => {
    const calls = await open('');
    const mirrors = () =>
      calls.filter((c) => c.url.pathname === '/api/mirror').length;
    const before = mirrors();
    const link = [...document.querySelectorAll('.side-nav a')].find(
      (a) => a.textContent.trim() === 'Update',
    );
    await click(link);
    expect(window.location.hash).toBe('#update');
    expect(window.location.search).toBe(`?mint=${PUMP}`);
    expect(current()).toBe('Update');
    expect(visible()).toEqual(['view-update']);
    expect(mirrors()).toBe(before);
    await act(() => {
      window.history.back();
      return new Promise((r) => setTimeout(r, 20));
    });
    await until(() => current() === 'Overview');
  });

  it('links Home and Verify an update from the nav', async () => {
    await open('');
    const hrefs = [...document.querySelectorAll('.topbar .nav a')].map((a) =>
      a.getAttribute('href'),
    );
    expect(hrefs).toEqual(['/', '/verify']);
    expect(document.querySelector('.side-nav a[href="/"]')).toBeNull();
    expect(document.querySelector('.side-nav a[href="/verify"]')).toBeNull();
  });
});

describe('the dashboard', () => {
  it('asks for the 7 day chart only once chosen, and keeps it', async () => {
    const calls = await openDetailed(() => Response.json(candles(168, 10)));
    const week = () => calls.filter((c) => c.url.pathname === '/api/chart');
    expect(week()).toHaveLength(0);
    await click(button('7d'));
    await until(() => document.querySelector('.range-stats') !== null);
    expect(week()).toHaveLength(1);
    expect(week()[0]?.url.searchParams.get('pool')).toBe(POOL);
    expect(week()[0]?.url.searchParams.get('range')).toBe('7d');
    expect(button('7d')?.getAttribute('aria-pressed')).toBe('true');
    expect(
      document.querySelector('svg.price-chart')?.getAttribute('aria-label'),
    ).toContain('over the last 7 days');
    const dates = [...document.querySelectorAll('svg.price-chart .axis')]
      .map((n) => n.textContent)
      .filter((t) => t.endsWith('Dec'));
    expect(new Set(dates).size).toBe(dates.length);
    await click(button('24h'));
    await click(button('7d'));
    expect(week()).toHaveLength(1);
  });

  it('says when the 7 day chart fails or has too few candles', async () => {
    await openDetailed(() => Response.json({ error: 'x' }, { status: 502 }));
    await click(button('7d'));
    await until(() => document.querySelector('.chart-slot .error') !== null);
    host?.remove();
    await openDetailed(() => Response.json(null));
    await click(button('7d'));
    await until(() =>
      (document.querySelector('.chart-slot')?.textContent ?? '').includes(
        'too few hourly candles',
      ),
    );
  });

  it('draws volume bars only when there is volume', async () => {
    await openDetailed(() => Response.json({}));
    expect(document.querySelectorAll('.price-chart .volume')).toHaveLength(10);
    host?.remove();
    await openDetailed(() => Response.json({}), {
      ...detailed,
      chart: candles(10, 0),
    });
    expect(document.querySelectorAll('.price-chart .volume')).toHaveLength(0);
  });

  it('reads out a candle on hover and with the arrow keys', async () => {
    await openDetailed(() => Response.json({}));
    const svg = document.querySelector('svg.price-chart');
    if (!svg) throw new Error('no chart');
    svg.getBoundingClientRect = () => new DOMRect(0, 0, 720, 300);
    expect(svg.querySelector('.crosshair')).toBeNull();
    await act(() => {
      svg.dispatchEvent(
        new PointerEvent('pointermove', { clientX: 700, bubbles: true }),
      );
    });
    expect(svg.querySelector('.crosshair')?.textContent).toContain(
      'Volume $50',
    );
    await act(() => {
      svg.dispatchEvent(new PointerEvent('pointerleave'));
    });
    expect(svg.querySelector('.crosshair')).toBeNull();
    await act(() => {
      svg.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }),
      );
    });
    expect(svg.querySelector('.crosshair')).not.toBeNull();
    await act(() => {
      svg.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
    expect(svg.querySelector('.crosshair')).toBeNull();
  });

  it('lists the trading windows with a pressure bar where there were trades', async () => {
    await openDetailed(() => Response.json({}));
    const rows = [
      ...(document.querySelectorAll('.data')[0]?.querySelectorAll('tbody tr') ??
        []),
    ];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('No trades');
    expect(
      rows[1]?.querySelector('[role=img]')?.getAttribute('aria-label'),
    ).toBe('Buys 75%, sells 25%');
    expect(rows[1]?.textContent).toContain('-3.5%');
    expect(rows[1]?.querySelector('.down')).not.toBeNull();
    expect(rows[1]?.lastElementChild?.previousElementSibling?.textContent).toBe(
      '-',
    );
  });

  it('lists the pools with their share of liquidity and a GeckoTerminal link', async () => {
    await openDetailed(() => Response.json({}));
    const rows = [
      ...(document.querySelectorAll('.data')[1]?.querySelectorAll('tbody tr') ??
        []),
    ];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('Main');
    expect(rows[1]?.textContent).not.toContain('Main');
    expect(
      rows[0]?.querySelector('[role=img]')?.getAttribute('aria-label'),
    ).toBe("75.0% of the token's liquidity");
    expect(rows[1]?.querySelector('a')?.getAttribute('href')).toBe(
      'https://www.geckoterminal.com/solana/pools/OTHERPOOL',
    );
    expect(rows[1]?.querySelector('a')?.textContent).toBe('Sailor / SOL');
    expect(rows[1]?.querySelector('a')?.getAttribute('title')).toBe(
      'Open on GeckoTerminal',
    );
    expect(rows[1]?.querySelectorAll('td')).toHaveLength(5);
    expect(
      document.querySelector('.pool-card .pool-facts')?.textContent,
    ).toContain('pump.fun');
  });

  it('names venues as people read them and shows a dust pool as under a cent', async () => {
    const [main, other] = detailed.pools?.pools ?? [];
    if (!main || !other) throw new Error('fixture needs two pools');
    await openDetailed(() => Response.json({}), {
      ...detailed,
      pools: {
        source: SRC,
        pools: [
          { ...main, dex: 'raydium-clmm' },
          {
            ...other,
            dex: 'meteora-damm-v2',
            liquidityUsd: 0.0000004203,
            volume24hUsd: 0,
          },
        ],
      },
    });
    const rows = [
      ...(document.querySelectorAll('.data')[1]?.querySelectorAll('tbody tr') ??
        []),
    ];
    expect(rows[0]?.textContent).toContain('Raydium CLMM');
    expect(rows[1]?.textContent).toContain('Meteora DAMM v2');
    expect(rows[1]?.textContent).toContain('< $0.01');
    expect(rows[1]?.textContent).not.toContain('0.0000004203');
    expect(rows[1]?.textContent).not.toContain('meteora-damm-v2');
  });

  it('collapses quiet windows into one line above the 24h row', async () => {
    const quiet = {
      changePct: 0,
      volumeUsd: 0,
      buys: 0,
      sells: 0,
      buyers: 0,
      sellers: 0,
    };
    const day = detailed.activity?.windows.find((w) => w.window === '24h');
    if (!day || !detailed.activity) throw new Error('fixture needs a 24h row');
    await openDetailed(() => Response.json({}), {
      ...detailed,
      activity: {
        ...detailed.activity,
        windows: [
          ...['5m', '15m', '30m', '1h', '6h'].map((window) => ({
            ...quiet,
            window,
          })),
          day,
        ],
      },
    });
    const rows = [
      ...(document.querySelectorAll('.data')[0]?.querySelectorAll('tbody tr') ??
        []),
    ];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('No trades in the last 6 hours');
    expect(rows[1]?.textContent).toContain('24h');
  });

  it('lists the top 8 pools and pages the rest in place, and marks reversed pairs', async () => {
    const [main, other] = detailed.pools?.pools ?? [];
    if (!main || !other) throw new Error('fixture needs two pools');
    const many = Array.from({ length: 10 }, (_, i) => ({
      ...other,
      address: `P${String(i)}`,
      liquidityUsd: 100 - i,
    }));
    await openDetailed(() => Response.json({}), {
      ...detailed,
      pools: {
        source: SRC,
        pools: [
          { ...main, baseMint: 'ZecMint', quoteMint: sailor.mint },
          ...many.slice(0, 9),
        ],
      },
    });
    const rows = () => document.querySelectorAll('.pools-card .data tbody tr');
    expect(rows()).toHaveLength(8);
    expect(rows()[0]?.textContent).toContain('flipped');
    expect(rows()[0]?.textContent).toContain('other token');
    expect(document.querySelector('.pager')?.textContent).toContain(
      '1 to 8 of 10',
    );
    await click(button('Next'));
    expect(rows()).toHaveLength(2);
    expect(document.querySelector('.pager')?.textContent).toContain(
      '9 to 10 of 10',
    );
    await click(button('Previous'));
    expect(rows()).toHaveLength(8);
  });

  it('moves the figure strip into Overview on a phone, and keeps it in the header elsewhere', async () => {
    const inHeader = async () => {
      await openDetailed(() => Response.json({}));
      return [
        document.querySelector('.token .stat-strip') !== null,
        document.querySelector('#view-overview .phone-summary .stat-strip') !==
          null,
      ];
    };
    expect(await inHeader()).toEqual([true, false]);
    if (host) render(null, host);
    host?.remove();
    host = undefined;
    window.history.replaceState(null, '', '/');
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 40rem)',
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    try {
      expect(await inHeader()).toEqual([false, true]);
    } finally {
      vi.unstubAllGlobals();
      vi.stubGlobal('IntersectionObserver', undefined);
    }
  });

  it('shows the main pool figures directly, with no disclosure', async () => {
    await openDetailed(() => Response.json({}));
    expect(document.querySelector('.pool-card .fold')).toBeNull();
    expect(document.querySelector('.pool-card .pool-facts')).not.toBeNull();
  });

  it('notes a non-SOL quote on a pump.fun pool', async () => {
    await openDetailed(() => Response.json({}));
    expect(
      document
        .querySelector('.note-mark')
        ?.parentElement?.getAttribute('title'),
    ).toContain('against ZEC');
  });

  it('shows the ticker chip and the mint once, the market totals and the chart change label', async () => {
    await openDetailed(() => Response.json(candles(168, 10)));
    await until(() => document.querySelector('svg.price-chart') !== null);
    expect(document.querySelector('.sym')).not.toBeNull();
    expect(document.querySelectorAll('code.mint')).toHaveLength(0);
    const text = document.body.textContent;
    expect(text).not.toContain('Market, whole token');
    const card = document.querySelector('.safety-card');
    expect(card?.querySelector('h2')?.textContent).toBe('Token and safety');
    expect(card?.textContent).toContain('Fully diluted value');
    expect(document.querySelector('.rail h3')).toBeNull();
    expect(document.querySelectorAll('.change-24h')).toHaveLength(1);
    expect(text).not.toContain('Chart change');
    expect(document.querySelector('.range-stats')?.textContent).not.toContain(
      'Since',
    );
  });

  it('names the move over a longer window by the chart it covers', async () => {
    await openDetailed(() => Response.json(candles(168, 10)));
    await click(button('7d'));
    await until(() =>
      (document.querySelector('.range-stats')?.textContent ?? '').includes(
        'Change over this chart',
      ),
    );
    expect(document.querySelector('.range-stats')?.textContent).not.toContain(
      'Since',
    );
  });

  it('names where a short chart starts and drops the change it would repeat', async () => {
    await openDetailed(() => Response.json(candles(10, 10)));
    await click(button('7d'));
    await until(() =>
      (document.querySelector('.range-stats')?.textContent ?? '').includes(
        'Chart starts',
      ),
    );
    const stats = document.querySelector('.range-stats')?.textContent ?? '';
    expect(stats).not.toContain('Change over this chart');
    expect(stats).not.toMatch(/only|hours?/);
  });

  it('dates the last trade by the trade itself, not the candle', async () => {
    await openDetailed(() => Response.json({}));
    await until(() =>
      (document.querySelector('.trading-card')?.textContent ?? '').includes(
        'last trade at',
      ),
    );
    const card = document.querySelector('.trading-card')?.textContent ?? '';
    expect(card).toContain('07:42');
    expect(card).not.toContain('10:00');
  });

  it('offers minute candles for a young token and asks for them once chosen', async () => {
    const calls = await openDetailed(() => Response.json(candles(60, 10)));
    expect(button('1h')).not.toBeNull();
    await click(button('1h'));
    await until(() => document.querySelector('.range-stats') !== null);
    const asked = calls.filter((c) => c.url.pathname === '/api/chart');
    expect(asked[0]?.url.searchParams.get('range')).toBe('1h');
    await click(button('6h'));
    expect(
      calls
        .filter((c) => c.url.pathname === '/api/chart')
        .map((c) => c.url.searchParams.get('range')),
    ).toContain('6h');
  });

  it('switches the chart between price and market cap', async () => {
    await openDetailed(() => Response.json({}));
    const label = () =>
      document.querySelector('svg.price-chart')?.getAttribute('aria-label');
    expect(label()).toContain('Price over');
    const before = label();
    await click(button('Market cap'));
    expect(label()).toContain('Market cap over');
    expect(label()).not.toBe(before);
    expect(button('Market cap')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('formats a pool age as its two largest units', () => {
    expect(formatAge('2026-12-01T00:00:00Z', '2026-12-05T16:30:00Z')).toBe(
      '4 d 16 h',
    );
    expect(formatAge('2026-12-01T00:00:00Z', '2026-12-01T03:20:00Z')).toBe(
      '3 h 20 min',
    );
    expect(formatAge('2026-12-01T00:00:00Z', '2026-12-01T00:05:00Z')).toBe(
      '5 min',
    );
  });

  it('copies the mint', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    await openDetailed(() => Response.json({}));
    await click(button('Copy mint'));
    expect(writeText).toHaveBeenCalledWith(sailor.mint);
    await until(() => button('Copied') !== undefined);
    expect(document.querySelector('.token-top')).not.toBeNull();
  });

  it('lays the home page out as the hero beside the activity', async () => {
    const { fetchFn } = router({
      'GET /api/activity': () => Response.json({ rows: [] }),
    });
    await mount({ fetchFn });
    expect(document.querySelector('.home .hero .finder')).not.toBeNull();
  });
});

describe('one value per metric', () => {
  const figureOf = (id: string): Figure => {
    const found = sailor.figures.find((f) => f.id === id);
    if (!found) throw new Error(id);
    return found;
  };
  const METRICS = [
    ['liquidity_usd', 'liquidity', 'Liquidity'],
    ['fdv_usd', 'fdv', 'Fully diluted value'],
    ['price_change_24h_pct', 'priceChange24h', '24h price change'],
  ] as const;
  const stale = (id: string): Figure => {
    const f = figureOf(id);
    return { ...f, value: f.value === 0 ? 3.3 : f.value * 1.5 + 2 };
  };
  const rankFigure = (metric: string): Figure => ({
    id: `cohort.${metric}.rank`,
    value: 1,
    outOf: 4,
    label: metric,
    unit: 'rank',
    source: cohort.peers.source,
  });
  const own = (id: string, metric: string): Figure => ({
    ...stale(id),
    id: `cohort.${metric}.own`,
  });
  const median = (id: string, metric: string): Figure => ({
    ...stale(id),
    id: `cohort.${metric}.median`,
    value: 1,
  });
  const peer = (n: number): ComparePool => ({
    address: `Peer${String(n)}`,
    name: `Peer${String(n)} / SOL`,
    mint: null,
    createdAt: '2026-12-07T21:27:50.000Z',
    ours: false,
    liquidity: 50 * n,
    volume24h: 2000 + 10 * n,
    fdv: 5000 * n,
    transactions24h: 5 * n,
    uniqueTraders24h: n,
    priceChange24h: n,
  });
  const ours: ComparePool = {
    ...peer(0),
    address: POOL,
    name: 'Sailor / SOL',
    ours: true,
    liquidity: stale('liquidity_usd').value,
    fdv: stale('fdv_usd').value,
    priceChange24h: stale('price_change_24h_pct').value,
  };
  const served: CompareResult = {
    pool: POOL,
    window: cohort.window,
    truncated: false,
    pools: [ours, peer(1), peer(2), peer(3)],
    selected: ['Peer1', 'Peer2', 'Peer3'],
    series: [],
    sources: { peers: cohort.peers.source, own: cohort.peers.source },
    status: 'ok',
  };
  const ranked: CohortResult = {
    ...cohort,
    ranks: METRICS.map(([, metric]) => rankFigure(metric)),
    owns: Object.fromEntries(
      METRICS.map(([id, metric]) => [`cohort.${metric}.rank`, own(id, metric)]),
    ),
    medians: Object.fromEntries(
      METRICS.map(([id, metric]) => [
        `cohort.${metric}.rank`,
        median(id, metric),
      ]),
    ),
    peerValues: Object.fromEntries(
      METRICS.map(([, metric]) => [`cohort.${metric}.rank`, [1, 2, 3]]),
    ),
  };

  it('shows the same 24h change, liquidity and FDV in the header, peers, side by side and update', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json(ranked),
      'GET /api/compare': () => Response.json(served),
    });
    await mount({ fetchFn });
    await click(button('Heartbeat'));
    await until(
      () =>
        document.querySelector('.cmp-table') !== null &&
        document.querySelector('#cohort-h') !== null &&
        document
          .querySelector('#update-h')
          ?.closest('section')
          ?.querySelector('textarea') != null,
    );
    const part = (selector: string) =>
      document.querySelector(selector)?.closest('section')?.textContent ?? '';
    const sections = {
      peers: part('#cohort-h'),
      table: document.querySelector('.cmp-table')?.textContent ?? '',
      update:
        document
          .querySelector('#update-h')
          ?.closest('section')
          ?.querySelector('textarea')?.value ?? '',
    };
    for (const [id] of METRICS) {
      const fresh = formatFigure(figureOf(id));
      const old = formatFigure(stale(id));
      expect(fresh).not.toBe(old);
      expect(sections.peers).toContain(fresh);
      expect(sections.table).toContain(fresh);
      expect(document.body.textContent).not.toContain(old);
      expect(sections.update).not.toContain(old);
    }
    expect(sections.update).toContain(formatFigure(figureOf('liquidity_usd')));
    const rank = document.querySelector('.cmp-table tbody tr td')?.textContent;
    expect(rank).toContain('of 4 in the set');
  });
});
