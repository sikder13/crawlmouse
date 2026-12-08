/**
 * CTO notes 040.2 and 044.4: a page read at the render cap is recorded, the check counts its graded
 * measured pages that reached the cap, and no score moves. The recorded built site renders 25 pages,
 * each a graded page (`kind` content, 200, HTML) with a measurement: counted from
 * fixtures/v2/build/render.json and expected.json, not by the code under test.
 */
import { describe, expect, it } from 'vitest';
import {
  EMPTY_SHELL_REPLIES,
  emptyShellBuild,
} from '../../../fixtures/v2/build/empty-shell-site.js';
import { recordedBuild } from '../../../fixtures/v2/build/recorded.js';
import { EMPTY_ROOT_MAX_RENDERS } from '../render/empty-root.js';
import { fakeClient, memoryDailyBudget } from '../render/fakes.js';
import { renderCheck, type RenderOutcome } from '../render/run.js';
import { RENDER_TIMEOUT_MS } from '../render/client.js';
import { assemble } from './assemble.js';
import { readBatches } from './batches.js';
import { buildCheck } from './build.js';
import { renderCandidates, sample } from './plan.js';
import type { BuildInput } from './types.js';

const RECORDED_MEASURED = 25;

/** The recorded check, with `edit` applied to the render outcome's page at each index. */
function recordedWithCap(edits: Record<number, unknown>): BuildInput {
  const input = recordedBuild();
  const render = structuredClone(input.render) as RenderOutcome;
  for (const [i, v] of Object.entries(edits)) {
    (render.pages[Number(i)] as unknown as Record<string, unknown>).reached_render_cap = v;
  }
  return { ...input, render };
}

const capOf = (input: BuildInput) => buildCheck(input).check.without_js!.reached_render_cap;

describe("the check's count of measured pages that reached the render cap", () => {
  it('is 0 of the measured pages when none did, as in the recording', () => {
    expect(recordedBuild().render!.pages.filter((p) => 'reached_render_cap' in p)).toEqual([]);
    expect(capOf(recordedBuild())).toEqual({ pages: 0, of: RECORDED_MEASURED, cap_ms: 5000 });
  });

  it('counts each page whose outcome has a side at the cap, once, whichever sides', () => {
    const input = recordedWithCap({
      0: ['rendered'],
      3: ['static'],
      7: ['static', 'rendered'],
    });
    expect(capOf(input)).toEqual({ pages: 3, of: RECORDED_MEASURED, cap_ms: 5000 });
  });

  it.each([
    ['a string', 'rendered'],
    ['an empty list', []],
    ['a side it does not know', ['rendered', 'browser']],
    ['a boolean', true],
    ['an object', { rendered: true }],
    ['null', null],
  ])('does not count a page whose stored value is %s', (_name, value) => {
    expect(capOf(recordedWithCap({ 0: value, 1: ['rendered'] }))).toEqual({
      pages: 1,
      of: RECORDED_MEASURED,
      cap_ms: 5000,
    });
  });

  it('counts graded pages only, as Readable reads them', async () => {
    // Every reply reports more than the cap; the empty-shell site's shells, rendered in the empty-root
    // phase, are thin, so only its homepage and its post are graded (empty-shell-site.ts).
    const input = emptyShellBuild();
    const a = assemble(
      input,
      readBatches(input.batches, input.check, input.lineage.worker_release),
    );
    const s = sample(a);
    const plan = renderCandidates(a, [...s.stage1, ...s.stage2], [], new Map());
    const slow = EMPTY_SHELL_REPLIES.map((r) => ({
      ...r,
      static: { ...r.static, browser_ms: RENDER_TIMEOUT_MS + 1 },
      rendered: { ...r.rendered, browser_ms: RENDER_TIMEOUT_MS + 1 },
    }));
    const outcome = await renderCheck({
      ...plan,
      previousStates: new Map(),
      maxEmptyRootRenders: EMPTY_ROOT_MAX_RENDERS,
      client: fakeClient(slow),
      admit: async () => {},
      caps: { perCheckMs: 600_000, perDayMs: 3_600_000 },
      daily: memoryDailyBudget(),
      sleep: async () => {},
    });
    const flagged = outcome.pages.filter((p) => p.rendered && p.reached_render_cap);
    expect(flagged.length).toBeGreaterThan(2);
    expect(buildCheck({ ...input, render: outcome }).check.without_js!.reached_render_cap).toEqual({
      pages: 2,
      of: 2,
      cap_ms: 5000,
    });
  });
});

describe('no score changes for a page read at the render cap', () => {
  const strip = (b: ReturnType<typeof buildCheck>) => {
    const copy = structuredClone(b);
    delete copy.check.without_js!.reached_render_cap;
    return copy;
  };

  it('builds the same grades, pages and record with every measured page at the cap as with none', () => {
    const plain = buildCheck(recordedBuild());
    const all = Object.fromEntries(
      Array.from({ length: RECORDED_MEASURED }, (_, i) => [i, ['static', 'rendered']]),
    );
    const capped = buildCheck(recordedWithCap(all));
    expect(capped.check.without_js!.reached_render_cap).toEqual({
      pages: RECORDED_MEASURED,
      of: RECORDED_MEASURED,
      cap_ms: 5000,
    });
    expect(capped.check.ai_readability!.components.readable).toEqual(
      plain.check.ai_readability!.components.readable,
    );
    expect(capped.check.ai_readability).toEqual(plain.check.ai_readability);
    expect(capped.check.technical_seo).toEqual(plain.check.technical_seo);
    expect(capped.check.without_js!.site_text_share).toBe(plain.check.without_js!.site_text_share);
    expect(capped.page_results).toEqual(plain.page_results);
    expect(strip(capped)).toEqual(strip(plain));
  });
});

describe("the check's full render record (row 17, CTO note 103)", () => {
  const summary = {
    planned: 37,
    rendered: 0,
    not_rendered: [{ reason: 'measure_failed' as const, pages: 37 }],
  };

  it('is absent when the check ran no full render', () => {
    expect('full_render' in buildCheck(recordedBuild()).check.without_js!).toBe(false);
  });

  it('is the input summary, as given, and moves no score', () => {
    const plain = buildCheck(recordedBuild());
    const full = buildCheck({ ...recordedBuild(), full_render: summary });
    expect(full.check.without_js!.full_render).toEqual(summary);
    expect(full.check.technical_seo).toEqual(plain.check.technical_seo);
    expect(full.check.ai_readability).toEqual(plain.check.ai_readability);
    const rest: Record<string, unknown> = { ...full.check.without_js! };
    delete rest.full_render;
    expect(rest).toEqual(plain.check.without_js);
  });
});
