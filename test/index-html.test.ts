/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { CLAIM } from '../src/shared/claim';

const html = readFileSync('index.html', 'utf8');

it('tells a crawler what the page is, without running scripts', () => {
  expect(html).toMatch(/<meta\s+name="description"\s+content="[^"]{40,}"/);
  const body = /<div id="app">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? '';
  expect(body).toContain('Launchmirror');
  expect(body).toContain('CoinGecko');
});

it('says the one claim in the description and never calls the watch hourly', () => {
  expect(html).not.toMatch(/hourly/i);
  expect(html).toContain(`content="${CLAIM}"`);
  expect(html).not.toContain('traders see');
});
