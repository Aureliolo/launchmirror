// @vitest-environment happy-dom
import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WhenVisible } from '../../src/web/ui';

afterEach(() => {
  vi.unstubAllGlobals();
});

function mount(host: HTMLElement) {
  return act(() => {
    render(
      <WhenVisible height={300}>
        <p class="chart">drawn</p>
      </WhenVisible>,
      host,
    );
  });
}

describe('WhenVisible', () => {
  it('holds an empty box until it nears the screen, then draws', async () => {
    let fire: (entries: { isIntersecting: boolean }[]) => void = () => {
      throw new Error('not observing');
    };
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: typeof fire) {
          fire = cb;
        }
        observe = vi.fn();
        disconnect = vi.fn();
      },
    );
    const host = document.createElement('div');
    document.body.append(host);
    await mount(host);
    expect(host.querySelector('.chart')).toBeNull();
    expect(host.firstElementChild?.getAttribute('style')).toContain('300px');
    await act(() => {
      fire([{ isIntersecting: true }]);
    });
    expect(host.querySelector('.chart')).not.toBeNull();
    render(null, host);
    host.remove();
  });

  it('draws at once where there is no IntersectionObserver', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const host = document.createElement('div');
    document.body.append(host);
    await mount(host);
    expect(host.querySelector('.chart')).not.toBeNull();
    render(null, host);
    host.remove();
  });
});
