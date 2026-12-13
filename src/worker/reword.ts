import { tokenIds } from '../shared/draft';
import { STRICT_SYSTEM, isRewrite, systemWith } from '../shared/reword';
import type { Env } from './index';

export const REWORD_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
/** What the page shows as the author of a rewrite. */
export const REWORD_MODEL_NAME = 'Llama 3.3 70B';
// About 70 neurons a rewrite, so 100 a day stays well inside the 10,000 neuron free allocation.
export const REWORDS_PER_DAY = 100;
const KEEP_SECONDS = 7 * 24 * 3600;
const MAX_LINES = 12;
const MAX_LINE_LENGTH = 600;
const MAX_VALUE_LENGTH = 40;

export interface TextModel {
  run(model: string, input: unknown): Promise<unknown>;
}

const local = { day: '', n: 0 };

/** Clears the in-memory day count, for tests. */
export function resetLocalBudget(): void {
  local.day = '';
  local.n = 0;
}

type RewordEnv = Pick<Env, 'WATCH' | 'AI'>;

const error = (message: string, status: number): Response =>
  Response.json({ error: message }, { status });

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function linesOf(body: unknown): string[] | null {
  const lines =
    typeof body === 'object' && body !== null && 'lines' in body
      ? body.lines
      : undefined;
  return Array.isArray(lines) &&
    lines.length > 0 &&
    lines.length <= MAX_LINES &&
    lines.every((l) => typeof l === 'string' && l.length <= MAX_LINE_LENGTH)
    ? (lines as string[])
    : null;
}

function valuesOf(body: unknown, cited: string[]): Record<string, string> {
  const values =
    typeof body === 'object' && body !== null && 'values' in body
      ? body.values
      : undefined;
  if (typeof values !== 'object' || values === null) return {};
  return Object.fromEntries(
    Object.entries(values)
      .filter(
        (e): e is [string, string] =>
          cited.includes(e[0]) &&
          typeof e[1] === 'string' &&
          e[1].length <= MAX_VALUE_LENGTH,
      )
      .slice(0, MAX_LINES * 3),
  );
}

/** Returns the model's raw reply for the browser to check, cached by the hash of the prompt and the template text. */
export async function handleReword(
  request: Request,
  env: RewordEnv,
): Promise<Response> {
  const mime = request.headers.get('content-type')?.split(';')[0]?.trim();
  if (mime?.toLowerCase() !== 'application/json')
    return error('send JSON', 415);
  const body: unknown = await request.json().catch(() => null);
  const lines = linesOf(body);
  if (lines === null) return error('lines must be 1 to 12 short strings', 400);
  const text = lines.join('\n');
  if (tokenIds(text).length === 0) return error('not an update draft', 400);
  const strict =
    typeof body === 'object' &&
    body !== null &&
    'strict' in body &&
    body.strict === true;
  const system = strict
    ? STRICT_SYSTEM
    : systemWith(valuesOf(body, tokenIds(text)));
  const cacheKey = `reword:v4:${await sha256(`${system}\n${text}`)}`;
  // A strict retry follows a reply the browser rejected, so it never reads or writes the cache.
  const hit = strict ? null : await env.WATCH.get<string>(cacheKey, 'json');
  if (hit !== null)
    return Response.json({ reply: hit, model: REWORD_MODEL_NAME });
  const budgetKey = `reword-budget:${new Date().toISOString().slice(0, 10)}`;
  const stored = (await env.WATCH.get<number>(budgetKey, 'json')) ?? 0;
  // Counted in memory too, since KV refuses all but one write of a burst and a refused write never raises the stored count.
  const day = budgetKey;
  if (local.day !== day) {
    local.day = day;
    local.n = 0;
  }
  const spent = Math.max(stored, local.n);
  if (spent >= REWORDS_PER_DAY)
    return error('busy for today, so it shows the original draft', 429);
  local.n = spent + 1;
  let reply: unknown;
  try {
    const result = (await env.AI.run(REWORD_MODEL, {
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      max_tokens: 600,
    })) as { response?: unknown } | null;
    reply = result?.response;
  } catch {
    return error('not answering right now', 502);
  } finally {
    await env.WATCH.put(
      budgetKey,
      JSON.stringify(Math.max(local.n, spent + 1)),
      {
        expirationTtl: 2 * 24 * 3600,
      },
    ).catch(() => undefined);
  }
  if (typeof reply !== 'string' || reply.trim() === '')
    return error('not answering right now', 502);
  const got = reply
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  if (!isRewrite(lines, got)) return error('not answering right now', 502);
  if (!strict)
    await env.WATCH.put(cacheKey, JSON.stringify(reply), {
      expirationTtl: KEEP_SECONDS,
    }).catch(() => undefined);
  return Response.json({ reply, model: REWORD_MODEL_NAME });
}
