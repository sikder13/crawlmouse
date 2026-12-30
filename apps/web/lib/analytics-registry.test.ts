import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FUNNEL_EVENTS } from './analytics-events';
import { EVENT_REGISTRY, NAMING_RULES, OTHER_EVENTS, type EventName } from './analytics-registry';

const WEB_ROOT = fileURLToPath(new URL('..', import.meta.url));

/** The event's name as a string literal: `'x'`, `"x"` or `` `x` ``. */
const quoted = (name: string) => new RegExp(`['"\`]${name.replace(/[-]/g, '\\-')}['"\`]`);

/** The app's source files that are not tests: what the unsent check sweeps. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.next' || entry === '__tests__') continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(path);
  }
  return out;
}

/**
 * The PostHog event names a source text writes at a send: the literal first argument of `track`,
 * `trackRaw`, `trackImpl`, `capture` or `captureServerEvent`, and an `event: '<name>'` property,
 * except on a log line (`console.` or `Sentry.` in it or the three lines above, or a `log` port) and a comment line. A name built with
 * `${}` is not a literal and is not read.
 */
function sentEventNames(text: string): string[] {
  const out = new Set<string>();
  const call =
    /\b(?:track|trackRaw|trackImpl|capture|captureServerEvent)\(\s*(['"`])([^'"`$\n]+)\1/g;
  for (const m of text.matchAll(call)) out.add(m[2]!);
  const lines = text.split('\n');
  const prop = /(?:^|[{,\s])event:\s*(['"`])([^'"`$\n]+)\1/g;
  const LOG = /console\.|Sentry\.|\blog\s*[(:]/;
  lines.forEach((line, i) => {
    const context = lines.slice(Math.max(0, i - 3), i + 1).join('\n');
    if (LOG.test(context) || /^\s*(\*|\/\/|\/\*)/.test(line)) return;
    for (const m of line.matchAll(prop)) out.add(m[2]!);
  });
  return [...out];
}

/** The names in `texts` with no registry row. */
function unregistered(texts: readonly string[], registry: Record<string, unknown>): string[] {
  return [...new Set(texts.flatMap(sentEventNames))].filter((n) => !Object.hasOwn(registry, n));
}

describe('the events registry (CC-41 D6)', () => {
  const names = Object.keys(EVENT_REGISTRY);

  it('has one entry per FUNNEL_EVENTS and OTHER_EVENTS name, and no other', () => {
    const all = [...FUNNEL_EVENTS, ...OTHER_EVENTS];
    expect([...names].sort()).toEqual([...all].sort());
    expect(names).toHaveLength(all.length);
  });

  it('names each sender at a file that holds the event name as a literal', () => {
    for (const name of names as EventName[]) {
      for (const s of EVENT_REGISTRY[name].senders) {
        const path = join(WEB_ROOT, s.file);
        expect(existsSync(path), `${name}: ${s.file} does not exist`).toBe(true);
        expect(readFileSync(path, 'utf8'), `${name}: ${s.file}`).toMatch(quoted(name));
      }
    }
  });

  it('records an event as unsent only when no source file outside the list names it', () => {
    const files = ['app', 'components', 'lib']
      .flatMap((d) => sourceFiles(join(WEB_ROOT, d)))
      .filter(
        (f) => !f.endsWith('lib/analytics-events.ts') && !f.endsWith('lib/analytics-registry.ts'),
      );
    const texts = files.map((f) => readFileSync(f, 'utf8'));
    const unsent = (names as EventName[]).filter((n) => EVENT_REGISTRY[n].senders.length === 0);
    expect(unsent.length).toBeGreaterThan(0);
    for (const name of unsent) {
      expect(
        texts.some((t) => quoted(name).test(t)),
        `${name} is named in the source`,
      ).toBe(false);
    }
  });

  it('has a row for every event name the app writes at a send (A-1)', () => {
    const texts = ['app', 'components', 'lib']
      .flatMap((d) => sourceFiles(join(WEB_ROOT, d)))
      .map((f) => readFileSync(f, 'utf8'));
    const found = texts.flatMap(sentEventNames);
    // The sweep reads the senders it is meant to: browser, server, payment and refusal events.
    for (const n of ['email-captured', 'check_started', 'payment_failed', 'security.refused']) {
      expect(found, n).toContain(n);
    }
    // It does not read log lines as events.
    expect(found).not.toContain('build.slow');
    expect(found).not.toContain('trial.fingerprint_hit');
    // The staging Supabase call counter's line (S-699): console.log only, never sent to PostHog.
    expect(found).not.toContain('supabase.calls');
    expect(unregistered(texts, EVENT_REGISTRY)).toEqual([]);
  });

  it('fails when an event written in the app has no registry row', () => {
    const fake = [
      "track('made_up_clicked', { a: 1 });",
      'await captureServerEvent(cookie, { event: "made_up_sent", distinctId: "d" });',
      "deps.capture('made_up_captured', who, {});",
    ].join('\n');
    expect(unregistered([fake], EVENT_REGISTRY).sort()).toEqual([
      'made_up_captured',
      'made_up_clicked',
      'made_up_sent',
    ]);
    expect(unregistered(["track('email-captured', {});"], EVENT_REGISTRY)).toEqual([]);
  });

  it('gives every row a sender, or the issue that plans one', () => {
    for (const name of names as EventName[]) {
      const e = EVENT_REGISTRY[name];
      if (e.senders.length > 0) continue;
      expect(e.plannedBy, `${name} has no sender and no plannedBy`).toMatch(/\S/);
    }
  });

  it('writes the naming rules down', () => {
    expect(NAMING_RULES.join('\n')).toMatch(/snake_case `object_action`.*past tense/);
    expect(NAMING_RULES.join('\n')).toMatch(/integer number of cents plus a currency/);
  });

  it('pairs a browser sender with the browser consent gate and id, and a server one with neither', () => {
    for (const name of names as EventName[]) {
      for (const s of EVENT_REGISTRY[name].senders) {
        if (s.side === 'browser') {
          expect(s.consent, name).toBe('browser');
          expect(s.distinctId.kind, name).toBe('browser');
        } else {
          expect(s.consent, name).not.toBe('browser');
          expect(s.distinctId.kind, name).not.toBe('browser');
        }
      }
    }
  });

  it('sends no server event a second time from the browser (A-2)', () => {
    const both = (names as EventName[]).filter((n) => {
      const sides = new Set(EVENT_REGISTRY[n].senders.map((s) => s.side));
      return sides.has('browser') && sides.has('server');
    });
    // The three whose browser and server senders are for different actions (a v1 mint and a v2
    // mint; the first login's trial and site, and the trial and site routes).
    expect(both.sort()).toEqual(['report_minted', 'site_added', 'trial_started']);
    for (const n of [
      'check_started',
      'check_finished',
      'report_viewed',
      'subscription_started',
    ] as const) {
      expect(
        EVENT_REGISTRY[n].senders.map((s) => s.side),
        n,
      ).not.toContain('browser');
    }
    // And no source file sends one through the browser's track() or trackRaw().
    const serverOnly = (names as EventName[]).filter((n) =>
      EVENT_REGISTRY[n].senders.every((s) => s.side === 'server'),
    );
    expect(serverOnly).toContain('check_started');
    const browserSend = /\btrack(?:Raw)?\(\s*['"`]([^'"`$\n]+)['"`]/g;
    const offenders = ['app', 'components', 'lib']
      .flatMap((d) => sourceFiles(join(WEB_ROOT, d)))
      .flatMap((f) =>
        [...readFileSync(f, 'utf8').matchAll(browserSend)]
          .map((m) => m[1]!)
          .filter((n) => (serverOnly as string[]).includes(n))
          .map((n) => `${f}: ${n}`),
      );
    expect(offenders).toEqual([]);
  });

  it('marks a survey trigger only where a browser sends the event', () => {
    const triggers = (names as EventName[]).filter((n) => EVENT_REGISTRY[n].surveyTrigger);
    expect(triggers.sort()).toEqual(['fix_done_confirmed', 'result_viewed']);
    for (const name of triggers) {
      expect(
        EVENT_REGISTRY[name].senders.some((s) => s.side === 'browser'),
        name,
      ).toBe(true);
    }
  });
});
