/**
 * The concurrency load test's command (issue #512; what it measures is audit-load.ts's header):
 *
 *   pnpm load:audits -- --audits=24
 *   pnpm load:audits -- --audits=32 --pages=25 --latency-ms=150 --out=evidence/audit-load
 *
 * `--step-slots` and `--worker-slots` default to production's limits. Prints the report; `--out`,
 * from the repository root, also writes it as `<out>.md` and its data as `<out>.json`. Exits 1 when
 * an audit failed. There is no option for a target: the sites are its own, on this machine.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadArgs } from './args';
import { runAuditLoad } from './audit-load';
import { countsOf, renderReport } from './report';

const ROOT = fileURLToPath(new URL('../../../../../../../', import.meta.url));

async function main(): Promise<number> {
  const { options, out } = loadArgs(process.argv.slice(2));
  console.log(`Starting ${options.audits} audits at once. This runs at the pipeline's real pace.`);
  const report = await runAuditLoad(options);
  const text = renderReport(report);
  console.log(text);
  if (out !== null) {
    writeFileSync(resolve(ROOT, `${out}.json`), `${JSON.stringify(report, null, 2)}\n`);
    writeFileSync(resolve(ROOT, `${out}.md`), text);
  }
  return countsOf(report).failed === 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
