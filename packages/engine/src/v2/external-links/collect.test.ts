import { describe, expect, it } from 'vitest';
import { MAX_URL_LENGTH } from '../batch-bounds.js';
import {
  externalTarget,
  MAX_EXTERNAL_PROBES,
  planExternalLinks,
  type ExternalLinkBatch,
} from './collect.js';

const PAGE = new URL('https://www.example.com/dir/page');

describe('externalTarget', () => {
  it.each([
    ['https://partner.test/a?b=1#c', 'https://partner.test/a?b=1'],
    ['https://partner.test/a#', 'https://partner.test/a'],
    ['//partner.test', 'https://partner.test/'],
    [' \u00a0http://partner.test/ ', 'http://partner.test/'],
    ['https://blog.example.com/', 'https://blog.example.com/'],
  ])('%s is %s', (href, url) => expect(externalTarget(href, PAGE)).toBe(url));

  it.each([
    ['the same host', '/a'],
    ['the bare host of a www page', 'https://example.com/a'],
    ['another port of the same host', 'https://example.com:8443/'],
    ['a fragment', '#top'],
    ['a mail address', 'mailto:a@partner.test'],
    ['a script', 'javascript:void(0)'],
    ['a file', 'file:///etc/passwd'],
    ['credentials', 'https://u:p@partner.test/'],
    ['no URL', 'https://'],
    ['a URL past the cap', `https://partner.test/${'x'.repeat(MAX_URL_LENGTH)}`],
  ])('%s is none', (_, href) => expect(externalTarget(href, PAGE)).toBeNull());
});

/** A batch of these pages (their final URLs), whose links are given as [url, page positions]. */
const batch = (finals: string[], links: [string, number[]][], not_kept = 0): ExternalLinkBatch => ({
  pages: finals.map((u) => ({ url: `${u}?asked`, final_url: u })),
  external_links: { links: links.map(([url, pages]) => ({ url, pages })), not_kept },
});
const at = (n: number) => `https://example.com/${n}`;

describe('planExternalLinks', () => {
  it('joins the batches: one entry per URL, its distinct source pages counted and three named', () => {
    const plan = planExternalLinks([
      batch([at(1), at(2)], [['https://b.test/', [0, 1]]], 4),
      // Page 2 again (a retried batch), and three more pages.
      batch(
        [at(2), at(3), at(4)],
        [
          ['https://b.test/', [0, 1, 2]],
          ['https://a.test/', [1]],
        ],
        1,
      ),
    ]);
    expect(plan).toEqual({
      links: [
        { url: 'https://b.test/', source_pages: 4, sample_pages: [at(1), at(2), at(3)] },
        { url: 'https://a.test/', source_pages: 1, sample_pages: [at(3)] },
      ],
      found: 2,
      not_kept: 5,
    });
  });

  it('probes at most 500 URLs, those linked from the most pages, and says how many it found', () => {
    expect(MAX_EXTERNAL_PROBES).toBe(500);
    // 600 URLs met in order, the last 50 linked from both pages.
    const links = Array.from({ length: 600 }, (_, i): [string, number[]] => [
      `https://x.test/${i}`,
      i >= 550 ? [0, 1] : [0],
    ]);
    const plan = planExternalLinks([batch([at(1), at(2)], links)])!;
    expect(plan.found).toBe(600);
    expect(plan.links).toHaveLength(500);
    expect(plan.links.slice(0, 50).every((l) => l.source_pages === 2)).toBe(true);
    expect(plan.links[50]!.url).toBe('https://x.test/0');
    expect(plan.links.at(-1)!.url).toBe('https://x.test/449');
  });

  it('tells a check whose worker recorded none from one that found none', () => {
    const old: ExternalLinkBatch = { pages: [] };
    expect(planExternalLinks([old])).toBeNull();
    expect(planExternalLinks([old, batch([at(1)], [])])).toEqual({
      links: [],
      found: 0,
      not_kept: 0,
    });
  });
});
