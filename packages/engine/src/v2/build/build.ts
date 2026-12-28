/**
 * buildCheck: from what the worker returned and what the database holds to the rows a finished check
 * writes (CC-20a). Pure and synchronous: no network, clock, randomness or environment, so CC-20b can
 * run it again on a retry and get the same rows.
 *
 * Order: read the batches → assemble pages and links → check the access tests and renders against the
 * planners → detect and grade (grade.ts) → the Check record → diff → lineage and usage → validate.
 *
 * Every row is parsed with its contract schema before it is returned (SPEC 06 Follow-ups: the writer
 * validates; the database does not hold these rules). A row that does not parse throws, naming the
 * collection, the row and the path.
 */
import {
  AccessTestSchema,
  ChangeSchema,
  CheckSchema,
  FixEventSchema,
  FixSchema,
  LinkEdgeSchema,
  MeasurementLineageSchema,
  PageResultSchema,
  UsageEventSchema,
} from '@crawlmouse/types/v2';
import { assemble } from './assemble.js';
import { readBatches } from './batches.js';
import { diffBuilt, diffInputsOf } from './diff.js';
import { gradeAssembled } from './grade.js';
import { lineagesOf, usageOf } from './lineage.js';
import { renderable } from '../render/sample.js';
import { builtHistory } from '../history/build.js';
import {
  emptyRootUrls,
  originalCandidates,
  plannedEmptyRoots,
  renderCandidates,
  sample,
} from './plan.js';
import { GRADE_VERSIONS, isReadablePoint } from './grade-versions.js';
import { decideStatus, type StatusDecision } from './status.js';
import { checkRecord, robotsText } from './record.js';
import { summariesOf } from './summaries.js';
import type { BuildInput, BuiltCheck } from './types.js';

/** What `valid` needs of a contract schema. */
interface Schema<T> {
  safeParse(
    value: unknown,
  ):
    | { success: true; data: T }
    | { success: false; error: { issues: readonly { path: PropertyKey[]; message: string }[] } };
}

function valid<T>(schema: Schema<T>, collection: string, rows: readonly unknown[]): T[] {
  return rows.map((row, i) => {
    const parsed = schema.safeParse(row);
    if (parsed.success) return parsed.data;
    const issue = parsed.error.issues[0]!;
    throw new Error(
      `buildCheck: ${collection}[${i}] is not a valid row: ${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`,
    );
  });
}

export function buildCheck(input: BuildInput): BuiltCheck {
  return buildCheckWithStatus(input).built;
}

/** The builder's phases, in the order they end. */
export const BUILD_PHASES = ['assemble', 'grade', 'diff', 'validate'] as const;
export type BuildPhase = (typeof BUILD_PHASES)[number];

/**
 * buildCheck's rows, and the status decision the check's status was taken from: the reasons it is
 * partial for and what it left unfinished, which the rows do not keep. R1 decides from it whether a
 * partial check continues later (continue.ts `decideContinue`). `ended` is told as each of
 * BUILD_PHASES ends, so a caller can time them; the builder reads no clock.
 */
export function buildCheckWithStatus(
  input: BuildInput,
  ended: (phase: BuildPhase) => void = () => {},
): {
  built: BuiltCheck;
  status: StatusDecision;
} {
  if (!GRADE_VERSIONS.includes(input.check.grade_version)) {
    throw new Error(
      `buildCheck: the check asks for grade ${input.check.grade_version}; this engine grades ${GRADE_VERSIONS.join(' or ')}`,
    );
  }
  const readablePoint = isReadablePoint(input.check.grade_version);
  const batches = readBatches(input.batches, input.check, input.lineage.worker_release);
  const assembledOf = assemble(input, batches);

  // An access test or a render the planners would not have asked for is refused: the rows would
  // claim a sample the check did not choose.
  const planned = sample(assembledOf);
  const sampled = new Set([...planned.stage1, ...planned.stage2].map((p) => p.url));
  for (const t of assembledOf.access_tests) {
    if (!sampled.has(t.page_url)) {
      throw new Error(
        `buildCheck: an access test of ${t.page_url}, which the sample does not hold`,
      );
    }
  }
  // A page the sample planned with no crawler test (a lost or unrun access batch) leaves it unfinished.
  const tested = new Set(
    assembledOf.access_tests.filter((t) => t.identity_role === 'crawler').map((t) => t.page_url),
  );
  const sampleDone = [...sampled].every((u) => tested.has(u));
  const status = sampleDone
    ? assembledOf.status
    : decideStatus(
        batches,
        [...assembledOf.status.unfinished, 'sample'],
        assembledOf.status.capped,
      );
  const assembled = sampleDone
    ? assembledOf
    : { ...assembledOf, status, coverage: { ...assembledOf.coverage, jobs: status.jobs } };
  // The graded phase renders sampled pages it may render (render/sample.ts `renderable`), or, at the
  // Readable-point grade version, any graded page it may render (build/readable-point.ts); the
  // empty-root phase the empty-root pages `selectEmptyRoots` picks from this crawl
  // (render/empty-root.ts); nothing else is admitted.
  const gradedPhase = new Set(
    renderCandidates(assembledOf, [...planned.stage1, ...planned.stage2], [], new Map(), {
      readablePoint,
    })
      .candidates.filter(renderable)
      .map((c) => c.url),
  );
  const emptyRoots = plannedEmptyRoots(assembledOf);
  // A page a fix was first found on is rendered on its re-check though the sample does not hold it
  // (render/originals.ts), when it is a graded page a render may ask for.
  const renderedOriginals = new Set(
    (input.render?.pages ?? []).flatMap((p) => (p.picked_for === 'original' ? [p.url] : [])),
  );
  const originals = new Set(
    renderedOriginals.size === 0
      ? []
      : originalCandidates(assembledOf, [...renderedOriginals])
          .filter(renderable)
          .map((c) => c.url),
  );
  for (const p of input.render?.pages ?? []) {
    if (!gradedPhase.has(p.url) && !emptyRoots.has(p.url) && !originals.has(p.url))
      throw new Error(
        `buildCheck: a render of ${p.url}, which neither the sample nor the empty-root picks hold`,
      );
  }

  ended('assemble');
  const robots = robotsText(batches.crawl, assembled.homepage_url);
  const graded = gradeAssembled(input, assembled, robots);
  ended('grade');
  const check = checkRecord(input, batches.crawl, batches.access, assembled, graded);
  const diff_inputs = diffInputsOf(
    input.check.page_cap,
    robots,
    graded.outcomes,
    assembled.status.jobs,
  );
  const repair_history =
    input.repair_history === undefined
      ? undefined
      : builtHistory(input.repair_history, {
          records: [
            ...graded.structure.map((record) => ({ family: 'structure' as const, record })),
            ...graded.access.detections.map((record) => ({ family: 'access' as const, record })),
            ...graded.grades.content_detections.map((record) => ({
              family: 'content' as const,
              record,
            })),
            ...graded.rendered.map((record) => ({ family: 'rendered' as const, record })),
          ],
          pages: graded.pages,
          assembled,
          empty_roots: emptyRootUrls(assembled),
          rows: new Map(batches.crawl.flatMap((b) => b.pages.map((p) => [p.url, p] as const))),
          render: input.render,
        });
  const diff = diffBuilt(input, { check, ...diff_inputs }, graded.outcomes, repair_history);
  const lineages = lineagesOf(input);
  const all = [...batches.crawl, ...batches.access];
  const usage = usageOf(input.site.account_id, check, all, input.render);
  const rendered = input.render
    ? {
        rendered: input.render.pages.filter((p) => p.rendered).length,
        not_rendered: input.render.pages.filter((p) => !p.rendered).length,
      }
    : null;
  ended('diff');

  const built: BuiltCheck = {
    check: valid(CheckSchema, 'check', [check])[0]!,
    page_results: valid(PageResultSchema, 'page_results', graded.pages),
    link_edges: valid(LinkEdgeSchema, 'link_edges', assembled.edges),
    access_tests: valid(AccessTestSchema, 'access_tests', assembled.access_tests),
    fixes: valid(FixSchema, 'fixes', diff.fixes),
    fix_events: valid(FixEventSchema, 'fix_events', diff.events),
    changes: valid(ChangeSchema, 'changes', diff.changes),
    lineages: {
      grading: valid(MeasurementLineageSchema, 'lineages.grading', [lineages.grading])[0]!,
      fetching: valid(MeasurementLineageSchema, 'lineages.fetching', [lineages.fetching])[0]!,
    },
    usage_event: usage === null ? null : valid(UsageEventSchema, 'usage_event', [usage])[0]!,
    diff_inputs,
    grades: graded.grades,
    summaries: summariesOf(
      check,
      assembled,
      graded,
      diff,
      { sitemap: input.seeds.filter((s) => s.source === 'sitemap').length },
      { crawl: batches.crawl.length, access: batches.access.length },
      rendered,
    ),
    ...(repair_history ? { repair_history } : {}),
  };
  ended('validate');
  return { built, status: assembled.status };
}

/**
 * A built check as JSON, the same bytes for the same input: Maps (in `grades`) as their entries in
 * key order, and nothing else rewritten. The golden test compares this with expected.json.
 */
export function serialiseBuilt(built: BuiltCheck): string {
  return `${JSON.stringify(
    built,
    (_key, value: unknown) =>
      value instanceof Map
        ? Object.fromEntries([...value.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : value instanceof Set
          ? [...value].sort()
          : value,
    2,
  )}\n`;
}
