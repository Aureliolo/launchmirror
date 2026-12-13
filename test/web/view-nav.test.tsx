// @vitest-environment happy-dom
import { act } from 'preact/test-utils';
import { render } from 'preact';
import { describe, expect, it, vi } from 'vitest';
import { Segments, ViewNav } from '../../src/web/views';

describe('the view strip', () => {
  it('scrolls the active view to the middle when the strip overflows', async () => {
    const sizes = { scrollWidth: 600, clientWidth: 300, offsetWidth: 80 };
    for (const [key, value] of Object.entries(sizes))
      Object.defineProperty(HTMLElement.prototype, key, {
        configurable: true,
        get: () => value,
      });
    Object.defineProperty(HTMLElement.prototype, 'offsetLeft', {
      configurable: true,
      get: () => 400,
    });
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
    expect(host.querySelector('nav')?.scrollLeft).toBe(400 - (300 - 80) / 2);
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
