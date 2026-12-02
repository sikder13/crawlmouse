/**
 * Backfill `coverage.links_not_all_held` on the checks built before it was kept (e1 note 035), so
 * their audit pages read the edges into error pages and not the whole link graph (#259).
 *
 *   tsx scripts/ops/backfill-links-held.ts --db-url-env DB_URL [--yes] [--yes-production] [--limit N]
 *
 * A dry run by default: it prints, per graded check that has no count, its pages, its edges and the
 * count it would store, and changes nothing. `--yes` stores them. Production also needs
 * `--yes-production` (scripts/db/target.ts); the owner runs it, staging first.
 *
 * The count is the engine's (`linksNotAllHeldCount`, packages/engine/src/v2/build/links-held.ts) over
 * the check's stored pages and edges: what the build stores for a new check, and what the audit pages
 * count today for an old one, so no page changes what it says. The write sets only that one key, and
 * only where it is still absent (`not coverage ? 'links_not_all_held'`): a second run, or two at once,
 * store nothing more, and every run computes the same number from the same rows.
 */
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { linksNotAllHeldCount } from '../../packages/engine/src/v2/build/links-held';
import type { Db } from '../db/db';
import { openTarget } from '../db/target';

export interface Counted {
  checkId: string;
  pages: number;
  edges: number;
  count: number;
  /** Whether this run stored it: false on a dry run, and where another run stored it first. */
  written: boolean;
}

type PageRow = {
  url: string;
  final_url: string | null;
  status_code: number;
  is_html: boolean;
  links_read: boolean;
  links_out: number;
};

/** The graded checks with no count, oldest first, and for each the count from its stored rows. */
export async function backfill(
  db: Db,
  { write, limit }: { write: boolean; limit?: number },
): Promise<Counted[]> {
  const checks = await db.query<{ id: string }>(
    `select id from public.checks
      where status in ('finished', 'partial') and coverage is not null
        and not (coverage ? 'links_not_all_held')
      order by queued_at, id
      ${limit === undefined ? '' : `limit ${Math.max(0, Math.floor(limit))}`}`,
  );
  const out: Counted[] = [];
  for (const { id } of checks) {
    const pages = await db.query<PageRow>(
      `select url, final_url, status_code, is_html, links_read, links_out
         from public.page_results where check_id = $1`,
      [id],
    );
    const edges = await db.query<{ from_url: string; to_url: string }>(
      `select from_url, to_url from public.link_edges where check_id = $1`,
      [id],
    );
    const count = linksNotAllHeldCount(pages, edges);
    let written = false;
    if (write) {
      const rows = await db.query<{ id: string }>(
        `update public.checks
            set coverage = jsonb_set(coverage, '{links_not_all_held}', to_jsonb($2::int))
          where id = $1 and status in ('finished', 'partial')
            and not (coverage ? 'links_not_all_held')
          returning id`,
        [id, count],
      );
      written = rows.length === 1;
    }
    out.push({ checkId: id, pages: pages.length, edges: edges.length, count, written });
  }
  return out;
}

async function main(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      'db-url-env': { type: 'string' },
      yes: { type: 'boolean', default: false },
      'yes-production': { type: 'boolean', default: false },
      limit: { type: 'string' },
    },
  });
  const target = openTarget({
    dbUrlEnv: values['db-url-env'],
    yesProduction: values['yes-production'] ?? false,
  });
  const write = values.yes ?? false;
  const limit = values.limit === undefined ? undefined : Number(values.limit);
  try {
    const rows = await backfill(target.db, { write, limit });
    for (const r of rows)
      console.log(
        `${r.checkId}  pages ${r.pages}  edges ${r.edges}  links_not_all_held ${r.count}${write ? (r.written ? '  stored' : '  already stored') : ''}`,
      );
    const stored = rows.filter((r) => r.written).length;
    console.log(
      `${target.label}: ${rows.length} checks without a count; ${write ? `${stored} stored` : 'dry run, nothing stored (add --yes)'}`,
    );
  } finally {
    await target.db.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  main(process.argv.slice(2)).catch((e) => {
    console.error(e instanceof Error ? e.message : 'backfill failed');
    process.exit(1);
  });
