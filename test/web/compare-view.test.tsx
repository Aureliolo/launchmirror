// @vitest-environment happy-dom
import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComparePool, CompareResult } from '../../src/shared/compare';
import type { Mirror } from '../../src/web/api';
import { CompareView } from '../../src/web/compare-view';

vi.stubGlobal('IntersectionObserver', undefined);

const POOL = 'OurPool11111111111111111111111111111111111';
const mirror = {
  mint: 'OurMint',
  name: 'Sailor',
  symbol: 'SAIL',
  image: null,
  launchpad: { dexId: 'pump-fun', graduated: false },
  mainPool: {
    address: POOL,
    dex: 'pump-fun',
    createdAt: '2026-12-07T21:27:50Z',
  },
  figures: [],
  skipped: [],
} as Mirror;

const pool = (
  address: string,
  name: string,
  volume24h: number | null,
  liquidity: number | null,
  ours = false,
): ComparePool => ({
  address,
  name,
  mint: `${address}mint1234567890`,
  createdAt: '2026-12-07T21:27:50.000Z',
  ours,
  liquidity,
  volume24h,
  fdv: 5000,
  transactions24h: 10,
  uniqueTraders24h: 4,
  priceChange24h: volume24h === null ? null : -2.5,
});

const source = {
  endpoint: '/onchain/pools/megafilter',
  fetchedAt: '2026-12-12T10:00:00.000Z',
};
const walk = (end: number) =>
  [0, 1, 2, 3].map(
    (i) => [1_765_000_000 + i * 900, 1 + (end * i) / 300] as const,
  );
const seriesOf = (address: string, end: number) => ({
  address,
  points: walk(end),
  source,
});

const pools = [
  pool(POOL, 'Sailor / SOL', 1900, 4000, true),
  pool('PeerBig', 'Big / SOL', 5000, 20000),
  pool('PeerMid', 'Mid / SOL', 1400, 3000),
  pool('PeerLow', 'Low / SOL', 50, 1500),
  pool('PeerIdle', 'Idle / SOL', 0, 1200),
  pool('PeerFresh', 'Fresh / SOL', 1700, 2200),
];

const result = (selected: string[]): CompareResult => ({
  pool: POOL,
  window: { from: '2026-12-07T21:26:50.000Z', to: '2026-12-07T21:28:50.000Z' },
  truncated: false,
  pools,
  selected,
  series: [POOL, ...selected].map((a, i) =>
    seriesOf(a, Math.max(-90, (i + 1) * 30 * (i % 2 ? -1 : 1))),
  ),
  sources: { peers: source, own: source },
  status: 'ok',
});

let host: HTMLElement | undefined;
afterEach(() => {
  if (host) render(null, host);
  host?.remove();
  host = undefined;
});

function server(replies: (peers: string[] | null) => CompareResult) {
  const asked: (string | null)[] = [];
  const fetchFn = vi.fn((input: URL | string) => {
    const url = new URL(String(input), 'http://localhost');
    asked.push(url.searchParams.get('peers'));
    const peers = url.searchParams.get('peers');
    return Promise.resolve(
      Response.json(
        replies(peers === null ? null : peers.split(',').filter(Boolean)),
      ),
    );
  }) as unknown as typeof fetch;
  return { fetchFn, asked };
}

async function open(fetchFn: typeof fetch) {
  const el = document.createElement('div');
  host = el;
  document.body.append(el);
  await act(() => {
    render(<CompareView mirror={mirror} fetchFn={fetchFn} />, el);
  });
  await until(() => el.querySelector('.compare') !== null);
  return el;
}

async function until(check: () => boolean) {
  for (let i = 0; i < 50 && !check(); i += 1)
    await act(() => new Promise((r) => setTimeout(r, 5)));
  expect(check()).toBe(true);
}

const click = (el: Element | null | undefined) =>
  act(() => {
    (el as HTMLElement).click();
  });

const key = (el: Element | null, name: string) =>
  act(() => {
    el?.dispatchEvent(
      new KeyboardEvent('keydown', { key: name, bubbles: true }),
    );
  });

const text = (el: Element | null | undefined) => el?.textContent ?? '';

const defaults = ['PeerBig', 'PeerFresh', 'PeerMid'];
const live = () => server((peers) => result(peers ?? defaults));

describe('the side-by-side table', () => {
  it('shows our pool and each default peer as a column with every ranked figure', async () => {
    const el = await open(live().fetchFn);
    const heads = [
      ...el.querySelectorAll(
        '.cmp-table thead th.s0, .cmp-table thead th.s1, .cmp-table thead th.s2, .cmp-table thead th.s3',
      ),
    ];
    expect(heads.map((h) => text(h.querySelector('strong')))).toEqual([
      'Sailor',
      'Big',
      'Fresh',
      'Mid',
    ]);
    expect(text(heads[0])).toContain('Ours');
    expect(text(heads[1])).toContain('7 Dec 2026 21:27 UTC');
    const rows = [...el.querySelectorAll('.cmp-table tbody tr')];
    expect(rows.map((r) => text(r.querySelector('th')))).toEqual([
      'Liquidity',
      '24h volume',
      'Fully diluted value',
      '24h transaction count',
      '24h trader count',
      '24h price change',
    ]);
    const volume = rows[1];
    expect(
      [...(volume?.querySelectorAll('td') ?? [])]
        .slice(0, 4)
        .map((c) => text(c.querySelector('.num'))),
    ).toEqual(['$1.9k', '$5k', '$1.7k', '$1.4k']);
    expect(volume?.querySelectorAll('.fill')).toHaveLength(4);
  });

  it('marks the leader of a row and ranks each pool among the whole set', async () => {
    const el = await open(live().fetchFn);
    const volume = el.querySelectorAll('.cmp-table tbody tr')[1];
    const cells = [...(volume?.querySelectorAll('td') ?? [])];
    expect(text(cells[1])).toContain('Best of these');
    expect(text(cells[1])).toContain('#1 of 4');
    expect(text(cells[0])).not.toContain('Best of these');
    expect(text(cells[0])).toContain('#2 of 4');
    const same = el.querySelectorAll('.cmp-table tbody tr')[2];
    expect(text(same)).not.toContain('Best of these');
  });

  it('keeps the CoinGecko source reachable', async () => {
    const el = await open(live().fetchFn);
    const marks = el.querySelectorAll('.src.line button');
    expect(marks.length).toBe(3);
    expect(marks[0]?.textContent).toBe('Sources');
  });
});

describe('the phone view of the table', () => {
  it('offers one peer at a time with a picker that moves the shown column', async () => {
    const el = await open(live().fetchFn);
    const table = el.querySelector('.cmp-table');
    expect(table?.getAttribute('data-view')).toBe('1');
    const picker = el.querySelector<HTMLSelectElement>('.cmp-pick select');
    expect(
      [...(picker?.options ?? [])].map((option) => option.textContent),
    ).toEqual(['Big', 'Fresh', 'Mid']);
    await act(() => {
      if (picker) picker.value = '3';
      picker?.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(table?.getAttribute('data-view')).toBe('3');
    expect(
      el.querySelectorAll('.cmp-table tbody tr:first-child [data-col]'),
    ).toHaveLength(4);
  });
});

describe('swapping peers', () => {
  it('swaps one column for a peer found by search and asks only for the new list', async () => {
    const { fetchFn, asked } = live();
    const el = await open(fetchFn);
    await click(
      el.querySelector('button[aria-label="Change Fresh for another peer"]'),
    );
    const search = el.querySelector<HTMLInputElement>('input[type=search]');
    if (!search) throw new Error('missing search field');
    expect(text(el.querySelector('.swap-list'))).not.toContain('Big');
    await act(() => {
      search.value = 'low';
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const options = [...el.querySelectorAll('.swap-list button')];
    expect(options.map((b) => text(b.querySelector('strong')))).toEqual([
      'Low',
    ]);
    await click(options[0]);
    await until(() =>
      text(el.querySelector('.cmp-table thead')).includes('Low'),
    );
    expect(asked.at(-1)).toBe('PeerBig,PeerLow,PeerMid');
    expect(el.querySelector('.swapper')).toBeNull();
  });

  it('removes a column and adds a peer back into the free slot', async () => {
    const { fetchFn, asked } = live();
    const el = await open(fetchFn);
    await click(
      el.querySelector('button[aria-label="Remove Big from the comparison"]'),
    );
    await until(() => {
      const head = text(el.querySelector('.cmp-table thead'));
      return head.includes('Fresh') && !head.includes('Big');
    });
    expect(asked.at(-1)).toBe('PeerFresh,PeerMid');
    await click(
      [...el.querySelectorAll('button')].find((b) => text(b) === 'Add a peer'),
    );
    await click(el.querySelector('.swap-list button'));
    await until(
      () => el.querySelectorAll('.cmp-table thead th.s3').length === 1,
    );
    expect(asked.at(-1)?.split(',')).toHaveLength(3);
  });

  it('closes the list on Cancel without asking again', async () => {
    const { fetchFn, asked } = live();
    const el = await open(fetchFn);
    await click(
      el.querySelector('button[aria-label="Change Big for another peer"]'),
    );
    expect(el.querySelector('.swapper')).not.toBeNull();
    await click(
      [...el.querySelectorAll('.swapper button')].find(
        (b) => text(b) === 'Cancel',
      ),
    );
    expect(el.querySelector('.swapper')).toBeNull();
    expect(asked).toHaveLength(1);
  });
});

describe('peer images', () => {
  it('shows the CoinGecko image for a peer and an initial when there is none', async () => {
    const withImage = (p: ComparePool) =>
      p.address === 'PeerBig' ? { ...p, image: 'https://img.test/big.png' } : p;
    const { fetchFn } = server((peers) => ({
      ...result(peers ?? defaults),
      pools: pools.map(withImage),
    }));
    const el = await open(fetchFn);
    const heads = [...el.querySelectorAll('.cmp-table thead th')];
    const big = heads.find((h) => text(h).includes('Big'));
    const fresh = heads.find((h) => text(h).includes('Fresh'));
    expect(big?.querySelector('img.avatar')?.getAttribute('src')).toBe(
      'https://img.test/big.png',
    );
    expect(fresh?.querySelector('img.avatar')).toBeNull();
  });
});

describe('the overlaid chart', () => {
  it('draws one line per compared pool with a legend of the same names', async () => {
    const el = await open(live().fetchFn);
    const chart = el.querySelector('svg.cmp-chart:not(.scatter)');
    expect(chart?.querySelectorAll('path.line')).toHaveLength(4);
    expect(chart?.querySelectorAll('path.line.ours')).toHaveLength(1);
    const legend = [...el.querySelectorAll('.legend li')].map(text);
    expect(
      legend.map((l) =>
        l.replace(
          /[+-][\d.]+% from the chart's first candle, not the 24h change$/,
          '',
        ),
      ),
    ).toEqual(['Sailor (ours)', 'Big', 'Fresh', 'Mid']);
    expect(legend[1]).toContain(
      "-60.0% from the chart's first candle, not the 24h change",
    );
    expect(legend[1]).not.toContain('-2.5%');
    expect(chart?.querySelectorAll('text.axis').length).toBeGreaterThan(5);
  });

  it('reads every line at one time from the keyboard', async () => {
    const el = await open(live().fetchFn);
    const chart = el.querySelector('svg.cmp-chart:not(.scatter)');
    expect(text(el.querySelector('.readout'))).toContain('Hover the chart');
    await key(chart, 'ArrowLeft');
    const readout = text(el.querySelector('.readout'));
    expect(readout).toContain('UTC');
    for (const name of ['Sailor', 'Big', 'Fresh', 'Mid'])
      expect(readout).toContain(name);
    expect(readout).toContain('+30.0%');
    await key(chart, 'Escape');
    expect(text(el.querySelector('.readout'))).toContain('Hover the chart');
  });

  it('says so, and draws the rest, when a peer has no chart', async () => {
    const { fetchFn } = server((peers) => {
      const full = result(peers ?? defaults);
      return {
        ...full,
        series: full.series.filter((s) => s.address !== 'PeerMid'),
      };
    });
    const el = await open(fetchFn);
    const chart = el.querySelector('svg.cmp-chart:not(.scatter)');
    expect(chart?.querySelectorAll('path.line')).toHaveLength(3);
    expect(text(el.querySelector('.legend'))).toContain('no chart');
    expect(text(el.querySelectorAll('.compare-card')[1])).toContain(
      'No chart from CoinGecko for Mid',
    );
  });
});

describe('the peer scatter', () => {
  it('draws every pool with volume and counts the idle ones', async () => {
    const el = await open(live().fetchFn);
    const scatter = el.querySelector('svg.scatter');
    expect(scatter?.querySelectorAll('circle.pool-dot')).toHaveLength(2);
    expect(scatter?.querySelector('rect.floor')).not.toBeNull();
    expect(scatter?.querySelectorAll('circle.pick-dot')).toHaveLength(4);
    expect(text(scatter?.querySelector('.own-label'))).toBe('Sailor');
    expect(text(el.querySelectorAll('.compare-card')[2])).toContain(
      '1 pool has no 24h volume and sit on the marked row',
    );
    expect(scatter?.getAttribute('aria-label')).toContain(
      'Ours: $4k liquidity, $1.9k volume',
    );
  });

  it('names a pool and its figures when stepped to it', async () => {
    const el = await open(live().fetchFn);
    const scatter = el.querySelector('svg.scatter');
    await key(scatter, 'ArrowRight');
    const first = text(el.querySelector('.compare-card:last-of-type .readout'));
    expect(first).toContain('Idle / SOL');
    await key(scatter, 'ArrowRight');
    const second = text(
      el.querySelector('.compare-card:last-of-type .readout'),
    );
    expect(second).toContain('Low / SOL');
    expect(second).toContain('Liquidity');
    expect(second).toContain('$1.5k');
    expect(second).toContain('$50');
    for (let i = 0; i < 6; i += 1) {
      if (
        text(el.querySelector('.compare-card:last-of-type .readout')).includes(
          '(ours)',
        )
      )
        break;
      await key(scatter, 'ArrowRight');
    }
    expect(
      text(el.querySelector('.compare-card:last-of-type .readout')),
    ).toContain('Sailor (ours)');
  });
});

describe('the scatter axes and labels', () => {
  it('writes both axes in one short format and labels every compared pool', async () => {
    const el = await open(live().fetchFn);
    const scatter = el.querySelector('svg.scatter');
    const axis = [...(scatter?.querySelectorAll('text.axis') ?? [])].map(text);
    expect(axis).toContain('$1k');
    expect(axis).toContain('$10k');
    expect(axis.some((a) => /^\$\d+\.\d{2,}$/.test(a))).toBe(false);
    const labels = [
      ...(scatter?.querySelectorAll('.own-label, .peer-label') ?? []),
    ].map(text);
    expect(labels).toEqual(expect.arrayContaining(['Sailor', 'Big', 'Mid']));
  });
});

describe('the swap list', () => {
  it('flags a pool whose FDV is below its liquidity', async () => {
    const { fetchFn } = server((peers) => ({
      ...result(peers ?? defaults),
      pools: pools.map((p) =>
        p.address === 'PeerLow' ? { ...p, fdv: 100 } : p,
      ),
    }));
    const el = await open(fetchFn);
    await click(
      el.querySelector('button[aria-label="Change Fresh for another peer"]'),
    );
    const rows = [...el.querySelectorAll('.swap-list button')];
    const flagged = rows.filter((b) => text(b).includes('FDV below liquidity'));
    expect(flagged.map((b) => text(b.querySelector('strong')))).toEqual([
      'Low',
    ]);
  });
});

describe('the table details', () => {
  it('shows a short mint under each name and flags an FDV below liquidity', async () => {
    const el = await open(live().fetchFn);
    const heads = [...el.querySelectorAll('.cmp-table thead .col-name')];
    expect(text(heads[1]?.querySelector('.mint'))).toBe('Peer...7890');
    const flagged = [...el.querySelectorAll('.cmp-table .flag')];
    expect(flagged).toHaveLength(1);
    expect(flagged[0]?.closest('th')?.textContent).toContain('Big');
  });

  it('draws the price change from a zero line, red to the left and green to the right', async () => {
    const el = await open(live().fetchFn);
    const row = [...el.querySelectorAll('.cmp-table tbody tr')].find((r) =>
      text(r.querySelector('th')).includes('price change'),
    );
    expect(row?.querySelectorAll('.track.diverging')).toHaveLength(4);
    expect(row?.querySelectorAll('.fill.neg').length).toBeGreaterThan(0);
  });
});

describe('a set too small to compare', () => {
  it('shows nothing, since the cohort notice covers it', async () => {
    const { fetchFn } = server(() => ({
      ...result([]),
      status: 'too_small',
      pools: pools.slice(0, 1),
    }));
    const el = document.createElement('div');
    host = el;
    document.body.append(el);
    await act(() => {
      render(<CompareView mirror={mirror} fetchFn={fetchFn} />, el);
    });
    await until(() => vi.mocked(fetchFn).mock.calls.length > 0);
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(el.querySelector('table')).toBeNull();
    expect(el.querySelector('.compare-card')).toBeNull();
  });
});

describe('a peer whose ticker is ours', () => {
  it('is named apart from ours in the legend, the readout and the columns', async () => {
    const clash = [
      pool(POOL, 'Sailor / SOL', 1900, 4000, true),
      pool('ZZ9aOne', 'SAIL / SOL', 5000, 20000),
      pool('Qx7bTwo', 'Dup / SOL', 1700, 2200),
      pool('Mn3cThree', 'Dup / SOL', 1400, 3000),
    ];
    const { fetchFn } = server((peers) => ({
      ...result(peers ?? ['ZZ9aOne', 'Qx7bTwo', 'Mn3cThree']),
      pools: clash,
    }));
    const el = await open(fetchFn);
    const names = [...el.querySelectorAll('.legend li')].map((li) =>
      text(li).replace(/[+-][\d.]+%.*$/, ''),
    );
    expect(names).toEqual([
      'Sailor (ours)',
      'SAIL (ZZ9a)',
      'Dup (Qx7b)',
      'Dup (Mn3c)',
    ]);
    expect(new Set(names).size).toBe(names.length);
  });
});
