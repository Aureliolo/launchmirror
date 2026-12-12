import { existsSync, readFileSync } from 'node:fs';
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

test('README carries what the contest requires', () => {
  expect(readme).toContain('## How Coingecko API is used');
  expect(readme).toContain('## How Solana is used');
  expect(readme).toContain(
    'Data provided by [CoinGecko](https://www.coingecko.com/en/api)',
  );
  expect(readme).toContain('.env.example');
  expect(readme).toContain('https://launchmirror.auroso.workers.dev');
});

test('README shows 2 to 4 screenshots that exist', () => {
  const shots = [...readme.matchAll(/\]\((docs\/screenshots\/[^)]+)\)/g)].map(
    (m) => m[1] ?? '',
  );
  expect(shots.length).toBeGreaterThanOrEqual(2);
  expect(shots.length).toBeLessThanOrEqual(4);
  for (const shot of shots) expect(existsSync(shot)).toBe(true);
});

test('README names the verified devnet signature and no local path', () => {
  const demo = JSON.parse(readFileSync('deployments/devnet.json', 'utf8')) as {
    update: { signature: string };
  };
  expect(readme).toContain(demo.update.signature);
  expect(readme).not.toMatch(/[A-Z]:[\\/]/);
});

test('README does not claim peers come from the launchpad', () => {
  expect(readme).not.toContain('same launchpad');
  expect(readme).not.toContain('its launchpad dex');
});

test('README describes endpoints, peer window and creator as the code does', () => {
  expect(readme).not.toContain('as a numbered footnote');
  expect(readme).not.toContain('fit one page');
  expect(readme).not.toContain("taken from the mint's own creation");
  expect(readme).toContain('bonding curve');
  expect(readme).toContain('paid for the transaction that created the mint');
});
