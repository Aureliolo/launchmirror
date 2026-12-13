// @vitest-environment happy-dom
import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HolderTrend, Mirror, TradeList } from '../../src/web/api';
import {
  CurveProgress,
  HoldersCard,
  formatAgo,
  SafetyCard,
  SocialLinks,
  tradePrice,
  TradesCard,
  tradeTime,
} from '../../src/web/details-view';
import { StatStrip } from '../../src/web/mirror-view';
import {
  MainPoolCard,
  PoolsCard,
  TradingCard,
} from '../../src/web/trading-view';
import pumpMirror from './fixtures/mirror-pump-fun.json';

const source = { endpoint: '/x', fetchedAt: '2026-12-11T23:58:11.994Z' };
const sailor = {
  ...(pumpMirror as Mirror),
  holders: {
    rows: [
      { rank: 1, address: 'W'.repeat(40), label: null, sharePct: 12.5 },
      { rank: 2, address: 'P'.repeat(40), label: 'LP', sharePct: 3.25 },
    ],
    source,
  },
} satisfies Mirror;
const tradeList: TradeList = {
  trades: [
    {
      time: '2026-12-11T23:33:07Z',
      side: 'sell',
      usd: 10.38,
      tokens: 1188929.2,
      priceUsd: 0.0000087,
      wallet: 'EHZrLMpP9qQpKrRhrfmwjEj8FETFBarSA7CouXCXAQgM',
      tx: 'TXSIG',
    },
  ],
  source,
};
const trend: HolderTrend = {
  points: [
    ['2026-11-14', 100],
    ['2026-12-12', 150],
  ],
  source,
};

let host: HTMLElement | undefined;
async function show(node: preact.ComponentChild) {
  const el = document.createElement('div');
  host = el;
  document.body.append(el);
  await act(() => {
    render(node, el);
  });
  return el;
}
afterEach(() => {
  if (host) render(null, host);
  host?.remove();
  host = undefined;
});

describe('Trades and Holders cards', () => {
  it('loads trades at once, the holder history only once Holders is shown, and never twice', async () => {
    const fetchFn = vi.fn((input: URL | string) =>
      Promise.resolve(
        Response.json(
          String(input).startsWith('/api/trades') ? tradeList : trend,
        ),
      ),
    );
    const f = fetchFn as unknown as typeof fetch;
    const el = await show(
      <div>
        <TradesCard mirror={sailor} fetchFn={f} />
        <HoldersCard mirror={sailor} fetchFn={f} shown={false} />
      </div>,
    );
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(String(fetchFn.mock.calls[0]?.[0])).toContain('/api/trades?');
    expect(el.textContent).toContain('Sell');
    expect(el.textContent).toContain('23:33:07');
    expect(el.textContent).toContain('10.38');
    expect(
      el.querySelector('a[href="https://solscan.io/tx/TXSIG"]'),
    ).not.toBeNull();
    expect(el.querySelector('[role="tab"]')).toBeNull();

    await act(() => {
      render(
        <div>
          <TradesCard mirror={sailor} fetchFn={f} />
          <HoldersCard mirror={sailor} fetchFn={f} shown />
        </div>,
        el,
      );
    });
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(String(fetchFn.mock.calls[1]?.[0])).toContain('/api/holders-trend?');
    expect(el.textContent).toContain('12.50%');
    expect(el.textContent).toContain('LP');
    expect(el.textContent).toContain('Daily holder count over');
    expect(el.textContent).toContain('100 to 150');
    expect(el.textContent).toContain('the first ten rows hold 12.5%');

    await act(() => {
      render(
        <div>
          <TradesCard mirror={sailor} fetchFn={f} />
          <HoldersCard mirror={sailor} fetchFn={f} shown={false} />
        </div>,
        el,
      );
    });
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});

describe('SafetyCard', () => {
  it('states revoked, present with its address, and not reported', async () => {
    const el = await show(
      <SafetyCard
        mirror={{
          ...sailor,
          safety: {
            mintAuthority: { state: 'revoked', address: null },
            freezeAuthority: {
              state: 'present',
              address: 'A1b2C3d4E5f6G7h8J9k1M2n3P4q5R6s7T8u9V1w2X3y4',
            },
            source,
          },
        }}
      />,
    );
    expect(el.textContent).toContain('Mint authority');
    expect(el.textContent).toContain('Revoked');
    expect(el.textContent).toContain('Present');
    expect(el.textContent).toContain('A1b2...X3y4');
  });

  it('says once that neither authority is reported, rather than two empty rows', async () => {
    const bare = await show(
      <SafetyCard
        mirror={{
          ...sailor,
          safety: {
            mintAuthority: { state: 'unknown', address: null },
            freezeAuthority: { state: 'unknown', address: null },
            source,
          },
        }}
      />,
    );
    expect(bare.textContent).toContain(
      'does not say whether this token has a mint',
    );
    expect(bare.querySelector('.chip.good')).toBeNull();
    expect(bare.textContent).not.toContain('Not reported');
    expect(bare.textContent).not.toContain('Mint authority');
  });

  it('reads the top 10 share, trust score and authorities as one verdict', async () => {
    const withTop10 = (value: number): Mirror => ({
      ...sailor,
      figures: sailor.figures.map((f) =>
        f.id === 'top10_holder_share_pct' ? { ...f, value } : f,
      ),
      safety: {
        mintAuthority: { state: 'present', address: null },
        freezeAuthority: { state: 'revoked', address: null },
        source,
      },
    });
    const risky = await show(<SafetyCard mirror={withTop10(80)} />);
    const read = risky.querySelector('.safety-read');
    expect(read?.textContent).toContain('3 flags');
    expect(read?.textContent).toContain('top 10 wallets hold 80.0%');
    expect(read?.textContent).toContain('trust score is low');
    expect(read?.textContent).toContain('mint authority is still present');
    expect(risky.querySelector('[data-figure=gt_score]')).not.toBeNull();
    expect(risky.textContent).toContain(
      'Top 10 holder share, without pool wallets',
    );
    const calm = await show(
      <SafetyCard
        mirror={{
          ...withTop10(20),
          figures: withTop10(20).figures.map((f) =>
            f.id === 'gt_score' ? { ...f, value: 90 } : f,
          ),
          safety: {
            mintAuthority: { state: 'revoked', address: null },
            freezeAuthority: { state: 'revoked', address: null },
            source,
          },
        }}
      />,
    );
    expect(calm.querySelector('.safety-read')?.textContent).toBe('No flags');
  });
});

describe('SocialLinks and CurveProgress', () => {
  it('shows only the links it has', async () => {
    const el = await show(
      <SocialLinks
        links={{
          websites: ['https://www.sailor.example/path'],
          twitter: 'https://x.com/sailor',
          telegram: null,
          discord: null,
        }}
      />,
    );
    expect(
      [...el.querySelectorAll('a.icon-link')].map((a) =>
        a.getAttribute('aria-label'),
      ),
    ).toEqual([expect.stringContaining('sailor.example'), 'X (Twitter)']);
    expect(el.querySelector('a svg')).not.toBeNull();
    const none = await show(
      <SocialLinks
        links={{ websites: [], twitter: null, telegram: null, discord: null }}
      />,
    );
    expect(none.querySelector('a')).toBeNull();
  });

  it('shows the curve only for a token that has not graduated', async () => {
    const launching = (graduated: boolean | null, pct: number | null) => ({
      ...sailor,
      launchpad: { dexId: 'pump-fun', graduated, graduationPct: pct },
    });
    const el = await show(<CurveProgress mirror={launching(false, 55.84)} />);
    expect(el.textContent).toContain('55.8%');
    expect(
      (await show(<CurveProgress mirror={launching(true, 100)} />)).textContent,
    ).toBe('');
    expect(
      (await show(<CurveProgress mirror={launching(false, null)} />))
        .textContent,
    ).toBe('');
  });
});

describe('trades table', () => {
  const trade = (time: string, tokens: number, price: number) => ({
    time,
    side: 'buy' as const,
    usd: 1234.5,
    tokens,
    priceUsd: price,
    wallet: 'EHZrLMpP9qQpKrRhrfmwjEj8FETFBarSA7CouXCXAQgM',
    tx: null,
  });
  const serve = (list: TradeList) =>
    (() => Promise.resolve(Response.json(list))) as unknown as typeof fetch;

  it('gives each trade an age and a date when it is not from today, with fixed precision', async () => {
    const el = await show(
      <TradesCard
        mirror={sailor}
        fetchFn={serve({
          trades: [
            trade('2026-12-11T23:57:40Z', 1500, 0.00000854),
            trade('2026-12-10T08:00:00Z', 22000.5, 0.0000087),
          ],
          source,
        })}
      />,
    );
    await act(() => new Promise((r) => setTimeout(r, 5)));
    const rows = [...el.querySelectorAll('tbody tr')].map((r) =>
      [...r.querySelectorAll('td')].map((c) => c.textContent),
    );
    expect(rows[0]).toEqual([
      '23:57:40',
      'Buy',
      '$1,234.50',
      '1,500',
      '$0.0₅8540',
      'EHZr...AQgM',
    ]);
    expect(rows[1]?.slice(0, 1)).toEqual(['10 Dec 08:00:00']);
    expect(rows[1]?.[3]).toBe('22,001');
    expect(el.querySelector('thead')?.textContent).not.toContain('Age');
    expect(el.querySelector('tbody td')?.getAttribute('title')).toContain(
      '31s ago',
    );
  });

  it('shows no link look on wallets and says older trades sit behind a scroll', async () => {
    const el = await show(
      <TradesCard
        mirror={sailor}
        fetchFn={serve({
          trades: Array.from({ length: 12 }, (_, i) => ({
            ...trade('2026-12-11T23:00:00Z', 5000, 0.5),
            tx: 'TX' + String(i),
          })),
          source,
        })}
      />,
    );
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(el.querySelector('tbody a.plain code')).not.toBeNull();
    expect(el.querySelector('tbody td a.plain[href*="/tx/"]')).not.toBeNull();
    expect(el.querySelector('.table-scroll.more')).not.toBeNull();
    expect(el.textContent).toContain('Scroll the table for older ones');
  });

  it('formats age, date and price by one rule', () => {
    const now = '2026-12-12T12:00:00Z';
    expect(formatAgo('2026-12-12T11:59:59Z', now)).toBe('1s ago');
    expect(formatAgo('2026-12-12T11:02:00Z', now)).toBe('58m ago');
    expect(formatAgo('2026-12-12T07:00:00Z', now)).toBe('5h ago');
    expect(tradeTime('2026-12-12T07:00:01Z', now)).toBe('07:00:01');
    expect(tradeTime('2026-12-09T07:00:01Z', now)).toBe('9 Dec 07:00:01');
    expect(tradePrice(0.00000854)).toBe('$0.0₅8540');
    expect(tradePrice(0.0123)).toBe('$0.01230');
    expect(tradePrice(2.5)).toBe('$2.5000');
  });
});

describe('token header and pool cards', () => {
  const pool = {
    address: 'POOLADDR1234567890',
    name: 'Sailor / ZEC',
    dex: 'pump-fun',
    liquidityUsd: 5260,
    volume24hUsd: 2490,
    trades24h: 80,
    changeH24Pct: 3,
    createdAt: '2026-12-07T21:27:00Z',
    baseMint: sailor.mint,
    quoteMint: 'ZecMint',
    implausible: false,
  };
  const list = { pools: [pool], source };

  it('puts market cap, liquidity, volume, holders and age in the header strip', async () => {
    const figures = sailor.figures.map((f) =>
      f.id === 'fdv_usd'
        ? { ...f, id: 'market_cap_usd', label: 'Market cap' }
        : f,
    );
    const el = await show(
      <StatStrip
        mirror={{ ...sailor, pools: list, figures, createdAt: pool.createdAt }}
      />,
    );
    const labels = [...el.querySelectorAll('dt')].map((d) => d.textContent);
    expect(labels).toEqual([
      'Market cap',
      'Liquidity, all pools',
      'Volume 24h, all pools',
      'Holders',
      'Age',
    ]);
    expect(el.querySelector('[data-figure=age] dd')?.textContent).toBe(
      '4 d 2 h',
    );
  });

  it('says the age is a floor when the pool list was cut, and labels an FDV fallback FDV', async () => {
    const el = await show(
      <StatStrip
        mirror={{
          ...sailor,
          pools: list,
          createdAt: pool.createdAt,
          createdAtIsFloor: true,
        }}
      />,
    );
    expect(el.querySelector('[data-figure=age] dd')?.textContent).toBe(
      '4 d 2 h',
    );
    expect(el.querySelector('[data-figure=age] dt')?.textContent).toBe(
      "Oldest pool's age",
    );
    const first = el.querySelector('dt');
    expect(first?.textContent).toBe('FDV');
    expect(el.querySelector('[data-figure=fdv_usd] dd')?.textContent).toContain(
      '(no market cap)',
    );
  });

  it('explains an unusual pairing in the main pool card itself', async () => {
    const el = await show(
      <MainPoolCard
        list={list}
        mainPool={pool.address}
        mint={sailor.mint}
        figures={[]}
      />,
    );
    expect(el.querySelector('.pool-note')?.textContent).toContain(
      'pump.fun pools normally quote in SOL',
    );
    expect(el.textContent).not.toContain('Age');
  });

  it('leaves an implausible pool out of the share total and flags it', async () => {
    const odd = {
      ...pool,
      address: 'OddPool',
      implausible: true,
      liquidityUsd: 900_000_000,
    };
    const el = await show(
      <PoolsCard
        list={{ source, pools: [odd, { ...pool, implausible: false }] }}
        mainPool={pool.address}
        mint={sailor.mint}
      />,
    );
    const rows = [...el.querySelectorAll('tbody tr')];
    expect(rows[0]?.textContent).toContain('implausible liquidity');
    expect(rows[1]?.querySelector('.share-col')?.textContent).toContain('100');
  });

  it('stacks the trading activity table on a phone', async () => {
    const activity = {
      windows: [
        {
          window: '24h' as const,
          changePct: 1,
          volumeUsd: 2,
          buys: 3,
          sells: 4,
          buyers: 5,
          sellers: 6,
        },
      ],
      source,
    };
    const el = await show(<TradingCard activity={activity} />);
    expect(el.querySelector('table')?.classList.contains('stack')).toBe(true);
  });

  it('stacks the holders table on a phone', async () => {
    const el = await show(
      <HoldersCard mirror={sailor} fetchFn={fetch} shown={false} />,
    );
    const table = el.querySelector('table');
    expect(table?.classList.contains('stack')).toBe(true);
    for (const td of table?.querySelectorAll('tbody td') ?? [])
      expect(td.getAttribute('data-label')).not.toBeNull();
  });

  it('keeps the tags to their content and shows flipped as neutral', async () => {
    const el = await show(
      <PoolsCard
        list={{
          source,
          pools: [{ ...pool, quoteMint: sailor.mint, baseMint: 'ZecMint' }],
        }}
        mainPool={pool.address}
        mint={sailor.mint}
      />,
    );
    const flags = [...el.querySelectorAll('.flag')];
    expect(flags.map((f) => f.textContent)).toEqual(['Main', 'flipped']);
    expect(flags[1]?.classList.contains('neutral')).toBe(true);
  });
});
