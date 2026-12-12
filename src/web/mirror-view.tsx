import type { ComponentChildren } from 'preact';
import type { Figure } from '../shared/evidence';
import type { Mirror, CohortResult } from './api';
import { formatFigure } from '../shared/format';
import {
  IDLE_PEERS,
  formatWindow,
  isIdleMedian,
} from '../shared/cohort-wording';
import { FigureValue, SourceMark } from './ui';

const KNOWN_LABELS: Readonly<Record<string, string>> = {
  price_usd: 'Price',
  fdv_usd: 'Fully diluted value',
  liquidity_usd: 'Liquidity',
  volume_24h_usd: 'Volume 24h',
  price_change_24h_pct: 'Price change 24h',
  buys_24h: 'Buys 24h',
  sells_24h: 'Sells 24h',
  unique_traders_24h: 'Unique traders 24h',
  holders_count: 'Holders',
  top10_holder_share_pct: 'Top 10 holder share',
  gt_score: 'GT Score',
};

/** Top 10 holders above this share of supply get a plain warning. */
const HIGH_TOP10_PCT = 50;
const HIGH_RULE = `High means the top 10 wallets hold more than ${String(HIGH_TOP10_PCT)}% of supply. Pool wallets are left out.`;

const HINTS: Readonly<Record<string, string>> = {
  gt_score: "GeckoTerminal's trust score for the token, out of 100.",
};

/** peers sits between the token heading and the figures, so a late peer card never pushes the heading. */
export function MirrorView(props: {
  readonly mirror: Mirror;
  readonly peers: ComponentChildren;
}) {
  const { mirror, peers } = props;
  const title = mirror.name ?? mirror.symbol ?? 'Unnamed token';
  const { dexId, graduated } = mirror.launchpad;
  return (
    <section aria-labelledby="mirror-h">
      <div class="token">
        {mirror.image !== null && (
          <img src={mirror.image} alt="" width="48" height="48" />
        )}
        <div>
          <h2 id="mirror-h">
            {title}
            {mirror.symbol !== null &&
              mirror.name !== null &&
              mirror.symbol !== mirror.name && (
                <span class="muted"> {mirror.symbol}</span>
              )}
          </h2>
          <p class="muted">
            {dexId === null
              ? 'Launchpad not detected'
              : `Launchpad pool: ${dexId}`}
            {graduated === null
              ? ''
              : graduated
                ? `, graduated (left the launch curve${dexId === 'pump-fun' ? ' and now trades on PumpSwap' : ''})`
                : ', not graduated (still on the launch curve)'}
          </p>
        </div>
      </div>
      <dl class="grid">
        {mirror.figures.map((figure) => (
          <div class="cell" key={figure.id}>
            <dt
              class={HINTS[figure.id] ? 'hint' : undefined}
              title={HINTS[figure.id]}
            >
              {figure.label}
            </dt>
            <dd>
              <FigureValue
                figure={figure}
                change={figure.id === 'price_change_24h_pct'}
              />
              {figure.id === 'top10_holder_share_pct' &&
                figure.value > HIGH_TOP10_PCT && (
                  <span class="flag" title={HIGH_RULE}>
                    High
                  </span>
                )}
            </dd>
          </div>
        ))}
        {mirror.skipped.map((id) => (
          <div class="cell skipped" key={id}>
            <dt>{KNOWN_LABELS[id] ?? id.replaceAll('_', ' ')}</dt>
            <dd>not available from CoinGecko</dd>
          </div>
        ))}
      </dl>
      {peers}
    </section>
  );
}

export function NoPeers() {
  return (
    <p class="muted">
      No peer rank: no launchpad was detected for this token, so there is no
      launch group to compare it with.
    </p>
  );
}

/** Full bar for first place, empty for last. */
const standing = (rank: Figure): number => {
  const { value, outOf = value } = rank;
  return outOf > 1 ? ((outOf - value) / (outOf - 1)) * 100 : 100;
};

export function CohortView({ cohort }: { readonly cohort: CohortResult }) {
  const { peers } = cohort;
  return (
    <section aria-labelledby="cohort-h">
      <h2 id="cohort-h">Against its peers</h2>
      <p>
        Ranked against {peers.label}.
        <SourceMark figure={peers} />
      </p>
      <p class="muted">
        Pools created {formatWindow(cohort.window.from, cohort.window.to)}.
      </p>
      {cohort.status === 'too_small' ? (
        <p class="notice">
          Too few peers to rank this token fairly or give a peer median, so
          neither is shown.
        </p>
      ) : (
        <ul class="bars">
          {cohort.ranks.map((rank) => {
            const median = cohort.medians[rank.id];
            return (
              <li key={rank.id}>
                <span class="bar-label">
                  {rank.label}: {formatFigure(rank)} including ours
                  <SourceMark figure={rank} />
                  {median !== undefined && isIdleMedian(median) && (
                    <>
                      , {IDLE_PEERS}
                      <SourceMark figure={median} />
                    </>
                  )}
                  {median !== undefined && !isIdleMedian(median) && (
                    <>
                      , peer median{' '}
                      <FigureValue
                        figure={median}
                        change={median.unit === '%'}
                      />
                    </>
                  )}
                </span>
                <span
                  class="bar"
                  role="img"
                  aria-label={`${rank.label}: ${formatFigure(rank)}`}
                >
                  <span
                    class="fill"
                    style={{
                      width: `${String(standing(rank))}%`,
                    }}
                  />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
