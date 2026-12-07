import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// The Inngest serve route (/api/webhooks/inngest) executes each audit STEP as its own HTTP
// invocation, so the route's function-duration ceiling bounds how long a single crawl step may run.
// On Vercel Hobby that defaults to ~60s, which kills large-site crawls (near the 500-page free cap)
// mid-run. With Vercel Pro we pin an explicit maxDuration so deep crawls can finish. Dropping this
// export silently re-breaks large audits in prod (unit tests can't catch the timeout) — this guard
// fails first.
const ROUTE = resolve(__dirname, '..', 'app/api/webhooks/inngest/route.ts');

describe('inngest serve route maxDuration', () => {
  it('exports a maxDuration high enough for large crawls, at most Vercel Pro’s 800 s', () => {
    // Strip comments first so a commented-out `// export const maxDuration = 300` cannot satisfy the
    // match (which would silently revert the route to the ~60s default).
    const src = readFileSync(ROUTE, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    const m = src.match(/export\s+const\s+maxDuration\s*=\s*(\d+)/);
    expect(
      m,
      'route must `export const maxDuration` so large crawls are not killed at the default 60s limit',
    ).toBeTruthy();
    const seconds = Number(m![1]);
    expect(seconds, 'maxDuration must be >= 300s for deep crawls').toBeGreaterThanOrEqual(300);
    // Vercel Pro with Fluid compute caps at 800 s (note 086: a 2,000-page check's build step needs the
    // margin); a higher value is rejected at deploy, so it fails here first. Without Fluid compute the
    // cap is 300 s, and the deploy of the change that raised this is what shows Fluid is on.
    expect(
      seconds,
      'maxDuration must stay <= 800s (Vercel Pro with Fluid compute)',
    ).toBeLessThanOrEqual(800);
  });
});

// The Inngest serve route is also where the worker's audit-failure reporter is wired to Sentry
// (the @crawlmouse/inngest package is intentionally Sentry-agnostic). If this wiring is dropped,
// permanently-failed audits silently stop emitting `signal: audit-failed` and the prod alert goes
// dark — with no other test failing. Pin it (comments stripped so a commented-out call can't pass).
describe('inngest serve route wires the audit-failure Sentry reporter', () => {
  function routeSrc(): string {
    return readFileSync(ROUTE, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
  }

  it('registers sentryAuditFailureReporter via setAuditFailureReporter', () => {
    const src = routeSrc();
    expect(
      /from\s*['"]@\/lib\/audit-failure-sentry['"]/.test(src),
      'route must import the Sentry reporter from @/lib/audit-failure-sentry',
    ).toBe(true);
    expect(
      /setAuditFailureReporter\s*\(\s*sentryAuditFailureReporter\s*\)/.test(src),
      'route must call setAuditFailureReporter(sentryAuditFailureReporter) so failed audits page',
    ).toBe(true);
  });

  it('pins the Node.js runtime (the audit worker / crawlee requires it; never Edge)', () => {
    expect(
      /export\s+const\s+runtime\s*=\s*['"]nodejs['"]/.test(routeSrc()),
      'route must export const runtime = "nodejs"',
    ).toBe(true);
  });
});
