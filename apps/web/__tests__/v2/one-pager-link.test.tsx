/**
 * The prospect one-pager's link on a finished audit (S-540): drawn for a reader it is offered to, to
 * the audit's own file, and never as the screen's orange action. And the file's fonts reach its route.
 */
import { createRequire } from 'node:module';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import nextConfig from '../../next.config.mjs';
import { CheckPage } from '../../app/audit/[id]/_lib/CheckPage';
import { ONE_PAGER } from '../../components/v2/screens/result/ResultScreen';
import { fixture } from '../../lib/v2/fixtures';
import type { CheckRead } from '../../lib/v2/pipeline/public';

const ID = 'c0000000-0000-4000-8000-000000000001';
const HREF = `/api/checks/${ID}/one-pager`;
const ready = {
  state: 'ready',
  checkId: ID,
  host: 'example-outfitter.com',
  kept: false,
  plan: 'free',
  competitors: 0,
  dataset: fixture('bad-site'),
  map: null,
} as unknown as CheckRead;

const html = (read: CheckRead, onePager?: boolean) =>
  renderToStaticMarkup(<CheckPage read={read} onePager={onePager} />);
const primaries = (out: string) => out.match(/data-v2-primary/g)?.length ?? 0;

describe('the prospect one-pager’s link on an audit', () => {
  it('goes to this audit’s file, with what the file holds beside it', () => {
    const out = html(ready, true);
    expect(out).toMatch(new RegExp(`<a [^>]*href="${HREF}"[^>]*>${ONE_PAGER.action}</a>`));
    expect(out).toContain(ONE_PAGER.note);
    // The screen's one orange element is still the one it had.
    expect(primaries(out)).toBe(primaries(html(ready, false)));
  });

  it('is not drawn for a reader it is not offered to', () => {
    for (const out of [html(ready, false), html(ready)]) {
      expect(out).not.toContain('one-pager');
      expect(out).not.toContain(ONE_PAGER.action);
    }
  });

  it('is not drawn on an audit with no result', () => {
    const failed = {
      state: 'failed',
      checkId: ID,
      host: 'example-outfitter.com',
      failedAt: '2026-11-06T10:00:00Z',
      reason: 'internal',
      kept: false,
      backoff: false,
      robots: null,
      answered: [],
    } as unknown as CheckRead;
    expect(html(failed, true)).not.toContain('one-pager');
  });
});

describe('the PDF fonts the one-pager reads from disk', () => {
  it('are traced into its route, matched as Next matches a key to a route', () => {
    // Next's own matcher and options (next/dist/build/collect-build-traces.js).
    const picomatch = createRequire(import.meta.url)('next/dist/compiled/picomatch') as (
      glob: string,
      options: object,
    ) => (route: string) => boolean;
    const includes = (nextConfig as { outputFileTracingIncludes: Record<string, string[]> })
      .outputFileTracingIncludes;
    const files = Object.entries(includes)
      .filter(([key]) =>
        picomatch(key, { dot: true, contains: true })('/api/checks/[id]/one-pager'),
      )
      .flatMap(([, paths]) => paths);
    expect(files).toContain('./lib/v2/reports/fonts/*');
  });
});
