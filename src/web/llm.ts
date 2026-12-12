import {
  render,
  tokenIds,
  type Draft,
  type RenderedDraft,
} from '../shared/draft';
import type { EvidenceLedger } from '../shared/evidence';
import {
  rawNumbers,
  verifyNumbers,
  type UnmatchedNumber,
} from '../shared/verify-numbers';

export type Provider = 'anthropic' | 'openai';

/** The key comes from component state only: never stored, never sent to our Worker. */
export interface RewriteRequest {
  readonly provider: Provider;
  readonly apiKey: string;
  readonly draft: Draft;
  readonly ledger: EvidenceLedger;
  readonly fetchFn?: typeof fetch;
}

export type RewriteResult =
  | { readonly source: 'llm'; readonly rendered: RenderedDraft }
  | {
      readonly source: 'template';
      readonly rendered: RenderedDraft;
      readonly reason: string;
      readonly blocked: readonly UnmatchedNumber[];
    };

export const MODELS: Record<Provider, string> = {
  anthropic: 'claude-haiku-5-5',
  openai: 'gpt-6.1-terra',
};

const PINNED = /^(Concentration|Our weakest rank):/;

const SYSTEM =
  'Reword the community update the user gives you so it reads warmly and naturally. ' +
  'Keep every {fig:...} token exactly as written and keep each token name and label wording. ' +
  'Copy any line starting "Concentration:" or "Our weakest rank:" unchanged. ' +
  'Add no numbers of your own. Reply with the reworded lines only, one per line, 3 to 6 lines, no title.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function textFrom(provider: Provider, body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;
  if (provider === 'anthropic') {
    if (body['stop_reason'] !== 'end_turn' || !Array.isArray(body['content'])) {
      return undefined;
    }
    const parts = (body['content'] as unknown[]).flatMap((block) =>
      isRecord(block) &&
      block['type'] === 'text' &&
      typeof block['text'] === 'string'
        ? [block['text']]
        : [],
    );
    return parts.length > 0 ? parts.join('') : undefined;
  }
  const choice: unknown = Array.isArray(body['choices'])
    ? (body['choices'] as unknown[])[0]
    : undefined;
  const message = isRecord(choice) ? choice['message'] : undefined;
  return isRecord(message) && typeof message['content'] === 'string'
    ? message['content']
    : undefined;
}

async function ask(request: RewriteRequest, prompt: string): Promise<string> {
  const { provider, apiKey } = request;
  const fetchFn = request.fetchFn ?? fetch;
  const model = MODELS[provider];
  const [url, headers, body]: [string, Record<string, string>, unknown] =
    provider === 'anthropic'
      ? [
          'https://api.anthropic.com/v1/messages',
          {
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
            'anthropic-dangerous-direct-browser-access': 'true',
          },
          {
            model,
            max_tokens: 4096,
            output_config: { effort: 'low' },
            system: SYSTEM,
            messages: [{ role: 'user', content: prompt }],
          },
        ]
      : [
          'https://api.openai.com/v1/chat/completions',
          { authorization: `Bearer ${apiKey}` },
          {
            model,
            reasoning_effort: 'low',
            messages: [
              { role: 'system', content: SYSTEM },
              { role: 'user', content: prompt },
            ],
          },
        ];
  const response = await fetchFn(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`${provider} answered ${String(response.status)}`);
  }
  const text = textFrom(provider, await response.json());
  if (text === undefined) {
    throw new Error(`${provider} sent an unexpected reply`);
  }
  return text;
}

/** Rewrites the draft with the visitor's model. Any failure or unsourced number gives the template back. */
export async function rewriteDraft(
  request: RewriteRequest,
): Promise<RewriteResult> {
  const { draft, ledger } = request;
  const template = render(draft, ledger);
  const fallback = (
    reason: string,
    blocked: readonly UnmatchedNumber[] = [],
  ): RewriteResult => ({
    source: 'template',
    rendered: template,
    reason,
    blocked,
  });
  try {
    const reply = await ask(request, draft.lines.join('\n'));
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
    return { source: 'llm', rendered };
  } catch (error) {
    return fallback(
      error instanceof Error ? error.message : 'The rewrite failed.',
    );
  }
}
