/**
 * S-531's proposed SQL (docs/specs/v2/s-531-client-report-options.sql), run by the tests over a
 * database with every migration applied. Once the owner has made it a migration, it is among those,
 * its statements run a second time here without effect, and this helper can go.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PGlite } from '@electric-sql/pglite';

const FILE = resolve(__dirname, '../../../../docs/specs/v2/s-531-client-report-options.sql');
const ROLLBACK = /^-- ─── Rollback ─+$/m;

const sql = () => readFileSync(FILE, 'utf8');

export const applyReportOptionsSql = (db: PGlite) => db.exec(sql());

/** The statements at the file's foot, which are comments there. */
export async function rollBackReportOptionsSql(db: PGlite) {
  const [, foot] = sql().split(ROLLBACK);
  if (!foot?.includes('drop table')) throw new Error('the proposed SQL has no rollback');
  await db.exec(foot.replace(/^-- /gm, ''));
}
