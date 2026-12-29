#!/usr/bin/env node
// Lists the web and scripts tests that read the database schema, for scripts/prepush.sh.
//
// A test reads the schema when it, or a module it imports (directly or through other modules),
// names infra/supabase/migrations or infra/supabase/rollbacks: the PGlite harness applies every
// migration, and the inventory, contract, privilege and dry-run tests read the files or their
// directories. The list is computed from the tree on every run, so a new schema test is picked up
// without editing a list. Prints "<package>\t<test file relative to the package>" per line.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packages = { web: 'apps/web', scripts: 'scripts' };
const exts = ['.ts', '.tsx', '.mts', '.js', '.mjs'];
const schemaPath =
  /supabase\/migrations|supabase\/rollbacks|['"]supabase['"]\s*,\s*['"](migrations|rollbacks)['"]/;
const importRe =
  /(?:import|export)\s[^;'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)|import\s*['"]([^'"]+)['"]/g;

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.next', '.turbo', 'dist'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mts|js|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

const sources = new Map();
const source = (f) => {
  if (!sources.has(f)) sources.set(f, readFileSync(f, 'utf8'));
  return sources.get(f);
};
const isFile = (p) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};
function resolveSpec(from, spec) {
  let base;
  if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec);
  else if (spec.startsWith('@/')) base = path.join(root, 'apps/web', spec.slice(2));
  else return null;
  const bases = [base];
  if (/\.jsx?$/.test(base))
    bases.push(base.replace(/\.jsx?$/, '.ts'), base.replace(/\.jsx?$/, '.tsx'));
  for (const b of bases) {
    for (const c of [b, ...exts.map((e) => b + e), ...exts.map((e) => path.join(b, 'index' + e))]) {
      if (isFile(c)) return c;
    }
  }
  return null;
}
const deps = new Map();
function importsOf(f) {
  if (!deps.has(f)) {
    const out = new Set();
    for (const m of source(f).matchAll(importRe)) {
      const r = resolveSpec(f, m[1] || m[2] || m[3] || m[4]);
      if (r) out.add(r);
    }
    deps.set(f, out);
  }
  return deps.get(f);
}
const reads = new Map();
function readsSchema(f, stack = new Set()) {
  if (reads.has(f)) return reads.get(f);
  if (stack.has(f)) return false;
  stack.add(f);
  let v = schemaPath.test(source(f));
  if (!v) for (const d of importsOf(f)) if (readsSchema(d, stack)) v = true;
  stack.delete(f);
  reads.set(f, v);
  return v;
}

let total = 0;
for (const [pkg, dir] of Object.entries(packages)) {
  const pkgRoot = path.join(root, dir);
  const tests = walk(pkgRoot)
    .filter((f) => /\.test\.(ts|tsx|mts)$/.test(f))
    .filter((f) => readsSchema(f))
    .map((f) => path.relative(pkgRoot, f))
    .sort();
  for (const t of tests) console.log(pkg + '\t' + t);
  total += tests.length;
}
if (total === 0) {
  console.error('schema-tests: found no test that reads the schema; refusing to pass');
  process.exit(1);
}
