import { describe, expect, it } from 'vitest';
import { getMirror } from '../src/web/api';
import worker from '../src/worker/index';
import { MISSING_KEY_MESSAGE } from '../src/worker/missing-key';

const MINT = 'D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump';
const call = (key: string, path: string) =>
  worker.fetch(new Request(`https://x.test${path}`), {
    CG_API_KEY: key,
  } as never);

describe('missing CoinGecko key', () => {
  it.each(['', '  '])('names CG_API_KEY for key %j', async (key) => {
    const response = await call(key, `/api/mirror?mint=${MINT}`);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: MISSING_KEY_MESSAGE });
    expect(MISSING_KEY_MESSAGE).toContain('CG_API_KEY');
    expect(MISSING_KEY_MESSAGE).toContain('.dev.vars');
  });

  it('guards the cohort and watch routes too', async () => {
    for (const path of ['/api/cohort?pool=x', '/api/watch?mint=x'])
      expect((await call('', path)).status).toBe(500);
  });

  it('leaves routes that need no key alone', async () => {
    expect((await call('', '/api/health')).status).toBe(200);
  });

  it('shows the page the message, not a network fault', async () => {
    const fetchFn = (() =>
      Promise.resolve(
        Response.json({ error: MISSING_KEY_MESSAGE }, { status: 500 }),
      )) as unknown as typeof fetch;
    await expect(getMirror(fetchFn, MINT)).rejects.toThrow(MISSING_KEY_MESSAGE);
    await expect(getMirror(fetchFn, MINT)).rejects.not.toThrow(/network/);
  });
});
