import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { CLAIM } from '../src/shared/claim';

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

test('README starts with the no-key mock run and says where to open it', () => {
  const scripts = JSON.parse(readFileSync('package.json', 'utf8')) as {
    scripts: Record<string, string>;
  };
  expect(scripts.scripts['dev:mock']).toContain('dev/wrangler.mock.jsonc');
  expect(readme.indexOf('npm run dev:mock')).toBeLessThan(
    readme.indexOf('cp .dev.vars.example'),
  );
  expect(readme).toContain('http://localhost:8787');
});

test('README says wrangler dev needs a login and names the --local run', () => {
  expect(readme).toContain('needs `npx wrangler login` for the AI binding');
  expect(readme).toContain('npx wrangler dev --local');
  expect(readme).not.toContain('the rewrite fails and the page shows');
});

test('README opens with the claim, the two-click try line and the authority check', () => {
  const lines = readme.split('\n');
  expect(lines[2]).toBe(CLAIM);
  expect(lines[4]).toContain(
    '/?mint=7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump',
  );
  expect(lines[4]).toContain('/verify?sig=');
  expect(
    readme.indexOf('update authority, mint authority or creator'),
  ).toBeLessThan(readme.indexOf('## What it does'));
});

test('README names its example rank with token, metric and date, and no removed token', () => {
  expect(readme).not.toMatch(/mihao/i);
  expect(readme).toMatch(
    /TwoStrangers[^\n]*12 Dec 2026[^\n]*#1 of 64[^\n]*24h volume/,
  );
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

test('README shows the home page, ranking, side by side and update screenshots', () => {
  for (const name of ['home', 'ranking', 'side', 'update'])
    expect(readme).toContain(`docs/screenshots/${name}.png)`);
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

test('README states the peer rank and AI rewrite scope as the app does', () => {
  expect(readme).not.toContain('Percentile ranks');
  expect(readme).toContain('rank among pools on the same dex');
  expect(readme).toContain('puts the whole update in new words');
  expect(readme).not.toContain('opening line');
  expect(readme).not.toContain('figure token');
  expect(readme).not.toContain('pinned line');
});

test('README quotes the agent log and says where to see it', () => {
  expect(readme).toContain('## What the agent did on its own');
  expect(readme).toContain('/api/activity');
  expect(readme).toContain('"What the agent did"');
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
