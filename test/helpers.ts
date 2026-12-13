import { EvidenceLedger, type Figure } from '../src/shared/evidence';
import info from './fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/info.json';
import pools from './fixtures/D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump/pools.json';

const pool = pools.data.data[0]?.attributes;
if (!pool) throw new Error('fixture has no pool');
const holders = info.data.data.attributes.holders;

function figure(
  id: string,
  value: number,
  label: string,
  unit: string,
  from: { endpoint: string; fetchedAt: string },
): Figure {
  return {
    id,
    value,
    label,
    unit,
    source: { endpoint: from.endpoint, fetchedAt: from.fetchedAt },
  };
}

export const liquidity = figure(
  'liquidity_usd',
  Number(pool.reserve_in_usd),
  'Liquidity',
  'USD',
  pools,
);
export const fdv = figure('fdv_usd', Number(pool.fdv_usd), 'FDV', 'USD', pools);
export const change = figure(
  'change_h24',
  Number(pool.price_change_percentage.h24),
  '24h price change',
  '%',
  pools,
);
export const holderCount = figure(
  'holders',
  holders.count,
  'Holders',
  'count',
  info,
);
export const top10 = figure(
  'top10',
  Number(holders.distribution_percentage.top_10),
  'Top 10 holders',
  '%',
  info,
);

export function fixtureLedger(): EvidenceLedger {
  const ledger = new EvidenceLedger();
  for (const f of [liquidity, fdv, change, holderCount, top10]) ledger.add(f);
  return ledger;
}

/** A fake model's answer: every draft line in new words, each figure token kept. */
export const reworded = (lines: readonly string[]): string[] =>
  lines.map((line) => `In other words: ${line}`);
