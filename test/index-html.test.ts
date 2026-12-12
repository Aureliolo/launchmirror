/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const html = readFileSync('index.html', 'utf8');

it('tells a crawler what the page is, without running scripts', () => {
  expect(html).toMatch(/<meta\s+name="description"\s+content="[^"]{40,}"/);
  const body = /<div id="app">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? '';
  expect(body).toContain('Launchmirror');
  expect(body).toContain('CoinGecko');
});

it('describes the watch as the daily snapshot it is', () => {
  expect(html).not.toMatch(/hourly/i);
  expect(html).toContain('daily snapshot');
});
