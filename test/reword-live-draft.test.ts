import { describe, expect, it } from 'vitest';
import type { Draft } from '../src/shared/draft';
import { EvidenceLedger, type Figure } from '../src/shared/evidence';
import { checkReply } from '../src/shared/reword';
import { reworded } from './helpers';

/** The draft and the Workers AI reply the live site produced for the Heartbeat example. */
const LINES = [
  'Right now: Main pool liquidity {fig:liquidity_usd}, Holders {fig:holders_count}, Fully diluted value {fig:fdv_usd}. Top 10 holder share {fig:top10_holder_share_pct}, not counting pool wallets.',
  'We rank {fig:cohort.priceChange24h.rank} for 24h price change among Meteora DLMM pools launched around the same time as ours that traded at least $1,000 in the last day: {fig:cohort.priceChange24h.own}, against a peer median of {fig:cohort.priceChange24h.median}.',
  'We rank {fig:cohort.liquidity.rank} for liquidity among Meteora DLMM pools launched around the same time as ours that traded at least $1,000 in the last day: {fig:cohort.liquidity.own}, against a peer median of {fig:cohort.liquidity.median}.',
];
const REPLY =
  "The token's price change over the last 24 hours leads most peers, and its liquidity is also ahead of most peers. This suggests the token is currently performing well compared to similar tokens in its cohort.\nRight now: Main pool liquidity {fig:liquidity_usd}, Holders {fig:holders_count}, Fully diluted value {fig:fdv_usd}. Top 10 holder share {fig:top10_holder_share_pct}, not counting pool wallets.\nWe rank {fig:cohort.priceChange24h.rank} for 24h price change among Meteora DLMM pools launched around the same time as ours that traded at least $1,000 in the last day: {fig:cohort.priceChange24h.own}, against a peer median of {fig:cohort.priceChange24h.median}.\nWe rank {fig:cohort.liquidity.rank} for liquidity among Meteora DLMM pools launched around the same time as ours that traded at least $1,000 in the last day: {fig:cohort.liquidity.own}, against a peer median of {fig:cohort.liquidity.median}.";

const at = { endpoint: '/x', fetchedAt: '2026-12-12T10:00:00.000Z' };
const figureOf = (id: string): Figure => {
  const rank = id.endsWith('.rank');
  const percent = id.includes('priceChange') || id.endsWith('_pct');
  return {
    id,
    label: id,
    source: at,
    unit: rank
      ? 'rank'
      : percent
        ? '%'
        : id.includes('holders')
          ? 'count'
          : 'USD',
    value: rank ? 1 : 1750.3,
    ...(rank ? { outOf: 15 } : {}),
  };
};
const ledger = new EvidenceLedger();
for (const id of LINES.join('\n').matchAll(/\{fig:([^}]+)\}/g))
  ledger.add(figureOf(id[1] ?? ''));

const draft: Draft = {
  title: 'Heartbeat community update',
  provider: 'CoinGecko',
  lines: LINES,
  literals: [
    'Heartbeat',
    'Meteora DLMM',
    '$1,000',
    'Top 10 holder share',
    '24h price change',
  ],
};

const REWRITTEN = reworded(LINES).map((line, i) =>
  i === 0 ? line.replace('Right now', 'Over the last 24 hours') : line,
);

describe('the AI rewrite for a real draft', () => {
  it('is accepted although the model wrote the day as 24 hours', () => {
    const reply = REWRITTEN.join('\n');
    expect(reply).toContain('last 24 hours');
    const result = checkReply(draft, ledger, reply, 'Llama 3.3 70B');
    if (result.source === 'template') throw new Error(result.reason);
    expect(result.rendered.lines[0]).toContain('Over the last day');
    expect(result.rendered.lines[0]).not.toMatch(/24/);
  });

  it('refuses the live reply that only put a paragraph above the draft', () => {
    expect(checkReply(draft, ledger, REPLY, 'x').source).toBe('template');
  });

  it('still refuses a number the model made up', () => {
    const result = checkReply(
      draft,
      ledger,
      REWRITTEN.join('\n').replace('In other words', 'Up 300%'),
      'x',
    );
    expect(result.source).toBe('template');
  });
});
