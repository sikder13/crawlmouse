/**
 * The Readable page's line for pages read at the render cap (CTO notes 040.2 and 044.4): drawn when
 * the view has one, as an addition to the locked screen, and absent otherwise.
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NoJsScreen } from '../../components/v2/screens/segment/NoJsScreen';
import { nojsView } from '../../lib/v2/view/segment/nojs';
import { asFirstSeen, edited } from '../../lib/v2/view/segment/test-helpers';

const LINE =
  'Could not confirm 2 of the 8 rendered pages behind this share: they reached the 5 s render limit and were read as they stood, possibly still loading.';

function html(cap?: { pages: number; of: number; cap_ms: number }) {
  const { d, id } = edited('bad-site', (c) => {
    if (cap) c.without_js!.reached_render_cap = cap;
  });
  return renderToStaticMarkup(
    <NoJsScreen data={nojsView(d, id, { asFirstSeen: asFirstSeen('bad-site') })} />,
  );
}

describe('the Readable page, pages read at the render cap', () => {
  it('draws the line as an addition to the locked screen', () => {
    const out = html({ pages: 2, of: 8, cap_ms: 5000 });
    expect(out).toMatch(new RegExp(`<p[^>]*data-v2-addition=""[^>]*>${LINE}</p>`));
  });

  it('draws nothing when no page reached the cap', () => {
    expect(html({ pages: 0, of: 8, cap_ms: 5000 })).not.toContain('render limit');
    expect(html()).not.toContain('render limit');
  });
});
