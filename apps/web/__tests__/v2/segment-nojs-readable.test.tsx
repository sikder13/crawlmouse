/**
 * The Readable page's sample line (CTO note 058, condition 3): what Readable was measured on, and the
 * floor that withheld it, drawn from the check's `without_js.readable` as an addition to the locked
 * screen; absent on a check that records none, as every check at today's grade version.
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Check } from '@crawlmouse/types/v2';
import { NoJsScreen } from '../../components/v2/screens/segment/NoJsScreen';
import { nojsView } from '../../lib/v2/view/segment/nojs';
import { asFirstSeen, edited } from '../../lib/v2/view/segment/test-helpers';

type Sample = NonNullable<NonNullable<Check['without_js']>['readable']>;

function html(readable?: Sample) {
  const { d, id } = edited('bad-site', (c) => {
    if (readable) c.without_js!.readable = readable;
  });
  return renderToStaticMarkup(
    <NoJsScreen data={nojsView(d, id, { asFirstSeen: asFirstSeen('bad-site') })} />,
  );
}

describe('the Readable page, what Readable was measured on', () => {
  it('draws the sample line as an addition to the locked screen', () => {
    const out = html({
      measured_pages: 22,
      graded_pages: 52,
      groups_measured: 10,
      groups_total: 10,
      covered_pages: 52,
      below_floor: { coverage: false, renders: false, large_group: false },
      large_groups: [],
    });
    expect(out).toMatch(
      /<p[^>]*data-v2-addition=""[^>]*>Readable measured on 22 of 52 pages across 10 of 10 groups\.<\/p>/,
    );
  });

  it('names the floor that withheld it', () => {
    const out = html({
      measured_pages: 2,
      graded_pages: 150,
      groups_measured: 2,
      groups_total: 7,
      covered_pages: 3,
      below_floor: { coverage: true, renders: true, large_group: true },
      large_groups: [{ key: '/products/{slug}', pages: 120, measured: 1 }],
    });
    expect(out).toContain('so it is shown as a range: covered under 50%');
    expect(out).toContain(
      'fewer than 5 renders (2 pages measured, and 5 of the 7 groups have none)',
    );
    expect(out).toContain(
      'a large section was measured on one page (/products/{slug}: 120 of the 150 pages)',
    );
  });

  it('draws nothing for a check that records no sample', () => {
    expect(html()).not.toContain('Readable measured on');
  });
});
