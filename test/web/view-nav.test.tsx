// @vitest-environment happy-dom
import { act } from 'preact/test-utils';
import { render } from 'preact';
import { describe, expect, it, vi } from 'vitest';
import { Segments, ViewNav } from '../../src/web/views';

describe('the view strip', () => {
  it('lists every available view as a link and marks the active one', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    await act(() => {
      render(
        <ViewNav
          mint="M"
          active="pools"
          available={['overview', 'trading', 'pools']}
          onSelect={() => undefined}
        />,
        host,
      );
    });
    expect([...host.querySelectorAll('a')].map((a) => a.textContent)).toEqual([
      'Overview',
      'Trading',
      'Pools',
    ]);
    expect(host.querySelector('[aria-current="page"]')?.textContent).toBe(
      'Pools',
    );
    render(null, host);
    host.remove();
  });
});

describe('segments', () => {
  const parts = [
    { id: 'a', name: 'First', node: <p>one</p> },
    { id: 'b', name: 'Second', node: <p>two</p> },
  ];
  const draw = async (phone: boolean) => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: phone && query === '(max-width: 40rem)',
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const host = document.createElement('div');
    document.body.append(host);
    await act(() => {
      render(
        <Segments label="Parts" parts={parts}>
          <p>flat</p>
        </Segments>,
        host,
      );
    });
    return host;
  };

  it('keeps the flat layout and no tabs on a wide screen', async () => {
    const host = await draw(false);
    expect(host.textContent).toBe('flat');
    vi.unstubAllGlobals();
  });

  it('shows one part at a time on a phone', async () => {
    const host = await draw(true);
    const shown = () =>
      [...host.querySelectorAll<HTMLElement>('.segment')]
        .filter((el) => !el.hidden)
        .map((el) => el.textContent);
    expect(shown()).toEqual(['one']);
    const second = [...host.querySelectorAll('button')].find(
      (b) => b.textContent === 'Second',
    );
    await act(() => {
      second?.click();
    });
    expect(shown()).toEqual(['two']);
    vi.unstubAllGlobals();
  });
});
