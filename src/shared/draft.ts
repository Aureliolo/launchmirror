import type { EvidenceLedger, Figure } from './evidence';
import { formatFigure } from './format';

export interface DraftInput {
  /** Token name or symbol as the community knows it. */
  readonly name: string;
  readonly launchpad?: string;
  /** The mirror figures, at least one. Only the first three are used per group. */
  readonly mirror: readonly Figure[];
  readonly cohort: readonly Figure[];
  readonly alerts: readonly Figure[];
}

export interface Draft {
  readonly title: string;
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

export function draftFromTemplate(input: DraftInput): Draft {
  if (input.mirror.length === 0) {
    throw new Error('A draft needs at least one mirror figure');
  }
  const peers = input.launchpad ?? 'same-launchpad';
  const lines = [
    `${input.name} update: here is how traders see us on CoinGecko.`,
    ...group('Right now:', input.mirror),
    ...group(`Against ${peers} peers:`, input.cohort),
    ...group('Watch:', input.alerts),
    'Every number links to its CoinGecko source below.',
  ];
  const all = [...input.mirror, ...input.cohort, ...input.alerts];
  return {
    title: `${input.name} community update`,
    lines,
    literals: [input.name, peers, ...all.map((f) => f.label)],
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
      return `${formatFigure(figure)} [${String(at + 1)}]`;
    });
  const title = replace(draft.title);
  const lines = draft.lines.map(replace);
  const footnotes = order.map(
    (f, i) =>
      `[${String(i + 1)}] ${f.label}: ${f.source.endpoint}, fetched ${f.source.fetchedAt}`,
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
