import { render, tokenIds, type Draft, type RenderedDraft } from './draft';
import type { EvidenceLedger } from './evidence';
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
  'You get a community update, one line per line. Replace only its first line with one or two plain sentences ' +
  'that say what the figures mean for a token holder, in a calm, factual tone. ' +
  'Use no hype words such as excited, thrilled or journey, and no advice to buy or sell. ' +
  'Use only numbers and ranks that already appear in the update, and keep any {fig:...} token exactly as written. ' +
  'Then copy every other line word for word, in the same order. Reply with the update only, no title.';

const MAX_OPENING_LINES = 2;

/** True when the reply is one or two new opening lines followed by every other draft line, unchanged. */
export function keepsTail(
  draftLines: readonly string[],
  replyLines: readonly string[],
): boolean {
  const tail = draftLines.slice(1);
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
  const lines = reply
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  if (!keepsTail(draft.lines, lines)) {
    return fallback(
      'The rewrite did not keep every line after the opening word for word.',
    );
  }
  const known = new Set(tokenIds(draft.lines.join('\n')));
  const extra = tokenIds(
    lines.slice(0, lines.length - draft.lines.length + 1).join('\n'),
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
