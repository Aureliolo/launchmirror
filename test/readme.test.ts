import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { CLAIM } from '../src/shared/claim';

const readme = readFileSync('README.md', 'utf8');

test('README names the Node floor the locked wrangler needs', () => {
  expect(readme).toContain('Node 22.19 or newer');
});

test('README starts with the claim and the hackathon line', () => {
  const lines = readme.split('\n');
  expect(lines[2]).toBe(CLAIM);
  expect(lines[4]).toBe(
    'Built for the Superteam x CoinGecko Long Tail hackathon, AI Agents track.',
  );
});

test('README links the live app and the demo video', () => {
  expect(readme).toContain('https://launchmirror.auroso.workers.dev');
  expect(readme).toContain('https://youtu.be/3XIbnJl3Or8');
});

test('README puts the no-key mock run before the live run and says where to open it', () => {
  const scripts = JSON.parse(readFileSync('package.json', 'utf8')) as {
    scripts: Record<string, string>;
  };
  expect(scripts.scripts['dev:mock']).toContain('dev/wrangler.mock.jsonc');
  expect(readme.indexOf('npm run dev:mock')).toBeLessThan(
    readme.indexOf('cp .dev.vars.example'),
  );
  expect(readme).toContain('http://localhost:8787');
});

test('README carries what the contest requires', () => {
  expect(readme).toContain('## How Coingecko API is used');
  expect(readme).toContain('## How Solana is used');
  expect(readme).toContain('Data from [CoinGecko](https://www.coingecko.com)');
  expect(readme).toContain('.env.example');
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

test('README says where the agent log is and names the real alert', () => {
  expect(readme).toContain('## What the agent did on its own');
  expect(readme).toContain('"What the agent did"');
  expect(readme).toContain('Justice for punch');
});

test('README does not claim peers come from the launchpad', () => {
  expect(readme).not.toContain('same launchpad');
  expect(readme).not.toContain('its launchpad dex');
});
