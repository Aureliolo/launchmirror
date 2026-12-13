import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/web/style.css', 'utf8');

const LISTS = [
  'activity-view.tsx <ul class="activity" after activity-h',
  'details-view.tsx <div class="table-scroll" after the holder history',
  "details-view.tsx <div class={ trades.length > TRADES_VISIBLE ? 'table-scroll more' : 'table-scroll' } after recent trades",
  'launches-view.tsx <ul class="launch-list" after launches-h',
  'trading-view.tsx <div class="table-scroll" after pools-h',
  'update-view.tsx <ul class="footnotes" aria-label="Sources" after update-h',
  'watch-view.tsx <ol class="history" after holders-fill',
  'watch-view.tsx <ul class="alerts" after nothing',
];

describe('fit layout rules', () => {
  it('treats a 900 px tall window as compact', () => {
    expect(css).not.toContain('max-height: 800px');
    expect(css).toMatch(/max-height: 900px/);
  });

  it('fits the page to the screen on a phone and wraps the tabs instead of scrolling them', () => {
    const phone = css.slice(
      css.lastIndexOf('@media (max-width: 40rem) {\n  #app {'),
    );
    expect(phone).toMatch(/#app\s*\{[^}]*height: 100dvh/);
    expect(css).toMatch(/\.seg-tabs\s*\{[^}]*flex-wrap: wrap/);
    expect(css).toMatch(
      /\.side-nav ul\s*\{[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/,
    );
    expect(css).not.toMatch(/\.(side-nav|seg-tabs)\s*\{[^}]*overflow-x/);
    expect(phone).toMatch(/\.footer-more\s*\{\s*display: none/);
  });

  it('drops the bonding curve from the header where it overlaps the stats', () => {
    expect(css).toMatch(
      /max-width: 80rem\)\s*\{\s*\.who \.curve\s*\{\s*display: none/,
    );
  });

  it('lays a folded log run out in two columns on a wide screen', () => {
    expect(css).toMatch(
      /\.activity li\.run\s*\{\s*grid-template-columns:\s*auto minmax\(0, 1fr\);/,
    );
  });

  it('makes a phone trade one line without price and tokens', () => {
    expect(css).toMatch(
      /\.trades-card \.data\.stack td:nth-child\(4\),\s*\.trades-card \.data\.stack td:nth-child\(5\)\s*\{\s*display: none;/,
    );
  });

  it('hides the change and remove buttons on a phone', () => {
    expect(css).toMatch(/\.compare \.col-actions\s*\{\s*display: none;/);
  });

  it('keeps a card that holds a list from scrolling around its list', () => {
    expect(css).toMatch(
      /\.home-log > \.card\s*\{\s*display: flex;\s*flex-direction: column;\s*overflow: hidden;/,
    );
    expect(css).toMatch(
      /\.home \.segment > \.card\s*\{\s*display: flex;\s*flex-direction: column;\s*overflow: hidden;/,
    );
    expect(css).toMatch(/\.update > \.post-body\s*\{[^}]*overflow-y: auto/);
  });

  it('makes the smoke test fail on any inner scroller that is not a list', () => {
    const smoke = readFileSync('scripts/fit-smoke.ts', 'utf8');
    expect(smoke).not.toContain("closest('[data-more]')");
    expect(smoke).toContain("const list = e.matches('[data-scroll-list]')");
    expect(smoke).not.toContain("closest('[data-scroll-list]')");
  });

  it('marks only the growing lists as scrolling, each on its own element', () => {
    const dir = 'src/web';
    const found: string[] = [];
    for (const name of readdirSync(dir).filter((f) => f.endsWith('.tsx'))) {
      const source = readFileSync(`${dir}/${name}`, 'utf8');
      for (const match of source.matchAll(/data-scroll-list/g)) {
        const before = source.slice(0, match.index);
        const tag = before.slice(before.lastIndexOf('<')) + 'data-scroll-list';
        const where = [...before.matchAll(/(?:id|what)="([^"]+)"/g)].at(
          -1,
        )?.[1];
        found.push(
          `${name} ${tag.replace(/\s+/g, ' ').replace(/ data-scroll-list$/, '')} after ${where ?? 'nothing'}`,
        );
      }
    }
    expect(found.sort()).toEqual(LISTS);
  });

  it('lets the compare, chart, trading and post panels grow on a phone', () => {
    const phone = css.slice(
      css.lastIndexOf('/* Phone: only the growing lists'),
    );
    expect(phone).toMatch(
      /\.cmp-scroll,\s*\.watch \.chart-scroll,\s*\.trading-card \.table-scroll\s*\{\s*max-height: none;\s*overflow: visible;/,
    );
    expect(phone).toMatch(/\.update > \.post-body\s*\{[^}]*overflow: visible/);
    expect(phone).toMatch(/\.update \.footnotes[^{]*\{[^}]*overflow: visible/);
  });

  it('keeps the open sources inside the post card on a phone', () => {
    const smoke = readFileSync('scripts/fit-smoke.ts', 'utf8');
    expect(smoke).toContain('details.sources');
    expect(css).toMatch(
      /\.update \.sources\[open\]\s*\{[^}]*position: absolute/,
    );
    expect(smoke).not.toMatch(/matches\('nav\.side-nav/);
  });

  it('checks sideways cuts on a phone too', () => {
    const smoke = readFileSync('scripts/fit-smoke.ts', 'utf8');
    expect(smoke).not.toMatch(/if \(!phone\)[^\n]*hidden sideways/);
    expect(smoke).toMatch(/for \(const e of m\.wide\)/);
  });

  it('checks sideways cuts inside lists too', () => {
    const smoke = readFileSync('scripts/fit-smoke.ts', 'utf8');
    expect(smoke).not.toMatch(/if \(!e\.list\) found\.push\(`hidden sideways/);
  });

  it('makes the smoke test fail on content hidden sideways', () => {
    expect(readFileSync('scripts/fit-smoke.ts', 'utf8')).toContain(
      'hidden sideways',
    );
  });

  it('lets the watch card pass its height on to the daily list inside the details box', () => {
    expect(css).toMatch(
      /#view-watch \.daily::details-content\s*\{[^}]*display: flex;[^}]*min-height: 0/,
    );
    expect(css).toMatch(/#view-watch \.alerts\s*\{[^}]*overflow-y: auto/);
  });

  it('keeps one whole alert card visible in the watch list and drops the rule meters on a short screen', () => {
    expect(css).toMatch(
      /#view-watch \.alerts:not\(:empty\)\s*\{\s*min-height: 9\.25rem/,
    );
    expect(css).toMatch(/#view-watch \.rules \.meter\s*\{\s*display: none/);
  });

  it('sizes the ranking rows from the pane height, so extra tick rows or text never push it past the screen', () => {
    expect(css).toMatch(/#view-ranking\s*\{\s*container-type: size/);
    expect(css).toMatch(
      /#view-ranking \.strip-box\s*\{\s*--tick-row: min\([^)]*cqh\)/,
    );
  });

  it('lets the verify start page use the whole width on a wide screen', () => {
    expect(css).toMatch(
      /\.narrow:has\(> \.verify-start\)\s*\{\s*max-width: none;/,
    );
  });
});
