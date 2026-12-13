// @vitest-environment happy-dom
import { act } from 'preact/test-utils';
import { render } from 'preact';
import { describe, expect, it } from 'vitest';
import { ViewNav } from '../../src/web/views';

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
