import { render, tokenIds, type Draft, type RenderedDraft } from './draft';
import type { EvidenceLedger } from './evidence';
import { formatFigure } from './format';
import {
  rawNumbers,
  verifyNumbers,
  type UnmatchedNumber,
} from './verify-numbers';

export type RewriteResult =
  | {
      readonly source: 'llm';
      readonly rendered: RenderedDraft;
      readonly by: string;
    }
  | {
      readonly source: 'template';
      readonly rendered: RenderedDraft;
      readonly reason: string;
      readonly blocked: readonly UnmatchedNumber[];
    };

export const SYSTEM =
  'You get a community update, one line per line. Write one or two plain sentences to put above it ' +
  'that say what the figures mean for a token holder, in a calm, factual tone. ' +
  'Use no hype words such as excited, thrilled or journey, and no advice to buy or sell. ' +
  'You are also given the value behind each {fig:...} token, for your reading only. Use them to judge what the figures mean, for example whether the token leads or trails its peers. ' +
  'Say what that means in words such as leads, trails, ahead of or most peers. ' +
  'Do not repeat any figure the update already shows. ' +
  'Write no digits of your own, not even for a span of time: say "the last day", never "24 hours". ' +
  'If you use a number or rank, write it as a {fig:...} token exactly as written, never as digits. ' +
  'Then copy every line of the update word for word, in the same order. Reply with the update only, no title.';

/** The shown value of each figure the draft cites, keyed by figure id. */
export function figureValues(
  draft: Draft,
  ledger: EvidenceLedger,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const id of tokenIds(draft.lines.join('\n'))) {
    const figure = ledger.get(id);
    if (figure) values[id] = formatFigure(figure);
  }
  return values;
}

/** The system prompt with the read-only values appended. */
export function systemWith(values: Readonly<Record<string, string>>): string {
  const rows = Object.entries(values).map(([id, v]) => `${id} = ${v}`);
  return rows.length === 0
    ? SYSTEM
    : `${SYSTEM}\n\nValues, read only:\n${rows.join('\n')}`;
}

const MAX_OPENING_LINES = 2;

/** A model writes "the last 24 hours" however it is told not to. Only that window phrase is reworded: any other span is a claim and stays blocked. */
export function spanInWords(line: string): string {
  return line.replace(/\b(last|past) 24[ -]hours?\b/gi, '$1 day');
}

/** True when the reply is one or two new opening lines followed by every draft line, unchanged. */
export function keepsTail(
  draftLines: readonly string[],
  replyLines: readonly string[],
): boolean {
  const tail = draftLines;
  const extra = replyLines.length - tail.length;
  return (
    extra >= 1 &&
    extra <= MAX_OPENING_LINES &&
    tail.every((l, i) => replyLines[extra + i] === l)
  );
}

export function templateResult(
  draft: Draft,
  ledger: EvidenceLedger,
  reason: string,
  blocked: readonly UnmatchedNumber[] = [],
): RewriteResult {
  return {
    source: 'template',
    rendered: render(draft, ledger),
    reason,
    blocked,
  };
}

/** Accepts a model reply only if it changes just the opening and writes no number of its own. */
export function checkReply(
  draft: Draft,
  ledger: EvidenceLedger,
  reply: string,
  by: string,
): RewriteResult {
  const fallback = (reason: string, blocked?: readonly UnmatchedNumber[]) =>
    templateResult(draft, ledger, reason, blocked);
  const got = reply
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  const opening = got.length - draft.lines.length;
  const lines = got.map((l, i) => (i < opening ? spanInWords(l) : l));
  if (!keepsTail(draft.lines, lines)) {
    return fallback('The rewrite did not keep every draft line word for word.');
  }
  const known = new Set(tokenIds(draft.lines.join('\n')));
  const extra = tokenIds(
    lines.slice(0, lines.length - draft.lines.length).join('\n'),
  ).filter((id) => !known.has(id));
  if (extra.length > 0) {
    return fallback(
      `The opening cites figures the update does not show: ${extra.join(', ')}.`,
    );
  }
  const raw = rawNumbers(lines.join('\n'), draft.literals);
  if (raw.length > 0) {
    return fallback(
      `Numbers written outside the evidence: ${raw.map((b) => b.text).join(', ')}.`,
      raw,
    );
  }
  const rendered = render({ ...draft, lines }, ledger);
  const blocked = verifyNumbers(rendered.body, ledger, draft.literals);
  if (blocked.length > 0) {
    return fallback(
      `Blocked numbers not in the evidence: ${blocked.map((b) => b.text).join(', ')}.`,
      blocked,
    );
  }
  return { source: 'llm', rendered, by };
}
