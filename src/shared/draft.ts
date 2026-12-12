import type { EvidenceLedger, Figure } from './evidence';
import {
  IDLE_PEERS,
  formatUtc,
  isIdleMedian,
  windowPhrase,
} from './cohort-wording';
import { dexName, formatFigure } from './format';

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
  /** The peers that traded in the last day, and the window they launched in, named once in the cohort line. */
  readonly peers?: Figure;
  /** Every peer launched in the window, idle ones included. */
  readonly launched?: Figure;
  readonly window?: { readonly from: string; readonly to: string };
  /** The peer read stopped before it reached our pool, so the cause of no rank is the read, not thin trading. */
  readonly incomplete?: boolean;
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
    .map((f) => `${f.label} ${token(f)}`);
  return [`${prefix} ${items.join(', ')}.`];
}

const lowerFirst = (text: string): string =>
  text.charAt(0).toLowerCase() + text.slice(1);

const upperFirst = (text: string): string =>
  text.charAt(0).toUpperCase() + text.slice(1);

const source = (f: Figure): string => token(f).replace('fig:', 'src:');

const sentence = (text: string): string => `${upperFirst(text)}.`;

/** Lower position over field size is better. */
const standing = (f: Figure): number => f.value / (f.outOf ?? f.value);

const TOP_TENTH = 0.1;

/** The rank the draft calls weakest: the lowest standing, first on a tie, never a #1, and none when it still sits in the top tenth. */
export function weakestRank(figures: readonly Figure[]): Figure | undefined {
  if (figures.length < 2) return undefined;
  const behind = figures.filter((f) => f.value !== 1);
  const weakest =
    behind.length === 0
      ? undefined
      : behind.reduce((a, b) => (standing(b) > standing(a) ? b : a));
  return weakest && standing(weakest) > TOP_TENTH ? weakest : undefined;
}

/** Best first. */
function byStanding(figures: readonly Figure[]): Figure[] {
  return [...figures].sort((a, b) => standing(a) - standing(b));
}

function rankItem(
  f: Figure,
  median: Figure | undefined,
  own: Figure | undefined,
): string {
  const idle = median !== undefined && isIdleMedian(median);
  const ours = own ? `${token(own)} vs ` : '';
  const against = !median
    ? ''
    : idle
      ? ` (${own ? `ours ${token(own)}, ` : ''}${IDLE_PEERS})`
      : ` (${ours}peer median ${token(median)})`;
  return `our ${lowerFirst(f.label)} ranks ${token(f)}${against}`;
}

/** "24h volume, 24h transactions and liquidity", the first label carrying no marker of its own because its figure does. */
function listed(items: readonly string[]): string {
  const last = items.at(-1);
  return items.length < 2 || last === undefined
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${last}`;
}

/** Medians of the ranks we lead, which are not idle, stated once beside our own value when we have it. */
function medianSentence(
  input: DraftInput,
  firsts: readonly Figure[],
): string[] {
  const items = firsts.flatMap((f) => {
    const median = input.medians?.[f.id];
    if (!median || isIdleMedian(median)) return [];
    const own = input.owns?.[f.id];
    return [
      `${lowerFirst(f.label)} ${own ? `${token(own)} vs ` : ''}${token(median)}`,
    ];
  });
  if (items.length === 0) return [];
  const ours = firsts.some((f) => input.owns?.[f.id]);
  return [
    sentence(
      `${ours ? 'Ours against the peer median' : 'Peer median'}: ${items.join(', ')}`,
    ),
  ];
}

function cohortLines(
  input: DraftInput,
  peerName: string,
  firsts: readonly Figure[],
  middle: readonly Figure[],
  weakest: Figure | undefined,
): string[] {
  const { peers, launched, window } = input;
  if (firsts.length + middle.length === 0 && weakest === undefined) {
    if (input.incomplete && window)
      return [
        `The list of ${peerName} pools launched ${windowPhrase(window.from, window.to)} ours was too long to read to the end, so we claim no rank.`,
      ];
    return peers && launched && window
      ? [
          `Only {fig:${peers.id}} of the {fig:${launched.id}} ${peerName} pools launched ${windowPhrase(window.from, window.to)} ours traded in the last day, so we claim no rank.`,
        ]
      : [];
  }
  const lead =
    peers && window
      ? `Against {fig:${peers.id}} other ${peerName} pools that traded in the last day${launched ? `, out of {fig:${launched.id}} launched ${windowPhrase(window.from, window.to)} ours` : ` and launched ${windowPhrase(window.from, window.to)} ours`}`
      : `Against other ${peerName} pools`;
  const [head, ...others] = firsts;
  const lead1 = head
    ? `${lead}, we are ${token(head)} for ${listed([
        lowerFirst(head.label),
        ...others.map((f) => `${lowerFirst(f.label)}${source(f)}`),
      ])}.`
    : `${lead}.`;
  const idle = firsts.some((f) => {
    const median = input.medians?.[f.id];
    return median !== undefined && isIdleMedian(median);
  });
  return [
    [
      lead1,
      ...medianSentence(input, firsts),
      ...(idle ? [sentence(IDLE_PEERS)] : []),
    ].join(' '),
    ...(middle.length > 0
      ? [
          middle
            .slice(0, MAX_PER_GROUP)
            .map((f) =>
              sentence(rankItem(f, input.medians?.[f.id], input.owns?.[f.id])),
            )
            .join(' '),
        ]
      : []),
    ...(weakest
      ? [
          `Our weakest rank: ${rankItem(weakest, input.medians?.[weakest.id], input.owns?.[weakest.id])}.`,
        ]
      : []),
  ];
}

export function draftFromTemplate(input: DraftInput): Draft {
  if (input.mirror.length === 0) {
    throw new Error('A draft needs at least one mirror figure');
  }
  const peers = dexName(input.launchpad ?? 'same-launchpad');
  const provider = input.provider ?? 'CoinGecko';
  const concentration = input.concentration ? [input.concentration] : [];
  const concentrationLine = concentration.map(
    (f) => `Concentration: ${f.label} ${token(f)}, not counting pool wallets.`,
  );
  const sorted = byStanding(input.cohort);
  const firsts = sorted.filter((f) => f.value === 1);
  const weakest = weakestRank(input.cohort);
  const middle = sorted.filter((f) => f.value !== 1 && f !== weakest);
  const lines = [
    `${input.name} update: here is how traders see us right now.`,
    ...group('Right now:', input.mirror),
    ...concentrationLine,
    ...cohortLines(input, peers, firsts, middle, weakest),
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
      ...all.map((f) => f.label),
      ...input.cohort.map((f) => lowerFirst(f.label)),
    ],
  };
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
      const shown = kind === 'fig' ? formatFigure(figure) : '';
      // The peer count is the field size of every rank less our own place, so the rank footnotes source it.
      if (figure.unit === 'pools') return shown;
      const key = keyOf(figure);
      if (!numbered.has(key)) numbered.set(key, order.push(figure));
      return shown;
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
        `${nameOf(f)} ${formatFigure(f)}, ${draft.provider}, ${formatUtc(f.source.fetchedAt)}`,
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
