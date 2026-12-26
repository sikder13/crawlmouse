import { siteOf } from '../../../lib/v2/fixtures';
import { pageOf } from './links';
import type { PerturbTable } from './types';

export const FRAME_PERTURB: PerturbTable = {
  'segment-domain': {
    'sites[].host': [
      {
        change: (c, d) => (siteOf(d, c).host = 'example-outdoors.com'),
        expect: {
          access: ['example-outdoors.com'],
          nojs: ['example-outdoors.com'],
          structure: ['example-outdoors.com'],
          links: ['example-outdoors.com'],
          content: ['example-outdoors.com'],
          signals: ['example-outdoors.com'],
          changes: ['example-outdoors.com'],
        },
      },
    ],
  },
  'segment-kept-until': {
    'checks[].expires_at': [
      {
        fixture: 'clean-site',
        change: (c) => (c.expires_at = '2026-10-28T09:00:00Z'),
        expect: {
          access: ['Kept until 28 Oct, 09:00 UTC'],
          nojs: ['Kept until 28 Oct, 09:00 UTC'],
          structure: ['Kept until 28 Oct, 09:00 UTC'],
          links: ['Kept until 28 Oct, 09:00 UTC'],
          content: ['Kept until 28 Oct, 09:00 UTC'],
          signals: ['Kept until 28 Oct, 09:00 UTC'],
          changes: ['Kept until 28 Oct, 09:00 UTC'],
        },
      },
    ],
    'checks[].finished_at': [
      {
        change: (c) => (c.finished_at = '2026-10-25T02:36:00Z'),
        expect: {
          access: ['Kept until 26 Oct, 02:36 UTC'],
          nojs: ['Kept until 26 Oct, 02:36 UTC'],
          structure: ['Kept until 26 Oct, 02:36 UTC'],
          links: ['Kept until 26 Oct, 02:36 UTC'],
          content: ['Kept until 26 Oct, 02:36 UTC'],
          signals: ['Kept until 26 Oct, 02:36 UTC'],
          changes: ['Kept until 26 Oct, 02:36 UTC'],
        },
      },
    ],
  },
  'segment-next-js': {
    'checks[].without_js.site_text_share': [
      {
        change: (c) => (c.without_js!.site_text_share = 0.42),
        expect: { access: ['Next: Readable without JavaScript · 42%'] },
      },
    ],
  },
  'segment-next-structure': {
    'checks[].technical_seo.site_structure_score': [
      {
        change: (c) => (c.technical_seo!.site_structure_score = 68.2),
        expect: { nojs: ['Next: Site structure · 68'] },
      },
    ],
  },
  'segment-next-links': {
    'page_results[].status_code': [
      {
        change: (c, d) => (pageOf(c, d, '/products/trail-mug').status_code = 404),
        expect: { structure: ['Next: Links and pages · 1 missing page'] },
      },
    ],
    'link_edges[]': [
      {
        // A missing page whose links the record no longer holds is linked from 0 of its pages.
        change: (c, d) => {
          pageOf(c, d, '/products/trail-mug').status_code = 404;
          d.link_edges = d.link_edges.filter((e) => e.check_id !== c.id);
        },
        expect: { structure: ['Next: Links and pages · 1 missing page'] },
      },
    ],
  },
  'segment-next-content': {
    'checks[].content.score': [
      {
        change: (c) => (c.content!.score = 61),
        expect: { links: ['Next: Content an answer engine can quote · 61'] },
      },
    ],
  },
  'segment-next-signals': {
    'checks[].signals[].state': [
      {
        // The link gives the Signals pill, which counts the signals that count towards the grade (#510).
        change: (c) =>
          (c.signals.find((s) => s.signal === 'content_signals')!.state = 'not_detected'),
        expect: { content: ['Next: Agent-readiness signals · 1 of 2 that count'] },
      },
    ],
  },
};
