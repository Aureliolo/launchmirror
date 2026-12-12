import type { EvidenceLedger, Figure } from './evidence';
import { formatUtc, windowPhrase } from './cohort-wording';
import { formatFigure } from './format';

export interface DraftInput {
  /** Token name or symbol as the community knows it. */
  readonly name: string;
  readonly launchpad?: string;
  /** The mirror figures, at least one. Only the first three are used per group. */
  readonly mirror: readonly Figure[];
  readonly cohort: readonly Figure[];
  /** The peer count and launch window, named once in the cohort line. */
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
  readonly footnotes: readonly string[];
  /** Title and lines only, the part that gets number-verified. */
  readonly body: string;
  /** Body plus footnotes, ready to post. */
  readonly text: string;
}

const TOKEN = /\{fig:([A-Za-z0-9_.-]+)\}/g;
const MAX_PER_GROUP = 3;

export function tokenIds(text: string): string[] {
  return [...text.matchAll(TOKEN)].flatMap((m) => (m[1] ? [m[1]] : []));
}

function group(prefix: string, figures: readonly Figure[]): string[] {
  if (figures.length === 0) return [];
  const items = figures.slice(0, MAX_PER_GROUP).map((f) => {
    if (!/^[A-Za-z0-9_.-]+$/.test(f.id)) {
      throw new Error(`Figure id ${f.id} cannot be used in a token`);
    }
    return `${f.label} {fig:${f.id}}`;
  });
  return [`${prefix} ${items.join(', ')}.`];
}

const lowerFirst = (text: string): string =>
  text.charAt(0).toLowerCase() + text.slice(1);

function cohortLine(input: DraftInput, peerName: string): string[] {
  if (input.cohort.length === 0) return [];
  const items = input.cohort.slice(0, MAX_PER_GROUP).map((f, i) => {
    if (!/^[A-Za-z0-9_.-]+$/.test(f.id)) {
      throw new Error(`Figure id ${f.id} cannot be used in a token`);
    }
    return `${i === 0 ? 'our ' : ''}${lowerFirst(f.label)} beats {fig:${f.id}}`;
  });
  const { peers, window } = input;
  const lead =
    peers && window
      ? `Against {fig:${peers.id}} ${peerName} pools launched ${windowPhrase(window.from, window.to)} ours:`
      : `Against ${peerName} peers:`;
  return [`${lead} ${items.join(', ')}.`];
}

function weakestLine(figures: readonly Figure[]): string[] {
  const weakest = figures.reduce<Figure | undefined>(
    (low, f) => (low === undefined || f.value < low.value ? f : low),
    undefined,
  );
  if (weakest === undefined) return [];
  const only = weakest.value < 50 ? 'only ' : '';
  return [
    `Our weakest rank: our ${lowerFirst(weakest.label)} beats ${only}{fig:${weakest.id}}.`,
  ];
}

export function draftFromTemplate(input: DraftInput): Draft {
  if (input.mirror.length === 0) {
    throw new Error('A draft needs at least one mirror figure');
  }
  const peers = input.launchpad ?? 'same-launchpad';
  const provider = input.provider ?? 'CoinGecko';
  const concentration = input.concentration ? [input.concentration] : [];
  const lines = [
    `${input.name} update: here is how traders see us right now.`,
    ...group('Right now:', input.mirror),
    ...group('Concentration:', concentration),
    ...cohortLine(input, peers),
    ...weakestLine(input.cohort),
    ...group('Watch:', input.alerts),
    `Every number links to its ${provider} source below.`,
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

export function render(draft: Draft, ledger: EvidenceLedger): RenderedDraft {
  const order: Figure[] = [];
  const replace = (text: string): string =>
    text.replace(TOKEN, (_, id: string) => {
      const figure = ledger.get(id);
      if (!figure) throw new Error(`No figure ${id} in the ledger`);
      let at = order.indexOf(figure);
      if (at < 0) at = order.push(figure) - 1;
      const shown =
        figure.unit === 'percentile'
          ? `${formatFigure(figure)} of peers`
          : formatFigure(figure);
      return `${shown} [${String(at + 1)}]`;
    });
  const title = replace(draft.title);
  const lines = draft.lines.map(replace);
  const footnotes = order.map(
    (f, i) =>
      `[${String(i + 1)}] ${f.label}, ${draft.provider} ${f.source.endpoint}, fetched ${formatUtc(f.source.fetchedAt)}`,
  );
  const body = [title, ...lines].join('\n');
  return {
    title,
    lines,
    footnotes,
    body,
    text: [body, ...footnotes].join('\n'),
  };
}
