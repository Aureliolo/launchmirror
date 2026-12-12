// @vitest-environment happy-dom
import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HolderTrend, Mirror, TradeList } from '../../src/web/api';
import {
  CurveProgress,
  DetailTabs,
  SafetyCard,
  SocialLinks,
} from '../../src/web/details-view';
import pumpMirror from './fixtures/mirror-pump-fun.json';

const source = { endpoint: '/x', fetchedAt: '2026-12-11T23:58:11.994Z' };
const sailor = {
  ...(pumpMirror as Mirror),
  holders: {
    rows: [
      { rank: 1, address: 'W'.repeat(40), label: null, sharePct: 12.5 },
      { rank: 2, address: 'P'.repeat(40), label: 'LP', sharePct: 3.25 },
    ],
    source,
  },
} satisfies Mirror;
const tradeList: TradeList = {
  trades: [
    {
      time: '2026-12-11T23:33:07Z',
      side: 'sell',
      usd: 10.38,
      tokens: 1188929.2,
      priceUsd: 0.0000087,
      wallet: 'EHZrLMpP9qQpKrRhrfmwjEj8FETFBarSA7CouXCXAQgM',
      tx: 'TXSIG',
    },
  ],
  source,
};
const trend: HolderTrend = {
  points: [
    ['2026-11-14', 100],
    ['2026-12-12', 150],
  ],
  source,
};

let host: HTMLElement | undefined;
async function show(node: preact.ComponentChild) {
  const el = document.createElement('div');
  host = el;
  document.body.append(el);
  await act(() => {
    render(node, el);
  });
  return el;
}
afterEach(() => {
  if (host) render(null, host);
  host?.remove();
  host = undefined;
});

const tab = (name: string) =>
  [...document.querySelectorAll('[role="tab"]')].find(
    (b) => b.textContent === name,
  ) as HTMLElement;

describe('DetailTabs', () => {
  it('loads trades once, the holder history only when its tab opens, and never twice', async () => {
    const fetchFn = vi.fn((input: URL | string) =>
      Promise.resolve(
        Response.json(
          String(input).startsWith('/api/trades') ? tradeList : trend,
        ),
      ),
    );
    const el = await show(
      <DetailTabs
        mirror={sailor}
        fetchFn={fetchFn as unknown as typeof fetch}
      />,
    );
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(String(fetchFn.mock.calls[0]?.[0])).toContain('/api/trades?');
    expect(el.textContent).toContain('Sell');
    expect(el.textContent).toContain('23:33:07');
    expect(el.textContent).toContain('$10.4');
    expect(
      el.querySelector('a[href="https://solscan.io/tx/TXSIG"]'),
    ).not.toBeNull();
    expect(
      el.querySelector(
        'a[href="https://solscan.io/account/EHZrLMpP9qQpKrRhrfmwjEj8FETFBarSA7CouXCXAQgM"]',
      ),
    ).not.toBeNull();

    await act(() => {
      tab('Holders').click();
    });
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(String(fetchFn.mock.calls[1]?.[0])).toContain('/api/holders-trend?');
    expect(el.textContent).toContain('12.50%');
    expect(el.textContent).toContain('LP');
    expect(el.textContent).toContain('100 to 150');

    await act(() => {
      tab('Trades').click();
    });
    await act(() => {
      tab('Holders').click();
    });
    await act(() => new Promise((r) => setTimeout(r, 5)));
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});

describe('SafetyCard', () => {
  it('states revoked, present with its address, and not reported', async () => {
    const el = await show(
      <SafetyCard
        mirror={{
          ...sailor,
          safety: {
            mintAuthority: { state: 'revoked', address: null },
            freezeAuthority: {
              state: 'present',
              address: 'A1b2C3d4E5f6G7h8J9k1M2n3P4q5R6s7T8u9V1w2X3y4',
            },
            source,
          },
        }}
      />,
    );
    expect(el.textContent).toContain('Mint authority');
    expect(el.textContent).toContain('Revoked');
    expect(el.textContent).toContain('Present');
    expect(el.textContent).toContain('A1b2...X3y4');
    const bare = await show(
      <SafetyCard
        mirror={{
          ...sailor,
          safety: {
            mintAuthority: { state: 'unknown', address: null },
            freezeAuthority: { state: 'unknown', address: null },
            source,
          },
        }}
      />,
    );
    expect(bare.textContent).toContain('Not reported');
  });
});

describe('SocialLinks and CurveProgress', () => {
  it('shows only the links it has', async () => {
    const el = await show(
      <SocialLinks
        links={{
          websites: ['https://www.sailor.example/path'],
          twitter: 'https://x.com/sailor',
          telegram: null,
          discord: null,
        }}
      />,
    );
    expect([...el.querySelectorAll('a')].map((a) => a.textContent)).toEqual([
      expect.stringContaining('sailor.example'),
      expect.stringContaining('X'),
    ]);
    const none = await show(
      <SocialLinks
        links={{ websites: [], twitter: null, telegram: null, discord: null }}
      />,
    );
    expect(none.querySelector('a')).toBeNull();
  });

  it('shows the curve only for a token that has not graduated', async () => {
    const launching = (graduated: boolean | null, pct: number | null) => ({
      ...sailor,
      launchpad: { dexId: 'pump-fun', graduated, graduationPct: pct },
    });
    const el = await show(<CurveProgress mirror={launching(false, 55.84)} />);
    expect(el.textContent).toContain('55.8%');
    expect(
      (await show(<CurveProgress mirror={launching(true, 100)} />)).textContent,
    ).toBe('');
    expect(
      (await show(<CurveProgress mirror={launching(false, null)} />))
        .textContent,
    ).toBe('');
  });
});
