/**
 * Issue #669: every sprint switch supports `preview`.
 *
 * Two halves. The scan reads the source files, scripts/golive/env-classes.ts and turbo.json, and fails
 * on a switch in none of the lists below, and on a function that reads a sprint switch and has no check
 * in SPRINT. The cases then run each of those checks, over the code the app runs, not a stand-in.
 *
 * Adding a sprint switch: add it to SPRINT, with each function that reads it and, for each, a check
 * that calls the real code for a person. The older lists are closed: a new switch does not go there.
 *
 * What the scan sees in source: the spellings of scripts/golive/env-scan.ts for any name, and for a
 * `V2_` name also a property of any object, a destructured key and a string literal.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  OPTIONAL_ENV,
  PLATFORM_ENV,
  READ_BY_LIBRARIES,
  REQUIRED_ENV,
  SWITCH_FLAGS,
  TEST_ONLY_ENV,
  WORKER_FLY_ENV,
} from '../../../../scripts/golive/env-classes';
import { REPO_ROOT, readsIn, sourceFiles } from '../../../../scripts/golive/env-scan';
import {
  dailyLookDeps,
  engineOn,
  manualLookDepsOver,
  pagesDeps,
  robotsDeps,
} from './monitor/look-wiring';

type Env = Readonly<Record<string, string | undefined>>;
type Person = string | null | undefined;
/** Whether the feature is on for a person: a user id, or null or undefined when signed out. */
type Check = (env: Env, person: Person) => boolean | Promise<boolean>;

const LISTED = '00000000-0000-4000-8000-00000000000a';
const UNLISTED = '00000000-0000-4000-8000-00000000000b';
const ACCOUNT = '00000000-0000-4000-8000-0000000000a1';
const OTHER_ACCOUNT = '00000000-0000-4000-8000-0000000000a2';

/**
 * The seats of an account whose one active seat is the person's, if there is one. The listed user also
 * holds a removed seat there and an active one elsewhere, and neither counts. looks.db.test.ts asks the
 * same of the real schema.
 */
function seatsOf(person: Person): SupabaseClient {
  const seats: Record<string, string>[] = [
    { id: 's1', account_id: ACCOUNT, status: 'removed', user_id: LISTED },
    { id: 's2', account_id: OTHER_ACCOUNT, status: 'active', user_id: LISTED },
    ...(person ? [{ id: 's3', account_id: ACCOUNT, status: 'active', user_id: person }] : []),
  ];
  const query = (rows: Record<string, string>[]) => ({
    select: () => query(rows),
    eq: (column: string, value: string) => query(rows.filter((r) => r[column] === value)),
    in: (column: string, values: string[]) =>
      query(rows.filter((r) => values.includes(r[column]!))),
    limit: async (n: number) => ({ data: rows.slice(0, n), error: null }),
  });
  return { from: () => query(seats) } as unknown as SupabaseClient;
}

/** Each sprint switch, the functions that read it (`file#function`), and what each decides. */
const SPRINT: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, Check>>>>>> =
  {
    V2_MONITORING_ENGINE: {
      'apps/web/lib/v2/sprint-flags.ts#monitoringEngine': {
        engineOn: (env, person) => engineOn(env, seatsOf(person), ACCOUNT),
        'the hourly read': (env, person) => robotsDeps(env, seatsOf(person)).on(ACCOUNT),
        'the watched pages': (env, person) => pagesDeps(env, seatsOf(person)).on(ACCOUNT),
        'the manual look': (env, person) => manualLookDepsOver(env, seatsOf(person)).on(ACCOUNT),
        'the daily look': (env, person) =>
          dailyLookDeps(env, seatsOf(person))?.on(ACCOUNT) ?? false,
      },
    },
  };

/** The billing switches, the owner's alone: the one exclusion from the rule. */
const BILLING_EXCLUDED = ['V2_AGENCY_SALES', 'V2_BILLING', 'V2_BILLING_ONLY_USER'];

/** Switches from before the sprint, which keep their own values. */
const PRE_SPRINT = [
  'V2_PIPELINE',
  'V2_ACCOUNT_DOOR',
  'V2_CHECKS_PUBLIC',
  'V2_HIDE_FEATURES',
  'V2_READABLE_POINT',
  'V2_AI_LETTER_THREE_PARTS',
  'V2_FAIR_RULES',
  'V2_RECOVERY_NOTICES',
  'V2_WITHHELD_EMAIL',
  'V2_PREVIEW_ON_NEXT_START',
  'ENGINE_V2',
  'AI_READINESS_EXTRACTION',
  'CRAWL_PAUSED',
];

/** Optional variables that hold a value (a list, a secret, a number, an address), not a switch. */
const SETTINGS = [
  'V2_SPRINT_PREVIEW_USERS',
  'ADMIN_SECRET',
  'DEPLOY_HOOK_SECRET',
  'CRAWL_WALL_CLOCK_MS',
  'FOUNDER_NOTIFY_TO',
  'HOMEPAGE_FETCH_TIMEOUT_MS',
  'INNGEST_AUDIT_CONCURRENCY',
  'INNGEST_CHECK_CONCURRENCY',
  'INNGEST_ALERT_CONCURRENCY',
  'INNGEST_SUMMARY_CONCURRENCY',
  'INNGEST_COMPETITOR_CONCURRENCY',
  'INNGEST_SENTINEL_CONCURRENCY',
  'INNGEST_ENV',
  'NEXT_PUBLIC_POSTHOG_HOST',
  'SENTRY_AUTH_TOKEN',
  'SENTRY_ENVIRONMENT',
  'SENTRY_RELEASE',
  'SIGNIN_CANARY_TO',
  'RENDER_MAX_BROWSER_SECONDS_PER_CHECK',
  'RENDER_MAX_BROWSER_SECONDS_PER_DAY',
  'RENDER_MAX_IN_FLIGHT',
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_BROWSER_RENDERING_TOKEN',
];

const V2_NAME = /^V2_[A-Z0-9_]+$/;

interface Found {
  name: string;
  where: string;
  /** `file#function` for a name found in source. */
  reader?: string;
}

/** The names in a source file, each with the top-level declaration it is in. */
function namesIn(file: string, source: string): Found[] {
  const sf = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const lineOf = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  const found = new Map<string, Found>();
  const add = (name: string, line: number) => {
    const at = sf.statements.find((s) => lineOf(s.getStart(sf)) <= line && line <= lineOf(s.end));
    const named =
      at && ts.isVariableStatement(at)
        ? at.declarationList.declarations[0]?.name
        : at && (ts.isFunctionDeclaration(at) || ts.isClassDeclaration(at))
          ? at.name
          : undefined;
    const reader = `${file}#${named?.getText(sf) ?? 'top level'}`;
    found.set(`${name}:${line}`, { name, where: `${file}:${line}`, reader });
  };
  for (const r of readsIn(source, file)) add(r.name, r.line);
  const visit = (n: ts.Node): void => {
    const key = ts.isPropertyAccessExpression(n)
      ? n.name
      : ts.isBindingElement(n)
        ? (n.propertyName ?? n.name)
        : n;
    if (
      (ts.isStringLiteralLike(key) || (key !== n && ts.isIdentifier(key))) &&
      V2_NAME.test(key.text)
    ) {
      add(key.text, lineOf(key.getStart(sf)));
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return [...found.values()];
}

const has = (o: object, name: string) => Object.hasOwn(o, name);

/** Names whose class says what they are. A `V2_` name is asked about whatever its class. */
const classedAsNoSwitch = (name: string): boolean =>
  !V2_NAME.test(name) &&
  [
    ...Object.values(REQUIRED_ENV),
    PLATFORM_ENV,
    TEST_ONLY_ENV,
    WORKER_FLY_ENV,
    READ_BY_LIBRARIES,
  ].some((names) => has(names, name));

const LISTS = [BILLING_EXCLUDED, PRE_SPRINT, SETTINGS];

/** What the scan reports: a switch in no list, and a reader of a sprint switch with no check. */
function problems(found: readonly Found[]): string[] {
  return found.flatMap(({ name, where, reader }) => {
    if (has(SPRINT, name)) {
      return reader === undefined || has(SPRINT[name]!, reader)
        ? []
        : [`${name} is read by ${reader} (${where}), which has no preview check in SPRINT`];
    }
    if (LISTS.some((list) => list.includes(name)) || classedAsNoSwitch(name)) return [];
    return [`${name} (${where}) is not registered: a sprint switch goes in SPRINT`];
  });
}

const inSource: Found[] = sourceFiles().flatMap((f) =>
  namesIn(f, readFileSync(join(REPO_ROOT, f), 'utf8')),
);
const inClasses: Found[] = [
  ...Object.values(REQUIRED_ENV),
  OPTIONAL_ENV,
  SWITCH_FLAGS,
  PLATFORM_ENV,
  TEST_ONLY_ENV,
  WORKER_FLY_ENV,
]
  .flatMap((names) => Object.keys(names))
  .map((name) => ({ name, where: 'scripts/golive/env-classes.ts' }));
const inTurbo: Found[] = (
  JSON.parse(readFileSync(join(REPO_ROOT, 'turbo.json'), 'utf8')) as {
    tasks: { build: { env: string[] } };
  }
).tasks.build.env.map((name) => ({ name, where: 'turbo.json' }));

/** [what, the switch's value, the preview list, the person, whether it is on] */
type Case = readonly [string, string | undefined, string | undefined, Person, boolean];
const CASES: readonly Case[] = [
  ...[undefined, '', ' ', '0', '2', '11', 'true', 'on', 'PREVIEW', 'previews'].map(
    (value): Case => [`off at ${JSON.stringify(value)}`, value, LISTED, LISTED, false],
  ),
  ...['1', ' 1\n'].flatMap((value): Case[] => [
    [`on for a listed user at ${JSON.stringify(value)}`, value, LISTED, LISTED, true],
    [`on for an unlisted user at ${JSON.stringify(value)}`, value, LISTED, UNLISTED, true],
    [`on with no list at ${JSON.stringify(value)}`, value, undefined, UNLISTED, true],
    [`on signed out (null) at ${JSON.stringify(value)}`, value, undefined, null, true],
    [`on signed out (undefined) at ${JSON.stringify(value)}`, value, undefined, undefined, true],
  ]),
  ['on in preview for a listed user', 'preview', LISTED, LISTED, true],
  ['on in " preview\\n" for a listed user', ' preview\n', LISTED, LISTED, true],
  ['on in preview for the second listed', 'preview', `someone, ${LISTED} `, LISTED, true],
  ['off in preview for an unlisted user', 'preview', LISTED, UNLISTED, false],
  ['off in preview signed out (null)', 'preview', LISTED, null, false],
  ['off in preview signed out (undefined)', 'preview', LISTED, undefined, false],
  ['off in preview with an unset list', 'preview', undefined, LISTED, false],
  ['off in preview with an empty list', 'preview', '', LISTED, false],
  ['off in preview with a list of blanks', 'preview', ' , ,', LISTED, false],
  ['off in preview, blank list, signed out', 'preview', ' , ,', null, false],
  ['off in preview for a prefix of a listed id', 'preview', LISTED, LISTED.slice(0, -1), false],
  ['off in preview for a longer id', 'preview', LISTED, `${LISTED}0`, false],
  ['off in preview for another case', 'preview', LISTED, LISTED.toUpperCase(), false],
  ['off in preview for a listed email', 'preview', 'qa@qa.lab.crawlmouse.com', LISTED, false],
];

const outcome = (name: string, check: Check, [, value, users, person]: Case) =>
  check({ [name]: value, V2_SPRINT_PREVIEW_USERS: users }, person);

/** The cases a check gets wrong. */
async function failures(name: string, check: Check): Promise<string[]> {
  const wrong: string[] = [];
  for (const c of CASES) if ((await outcome(name, check, c)) !== c[4]) wrong.push(c[0]);
  return wrong;
}

const CHECKS = Object.entries(SPRINT).flatMap(([name, readers]) =>
  Object.values(readers).flatMap((checks) =>
    Object.entries(checks).map(([what, check]) => ({ name, what, check })),
  ),
);

describe.each(CHECKS)('$name: $what', ({ name, check }) => {
  it.each(CASES)('is %s', async (...c) => {
    expect(await outcome(name, check, c)).toBe(c[4]);
  });
});

describe('the scan', () => {
  it('finds no unregistered switch, and no sprint switch read without a preview check', () => {
    expect(problems([...inSource, ...inClasses, ...inTurbo])).toEqual([]);
  });

  it('finds each sprint switch in all three places, and each older name in env-classes.ts', () => {
    const source = new Set(inSource.map((f) => f.name));
    const classes = new Set(inClasses.map((f) => f.name));
    const turbo = new Set(inTurbo.map((f) => f.name));
    for (const name of Object.keys(SPRINT)) {
      expect([source.has(name), classes.has(name), turbo.has(name)], name).toEqual([
        true,
        true,
        true,
      ]);
    }
    expect(LISTS.flat().filter((n) => !classes.has(n))).toEqual([]);
  });

  it('finds each registered reader, with at least one check', () => {
    const readers = new Set(inSource.map((f) => `${f.name} ${f.reader}`));
    for (const [name, of] of Object.entries(SPRINT)) {
      expect(Object.keys(of), name).not.toEqual([]);
      for (const [reader, checks] of Object.entries(of)) {
        expect(readers.has(`${name} ${reader}`), `${name} ${reader}`).toBe(true);
        expect(Object.keys(checks), reader).not.toEqual([]);
      }
    }
  });

  it('puts no name in two lists', () => {
    const all = [...Object.keys(SPRINT), ...LISTS.flat()];
    expect(all.length).toBe(new Set(all).size);
  });

  it.each([
    ['env.X', 'export const f = (env: E) => env.V2_NEW;'],
    ['another object', 'export function f(e: E) { return e.V2_NEW; }'],
    ['an element access', "export const f = (e: E) => e['V2_NEW'];"],
    ['a destructured key', 'export function f(e: E) { const { V2_NEW: on } = e; return on; }'],
    ['a name held in a constant', "const NAME = 'V2_NEW';"],
    ['a name without V2_', 'export const f = (env: E) => env.NEW_SCREEN;'],
  ])('reports an unregistered switch read as %s', (_, source) => {
    const reported = problems(namesIn('apps/web/lib/new.ts', source));
    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatch(/^(V2_NEW|NEW_SCREEN) \(apps\/web\/lib\/new\.ts:1\) is not reg/);
  });

  it('reports an unregistered switch that only env-classes.ts or turbo.json names', () => {
    expect(problems([{ name: 'V2_NEW', where: 'turbo.json' }])).toHaveLength(1);
    expect(problems([{ name: 'V2_AGENCY_SALES_2', where: 'turbo.json' }])).toHaveLength(1);
  });

  it('reports a second reader of a registered switch, which could take only `1`', () => {
    const source = "export const engineUi = (env: E) => env.V2_MONITORING_ENGINE === '1';";
    expect(problems(namesIn('apps/web/lib/new.ts', source))).toEqual([
      'V2_MONITORING_ENGINE is read by apps/web/lib/new.ts#engineUi (apps/web/lib/new.ts:1), which has no preview check in SPRINT',
    ]);
  });

  it('does not count a comment', () => {
    expect(namesIn('a.ts', '// env.V2_NEW\n/** `V2_NEW` */\nexport const a = 1;')).toEqual([]);
  });
});

describe('the cases', () => {
  it('fail a switch that only accepts `1`', async () => {
    expect(await failures('V2_NEW', (env) => env.V2_NEW?.trim() === '1')).toEqual([
      'on in preview for a listed user',
      'on in " preview\\n" for a listed user',
      'on in preview for the second listed',
    ]);
  });

  it('fail a switch whose preview is on for everyone', async () => {
    const check: Check = (env) => ['1', 'preview'].includes(env.V2_NEW?.trim() ?? '');
    expect(await failures('V2_NEW', check)).toEqual(
      CASES.filter((c) => c[1]?.trim() === 'preview' && !c[4]).map((c) => c[0]),
    );
  });

  it('fail a switch that looks for the id inside the list as text', async () => {
    const check: Check = (env, person) =>
      env.V2_NEW?.trim() === '1' ||
      (env.V2_NEW?.trim() === 'preview' &&
        !!person &&
        (env.V2_SPRINT_PREVIEW_USERS ?? '').includes(person));
    expect(await failures('V2_NEW', check)).toEqual(['off in preview for a prefix of a listed id']);
  });
});
