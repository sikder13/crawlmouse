/**
 * Unseal a Quotable draw once its labels are committed:
 *
 *   pnpm --filter @crawlmouse/scripts exec tsx quotable/unseal.ts --labels <committed labels.jsonl> \
 *     --sealed <draw>/sealed/verdicts.jsonl --manifest <repo>/evidence/quotable/draw-<sha12>.manifest.json \
 *     [--out <folder for the audit sample>]
 *
 * Refuses unless labels.jsonl is committed as it stands and the sealed verdicts match the manifest's
 * sha256. Prints the table per check against the bar and the 60 page ids of the owner's blind audit,
 * and writes <out>/audit.template.jsonl (the sample's ids, answers blank, nothing else).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  auditSample,
  combined,
  committedLabels,
  sealedVerdicts,
  table,
  tableMarkdown,
  type LabelLine,
} from './unseal-lib.js';

export function main(argv: string[], log: (l: string) => void = console.log): number {
  const arg = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    const v = i === -1 ? undefined : argv[i + 1];
    if (v === undefined && name !== 'out') throw new Error(`unseal: --${name} is required`);
    return v;
  };
  const labelsPath = arg('labels')!;
  const { commit, sha256 } = committedLabels(labelsPath);
  const manifest = JSON.parse(readFileSync(arg('manifest')!, 'utf8')) as {
    drawn: string[];
    pages: { id: string }[];
    verdicts_sha256: string;
  };
  const verdicts = sealedVerdicts(readFileSync(arg('sealed')!, 'utf8'), manifest.verdicts_sha256);
  const lines = readFileSync(labelsPath, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as LabelLine);
  const ids = manifest.pages.map((p) => p.id);
  const rows = table(manifest.drawn, ids, verdicts, combined(lines));
  const sample = auditSample(ids, sha256);

  log(
    `labels ${sha256.slice(0, 12)} committed at ${commit.slice(0, 12)}; verdicts match the manifest`,
  );
  log(tableMarkdown(rows));
  log(
    `checks that clear the bar on both sides: ${[...new Set(rows.map((r) => r.check))].filter((c) => rows.filter((r) => r.check === c).every((r) => r.met)).join(', ') || 'none'}`,
  );
  log(
    `blind-audit sample (${sample.length} pages, seeded by the labels' sha256): ${sample.join(' ')}`,
  );
  const out = arg('out');
  if (out) {
    mkdirSync(out, { recursive: true });
    const blank = Object.fromEntries(manifest.drawn.map((c) => [c, ['', '']]));
    writeFileSync(
      join(out, 'audit.template.jsonl'),
      sample.map((id) => JSON.stringify({ id, labeller: '', answers: blank })).join('\n') + '\n',
    );
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (e) {
    console.error(e instanceof Error ? e.message : 'unseal: failed');
    process.exit(2);
  }
}
