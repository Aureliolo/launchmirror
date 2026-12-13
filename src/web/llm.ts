import type { Draft } from '../shared/draft';
import type { EvidenceLedger } from '../shared/evidence';
import {
  checkReply,
  figureValues,
  systemWith,
  templateResult,
  type RewriteResult,
} from '../shared/reword';

export type { RewriteResult };

export type Provider = 'anthropic' | 'openai';

/** The key comes from component state only: never stored, never sent to our Worker. */
export interface RewriteRequest {
  readonly provider: Provider;
  readonly apiKey: string;
  readonly draft: Draft;
  readonly ledger: EvidenceLedger;
  readonly fetchFn?: typeof fetch;
}

export const MODELS: Record<Provider, string> = {
  anthropic: 'claude-haiku-5-5',
  openai: 'gpt-6.1-terra',
};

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
  const { provider, apiKey, draft, ledger } = request;
  const system = systemWith(figureValues(draft, ledger));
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
            system,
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
              { role: 'system', content: system },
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
  try {
    const reply = await ask(request, draft.lines.join('\n'));
    return checkReply(draft, ledger, reply, 'your AI');
  } catch (error) {
    return templateResult(
      draft,
      ledger,
      error instanceof Error ? error.message : 'The rewrite failed.',
    );
  }
}

/** Rewrites the draft on the site's own Workers AI model, no key needed. The reply is checked here, never trusted. */
const NOT_ANSWERING =
  'It is not answering right now. Press Rewrite to try again.';
const CHANGED_FIGURE =
  'It changed a figure or left one out. Press Rewrite to try again.';

async function askSite(
  draft: Draft,
  ledger: EvidenceLedger,
  fetchFn: typeof fetch,
  strict: boolean,
): Promise<RewriteResult> {
  try {
    const response = await fetchFn('/api/reword', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        lines: draft.lines,
        values: figureValues(draft, ledger),
        ...(strict ? { strict: true } : {}),
      }),
    });
    const body = (await response.json().catch(() => null)) as {
      reply?: unknown;
      model?: unknown;
    } | null;
    if (
      !response.ok ||
      typeof body?.reply !== 'string' ||
      typeof body.model !== 'string'
    ) {
      return templateResult(draft, ledger, NOT_ANSWERING);
    }
    const checked = checkReply(draft, ledger, body.reply, body.model);
    return checked.source === 'llm'
      ? checked
      : { ...checked, reason: CHANGED_FIGURE };
  } catch {
    return templateResult(draft, ledger, NOT_ANSWERING);
  }
}

/** Asks the site's model, and once more with the stricter prompt when the first reply fails the check. */
export async function rewriteOnSite(
  draft: Draft,
  ledger: EvidenceLedger,
  fetchFn: typeof fetch,
): Promise<RewriteResult> {
  const first = await askSite(draft, ledger, fetchFn, false);
  return first.source === 'llm' ? first : askSite(draft, ledger, fetchFn, true);
}
