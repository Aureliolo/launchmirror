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
  'You get a community update, one line per line. Rewrite the whole update in new words, in a calm, factual tone for a token holder. ' +
  'Do not copy any line of it. Keep every fact, and add no claim that is not in the update. ' +
  'Use no hype words such as excited, thrilled or journey, and no advice to buy or sell. ' +
  'Every {fig:...} token in the update stands for a figure or a rank. Keep each one exactly as written, in a line that still says what it measures, so no figure or rank is lost, changed or made vaguer. ' +
  'You are also given the value behind each token, for your reading only. Never write those values yourself. ' +
  'Write no digits of your own, not even for a span of time: say "the last day", never "24 hours". ' +
  'Reply with the rewritten update only, one line per paragraph, no title.';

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

/** The second ask, after a reply that wrote numbers of its own. It carries no values, so the model has none to copy. */
export const STRICT_SYSTEM =
  'You get a community update, one line per line. Rewrite the whole update in new words, in a calm, factual tone for a token holder. ' +
  'Do not copy any line of it. Keep every fact, and add no claim that is not in the update. ' +
  'Every {fig:...} token stands for a figure or a rank. Copy each one exactly as written, and keep one in every line that has one. ' +
  'Your reply must hold no digit and no number word of your own. Never write 24, 24-hour, top 10, $ or a count. Say "daily" or "the last day" for a day, and "the largest holders" for the top 10. ' +
  'Reply with the rewritten update only, one line per paragraph, no title.';

const MAX_EXTRA_LINES = 2;

/** A model writes "the last 24 hours" however it is told not to. Only that window phrase is reworded: any other span is a claim and stays blocked. */
export function spanInWords(line: string): string {
  return line.replace(/\b(last|past) 24[ -]hours?\b/gi, '$1 day');
}

/**
 * Repairs the slips a small model makes with words the draft itself states: a
 * 24 hour window and the top 10. It never adds a
 * number: each fix swaps digits for words or for the draft's own phrase.
 */
export function repairSlips(line: string, draft: Draft): string {
  const states = (pattern: RegExp): boolean =>
    [...draft.literals, ...draft.lines].some((s) => pattern.test(s));
  let out = line;
  if (states(/24[ -]?h/i)) {
    out = out.replace(
      /\b24-hour(?= (?:volume|transactions?|trading|price|change|count|activity)\b)/gi,
      'daily',
    );
  }
  if (states(/top 10/i)) {
    out = out.replace(/\btop 10(?= (?:holders|wallets)\b)/gi, 'largest');
  }
  return out;
}

const squash = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}{}:._-]+/gu, ' ')
    .trim();

/** True when any draft line comes back word for word, wherever it sits in the reply. */
const copiesDraftLine = (
  draftLines: readonly string[],
  replyLines: readonly string[],
): boolean => {
  const reply = new Set(replyLines.map(squash));
  return draftLines.some((l) => squash(l) !== '' && reply.has(squash(l)));
};

/** True when the reply is the whole draft in new words, short of a few extra lines, and keeps every figure token. */
export function isRewrite(
  draftLines: readonly string[],
  replyLines: readonly string[],
): boolean {
  if (
    replyLines.length === 0 ||
    replyLines.length > draftLines.length + MAX_EXTRA_LINES ||
    copiesDraftLine(draftLines, replyLines)
  )
    return false;
  const kept = new Set(tokenIds(replyLines.join('\n')));
  return tokenIds(draftLines.join('\n')).every((id) => kept.has(id));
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

/** Accepts a model reply only if it rewrites the whole draft, keeps every figure and writes no number of its own. */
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
  const lines = got.map((l) => repairSlips(spanInWords(l), draft));
  if (!isRewrite(draft.lines, lines)) {
    return fallback(
      'The rewrite did not put the whole draft in new words with every figure kept.',
    );
  }
  const known = new Set(tokenIds(draft.lines.join('\n')));
  const extra = tokenIds(lines.join('\n')).filter((id) => !known.has(id));
  if (extra.length > 0) {
    return fallback(
      `The rewrite cites figures the update does not show: ${extra.join(', ')}.`,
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
