// @vitest-environment jsdom
/**
 * Issue #516 (UI-4): the kept audit's Share and Download PDF, "Make the PDF" while it works, the
 * site picker's Show, and the prompt a locked export opens. tests/e2e/ui4-report-actions.spec.ts
 * presses the same controls in a browser.
 */
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { proReportsPreview } from '../../app/(v2-preview)/v2-preview/_preview/reports-pro';
import { reportsPreview } from '../../app/(v2-preview)/v2-preview/_preview/screens';
import { SEGMENT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/segments';
import { LiveActions } from '../../components/v2/screens/account/LiveActions';
import { ReportsScreen } from '../../components/v2/screens/reports/ReportsScreen';
import { ReportsProScreen } from '../../components/v2/screens/reports-pro/ReportsProScreen';
import { AuditPageProvider } from '../../components/v2/screens/result/AuditPage';
import { ReportActions } from '../../components/v2/screens/result/ReportActions';
import { ExportCsv } from '../../components/v2/screens/segment/SegmentParts';
import { REPORT_ACTIONS_COPY as COPY } from '../../lib/v2/copy/report-actions';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CHECK = 'c0000000-0000-4000-8000-000000000006';
const SITE = '50000000-0000-4000-8000-000000000001';
const REPORT = '60000000-0000-4000-8000-000000000001';

let root: Root;
let host: HTMLDivElement;
const assign = vi.fn();

const button = (name: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === name) ?? null;
const said = () => [...host.querySelectorAll('[role="status"]')].map((s) => s.textContent).join('');
const draw = (node: ReactNode) => act(async () => root.render(node));
const click = (name: string) =>
  act(async () => {
    button(name)!.click();
    await new Promise((done) => setTimeout(done, 0));
  });
const answer = (status: number, body: unknown) =>
  vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }));
const actions = (plan: 'free' | 'pro') => (
  <AuditPageProvider
    page={{
      checkId: CHECK,
      checkRef: 'ref',
      from: 'result',
      links: {},
      report: { siteId: SITE, plan },
    }}
  >
    <ReportActions />
  </AuditPageProvider>
);

beforeEach(() => {
  // jsdom has the element and not its methods.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  assign.mockClear();
  vi.stubGlobal('location', { ...window.location, origin: 'https://crawlmouse.com', assign });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('Download PDF on a kept audit', () => {
  it('says it is working, then downloads the report it made; a second press makes no other', async () => {
    let finish: (r: Response) => void = () => undefined;
    const fetcher = vi.fn(
      (_url: string, _init: RequestInit) => new Promise<Response>((done) => (finish = done)),
    );
    vi.stubGlobal('fetch', fetcher);
    await draw(actions('pro'));
    await click(COPY.pdf.button);
    expect(button(COPY.pdf.working)?.getAttribute('aria-busy')).toBe('true');
    expect(assign).not.toHaveBeenCalled();
    await act(async () => finish(new Response(JSON.stringify({ reportId: REPORT }))));
    expect(assign).toHaveBeenCalledWith(`/api/report-files/${REPORT}/download`);
    expect(said()).toBe(COPY.pdf.started);
    await click(COPY.pdf.button);
    expect(assign).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]![0]).toBe('/api/reports');
    expect(JSON.parse(fetcher.mock.calls[0]![1].body as string)).toEqual({
      kind: 'audit_pdf',
      siteId: SITE,
      checkId: CHECK,
    });
  });

  it.each([
    ['auth_required', 401, COPY.pdf.signedOut],
    ['role_refused', 403, COPY.pdf.role],
    ['rate_limited', 429, COPY.pdf.capped],
    ['report_failed', 500, COPY.pdf.failed],
  ])('a refusal of %s says so and downloads nothing', async (error, status, sentence) => {
    vi.stubGlobal('fetch', answer(status, { error }));
    await draw(actions('pro'));
    await click(COPY.pdf.button);
    expect(said()).toBe(sentence);
    expect(button(COPY.pdf.button)?.disabled).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });

  it('on Free opens the upgrade prompt and asks for nothing', async () => {
    const fetcher = answer(200, {});
    vi.stubGlobal('fetch', fetcher);
    await draw(actions('free'));
    await click(COPY.pdf.button);
    const dialog = host.querySelector('dialog')!;
    expect(dialog.textContent).toContain(COPY.upgrade.body);
    expect(dialog.querySelector('a')?.getAttribute('href')).toBe('/settings/plan');
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('Share on a kept audit', () => {
  it('publishes nothing until asked, then shows the link', async () => {
    const fetcher = answer(200, { slug: 'a-link', alreadyPublic: false });
    vi.stubGlobal('fetch', fetcher);
    await draw(actions('pro'));
    await click(COPY.share.button);
    expect(host.querySelector('dialog')?.open).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
    await click(COPY.share.create);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['/api/reports/mint']);
    expect(host.querySelector('code')?.textContent).toBe('https://crawlmouse.com/r/a-link');
  });

  it('a seat that may not publish is told so', async () => {
    vi.stubGlobal('fetch', answer(403, { error: 'role_refused' }));
    await draw(actions('pro'));
    await click(COPY.share.button);
    await click(COPY.share.create);
    expect(said()).toBe(COPY.share.role);
  });
});

it('a page that is no kept audit draws neither control', async () => {
  await draw(<ReportActions />);
  expect(host.innerHTML).toBe('');
});

describe('a locked CSV export', () => {
  it.each([
    ['/settings/plan', COPY.upgrade.plan],
    ['#keep', COPY.upgrade.keep],
  ])('opens the prompt, whose link goes to %s, and closes', async (offerHref, label) => {
    const { frame } = SEGMENT_PREVIEWS.access('clean');
    await draw(
      <ExportCsv frame={{ ...frame, exportCsv: null, offerHref }} offer="Export CSV with Pro" />,
    );
    expect(host.querySelector('dialog')).toBeNull();
    await click('Export CSV with Pro');
    const link = host.querySelector('dialog a')!;
    expect([link.textContent, link.getAttribute('href')]).toEqual([label, offerHref]);
    await click('Close');
    expect(host.querySelector('dialog')).toBeNull();
  });
});

describe('the Reports page', () => {
  const pro = proReportsPreview('made', '/reports');
  const free = reportsPreview('home');
  const oneSite = <T extends typeof free>(d: T): T => ({
    ...d,
    make: { ...d.make, sites: d.make.sites.slice(0, 1) },
  });

  it.each([
    ['Pro', () => <ReportsProScreen data={pro} />],
    ['Free and Agency', () => <ReportsScreen data={free} />],
  ])(
    '%s: "Make the PDF" says it is working, and a second press posts nothing',
    async (_n, screen) => {
      await draw(<LiveActions>{screen()}</LiveActions>);
      const form = button('Make the PDF')!.closest('form')!;
      const submit = async () => {
        const e = new Event('submit', { bubbles: true, cancelable: true });
        await act(async () => void form.dispatchEvent(e));
        return e.defaultPrevented;
      };
      expect(await submit()).toBe(false);
      const busy = form.querySelector('button')!;
      expect(busy.textContent).toBe('Making the PDF…');
      expect(busy.getAttribute('aria-busy')).toBe('true');
      expect(form.querySelector('[role="status"]')?.textContent).toBe('Making the PDF…');
      expect(await submit()).toBe(true);
    },
  );

  it('Show is there for several sites and hidden for one', async () => {
    expect(pro.make.sites.length).toBeGreaterThan(1);
    for (const [screen, shown] of [
      [<ReportsProScreen key="a" data={pro} />, true],
      [<ReportsProScreen key="b" data={oneSite(pro)} />, false],
      [<ReportsScreen key="c" data={free} />, true],
      [<ReportsScreen key="d" data={oneSite(free)} />, false],
    ] as const) {
      await draw(screen);
      expect(button('Show') !== null).toBe(shown);
      expect(host.querySelector('#report-site') !== null).toBe(shown);
    }
  });

  it('Show changes the site the card makes reports for', () => {
    const other = pro.make.sites.find((s) => s.value !== pro.make.selected)!;
    const next = proReportsPreview('made', '/reports', other.value).make;
    expect(next.sub).toContain(other.label);
    expect(next.sub).not.toBe(pro.make.sub);
  });
});
