import { describe, expect, it, vi } from 'vitest';
import { draftFromTemplate } from '../src/shared/draft';
import { EvidenceLedger, type Figure } from '../src/shared/evidence';
import { checkReply, STRICT_SYSTEM } from '../src/shared/reword';
import { rewriteOnSite } from '../src/web/llm';
import replies from './fixtures/reword/heartbeat-replies.json';

const first = replies[0] ?? '';

const source = { endpoint: '/test', fetchedAt: '2026-12-13T08:00:00Z' };
const fig = (
  id: string,
  value: number,
  label: string,
  unit: string,
): Figure => ({
  id,
  value,
  label,
  unit,
  source,
});
const rank = (id: string, value: number, label: string): Figure => ({
  ...fig(id, value, label, 'rank'),
  outOf: 40,
});

const liquidity = fig('liquidity_usd', 52_000, 'Main pool liquidity', 'USD');
const holders = fig('holders_count', 1200, 'Holders', 'count');
const fdv = fig('fdv_usd', 900_000, 'Fully diluted value', 'USD');
const top10 = fig('top10_holder_share_pct', 21.5, 'Top 10 holder share', '%');
const volume = rank('cohort.volume24h.rank', 3, '24h volume');
const txs = rank('cohort.transactions24h.rank', 5, '24h transaction count');
const own = (id: string, value: number, label: string) =>
  fig(id, value, label, 'USD');
const volumeOwn = own('cohort.volume24h.own', 12_000, '24h volume');
const volumeMedian = own('cohort.volume24h.median', 4000, '24h volume median');
const txOwn = fig(
  'cohort.transactions24h.own',
  300,
  '24h transactions',
  'count',
);
const txMedian = fig(
  'cohort.transactions24h.median',
  80,
  '24h transactions median',
  'count',
);
const peers = fig('cohort.peers', 39, 'Peers', 'pools');

const draft = draftFromTemplate({
  name: 'Heartbeat',
  launchpad: 'pump-fun',
  mirror: [liquidity, holders, fdv],
  concentration: top10,
  cohort: [volume, txs],
  owns: { [volume.id]: volumeOwn, [txs.id]: txOwn },
  medians: { [volume.id]: volumeMedian, [txs.id]: txMedian },
  peers,
  window: { from: '2026-12-01', to: '2026-12-13' },
  alerts: [],
});
const ledger = new EvidenceLedger();
for (const f of [
  liquidity,
  holders,
  fdv,
  top10,
  volume,
  txs,
  volumeOwn,
  volumeMedian,
  txOwn,
  txMedian,
  peers,
])
  ledger.add(f);

describe('replies the live model gave', () => {
  it.each(replies.map((r, i) => [i, r] as const))(
    'reply %i is accepted once the safe slips are repaired',
    (_i, reply) => {
      const result = checkReply(draft, ledger, reply, 'Llama');
      if (result.source === 'template') throw new Error(result.reason);
      expect(result.rendered.body).not.toMatch(/24[ -]?hour|top 10 holders/i);
      expect(result.rendered.body).toContain('$1,000');
    },
  );

  it('still blocks a number the model invented', () => {
    const reply = first.replace('holders and', 'holders, up 40%, and');
    expect(checkReply(draft, ledger, reply, 'x').source).toBe('template');
  });

  it('does not repair a 24 hour span when the draft never states one', () => {
    const plain = draftFromTemplate({
      name: 'Heartbeat',
      mirror: [liquidity],
      cohort: [],
      alerts: [],
    });
    const result = checkReply(
      plain,
      ledger,
      'The 24-hour volume of the pool is {fig:liquidity_usd}.',
      'x',
    );
    expect(result.source).toBe('template');
  });
});

describe('rewriteOnSite retry', () => {
  const answer = (reply: string) =>
    new Response(JSON.stringify({ reply, model: 'Llama' }), { status: 200 });

  it('asks again with the stricter prompt when the first reply fails', async () => {
    const bad =
      'Liquidity is $52,000 now.\nHolders are {fig:holders_count}.\nFDV {fig:fdv_usd}.';
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(answer(bad))
      .mockResolvedValueOnce(answer(first));
    const result = await rewriteOnSite(draft, ledger, fetchFn);
    expect(result.source).toBe('llm');
    expect(fetchFn).toHaveBeenCalledTimes(2);
    const second = JSON.parse(fetchFn.mock.calls[1]?.[1]?.body as string) as {
      strict?: boolean;
    };
    expect(second.strict).toBe(true);
  });

  it('says why when both replies fail, never silently', async () => {
    const bad = 'Liquidity is $52,000 now.';
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockImplementation(() => Promise.resolve(answer(bad)));
    const result = await rewriteOnSite(draft, ledger, fetchFn);
    expect(result.source === 'template' && result.reason).toContain(
      'Press Rewrite to try again',
    );
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('forbids digits in the stricter prompt', () => {
    expect(STRICT_SYSTEM).toMatch(/no digit/i);
  });
});
