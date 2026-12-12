import type { EvidenceLedger, Figure } from './evidence';

export interface UnmatchedNumber {
  readonly text: string;
  readonly index: number;
}

const NUMBER =
  /(\$)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?:([kmb])(?![a-z]))?(%)?/gi;

/**
 * Numbers that are not claims and are never checked: ISO dates and
 * timestamps, [n] footnote markers, and counts of days, hours or weeks.
 */
const EXEMPT =
  /\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?|\[\d+\]|\b\d+[ -]?(?:days?|hours?|weeks?|d|h)\b/gi;

const LABEL_PARTS: readonly [RegExp, string][] = [
  [/24h/gi, '24[ -]?(?:hours?|h)'],
  [/top 10/gi, 'top[ -]?10'],
];

/**
 * Whole label phrases from the draft's own literals, in the spellings the
 * model may use ("24-hour price change" for "24h price change"). A bare
 * "24 hours" or "top 10" is never exempt, and neither is a phrase followed by
 * a figure.
 */
function labelRanges(
  text: string,
  literals: readonly string[],
): [number, number][] {
  const found: [number, number][] = [];
  for (const literal of literals) {
    if (!LABEL_PARTS.some(([from]) => new RegExp(from).test(literal))) continue;
    let source = literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const [from, to] of LABEL_PARTS) source = source.replace(from, to);
    found.push(
      ...ranges(text, new RegExp(`\\b${source}(?![%\\w]|[.,]\\d)`, 'gi')),
    );
  }
  return found;
}

const FIG_TOKEN = /\{(?:fig|src):[A-Za-z0-9_.-]+\}/g;
const DIGITS = /[\p{Nd}\p{No}]+/gu;
const NUMBER_WORDS =
  /\b(?:zero|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundreds?|thousands?|millions?|billions?|trillions?|dozens?|double[ds]?|triple[ds]?|half|halved|twice|thrice|quarters?|thirds?|fifths?|tenths?|\w+-?fold)\b/gi;

const MULTIPLIER: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9 };

function ranges(text: string, pattern: RegExp): [number, number][] {
  return [...text.matchAll(pattern)].map((m) => [
    m.index,
    m.index + m[0].length,
  ]);
}

function literalRanges(
  text: string,
  literals: readonly string[],
): [number, number][] {
  const found: [number, number][] = [];
  for (const literal of literals) {
    if (literal === '') continue;
    for (
      let at = text.indexOf(literal);
      at >= 0;
      at = text.indexOf(literal, at + 1)
    ) {
      found.push([at, at + literal.length]);
    }
  }
  return found;
}

function matches(
  figure: Figure,
  value: number,
  half: number,
  dollar: boolean,
  percent: boolean,
  decimals: string,
): boolean {
  if (dollar && figure.unit !== 'USD') return false;
  if (percent && figure.unit !== '%') return false;
  if (figure.unit === 'rank') {
    return (
      !dollar && !decimals && (figure.value === value || figure.outOf === value)
    );
  }
  return Math.abs(Math.abs(figure.value) - value) <= half * (1 + 1e-9);
}

/**
 * Numbers an LLM reply wrote itself. Every real figure arrives as a {fig:}
 * token, so any digit (any script), spelled number or "doubled" outside a
 * token, an exempt pattern or an allowed literal is unsourced. Dates, counts of days and [n] markers are not exempt here, since the template writes none.
 */
export function rawNumbers(
  text: string,
  allowed: readonly string[] = [],
): UnmatchedNumber[] {
  const stripped = text.replace(FIG_TOKEN, (t) => ' '.repeat(t.length));
  const skip = [
    ...literalRanges(stripped, allowed),
    ...labelRanges(stripped, allowed),
  ];
  return [...stripped.matchAll(DIGITS), ...stripped.matchAll(NUMBER_WORDS)]
    .filter((m) => !skip.some(([from, to]) => m.index >= from && m.index < to))
    .map((m) => ({ text: m[0], index: m.index }))
    .sort((a, b) => a.index - b.index);
}

/**
 * Every number in the text must equal a ledger figure after rounding the
 * figure to the digits the text wrote (so $1.2M matches 1,234,567 and 12%
 * matches 12.4). Sign is ignored. A $ needs a USD figure and a % a '%'
 * figure. A rank figure matches only a whole number, its position or its
 * field size. Numbers inside the exempt patterns or the allowed literals (for
 * example a token name) are skipped.
 */
export function verifyNumbers(
  text: string,
  ledger: EvidenceLedger,
  allowed: readonly string[] = [],
): UnmatchedNumber[] {
  const skip = [
    ...ranges(text, EXEMPT),
    ...labelRanges(text, allowed),
    ...literalRanges(text, allowed),
  ];
  const figures = ledger.all();
  const unmatched: UnmatchedNumber[] = [];
  for (const m of text.matchAll(NUMBER)) {
    if (skip.some(([from, to]) => m.index >= from && m.index < to)) continue;
    const [, dollar, whole = '', decimals = '', suffix, percent] = m;
    const scale = suffix ? (MULTIPLIER[suffix.toLowerCase()] ?? 1) : 1;
    const value =
      Number(`${whole.replaceAll(',', '')}.${decimals || '0'}`) * scale;
    const half = 0.5 * 10 ** -decimals.length * scale;
    const ok = figures.some((figure) =>
      matches(
        figure,
        value,
        half,
        dollar !== undefined,
        percent !== undefined,
        decimals,
      ),
    );
    if (!ok) unmatched.push({ text: m[0], index: m.index });
  }
  return unmatched;
}
