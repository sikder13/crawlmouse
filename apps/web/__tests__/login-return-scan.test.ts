import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

// A page that sends a signed-out person to a bare `/login` loses the page they asked for: after
// sign-in they land on the dashboard. Every such redirect goes through `loginPath(<this page>)`
// (lib/auth/login-path.ts). This scan reads the source under app/ and components/ and fails on a
// bare one. It reads text, so it sees the spellings below and not, say, a path built elsewhere and
// passed in a variable.
const BARE = [
  /\bredirect\(\s*(['"`])\/login\1\s*(?:as\s+\w+\s*)?\)/,
  /\bnew URL\(\s*(['"`])\/login\1\s*,/,
  /\blocation\.(?:href\s*=|assign\(|replace\()\s*(['"`])\/login\1/,
];
const bare = (src: string): string[] =>
  src.split('\n').filter((line) => BARE.some((re) => re.test(line)));

// v1's /dashboard is held to main's file by a hash (app/dashboard/v2/page.test.tsx), and the page it
// would carry is /dashboard, which is where sign-in lands without one. It keeps its bare redirect.
const KEEPS_BARE: Record<string, number> = { 'app/dashboard/page.tsx': 1 };

const root = resolve(__dirname, '..');
function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* sources(p);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) yield p;
  }
}

describe('no signed-out redirect drops the page asked for', () => {
  it('the matcher catches each spelling, and passes the ones that carry a target', () => {
    for (const hit of [
      "  if (!user) redirect('/login');",
      'redirect("/login")',
      'redirect(`/login`)',
      "redirect( '/login' as Route )",
      "return NextResponse.redirect(new URL('/login', req.url));",
      'NextResponse.redirect(new URL("/login", origin))',
      "window.location.href = '/login';",
      'location.assign("/login")',
      'window.location.replace(`/login`)',
    ]) {
      expect(bare(hit), hit).toEqual([hit]);
    }
    for (const pass of [
      "redirect(loginPath('/alerts'))",
      "redirect('/login?next=%2Falerts')",
      "new URL('/login?error=missing_token', url.origin)",
      "redirect('/loginx')",
      "const LOGIN = '/login';",
    ]) {
      expect(bare(pass), pass).toEqual([]);
    }
  });

  it('app/ and components/ hold none', () => {
    const found: string[] = [];
    let files = 0;
    for (const dir of ['app', 'components']) {
      for (const f of sources(join(root, dir))) {
        files++;
        const lines = bare(readFileSync(f, 'utf8'));
        const rel = relative(root, f);
        if (rel in KEEPS_BARE) {
          // The exemption names a count, so it cannot hide a second bare redirect, or outlive the first.
          expect(lines.length, rel).toBe(KEEPS_BARE[rel]);
          continue;
        }
        for (const line of lines) found.push(`${rel}: ${line.trim()}`);
      }
    }
    expect(files).toBeGreaterThan(100); // the walk read the tree, not an empty directory
    expect(found).toEqual([]);
  });
});
