import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/web/style.css', 'utf8');

function rule(selector: string): string {
  const at = css.indexOf(`${selector} {`);
  expect(at).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('}', at));
}

describe('view panes that do not fit', () => {
  it('scroll as a whole, never card by card', () => {
    const pane = css.slice(css.indexOf('#view-overview,'));
    expect(pane).toMatch(/#view-update\s*\{[^}]*overflow-y:\s*auto/);
    expect(pane).toMatch(/#view-update\s*\{[^}]*minmax\(min-content, 1fr\)/);
    expect(css).not.toMatch(
      /\.pane > \.card,\s*\.rail\s*\{[^}]*overflow:\s*auto/,
    );
  });

  it('keep the column labels of ranking, side by side and daily values in view', () => {
    const head = css.slice(css.indexOf('#view-ranking .bars thead th,'));
    expect(head).toMatch(/#view-side \.cmp-table thead th,/);
    expect(head).toMatch(
      /#view-watch \.history-head\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0/,
    );
  });
});

describe('sticky headers and the scroll cue', () => {
  it('name the classes the ranking and side by side tables really carry', () => {
    const ranking = readFileSync('src/web/mirror-view.tsx', 'utf8');
    const side = readFileSync('src/web/compare-view.tsx', 'utf8');
    expect(ranking).toContain('<table class="bars">');
    expect(side).toContain('<table class="cmp-table"');
  });

  it('lets the side by side table stick to the pane, not its own scroll box', () => {
    expect(css).toMatch(/#view-side \.cmp-scroll\s*\{[^}]*overflow:\s*visible/);
  });

  it('marks a whole pane that has more below', () => {
    expect(readFileSync('src/web/views.tsx', 'utf8')).toMatch(
      /SCROLLERS =\s*'\.pane,/,
    );
    expect(css).toMatch(/\.pane\[data-more\]::after\s*\{[^}]*grid-column/);
  });
});

describe('trading view', () => {
  it('puts trades beside activity and holders on wide screens', () => {
    expect(css).toMatch(
      /@media \(min-width: 64\.01rem\)\s*\{[^@]*#view-trading\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1\.1fr\) minmax\(0, 1fr\)/,
    );
  });

  it('stacks its cards below that width instead of cutting the table', () => {
    expect(rule('#view-trading')).toMatch(
      /grid-template-columns:\s*minmax\(0, 1fr\);/,
    );
  });
});

describe('the cue on a scrolling list', () => {
  it('is a fade without text, so it never covers data', () => {
    const at = css.lastIndexOf('  [data-more]::after');
    expect(css.slice(at, css.indexOf('}', at))).toMatch(/content:\s*''/);
  });
});

describe('home launches and the update view', () => {
  it('scrolls only the launch list on a desktop home', () => {
    expect(css).toMatch(
      /\.home-side \.launch-list\s*\{[^}]*overflow-y:\s*auto/,
    );
    expect(readFileSync('src/web/views.tsx', 'utf8')).toContain(
      '.home-side .launch-list',
    );
  });

  it('uses a third column for the verify note on a wide screen', () => {
    expect(css).toMatch(
      /min-width: 100rem\)\s*\{\s*\.update-grid\s*\{[^}]*1\.4fr/,
    );
  });
});

describe('chart sizing', () => {
  it('never caps the height of an svg chart, which would letterbox it and skew pointer picks', () => {
    expect(css).not.toMatch(/\.cmp-chart\s*\{[^}]*max-height/);
  });
});

describe('phone first screen', () => {
  it('keeps the home segments near the top', () => {
    expect(css).toMatch(/\.home \.headline\s*\{[^}]*display:\s*none/);
    expect(css).toMatch(/\.home-examples \.example-quote/);
  });
});
