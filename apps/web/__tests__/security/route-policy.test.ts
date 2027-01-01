import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  ROUTE_POLICIES,
  isApiPath,
  isStateChanging,
  pathSegments,
  policiesForPath,
  policyForPath,
} from '../../lib/security/route-policy';
import { mechanismProblems, readsJsonBody, refusesWithoutSession } from './route-mechanism';
import {
  callPositions,
  exportedMethods,
  parseSource,
  readRoute,
  routeFolders,
} from './route-source';

const byRoute = new Map(ROUTE_POLICIES.map((p) => [p.route, p]));

describe('the route registry lists every route file once', () => {
  const onDisk = routeFolders();

  it('reads route files from disk (anti-vacuity)', () => {
    expect(onDisk.length).toBeGreaterThan(20);
    expect(onDisk).toContain('api/webhooks/stripe');
    expect(onDisk).toContain('login/verify');
  });

  it('every route file has a row', () => {
    expect(onDisk.filter((r) => !byRoute.has(r))).toEqual([]);
  });

  it('every row has a route file', () => {
    expect(ROUTE_POLICIES.map((p) => p.route).filter((r) => !onDisk.includes(r))).toEqual([]);
  });

  it('no route has two rows', () => {
    expect(ROUTE_POLICIES.length).toBe(byRoute.size);
  });

  it.each(ROUTE_POLICIES.map((p) => [p.route, p] as const))(
    '%s lists exactly the methods its file exports',
    (route, policy) => {
      expect([...policy.methods].sort()).toEqual(exportedMethods(readRoute(route)));
    },
  );

  it('every public row says why it needs no session', () => {
    const missing = ROUTE_POLICIES.filter((p) => p.class === 'public' && !p.reason?.trim());
    expect(missing.map((p) => p.route)).toEqual([]);
  });

  it('only public rows carry a reason, and only service and webhook rows a verifier', () => {
    for (const p of ROUTE_POLICIES) {
      expect(p.reason === undefined, p.route).toBe(p.class !== 'public');
      expect(p.verifier === undefined, p.route).toBe(
        p.class !== 'service' && p.class !== 'webhook',
      );
    }
  });
});

describe('the route finder sees every file Next serves as a route handler', () => {
  it.each(['route.ts', 'route.tsx', 'route.js', 'route.jsx'])('%s', (name) => {
    const dir = mkdtempSync(join(tmpdir(), 'routes-'));
    try {
      mkdirSync(join(dir, 'api', 'probe'), { recursive: true });
      writeFileSync(join(dir, 'api', 'probe', name), 'export async function POST() {}');
      writeFileSync(join(dir, 'api', 'probe', 'helper.ts'), '');
      expect(routeFolders(dir)).toEqual(['api/probe']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the export reader sees each spelling a route uses', () => {
  it.each([
    ['export async function POST() {}', ['POST']],
    ['export function GET() {}\nexport async function DELETE() {}', ['DELETE', 'GET']],
    ['const handler = () => null;\nexport { handler as GET, handler as POST };', ['GET', 'POST']],
    ['export const { GET, POST, PUT } = serve({});', ['GET', 'POST', 'PUT']],
    ['export const PATCH = () => null;', ['PATCH']],
    ['export const runtime = "nodejs";\nexport const maxDuration = 300;', []],
  ])('%s', (src, methods) => {
    expect(exportedMethods(parseSource(src))).toEqual(methods);
  });
});

describe('each route source shows the mechanism its class requires', () => {
  it.each(ROUTE_POLICIES.map((p) => [`${p.route} (${p.class})`, p] as const))('%s', (_, policy) => {
    expect(
      mechanismProblems(readRoute(policy.route), policy.class, policy.verifier, {
        bodyAfterMembership: policy.bodyAfterMembership === true,
      }),
    ).toEqual([]);
  });

  it('a route that answers 401 after asking for the session is registered as user or member', () => {
    const misfiled = ROUTE_POLICIES.filter(
      (p) =>
        p.class !== 'user' && p.class !== 'member' && refusesWithoutSession(readRoute(p.route)),
    );
    expect(misfiled.map((p) => p.route)).toEqual([]);
  });

  it('the 401 reading finds the signed-in routes (anti-vacuity)', () => {
    expect(refusesWithoutSession(readRoute('api/verify/start'))).toBe(true);
    expect(refusesWithoutSession(readRoute('api/audits/start'))).toBe(false);
  });

  it("the tRPC router defines queries and no mutation, as trpc/[trpc]'s reason says", () => {
    const router = parseSource(
      readFileSync(resolve(__dirname, '../../lib/trpc/router.ts'), 'utf8'),
    );
    expect(callPositions(router, 'query').length).toBeGreaterThan(0);
    expect(callPositions(router, 'mutation')).toEqual([]);
    expect(callPositions(router, 'subscription')).toEqual([]);
  });
});

describe('the mechanism checks fail on the code they guard against', () => {
  const check = (
    src: string,
    cls: Parameters<typeof mechanismProblems>[1],
    verifier?: string,
    options?: Parameters<typeof mechanismProblems>[3],
  ) => mechanismProblems(parseSource(src), cls, verifier, options);

  it('user: the session is read before any service-role call', () => {
    const ok = `export async function POST() { const { data: { user } } = await sb.auth.getUser(); const a = supabaseAdmin(); }`;
    const late = `export async function POST() { const a = supabaseAdmin(); await sb.auth.getUser(); }`;
    const none = `export async function POST() { const a = supabaseAdmin(); }`;
    const commented = `// sb.auth.getUser()\nexport async function POST() { const a = supabaseAdmin(); }`;
    expect(check(ok, 'user')).toEqual([]);
    expect(check(late, 'user')).toEqual(['calls supabaseAdmin() before getUser() (1 call)']);
    expect(check(none, 'user')).toEqual(['never calls getUser()']);
    expect(check(commented, 'user')).toEqual(['never calls getUser()']);
  });

  it('user: sessionUser() is the session read only as imported from lib/supabase/session-user', () => {
    const from = (spec: string) => `import { sessionUser } from '${spec}';\n`;
    const shared = from('@/lib/supabase/session-user');
    const ok = `export async function GET() { const { user } = await sessionUser(); const a = supabaseAdmin(); }`;
    const late = `export async function GET() { const a = supabaseAdmin(); await sessionUser(); }`;
    expect(check(shared + ok, 'user')).toEqual([]);
    expect(check(shared + late, 'user')).toEqual([
      'calls supabaseAdmin() before getUser() (1 call)',
    ]);
    expect(check(from('@/lib/other') + ok, 'user')).toEqual(['never calls getUser()']);
    expect(check(ok, 'user')).toEqual(['never calls getUser()']);
    expect(check(`${shared}export async function GET() {}`, 'user')).toEqual([
      'never calls getUser()',
    ]);
  });

  it('user: lib/supabase/session-user asks auth.getUser(), and never getSession()', () => {
    // getSession() returns the cookie's user without asking the Auth server. Its name is looked for as
    // an identifier or a string, so an alias, a destructuring or `auth['getSession']` is found too.
    const reads = (src: string) => {
      const found = { authGetUser: 0, getSession: 0 };
      const visit = (node: ts.Node) => {
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === 'getUser' &&
          ts.isPropertyAccessExpression(node.expression.expression) &&
          node.expression.expression.name.text === 'auth'
        ) {
          found.authGetUser += 1;
        }
        if ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && node.text === 'getSession')
          found.getSession += 1;
        ts.forEachChild(node, visit);
      };
      visit(parseSource(src, 'session-user.ts'));
      return found;
    };
    const file = resolve(__dirname, '../../lib/supabase/session-user.ts');
    expect(reads(readFileSync(file, 'utf8'))).toEqual({ authGetUser: 1, getSession: 0 });

    // A comment neither satisfies the check nor fails it.
    expect(reads('// s.auth.getUser()')).toEqual({ authGetUser: 0, getSession: 0 });
    expect(reads('/* not getSession() */ s.auth.getUser();')).toEqual({
      authGetUser: 1,
      getSession: 0,
    });
    for (const src of [
      's.auth.getSession();',
      "s.auth['getSession']();",
      'const { getSession } = s.auth;',
    ])
      expect(reads(src), src).toEqual({ authGetUser: 0, getSession: 1 });
  });

  it('member: the membership check runs before any service-role call', () => {
    const ok = `export async function POST() { await sb.auth.getUser(); await sb.rpc('is_member', { p_account: a }); supabaseAdmin(); }`;
    const late = `export async function POST() { await sb.auth.getUser(); supabaseAdmin(); await sb.rpc('is_member', {}); }`;
    const none = `export async function POST() { await sb.auth.getUser(); supabaseAdmin(); }`;
    expect(check(ok, 'member')).toEqual([]);
    expect(check(late, 'member')).toEqual(['calls supabaseAdmin() before the membership check']);
    expect(check(none, 'member')).toEqual(['never checks membership through rpc()']);
  });

  it('webhook: the signature is verified before the route uses the payload', () => {
    const imports = `import { applyEvent } from '@/lib/apply';\nimport { stripe } from '@/lib/stripe';\n`;
    const ok = `${imports}export async function POST(req) { const raw = await req.text(); const e = stripe.webhooks.constructEvent(raw, s, k); await applyEvent(e); }`;
    const late = `${imports}export async function POST(req) { const raw = await req.text(); await applyEvent(raw); stripe.webhooks.constructEvent(raw, s, k); }`;
    const parsed = `${imports}export async function POST(req) { const b = await req.json(); stripe.webhooks.constructEvent(b, s, k); }`;
    expect(check(ok, 'webhook', 'constructEvent')).toEqual([]);
    expect(check(late, 'webhook', 'constructEvent')).toEqual([
      'calls applyEvent() before constructEvent()',
    ]);
    expect(check(parsed, 'webhook', 'constructEvent')).toEqual([
      'parses the request body with json() or formData()',
      'calls req.json() before constructEvent()',
    ]);
    const viaClient = `${imports}export async function POST(req) { const raw = await req.text(); const u = JSON.parse(raw); await stripe.customers.update(u.id, {}); stripe.webhooks.constructEvent(raw, s, k); }`;
    expect(check(viaClient, 'webhook', 'constructEvent')).toEqual([
      'calls JSON.parse() before constructEvent()',
      'calls stripe.customers.update() before constructEvent()',
    ]);
    const viaAlias = `${imports}export async function POST(req) { const raw = await req.text(); const body = await req.clone().json(); const customers = stripe.customers; await customers.update(body.id, {}); stripe.webhooks.constructEvent(raw, s, k); }`;
    expect(check(viaAlias, 'webhook', 'constructEvent')).toEqual([
      'calls req.clone().json() before constructEvent()',
      'calls customers.update() before constructEvent()',
    ]);
  });

  it('webhook (inngest): every export is handled by serve() from inngest/next', () => {
    const ok = `import { serve } from 'inngest/next';\nexport const { GET, POST, PUT } = serve({});`;
    const extra = `import { serve } from 'inngest/next';\nexport const { GET, PUT } = serve({});\nexport async function POST() {}`;
    const other = `import { serve } from './not-inngest';\nexport const { POST } = serve({});`;
    expect(check(ok, 'webhook', 'serve')).toEqual([]);
    expect(check(extra, 'webhook', 'serve')).toEqual(['exports POST that serve() does not handle']);
    expect(check(other, 'webhook', 'serve')).toEqual(['does not import serve from inngest/next']);
  });

  it('member, body after membership: a body read before member_role is a problem, in each form', () => {
    const route = (before: string, after = '') =>
      `async function readCapped(r) { const x = r.body.getReader(); return x; }\nexport async function POST(req) { const sb = await supabaseServer(); await sb.auth.getUser(); ${before} const { data } = await sb.rpc('member_role', { p_account: a }); ${after} }`;
    const strict = (src: string) => check(src, 'member', undefined, { bodyAfterMembership: true });
    expect(strict(route('', 'const raw = await readCapped(req);'))).toEqual([]);
    expect(
      strict(route('', 'const f = await req.formData(); const t = await req.text();')),
    ).toEqual([]);
    const forms: Record<string, string> = {
      'a helper given the request': 'const raw = await readCapped(req);',
      'req.json()': 'const b = await req.json();',
      'req.formData()': 'const f = await req.formData();',
      'req.arrayBuffer()': 'const b = await req.arrayBuffer();',
      'req.text()': 'const t = await req.text();',
      'req.blob()': 'const b = await req.blob();',
      'req.body': 'const s = req.body;',
    };
    for (const [name, read] of Object.entries(forms)) {
      expect(strict(route(read)), name).toEqual([
        'reads the request body before the membership check (1 read)',
      ]);
    }
    // A getReader() call on the stream: `req.body` and `.getReader()` are both reads.
    expect(strict(route('const r = req.body.getReader();'))).toEqual([
      'reads the request body before the membership check (2 reads)',
    ]);
    // A route whose row does not opt in reads the account it names from its body, as most do.
    expect(check(route('const raw = await readCapped(req);'), 'member')).toEqual([]);
  });

  it('only member rows say the body follows membership', () => {
    const wrong = ROUTE_POLICIES.filter((p) => p.bodyAfterMembership && p.class !== 'member');
    expect(wrong.map((p) => p.route)).toEqual([]);
    expect(ROUTE_POLICIES.filter((p) => p.bodyAfterMembership).map((p) => p.route)).toContain(
      'api/agency/brand',
    );
  });

  it('operator: requireOperator runs before any service-role client or body read', () => {
    const ok = `export async function POST(req) { const proof = await requireOperator(await supabaseServer()); if (!proof) return notFound(); const body = await readBody(req); consoleStore(proof); }`;
    const late = `export async function POST(req) { const s = consoleStore(p); const a = supabaseAdmin(); const b = consoleAdmin(p); await requireOperator(sb); }`;
    const bodyFirst = `export async function POST(req) { const body = await readBody(req); const f = await req.formData(); await requireOperator(sb); }`;
    const none = `export async function POST(req) { const a = supabaseAdmin(); }`;
    const commented = `// requireOperator(sb)\nexport async function POST() { consoleStore(p); }`;
    expect(check(ok, 'operator')).toEqual([]);
    expect(check(late, 'operator')).toEqual([
      'calls supabaseAdmin(), consoleAdmin() or consoleStore() before requireOperator() (3 calls)',
      'builds a client with supabaseAdmin() or createClient() (1 call); an operator route reaches the service role through consoleAdmin() or consoleStore()',
    ]);
    expect(check(bodyFirst, 'operator')).toEqual([
      'reads the request body before requireOperator() (2 reads)',
    ]);
    expect(check(none, 'operator')).toEqual(['never calls requireOperator()']);
    expect(check(commented, 'operator')).toEqual(['never calls requireOperator()']);
  });

  it('operator: a client built by the route itself is refused, before or after requireOperator', () => {
    const gate = `const proof = await requireOperator(await supabaseServer()); if (!proof) return notFound();`;
    const variants = {
      admin: `${gate} const admin = supabaseAdmin();`,
      created: `${gate} const s = supabaseConsoleStore(createClient(url, key), proof.userId);`,
      member: `${gate} const s = supabase.createClient(url, key);`,
      discarded: `await requireOperator(await supabaseServer()); const c = createClient(url, key); const a = supabaseAdmin();`,
    };
    const problem = (n: number) =>
      `builds a client with supabaseAdmin() or createClient() (${n} call${n === 1 ? '' : 's'}); an operator route reaches the service role through consoleAdmin() or consoleStore()`;
    for (const [name, body] of Object.entries(variants)) {
      expect(check(`export async function POST(req) { ${body} }`, 'operator'), name).toEqual([
        problem(name === 'discarded' ? 2 : 1),
      ]);
    }
  });

  it('operator: an import from the service-role modules is refused, whatever name it binds (review SEC-2)', () => {
    const file = 'api/internal/checks/[id]/rerun/route.ts';
    const gated = (imports: string, body = '') =>
      mechanismProblems(
        parseSource(
          `${imports}\nexport async function POST(req) { const proof = await requireOperator(await supabaseServer()); if (!proof) return notFound(); ${body} }`,
          file,
        ),
        'operator',
      );
    const problem = (specs: string[]) =>
      `imports from @/lib/supabase/admin or @supabase/supabase-js (${specs.join(', ')}); an operator route reaches the service role through consoleAdmin() or consoleStore()`;
    // The reviewer's probe: both modules, aliased, so no call is named supabaseAdmin or createClient.
    expect(
      gated(
        `import { supabaseAdmin as sa } from '@/lib/supabase/admin';\nimport { createClient as cc } from '@supabase/supabase-js';`,
        `sa(); supabaseConsoleStore(cc(url, key), 'x');`,
      ),
    ).toEqual([problem(['@/lib/supabase/admin', '@supabase/supabase-js'])]);
    const refused: Record<string, [string, string]> = {
      namespace: [`import * as admin from '@/lib/supabase/admin';`, '@/lib/supabase/admin'],
      default: [`import sb from '@supabase/supabase-js';`, '@supabase/supabase-js'],
      typeOnly: [
        `import type { SupabaseClient } from '@supabase/supabase-js';`,
        '@supabase/supabase-js',
      ],
      sideEffect: [`import '@/lib/supabase/admin';`, '@/lib/supabase/admin'],
      extension: [
        `import { supabaseAdmin as a } from '@/lib/supabase/admin.ts';`,
        '@/lib/supabase/admin.ts',
      ],
      index: [
        `import { supabaseAdmin as a } from '@/lib/supabase/admin/index';`,
        '@/lib/supabase/admin/index',
      ],
      relative: [
        `import { supabaseAdmin as a } from '../../../../../../lib/supabase/admin';`,
        '../../../../../../lib/supabase/admin',
      ],
      relativeDotted: [
        `import { supabaseAdmin as a } from './../../../../../../lib/supabase/../supabase/admin.js';`,
        './../../../../../../lib/supabase/../supabase/admin.js',
      ],
      aliasDotted: [
        `import { supabaseAdmin as a } from '@/lib/supabase/../supabase/admin';`,
        '@/lib/supabase/../supabase/admin',
      ],
      subpath: [
        `import { createClient as c } from '@supabase/supabase-js/dist/module/index.js';`,
        '@supabase/supabase-js/dist/module/index.js',
      ],
      reExport: [
        `export { supabaseAdmin as a } from '@/lib/supabase/admin';`,
        '@/lib/supabase/admin',
      ],
      dynamic: ['', '@/lib/supabase/admin'],
      required: ['', '@supabase/supabase-js'],
    };
    const bodies: Record<string, string> = {
      dynamic: `const m = await import('@/lib/supabase/admin');`,
      required: `const m = require('@supabase/supabase-js');`,
    };
    for (const [name, [imports, spec]] of Object.entries(refused)) {
      expect(gated(imports, bodies[name]), name).toEqual([problem([spec])]);
    }
    // Neighbouring modules, and a relative path that resolves elsewhere, pass.
    const allowed = [
      `import { supabaseServer } from '@/lib/supabase/server';`,
      `import { createServerClient } from '@supabase/ssr';`,
      `import { supabaseAdmin } from '@/lib/supabase/administrator';`,
      `import { x } from '@supabase/supabase-jsx';`,
      `import { supabaseAdmin } from '../../../../../lib/supabase/admin';`,
      `import { consoleAdmin } from '@/lib/v2/ops/operator';`,
    ];
    for (const imports of allowed) expect(gated(imports), imports).toEqual([]);
  });

  it('service: the credential is checked before any service-role call', () => {
    const ok = `export async function POST(req) { if (!timingSafeEqual(a, b)) return; supabaseAdmin(); }`;
    const late = `export async function POST(req) { supabaseAdmin(); timingSafeEqual(a, b); }`;
    expect(check(ok, 'service', 'timingSafeEqual')).toEqual([]);
    expect(check(late, 'service', 'timingSafeEqual')).toEqual([
      'calls supabaseAdmin() before timingSafeEqual()',
    ]);
  });
});

describe('the registry finds the row a request path reaches', () => {
  it.each([
    ['/api/billing/checkout', 'api/billing/checkout'],
    ['/api/billing/checkout/', 'api/billing/checkout'],
    ['/api//billing///checkout', 'api/billing/checkout'],
    ['/api/billing/%63heckout', 'api/billing/checkout'],
    ['/api/audits/6f1c2a8e-0000-4000-8000-000000000000/cancel', 'api/audits/[id]/cancel'],
    ['/api/reports/abc123/white-label', 'api/reports/[slug]/white-label'],
    // Next decodes a dynamic segment's value after matching, so an encoded slash stays inside it.
    ['/api/reports/a%2Fb/claim', 'api/reports/[slug]/claim'],
    ['/api/audits/6f1c2a8e%2Fx/cancel', 'api/audits/[id]/cancel'],
    ['/api/trpc/audits.getById', 'api/trpc/[trpc]'],
    // Vercel's router serves a dynamic route in any case, so the lookup matches in any case too.
    ['/API/reports/abc/visibility', 'api/reports/[slug]/visibility'],
    ['/Api/audits/6f1c2a8e-0000-4000-8000-000000000000/CANCEL', 'api/audits/[id]/cancel'],
    ['/api/REPORTS/abc/mine', 'api/reports/[slug]/mine'],
    ['/API/webhooks/stripe', 'api/webhooks/stripe'],
    ['/billing', 'billing'],
    ['/login/verify', 'login/verify'],
    ['/robots.txt', 'robots.txt'],
  ])('%s → %s', (path, route) => {
    expect(policyForPath(path)?.route).toBe(route);
  });

  it.each([
    '/api/billing',
    '/api/billing/checkout/extra',
    '/api/audits//cancel',
    '/api/%E0%A4%A',
    '/api/audits/%ZZ/cancel',
    '/billing/checkout',
    '/robotsXtxt',
  ])('%s matches no row', (path) => {
    expect(policyForPath(path)).toBeUndefined();
  });

  it("each row's own path matches that row alone: no two rows overlap", () => {
    // A static route's path also matches a dynamic sibling's pattern, so this catches the overlap Next
    // would settle by preferring the static route, and the lookup would settle by registry order.
    // A route group's segment is not in the URL.
    const samples = (route: string) =>
      [
        route
          .replace(/\([^)]*\)\//g, '')
          .replace(/\[\[?\.\.\.[^\]]+\]\]?/g, 'a/b')
          .replace(/\[[^\]]+\]/g, 'sample'),
      ].map((p) => `/${p}`);
    for (const p of ROUTE_POLICIES) {
      for (const path of samples(p.route)) {
        expect(
          policiesForPath(path).map((r) => r.route),
          path,
        ).toEqual([p.route]);
      }
    }
  });

  it('decodes each segment on its own, and gives up on one that does not decode', () => {
    expect(pathSegments('/api/reports/a%2Fb/claim/')).toEqual(['api', 'reports', 'a/b', 'claim']);
    expect(pathSegments('/api/audits/%ZZ/cancel')).toBeUndefined();
  });

  it('an /api path is recognised decoded, encoded, or undecodable', () => {
    for (const p of ['/api/x', '/%61pi/x', '/api/%ZZ', '/API/x', '/Api/%ZZ'])
      expect(isApiPath(p), p).toBe(true);
    for (const p of ['/apix', '/login', '/', '/%ZZ/api/x']) expect(isApiPath(p), p).toBe(false);
  });

  it('every method but GET, HEAD and OPTIONS is a state change, an unknown one included', () => {
    for (const m of ['POST', 'put', 'Patch', 'DELETE', 'QUERY', 'PROPFIND'])
      expect(isStateChanging(m), m).toBe(true);
    for (const m of ['GET', 'head', 'OPTIONS']) expect(isStateChanging(m), m).toBe(false);
  });
});

describe('cross-site refusal covers every state change a session or a visitor can be made to send', () => {
  it('every state-changing user, member or operator route takes the strict rule', () => {
    const open = ROUTE_POLICIES.filter(
      (p) =>
        (p.class === 'user' || p.class === 'member' || p.class === 'operator') &&
        p.methods.some(isStateChanging) &&
        p.origin !== 'strict',
    );
    expect(open.map((p) => p.route)).toEqual([]);
  });

  it('the strict rule is on exactly these routes', () => {
    expect(
      ROUTE_POLICIES.filter((p) => p.origin === 'strict')
        .map((p) => p.route)
        .sort(),
    ).toEqual([
      'api/account',
      'api/account/delete/confirm',
      'api/account/email',
      'api/account/email/confirm',
      'api/account/email/undo',
      'api/account/restore',
      'api/agency-trial',
      'api/agency/brand',
      'api/alert-rules',
      'api/audits/[id]/cancel',
      'api/audits/[id]/reaudit',
      'api/auth/logout',
      'api/billing/cancel',
      'api/billing/checkout',
      'api/billing/portal',
      'api/billing/pro-trial/start',
      'api/billing/seats',
      'api/billing/upgrade',
      'api/checks/[id]/cancel',
      'api/checks/[id]/claim',
      'api/feedback',
      'api/fixes/[id]/done',
      'api/fixes/[id]/email-developer',
      'api/fixes/[id]/retest',
      'api/incidents/[id]/state',
      'api/integrations/webhook',
      'api/internal/accounts/[id]/sign-in-link',
      'api/internal/checks/[id]/replay',
      'api/internal/checks/[id]/rerun',
      'api/internal/search',
      'api/me',
      'api/report-files/[id]/share',
      'api/report-files/confirm',
      'api/report-files/decline',
      'api/report-files/pause',
      'api/report-files/schedules/site/[siteId]',
      'api/report-files/schedules/site/[siteId]/client',
      'api/report-files/schedules/site/[siteId]/confirm',
      'api/report-files/schedules/site/[siteId]/resume',
      'api/reports',
      'api/reports/[slug]/claim',
      'api/reports/[slug]/logo',
      'api/reports/[slug]/share-control',
      'api/reports/[slug]/view',
      'api/reports/[slug]/visibility',
      'api/reports/[slug]/white-label',
      'api/seats',
      'api/seats/accept',
      'api/seats/id/[id]',
      'api/seats/id/[id]/resend',
      'api/seats/switch',
      'api/sites',
      'api/sites/[id]',
      'api/sites/[id]/alert-route',
      'api/sites/[id]/alert-rules',
      'api/sites/[id]/checks',
      'api/sites/[id]/deploy-hook',
      'api/sites/[id]/manual-look',
      'api/sites/[id]/watched-pages',
      'api/verify/check/[id]',
      'api/verify/start',
    ]);
  });

  it('a public route says it reads the session exactly when its source calls getUser()', () => {
    for (const p of ROUTE_POLICIES.filter((r) => r.class === 'public')) {
      expect(p.session === 'optional', p.route).toBe(
        callPositions(readRoute(p.route), 'getUser').length > 0,
      );
    }
    for (const p of ROUTE_POLICIES.filter((r) => r.class !== 'public'))
      expect(p.session, p.route).toBeUndefined();
  });

  it('a state-changing public route that reads the session takes an origin rule', () => {
    // The middleware guards API routes only. /login/verify, outside /api, checks the same strict rule
    // in its own POST, which its source must show.
    const CHECKS_ITS_OWN = ['login/verify'];
    expect(callPositions(readRoute('login/verify'), 'isSameOrigin').length).toBeGreaterThan(0);
    const open = ROUTE_POLICIES.filter(
      (p) =>
        p.session === 'optional' &&
        p.methods.some(isStateChanging) &&
        p.origin === 'any' &&
        !CHECKS_ITS_OWN.includes(p.route),
    );
    expect(open.map((p) => p.route)).toEqual([]);
  });

  it('webhook and service routes take no origin rule: their callers are not our pages', () => {
    const wrong = ROUTE_POLICIES.filter(
      (p) => (p.class === 'webhook' || p.class === 'service') && p.origin !== 'any',
    );
    expect(wrong.map((p) => p.route)).toEqual([]);
  });

  it('a route with no state-changing method takes no origin rule, and only API routes take one', () => {
    const idle = ROUTE_POLICIES.filter(
      (p) =>
        p.origin !== 'any' && (!p.methods.some(isStateChanging) || !p.route.startsWith('api/')),
    );
    expect(idle.map((p) => p.route)).toEqual([]);
  });

  it('a route that requires a JSON body reads one, and takes an origin rule', () => {
    for (const p of ROUTE_POLICIES.filter((r) => r.jsonBody)) {
      expect(readsJsonBody(readRoute(p.route)), p.route).toBe(true);
      expect(p.origin, p.route).not.toBe('any');
    }
  });

  it('every public route that changes state from a JSON body takes the lenient rule and the JSON rule', () => {
    const missing = ROUTE_POLICIES.filter(
      (p) =>
        p.class === 'public' &&
        p.methods.some(isStateChanging) &&
        readsJsonBody(readRoute(p.route)) &&
        !(p.origin === 'lenient' && p.jsonBody),
    );
    expect(missing.map((p) => p.route)).toEqual([]);
  });
});
