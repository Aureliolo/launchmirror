import { expect, it } from 'vitest';
import { draftFromTemplate } from '../src/shared/draft';
import { checkReply } from '../src/shared/reword';
import type { Figure } from '../src/shared/evidence';
import { fixtureLedger, holderCount, liquidity } from './helpers';

const source = {
  endpoint: '/onchain/pools/megafilter',
  fetchedAt: '2026-12-11T21:33:05.000Z',
};
const rank: Figure = {
  id: 'cohort.volume24h.rank',
  value: 1,
  outOf: 39,
  label: '24h volume',
  unit: 'rank',
  source,
};
const median: Figure = {
  id: 'cohort.volume24h.median',
  value: 0,
  label: 'Peer median 24h volume',
  unit: 'USD',
  source,
};

it('an LLM reply that keeps the idle line verbatim passes checkReply', () => {
  const draft = draftFromTemplate({
    name: 'Sailor',
    mirror: [liquidity, holderCount],
    cohort: [rank],
    medians: { [rank.id]: median },
    alerts: [],
  });
  const ledger = fixtureLedger();
  for (const f of [rank, median]) ledger.add(f);
  const reply = ['Sailor leads its peers.', ...draft.lines.slice(1)].join('\n');
  expect(checkReply(draft, ledger, reply, 'x').source).toBe('llm');
});
