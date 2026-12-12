import { draftFromTemplate, render } from '../shared/draft';
import { EvidenceLedger } from '../shared/evidence';
import { ownFromMirror } from '../shared/cohort-align';
import type { Alert } from '../shared/watch-diff';
import type { CohortResult, Mirror } from './api';
import type { Figure } from '../shared/evidence';

const PREFERRED = ['liquidity_usd', 'holders_count', 'fdv_usd'];
const CONCENTRATION = 'top10_holder_share_pct';

function pickMirror(figures: readonly Figure[]): Figure[] {
  const rest = figures.filter((f) => f.id !== CONCENTRATION);
  const first = PREFERRED.flatMap((id) => rest.find((f) => f.id === id) ?? []);
  return [...first, ...rest.filter((f) => !first.includes(f))].slice(0, 3);
}

function concentrationOf(figures: readonly Figure[]): {
  concentration?: Figure;
} {
  const concentration = figures.find((f) => f.id === CONCENTRATION);
  return concentration ? { concentration } : {};
}

/** The peer group is the dex the cohort was built on, which can differ from the launchpad. */
const peerDex = (dex: string | null) =>
  dex === null ? {} : { launchpad: dex };

/** The draft a page shows for a token, with the ledger that backs its figures. */
export function buildUpdate(
  mirror: Mirror,
  peers: CohortResult | null,
  alerts: readonly Alert[],
) {
  const cohort = peers && ownFromMirror(peers, mirror.figures);
  const ledger = new EvidenceLedger();
  const ranks = cohort?.ranks ?? [];
  for (const f of [
    ...mirror.figures,
    ...(cohort ? [cohort.peers] : []),
    ...ranks,
    ...Object.values(cohort?.medians ?? {}),
    ...Object.values(cohort?.owns ?? {}),
    ...alerts.flatMap((a) => [a.before, a.after]),
  ])
    ledger.add(f);
  const draft = draftFromTemplate({
    name: mirror.name ?? mirror.symbol ?? 'Our token',
    ...peerDex(cohort?.dex ?? mirror.launchpad.dexId),
    mirror: pickMirror(mirror.figures),
    ...concentrationOf(mirror.figures),
    cohort: ranks,
    ...(cohort ? { medians: cohort.medians, owns: cohort.owns ?? {} } : {}),
    ...(cohort
      ? {
          peers: cohort.peers,
          launched: cohort.launched,
          window: cohort.window,
        }
      : {}),
    alerts: alerts.map((a) => a.after),
  });
  return { draft, ledger, rendered: render(draft, ledger) };
}
