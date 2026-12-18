/**
 * S-13: every link and button a reader of a shared report can click goes somewhere that exists:
 * the header's Log in and nav, How our crawler works, What Pro includes, Check your own site free,
 * the audit form's Start the audit, and Report this page; and the neutral unavailable page's one link.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { fixture } from '../../../../lib/v2/fixtures';
import { buildPublicSnapshot } from '../../../../lib/v2/reports/build-snapshot';
import { FIRST_AUDIT } from '../../../../lib/v2/view/segment/test-helpers';
import { clientOffer, publicReportView } from '../../../../lib/v2/view/public-report';
import { ShareUnavailable } from '../share-unavailable/ShareUnavailable';
import { PublicReportScreen } from './PublicReportScreen';

const APP = join(__dirname, '..', '..', '..', '..', 'app');

/** A path is served when a page.tsx or route.ts sits under app, in any route group. */
function served(path: string): boolean {
  const clean = path.split(/[?#]/)[0]!.replace(/^\//, '');
  const groups = ['', '(v2-kept)/', '(account)/', '(v2-preview)/'];
  const parts = clean.split('/');
  const dynamic = [...parts.slice(0, -1), '[slug]'].join('/');
  return groups.some((g) =>
    [clean, dynamic].some((c) =>
      ['page.tsx', 'route.ts'].some((f) => existsSync(join(APP, g + c, f))),
    ),
  );
}

const view = publicReportView(
  buildPublicSnapshot(fixture('bad-site'), FIRST_AUDIT['bad-site'], '2026-11-12T18:00:00.000Z'),
  { index: Boolean(0) },
);
const doc = (el: React.ReactElement) => new JSDOM(renderToStaticMarkup(el)).window.document;
const text = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('the shared report page, every link and button', () => {
  const d = doc(
    <PublicReportScreen
      view={view}
      offer={clientOffer({ billingOpen: true, agencyOpen: false })}
    />,
  );
  const links = [...d.querySelectorAll('a[href]')];
  const byText = (t: string) => links.find((a) => text(a) === t);

  it.each([
    ['Log in', '/login'],
    ['How our crawler works', '/bot'],
    ['What Pro includes', '/pricing'],
    ['Check your own site free', '/?ref=share'],
    ['Report this page', '/takedown'],
  ])('%s goes to %s', (label, href) => {
    expect(byText(label)?.getAttribute('href')).toBe(href);
  });

  it('every link on the page points at a page that exists', () => {
    const missing = links
      .map((a) => a.getAttribute('href')!)
      .filter((h) => h.startsWith('/') && !h.startsWith('//'))
      .filter((h) => h !== '/' && !served(h));
    expect(missing).toEqual([]);
  });

  it('Start the audit is the submit button of the audit form, which has its URL field', () => {
    const form = d.querySelector('form[aria-label="Audit your site"]')!;
    expect(form).not.toBeNull();
    expect(form.querySelector('input[name="url"]')).not.toBeNull();
    const submit = form.querySelector('button[type="submit"]')!;
    expect(text(submit)).toBe('Start the audit');
    expect(submit.hasAttribute('disabled')).toBe(false);
  });

  it('no link is left without an address', () => {
    expect([...d.querySelectorAll('a')].filter((a) => !a.getAttribute('href'))).toEqual([]);
  });
});

describe('the unavailable page', () => {
  it('offers one link, to a free check, and nothing of the report', () => {
    const d = doc(<ShareUnavailable slug="a-link" />);
    const links = [...d.querySelectorAll('main a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/?ref=share']);
    expect(text(d.querySelector('h1')!)).toBe('This report is no longer available');
  });
});
