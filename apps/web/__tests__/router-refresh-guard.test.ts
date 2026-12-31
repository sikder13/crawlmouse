import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// A page read again with a direct `router.refresh()` can come and not be drawn, so the reader looks at
// the old one until something else changes (components/v2/use-refresh.ts). The hook draws it.
const WEB = resolve(__dirname, '..');
const HOOK = 'components/v2/use-refresh.ts';

const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
/** A file that has the router and calls, passes on or takes out its refresh. */
const direct = (src: string) =>
  /\buseRouter\b/.test(code(src)) &&
  /\.\s*refresh\b|\{[^{}]*\brefresh\b[^{}]*\}\s*=\s*useRouter\(/.test(code(src));

const files = ['app', 'components', 'lib'].flatMap((dir) =>
  readdirSync(join(WEB, dir), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && /\.tsx?$/.test(f.name) && !/\.test\.tsx?$/.test(f.name))
    .map((f) => relative(WEB, join(f.parentPath, f.name))),
);

describe('the router-refresh guard', () => {
  it('finds a direct refresh in the hook and in no other file', () => {
    expect(files.filter((f) => direct(readFileSync(join(WEB, f), 'utf8')))).toEqual([HOOK]);
  });

  it.each([
    'const router = useRouter(); router.refresh();',
    'const r = useRouter(); start(() => r.refresh())',
    'const router = useRouter(); const saved = { onSaved: router.refresh };',
    'useRouter().refresh()',
    'const { push, refresh } = useRouter();',
  ])('reads %s as one', (src) => {
    expect(direct(src)).toBe(true);
  });

  it.each([
    'const router = useRouter(); // not router.refresh()',
    'const router = useRouter(); /* router.refresh() */ router.push(to)',
    'const router = useRouter(); const [, refresh] = useRefresh(); refresh();',
  ])('and %s as none', (src) => {
    expect(direct(src)).toBe(false);
  });
});
