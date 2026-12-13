import p_info from './fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/info.json?raw';
import p_pools from './fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/pools.json?raw';
import p_top_holders from './fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/top_holders.json?raw';
import d_info from './fixtures/2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/info.json?raw';
import d_pools from './fixtures/2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/pools.json?raw';
import d_top_holders from './fixtures/2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/top_holders.json?raw';
import { describe, expect, it, vi } from 'vitest';
import {
  cacheKey,
  cachedGet,
  RATE_LIMIT,
  withinRateLimit,
} from '../src/worker/cache';
import {
  buildMirror,
  handleChart,
  handleMirror,
  isValidMint,
} from '../src/worker/mirror';

const PUMP = 'D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump';
const DBC = '2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY';

function kvStub(): KVNamespace {
  const store = new Map<string, string>();
  return {
    get: (key: string, type?: string) => {
      const value = store.get(key) ?? null;
      return Promise.resolve(
        value !== null && type === 'json'
          ? (JSON.parse(value) as unknown)
          : value,
      );
    },
    put: (key: string, value: string) => {
      store.set(key, value);
      return Promise.resolve();
    },
  } as unknown as KVNamespace;
}

const raws: Record<string, string> = {
  'D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/info': p_info,
  'D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/pools': p_pools,
  'D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/top_holders': p_top_holders,
  '2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/info': d_info,
  '2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/pools': d_pools,
  '2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/top_holders': d_top_holders,
};

function fixture(mint: string, name: string): unknown {
  const raw = raws[`${mint}/${name}`];
  if (raw === undefined) throw new Error(`no fixture ${mint}/${name}`);
  return (JSON.parse(raw) as { data: unknown }).data;
}

function fixtureFetch(mint: string, skip: string[] = []) {
  return vi.fn((url: URL | string) => {
    const path = new URL(url).pathname;
    const name = path.split('/').pop() ?? '';
    if (!path.includes(mint) || skip.includes(name))
      return Promise.resolve(new Response('{}', { status: 404 }));
    return Promise.resolve(Response.json(fixture(mint, name)));
  });
}

const makeEnv = () => ({ CG_API_KEY: 'k', WATCH: kvStub() });
const asFetch = (f: unknown) => f as typeof fetch;

describe('isValidMint', () => {
  it('accepts base58 of 32 to 44 chars and rejects the rest', () => {
    expect(isValidMint(PUMP)).toBe(true);
    expect(isValidMint('short')).toBe(false);
    expect(isValidMint(PUMP.replace('D', '0'))).toBe(false);
    expect(isValidMint(PUMP + PUMP)).toBe(false);
  });
});

describe('buildMirror', () => {
  it('builds sourced figures for a pump.fun token', async () => {
    const mirror = await buildMirror(
      makeEnv(),
      PUMP,
      asFetch(fixtureFetch(PUMP)),
    );
    const byId = Object.fromEntries(mirror.figures.map((f) => [f.id, f]));
    expect(mirror.name).toBe('Sailor');
    expect(mirror.launchpad).toEqual({
      dexId: 'pump-fun',
      graduated: false,
      graduationPct: 55.84,
    });
    expect(mirror.mainPool?.address).toBe(
      '8tSLThUbsT56ipHzu2DfUStqas3GH1yvfNtzUb5U6cfy',
    );
    expect(byId['liquidity_usd']?.value).toBeCloseTo(5258.8754);
    expect(byId['buys_24h']?.value).toBe(55);
    expect(byId['unique_traders_24h']?.value).toBe(41);
    expect(byId['holders_count']?.value).toBe(41);
    expect(byId['gt_score']?.value).toBeCloseTo(27.27, 2);
    expect(byId['top10_holder_share_pct']?.value).toBeCloseTo(33.17, 1);
    expect(byId['top10_holder_share_pct']?.source.endpoint).toMatch(
      /top_holders$/,
    );
    expect(mirror.skipped).toEqual([]);
    for (const f of mirror.figures) {
      expect(f.source.endpoint.startsWith('/')).toBe(true);
      expect(f.source.page).toBe(
        'https://www.geckoterminal.com/solana/pools/8tSLThUbsT56ipHzu2DfUStqas3GH1yvfNtzUb5U6cfy',
      );
    }
  });

  const ohlcvFetch = (list: unknown[] | 'fail') =>
    vi.fn((url: URL | string) => {
      const { pathname } = new URL(url);
      if (pathname.includes('/ohlcv/'))
        return Promise.resolve(
          list === 'fail'
            ? new Response('{}', { status: 500 })
            : Response.json({ data: { attributes: { ohlcv_list: list } } }),
        );
      const name = pathname.split('/').pop() ?? '';
      return Promise.resolve(Response.json(fixture(PUMP, name)));
    });

  it('adds the main pool 15-minute price chart, oldest first, with its source', async () => {
    const now = Math.floor(Date.now() / 1000);
    const fetchFn = ohlcvFetch([
      [now - 1800, 1, 3, 1, 2.5, 10],
      [now - 2700, 1, 2, 1, 1.5, 10],
      [now - 900, 1, 4, 1, 3, 10],
    ]);
    const mirror = await buildMirror(makeEnv(), PUMP, asFetch(fetchFn));
    expect(mirror.chart?.points).toEqual([
      [now - 2700, 1.5],
      [now - 1800, 2.5],
      [now - 900, 3],
    ]);
    expect(mirror.chart?.source.endpoint).toBe(
      '/onchain/networks/solana/pools/8tSLThUbsT56ipHzu2DfUStqas3GH1yvfNtzUb5U6cfy/ohlcv/minute',
    );
    expect(mirror.chart?.source.page).toBe(
      'https://www.geckoterminal.com/solana/pools/8tSLThUbsT56ipHzu2DfUStqas3GH1yvfNtzUb5U6cfy',
    );
    const asked = fetchFn.mock.calls
      .map(([url]) => new URL(url))
      .find((url) => url.pathname.includes('/ohlcv/'));
    expect(asked?.searchParams.get('aggregate')).toBe('15');
    expect(asked?.searchParams.get('limit')).toBe('96');
    expect(asked?.searchParams.get('include_empty_intervals')).toBe('true');
    expect(asked?.searchParams.get('token')).toBe(PUMP);
  });

  it('carries each candle volume beside its close and counts a missing one as zero', async () => {
    const now = Math.floor(Date.now() / 1000);
    const mirror = await buildMirror(
      makeEnv(),
      PUMP,
      asFetch(
        ohlcvFetch([
          [now - 900, 1, 1, 1, 3, 40],
          [now - 1800, 1, 1, 1, 2, 25.5],
          [now - 2700, 1, 1, 1, 1],
        ]),
      ),
    );
    expect(mirror.chart?.volumes).toEqual([0, 25.5, 40]);
  });

  it('reads the trading windows of the main pool, with the pools call as source', async () => {
    const mirror = await buildMirror(
      makeEnv(),
      PUMP,
      asFetch(fixtureFetch(PUMP)),
    );
    expect(mirror.activity?.windows.map((w) => w.window)).toEqual([
      '5m',
      '15m',
      '30m',
      '1h',
      '6h',
      '24h',
    ]);
    expect(mirror.activity?.windows[4]).toEqual({
      window: '6h',
      changePct: 7.12,
      volumeUsd: 483.1503850274,
      buys: 19,
      sells: 6,
      buyers: 16,
      sellers: 5,
    });
    expect(mirror.activity?.windows[0]?.buys).toBe(0);
    expect(mirror.activity?.source.endpoint).toMatch(/\/pools$/);
    expect(mirror.activity?.source.page).toBe(
      'https://www.geckoterminal.com/solana/pools/8tSLThUbsT56ipHzu2DfUStqas3GH1yvfNtzUb5U6cfy',
    );
  });

  it('lists every pool of the token, deepest liquidity first', async () => {
    const mirror = await buildMirror(
      makeEnv(),
      PUMP,
      asFetch(fixtureFetch(PUMP)),
    );
    expect(
      mirror.pools?.pools.map((p) => [p.name, p.dex, p.trades24h]),
    ).toEqual([
      ['Sailor / ZEC', 'pump-fun', 80],
      ['Sailor / SOL', 'meteora-damm-v2', 0],
    ]);
    expect(mirror.pools?.pools[0]).toMatchObject({
      address: '8tSLThUbsT56ipHzu2DfUStqas3GH1yvfNtzUb5U6cfy',
      liquidityUsd: 5258.8754,
      volume24hUsd: 2490.8269424486,
      changeH24Pct: 31.53,
      createdAt: '2026-12-07T21:27:50Z',
    });
    expect(mirror.pools?.source.endpoint).toMatch(/\/pools$/);
  });

  it('adds token-wide totals and labels the main pool figures as such', async () => {
    const mirror = await buildMirror(
      makeEnv(),
      PUMP,
      asFetch(fixtureFetch(PUMP)),
    );
    const byId = Object.fromEntries(mirror.figures.map((f) => [f.id, f]));
    const pools = mirror.pools?.pools ?? [];
    expect(byId['total_liquidity_usd']?.value).toBeCloseTo(
      pools.reduce((sum, p) => sum + (p.liquidityUsd ?? 0), 0),
    );
    expect(byId['total_liquidity_usd']?.label).toBe('Liquidity, all 2 pools');
    expect(byId['total_volume_24h_usd']?.label).toBe('Volume 24h, all 2 pools');
    expect(byId['liquidity_usd']?.label).toBe('Main pool liquidity');
    expect(byId['volume_24h_usd']?.label).toBe('Main pool volume 24h');
  });

  it('reads the base and quote mint of each pool', async () => {
    const mirror = await buildMirror(
      makeEnv(),
      PUMP,
      asFetch(fixtureFetch(PUMP)),
    );
    const [zec, sol] = mirror.pools?.pools ?? [];
    expect(zec?.baseMint).toBe(PUMP);
    expect(zec?.quoteMint).not.toBe(sol?.quoteMint);
    expect(sol?.quoteMint).toBe('So11111111111111111111111111111111111111112');
  });

  it('drops candles older than 24 hours, which a thin token has a week back', async () => {
    const now = Math.floor(Date.now() / 1000);
    const week = 7 * 86_400;
    const mirror = await buildMirror(
      makeEnv(),
      PUMP,
      asFetch(
        ohlcvFetch([
          [now - week, 1, 1, 1, 9, 1],
          [now - week + 900, 1, 1, 1, 9, 1],
          [now - 3600, 1, 1, 1, 2, 1],
          [now - 1800, 1, 1, 1, 3, 1],
        ]),
      ),
    );
    expect(mirror.chart?.points).toEqual([
      [now - 3600, 2],
      [now - 1800, 3],
    ]);
  });

  it('leaves the chart out when candles fail, are too few or are all older than a day', async () => {
    const now = Math.floor(Date.now() / 1000);
    for (const list of [
      'fail',
      [],
      [[now - 900, 1, 1, 1, 1, 1]],
      [
        [now - 200_000, 1, 1, 1, 1, 1],
        [now - 199_000, 1, 1, 1, 1, 1],
      ],
    ] as const) {
      const mirror = await buildMirror(
        makeEnv(),
        PUMP,
        asFetch(ohlcvFetch(list as unknown[] | 'fail')),
      );
      expect(mirror.chart).toBeNull();
      expect(mirror.figures.length).toBeGreaterThan(5);
    }
  });

  it('works for a meteora-dbc token', async () => {
    const mirror = await buildMirror(
      makeEnv(),
      DBC,
      asFetch(fixtureFetch(DBC)),
    );
    expect(mirror.symbol).toBe('KOSMO');
    expect(mirror.image).toBeNull();
    expect(mirror.launchpad.dexId).toMatch(/meteora/);
    expect(mirror.figures.length).toBeGreaterThan(5);
  });

  const withExtraPool = async (extra: Record<string, unknown>) => {
    const pools = fixture(PUMP, 'pools') as {
      data: { attributes: Record<string, unknown> }[];
    };
    const first = pools.data[0];
    if (!first) throw new Error('fixture has no pool');
    const added = structuredClone(first);
    Object.assign(added.attributes, extra);
    pools.data.push(added);
    const fetchFn = vi.fn((url: URL | string) => {
      const name = new URL(url).pathname.split('/').pop() ?? '';
      return Promise.resolve(
        Response.json(name === 'pools' ? pools : fixture(PUMP, name)),
      );
    });
    return {
      base: await buildMirror(makeEnv(), PUMP, asFetch(fixtureFetch(PUMP))),
      mirror: await buildMirror(makeEnv(), PUMP, asFetch(fetchFn)),
    };
  };

  it('picks the pool with the most 24h volume, not the most liquidity', async () => {
    const { mirror } = await withExtraPool({
      address: 'BusyPool',
      reserve_in_usd: '10',
      volume_usd: { h24: '99999999' },
    });
    expect(mirror.mainPool?.address).toBe('BusyPool');
  });

  it('does not pick or count a pool whose liquidity is out of line with its volume and trades', async () => {
    const { base, mirror } = await withExtraPool({
      address: 'InflatedPool',
      reserve_in_usd: '900000000',
      volume_usd: { h24: '99' },
      transactions: { h24: { buys: 1, sells: 0 } },
    });
    expect(mirror.mainPool?.address).toBe(base.mainPool?.address);
    const total = (m: typeof mirror) =>
      m.figures.find((f) => f.id === 'total_liquidity_usd');
    expect(total(mirror)?.value).toBe(total(base)?.value);
    expect(total(mirror)?.label).toContain('without 1 with implausible');
  });

  it('dates the token by its oldest pool and says when the list is cut', async () => {
    const mirror = await buildMirror(
      makeEnv(),
      PUMP,
      asFetch(fixtureFetch(PUMP)),
    );
    const oldest = (
      fixture(PUMP, 'pools') as {
        data: { attributes: { pool_created_at: string } }[];
      }
    ).data
      .map((p) => Date.parse(p.attributes.pool_created_at))
      .sort((a, b) => a - b)[0];
    expect(Date.parse(mirror.createdAt ?? '')).toBe(oldest);
    expect(mirror.createdAtIsFloor).toBe(false);
  });

  it('skips top holders when that endpoint fails with any status', async () => {
    const fetchFn = vi.fn((url: URL | string) => {
      const name = new URL(url).pathname.split('/').pop() ?? '';
      return Promise.resolve(
        name === 'top_holders'
          ? new Response('{}', { status: 403 })
          : Response.json(fixture(PUMP, name)),
      );
    });
    const mirror = await buildMirror(makeEnv(), PUMP, asFetch(fetchFn));
    expect(mirror.skipped).toEqual(['top10_holder_share_pct']);
  });

  it('names the launchpad, not the deepest pool', async () => {
    const pools = fixture(PUMP, 'pools') as {
      data: { attributes: Record<string, unknown> }[];
    };
    const first = pools.data[0];
    if (!first) throw new Error('fixture has no pool');
    const rich = structuredClone(first) as unknown as {
      attributes: Record<string, unknown>;
      relationships: { dex: { data: { id: string } } };
    };
    rich.attributes['reserve_in_usd'] = '999999';
    rich.relationships.dex.data.id = 'meteora-damm-v2';
    pools.data.push(rich);
    const fetchFn = vi.fn((url: URL | string) => {
      const name = new URL(url).pathname.split('/').pop() ?? '';
      return Promise.resolve(
        Response.json(name === 'pools' ? pools : fixture(PUMP, name)),
      );
    });
    const mirror = await buildMirror(makeEnv(), PUMP, asFetch(fetchFn));
    expect(mirror.launchpad).toEqual({
      dexId: 'pump-fun',
      graduated: false,
      graduationPct: 55.84,
    });
  });

  function withInfo(
    mint: string,
    patch: (attrs: Record<string, unknown>) => void,
  ) {
    const info = structuredClone(fixture(mint, 'info')) as {
      data: { attributes: Record<string, unknown> };
    };
    patch(info.data.attributes);
    return vi.fn((url: URL | string) => {
      const name = new URL(url).pathname.split('/').pop() ?? '';
      return Promise.resolve(
        Response.json(name === 'info' ? info : fixture(mint, name)),
      );
    });
  }

  it('ignores theme categories and their order when naming the launchpad', async () => {
    const fetchFn = withInfo(PUMP, (a) => {
      a['gt_category_ids'] = ['ai', 'pump-fun', 'bonk-flippers'];
    });
    const mirror = await buildMirror(makeEnv(), PUMP, asFetch(fetchFn));
    expect(mirror.launchpad.dexId).toBe('pump-fun');
  });

  it('gives a token without launchpad details no launchpad', async () => {
    const fetchFn = withInfo(PUMP, (a) => {
      a['gt_category_ids'] = ['bonk-flippers'];
      delete a['launchpad_details'];
    });
    const mirror = await buildMirror(makeEnv(), PUMP, asFetch(fetchFn));
    expect(mirror.launchpad).toEqual({
      dexId: null,
      graduated: null,
      graduationPct: null,
    });
  });

  it('reads links, keeping only web addresses', async () => {
    const fetchFn = withInfo(PUMP, (a) => {
      a['websites'] = ['https://sailor.example', 'javascript:alert(1)'];
      a['twitter_handle'] = '@sailor';
      a['telegram_handle'] = 'sailorchat';
      a['discord_url'] = 'ftp://x';
    });
    const mirror = await buildMirror(makeEnv(), PUMP, asFetch(fetchFn));
    expect(mirror.links).toEqual({
      websites: ['https://sailor.example'],
      twitter: 'https://x.com/sailor',
      telegram: 'https://t.me/sailorchat',
      discord: null,
    });
  });

  it('reads each authority as revoked, present or unknown', async () => {
    const fetchFn = withInfo(PUMP, (a) => {
      a['mint_authority'] = 'no';
      a['freeze_authority'] = DBC;
    });
    const mirror = await buildMirror(makeEnv(), PUMP, asFetch(fetchFn));
    expect(mirror.safety.mintAuthority).toEqual({
      state: 'revoked',
      address: null,
    });
    expect(mirror.safety.freezeAuthority).toEqual({
      state: 'present',
      address: DBC,
    });
    const bare = await buildMirror(
      makeEnv(),
      PUMP,
      asFetch(withInfo(PUMP, () => undefined)),
    );
    expect(bare.safety.mintAuthority.state).toBe('unknown');
    expect(bare.safety.source.endpoint).toMatch(/\/info$/);
  });

  it('lists the top holders with their tags and the share of supply', async () => {
    const mirror = await buildMirror(
      makeEnv(),
      PUMP,
      asFetch(fixtureFetch(PUMP)),
    );
    const rows = mirror.holders?.rows ?? [];
    expect(rows).toHaveLength(10);
    expect(rows[0]?.rank).toBe(1);
    expect(rows[0]?.sharePct).toBeGreaterThan(0);
    expect(rows.some((row) => row.label !== null)).toBe(true);
    expect(mirror.holders?.source.endpoint).toMatch(/top_holders$/);
  });

  it('adds market cap and the SOL price only when the pool gives them', async () => {
    const pools = structuredClone(fixture(PUMP, 'pools')) as {
      data: { attributes: Record<string, unknown> }[];
    };
    const main = pools.data[0];
    if (!main) throw new Error('fixture has no pool');
    main.attributes['market_cap_usd'] = '123456';
    const fetchFn = vi.fn((url: URL | string) => {
      const name = new URL(url).pathname.split('/').pop() ?? '';
      return Promise.resolve(
        Response.json(name === 'pools' ? pools : fixture(PUMP, name)),
      );
    });
    const withCap = await buildMirror(makeEnv(), PUMP, asFetch(fetchFn));
    const byId = Object.fromEntries(withCap.figures.map((f) => [f.id, f]));
    expect(byId['market_cap_usd']?.value).toBe(123456);
    expect(byId['price_sol']?.value).toBeCloseTo(1.5195e-7, 10);
    const without = await buildMirror(
      makeEnv(),
      PUMP,
      asFetch(fixtureFetch(PUMP)),
    );
    expect(without.figures.some((f) => f.id === 'market_cap_usd')).toBe(false);
    expect(without.skipped).not.toContain('market_cap_usd');
  });

  it('maps a Believe token to meteora-dbc', async () => {
    const fetchFn = withInfo(DBC, (a) => {
      a['gt_category_ids'] = ['believeapp-launchpad'];
    });
    const mirror = await buildMirror(makeEnv(), DBC, asFetch(fetchFn));
    expect(mirror.launchpad.dexId).toBe('meteora-dbc');
  });

  it('skips figures the API does not return and lists them', async () => {
    const mirror = await buildMirror(
      makeEnv(),
      PUMP,
      asFetch(fixtureFetch(PUMP, ['top_holders'])),
    );
    expect(mirror.skipped).toEqual(['top10_holder_share_pct']);
    expect(mirror.figures.some((f) => f.id === 'top10_holder_share_pct')).toBe(
      false,
    );
  });

  it('rejects an invalid mint before any call', async () => {
    const fetchFn = fixtureFetch(PUMP);
    await expect(
      buildMirror(makeEnv(), 'nope', asFetch(fetchFn)),
    ).rejects.toThrow(RangeError);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('cache', () => {
  it('sorts query keys', () => {
    expect(cacheKey('/p', { b: 1, a: 2 })).toBe(cacheKey('/p', { a: 2, b: 1 }));
  });

  it('serves a hit with the original fetchedAt and no second fetch', async () => {
    const env = makeEnv();
    const fetchFn = fixtureFetch(PUMP);
    const path = `/onchain/networks/solana/tokens/${PUMP}/info`;
    const first = await cachedGet(env.WATCH, env, path, {}, asFetch(fetchFn));
    const second = await cachedGet(env.WATCH, env, path, {}, asFetch(fetchFn));
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(second.fetchedAt).toBe(first.fetchedAt);
  });

  it('limits per IP per minute', () => {
    for (let i = 0; i < RATE_LIMIT; i++)
      expect(withinRateLimit('a', 0)).toBe(true);
    expect(withinRateLimit('a', 0)).toBe(false);
    expect(withinRateLimit('b', 0)).toBe(true);
    expect(withinRateLimit('a', 61_000)).toBe(true);
  });

  it('shares one bucket across an IPv6 /64', () => {
    for (let i = 0; i < RATE_LIMIT; i++)
      expect(withinRateLimit(`2001:db8::${i.toString(16)}`, 0)).toBe(true);
    expect(withinRateLimit('2001:db8:0:0:ffff::1', 0)).toBe(false);
    expect(withinRateLimit('2001:db8:0:1::1', 0)).toBe(true);
  });

  it('never writes the limiter to KV', async () => {
    const env = makeEnv();
    const put = vi.spyOn(env.WATCH, 'put');
    await handleMirror(
      new Request(`https://x/api/mirror?mint=${PUMP}`, {
        headers: { 'cf-connecting-ip': '9.9.9.9' },
      }),
      env,
      asFetch(fixtureFetch(PUMP)),
    );
    expect(put.mock.calls.every(([key]) => !key.startsWith('rl:'))).toBe(true);
  });

  it('caches an unknown token and stops after the info call', async () => {
    const env = makeEnv();
    const fetchFn = fixtureFetch(DBC);
    for (let i = 0; i < 3; i++) {
      const response = await handleMirror(
        new Request(`https://x/api/mirror?mint=${PUMP}`),
        env,
        asFetch(fetchFn),
      );
      expect(response.status).toBe(404);
    }
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe('GET /api/mirror', () => {
  const call = (
    env: ReturnType<typeof makeEnv>,
    mint: string,
    fetchFn: unknown,
  ) =>
    handleMirror(
      new Request(`https://x/api/mirror?mint=${mint}`),
      env,
      asFetch(fetchFn),
    );

  it('writes the logo to KV only when it differs from the kept one, never on a repeat read', async () => {
    const env = makeEnv();
    const fetchFn = fixtureFetch(PUMP);
    const shown = await (
      await call(env, PUMP, fetchFn)
    ).json<{
      image: string;
    }>();
    await env.WATCH.put(
      `meta:${PUMP}`,
      JSON.stringify({ name: 'Old', image: 'https://i.test/old.png' }),
    );
    const put = vi.spyOn(env.WATCH, 'put');
    await call(env, PUMP, fetchFn);
    expect(put).toHaveBeenCalledTimes(1);
    expect(await env.WATCH.get(`meta:${PUMP}`, 'json')).toEqual({
      name: 'Old',
      image: shown.image,
    });
    await call(env, PUMP, fetchFn);
    await call(env, PUMP, fetchFn);
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('returns the mirror', async () => {
    const response = await call(makeEnv(), PUMP, fixtureFetch(PUMP));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ mint: PUMP });
  });

  it('returns 400 for a bad mint', async () => {
    expect((await call(makeEnv(), 'bad', fixtureFetch(PUMP))).status).toBe(400);
  });

  it('returns 404 when CoinGecko does not know the token', async () => {
    expect((await call(makeEnv(), DBC, fixtureFetch(PUMP))).status).toBe(404);
  });

  it('returns a JSON 502 when CoinGecko fails', async () => {
    const down = vi.fn(() =>
      Promise.resolve(new Response('x', { status: 500 })),
    );
    const response = await call(makeEnv(), PUMP, down);
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'upstream unavailable' });
  });

  it('returns 429 once the limit is hit', async () => {
    const env = makeEnv();
    const fetchFn = fixtureFetch(PUMP);
    for (let i = 0; i < RATE_LIMIT; i++) await call(env, PUMP, fetchFn);
    expect((await call(env, PUMP, fetchFn)).status).toBe(429);
  });
});

describe('GET /api/chart', () => {
  const POOL = '8tSLThUbsT56ipHzu2DfUStqas3GH1yvfNtzUb5U6cfy';
  let caller = 0;
  const ask = (query: string, fetchFn: typeof fetch, env = makeEnv()) =>
    handleChart(
      new Request(`https://x/api/chart?${query}`, {
        headers: { 'cf-connecting-ip': `10.9.0.${String(++caller)}` },
      }),
      env,
      fetchFn,
    );

  it('serves a week of hourly closes with volume and the pool page as source', async () => {
    const now = Math.floor(Date.now() / 1000);
    const day = 86_400;
    const fetchFn = vi.fn(() =>
      Promise.resolve(
        Response.json({
          data: {
            attributes: {
              ohlcv_list: [
                [now - 3600, 1, 1, 1, 2, 7],
                [now - 6 * day, 1, 1, 1, 1, 5],
                [now - 8 * day, 1, 1, 1, 9, 5],
              ],
            },
          },
        }),
      ),
    );
    const response = await ask(
      `mint=${PUMP}&pool=${POOL}&range=7d`,
      asFetch(fetchFn),
    );
    const chart: {
      points: number[][];
      volumes: number[];
      source: { endpoint: string; page: string };
    } = await response.json();
    expect(chart.points).toEqual([
      [now - 6 * day, 1],
      [now - 3600, 2],
    ]);
    expect(chart.volumes).toEqual([5, 7]);
    expect(chart.source.endpoint).toBe(
      `/onchain/networks/solana/pools/${POOL}/ohlcv/hour`,
    );
    expect(chart.source.page).toBe(
      `https://www.geckoterminal.com/solana/pools/${POOL}`,
    );
    const asked = new URL(String(fetchFn.mock.calls[0]));
    expect(asked.searchParams.get('aggregate')).toBe('1');
    expect(asked.searchParams.get('limit')).toBe('168');
  });

  it('serves a month as 4-hour candles with open, high and low kept', async () => {
    const now = Math.floor(Date.now() / 1000);
    const fetchFn = vi.fn(() =>
      Promise.resolve(
        Response.json({
          data: {
            attributes: {
              ohlcv_list: [
                [now - 14_400, 1, 3, 0.5, 2, 7],
                [now - 3600, 2, 2, 2, 2, 7],
              ],
            },
          },
        }),
      ),
    );
    const response = await ask(
      `mint=${PUMP}&pool=${POOL}&range=30d`,
      asFetch(fetchFn),
    );
    const chart: { ohlc: number[][] } = await response.json();
    expect(chart.ohlc[0]).toEqual([1, 3, 0.5]);
    const asked = new URL(String(fetchFn.mock.calls[0]));
    expect(asked.searchParams.get('aggregate')).toBe('4');
    expect(asked.searchParams.get('limit')).toBe('180');
  });

  it('serves the last hour as 1-minute and 6 hours as 5-minute candles', async () => {
    const now = Math.floor(Date.now() / 1000);
    for (const [range, aggregate, limit] of [
      ['1h', '1', '60'],
      ['6h', '5', '72'],
    ] as const) {
      const fetchFn = vi.fn(() =>
        Promise.resolve(
          Response.json({
            data: {
              attributes: {
                ohlcv_list: [
                  [now - 120, 1, 1, 1, 2, 7],
                  [now - 60, 2, 2, 2, 2, 0],
                ],
              },
            },
          }),
        ),
      );
      const response = await ask(
        `mint=${PUMP}&pool=${POOL}&range=${range}`,
        asFetch(fetchFn),
      );
      expect(response.status).toBe(200);
      const asked = new URL(String(fetchFn.mock.calls[0]));
      expect(asked.pathname).toContain('/ohlcv/minute');
      expect(asked.searchParams.get('aggregate')).toBe(aggregate);
      expect(asked.searchParams.get('limit')).toBe(limit);
    }
  });

  it('asks CoinGecko once for the same week', async () => {
    const env = makeEnv();
    const fetchFn = vi.fn(() =>
      Promise.resolve(
        Response.json({
          data: {
            attributes: {
              ohlcv_list: [
                [Math.floor(Date.now() / 1000) - 60, 1, 1, 1, 2, 7],
                [Math.floor(Date.now() / 1000) - 3600, 1, 1, 1, 2, 7],
              ],
            },
          },
        }),
      ),
    );
    const query = `mint=${PUMP}&pool=${POOL}&range=7d`;
    await ask(query, asFetch(fetchFn), env);
    await ask(query, asFetch(fetchFn), env);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('rejects an address that is not base58 and a range it does not serve', async () => {
    const fetchFn = vi.fn();
    for (const query of [
      `mint=nope&pool=${POOL}&range=7d`,
      `mint=${PUMP}&pool=${POOL}&range=90d`,
      `mint=${PUMP}&range=7d`,
    ])
      expect((await ask(query, asFetch(fetchFn))).status).toBe(400);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('answers 502 when CoinGecko fails', async () => {
    const response = await ask(
      `mint=${PUMP}&pool=${POOL}&range=7d`,
      asFetch(() => Promise.resolve(new Response('{}', { status: 500 }))),
    );
    expect(response.status).toBe(502);
  });
});
