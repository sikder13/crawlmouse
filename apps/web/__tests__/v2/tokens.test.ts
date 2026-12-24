import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { BRAND } from '../../lib/brand';
import {
  WEB_ROOT,
  contrast,
  isColour,
  lockedRoot,
  parseDeclarations,
  parseTokens,
  tokenMap,
  type TokenDecl,
} from './_lib/tokens-css';
import { baseCssValue } from './_lib/base-css';

const DESIGN = join(WEB_ROOT, '..', '..', 'docs', 'design', 'v2');

/**
 * Palette 1 as the designers' files apply it (docs/design/v2/palette-1.css): dark is the
 * [data-pal="1"] block with the plain :root blocks; light is that with each
 * [data-pal="1"][data-theme=light] block over it, in file order, as the browser cascades them.
 */
function palette1(): { light: Map<string, string>; dark: Map<string, string> } {
  const css = readFileSync(join(DESIGN, 'palette-1.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const dark = new Map<string, string>();
  const lightOver: [string, string][] = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = (m[1] ?? '').replace(/\s+/g, '');
    const pairs = [...(m[2] ?? '').matchAll(/(--[\w-]+)\s*:\s*([^;]+?)\s*(?:;|$)/g)].map(
      (p) => [p[1] ?? '', p[2] ?? ''] as [string, string],
    );
    if (selector === ':root' || selector === '[data-pal="1"]') {
      for (const [k, v] of pairs) dark.set(k, v);
    } else if (selector === '[data-pal="1"][data-theme=light]') {
      lightOver.push(...pairs);
    } else {
      throw new Error(`palette-1.css: unexpected selector ${selector}`);
    }
  }
  return { dark, light: new Map([...dark, ...lightOver]) };
}

/** Compare CSS values the way a browser reads them: case, whitespace and leading zeros ignored. */
const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/(^|[^0-9])0\./g, '$1.');

/** Custom and plain properties; `decls` is the custom ones. */
const allDecls = parseDeclarations();
const decls = parseTokens();
const root = tokenMap(decls, 'root');
const darkMedia = tokenMap(decls, 'dark-media');
const darkAttr = tokenMap(decls, 'dark-attr');

function files(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) files(full, out);
    else if (/\.(css|tsx?)$/.test(entry)) out.push(full);
  }
  return out;
}

/** Every `var(--name` reference in a file, with its line for the failure message. */
function varRefs(path: string): { name: string; where: string }[] {
  const src = readFileSync(path, 'utf8');
  const refs: { name: string; where: string }[] = [];
  src.split('\n').forEach((line, n) => {
    for (const m of line.matchAll(/var\(\s*(--[\w-]+)/g)) {
      refs.push({ name: m[1] ?? '', where: `${relative(WEB_ROOT, path)}:${n + 1}` });
    }
  });
  return refs;
}

describe('v2 tokens: structure', () => {
  it('parses a non-trivial token set from every block', () => {
    expect(root.size).toBeGreaterThan(40);
    expect(darkMedia.size).toBeGreaterThan(20);
    expect(darkAttr.size).toBeGreaterThan(20);
  });

  it('declares each token once per block', () => {
    for (const block of ['root', 'dark-media', 'dark-attr'] as const) {
      const names = decls.filter((d) => d.block === block).map((d) => d.name);
      expect(
        names.filter((n, i) => names.indexOf(n) !== i),
        block,
      ).toEqual([]);
    }
  });

  it('namespaces every token as --v2-*', () => {
    expect(decls.map((d) => d.name).filter((n) => !n.startsWith('--v2-'))).toEqual([]);
  });

  it('gives every token a default in :root (dark blocks only override)', () => {
    const orphans = [...darkMedia.keys(), ...darkAttr.keys()].filter((n) => !root.has(n));
    expect(orphans).toEqual([]);
  });

  it('defines every colour token for dark as well as light', () => {
    const colours = [...root.values()].filter((d) => isColour(d.value)).map((d) => d.name);
    expect(colours.length).toBeGreaterThan(30);
    expect(colours.filter((n) => !darkMedia.has(n))).toEqual([]);
    expect(colours.filter((n) => !darkAttr.has(n))).toEqual([]);
  });

  it('keeps the system-dark block and the explicit data-theme="dark" block identical', () => {
    const flat = (block: TokenDecl['block']) =>
      allDecls
        .filter((d) => d.block === block)
        .map((d) => `${d.name}=${d.value} /* ${d.source} */`)
        .sort();
    expect(flat('dark-media')).toEqual(flat('dark-attr'));
  });

  it('has the browser draw native controls in the scheme of each block (color-scheme)', () => {
    const schemes = allDecls
      .filter((d) => d.name === 'color-scheme')
      .map((d) => [d.block, d.value]);
    expect(schemes).toEqual([
      ['root', 'light'],
      ['dark-media', 'dark'],
      ['dark-attr', 'dark'],
    ]);
  });

  it('declares no box-shadow, and no other plain property than color-scheme', () => {
    const plain = allDecls.filter((d) => !d.name.startsWith('--')).map((d) => d.name);
    expect(plain).not.toContain('box-shadow');
    expect([...new Set(plain)]).toEqual(['color-scheme']);
    // The shadow tokens are the card's and palette 1's; a third would be a new shadow.
    expect([...root.keys()].filter((n) => n.includes('shadow'))).toEqual([
      '--v2-card-shadow',
      '--v2-m2-shadow',
    ]);
  });

  it('records where every declared value came from', () => {
    const missing = allDecls.filter((d) => !d.source).map((d) => `${d.name} (${d.block})`);
    expect(missing).toEqual([]);
    const badKind = allDecls
      .filter(
        (d) => d.source && !/^(pal1|base|base\.css|brand|screen|derived|font):/.test(d.source),
      )
      .map((d) => `${d.name} /* ${d.source} */`);
    expect(badKind).toEqual([]);
  });
});

describe('v2 tokens: every variable used is defined', () => {
  const scanned = [
    ...files(join(WEB_ROOT, 'components', 'v2')),
    ...files(join(WEB_ROOT, 'app', '(v2-preview)')),
  ];

  it('finds the v2 source files to scan', () => {
    expect(scanned.length).toBeGreaterThan(10);
  });

  it('references only tokens that tokens.css defines in :root', () => {
    const undefinedRefs = scanned
      .flatMap(varRefs)
      .filter((r) => !root.has(r.name))
      .map((r) => `${r.name} at ${r.where}`);
    expect(undefinedRefs).toEqual([]);
  });

  it('references only tokens that are defined, inside tokens.css itself', () => {
    const own = varRefs(join(WEB_ROOT, 'styles', 'v2', 'tokens.css'))
      .filter((r) => r.name.startsWith('--v2-') && !root.has(r.name))
      .map((r) => `${r.name} at ${r.where}`);
    expect(own).toEqual([]);
  });
});

describe('v2 tokens: values match their stated source', () => {
  const light = lockedRoot('Final-Home.dc.html');
  const lightResult = lockedRoot('Final-Result.dc.html');
  const dark = lockedRoot('Final-Result-Dark.dc.html');

  it('reads the locked light :root identically from both light screens', () => {
    expect([...light.entries()]).toEqual([...lightResult.entries()]);
  });

  it('copies every pal1-sourced value from palette 1, light and dark (a var() names the v2 token)', () => {
    const pal = palette1();
    const cited = decls.filter((d) => d.source?.startsWith('pal1:'));
    expect(cited.length).toBeGreaterThan(80);
    const wrong: string[] = [];
    for (const d of cited) {
      const name = d.source!.slice('pal1:'.length).trim();
      const raw = (d.block === 'root' ? pal.light : pal.dark).get(name);
      if (raw === undefined) {
        wrong.push(`${d.name}: ${name} is not in palette 1`);
        continue;
      }
      const want = raw.replace(/var\(--/g, 'var(--v2-');
      if (norm(want) !== norm(d.value))
        wrong.push(`${d.name} (${d.block}) = ${d.value}, palette 1 ${name} = ${raw}`);
    }
    expect(wrong).toEqual([]);
  });

  it('reads palette 1 the way the browser cascades it: the later light block wins', () => {
    // Independent of the reader above: the two light values of --bg, typed from the file.
    const pal = palette1();
    expect(pal.dark.get('--bg')).toBe('#0b1322');
    expect(pal.light.get('--bg')).toBe('#f2f5fa'); // not #f3f6fb, the first light block's
    expect(pal.light.get('--focus')).toBe('#1757b8');
    expect(pal.dark.get('--focus')).toBe('var(--sec)');
  });

  it('copies every base-sourced value verbatim from the locked screens, light and dark', () => {
    const wrong: string[] = [];
    for (const d of decls) {
      const m = /^base: (--[\w-]+)$/.exec(d.source ?? '');
      if (!m?.[1]) continue;
      const want = (d.block === 'root' ? light : dark).get(m[1]);
      if (want === undefined) wrong.push(`${d.name}: ${m[1]} is not in the locked :root`);
      else if (d.value.toLowerCase() !== want.toLowerCase()) {
        wrong.push(`${d.name} (${d.block}) = ${d.value}, locked ${m[1]} = ${want}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('equals the base.css declaration each base.css source names, exactly', () => {
    const cited = decls.filter((d) => d.source?.startsWith('base.css:'));
    expect(cited.length).toBeGreaterThan(30);
    const wrong = cited
      .map((d) => {
        const ref = d.source!.slice('base.css:'.length).trim();
        let want: string;
        try {
          want = baseCssValue(ref);
        } catch (e) {
          return `${d.name}: ${(e as Error).message}`;
        }
        return norm(want) === norm(d.value)
          ? null
          : `${d.name} = ${d.value}, base.css ${ref} = ${want}`;
      })
      .filter(Boolean);
    expect(wrong).toEqual([]);
  });

  it('resolves base.css references exactly, not by substring', () => {
    expect(baseCssValue('.m font-size')).toBe('13px');
    expect(baseCssValue('td,th padding[1]')).toBe('16px');
    expect(baseCssValue('.late animation[2]')).toBe('2.8s');
    expect(baseCssValue('@media (max-width:760px) .h-xl font-size')).toBe('34px');
    expect(baseCssValue('.h-xl font-size')).toBe('56px');
    expect(() => baseCssValue('.nope font-size')).toThrow();
  });

  it('finds every screen-sourced value in the attribute or property its source names', () => {
    // Palette 1 replaced the screen-sourced colours (note 121), so none is cited today; the check
    // stays for any added later.
    const cited = decls.filter((d) => d.source?.startsWith('screen:'));
    const wrong = cited
      .map((d) => {
        const [file, attr] = d.source!.slice('screen:'.length).trim().split(/\s+/);
        if (!file || !attr) return `${d.name}: source must name a file and an attribute`;
        const html = norm(readFileSync(join(DESIGN, 'screens', file), 'utf8'));
        const v = norm(d.value);
        return html.includes(`${attr}="${v}"`) || html.includes(`${attr}:${v}`)
          ? null
          : `${d.name} = ${d.value} is not a ${attr} in ${file}`;
      })
      .filter(Boolean);
    expect(wrong).toEqual([]);
  });

  it('starts every font-sourced value with the variable lib/marketing-fonts.ts declares for that family', () => {
    // lib/fonts.ts re-exports these calls for the root layout (the test below).
    const fontsTs = readFileSync(join(WEB_ROOT, 'lib', 'marketing-fonts.ts'), 'utf8');
    const variableOf = (family: string) => {
      const calls = fontsTs.match(/localFont\(\{[\s\S]*?\n\}\);/g) ?? [];
      for (const call of calls) {
        if (!call.includes(`value: "'${family}'"`)) continue;
        return /variable: '([^']+)'/.exec(call)?.[1];
      }
      return undefined;
    };
    const cited = decls.filter((d) => d.source?.startsWith('font:'));
    expect(cited.map((d) => d.source)).toEqual([
      'font: IBM Plex Sans Condensed',
      'font: IBM Plex Sans',
      'font: IBM Plex Mono',
    ]);
    for (const d of cited) {
      const v = variableOf(d.source!.slice('font:'.length).trim());
      expect(v, d.name).toMatch(/^--font-/);
      expect(d.value.startsWith(`var(${v})`), `${d.name} = ${d.value}`).toBe(true);
    }
  });

  it('copies every brand-sourced value verbatim from lib/brand.ts', () => {
    const brandDecls = decls.filter((d) => d.source?.startsWith('brand:'));
    expect(brandDecls.length).toBeGreaterThan(0);
    const wrong = brandDecls
      .map((d) => {
        const key = d.source!.slice('brand:'.length).trim() as keyof typeof BRAND;
        const want = BRAND[key];
        return want && want.toLowerCase() === d.value.toLowerCase()
          ? null
          : `${d.name} = ${d.value}, BRAND.${key} = ${want}`;
      })
      .filter(Boolean);
    expect(wrong).toEqual([]);
  });

  it("takes the accent from palette 1; the mark keeps the brand's peach", () => {
    expect(root.get('--v2-acc')?.source).toBe('pal1: --acc');
    expect(root.get('--v2-acc')?.value).toBe('#f0602a');
    expect(darkMedia.get('--v2-acc')?.value).toBe('#ff7849');
    expect(root.get('--v2-brand')?.value.toLowerCase()).toBe(BRAND.peach);
    expect(darkMedia.get('--v2-brand')?.value.toLowerCase()).toBe(BRAND.peach);
  });

  it('sets every v2 page in IBM Plex through the variables the root layout puts on <html>', () => {
    expect(root.get('--v2-font-display')?.value).toMatch(/^var\(--font-plex-condensed\),/);
    expect(root.get('--v2-font-body')?.value).toMatch(/^var\(--font-plex-sans\),/);
    expect(root.get('--v2-font-mono')?.value).toMatch(/^var\(--font-plex-mono\),/);
    // No v2 token names the v1 faces (note 121: no Fraunces or Geist on v2 pages).
    expect(decls.filter((d) => /fraunces|geist/i.test(d.value)).map((d) => d.name)).toEqual([]);
    // The variables resolve at :root only if <html> carries their classes.
    const layout = readFileSync(join(WEB_ROOT, 'app', 'layout.tsx'), 'utf8');
    const html = /<html[\s\S]*?>/.exec(layout)?.[0] ?? '';
    for (const f of ['plexDisplay', 'plexText', 'plexNum']) {
      expect(html, f).toContain(`\${${f}.variable}`);
    }
    // They are Home's three calls, so one set of Plex files serves every page, and they are
    // preloaded: a v2 page that fetched them late swapped them in after the first paint.
    const fontsTs = readFileSync(join(WEB_ROOT, 'lib', 'fonts.ts'), 'utf8');
    expect(fontsTs).toMatch(
      /export \{\s*plexCondensed as plexDisplay,\s*plexSans as plexText,\s*plexMono as plexNum,?\s*\} from '\.\/marketing-fonts';/,
    );
    expect(fontsTs).not.toMatch(/IBM_Plex/);
    const marketing = readFileSync(join(WEB_ROOT, 'lib', 'marketing-fonts.ts'), 'utf8');
    const calls = marketing.match(/localFont\(\{[\s\S]*?\n\}\);/g) ?? [];
    for (const v of ['--font-plex-condensed', '--font-plex-sans', '--font-plex-mono']) {
      const call = calls.find((c) => c.includes(`variable: '${v}'`)) ?? '';
      expect(call, v).not.toBe('');
      expect(call, v).not.toContain('preload');
    }
    // S-06: fonts must be loaded locally so builds and CI never fetch from Google Fonts.
    expect(fontsTs).not.toContain('next/font/google');
    expect(marketing).not.toContain('next/font/google');
  });

  it("names palette 1's families outright: a --v2-m2-* token never reads a next/font variable", () => {
    // MarketingFonts sets --font-plex-* on its wrapper, below :root, so a root token that read
    // one resolved to nothing and every heading fell back to the site's face (note 060). The
    // faces' own names, as next/font declares them, hold at :root.
    const m2 = decls.filter((d) => d.name.startsWith('--v2-m2-'));
    expect(m2.filter((d) => /var\(--font-/.test(d.value)).map((d) => d.name)).toEqual([]);
    expect(root.get('--v2-m2-display')?.value).toMatch(/^'IBM Plex Sans Condensed', /);
    expect(root.get('--v2-m2-text')?.value).toMatch(/^'IBM Plex Sans', /);
    expect(root.get('--v2-m2-num')?.value).toMatch(/^'IBM Plex Mono', /);
  });

  it("takes the design's radii: controls 8px (note 121), surfaces 8px (rule 9)", () => {
    expect(root.get('--v2-radius-control')?.value).toBe('8px');
    expect(root.get('--v2-radius-surface')?.value).toBe('8px');
  });
});

describe('v2 tokens: contrast', () => {
  it('computes contrast against independently known values', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    // #767676 on white is the well-known smallest grey that clears 4.5:1 (4.54).
    expect(contrast('#767676', '#FFFFFF')).toBeCloseTo(4.54, 2);
    expect(contrast('#777777', '#FFFFFF')).toBeLessThan(4.5);
  });

  const themes = [
    ['light', root],
    ['dark', new Map([...root, ...darkMedia])],
  ] as const;

  for (const [theme, t] of themes) {
    const v = (n: string): string => {
      const value = t.get(`--v2-${n}`)?.value;
      const ref = /^var\(--v2-([\w-]+)\)$/.exec(value ?? '')?.[1];
      if (ref) return v(ref);
      if (!value || !isColour(value)) throw new Error(`--v2-${n} is not a colour in ${theme}`);
      return value;
    };
    const text: [string, string, number][] = [];
    for (const fg of ['fg', 'fg2', 'mut']) {
      for (const bg of ['bg', 's1', 's2']) text.push([fg, bg, 4.5]);
    }
    text.push(
      ['ok', 'okbg', 4.5],
      ['bad', 'badbg', 4.5],
      ['warn', 'warnbg', 4.5],
      ['neu', 'neubg', 4.5],
      ['on-acc', 'acc', 4.5],
      ['on-acc', 'acc2', 4.5],
      ['barfg', 'barbg', 4.5],
      ['barmut', 'barbg', 4.5],
      ['bad', 's1', 4.5],
      ['ctl', 'bg', 3],
      ['ctl', 's1', 3],
      ['ctl', 's2', 3],
      ['sec', 'bg', 4.5],
      ['sec', 's1', 4.5],
      ['sec', 's2', 4.5],
      ['focus', 'bg', 3],
      ['focus', 's1', 3],
      ['focus', 's2', 3],
    );
    for (const [a, b, min] of text) {
      it(`${theme}: ${a} on ${b} clears ${min}:1`, () => {
        expect(contrast(v(a), v(b))).toBeGreaterThanOrEqual(min);
      });
    }
  }
});
