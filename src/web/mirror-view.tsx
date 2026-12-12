import type { Figure } from '../shared/evidence';
import type { Chart, Mirror, CohortResult } from './api';
import { DEX_NAMES, dexName, formatFigure } from '../shared/format';
import {
  IDLE_PEERS,
  formatFetched,
  formatUtc,
  formatWindow,
  isIdleMedian,
} from '../shared/cohort-wording';
import { weakestRank } from '../shared/draft';
import { FigureValue, SourcesMark, sourceTitle } from './ui';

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
  gt_score: 'GeckoTerminal trust score',
};

/** The figures that lead the header; the rest go in the pool info panel. */
const HEADLINE = ['price_usd', 'price_change_24h_pct'];

/** Top 10 holders above this share of supply get a plain warning. */
const HIGH_TOP10_PCT = 50;
const HIGH_RULE = `High means the top 10 wallets hold more than ${String(HIGH_TOP10_PCT)}% of supply. Pool wallets are left out.`;

const HINTS: Readonly<Record<string, string>> = {
  gt_score: "GeckoTerminal's trust score for the token, out of 100.",
};

/** Brand names for dex ids that appear in a sentence. */
const brand = (text: string): string =>
  Object.entries(DEX_NAMES).reduce(
    (out, [id, name]) => out.replaceAll(id, name),
    text,
  );

const CHART_W = 560;
const CHART_H = 300;
const CHART_PAD = { top: 12, right: 70, bottom: 26, left: 8 };
const STEPS = [1, 2, 5, 10, 20];

const usd = (value: number, chart: Chart): string =>
  formatFigure({
    id: 'chart',
    value,
    label: 'Price',
    unit: 'USD',
    source: chart.source,
  });

/** Three evenly spaced round values that enclose the range. */
function priceTicks(low: number, high: number) {
  const span = high - low || Math.abs(high) || 1;
  const magnitude = 10 ** Math.floor(Math.log10(span / 2));
  for (const factor of STEPS) {
    const step = factor * magnitude;
    const start = Math.floor(low / step) * step;
    if (start + 2 * step >= high)
      return { values: [start, start + step, start + 2 * step], step };
  }
  throw new RangeError('no tick step covers the range');
}

/** Day, month and UTC time, so the axis never reads as time running backwards. */
const stamp = (seconds: number): string =>
  formatUtc(new Date(seconds * 1000).toISOString())
    .replace(/ \d{4} /, ' ')
    .replace(' UTC', '');

function PriceChart({ chart }: { readonly chart: Chart }) {
  const { points } = chart;
  const closes = points.map(([, close]) => close);
  const [low, high] = [Math.min(...closes), Math.max(...closes)];
  const [first, last] = [points[0], points[points.length - 1]];
  if (first === undefined || last === undefined) return null;
  const { values: ticks, step } = priceTicks(low, high);
  const [floorValue = low, ceilValue = high] = [ticks[0], ticks[2]];
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  const tickLabel = (value: number) =>
    value === 0
      ? '$0'
      : value >= 1000
        ? usd(value, chart)
        : `$${value.toFixed(decimals)}`;
  const width = CHART_W - CHART_PAD.left - CHART_PAD.right;
  const height = CHART_H - CHART_PAD.top - CHART_PAD.bottom;
  const x = (time: number) =>
    CHART_PAD.left + ((time - first[0]) / (last[0] - first[0])) * width;
  const y = (close: number) =>
    CHART_PAD.top +
    (1 - (close - floorValue) / (ceilValue - floorValue)) * height;
  const line = points
    .map(
      ([time, close], i) =>
        `${i === 0 ? 'M' : 'L'}${x(time).toFixed(1)} ${y(close).toFixed(1)}`,
    )
    .join(' ');
  const floor = CHART_PAD.top + height;
  const area = `${line} L${x(last[0]).toFixed(1)} ${String(floor)} L${x(first[0]).toFixed(1)} ${String(floor)} Z`;
  const direction = last[1] >= first[1] ? 'up' : 'down';
  const middle = first[0] + (last[0] - first[0]) / 2;
  return (
    <svg
      class={`price-chart ${direction}`}
      viewBox={`0 0 ${String(CHART_W)} ${String(CHART_H)}`}
      role="img"
      aria-label={`Price over the last 24 hours, from ${usd(first[1], chart)} to ${usd(last[1], chart)}, low ${usd(low, chart)}, high ${usd(high, chart)}`}
    >
      {ticks.map((value) => (
        <g key={value}>
          <line
            class="grid-line"
            x1={CHART_PAD.left}
            x2={CHART_PAD.left + width}
            y1={y(value)}
            y2={y(value)}
          />
          <text class="axis" x={CHART_W - 4} y={y(value) + 4} text-anchor="end">
            {tickLabel(value)}
          </text>
        </g>
      ))}
      <path class="area" d={area} />
      <path class="trace" d={line} />
      <circle class="end" cx={x(last[0])} cy={y(last[1])} r="4" />
      <text class="axis" x={CHART_PAD.left} y={CHART_H - 6}>
        {stamp(first[0])}
      </text>
      <text class="axis" x={x(middle)} y={CHART_H - 6} text-anchor="middle">
        {stamp(middle)}
      </text>
      <text
        class="axis"
        x={CHART_PAD.left + width}
        y={CHART_H - 6}
        text-anchor="end"
      >
        {stamp(last[0])}
      </text>
    </svg>
  );
}

function Pills(props: { readonly mirror: Mirror }) {
  const { dexId, graduated } = props.mirror.launchpad;
  return (
    <p class="chips">
      <span
        class="chip"
        title={
          dexId === null
            ? 'No launchpad was found for this token.'
            : `Launched on ${dexName(dexId)}`
        }
      >
        {dexId === null ? 'No launchpad' : dexName(dexId)}
      </span>
      {graduated !== null && (
        <span
          class={graduated ? 'chip good' : 'chip warn'}
          title={
            graduated
              ? `Left the launch curve${dexId === 'pump-fun' ? ' and now trades on PumpSwap' : ''}.`
              : 'Still on the launch curve.'
          }
        >
          {graduated ? 'Graduated' : 'Not graduated'}
        </span>
      )}
    </p>
  );
}

/** Pool figures sit in the Market group, token figures in the Token group. */
const MARKET_IDS = [
  'fdv_usd',
  'liquidity_usd',
  'volume_24h_usd',
  'buys_24h',
  'sells_24h',
  'unique_traders_24h',
];

/** GeckoTerminal does not publish its score bands, so these are ours. */
const trustBand = (
  score: number,
): readonly [string, 'good' | 'warn' | 'bad'] =>
  score >= 70
    ? ['High', 'good']
    : score >= 40
      ? ['Medium', 'warn']
      : ['Low', 'bad'];

function Cell({ figure }: { readonly figure: Figure }) {
  const [band, tone] = trustBand(figure.value);
  return (
    <div
      class="cell"
      data-figure={figure.id}
      title={`Source: ${sourceTitle(figure.source)}`}
    >
      <dt
        class={HINTS[figure.id] ? 'hint' : undefined}
        title={HINTS[figure.id]}
      >
        {KNOWN_LABELS[figure.id] ?? figure.label}
      </dt>
      <dd>
        {figure.id === 'gt_score' ? (
          <>
            <span class="num">
              {Math.round(figure.value)}
              <span class="muted"> / 100</span>
            </span>
            <span class={`flag ${tone}`}>{band}</span>
          </>
        ) : (
          <FigureValue figure={figure} mark={false} />
        )}
        {figure.id === 'top10_holder_share_pct' &&
          figure.value > HIGH_TOP10_PCT && (
            <span class="flag bad" title={HIGH_RULE}>
              High
            </span>
          )}
      </dd>
    </div>
  );
}

function Group(props: {
  readonly title: string;
  readonly figures: readonly Figure[];
  readonly skipped: readonly string[];
}) {
  const { title, figures, skipped } = props;
  if (figures.length === 0 && skipped.length === 0) return null;
  return (
    <>
      <h3>{title}</h3>
      <dl class="grid">
        {figures.map((figure) => (
          <Cell key={figure.id} figure={figure} />
        ))}
        {skipped.map((id) => (
          <div class="cell skipped" key={id}>
            <dt>{KNOWN_LABELS[id] ?? id.replaceAll('_', ' ')}</dt>
            <dd>not available from CoinGecko</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

export function MirrorView(props: {
  readonly mirror: Mirror;
  readonly onRefresh?: () => void;
}) {
  const { mirror, onRefresh } = props;
  const title = mirror.name ?? mirror.symbol ?? 'Unnamed token';
  const byId = new Map(mirror.figures.map((f) => [f.id, f]));
  const price = byId.get('price_usd');
  const change = byId.get('price_change_24h_pct');
  const rest = mirror.figures.filter((f) => !HEADLINE.includes(f.id));
  const skipped = mirror.skipped.filter((id) => !HEADLINE.includes(id));
  const chart = mirror.chart ?? null;
  const oldest = [
    ...mirror.figures.map((f) => f.source.fetchedAt),
    ...(chart ? [chart.source.fetchedAt] : []),
  ].sort()[0];
  const headline = HEADLINE.map((id) => byId.get(id)).filter(
    (f): f is Figure => f !== undefined,
  );
  return (
    <section class="token-top" aria-labelledby="mirror-h">
      <div class="token">
        {mirror.image !== null && (
          <img src={mirror.image} alt="" width="56" height="56" />
        )}
        <div class="who">
          <h2 id="mirror-h">
            {title}
            {mirror.symbol !== null &&
              mirror.name !== null &&
              mirror.symbol !== mirror.name && (
                <span class="sym">{mirror.symbol.toUpperCase()}</span>
              )}
          </h2>
          <Pills mirror={mirror} />
        </div>
        {oldest !== undefined && (
          <p
            class="fresh muted"
            title="CoinGecko answers are kept for up to 10 minutes."
          >
            Updated {formatFetched(oldest)}
            {onRefresh && (
              <button type="button" class="ghost" onClick={onRefresh}>
                Refresh
              </button>
            )}
          </p>
        )}
      </div>
      <div class="quote">
        <div class="card price-card">
          {price !== undefined ? (
            <p class="price-line" data-figure={price.id}>
              <span class="price">{formatFigure(price)}</span>
              {change !== undefined && (
                <span class="change-24h">
                  <FigureValue figure={change} change mark={false} />
                  <span class="muted period">24h</span>
                </span>
              )}
            </p>
          ) : (
            <p class="muted">Price not available from CoinGecko</p>
          )}
          {chart !== null && <PriceChart chart={chart} />}
          <p class="muted caption source-row">
            {chart !== null && (
              <span>15-minute closes from the main pool, times in UTC.</span>
            )}
            <SourcesMark
              line
              ariaLabel={`Sources of ${price?.label ?? 'the price'}`}
              entries={[
                ...headline.map((f) => ({ label: f.label, source: f.source })),
                ...(chart
                  ? [{ label: 'Price chart', source: chart.source }]
                  : []),
              ]}
            />
          </p>
        </div>
        <div class="card info-card">
          <Group
            title="Market"
            figures={rest.filter((f) => MARKET_IDS.includes(f.id))}
            skipped={skipped.filter((id) => MARKET_IDS.includes(id))}
          />
          <Group
            title="Token"
            figures={rest.filter((f) => !MARKET_IDS.includes(f.id))}
            skipped={skipped.filter((id) => !MARKET_IDS.includes(id))}
          />
          <p class="muted caption source-row">
            <SourcesMark
              line
              ariaLabel="Sources of the market figures"
              entries={rest.map((f) => ({ label: f.label, source: f.source }))}
            />
          </p>
        </div>
      </div>
    </section>
  );
}

export function NoPeers() {
  return (
    <p class="muted card">
      No peer rank: no launchpad was detected for this token, so there is no
      launch group to compare it with.
    </p>
  );
}

const STRIP_W = 320;
const STRIP_EDGE = 3;

/** One mark per ranked pool, worst at the left and best at the right, with ours picked out. */
function PoolStrip({ rank }: { readonly rank: Figure }) {
  const { outOf } = rank;
  if (outOf === undefined) return null;
  const at = (position: number) =>
    outOf > 1
      ? STRIP_EDGE + (position / (outOf - 1)) * (STRIP_W - 2 * STRIP_EDGE)
      : STRIP_W / 2;
  return (
    <svg
      class="strip"
      viewBox={`0 0 ${String(STRIP_W)} 20`}
      role="img"
      aria-label={`${rank.label}: rank ${String(rank.value)} of ${String(outOf)}`}
    >
      {Array.from({ length: outOf }, (_, i) => outOf - 1 - i).map((position) =>
        outOf - position === rank.value ? null : (
          <rect
            key={position}
            class="pool"
            x={at(position) - 0.75}
            y="5"
            width="1.5"
            height="10"
          />
        ),
      )}
      <rect
        class="ours"
        x={at(outOf - rank.value) - 2}
        y="0"
        width="4"
        height="20"
        rx="2"
      />
    </svg>
  );
}

export function CohortView({ cohort }: { readonly cohort: CohortResult }) {
  const { peers } = cohort;
  const field = cohort.ranks[0]?.outOf;
  const weakest = weakestRank(cohort.ranks);
  const hasIdle = cohort.ranks.some((rank) => {
    const median = cohort.medians[rank.id];
    return median !== undefined && isIdleMedian(median);
  });
  return (
    <section class="card" aria-labelledby="cohort-h">
      <h2 id="cohort-h">Against its peers</h2>
      <p>Ranked against {brand(peers.label)}.</p>
      <p class="muted">
        {field !== undefined &&
          `Ranks are out of ${String(field)} pools, ours included. `}
        Pools created {formatWindow(cohort.window.from, cohort.window.to)}. The
        window is the widest whose pools could all be read, up to 12 hours
        either side.
      </p>
      {cohort.status === 'too_small' ? (
        <p class="notice">
          Too few peers to rank this token fairly or give a peer median, so
          neither is shown.
        </p>
      ) : (
        <>
          <table class="bars">
            <thead>
              <tr>
                <th scope="col">Metric</th>
                <th scope="col">Ours</th>
                <th scope="col">Peer median</th>
                <th scope="col">Rank</th>
                <th scope="col">
                  {field === undefined
                    ? 'Position among the pools'
                    : `Where ours sits among ${String(field)} pools`}
                  <span class="scale" aria-hidden="true">
                    <span>Lowest</span>
                    <span>Best</span>
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {cohort.ranks.map((rank) => {
                const median = cohort.medians[rank.id];
                const own = cohort.owns?.[rank.id];
                return (
                  <tr key={rank.id}>
                    <th
                      scope="row"
                      title={`Source: ${sourceTitle(rank.source)}`}
                    >
                      {rank.label}
                    </th>
                    <td data-label="Ours">
                      {own !== undefined && (
                        <FigureValue
                          figure={own}
                          change={own.unit === '%'}
                          mark={false}
                        />
                      )}
                    </td>
                    <td data-label="Peer median">
                      {median !== undefined && (
                        <FigureValue
                          figure={median}
                          change={median.unit === '%'}
                          mark={false}
                        />
                      )}
                    </td>
                    <td>
                      <span
                        class={rank === weakest ? 'badge weakest' : 'badge'}
                        aria-label={`Rank ${String(rank.value)}${rank.outOf === undefined ? '' : ` of ${String(rank.outOf)}`}`}
                      >
                        <strong>#{rank.value}</strong>
                      </span>
                      {rank === weakest && (
                        <span class="weak-tag">Weakest</span>
                      )}
                    </td>
                    <td>
                      <PoolStrip rank={rank} />
                      <span class="scale phone-scale" aria-hidden="true">
                        <span>Lowest</span>
                        <span>Best</span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p class="muted caption source-row">
            <span>{hasIdle ? `Peer median 0: ${IDLE_PEERS}.` : ''}</span>
            <SourcesMark
              line
              ariaLabel="Sources of the peer comparison"
              entries={[
                { label: peers.label, source: peers.source },
                ...cohort.ranks.flatMap((rank) =>
                  [rank, cohort.owns?.[rank.id], cohort.medians[rank.id]]
                    .filter((f): f is Figure => f !== undefined)
                    .map((f) => ({ label: f.label, source: f.source })),
                ),
              ]}
            />
          </p>
        </>
      )}
    </section>
  );
}
