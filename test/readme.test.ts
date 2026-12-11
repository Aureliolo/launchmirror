import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const readme = readFileSync('README.md', 'utf8');

test('README names the Node floor the locked wrangler needs', () => {
  expect(readme).toContain('Node 22.19 or newer');
});

test('README describes the watch as one daily snapshot with the real thresholds', () => {
  expect(readme).not.toMatch(
    /snapshot per watched token from[^.]*holders_chart/,
  );
  expect(readme).toContain('30% or more');
  expect(readme).toContain('10% or more');
});

test('README does not claim peers come from the launchpad', () => {
  expect(readme).not.toContain('same launchpad');
  expect(readme).not.toContain('its launchpad dex');
});
