import type { EvidenceLedger, Figure } from './evidence';
import {
  IDLE_PEERS,
  formatUtc,
  isIdleMedian,
  windowPhrase,
} from './cohort-wording';
import { dexName, formatFigure } from './format';
import { MIN_LIVE_VOLUME_USD } from './rank';

const LIVE_FLOOR = `at least $${MIN_LIVE_VOLUME_USD.toLocaleString('en-US')}`;

export interface DraftInput {
  /** Token name or symbol as the community knows it. */
  readonly name: string;
  readonly launchpad?: string;
  /** The mirror figures, at least one. Only the first three are used per group. */
  readonly mirror: readonly Figure[];
  readonly cohort: readonly Figure[];
  /** Peer median per rank, keyed by the rank figure id. */
  readonly medians?: Readonly<Record<string, Figure>>;
  /** Our own value per rank, keyed by the rank figure id, stated beside the peer median. */
  readonly owns?: Readonly<Record<string, Figure>>;
  /** The peers that traded in the last day, and the window they launched in. A zero count leaves ranking out. */
  readonly peers?: Figure;
  readonly window?: { readonly from: string; readonly to: string };
  readonly alerts: readonly Figure[];
  /** Top 10 holder share, always stated when known. */
  readonly concentration?: Figure;
  /** Who the figures come from, named in the closing line and footnotes. Defaults to CoinGecko. */
  readonly provider?: string;
}

export interface Draft {
  readonly title: string;
  readonly provider: string;
  /** Lines holding {fig:id} tokens, never raw numbers. */
  readonly lines: readonly string[];
  /** Strings whose digits are not claims, such as the token name and labels. */
  readonly literals: readonly string[];
}

export interface RenderedDraft {
  readonly title: string;
  readonly lines: readonly string[];
  /** One line naming the provider and the fetch time of every figure. */
  readonly summary: string;
  /** One line per figure with its value and fetch time, then the source pages. */
  readonly footnotes: readonly string[];
  /** Title and lines only, the part that gets number-verified. */
  readonly body: string;
  /** Body, summary and footnotes, ready to post. */
  readonly text: string;
}

/** {fig:id} prints the figure. {src:id} prints nothing but lists the figure as a source, for a claim whose value is already stated. */
const TOKEN = /\{(fig|src):([A-Za-z0-9_.-]+)\}/g;
const MAX_PER_GROUP = 3;

export function tokenIds(text: string): string[] {
  return [...text.matchAll(TOKEN)].flatMap((m) => (m[2] ? [m[2]] : []));
}

function token(f: Figure): string {
  if (!/^[A-Za-z0-9_.-]+$/.test(f.id)) {
    throw new Error(`Figure id ${f.id} cannot be used in a token`);
  }
  return `{fig:${f.id}}`;
}

function group(prefix: string, figures: readonly Figure[]): string[] {
  if (figures.length === 0) return [];
  const items = figures
    .slice(0, MAX_PER_GROUP)
    .map((f, i) => `${i === 0 ? f.label : sentenceCase(f.label)} ${token(f)}`);
  return [`${prefix} ${items.join(', ')}.`];
}

const lowerFirst = (text: string): string =>
  text.charAt(0).toLowerCase() + text.slice(1);

/** A label in mid-sentence loses its capital, but an acronym like FDV keeps it. */
const sentenceCase = (label: string): string =>
  /^[A-Z][a-z]/.test(label) ? lowerFirst(label) : label;

/** Lower position over field size is better. */
const standing = (f: Figure): number => f.value / (f.outOf ?? f.value);

const TOP_TENTH = 0.1;

/** The rank the page calls weakest: the lowest standing, first on a tie, never a #1, and none when it still sits in the top tenth. */
export function weakestRank(figures: readonly Figure[]): Figure | undefined {
  if (figures.length < 2) return undefined;
  const behind = figures.filter((f) => f.value !== 1);
  const weakest =
    behind.length === 0
      ? undefined
      : behind.reduce((a, b) => (standing(b) > standing(a) ? b : a));
  return weakest && standing(weakest) > TOP_TENTH ? weakest : undefined;
}

const TOP_HALF = 0.5;
const MAX_COMPARISONS = 2;

/** How far ahead of the peer median a rank is, so a tie in rank goes to the bigger gap. */
function lead(f: Figure, input: DraftInput): number {
  const own = input.owns?.[f.id]?.value ?? 0;
  const median = input.medians?.[f.id]?.value ?? 0;
  return median > 0 ? own / median : own > 0 ? Infinity : 0;
}

/** The ranks worth posting: top half of the field only, best first, the biggest lead first among equals. */
function strongest(input: DraftInput): Figure[] {
  return input.cohort
    .filter((f) => standing(f) <= TOP_HALF)
    .sort(
      (a, b) => standing(a) - standing(b) || lead(b, input) - lead(a, input),
    )
    .slice(0, MAX_COMPARISONS);
}

function comparison(
  f: Figure,
  input: DraftInput,
  peerName: string,
  first: boolean,
): string {
  const { window } = input;
  const basis = first
    ? `among ${peerName} pools${window ? ` launched ${windowPhrase(window.from, window.to)} ours` : ''} that traded ${LIVE_FLOOR} in the last day (our peers)`
    : 'among peers';
  const own = input.owns?.[f.id];
  const median = input.medians?.[f.id];
  const detail = !own
    ? ''
    : !median
      ? `: ${token(own)}`
      : isIdleMedian(median)
        ? `: ${token(own)}, while ${IDLE_PEERS}`
        : `: ${token(own)}, against a peer median of ${token(median)}`;
  return `We rank ${token(f)} for ${lowerFirst(f.label)} ${basis}${detail}.`;
}

function cohortLines(input: DraftInput, peerName: string): string[] {
  if (!input.peers || input.peers.value === 0) return [];
  return strongest(input).map((f, i) =>
    comparison(f, input, peerName, i === 0),
  );
}

export function draftFromTemplate(input: DraftInput): Draft {
  if (input.mirror.length === 0) {
    throw new Error('A draft needs at least one mirror figure');
  }
  const peers = dexName(input.launchpad ?? 'same-launchpad');
  const provider = input.provider ?? 'CoinGecko';
  const concentration = input.concentration ? [input.concentration] : [];
  const concentrationLine = concentration.map(
    (f) => `${f.label} ${token(f)}, not counting pool wallets.`,
  );
  const [first = '', ...rest] = group('Right now:', input.mirror);
  const lines = [
    [first, ...concentrationLine].join(' '),
    ...rest,
    ...cohortLines(input, peers),
    ...group('Watch:', input.alerts),
  ];
  const all = [
    ...input.mirror,
    ...concentration,
    ...input.cohort,
    ...input.alerts,
  ];
  return {
    title: `${input.name} community update`,
    provider,
    lines,
    literals: [
      input.name,
      peers,
      LIVE_FLOOR,
      ...all.flatMap((f) => [f.label, sentenceCase(f.label)]),
      ...input.cohort.map((f) => lowerFirst(f.label)),
    ],
  };
}

/** A change in percent always carries its sign. */
function shown(f: Figure): string {
  const text = formatFigure(f);
  return f.unit === '%' && /change/i.test(f.label) && f.value > 0
    ? `+${text}`
    : text;
}

const nameOf = (f: Figure): string =>
  f.unit === 'rank' ? `${f.label} rank` : f.label;

export function render(draft: Draft, ledger: EvidenceLedger): RenderedDraft {
  const order: Figure[] = [];
  const numbered = new Map<string, number>();
  // A value shown twice under different ids, from one source and label, is one claim, so it is footnoted once. Ranks differ by id.
  const keyOf = (f: Figure): string =>
    f.unit === 'rank'
      ? f.id
      : [
          f.unit,
          formatFigure(f),
          f.label.replace(/^Our /, '').toLowerCase(),
          f.source.endpoint,
          f.source.fetchedAt,
        ].join('|');
  const replace = (text: string): string =>
    text.replace(TOKEN, (_, kind: string, id: string) => {
      const figure = ledger.get(id);
      if (!figure) throw new Error(`No figure ${id} in the ledger`);
      const text = kind === 'fig' ? shown(figure) : '';
      // The peer count is the field size of every rank less our own place, so the rank footnotes source it.
      if (figure.unit === 'pools') return text;
      const key = keyOf(figure);
      if (!numbered.has(key)) numbered.set(key, order.push(figure));
      return text;
    });
  const title = replace(draft.title);
  const lines = draft.lines.map(replace);
  const pages = [...new Set(order.flatMap((f) => f.source.page ?? []))];
  const times = order.map((f) => f.source.fetchedAt).sort();
  const span = [
    ...new Set([times[0], times.at(-1)].map((t) => formatUtc(t ?? ''))),
  ];
  const summary = `All figures: ${draft.provider}, ${span.join(' to ')}`;
  const footnotes = [
    ...order.map(
      (f) =>
        `${nameOf(f)} ${shown(f)}, ${draft.provider}, ${formatUtc(f.source.fetchedAt)}`,
    ),
    ...(pages.length > 0 ? [`Sources: ${pages.join(' ')}`] : []),
  ];
  const body = [title, ...lines].join('\n');
  return {
    title,
    lines,
    summary,
    footnotes,
    body,
    text: [body, summary, ...footnotes].join('\n'),
  };
}
