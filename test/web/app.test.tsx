// @vitest-environment happy-dom
import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Alert } from '../../src/shared/watch-diff';
import {
  type CohortResult,
  type Mirror,
  type MemoSigner,
  type VerifyResult,
  type WatchData,
} from '../../src/web/api';
import { App, EXAMPLES } from '../../src/web/app';
import dbcMirror from './fixtures/mirror-meteora-dbc.json';
import pumpMirror from './fixtures/mirror-pump-fun.json';
import seeded from './fixtures/seeded-pump-fun.json';

const sailor = pumpMirror as Mirror;
const kosmo = dbcMirror as Mirror;
const [PUMP, DBC] = [EXAMPLES[0].mint, EXAMPLES[1].mint];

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
  if (host) render(null, host);
  host?.remove();
  host = undefined;
  localStorage.clear();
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
    expect(document.body.textContent).toContain('examples of public tokens');
    expect(document.body.textContent).toContain(
      'See your token the way traders do.',
    );
    await click(button('Sailor'));
    await until(() => document.querySelector('.grid') !== null);
    expect(calls[0]?.url.searchParams.get('mint')).toBe(PUMP);
    expect(button('KOSMO')).toBeDefined();
    expect(EXAMPLES[1].mint).toBe(DBC);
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
    const cells = [...document.querySelectorAll('.grid .cell')];
    expect(cells).toHaveLength(sailor.figures.length);
    for (const [index, figure] of sailor.figures.entries()) {
      const cell = cells[index];
      expect(cell?.textContent).toContain(figure.label);
      expect(cell?.querySelector('.tip')?.textContent).toContain(
        figure.source.endpoint,
      );
      expect(cell?.querySelector('.tip')?.textContent).toContain(
        figure.source.fetchedAt.slice(0, 10),
      );
    }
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
    await click(button('KOSMO'));
    await until(() => document.querySelector('.skipped') !== null);
    expect(document.querySelector('.skipped')?.textContent).toContain(
      'GT Score',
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
    expect(link?.getAttribute('href')).toBe('https://www.coingecko.com');
    expect(document.querySelector('footer')?.textContent).toContain(
      'Data provided by CoinGecko',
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
      id: 'cohort.liquidity.percentile',
      value: 63.5,
      label: 'Liquidity',
      unit: 'percentile',
      source: {
        endpoint: '/onchain/pools/megafilter',
        fetchedAt: '2026-12-11T10:00:00.000Z',
      },
    },
  ],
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
      'Ranked against 42 pump-fun pools launched within 1 minute of yours, each with at least $1,000 liquidity.',
    );
    expect(text).toContain('Pools created 7 Dec 2026, 21:26 to 21:28 UTC.');
    expect(text).toContain('Liquidity: better than 64% of peers');
    expect(text).not.toContain('peers: 42');
    expect(text).not.toContain('percentile');
    expect(document.querySelectorAll('.bars li')).toHaveLength(1);
    expect(
      document.querySelector('.bars .fill')?.getAttribute('style'),
    ).toContain('63.5%');
    const asked = calls.find((c) => c.url.pathname === '/api/cohort');
    expect(asked?.url.searchParams.get('pool')).toBe(sailor.mainPool?.address);
    expect(asked?.url.searchParams.get('dex')).toBe('pump-fun');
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
      document.querySelector('.history')?.parentElement?.textContent,
    ).toContain("come from CoinGecko's holders chart");
    const item = document.querySelector('.alerts li');
    expect(item?.textContent).toContain('Liquidity fell');
    expect(item?.textContent).toContain('before');
    expect(item?.textContent).toContain('after');
    expect(item?.querySelectorAll('.tip')).toHaveLength(2);
    expect(item?.querySelector('.tip')?.textContent).toContain(
      liquidity.source.endpoint,
    );
    expect(button('Check now')).toBeDefined();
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
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('.update') !== null);
    const notes = [...document.querySelectorAll('.footnotes li')];
    expect(notes.length).toBeGreaterThan(0);
    expect(notes[0]?.textContent).toContain('[1]');
    expect(notes[0]?.textContent).toContain('/onchain/networks/solana/tokens/');
    expect(document.querySelector('.update')?.textContent).toContain('[1]');
  });

  it('shows the blocked numbers when the rewrite is not used', async () => {
    await open(() =>
      reply(
        [
          'Sailor update: how traders see us on CoinGecko.',
          'Right now: Liquidity {fig:liquidity_usd}, Holders {fig:holders_count}, Fully diluted value {fig:fdv_usd}.',
          'We grew 777% this week.',
          'Every number links to its CoinGecko source below.',
        ].join('\n'),
      ),
    );
    await until(() => document.querySelector('.notice[role=status]') !== null);
    const notice = document.querySelector('.notice[role=status]');
    expect(notice?.textContent).toContain('not used');
    expect(notice?.textContent).toContain('Blocked numbers');
    expect(notice?.textContent).toContain('777');
    expect(document.querySelector('.update')?.textContent).not.toContain('777');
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
    await click(button('Sign with Test Wallet'));
    await until(() => document.querySelector('.sign .notice') !== null);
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

  it('asks for a wallet when none is installed', async () => {
    const { fetchFn } = router({
      'GET /api/mirror': mirrorRoute(sailor),
      'GET /api/watch': notWatched,
      'GET /api/cohort': () => Response.json({ error: 'x' }, { status: 502 }),
    });
    await mount({ fetchFn });
    await click(button('Sailor'));
    await until(() => document.querySelector('.sign') !== null);
    expect(document.querySelector('.sign')?.textContent).toContain(
      'No Solana wallet found',
    );
  });
});

describe('the verify view', () => {
  const result: VerifyResult = {
    mint: PUMP,
    cluster: 'devnet',
    signature: '5'.repeat(88),
    memo: { mint: PUMP, textHash: 'a'.repeat(64) },
    textHash: 'a'.repeat(64),
    signer: DBC,
    signerMatches: 'creator',
    textMatches: null,
    note: 'Signed by the token creator.',
  };

  it('shows memo, signer, the match and checks pasted text', async () => {
    const { fetchFn, calls } = router({
      'GET /api/verify': (url) =>
        Response.json({
          ...result,
          textMatches: url.searchParams.has('text')
            ? url.searchParams.get('text') === 'the update'
            : null,
        }),
    });
    await mount({
      fetchFn,
      location: {
        pathname: '/verify',
        search: `?sig=${result.signature}&cluster=devnet`,
      },
    });
    await until(() => document.querySelector('.facts') !== null);
    const facts = document.querySelector('.facts')?.textContent;
    expect(facts).toContain(PUMP);
    expect(facts).toContain('a'.repeat(64));
    expect(facts).toContain(DBC);
    expect(facts).toContain("the token's creator");
    expect(calls[0]?.url.searchParams.get('cluster')).toBe('devnet');
    await type(document.querySelector('textarea'), 'the update');
    await click(button('Check text'));
    await until(() => document.body.textContent.includes('this text matches'));
    await type(document.querySelector('textarea'), 'edited');
    await click(button('Check text'));
    await until(() => document.body.textContent.includes('does not match'));
  });

  it('rejects a link without a signature', async () => {
    await mount({
      fetchFn: router({}).fetchFn,
      location: { pathname: '/verify', search: '' },
    });
    expect(document.querySelector('[role=alert]')).not.toBeNull();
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
