import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { KEPT_PAGES, MAIL_PREVIEWS, PREVIEWS, ownsPath } from './pages';
import { API_WARMUPS, ONCE_GROUPS, parseOnceGroup, routesNamedIn } from './part';

/**
 * Before any test: request each preview route once, one at a time. `next dev` compiles a route on
 * its first request, and several compiling at once under the parallel workers has run past a
 * test's two minutes on CI (a page.goto timing out). Five minutes a route here, before any test's
 * clock starts (note 164). The routes, not each moment: a query string
 * reuses its route's compiled page.
 */
export default async function warmRoutes() {
  const base = `http://localhost:${process.env.VISUAL_PORT ?? 3130}`;
  const onceGroup = parseOnceGroup(process.env.VISUAL_ONCE_GROUP);
  // A visual-once job runs specs that open preview routes by name, not the share's preview lists:
  // it warms the routes its specs name, so none compiles cold during the checks (part.ts).
  const routes = onceGroup
    ? [
        ...new Set([
          ...ONCE_GROUPS[onceGroup].flatMap((f) =>
            routesNamedIn(readFileSync(fileURLToPath(new URL(`./${f}`, import.meta.url)), 'utf8')),
          ),
          // product-scroll.spec.ts opens the public Product page, which is not a preview route.
          ...(onceGroup === 'small' ? ['/product'] : []),
        ]),
      ]
    : [
        ...new Set([
          ...[...PREVIEWS, ...MAIL_PREVIEWS].map((p) => p.path.split('?')[0]!),
          ...KEPT_PAGES.flatMap((p) => [p.v1, p.v2]),
        ]),
      ];
  for (const route of routes) {
    const res = await fetch(`${base}${route}`, { signal: AbortSignal.timeout(300_000) });
    if (!res.ok) throw new Error(`${route} answered ${res.status} while warming`);
  }
  // The API routes a spec calls from a preview this share checks (part.ts, API_WARMUPS). Only the
  // route shards warm them: rule-breaks-controls.spec.ts, which calls the magic-link route, runs there.
  const apis = onceGroup ? [] : API_WARMUPS.filter((w) => ownsPath(w.page));
  for (const w of apis) {
    const res = await fetch(`${base}${w.route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(w.body),
      signal: AbortSignal.timeout(300_000),
    });
    const code = ((await res.json().catch(() => ({}))) as { code?: unknown }).code;
    if (res.status !== w.status || code !== w.code) {
      throw new Error(
        `${w.route} answered ${res.status} ${String(code)} while warming, not ${w.status} ${w.code}`,
      );
    }
  }
}
