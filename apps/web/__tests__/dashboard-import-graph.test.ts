import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * GUARD (issue #739): what /dashboard/v2 loads at start. The page reached the engine's root (and with it
 * the crawler), the engine's pipeline entry (and with it the rendering code) and the check's
 * background job, for one function or one number each. This walks the page's static import graph and
 * holds the paths that were cut.
 *
 * What it follows: `import … from`, `export … from` and a bare `import '…'`, through `@/`, relative
 * specifiers and the workspace packages' `exports`. A type-only import or re-export is erased and is
 * not followed, nor is one whose every name is marked `type`. `import('…')` is not followed: it loads
 * nothing at start. An npm package is recorded by name and not entered.
 *
 * Two paths remain, and the last cases name the modules that hold them: the pipeline entry, and
 * through it the rendering code, by way of three modules that read other values of it; and
 * inngest/check.ts by way of page-cap.ts. A module that joins either list fails here.
 */

const WEB = resolve(__dirname, '..');
const REPO = resolve(WEB, '../..');
const PAGE = 'apps/web/app/dashboard/v2/page.tsx';
const EXTENSIONS = ['', '.ts', '.tsx', '.mjs', '.js', '/index.ts', '/index.tsx'];

const ENGINE_ROOT = 'packages/engine/src/index.ts';
const PIPELINE_ENTRY = 'packages/engine/src/v2/pipeline-surface.ts';
const CHECK_JOB = 'inngest/check.ts';
const LIMITS = 'apps/web/lib/v2/pipeline/limits.ts';

/** Each workspace package's entry points (its name and `exports` subpaths), to source files. */
const WORKSPACE = new Map<string, string>(
  [...readdirSync(join(REPO, 'packages')).map((d) => `packages/${d}`), 'inngest'].flatMap((dir) => {
    const manifest = join(REPO, dir, 'package.json');
    if (!existsSync(manifest)) return [];
    const pkg = JSON.parse(readFileSync(manifest, 'utf8')) as {
      name: string;
      exports?: Record<string, string | { import: string }>;
    };
    return Object.entries(pkg.exports ?? {}).map(([sub, target]): [string, string] => [
      sub === '.' ? pkg.name : `${pkg.name}/${sub.slice(2)}`,
      join(REPO, dir, typeof target === 'string' ? target : target.import),
    ]);
  }),
);

/** The file a specifier names, or null for an npm package. Throws when one of ours names no file. */
function resolveSpecifier(from: string, spec: string): string | null {
  const entry = WORKSPACE.get(spec);
  if (entry !== undefined) return entry;
  let base: string;
  if (spec.startsWith('@/')) base = join(WEB, spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(dirname(from), spec);
  else if (spec.startsWith('@crawlmouse/')) throw new Error(`${from}: no entry point '${spec}'`);
  else return null;
  // The engine writes `./x.js` for `./x.ts`.
  for (const b of base.endsWith('.js') ? [base.slice(0, -3), base] : [base]) {
    for (const ext of EXTENSIONS) {
      if (existsSync(b + ext) && statSync(b + ext).isFile()) return b + ext;
    }
  }
  throw new Error(`${from}: cannot resolve '${spec}'`);
}

const allTypes = (names: ts.NodeArray<ts.ImportSpecifier | ts.ExportSpecifier>): boolean =>
  names.length > 0 && names.every((n) => n.isTypeOnly);

/** The specifiers a module's text loads when it is loaded. */
function valueSpecifiers(text: string): string[] {
  const src = ts.createSourceFile('m.tsx', text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  return src.statements.flatMap((s) => {
    if (ts.isImportDeclaration(s)) {
      const clause = s.importClause;
      const named = clause?.namedBindings;
      if (clause?.isTypeOnly) return [];
      if (clause && !clause.name && named && ts.isNamedImports(named) && allTypes(named.elements))
        return [];
      return [(s.moduleSpecifier as ts.StringLiteral).text];
    }
    if (ts.isExportDeclaration(s) && s.moduleSpecifier) {
      if (s.isTypeOnly) return [];
      if (s.exportClause && ts.isNamedExports(s.exportClause) && allTypes(s.exportClause.elements))
        return [];
      return [(s.moduleSpecifier as ts.StringLiteral).text];
    }
    return [];
  });
}

interface Graph {
  /** Each file reached, as a repository path, with the files of the graph that import it. */
  importers: Map<string, Set<string>>;
  /** The npm packages (and `node:` built-ins) the graph names. */
  packages: Set<string>;
}

function graphOf(entry: string): Graph {
  const importers = new Map<string, Set<string>>([[entry, new Set()]]);
  const packages = new Set<string>();
  const queue = [entry];
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    if (!/\.(tsx?|mjs|js)$/.test(file)) continue;
    for (const spec of valueSpecifiers(readFileSync(join(REPO, file), 'utf8'))) {
      const found = resolveSpecifier(join(REPO, file), spec);
      if (found === null) {
        packages.add(spec);
        continue;
      }
      const next = relative(REPO, found);
      const known = importers.get(next);
      if (known) known.add(file);
      else {
        importers.set(next, new Set([file]));
        queue.push(next);
      }
    }
  }
  return { importers, packages };
}

const isHeavy = (file: string): boolean =>
  file === ENGINE_ROOT ||
  file === PIPELINE_ENTRY ||
  file === CHECK_JOB ||
  file.startsWith('packages/engine/src/crawler') ||
  file.startsWith('packages/engine/src/v2/render/');

const heavyOf = (g: Graph): string[] => [...g.importers.keys()].filter(isHeavy).sort();
const importersOf = (g: Graph, file: string): string[] => [...(g.importers.get(file) ?? [])].sort();

const dashboard = graphOf(PAGE);

describe('GUARD: what /dashboard/v2 loads at start', () => {
  it('walks the page: it reaches both screens and the modules whose imports were cut', () => {
    for (const file of [
      'apps/web/components/v2/screens/dashboard/DashboardScreen.tsx',
      'apps/web/components/v2/screens/dashboard-pro/ProDashboardScreen.tsx',
      'apps/web/lib/v2/monitor/slack.ts',
      'apps/web/lib/v2/pipeline/ids.ts',
      'apps/web/lib/v2/account/sites-store.ts',
      'packages/engine/src/ssrf-guard.ts',
      'packages/engine/src/v2/diff/ids.ts',
      'inngest/full-render-time.ts',
    ]) {
      expect(dashboard.importers.has(file), file).toBe(true);
    }
  });

  it('sees each heavy module from a file that does reach it', () => {
    expect(heavyOf(graphOf(ENGINE_ROOT))).toContain('packages/engine/src/crawler.ts');
    expect(graphOf(ENGINE_ROOT).packages.has('crawlee')).toBe(true);
    expect(heavyOf(graphOf(PIPELINE_ENTRY))).toContain('packages/engine/src/v2/render/run.ts');
    expect(heavyOf(graphOf(LIMITS))).toContain(CHECK_JOB);
  });

  it('follows value imports and passes over the erased ones', () => {
    expect(
      valueSpecifiers(
        [
          "import a from './a';",
          "import { type B, c } from './c';",
          "import { type D } from './d';",
          "import type { E } from './e';",
          "export { f } from './f';",
          "export type { G } from './g';",
          "export { type H } from './h';",
          "export * from './i';",
          "import './j';",
          "const k = () => import('./k');",
        ].join('\n'),
      ),
    ).toEqual(['./a', './c', './f', './i', './j']);
  });

  it('does not reach the crawler: not the engine root, crawler.ts or crawlee', () => {
    expect(dashboard.importers.has(ENGINE_ROOT)).toBe(false);
    expect([...dashboard.importers.keys()].filter((f) => /engine\/src\/crawler/.test(f))).toEqual(
      [],
    );
    expect([...dashboard.packages].filter((p) => /^(crawlee|@crawlee\/)/.test(p))).toEqual([]);
  });

  it.each([
    'packages/engine/src/ssrf-guard.ts',
    'packages/engine/src/v2/diff/ids.ts',
    'inngest/full-render-time.ts',
    'apps/web/lib/v2/pipeline/deploy-bucket.ts',
    'apps/web/lib/v2/pipeline/ids.ts',
    'apps/web/lib/v2/pipeline/cancel-cause.ts',
    'apps/web/lib/v2/monitor/slack.ts',
  ])('%s loads no crawler, rendering or background-job module', (file) => {
    expect(heavyOf(graphOf(file))).toEqual([]);
  });

  it.each(['inngest/full-render-time.ts', 'apps/web/lib/v2/pipeline/deploy-bucket.ts'])(
    '%s imports nothing, as its header says',
    (file) => {
      expect(graphOf(file).importers.size).toBe(1);
      expect(graphOf(file).packages.size).toBe(0);
    },
  );

  it('sites-store.ts, ids.ts, request.ts and big-line.ts do not import limits.ts', () => {
    const direct = importersOf(dashboard, LIMITS);
    for (const file of [
      'apps/web/lib/v2/account/sites-store.ts',
      'apps/web/lib/v2/pipeline/ids.ts',
      'apps/web/lib/v2/pipeline/request.ts',
      'apps/web/lib/v2/pipeline/big-line.ts',
    ]) {
      expect(dashboard.importers.has(file), file).toBe(true);
      expect(direct, file).not.toContain(file);
    }
  });

  it('still reaches the pipeline entry, from these three modules and no other', () => {
    expect(importersOf(dashboard, PIPELINE_ENTRY)).toEqual([
      'apps/web/lib/v2/pipeline/request.ts', // canonicalizeUrl
      'apps/web/lib/v2/readable-point.ts', // gradeVersionOf
      'apps/web/lib/v2/view/packet-reason.ts', // PACKETS
    ]);
  });

  it('still reaches the background job, by page-cap.ts reading limits.ts and no other way', () => {
    expect(importersOf(dashboard, CHECK_JOB)).toEqual([LIMITS]);
    expect(importersOf(dashboard, LIMITS)).toEqual(['apps/web/lib/v2/pipeline/page-cap.ts']);
  });
});
