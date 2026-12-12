// @vitest-environment happy-dom
import { act } from 'preact/test-utils';
import { render } from 'preact';
import { expect, it, vi } from 'vitest';
import type { Mirror } from '../../src/web/api';
import { CompareView } from '../../src/web/compare-view';

it('asks for no peers on a token without a launchpad', async () => {
  const mirror = {
    mint: 'M',
    name: 'X',
    symbol: 'X',
    image: null,
    launchpad: { dexId: null, graduated: false },
    mainPool: {
      address: 'Pool1111111111111111111111111111111111111111',
      dex: 'raydium',
      createdAt: '2022-01-01T00:00:00Z',
    },
    figures: [],
    skipped: [],
  } as unknown as Mirror;
  const urls: string[] = [];
  const fetchFn = vi.fn((input: string) => {
    urls.push(input);
    return Promise.resolve(Response.json({ error: 'x' }, { status: 502 }));
  }) as unknown as typeof fetch;
  const el = document.createElement('div');
  document.body.append(el);
  await act(() => {
    render(<CompareView mirror={mirror} fetchFn={fetchFn} />, el);
  });
  await act(() => new Promise((r) => setTimeout(r, 20)));
  expect(urls).toEqual([]);
  render(null, el);
});
