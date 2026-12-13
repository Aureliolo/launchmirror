// Opens every view of both example tokens, home and verify at five sizes and fails when one scrolls the page,
// scrolls an inner pane, or (on a phone) is taller than the screen. Needs the app built: npm run build.
// Set FIT_SHOTS to a folder to also write a screenshot of every view.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium, type Page } from 'playwright';

const PORT = 8793;
const BASE = process.env['FIT_URL'] ?? `http://127.0.0.1:${String(PORT)}`;
const TOKENS = {
  heartbeat: '3yEaiiDXzAsvSkEpoksMH6UPMhoMym1bwDTfqyd4pump',
  twostrangers: '7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump',
} as const;
const VIEWS = [
  'overview',
  'trading',
  'pools',
  'ranking',
  'side',
  'charts',
  'watch',
  'update',
] as const;
const DESKTOP = [
  [1920, 1080],
  [1440, 900],
  [1280, 800],
  [1280, 720],
] as const;
const PHONE = [390, 844] as const;
const SHOTS = process.env['FIT_SHOTS'];
/** Narrow a run while fixing: FIT_ONLY=390 keeps one size, FIT_LABEL=home keeps views whose name contains it. */
const ONLY = process.env['FIT_ONLY'];
/** Live data wraps more than the mock: the ranking must still fit with text a few percent larger. */
const LONGER = 'html { font-size: 106%; }';
const LABEL = process.env['FIT_LABEL'] ?? '';

/** Runs in the page: what scrolls, what is cut and how tall the page is. */
const MEASURE = `(() => {
  const de = document.documentElement;
  const shown = (e) => !e.closest('[hidden]') && e.getClientRects().length > 0;
  const name = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + '.' + String(e.className).split(' ').slice(0, 2).join('.');
  const scrollers = [];
  const cut = [];
  const wide = [];
  for (const e of [document.querySelector('main'), ...document.querySelectorAll('main *')]) {
    if (!shown(e) || e.closest('svg') || e.clientHeight <= 2 || e.tagName === 'TEXTAREA') continue;
    const style = getComputedStyle(e);
    const list = e.matches('[data-scroll-list]');
    if (e.scrollWidth > e.clientWidth + 2 && /auto|scroll|hidden|clip/.test(style.overflowX) && style.textOverflow !== 'ellipsis')
      wide.push({ name: name(e), scroll: e.scrollWidth, client: e.clientWidth, list });
    if (e.scrollHeight <= e.clientHeight + 2) continue;
    const overflow = style.overflowY;
    const entry = { name: name(e), scroll: e.scrollHeight, client: e.clientHeight, list };
    if (/auto|scroll/.test(overflow)) scrollers.push(entry);
    else if (/hidden|clip/.test(overflow) && getComputedStyle(e).display !== '-webkit-box') cut.push(entry);
  }
  const overlap = [];
  for (const box of document.querySelectorAll('main .strip-box')) {
    if (!shown(box)) continue;
    const t = [...box.querySelectorAll('.tick')].map((e) => ({ text: e.textContent, r: e.getBoundingClientRect() }));
    for (const e of box.querySelectorAll('.tick'))
      if (parseFloat(getComputedStyle(e).paddingTop) < 1.5) overlap.push(e.textContent + ' (no gap above text)');
    t.forEach((a, i) => t.slice(i + 1).forEach((b) => {
      if (a.r.left < b.r.right - 0.5 && b.r.left < a.r.right - 0.5 && a.r.top < b.r.bottom - 0.5 && b.r.top < a.r.bottom - 0.5)
        overlap.push(a.text + ' / ' + b.text);
    }));
  }
  return { docH: de.scrollHeight, docW: de.scrollWidth, innerH: innerHeight, innerW: innerWidth, scrollers, cut, wide, overlap };
})()`;

interface Entry {
  readonly name: string;
  readonly scroll: number;
  readonly client: number;
  readonly list: boolean;
}
interface Measured {
  readonly docH: number;
  readonly docW: number;
  readonly innerH: number;
  readonly innerW: number;
  readonly scrollers: readonly Entry[];
  readonly cut: readonly Entry[];
  readonly wide: readonly Entry[];
  readonly overlap: readonly string[];
}

const show = (e: Entry) =>
  `${e.name} ${String(e.scroll)} in ${String(e.client)}`;

function problems(m: Measured): string[] {
  const found: string[] = [];
  if (m.docH > m.innerH + 1)
    found.push(`page is ${String(m.docH)} px in ${String(m.innerH)}`);
  if (m.docW > m.innerW + 1)
    found.push(`page is ${String(m.docW)} px wide in ${String(m.innerW)}`);
  for (const e of m.scrollers) {
    if (!e.list) found.push(`scrolls inside: ${show(e)}`);
  }
  for (const pair of m.overlap) found.push(`strip labels overlap: ${pair}`);
  for (const e of m.wide) found.push(`hidden sideways: ${show(e)}`);
  for (const e of m.cut) if (!e.list) found.push(`cut off: ${show(e)}`);
  return found;
}

async function measure(page: Page): Promise<Measured> {
  await page.waitForTimeout(400);
  return page.evaluate<Measured>(MEASURE);
}

async function waitForServer(): Promise<void> {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(BASE)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('the mock worker did not start');
}

function startServer() {
  return spawn(
    process.execPath,
    [
      'node_modules/wrangler/bin/wrangler.js',
      'dev',
      '-c',
      'dev/wrangler.mock.jsonc',
      '--port',
      String(PORT),
    ],
    { stdio: 'ignore' },
  );
}

async function main(): Promise<void> {
  const server = process.env['FIT_URL'] === undefined ? startServer() : null;
  const failures: string[] = [];
  const browser = await chromium.launch({
    headless: true,
    ...(process.env['FIT_CHROMIUM'] === undefined
      ? {}
      : { executablePath: process.env['FIT_CHROMIUM'] }),
  });
  try {
    await waitForServer();
    if (SHOTS !== undefined) mkdirSync(SHOTS, { recursive: true });
    for (const [width, height] of [...DESKTOP, PHONE]) {
      if (ONLY !== undefined && width !== Number(ONLY)) continue;
      const phone = width === PHONE[0];
      const page = await browser.newPage({ viewport: { width, height } });
      const check = async (label: string, url: string) => {
        if (!label.includes(LABEL)) return;
        await page.goto(`${BASE}${url}`, { waitUntil: 'domcontentloaded' });
        try {
          await page.waitForSelector('main .card:visible', { timeout: 8000 });
        } catch {
          failures.push(
            `${label} at ${String(width)}x${String(height)}: nothing shows`,
          );
          return;
        }
        await page.waitForTimeout(600);
        const segments = phone
          ? page.locator('main .seg-tabs:visible').first().locator('button')
          : null;
        const count = segments === null ? 0 : await segments.count();
        const pass = async (tag: string, longer = false) => {
          const style = longer
            ? await page.addStyleTag({ content: LONGER })
            : null;
          const found = problems(await measure(page));
          await style?.evaluate((e: Element) => {
            e.remove();
          });
          if (SHOTS !== undefined)
            await page.screenshot({
              path: `${SHOTS}/${tag}-${String(width)}x${String(height)}.png`,
            });
          for (const problem of found)
            failures.push(
              `${tag}${longer ? ' with longer text' : ''} at ${String(width)}x${String(height)}: ${problem}`,
            );
        };
        const withSources = async (tag: string) => {
          await pass(tag);
          if (label.endsWith('-ranking')) {
            await pass(tag, true);
          }
          const summary = page.locator(
            'main details.sources:visible > summary',
          );
          if (!phone || (await summary.count()) === 0) return;
          await summary.first().click();
          await pass(`${tag}-sources`);
          await summary.first().click();
        };
        if (count === 0) await withSources(label);
        for (let i = 0; i < count; i++) {
          await segments?.nth(i).click();
          await withSources(`${label}-seg${String(i + 1)}`);
        }
      };
      for (const [token, mint] of Object.entries(TOKENS))
        for (const view of VIEWS)
          await check(`${token}-${view}`, `/?mint=${mint}#${view}`);
      await check('home', '/');
      await check('verify', '/verify');
      await page.close();
    }
  } finally {
    await browser.close();
    if (server?.pid !== undefined)
      spawnSync('taskkill', ['/pid', String(server.pid), '/t', '/f']);
  }
  if (failures.length > 0) {
    console.error(failures.join('\n'));
    process.exitCode = 1;
  } else console.log('Every view fits at every size.');
}

await main();
