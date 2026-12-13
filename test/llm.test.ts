import { describe, expect, it, vi } from 'vitest';
import { draftFromTemplate } from '../src/shared/draft';
import { figureValues } from '../src/shared/reword';
import { MODELS, rewriteDraft } from '../src/web/llm';
import {
  change,
  fixtureLedger,
  holderCount,
  liquidity,
  reworded,
  top10,
} from './helpers';

const draft = draftFromTemplate({
  name: 'Sailor',
  mirror: [liquidity, holderCount],
  cohort: [top10, change],
  alerts: [change],
});
const ledger = fixtureLedger();

function anthropicReply(text: string) {
  return vi.fn(() =>
    Promise.resolve(
      Response.json({
        content: [{ type: 'text', text }],
        stop_reason: 'end_turn',
      }),
    ),
  );
}

const request = (fetchFn: ReturnType<typeof vi.fn>) => ({
  provider: 'anthropic' as const,
  apiKey: 'k',
  draft,
  ledger,
  fetchFn: fetchFn as unknown as typeof fetch,
});

const opening = 'Sailor is steady. Liquidity sits at {fig:liquidity_usd}.';
const withOpening = (line: string) =>
  [line, ...reworded(draft.lines)].join('\n');
const good = withOpening(opening);

describe('rewriteDraft', () => {
  it('sends the model the value behind each figure', async () => {
    const fetchFn = anthropicReply(good);
    await rewriteDraft(request(fetchFn));
    const sent = JSON.parse(
      (fetchFn.mock.calls[0] as unknown as [string, { body: string }])[1].body,
    ) as { system: string };
    for (const [id, shown] of Object.entries(figureValues(draft, ledger)))
      expect(sent.system).toContain(`${id} = ${shown}`);
  });

  it('still rejects an opening that writes a raw number', async () => {
    const result = await rewriteDraft(
      request(anthropicReply(withOpening('Sailor has 900 holders.'))),
    );
    expect(result.source).toBe('template');
  });

  it('falls back when a line after the opening is dropped', async () => {
    const result = await rewriteDraft(
      request(
        anthropicReply(good.replace(`${reworded(draft.lines)[0] ?? ''}\n`, '')),
      ),
    );
    expect(result.source).toBe('template');
    if (result.source === 'template') {
      expect(result.reason).toContain('every figure kept');
    }
  });

  it('reads the text block after a thinking block', async () => {
    const fetchFn = vi.fn(() =>
      Promise.resolve(
        Response.json({
          content: [
            { type: 'thinking', thinking: '' },
            { type: 'text', text: good },
          ],
          stop_reason: 'end_turn',
        }),
      ),
    );
    expect((await rewriteDraft(request(fetchFn))).source).toBe('llm');
  });

  it('falls back when the reply was cut off', async () => {
    const fetchFn = vi.fn(() =>
      Promise.resolve(
        Response.json({
          content: [{ type: 'text', text: good }],
          stop_reason: 'max_tokens',
        }),
      ),
    );
    expect((await rewriteDraft(request(fetchFn))).source).toBe('template');
  });

  it('does not ask OpenAI for the retired gpt-5-mini', () => {
    expect(MODELS.openai).toBe('gpt-6.1-terra');
  });

  it.each([
    ['a scale word', 'Holders: {fig:holders}, that is 41 thousand holders.'],
    ['a spelled number', 'Holders: {fig:holders}, up nine hundred percent.'],
    ['a fullwidth digit', 'Holders: {fig:holders}, a ９００% surge.'],
    ['a doubled word', 'Holders: {fig:holders} and holders doubled.'],
    [
      'an inverted bare number',
      'Holders: {fig:holders}, price fell 31.5% in a day.',
    ],
  ])('blocks %s that no token backs', async (_name, line) => {
    const result = await rewriteDraft(
      request(anthropicReply(withOpening(line))),
    );
    expect(result.source).toBe('template');
    if (result.source === 'template') {
      expect(result.reason).toContain('outside the evidence');
    }
  });

  it('accepts a clean rewrite and calls Anthropic directly', async () => {
    const fetchFn = anthropicReply(good);
    const result = await rewriteDraft({
      provider: 'anthropic',
      apiKey: 'k',
      draft,
      ledger,
      fetchFn,
    });
    expect(result.source).toBe('llm');
    expect(result.rendered.lines[0]).toContain('Liquidity sits at $5.26k.');
    const [url, init] = fetchFn.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(init.headers).toMatchObject({
      'x-api-key': 'k',
      'anthropic-dangerous-direct-browser-access': 'true',
    });
    expect(JSON.parse(init.body as string)).toMatchObject({
      model: MODELS.anthropic,
    });
  });

  it('works through OpenAI chat completions', async () => {
    const fetchFn = vi.fn(() =>
      Promise.resolve(
        Response.json({ choices: [{ message: { content: good } }] }),
      ),
    );
    const result = await rewriteDraft({
      provider: 'openai',
      apiKey: 'k',
      draft,
      ledger,
      fetchFn,
    });
    expect(result.source).toBe('llm');
    const [url, init] = fetchFn.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(init.headers).toMatchObject({ authorization: 'Bearer k' });
  });

  it('falls back to the template and names a blocked invented number', async () => {
    const result = await rewriteDraft({
      provider: 'anthropic',
      apiKey: 'k',
      draft,
      ledger,
      fetchFn: anthropicReply(withOpening('A 900% surge.')),
    });
    expect(result.source).toBe('template');
    if (result.source === 'template') {
      expect(result.blocked.map((b) => b.text)).toEqual(['900']);
      expect(result.reason).toContain('900');
      expect(result.rendered.lines).toHaveLength(draft.lines.length);
    }
  });

  it('falls back when a token is dropped or the request fails', async () => {
    const dropped = await rewriteDraft({
      provider: 'anthropic',
      apiKey: 'k',
      draft,
      ledger,
      fetchFn: anthropicReply(
        good.replace(draft.lines[1] ?? '', 'Right now: many.'),
      ),
    });
    expect(dropped.source).toBe('template');
    const failed = await rewriteDraft({
      provider: 'openai',
      apiKey: 'k',
      draft,
      ledger,
      fetchFn: vi.fn(() =>
        Promise.resolve(new Response('no', { status: 401 })),
      ),
    });
    expect(failed).toMatchObject({
      source: 'template',
      reason: 'openai answered 401',
    });
  });
});
