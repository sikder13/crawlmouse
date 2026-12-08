import type { Check, FixtureDataset } from '@crawlmouse/types/v2';
import { CHECKS } from '../../../lib/v2/recordings';
import type { PerturbTable } from './types';

const page = (d: FixtureDataset, path: string) =>
  d.page_results.find((p) => p.check_id === CHECKS.badFirstAudit && p.url.endsWith(path))!;
const render = (d: FixtureDataset) =>
  d.access_tests.find(
    (t) =>
      t.check_id === CHECKS.badFirstAudit &&
      t.ua === null &&
      t.source_ip_class === 'browser_rendering',
  )!;
const crawler = (c: Check, ua: string) => c.crawlers.find((x) => x.ua === ua)!;
const fix2 = (d: FixtureDataset) =>
  d.fixes.find((f) => f.title === 'Server-render the product template')!;

export const NOJS_PERTURB: PerturbTable = {
  'nojs-site-share': {
    'checks[].without_js.site_text_share': [
      {
        change: (c) => (c.without_js!.site_text_share = 0.42),
        expect: { nojs: ['42% site-wide'] },
      },
    ],
  },
  'nojs-render-cap': {
    // The fixture's first audit holds no count, so each change sets one with the other two fields.
    'checks[].without_js.reached_render_cap.pages': [
      {
        change: (c) => (c.without_js!.reached_render_cap = { pages: 3, of: 9, cap_ms: 5000 }),
        expect: { nojs: ['3 of the 9 rendered pages'] },
      },
    ],
    'checks[].without_js.reached_render_cap.of': [
      {
        change: (c) => (c.without_js!.reached_render_cap = { pages: 2, of: 11, cap_ms: 5000 }),
        expect: { nojs: ['2 of the 11 rendered pages'] },
      },
    ],
    'checks[].without_js.reached_render_cap.cap_ms': [
      {
        change: (c) => (c.without_js!.reached_render_cap = { pages: 2, of: 8, cap_ms: 12000 }),
        expect: { nojs: ['the 12 s render limit'] },
      },
    ],
  },
  'nojs-readable-sample': (() => {
    // The fixture's audits record no sample (today's grade version), so each change sets one.
    const base = {
      measured_pages: 22,
      graded_pages: 52,
      groups_measured: 10,
      groups_total: 12,
      covered_pages: 40,
      below_floor: { coverage: false, renders: false, large_group: false },
      large_groups: [] as { key: string; pages: number; measured: number }[],
    };
    const set = (o: Partial<typeof base>) => (c: Check) => {
      c.without_js!.readable = { ...base, ...o };
    };
    return {
      'checks[].without_js.readable.measured_pages': [
        { change: set({ measured_pages: 17 }), expect: { nojs: ['measured on 17 of 52 pages'] } },
      ],
      'checks[].without_js.readable.graded_pages': [
        { change: set({ graded_pages: 61 }), expect: { nojs: ['measured on 22 of 61 pages'] } },
      ],
      'checks[].without_js.readable.groups_measured': [
        { change: set({ groups_measured: 7 }), expect: { nojs: ['across 7 of 12 groups'] } },
      ],
      'checks[].without_js.readable.groups_total': [
        { change: set({ groups_total: 19 }), expect: { nojs: ['across 10 of 19 groups'] } },
      ],
      'checks[].without_js.readable.covered_pages': [
        {
          change: set({
            covered_pages: 21,
            below_floor: { coverage: true, renders: false, large_group: false },
          }),
          expect: { nojs: ['the measured groups hold 21 of the 52 pages'] },
        },
      ],
      'checks[].without_js.readable.below_floor.coverage': [
        {
          change: set({ below_floor: { coverage: true, renders: false, large_group: false } }),
          expect: { nojs: ['covered under 50%'] },
        },
      ],
      'checks[].without_js.readable.below_floor.renders': [
        {
          change: set({ below_floor: { coverage: false, renders: true, large_group: false } }),
          expect: {
            nojs: ['fewer than 5 renders (22 pages measured, and 2 of the 12 groups have none)'],
          },
        },
      ],
      'checks[].without_js.readable.below_floor.large_group': [
        {
          change: set({ below_floor: { coverage: false, renders: false, large_group: true } }),
          expect: { nojs: ['so it is shown as a range'] },
        },
      ],
      'checks[].without_js.readable.large_groups[].key': [
        {
          change: set({
            below_floor: { coverage: false, renders: false, large_group: true },
            large_groups: [{ key: '/shop/{slug}', pages: 30, measured: 1 }],
          }),
          expect: { nojs: ['(/shop/{slug}: 30 of the 52 pages)'] },
        },
      ],
      'checks[].without_js.readable.large_groups[].pages': [
        {
          change: set({
            below_floor: { coverage: false, renders: false, large_group: true },
            large_groups: [{ key: '/p/{slug}', pages: 27, measured: 1 }],
          }),
          expect: { nojs: [': 27 of the 52 pages'] },
        },
      ],
      'checks[].without_js.readable.large_groups[].measured': [
        {
          change: set({
            below_floor: { coverage: false, renders: false, large_group: true },
            large_groups: [{ key: '/p/{slug}', pages: 27, measured: 0 }],
          }),
          expect: { nojs: ['a large section was measured on no page'] },
        },
      ],
    };
  })(),
  'nojs-rows': {
    'page_results[].without_js.raw_words': [
      {
        change: (_, d) => (page(d, '/blog/winter-camping').without_js!.raw_words = 1888),
        expect: { nojs: ['1,888'] },
      },
    ],
    'page_results[].without_js.rendered_words': [
      {
        change: (_, d) => (page(d, '/blog/winter-camping').without_js!.rendered_words = 2077),
        expect: { nojs: ['2,077'] },
      },
      {
        // A record with the server's response and no browser text: the count is the browser's side.
        change: (_, d) => {
          d.access_tests = d.access_tests.filter((t) => t !== render(d));
          page(d, '/products/ridge-2p').without_js!.rendered_words = 1150;
        },
        expect: { nojs: ['A browser showed 1,150 words'] },
      },
    ],
    'page_results[].without_js.text_share': [
      {
        change: (_, d) => (page(d, '/blog/winter-camping').without_js!.text_share = 0.81),
        expect: { nojs: ['81%'] },
      },
    ],
    'page_results[].without_js.state': [
      {
        change: (_, d) => (page(d, '/blog/winter-camping').without_js!.state = 'partial'),
        expect: { nojs: ['partial'] },
      },
    ],
    // A page with no measurement is not listed, sampled or not (note 110): one fewer row.
    'page_results[].without_js': [
      {
        change: (_, d) => (page(d, '/blog/winter-camping').without_js = null),
        expect: { nojs: ['4 of the 50 measured pages'] },
      },
    ],
  },
  'nojs-measured': {
    'checks[].coverage.pages_sampled': [
      {
        change: (c) => (c.coverage!.pages_sampled = 48),
        expect: { nojs: ['48 of 214', '48 pages (at most 50)'] },
      },
    ],
    'checks[].coverage.pages_discovered': [
      {
        change: (c) => (c.coverage!.pages_discovered = 230),
        expect: { nojs: ['50 of 230', 'All 230 pages'] },
      },
    ],
    'checks[].coverage.sample_strategy.max_pages': [
      {
        change: (c) => (c.coverage!.sample_strategy.max_pages = 60),
        expect: { nojs: ['(at most 60)'] },
      },
    ],
  },
  'nojs-template': {
    'checks[].coverage.templates[].pages': [
      {
        change: (c) => {
          c.coverage!.templates.find((t) => t.label === 'Products')!.pages = 160;
          c.coverage!.pages_crawled = 216;
          c.coverage!.pages_discovered = 216;
        },
        expect: { nojs: ['All 160 product pages share the template', 'Products · 160'] },
      },
    ],
  },
  'nojs-readers': {
    'checks[].crawlers[].verdict': [
      {
        change: (c) => (crawler(c, 'GPTBot').verdict = 'allowed'),
        expect: { nojs: ['Claude-SearchBot, GPTBot and ClaudeBot read the HTML'] },
      },
    ],
  },
  'nojs-evidence': {
    'access_tests[].body_excerpt': [
      {
        change: (_, d) => (render(d).body_excerpt = 'Ridge 2P Tent · $329 · in stock'),
        expect: { nojs: ['Ridge 2P Tent · $329 · in stock'] },
      },
    ],
    'access_tests[].word_count': [
      { change: (_, d) => (render(d).word_count = 1150), expect: { nojs: ['1,150 words.'] } },
    ],
    'access_tests[].tested_at': [
      {
        change: (_, d) => (render(d).tested_at = '2026-10-25T02:33:52Z'),
        expect: { nojs: ['02:33:52 UTC'] },
      },
    ],
  },
  'nojs-tested': {
    'checks[].tested_at': [
      {
        change: (c) => (c.tested_at = '2026-10-25T02:32:00Z'),
        expect: { nojs: ['Measured 25 Oct 2026 at 02:32 UTC.'] },
      },
    ],
  },
  'nojs-fix': {
    'fixes[].title': [
      {
        change: (_, d) => (fix2(d).title = 'Render the product template on the server'),
        expect: { nojs: ['Render the product template on the server'] },
      },
    ],
    'fixes[].effect': [
      {
        change: (_, d) => (fix2(d).effect.ai_readability = 23),
        expect: { nojs: ['+23 AI readability, estimated'] },
      },
    ],
  },
};
