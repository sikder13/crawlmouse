import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ResultScreen } from '../../components/v2/screens/result/ResultScreen';
import { SiteScreen } from '../../components/v2/screens/site/SiteScreen';
import { RESULT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/screens';
import { shellPreview, sitePreview } from '../../app/(v2-preview)/v2-preview/_preview/accounts';

// Note 012: how the screens draw the links the views give them (lib/v2/view/fix-proof-link.test.ts
// covers what the views give). The words are the card's title on each.
const doc = (html: string) => new JSDOM(html).window.document;
const PROOF = {
  title: 'Link the 3 orphan pages',
  label: 'Fixed, and proven',
  href: '/audit/c/fix/f',
};

describe('the audit page door with a verified resolution', () => {
  const base = RESULT_PREVIEWS['bad-site']();
  const withProofs = {
    ...base,
    doors: base.doors.map((x, i) => (i === 0 ? { ...x, proofs: [PROOF] } : x)),
  };

  it('links to the card, naming the fix to a screen reader, and is not itself a link', () => {
    const d = doc(renderToStaticMarkup(<ResultScreen data={withProofs} />));
    const link = [...d.querySelectorAll(`a[href="${PROOF.href}"]`)];
    expect(link.map((a) => a.textContent)).toEqual([`${PROOF.label}: ${PROOF.title}`]);
    expect(d.querySelectorAll('a a')).toHaveLength(0);
    // The other doors are links as before.
    const before = doc(renderToStaticMarkup(<ResultScreen data={base} />));
    expect(d.querySelectorAll('a').length).toBe(before.querySelectorAll('a').length);
  });
});

describe('the site page Fixes section', () => {
  const data = sitePreview('home');
  const render = (proven: (typeof data)['fixes']['proven']) =>
    doc(
      renderToStaticMarkup(
        <SiteScreen
          data={{ ...data, fixes: { ...data.fixes, proven } }}
          shell={shellPreview('home')}
        />,
      ),
    );

  it('draws nothing when no fix is proven', () => {
    expect(render(null).querySelector('#site-proven')).toBeNull();
  });

  it('lists each proven fix with its card’s lines and link, and the bound when it cut', () => {
    const d = render({
      title: 'Fixed, and proven',
      bound: 'Fixes verified at the latest check or in the last 30 days.',
      rows: [
        {
          key: 'a',
          title: 'Fix A',
          lines: ['Affected pages: 3, now 0', 'Re-checked 30 Oct, 10:01 UTC · verified'],
          link: { label: 'Fixed, and proven', href: '/audit/c1/fix/a' },
        },
        {
          key: 'b',
          title: 'Fix B',
          lines: null,
          link: { label: 'Fixed, and proven', href: '/audit/c2/fix/b' },
        },
      ],
    });
    const section = d.querySelector('#site-proven')!.parentElement!;
    expect(d.querySelector('#site-proven')!.textContent).toBe('Fixed, and proven');
    const items = [...section.querySelectorAll('li')];
    expect(items.map((li) => li.textContent)).toEqual([
      'Fix AAffected pages: 3, now 0 · Re-checked 30 Oct, 10:01 UTC · verifiedFixed, and proven: Fix A',
      'Fix BFixed, and proven: Fix B',
    ]);
    expect(items.map((li) => li.querySelector('a')!.getAttribute('href'))).toEqual([
      '/audit/c1/fix/a',
      '/audit/c2/fix/b',
    ]);
    expect(section.textContent).toContain(
      'Fixes verified at the latest check or in the last 30 days.',
    );
  });
});
