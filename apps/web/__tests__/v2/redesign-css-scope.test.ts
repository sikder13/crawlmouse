import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A redesigned page wraps the shared shell (header and footer) in its palette class, `.m2`. A rule
 * under that class that names an element without one of the page's own classes reaches the shell
 * too: `.m2 h2 { font-size: 36px }` set the footer's column titles at 36px on production. Every
 * selector under `.m2` must start in the page's content (`main`) or at one of the page's own
 * classes; the palette class itself may only set what the shell is meant to share (the background).
 */
const SHEETS = [
  'components/v2/screens/home/Home.module.css',
  'components/v2/screens/pricing/Pricing.module.css',
];
const ROOT = join(__dirname, '../..');

/** Selectors of every rule, with comments and @-rule preludes dropped. */
function selectors(css: string): string[] {
  const out: string[] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /([^{}]+)\{/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const prelude = m[1]!.trim();
    if (prelude.startsWith('@') || /^(from|to|\d+%)/.test(prelude)) continue;
    out.push(...prelude.split(',').map((s) => s.trim().replace(/\s+/g, ' ')));
  }
  return out;
}

/** A selector that reaches past the page's content: `.m2` then an element with no class of the page. */
const reachesShell = (s: string) => {
  const m = /^\.m2(?:\.[\w-]+)*(?:\s+|\s*>\s*)([^\s>+~]+)/.exec(s);
  if (!m) return false;
  const first = m[1]!;
  return !/^main\b/.test(first) && !first.includes('.');
};

describe('a redesign’s styles stay inside its content', () => {
  it.each(SHEETS)('%s: no rule under .m2 names an element outside main', (sheet) => {
    const css = readFileSync(join(ROOT, sheet), 'utf8');
    const all = selectors(css);
    expect(all.length).toBeGreaterThan(100);
    expect(all.filter(reachesShell)).toEqual([]);
  });

  it('the check finds a rule that reaches the shell, and passes one that does not', () => {
    expect(['.m2 h2', '.m2 *', '.m2 footer', '.m2.rm a:focus-visible'].map(reachesShell)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(['.m2 main h2', '.m2 .wrap', '.m2 a.pc', '.m2'].map(reachesShell)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });
});
