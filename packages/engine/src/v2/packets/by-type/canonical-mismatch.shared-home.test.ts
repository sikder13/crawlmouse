/**
 * The canonical packet under the fair rules when crawled pages share the home page as their canonical
 * (issue #595, B3): from SHARED_HOME_PAGES of them the template is what to change, not the links.
 */
import { describe, expect, it } from 'vitest';
import { site, type PageSpec } from '../../../../fixtures/v2/detectors/builders.js';
import { detectCanonicalMismatch } from '../../detectors/canonical-mismatch.js';
import { factsFor } from '../test-support/facts.js';
import { detected, packetOf, SERVED } from '../test-support/structure.js';
import { declaringHome, SHARED_HOME_PAGES } from './canonical-mismatch.js';

const base = 'https://a.test';
const TEMPLATE = "Set each page's canonical to its own URL in the template.";

/** The home page links to each of `paths`, and each declares the home page as its canonical. */
const sharing = (paths: string[], extra: PageSpec[] = []) =>
  site(
    [
      {
        path: base,
        links: paths.map((p) => `${base}${p}`),
        facts: { canonical: { href: base } },
      },
      ...paths.map((p) => ({
        path: `${base}${p}`,
        links: [base],
        facts: { canonical: { href: `${base}/` } },
      })),
      ...extra,
    ],
    { homepage: base },
  );

const packet = (input: ReturnType<typeof site>, page: string, fair = true) => {
  const asked = fair ? { ...input, fair_rules: { files: [] } } : input;
  return packetOf(
    'canonical_mismatch',
    detected(detectCanonicalMismatch(asked), `${base}${page}`),
    {
      ...factsFor(input, SERVED),
      ...(fair && { fair_rules: true as const }),
    },
  );
};

const TWO = ['/a', '/b'];
const FOUR = [...TWO, '/c', '/d'];

describe('pages that share the home page as canonical', () => {
  it('at three, asks for each page’s own URL in the template and moves no link', () => {
    expect(SHARED_HOME_PAGES).toBe(3);
    const p = packet(sharing([...TWO, '/c']), '/a');
    expect(p.change.slice(0, 2)).toEqual([
      TEMPLATE,
      'For this page, that is `https://a.test/a`. The command below checks this page.',
    ]);
    expect(p.change.join(' ')).not.toContain('Change the links');
    expect(p.context.join(' ')).toContain(
      '3 crawled pages declare the home page as their canonical, which asks search engines to index the home page in place of each',
    );
    // the check reads the page's own canonical, and no page that links to it
    expect(p.verify.command).toContain(" 'https://a.test/a' | ");
    expect(p.verify.command.endsWith("}' '1' 'https://a.test/a' '0'")).toBe(true);
  });

  it('at two, asks to change the links, as before', () => {
    const p = packet(sharing(TWO), '/a');
    expect(p.change.join(' ')).toContain('Change the links');
    expect(p.change).not.toContain(TEMPLATE);
  });

  it.each([
    ['the angular.dev shape: four fixes and /llms.txt', FOUR],
    ['two fixes and /llms.txt make three, for pages are counted and not fixes', TWO],
  ])('%s', (_name, pages) => {
    const input = sharing([...pages, '/llms.txt']);
    const fixes = detectCanonicalMismatch({ ...input, fair_rules: { files: [] } }).filter(
      (d) => d.state === 'detected',
    );
    expect(fixes.map((d) => d.key)).toEqual(pages.map((p) => `canonical:${base}${p}`));
    expect(declaringHome(factsFor(input))).toHaveLength(pages.length + 1);
    expect(packet(input, '/a').change[0]).toBe(TEMPLATE);
  });

  it('counts neither the home page, nor its query-string variants, nor a page that answers elsewhere', () => {
    const input = sharing(TWO, [
      { path: `${base}/?sort=new`, facts: { canonical: { href: base } } },
      { path: `${base}/old`, facts: { canonical: { href: base }, final_url: `${base}/a` } },
      { path: `${base}/gone`, status: 404 },
      { path: `${base}/own`, facts: { canonical: { href: `${base}/own` } } },
    ]);
    expect(declaringHome(factsFor(input))).toEqual(TWO.map((p) => `${base}${p}`));
    expect(packet(input, '/a').change).not.toContain(TEMPLATE);
  });

  it('without the fair rules, the packet is what it was', () => {
    const p = packet(sharing([...FOUR, '/e']), '/a', false);
    expect(p.change.join(' ')).toContain('Change the links');
    expect(p.change).not.toContain(TEMPLATE);
  });

  it('leaves a page that declares another target alone', () => {
    const input = sharing(
      [...FOUR, '/e'],
      [
        { path: `${base}/x`, links: [base], facts: { canonical: { href: `${base}/gone` } } },
        { path: `${base}/gone`, status: 404 },
      ],
    );
    expect(packet(input, '/x').change).not.toContain(TEMPLATE);
  });
});
