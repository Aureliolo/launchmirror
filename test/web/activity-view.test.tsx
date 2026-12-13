// @vitest-environment happy-dom
import { act } from 'preact/test-utils';
import { render } from 'preact';
import { afterEach, expect, it } from 'vitest';
import { SNAPSHOT_TEXT, type ActivityRow } from '../../src/shared/activity';
import { ActivityView } from '../../src/web/activity-view';

const row = (at: string, mint: string, text = SNAPSHOT_TEXT): ActivityRow => ({
  at,
  mint,
  text,
  name: mint,
});

const rows = [
  row('2026-12-12T06:00:00.000Z', 'AAAA'),
  row('2026-12-12T06:00:01.000Z', 'AAAA', 'Liquidity fell'),
  row('2026-12-11T06:00:00.000Z', 'AAAA'),
  row('2026-12-10T06:00:00.000Z', 'AAAA'),
];

let host: HTMLElement | undefined;
afterEach(() => {
  if (host) render(null, host);
  host?.remove();
  host = undefined;
});

it('keeps the snapshot run count when only alerts are shown', async () => {
  const el = document.createElement('div');
  host = el;
  document.body.append(el);
  await act(() => {
    render(<ActivityView rows={rows} />, el);
  });
  const count = () => el.querySelector('.log-count')?.textContent;
  expect(count()).toBe('3 snapshot runs, 1 alert shown');
  await act(() => {
    el.querySelector('button')?.click();
  });
  expect(count()).toBe('3 snapshot runs, 1 alert shown');
  expect(el.querySelectorAll('ul.activity li')).toHaveLength(1);
});
