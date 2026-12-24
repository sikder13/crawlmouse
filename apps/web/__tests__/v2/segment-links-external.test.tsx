/** F-11: the external links card on Links and pages, and the words it is built from. */
import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { MAX_EXTERNAL_PROBES } from '@crawlmouse/engine/v2/pipeline';
import { LinksScreen } from '../../components/v2/screens/segment/LinksScreen';
import {
  externalSample,
  linksExternalPreview,
} from '../../app/(v2-preview)/v2-preview/_preview/segments';
import {
  ExternalLinksCheckSchema,
  type ExternalLinksCheck,
} from '../../lib/v2/pipeline/external-links';
import {
  EXTERNAL_HEADING,
  NO_EXTERNAL_RESULT,
  externalLinksView,
} from '../../lib/v2/view/segment/external-links';

const HOST = 'shop.example';
type Link = ExternalLinksCheck['links'][number];

const link = (outcome: Partial<NonNullable<Link['outcome']>> | null, over: Partial<Link> = {}) => ({
  url: 'https://other.example/',
  source_pages: 1,
  sample_pages: [`https://${HOST}/a`],
  outcome: outcome && {
    result: 'ok' as const,
    status: null,
    redirects: 0,
    why: null,
    ...outcome,
  },
  ...over,
});
const check = (links: Link[], over: Partial<ExternalLinksCheck> = {}): ExternalLinksCheck => ({
  version: 1,
  state: 'done',
  found: links.length,
  not_kept: 0,
  links,
  ...over,
});

describe('a row per link that did not answer as a page does', () => {
  it.each([
    [{ result: 'broken_4xx', status: 404 }, 'bad', 'Broken: 404'],
    [{ result: 'broken_5xx', status: 503 }, 'bad', 'Broken: 503'],
    [{ result: 'unreachable', why: 'timeout' }, 'bad', 'No answer: timed out'],
    [{ result: 'unreachable', why: 'dns' }, 'bad', 'No answer: no DNS record'],
    [{ result: 'unreachable', why: 'connection' }, 'bad', 'No answer: connection failed'],
    [
      { result: 'redirect_chain', status: 200, redirects: 3 },
      'warn',
      'Redirect chain: 3 redirects',
    ],
  ] as const)('%o', (outcome, state, label) => {
    const { rows } = externalLinksView(check([link(outcome)]), HOST);
    expect(rows.shown.map((r) => r.pill)).toEqual([{ state, label }]);
  });

  it.each([
    { result: 'ok', status: 200 },
    { result: 'not_checked', why: 'refused_address' },
  ] as const)('none for %o', (outcome) => {
    expect(externalLinksView(check([link(outcome)]), HOST).rows.shown).toEqual([]);
  });

  it('names the sample pages and counts the rest of the pages that link to it', () => {
    const sample_pages = ['/a', '/b', '/c'].map((p) => `https://${HOST}${p}`);
    const { rows } = externalLinksView(
      check([link({ result: 'broken_4xx', status: 404 }, { source_pages: 7, sample_pages })]),
      HOST,
    );
    expect(rows.shown[0]!.linkedFrom).toBe('/a, /b, /c and 4 more');
  });
});

describe('the lines', () => {
  const lines = (c: ExternalLinksCheck | null) => externalLinksView(c, HOST).lines;

  it('no stored result is said, and is not a clean one', () => {
    expect(lines(null)).toEqual([NO_EXTERNAL_RESULT]);
  });

  it('a site that links nowhere', () => {
    expect(lines(check([]))).toEqual(['No external link was recorded on the pages we read.']);
  });

  it('counts each class, and says nothing else when each link is ok', () => {
    expect(lines(check([link({ status: 200 })]))).toEqual(['1 external link checked: 1 ok.']);
    expect(
      lines(
        check([
          link({ status: 200 }),
          link({ result: 'broken_4xx', status: 404 }),
          link({ result: 'broken_5xx', status: 500 }),
          link({ result: 'unreachable', why: 'dns' }),
          link({ result: 'redirect_chain', status: 200, redirects: 2 }),
        ]),
      ),
    ).toEqual([
      '5 external links checked: 2 broken, 1 gave no answer, 1 is a redirect chain and 1 ok.',
    ]);
  });

  it('a running check says how many links have no result yet, and does not count them', () => {
    expect(lines(check([link({ status: 200 }), link(null)], { state: 'running' }))).toEqual([
      '1 external link checked: 1 ok.',
      'The check is still running: 1 external link has no result yet. Reload the page to see more.',
    ]);
  });

  it('links left out are said: past the cap, not checked, not recorded', () => {
    const said = lines(
      check(
        [
          link({ status: 200 }),
          link({ result: 'not_checked', why: 'not_reached' }),
          link({ result: 'not_checked', why: 'refused_address' }),
        ],
        { found: 9, not_kept: 4 },
      ),
    );
    expect(said.slice(1)).toEqual([
      'Found 9 external links. An audit checks at most 3, the ones linked from the most pages first.',
      '2 external links not checked: 1 not reached before the check’s time ended and 1 at an address we do not send requests to.',
      '4 more external links were not recorded, because the pages hold more than we store.',
    ]);
  });

  it.each([
    [403, true],
    [404, false],
  ])('a %i says a browser may still open the link: %s', (status, said) => {
    const text = lines(check([link({ result: 'broken_4xx', status })])).join(' ');
    expect(text.includes('still open in a browser')).toBe(said);
  });
});

describe('the card', () => {
  const { data, external } = linksExternalPreview();
  const dom = (markup: string) => new JSDOM(`<body>${markup}</body>`).window.document;
  const doc = dom(renderToStaticMarkup(<LinksScreen data={data} external={external} />));
  const table = doc.querySelector(`table[aria-label="${EXTERNAL_HEADING}"]`)!;

  it('the preview’s sample is a check the pipeline could store', () => {
    const sample = externalSample('https://a.example');
    expect(ExternalLinksCheckSchema.safeParse(sample).success).toBe(true);
    expect(sample.links).toHaveLength(MAX_EXTERNAL_PROBES);
  });

  it('shows ten rows, then "and N more" as the disclosure that holds the rest', () => {
    expect(table.querySelectorAll('tbody tr')).toHaveLength(10);
    const more = [...doc.querySelectorAll('details')].find(
      (d) => d.querySelector('summary')?.textContent === external.rows.more,
    )!;
    expect(external.rows.more).toBe('and 2 more');
    expect(more.querySelectorAll('tbody tr')).toHaveLength(2);
  });

  it('gives each result a shape beside its colour', () => {
    const pills = [...table.querySelectorAll('[data-v2-pill]')];
    expect(new Set(pills.map((p) => p.getAttribute('data-v2-pill')))).toEqual(
      new Set(['bad', 'warn']),
    );
    for (const p of pills) expect(p.querySelector('[data-v2-glyph]')).not.toBeNull();
  });

  it('is absent, with no word of it, when the page passes no check', () => {
    const without = dom(renderToStaticMarkup(<LinksScreen data={data} />)).body.textContent!;
    expect(without.toLowerCase()).not.toContain('external');
  });
});
