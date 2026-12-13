import { describe, expect, it, vi } from 'vitest';
import megaA from './fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/megafilter.json';
import poolA from './fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/pool.json';
import megaB from './fixtures/2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/megafilter.json';
import poolB from './fixtures/2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY/pool.json';
import { dexName } from '../src/shared/format';
import {
  attributesTraded,
  busy,
  idle,
  tradedRecording,
  type Attributes,
  type Recording,
  type Row,
} from './traded';
import { RATE_LIMIT } from '../src/worker/cache';
import {
  buildCohort,
  handleCohort,
  parseHalf,
  windowName,
} from '../src/worker/cohort';
import {
  halfWindowFor,
  HOUR_MS,
  MAX_HALF_WINDOW_MINUTES,
  MAX_PAGES,
  MIN_LIQUIDITY_USD,
  MINUTE_MS,
  PAGE_SIZE,
} from '../src/worker/cohort-query';

function fakeKv(): KVNamespace {
  const store = new Map<string, string>();
  return {
    get: (key: string, type?: string) => {
      const value = store.get(key);
      return Promise.resolve(
        value !== undefined && type === 'json'
          ? JSON.parse(value)
          : (value ?? null),
      );
    },
    put: (key: string, value: string) => {
      store.set(key, value);
      return Promise.resolve();
    },
  } as unknown as KVNamespace;
}

const freshEnv = () => ({ CG_API_KEY: 'test-key', WATCH: fakeKv() });

const rowsOf = (recording: Recording) =>
  recording.calls.flatMap((call) => call.data.data);

const TOKENS = [
  {
    dex: 'pump-fun',
    recording: tradedRecording(megaA as Recording),
    pool: poolA.data,
  },
  {
    dex: 'meteora-dbc',
    recording: tradedRecording(megaB as Recording),
    pool: poolB.data,
  },
].map((t) => ({ ...t, rows: rowsOf(t.recording) }));
type Token = (typeof TOKENS)[number];

const ownAttributes = (token: Token) =>
  (token.pool.data as unknown as Row).attributes;
const addressOf = (token: Token) => ownAttributes(token).address;
const nowOf = (token: Token) => new Date(token.recording.times[0] ?? '');

/** Replays the clock readings of the recording, one per read, then holds the last. */
function clockOf(token: Token): () => Date {
  let i = 0;
  const times = token.recording.times;
  return () => new Date(times[Math.min(i++, times.length - 1)] ?? '');
}

/** The pages of the narrowest recorded window, which serve any query when pages are given. */
function finalPages(token: Token): Row[][] {
  const calls = token.recording.calls;
  const window = (c: { search: string }) => c.search.replace(/&page=\d+$/, '');
  const last = calls.at(-1);
  if (!last) throw new Error('no recorded calls');
  return calls
    .filter((c) => window(c) === window(last))
    .map((c) => c.data.data);
}

/** Serves the pool, then the megafilter replies: the given pages for any query, or the recorded replies of the query asked. */
function server(token: Token, pages?: unknown[][]) {
  const urls: URL[] = [];
  const fetchFn = vi.fn((url: URL) => {
    urls.push(url);
    if (!url.pathname.includes('/megafilter'))
      return Promise.resolve(Response.json(token.pool));
    if (pages) {
      const page = Number(url.searchParams.get('page'));
      return Promise.resolve(Response.json({ data: pages[page - 1] ?? [] }));
    }
    const call = token.recording.calls.find((c) => c.search === url.search);
    if (!call) throw new Error(`not recorded: ${url.search}`);
    return Promise.resolve(Response.json(call.data));
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
  const megaCalls = () =>
    urls.filter((u) => u.pathname.includes('/megafilter'));
  return { fetchFn, megaCalls };
}

const run = (token: Token, pages?: unknown[][]) =>
  buildCohort(
    freshEnv(),
    addressOf(token),
    server(token, pages).fetchFn,
    pages ? () => nowOf(token) : clockOf(token),
  );

/** The peers' values worked out from the raw rows, independent of the module. */
function peerValues(
  token: Token,
  window: { from: string; to: string },
  pick: (a: Attributes) => number,
): number[] {
  const own = ownAttributes(token);
  const from = Date.parse(window.from);
  const to = Date.parse(window.to);
  const peers = [
    ...new Map(
      token.rows.map((r) => [r.attributes.address, r.attributes]),
    ).values(),
  ]
    .filter(
      (a) =>
        a.address !== own.address &&
        Number(a.reserve_in_usd) >= MIN_LIQUIDITY_USD &&
        Date.parse(a.pool_created_at) >= from &&
        Date.parse(a.pool_created_at) <= to &&
        attributesTraded(a),
    )
    .map(pick);
  return peers;
}

/** Ties count against the token. */
function expectedRank(
  token: Token,
  window: { from: string; to: string },
  pick: (a: Attributes) => number,
): { position: number; outOf: number } {
  const peers = peerValues(token, window, pick);
  const mine = pick(ownAttributes(token));
  return {
    position: 1 + peers.filter((p) => p >= mine).length,
    outOf: peers.length + 1,
  };
}

const METRIC_SOURCES: Record<string, (a: Attributes) => number> = {
  liquidity: (a) => Number(a.reserve_in_usd),
  volume24h: (a) => Number(a.volume_usd.h24),
  fdv: (a) => Number(a.fdv_usd),
  transactions24h: (a) => a.transactions.h24.buys + a.transactions.h24.sells,
  uniqueTraders24h: (a) => a.transactions.h24.unique_traders,
  priceChange24h: (a) => Number(a.price_change_percentage.h24),
};

describe.each(TOKENS)('buildCohort for $dex', (token) => {
  it('probes 12 hours either side, then reads a narrower window centred on the token', async () => {
    const { fetchFn, megaCalls } = server(token);
    const result = await buildCohort(
      freshEnv(),
      addressOf(token),
      fetchFn,
      clockOf(token),
    );
    const [probe, ...rest] = megaCalls().map((u) => u.searchParams);
    const half = (q: URLSearchParams | undefined) =>
      (Number(q?.get('pool_created_hour_max')) -
        Number(q?.get('pool_created_hour_min'))) /
      2;
    expect(probe?.get('networks')).toBe('solana');
    expect(probe?.get('dexes')).toBe(token.dex);
    expect(probe?.get('reserve_in_usd_min')).toBe(String(MIN_LIQUIDITY_USD));
    expect(probe?.get('sort')).toBe('pool_created_at_desc');
    expect(probe?.get('page')).toBe('1');
    expect(half(probe)).toBeCloseTo(MAX_HALF_WINDOW_MINUTES / 60, 1);
    const last = rest.at(-1);
    expect(half(last)).toBeLessThan(MAX_HALF_WINDOW_MINUTES / 60);
    const halfMinutes =
      (Date.parse(result.window.to) - Date.parse(result.window.from)) /
      2 /
      MINUTE_MS;
    const hours = (key: string) => Number(last?.get(key));
    const created = Date.parse(ownAttributes(token).pool_created_at);
    const atMs = (ageHours: number) =>
      Date.parse(token.recording.times[0] ?? '') - ageHours * HOUR_MS;
    expect(atMs(hours('pool_created_hour_max'))).toBeLessThan(
      created - halfMinutes * MINUTE_MS,
    );
    expect(atMs(hours('pool_created_hour_min'))).toBeGreaterThan(
      created + halfMinutes * MINUTE_MS,
    );
  });

  it('reads the whole window, with peers on both sides of the token, and labels it exactly', async () => {
    const result = await run(token);
    const own = Date.parse(ownAttributes(token).pool_created_at);
    const minutes =
      (Date.parse(result.window.to) - Date.parse(result.window.from)) /
      2 /
      MINUTE_MS;
    const inWindow = [
      ...new Map(token.rows.map((r) => [r.attributes.address, r.attributes])),
    ]
      .map(([, a]) => a)
      .filter(
        (a) =>
          a.address !== addressOf(token) &&
          Number(a.reserve_in_usd) >= MIN_LIQUIDITY_USD &&
          Date.parse(a.pool_created_at) >= Date.parse(result.window.from) &&
          Date.parse(a.pool_created_at) <= Date.parse(result.window.to),
      );
    expect(inWindow.some((a) => Date.parse(a.pool_created_at) < own)).toBe(
      true,
    );
    expect(inWindow.some((a) => Date.parse(a.pool_created_at) > own)).toBe(
      true,
    );
    const active = inWindow.filter(attributesTraded);
    expect(active.length).toBeLessThan(inWindow.length);
    const cohort = `${String(active.length)} ${dexName(token.dex)} pools that traded at least $1,000 in the last day, launched within ${windowName(minutes)} either side of yours, each with at least $1,000 liquidity`;
    expect(result.truncated).toBe(false);
    expect(result.peers.value).toBe(active.length);
    expect(result.launched.value).toBe(inWindow.length);
    expect(result.peers.label).toBe(cohort);
    expect(result.ranks).toHaveLength(6);
    for (const rank of result.ranks) expect(rank.unit).toBe('rank');
  });

  it('sources every figure and the own pool', async () => {
    const result = await run(token);
    for (const figure of [result.peers, result.launched, ...result.ranks]) {
      expect(figure.source.endpoint).toBe('/onchain/pools/megafilter');
      expect(Number.isNaN(Date.parse(figure.source.fetchedAt))).toBe(false);
    }
    expect(result.ownSource.endpoint).toBe(
      `/onchain/networks/solana/pools/${addressOf(token)}`,
    );
    expect(result.dex).toBe(token.dex);
    expect(result.status).toBe('ranked');
  });

  it('links every figure to the public page of the token pool', async () => {
    const result = await run(token);
    const page = `https://www.geckoterminal.com/solana/pools/${addressOf(token)}`;
    for (const figure of [result.peers, result.launched, ...result.ranks])
      expect(figure.source.page).toBe(page);
    expect(result.ownSource.page).toBe(page);
  });

  it('ranks each metric from its own attribute, not degenerate everywhere', async () => {
    const result = await run(token);
    for (const [id, pick] of Object.entries(METRIC_SOURCES)) {
      const rank = result.ranks.find((r) => r.id === `cohort.${id}.rank`);
      const expected = expectedRank(token, result.window, pick);
      expect(rank?.value).toBe(expected.position);
      expect(rank?.outOf).toBe(expected.outOf);
    }
    const values = result.ranks.map((r) => r.value);
    expect(values.some((v) => v > 1)).toBe(true);
    expect(new Set(values).size).toBeGreaterThan(1);
  });

  it('gives each rank a sourced peer median of the same peers', async () => {
    const result = await run(token);
    expect(Object.keys(result.medians).sort()).toEqual(
      result.ranks.map((r) => r.id).sort(),
    );
    for (const [id, pick] of Object.entries(METRIC_SOURCES)) {
      const rank = result.ranks.find((r) => r.id === `cohort.${id}.rank`);
      const median = rank ? result.medians[rank.id] : undefined;
      const sorted = peerValues(token, result.window, pick).sort(
        (a, b) => a - b,
      );
      const mid = Math.floor(sorted.length / 2);
      const expected =
        sorted.length % 2 === 1
          ? sorted[mid]
          : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
      expect(median?.id).toBe(`cohort.${id}.median`);
      expect(median?.value).toBeCloseTo(expected ?? NaN, 6);
      expect(median?.source).toEqual(rank?.source);
    }
    for (const rank of result.ranks) {
      expect(result.owns[rank.id]?.id).toBe(rank.id.replace('.rank', '.own'));
    }
    expect(result.owns['cohort.volume24h.rank']?.unit).toBe('USD');
    expect(result.medians['cohort.volume24h.rank']?.unit).toBe('USD');
    expect(result.medians['cohort.priceChange24h.rank']?.unit).toBe('%');
  });

  it('drops the own pool, repeats and pools outside the window or under 1000 USD', async () => {
    const own = { attributes: ownAttributes(token) };
    const own0 = Date.parse(ownAttributes(token).pool_created_at);
    const nearest = [...token.rows]
      .sort(
        (x, y) =>
          Math.abs(Date.parse(x.attributes.pool_created_at) - own0) -
          Math.abs(Date.parse(y.attributes.pool_created_at) - own0),
      )
      .slice(0, 15);
    const first = nearest[0];
    if (!first) throw new Error('fixture has no rows');
    const day = 24 * HOUR_MS;
    const moved = (patch: Partial<Attributes>, address: string) => ({
      attributes: { ...first.attributes, address, ...patch },
    });
    const noise = [
      own,
      first,
      moved(
        {
          pool_created_at: new Date(
            Date.parse(ownAttributes(token).pool_created_at) + day,
          ).toISOString(),
        },
        'late',
      ),
      moved({ reserve_in_usd: String(MIN_LIQUIDITY_USD - 0.01) }, 'poor'),
    ];
    const base = await run(token, [nearest]);
    const noisy = await run(token, [[...noise, ...nearest]]);
    expect(noisy.peers.value).toBe(base.peers.value);
  });

  it('does not count another pool of the same token as a peer', async () => {
    const own0 = Date.parse(ownAttributes(token).pool_created_at);
    const nearest = [...token.rows]
      .sort(
        (x, y) =>
          Math.abs(Date.parse(x.attributes.pool_created_at) - own0) -
          Math.abs(Date.parse(y.attributes.pool_created_at) - own0),
      )
      .slice(0, 15);
    const first = nearest[0];
    const ownRel = (token.pool.data as unknown as { relationships: unknown })
      .relationships as Record<'base_token' | 'quote_token', unknown>;
    if (!first) throw new Error('fixture has no rows');
    const sibling = (address: string, relationships: unknown) => ({
      attributes: { ...first.attributes, address },
      relationships,
    });
    const base = await run(token, [nearest]);
    const withSiblings = await run(token, [
      [
        sibling('sibling-base', { base_token: ownRel.base_token }),
        sibling('sibling-quote', { quote_token: ownRel.base_token }),
        ...nearest,
      ],
    ]);
    expect(withSiblings.peers.value).toBe(base.peers.value);
    expect(withSiblings.launched.value).toBe(base.launched.value);
  });

  it('keeps the SOL-paired peers when the main pool lists the token as its quote', async () => {
    const own0 = Date.parse(ownAttributes(token).pool_created_at);
    const nearest = [...token.rows]
      .sort(
        (x, y) =>
          Math.abs(Date.parse(x.attributes.pool_created_at) - own0) -
          Math.abs(Date.parse(y.attributes.pool_created_at) - own0),
      )
      .slice(0, 15);
    const sol = 'solana_So11111111111111111111111111111111111111112';
    const ownData = (
      token.pool as unknown as {
        data: { relationships: Record<string, { data: { id: string } }> };
      }
    ).data;
    const base = await run(token, [nearest]);
    const original = ownData.relationships;
    const tokenId = original['base_token']?.data.id ?? '';
    const swapped = nearest.map((r) => ({
      ...r,
      relationships: {
        base_token: {
          data: {
            id: `${r.attributes.address}x`,
          },
        },
        quote_token: { data: { id: sol } },
      },
    }));
    ownData.relationships = {
      ...original,
      base_token: { data: { id: sol } },
      quote_token: { data: { id: tokenId } },
    };
    try {
      const reversed = await run(token, [swapped]);
      expect(reversed.peers.value).toBe(base.peers.value);
      expect(reversed.peers.value).toBeGreaterThan(0);
    } finally {
      ownData.relationships = original;
    }
  });

  it('does not rank against pools that did not trade, and says how many were left out', async () => {
    const own0 = Date.parse(ownAttributes(token).pool_created_at);
    const nearest = [...token.rows]
      .sort(
        (x, y) =>
          Math.abs(Date.parse(x.attributes.pool_created_at) - own0) -
          Math.abs(Date.parse(y.attributes.pool_created_at) - own0),
      )
      .slice(0, 12)
      .map(idle);
    const active = (n: number) =>
      nearest
        .slice(0, n)
        .map((r, i) => busy(r, `active${String(i)}`.padEnd(40, 'x')));
    const few = await run(token, [[...nearest, ...active(2)]]);
    expect(few.status).toBe('too_small');
    expect(few.ranks).toEqual([]);
    expect(few.peers.value).toBe(2);
    expect(few.launched.value).toBeGreaterThan(few.peers.value);
    const enough = await run(token, [[...nearest, ...active(3)]]);
    expect(enough.status).toBe('ranked');
    expect(enough.peers.value).toBe(3);
    expect(enough.launched.value).toBe(few.launched.value + 1);
    expect(enough.ranks.every((r) => r.outOf === 4)).toBe(true);
  });
});

describe('peer set', () => {
  const [token] = TOKENS as unknown as [Token];
  const nearest = () => {
    const own0 = Date.parse(ownAttributes(token).pool_created_at);
    return [...token.rows]
      .sort(
        (x, y) =>
          Math.abs(Date.parse(x.attributes.pool_created_at) - own0) -
          Math.abs(Date.parse(y.attributes.pool_created_at) - own0),
      )
      .slice(0, 12)
      .map(idle);
  };
  const ofToken = (row: Row, id: string) => ({
    ...row,
    relationships: {
      base_token: { data: { id } },
      quote_token: { data: { id: 'solana_quote' } },
    },
  });

  it('counts a token once, by its biggest pool, and says how many pools it dropped', async () => {
    const rows = nearest();
    const [a, b, c] = rows
      .slice(0, 3)
      .map((r, i) =>
        ofToken(busy(r, `dup${String(i)}`.padEnd(40, 'x')), 'solana_same'),
      ) as unknown as [Row, Row, Row];
    const bigger = {
      ...b,
      attributes: { ...b.attributes, volume_usd: { h24: '9999999' } },
    };
    const result = await run(token, [[...rows, a, bigger, c]]);
    expect(result.duplicates).toBe(2);
    const without = await run(token, [rows]);
    expect(result.launched.value).toBe(without.launched.value + 1);
    const alone = await run(token, [[...rows, bigger]]);
    expect(alone.duplicates).toBe(0);
    expect(alone.launched.value).toBe(result.launched.value);
  });
  it('widens the window once when fewer than five pools traded, and says it did', async () => {
    const own = ownAttributes(token);
    const at = (minutes: number, i: number): Row =>
      busy(
        {
          attributes: {
            ...own,
            pool_created_at: new Date(
              Date.parse(own.pool_created_at) + minutes * MINUTE_MS,
            ).toISOString(),
          },
        },
        `wide${String(i)}`.padEnd(40, 'x'),
      );
    const crowd = Array.from({ length: PAGE_SIZE }, (_, i) =>
      i < 2 ? at(i / 2, i) : idle(at(i / 2, i)),
    );
    const far = [1, 2, 3, 4, 5, 6].map((i) => at(30 + i * 3, i + 40));
    const narrow = await run(token, [crowd]);
    expect(narrow.widenedFrom).toBeNull();
    const widened = await run(token, [crowd, far]);
    expect(widened.widenedFrom).toBe(narrow.halfMinutes);
    expect(widened.halfMinutes).toBeGreaterThan(narrow.halfMinutes);
    expect(widened.peers.value).toBeGreaterThan(narrow.peers.value);
    const asked = await buildCohort(
      freshEnv(),
      addressOf(token),
      server(token, [crowd, far]).fetchFn,
      () => nowOf(token),
      narrow.halfMinutes,
    );
    expect(asked.widenedFrom).toBeNull();
    expect(asked.halfMinutes).toBe(narrow.halfMinutes);
  });

  it('keeps widening until 20 comparable pools traded, and calls a thinner set too thin to rank', async () => {
    const own = ownAttributes(token);
    const at = (minutes: number, i: number): Row =>
      busy(
        {
          attributes: {
            ...own,
            pool_created_at: new Date(
              Date.parse(own.pool_created_at) + minutes * MINUTE_MS,
            ).toISOString(),
          },
        },
        `ladder${String(i)}`.padEnd(40, 'x'),
      );
    const crowd = Array.from({ length: PAGE_SIZE }, (_, i) =>
      i < 2 ? at(i / 2, i) : idle(at(i / 2, i)),
    );
    const near = [1, 2, 3, 4, 5, 6].map((i) => at(30 + i * 3, i + 40));
    const far = Array.from({ length: 15 }, (_, i) => at(100 + i * 5, i + 60));
    const thin = await run(token, [crowd, near]);
    expect(thin.peers.value).toBe(8);
    expect(thin.thin).toBe(true);
    const full = await run(token, [crowd, [...near, ...far]]);
    expect(full.peers.value).toBe(23);
    expect(full.halfMinutes).toBe(240);
    expect(full.thin).toBe(false);
  });
});

describe('windowName', () => {
  it('says the window the way a person would', () => {
    expect(windowName(1)).toBe('1 minute');
    expect(windowName(45)).toBe('45 minutes');
    expect(windowName(60)).toBe('1 hour');
    expect(windowName(616)).toBe('10 hours 16 minutes');
    expect(windowName(720)).toBe('12 hours');
  });
});

describe('paging', () => {
  const [token] = TOKENS as unknown as [Token];

  it('stops at the first short page and calls it fully covered', async () => {
    const { fetchFn, megaCalls } = server(token, [
      token.rows.slice(0, PAGE_SIZE),
      token.rows.slice(PAGE_SIZE, PAGE_SIZE + 5),
    ]);
    const result = await buildCohort(
      freshEnv(),
      addressOf(token),
      fetchFn,
      () => nowOf(token),
    );
    const pages = megaCalls().map((u) => Number(u.searchParams.get('page')));
    expect(Math.max(...pages)).toBe(2);
    expect(result.truncated).toBe(false);
  });

  it('stops at the page cap and calls it truncated', async () => {
    const full = Array.from({ length: MAX_PAGES + 5 }, () =>
      token.rows.slice(0, PAGE_SIZE),
    );
    const { fetchFn, megaCalls } = server(token, full);
    const result = await buildCohort(
      freshEnv(),
      addressOf(token),
      fetchFn,
      () => nowOf(token),
    );
    const pages = megaCalls().map((u) => Number(u.searchParams.get('page')));
    expect(Math.max(...pages)).toBe(MAX_PAGES + 1);
    expect(result.truncated).toBe(true);
    expect(result.peers.label.startsWith('the newest ')).toBe(true);
  });

  it('calls a window that ends exactly at the page cap fully read', async () => {
    const exact = Array.from({ length: MAX_PAGES }, () =>
      token.rows.slice(0, PAGE_SIZE),
    );
    const result = await run(token, exact);
    expect(result.truncated).toBe(false);
    expect(result.peers.label.startsWith('the newest ')).toBe(false);
  });

  it('does not rank a capped read that never reaches the token', async () => {
    const created = Date.parse(ownAttributes(token).pool_created_at);
    const later = Array.from({ length: MAX_PAGES + 1 }, (_, p) =>
      Array.from({ length: PAGE_SIZE }, (_, i) => ({
        attributes: {
          ...ownAttributes(token),
          address: `later${String(p)}x${String(i)}`.padEnd(40, 'z'),
          pool_created_at: new Date(
            created + 30_000 + (p * PAGE_SIZE + i) * 100,
          ).toISOString(),
        },
      })),
    );
    const result = await run(token, later);
    expect(result.truncated).toBe(true);
    expect(result.peers.value).toBeGreaterThan(0);
    expect(result.status).toBe('too_small');
    expect(result.incomplete).toBe(true);
    expect(result.ranks).toEqual([]);
  });

  it('rejects a bad pool address', async () => {
    await expect(
      buildCohort(freshEnv(), '../x', server(token).fetchFn),
    ).rejects.toThrow(RangeError);
  });

  it('refuses a pool without a dex', async () => {
    const noDex = structuredClone(token.pool) as unknown as {
      data: { relationships: { dex: unknown } };
    };
    noDex.data.relationships.dex = {};
    const fetchFn = (() =>
      Promise.resolve(Response.json(noDex))) as unknown as typeof fetch;
    await expect(
      buildCohort(freshEnv(), addressOf(token), fetchFn, () => nowOf(token)),
    ).rejects.toThrow('502');
  });
});

describe('halfWindowFor', () => {
  const at = (perHour: number) =>
    Array.from({ length: PAGE_SIZE }, (_, i) => (i / perHour) * HOUR_MS);

  it('narrows as pools come faster and clamps to 1 minute and 12 hours', () => {
    expect(halfWindowFor(at(600))).toBe(4);
    expect(halfWindowFor(at(60))).toBe(47);
    expect(halfWindowFor(at(1_000_000))).toBe(1);
    expect(halfWindowFor(at(0.001))).toBe(MAX_HALF_WINDOW_MINUTES);
  });
});

describe('handleCohort', () => {
  const [token] = TOKENS as unknown as [Token];
  const url = `https://x.test/api/cohort?pool=${addressOf(token)}`;

  it('returns the cohort as JSON', async () => {
    const response = await handleCohort(
      new Request(url),
      freshEnv(),
      server(token, finalPages(token)).fetchFn,
    );
    const body = await response.json<{ status: string; truncated: boolean }>();
    expect(response.status).toBe(200);
    expect(body.status).toBe('ranked');
    expect(body.truncated).toBe(false);
  });

  it('answers 400 without a valid pool', async () => {
    for (const bad of [
      'https://x.test/api/cohort',
      'https://x.test/api/cohort?pool=bad',
    ])
      expect((await handleCohort(new Request(bad), freshEnv())).status).toBe(
        400,
      );
  });

  it('serves a repeated request from the cache', async () => {
    const e = freshEnv();
    const { fetchFn } = server(token, finalPages(token));
    await handleCohort(new Request(url), e, fetchFn);
    const first = fetchFn.mock.calls.length;
    await handleCohort(new Request(url), e, fetchFn);
    expect(first).toBeGreaterThan(1);
    expect(fetchFn.mock.calls.length).toBe(first);
  });

  it('serves a repeat 40 seconds later from the cache', async () => {
    const e = freshEnv();
    const { fetchFn } = server(token, [
      token.rows.slice(0, PAGE_SIZE),
      token.rows.slice(PAGE_SIZE, PAGE_SIZE + 5),
    ]);
    const start = nowOf(token).getTime();
    const at = (ms: number) => () => new Date(start + ms);
    await buildCohort(e, addressOf(token), fetchFn, at(0));
    const first = fetchFn.mock.calls.length;
    await buildCohort(e, addressOf(token), fetchFn, at(40_000));
    expect(fetchFn.mock.calls.length).toBe(first);
  });

  it('answers 429 once an address exceeds the rate limit', async () => {
    const e = freshEnv();
    const { fetchFn } = server(token, finalPages(token));
    const send = () =>
      handleCohort(
        new Request(url, { headers: { 'cf-connecting-ip': '9.8.7.6' } }),
        e,
        fetchFn,
      );
    for (let i = 0; i < RATE_LIMIT; i += 1)
      expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(429);
  });

  it('answers 404 for a pool CoinGecko does not know', async () => {
    const missing = (() =>
      Promise.resolve(
        new Response('no', { status: 404 }),
      )) as unknown as typeof fetch;
    expect(
      (await handleCohort(new Request(url), freshEnv(), missing)).status,
    ).toBe(404);
  });

  it('answers 502 when CoinGecko fails', async () => {
    const fail = (() =>
      Promise.resolve(
        new Response('no', { status: 500 }),
      )) as unknown as typeof fetch;
    expect(
      (await handleCohort(new Request(url), freshEnv(), fail)).status,
    ).toBe(502);
  });
});

describe('parseHalf', () => {
  it('reads whole minutes and refuses anything else', () => {
    expect(parseHalf(null)).toBeUndefined();
    expect(parseHalf('60')).toBe(60);
    expect(parseHalf('0')).toBeNull();
    expect(parseHalf('1.5')).toBeNull();
    expect(parseHalf('99999')).toBeNull();
    expect(parseHalf('abc')).toBeNull();
  });
  it('answers 400 to a bad half window', async () => {
    const response = await handleCohort(
      new Request(`https://x.test/api/cohort?pool=${'A'.repeat(44)}&half=-3`),
      {} as never,
    );
    expect(response.status).toBe(400);
  });
});
