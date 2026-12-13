import { describe, expect, it, vi } from 'vitest';
import mega from './fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/megafilter.json';
import { isLivePeer } from '../src/shared/rank';
import { tradedRecording } from './traded';
import poolFixture from './fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/pool.json';
import {
  fdvBelowLiquidity,
  hourTicks,
  niceTicks,
  placeLabels,
  pickDefaults,
  percentSeries,
  type ComparePool,
} from '../src/shared/compare';
import { buildCompare, handleCompare } from '../src/worker/compare';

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

const recording = tradedRecording(mega);
const OWN = (poolFixture.data.data as { attributes: { address: string } })
  .attributes.address;

/** Replays the clock readings of the recording, one per read, then holds the last. */
function clockOf(): () => Date {
  let i = 0;
  return () =>
    new Date(recording.times[Math.min(i++, recording.times.length - 1)] ?? '');
}

/** Serves the recorded pool and megafilter pages, and a 24h chart for any pool except those listed as missing. */
function server(missing: readonly string[] = []) {
  const charts: string[] = [];
  const fetchFn = vi.fn((url: URL) => {
    if (url.pathname.includes('/ohlcv/')) {
      const address = url.pathname.split('/').at(-3) ?? '';
      charts.push(address);
      if (missing.includes(address))
        return Promise.resolve(new Response('{}', { status: 404 }));
      const start = Math.floor(Date.now() / 1000) - 3600;
      const list = [0, 1, 2, 3].map((i) => [
        start + i * 900,
        1,
        1,
        1,
        1 + i / 10,
        5,
      ]);
      return Promise.resolve(
        Response.json({ data: { attributes: { ohlcv_list: list } } }),
      );
    }
    if (!url.pathname.includes('/megafilter'))
      return Promise.resolve(Response.json(poolFixture.data));
    const call = recording.calls.find((c) => c.search === url.search);
    if (!call) throw new Error(`not recorded: ${url.search}`);
    return Promise.resolve(Response.json(call.data));
  }) as unknown as typeof fetch;
  return { fetchFn, charts };
}

const env = () => ({ CG_API_KEY: 'k', WATCH: fakeKv() });

describe('buildCompare', () => {
  it('lists ours first, then every peer by volume, and compares three by default', async () => {
    const { fetchFn, charts } = server();
    const result = await buildCompare(env(), OWN, null, fetchFn, clockOf());
    expect(result.status).toBe('ok');
    expect(result.pools[0]).toMatchObject({ address: OWN, ours: true });
    const volumes = result.pools.slice(1).map((p) => p.volume24h ?? -1);
    expect(volumes).toEqual([...volumes].sort((a, b) => b - a));
    expect(result.selected).toHaveLength(3);
    expect(new Set(result.selected).size).toBe(3);
    const picked = result.selected.map((a) =>
      result.pools.find((p) => p.address === a),
    );
    expect(
      picked.every((p) => p && isLivePeer(p) && !fdvBelowLiquidity(p)),
    ).toBe(true);
    expect(charts.sort()).toEqual([OWN, ...result.selected].sort());
    expect(result.series.map((s) => s.address).sort()).toEqual(
      [OWN, ...result.selected].sort(),
    );
  });

  it('reads charts only for the peers asked for, ignores strangers and caps at three', async () => {
    const { fetchFn, charts } = server();
    const first = await buildCompare(env(), OWN, null, fetchFn, clockOf());
    const [a, b, c, d] = first.pools.slice(1).map((p) => p.address);
    const second = server();
    const result = await buildCompare(
      env(),
      OWN,
      [
        b ?? '',
        'NotInThePeerSetAtAll1111111111111111111111',
        a ?? '',
        c ?? '',
        d ?? '',
      ],
      second.fetchFn,
      clockOf(),
    );
    expect(result.selected).toEqual([b, a, c]);
    expect(second.charts.sort()).toEqual([OWN, a, b, c].sort());
    expect(charts.length).toBe(4);
  });

  it('labels a peer with an offensive name by its short mint, with no name or image, and keeps ours', async () => {
    const bad = ['f', 'u', 'c', 'k'].join('');
    const named = (peer: string): typeof fetch => {
      const inner = server().fetchFn;
      return (async (url: URL) => {
        if (url.pathname.includes('/tokens/multi/')) {
          const rows = (url.pathname.split('/').at(-1) ?? '')
            .split(',')
            .map((address) => ({
              attributes: {
                address,
                image_url: `https://img.test/${address}.png`,
              },
            }));
          return Response.json({ data: rows });
        }
        const res = await inner(url);
        if (!url.pathname.includes('/megafilter')) return res;
        const body = await res.json<{
          data: {
            attributes: { address: string; name: string };
            relationships?: object;
          }[];
        }>();
        for (const row of body.data) {
          row.relationships = {
            ...row.relationships,
            base_token: {
              data: { id: `solana_Mint${row.attributes.address}` },
            },
          };
          if (row.attributes.address === peer)
            row.attributes.name = `${bad} / SOL`;
        }
        return Response.json(body);
      }) as unknown as typeof fetch;
    };
    const peer = (
      await buildCompare(env(), OWN, null, server().fetchFn, clockOf())
    ).pools[1]?.address;
    if (!peer) throw new Error('recording has no peer');
    const result = await buildCompare(
      env(),
      OWN,
      [peer],
      named(peer),
      clockOf(),
    );
    const shown = result.pools.find((p) => p.address === peer);
    expect(shown?.name).toBe(`Mint...${peer.slice(-4)}`);
    expect(shown).not.toHaveProperty('image');
    expect(result.selected).toEqual([peer]);
    expect(result.pools.some((p) => p.name.includes(bad))).toBe(false);
    expect(result.pools[0]?.name).toBe('Sailor / ZEC');
    const clean = await buildCompare(env(), OWN, [peer], named(''), clockOf());
    expect(clean.pools.find((p) => p.address === peer)).toMatchObject({
      image: `https://img.test/Mint${peer}.png`,
    });
  });

  it('reads an empty request as no compared peers', async () => {
    const { fetchFn, charts } = server();
    const result = await buildCompare(env(), OWN, [], fetchFn, clockOf());
    expect(result.selected).toEqual([]);
    expect(charts).toEqual([OWN]);
  });

  it('picks the next peer when a default one has no chart', async () => {
    const probe = await buildCompare(
      env(),
      OWN,
      null,
      server().fetchFn,
      clockOf(),
    );
    const gone = probe.selected[1] ?? '';
    const result = await buildCompare(
      env(),
      OWN,
      null,
      server([gone]).fetchFn,
      clockOf(),
    );
    expect(result.selected).not.toContain(gone);
    expect(result.selected).toHaveLength(3);
    expect(result.series.map((s) => s.address)).not.toContain(gone);
    expect(result.series).toHaveLength(4);
  });

  it('serves a repeat from the cache without new chart calls', async () => {
    const shared = env();
    const { fetchFn, charts } = server();
    await buildCompare(shared, OWN, null, fetchFn, clockOf());
    const before = charts.length;
    await buildCompare(shared, OWN, null, fetchFn, clockOf());
    expect(charts.length).toBe(before);
  });
});

describe('handleCompare', () => {
  const call = (query: string) =>
    handleCompare(
      new Request(`https://x.test/api/compare?${query}`),
      env(),
      server().fetchFn,
    );

  it('refuses a missing pool and a peer that is not an address', async () => {
    expect((await call('')).status).toBe(400);
    expect((await call(`pool=${OWN}&peers=nope`)).status).toBe(400);
  });
});

const row = (
  address: string,
  liquidity: number | null,
  extra: Partial<ComparePool> = {},
): ComparePool => ({
  address,
  name: address,
  mint: `mint${address}`,
  createdAt: new Date(Date.UTC(2026, 0, 1)).toISOString(),
  ours: false,
  liquidity,
  volume24h: 5000,
  fdv: null,
  transactions24h: 5,
  uniqueTraders24h: null,
  priceChange24h: null,
  ...extra,
});

describe('pickDefaults', () => {
  const own = row('own', 1000, { ours: true });

  it('takes the active pools just above and just below ours on liquidity', () => {
    const pools = [
      own,
      row('far-up', 50_000),
      row('up', 1200),
      row('down', 900),
      row('far-down', 20),
    ];
    expect(pickDefaults(pools)).toEqual(['up', 'down', 'far-down']);
  });

  it('leaves out idle pools, and pools whose FDV is below their liquidity', () => {
    const pools = [
      own,
      row('idle', 1010, { volume24h: 0, transactions24h: 0 }),
      row('broken', 1020, { fdv: 30 }),
      row('good', 1500, { fdv: 90_000 }),
    ];
    expect(pickDefaults(pools)).toEqual(['good']);
  });

  it('leaves out a pool with no volume figure or under the floor', () => {
    const pools = [
      own,
      row('blank', 800, { volume24h: null }),
      row('dust', 900, { volume24h: 999 }),
    ];
    expect(pickDefaults(pools)).toEqual([]);
  });

  it('fills the rest by closeness when all sit on one side', () => {
    const pools = [own, row('a', 3000), row('b', 1100), row('c', 2000)];
    expect(pickDefaults(pools)).toEqual(['b', 'c', 'a']);
  });

  it('falls back to volume when ours has no liquidity', () => {
    const pools = [
      row('own', null, { ours: true }),
      row('small', 5, { volume24h: 1500 }),
      row('big', 5, { volume24h: 99_000 }),
    ];
    expect(pickDefaults(pools)).toEqual(['big', 'small']);
  });

  it('gives nothing for no peers', () => {
    expect(pickDefaults([own])).toEqual([]);
  });
});

describe('fdvBelowLiquidity', () => {
  it('flags only a known FDV under a known liquidity', () => {
    expect(fdvBelowLiquidity(row('a', 1000, { fdv: 34 }))).toBe(true);
    expect(fdvBelowLiquidity(row('a', 1000, { fdv: 5000 }))).toBe(false);
    expect(fdvBelowLiquidity(row('a', 1000, { fdv: null }))).toBe(false);
  });
});

describe('percentSeries', () => {
  it('measures each close from the first', () => {
    expect(
      percentSeries([
        [1, 2],
        [2, 3],
        [3, 1],
      ]),
    ).toEqual([
      [1, 0],
      [2, 50],
      [3, -50],
    ]);
  });
  it('gives nothing when the first close is zero', () => {
    expect(
      percentSeries([
        [1, 0],
        [2, 1],
      ]),
    ).toEqual([]);
  });
});

describe('niceTicks', () => {
  it('covers the range with round steps', () => {
    expect(niceTicks(-12, 47)).toEqual([-20, 0, 20, 40, 60]);
  });

  it('still gives ticks when the range is a single value', () => {
    const ticks = niceTicks(0, 0);
    expect(ticks.length).toBeGreaterThan(1);
  });
});

describe('hourTicks', () => {
  const H = 3600;
  it('lands on round hours and keeps to the maximum', () => {
    const from = 10 * H + 900;
    const ticks = hourTicks(from, from + 24 * H, 5);
    expect(ticks.length).toBeLessThanOrEqual(5);
    expect(ticks.every((t) => t % H === 0 && t >= from)).toBe(true);
    expect((ticks[1] ?? 0) - (ticks[0] ?? 0)).toBe(6 * H);
  });
});

describe('placeLabels', () => {
  const box = { w: 300, h: 200 };
  it('keeps labels off every dot and off each other', () => {
    const dots = [
      { x: 100, y: 100, w: 12, h: 12 },
      { x: 110, y: 100, w: 12, h: 12 },
    ];
    const labels = dots.map((d) => ({
      text: 'Peer',
      x: d.x + 6,
      y: d.y + 6,
      radius: 6,
      size: 11,
    }));
    const placed = placeLabels(labels, dots, [], box);
    expect(placed).toHaveLength(2);
    expect(placed[0]).not.toEqual(placed[1]);
  });

  it('looks further out when every near spot is taken', () => {
    const label = { text: 'Peer', x: 150, y: 100, radius: 6, size: 11 };
    const band = { x: 0, y: 70, w: 300, h: 60 };
    const [spot] = placeLabels([label], [], [band], box);
    expect(spot?.y).toBeLessThan(70);
  });

  it('puts a label where it overlaps least when every near spot is taken', () => {
    const labels = [
      { text: 'microlaura', x: 100, y: 20, radius: 6, size: 11.2 },
      { text: 'TERELAC', x: 130, y: 20, radius: 6, size: 11.2 },
    ];
    const dots = labels.map((l) => ({ x: l.x - 6, y: l.y - 6, w: 12, h: 12 }));
    const wall = [{ x: 0, y: 0, w: 300, h: 4 }];
    const [first, second] = placeLabels(labels, dots, wall, box);
    if (!first || !second) throw new Error('two labels expected');
    const spanOf = (l: (typeof labels)[number], p: typeof first) => {
      const w = l.text.length * l.size * 0.6;
      const left =
        p.anchor === 'start' ? p.x : p.anchor === 'end' ? p.x - w : p.x - w / 2;
      return { left, right: left + w, y: p.y };
    };
    const [a, b] = [
      spanOf(labels[0] as never, first),
      spanOf(labels[1] as never, second),
    ];
    const sameRow = Math.abs(a.y - b.y) < 12;
    expect(!sameRow || a.right <= b.left || b.right <= a.left).toBe(true);
  });
});
