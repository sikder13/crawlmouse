/**
 * No regular-expression lookbehind in code the browser loads.
 *
 * Safari before 16.4 cannot parse `(?<=` or `(?<!`. A regex literal that has one throws a
 * SyntaxError when its module loads, and every module importing it fails with it: that is how the
 * audit form went dead on an iPad on iOS 15.8 (Sentry CRAWLMOUSE-W, `lib/v2/hostname.ts`).
 *
 * What the browser loads is a `'use client'` module and everything it imports. This walks that
 * graph from every `'use client'` file under `app`, `components` and `lib`, following static
 * imports, re-exports and `import()` through relative and `@/` paths, and fails on a lookbehind in
 * any file it reaches, written as a literal or in a string for `new RegExp`. Package imports are
 * not followed. A server-only module that is never imported from a client module is not reached,
 * so its lookbehinds run in Node only.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');
const DIRS = ['app', 'components', 'lib'];
const SOURCE = /\.(?:ts|tsx|js|jsx|mjs)$/;
const TEST = /\.(?:test|spec)\.[a-z]+$/;
const LOOKBEHIND = /\(\?<[=!]/;

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : files(path);
    return SOURCE.test(name) && !TEST.test(name) ? [path] : [];
  });
}

const isClient = (source: string) =>
  /^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*['"]use client['"]/.test(source);

/** The module paths one file imports, re-exports or loads with `import()`. */
function specifiers(source: string): string[] {
  const found: string[] = [];
  const patterns = [
    /\bimport\s+(?:type\s+)?[^'";]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bexport\s+(?:type\s+)?[^'";]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of patterns) for (const m of source.matchAll(re)) found.push(m[1]!);
  return found;
}

/** A specifier as a file under this app, or null for a package. */
function resolveSpecifier(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = join(ROOT, spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(dirname(from), spec);
  else return null;
  const candidates = [
    base,
    ...['.ts', '.tsx', '.js', '.jsx', '.mjs'].map((ext) => base + ext),
    ...['index.ts', 'index.tsx', 'index.js'].map((name) => join(base, name)),
  ];
  return candidates.find((c) => existsSync(c) && statSync(c).isFile() && SOURCE.test(c)) ?? null;
}

function clientGraph(): Set<string> {
  const all = DIRS.flatMap((d) => files(join(ROOT, d)));
  const queue = all.filter((f) => isClient(readFileSync(f, 'utf8')));
  const seen = new Set<string>(queue);
  while (queue.length) {
    const file = queue.pop()!;
    for (const spec of specifiers(readFileSync(file, 'utf8'))) {
      const next = resolveSpecifier(file, spec);
      if (next && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

describe('code the browser loads', () => {
  const graph = clientGraph();
  const rel = (f: string) => relative(ROOT, f);

  it('is found: the walk reaches the audit form and the hostname check it imports', () => {
    // The harness is live: a walk that found nothing would pass the check below by doing nothing.
    expect(graph.size).toBeGreaterThan(100);
    expect([...graph].map(rel)).toEqual(
      expect.arrayContaining(['components/v2/screens/home/AuditForm.tsx', 'lib/v2/hostname.ts']),
    );
  });

  it('has no lookbehind, which Safari before 16.4 cannot parse', () => {
    const hits = [...graph]
      .filter((f) => !TEST.test(f))
      .flatMap((f) =>
        readFileSync(f, 'utf8')
          .split('\n')
          .map((line, i) => ({ line, at: `${rel(f)}:${i + 1}` }))
          .filter(({ line }) => LOOKBEHIND.test(line))
          .map(({ at, line }) => `${at}  ${line.trim()}`),
      );
    expect(hits).toEqual([]);
  });

  it('would catch one: the check finds a lookbehind written as a literal and as a string', () => {
    expect(LOOKBEHIND.test(String.raw`const L = /^(?!-)[a-z]+(?<!-)$/;`)).toBe(true);
    expect(LOOKBEHIND.test(String.raw`new RegExp('(?<=\\.)')`)).toBe(true);
    expect(LOOKBEHIND.test(String.raw`/(?<name>x)/`)).toBe(false);
  });
});
