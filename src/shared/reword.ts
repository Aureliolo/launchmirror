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

const PINNED = /^(Concentration|Our weakest rank):/;

export const SYSTEM =
  'Reword the community update the user gives you in a plain, factual tone. ' +
  'Use no hype words such as excited, thrilled or journey. ' +
  'Keep every {fig:...} token exactly as written and keep each token name and label wording. ' +
  'Keep the peer definition word for word: the start of the line beginning "Against", up to its colon. ' +
  'Copy any line starting "Concentration:" or "Our weakest rank:" unchanged. ' +
  'Add no numbers of your own. Reply with the reworded lines only, one per line, 3 to 6 lines, no title.';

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

/** Accepts a model reply only if it keeps every figure token and writes no number of its own. */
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
  if (lines.length < 3 || lines.length > 6) {
    return fallback('The rewrite did not have 3 to 6 lines.');
  }
  const pinned = draft.lines.filter((l) => PINNED.test(l));
  if (!pinned.every((l) => lines.includes(l))) {
    return fallback(
      'The rewrite changed the concentration or weakest rank line.',
    );
  }
  const kept = new Set(tokenIds(lines.join('\n')));
  if (!tokenIds(draft.lines.join('\n')).every((id) => kept.has(id))) {
    return fallback('The rewrite dropped a figure token.');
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
