import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import { WEB_ROOT, parseTokens } from '../../__tests__/v2/_lib/tokens-css';
import { MOTION, type MotionEntry } from './motion';

const ENTRIES = Object.entries(MOTION) as [string, MotionEntry][];

const tokens = new Map(
  parseTokens()
    .filter((t) => t.block === 'root')
    .map((t) => [t.name, t.value]),
);

/** "0.5s" or "500ms" as milliseconds. */
const ms = (v: string) =>
  v.endsWith('ms') ? Number(v.slice(0, -2)) : Number(v.slice(0, -1)) * 1000;

describe('the motion inventory', () => {
  it.each(ENTRIES)('%s: a duration taken from a token equals the token', (_, m) => {
    const t = m.token;
    if (t?.duration) expect(m.duration_ms).toBe(ms(tokens.get(t.duration)!));
    if (t?.easing) expect(m.easing).toBe(tokens.get(t.easing));
  });

  it('names only tokens that exist', () => {
    for (const [, m] of ENTRIES) {
      const t = m.token;
      for (const name of [t?.duration, t?.easing].filter(Boolean)) {
        expect(tokens.has(name!), name).toBe(true);
      }
    }
  });

  it('has nothing that lasts longer than the slowest token, so nothing runs on and on', () => {
    const longest = Math.max(
      ...[...tokens.entries()].filter(([k]) => k.startsWith('--v2-motion-')).map(([, v]) => ms(v)),
    );
    for (const [name, m] of ENTRIES) {
      // The one exception, the approved Running 3 file's: pinned below to stop at the end.
      if (name === 'mapBreathes') continue;
      expect(m.duration_ms, name).toBeLessThanOrEqual(longest);
    }
  });

  it('the running map breathes at the time its entry says, and stops once the check has ended', () => {
    const css = readFileSync(
      join(WEB_ROOT, 'components', 'v2', 'map', 'RunMap.module.css'),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, '');
    const b = MOTION.mapBreathes;
    expect(css).toMatch(
      new RegExp(
        `animation:\\s*v2RunBreathe\\s+${b.duration_ms / 1000}s\\s+${b.easing}\\s+infinite;`,
      ),
    );
    const stop = /\.final \.glow,\s*\.final \.edges\s*\{\s*animation:\s*none;\s*\}/;
    expect(css).toMatch(stop);
  });
});

describe('the CSS transitions on the audit-flow screens', () => {
  const dir = join(WEB_ROOT, 'components', 'v2', 'screens');
  const sheets = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.css'))
    // The approved Home (note 057) is a marketing page, not the audit flow, and its hover and
    // pill transitions are the design's own; reduced motion turns them off with the rest of it.
    // The approved Product page (note 030) is a marketing page on the same palette, likewise,
    // and so is the approved Pricing page (note 091, `pricing-hifi.html`): its card, button and
    // switch transitions are pinned against that file by tests/visual/pricing-motion.spec.ts.
    // The blog, research, guides and author pages (issue 424) are marketing pages too: their card
    // hover (a 2px lift, the hairline darkening, in 150ms) is pinned by blog-screens.test.tsx, which
    // also checks reduced motion removes every transition and transform there.
    .filter(
      (f) =>
        !f.startsWith(`home${sep}`) &&
        !f.startsWith(`product${sep}`) &&
        !f.startsWith(`pricing${sep}`) &&
        !f.startsWith(`blog${sep}`),
    )
    .map((f) => ({
      file: f,
      css: readFileSync(join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
    }));
  const declared = sheets.flatMap(({ file, css }) =>
    [...css.matchAll(/([^{}]+)\{[^{}]*?transition(?:-property)?:\s*([^;]+);/g)].map((m) => ({
      file,
      rule: m[1]!.trim(),
      value: m[2]!.trim(),
    })),
  );
  const transitionOf = (m: MotionEntry, property: string) =>
    `${property} ${m.duration_ms}ms ${m.easing}`;

  it('finds the transitions it pins, so a rename cannot make it pass by finding none', () => {
    expect(declared.length).toBeGreaterThan(1);
  });

  it('gives the map dimming at the end the timing its entry says', () => {
    const value = (rule: string) => declared.find((d) => d.rule === rule)?.value;
    expect(value('.map')).toBe(transitionOf(MOTION.mapDims, 'opacity'));
  });

  it('has no other transition, and none on anything but transform or opacity', () => {
    const pinned = new Set([transitionOf(MOTION.mapDims, 'opacity'), 'none']);
    for (const d of declared)
      expect(pinned.has(d.value), `${d.file} ${d.rule}: ${d.value}`).toBe(true);
  });
});
