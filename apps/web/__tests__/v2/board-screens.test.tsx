/** Issue #647's four screens as drawn from their fixtures: tables, sections, controls and words. */
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { proofListPreview } from '../../app/(v2-preview)/v2-preview/_preview/boards';
import { PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/registry';
import { ProofListScreen } from '../../components/v2/screens/reports-proof/ProofListScreen';
import { BOARD_ELEMENTS } from './_lib/screens';

const TODAY = '/v2-preview/screens/agency/today';
const ROUTING = '/v2-preview/screens/settings/integrations/agency';
const LIST = '/v2-preview/screens/reports/proof-list';
const REPORT = '/v2-preview/screens/reports/proof-report';

const main = (path: string) =>
  new JSDOM(renderToStaticMarkup(BOARD_ELEMENTS[path]!())).window.document.querySelector('main')!;
const text = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const table = (root: Element, label: string) => root.querySelector(`table[aria-label="${label}"]`)!;
const columns = (t: Element) => [...t.querySelectorAll('thead th')].map(text);
const headings = (root: Element) => [...root.querySelectorAll('h2')].map(text);

afterEach(() => vi.unstubAllEnvs());

describe('the Today board', () => {
  it('is under the rail’s Today with V2_AGENCY_TODAY on', () => {
    vi.stubEnv('V2_AGENCY_TODAY', '1');
    for (const path of [TODAY, `${TODAY}/none`]) {
      const page = new JSDOM(renderToStaticMarkup(BOARD_ELEMENTS[path]!())).window.document;
      expect([...page.querySelectorAll('nav [aria-current]')].map(text)).toEqual(['Today']);
    }
  });

  it('is titled Today in the top bar, under the rail’s Clients while Today is coming', () => {
    for (const path of [TODAY, `${TODAY}/none`]) {
      const page = new JSDOM(renderToStaticMarkup(BOARD_ELEMENTS[path]!())).window.document;
      expect(text(page.querySelector('[data-v2-page-title]')!)).toBe('Today');
      expect(text(page.querySelector('nav [aria-current="page"]')!)).toMatch(/^Clients/);
    }
  });

  it('is one table with the board’s columns and a row for each client', () => {
    const t = table(main(TODAY), 'Clients today');
    expect(columns(t).slice(0, 5)).toEqual([
      'Client site',
      'Result',
      'What changed',
      'Since',
      'Who was told',
    ]);
    expect(t.querySelectorAll('tbody tr')).toHaveLength(12);
  });

  it('draws each result as a glyph with its word, a missed look as not checked', () => {
    const rows = [...table(main(TODAY), 'Clients today').querySelectorAll('tbody tr')];
    for (const r of rows) expect(r.querySelector('[data-v2-pill] svg')).not.toBeNull();
    const roofing = rows.find((r) => text(r).includes('example-roofing.com'))!;
    expect(roofing.querySelector('[data-v2-pill]')!.getAttribute('data-v2-pill')).toBe(
      'unverified',
    );
    expect(text(roofing)).not.toContain('Unchanged');
  });

  it('ends with what clients are told', () => {
    expect(text(main(TODAY))).toContain(
      'Clients are told nothing unless you turn on client alerts for that site. A missed look is shown as not checked, never as unchanged.',
    );
  });
});

describe('per-client routing', () => {
  it('is a table of every client, with the default channel and what is coming under it', () => {
    const root = main(ROUTING);
    const t = table(root, 'Where each client’s alerts go');
    expect(columns(t).slice(0, 4)).toEqual([
      'Client site',
      'Slack channel',
      'Webhook',
      'Client contact',
    ]);
    expect(t.querySelectorAll('tbody tr')).toHaveLength(12);
    expect(headings(root).slice(0, 2)).toEqual([
      'Where each client’s alerts go',
      'Your default channel',
    ]);
    expect(text(root)).toContain('Connected');
    expect(text(root)).toContain('Send a test');
    expect(text(root)).toContain('Coming soon');
  });

  it('every row’s Change or Set up opens that client’s form', () => {
    const t = table(main(ROUTING), 'Where each client’s alerts go');
    const links = [...t.querySelectorAll('tbody tr')].map((r) => ({
      host: text(r.querySelector('td, th')!),
      href: r.querySelector('a')!.getAttribute('href'),
    }));
    expect(links).toHaveLength(12);
    for (const { host, href } of links)
      expect(href).toBe(`/settings/integrations?client=${host}#client-route`);
    expect(t.querySelectorAll('button')).toHaveLength(0);
    expect(text(main(ROUTING))).not.toContain('cannot be changed here yet');
  });

  it('the open form holds what is stored and never an address', () => {
    const root = main(`${ROUTING}/form`);
    const form = root.querySelector('form[action$="/alert-route"]')!;
    const value = (name: string) => form.querySelector(`[name="${name}"]`)!.getAttribute('value');
    expect(value('_method')).toBe('PUT');
    expect(value('contacts')).toBe('ops@example-outfitter.com');
    expect(value('slackWebhookUrl')).toBeNull();
    expect(value('webhookUrl')).toBeNull();
    expect(form.querySelector('[name="enabled"]')!.hasAttribute('checked')).toBe(true);
    expect(text(form)).toContain('Connected, ending QRST.');
    expect(form.querySelector('[data-v2-primary]')!.textContent).toBe('Save');
    for (const input of form.querySelectorAll('input:not([type="hidden"])'))
      expect(
        input.closest('label') ?? form.querySelector(`label[for="${input.id}"]`),
      ).not.toBeNull();
  });

  it('the page’s button goes to a client with no route', () => {
    const root = main(ROUTING);
    const id = root.querySelector('[data-v2-primary]')!.getAttribute('href')!.slice(1);
    expect(text(root.querySelector(`#${id}`)!.closest('tr')!)).toContain('your default channel');
  });
});

describe('the reports list', () => {
  it('is a table with the board’s columns', () => {
    const t = table(main(LIST), 'Reports');
    expect(columns(t)).toEqual(['Report', 'Site', 'Period', 'Made', 'Open']);
    expect(text(t.querySelector('tbody tr')!)).toMatch(
      /Proof report.*example-outfitter\.com.*Tue 1 Dec to Mon 28 Dec.*Mon 28 Dec/,
    );
  });

  it('opens each proof report, and draws no control that does nothing', () => {
    const t = table(main(LIST), 'Reports');
    const rows = [...t.querySelectorAll('tbody tr')];
    expect(rows.map((r) => r.querySelector('a')?.getAttribute('href') ?? null)).toEqual([
      '/reports/example-outfitter-december',
      null, // the audit report, which has no page and no file in the fixture
      '/reports/example-dental-november',
      '/reports/example-outfitter-november',
    ]);
    expect(t.querySelectorAll('button')).toHaveLength(0);
    expect(text(t)).not.toContain('PDF');
  });

  it('an audit report with a page and a file links to both', () => {
    const data = proofListPreview();
    const rows = data.rows.map((r) =>
      r.kind === 'audit' ? { ...r, open: '/reports/a', pdf: '/api/report-files/a' } : r,
    );
    const html = renderToStaticMarkup(<ProofListScreen data={{ ...data, rows }} />);
    const t = table(new JSDOM(html).window.document.querySelector('main')!, 'Reports');
    const audit = [...t.querySelectorAll('tbody tr')].find((r) => text(r).includes('Audit'))!;
    expect([...audit.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '/reports/a',
      '/api/report-files/a',
    ]);
  });
});

describe('the proof report', () => {
  it('has its five sections, in order', () => {
    expect(headings(main(REPORT))).toEqual([
      'Where it stands',
      'Grades over the period',
      'Fixes proven this month',
      'Incidents and recoveries',
      'What this report did not measure',
    ]);
  });

  it('lists fixes and incidents as tables', () => {
    const root = main(REPORT);
    expect(columns(table(root, 'Fixes proven this month'))).toEqual([
      'Fix',
      'Before',
      'After',
      'Proven',
    ]);
    expect(columns(table(root, 'Incidents and recoveries'))).toEqual([
      'Started',
      'What happened',
      'Lasted',
      'State',
    ]);
  });
});

describe.each(Object.keys(BOARD_ELEMENTS))('%s', (path) => {
  it('has the orange elements the registry says, and one h1', () => {
    const root = main(path);
    const orange = PREVIEWS.find((p) => p.path === path)!.orange ?? 1;
    expect(root.querySelectorAll('[data-v2-primary]')).toHaveLength(orange);
    expect(root.querySelectorAll('h1')).toHaveLength(1);
  });

  it('never offers to send anything to a developer', () => {
    expect(renderToStaticMarkup(BOARD_ELEMENTS[path]!())).not.toMatch(/developer/i);
  });

  it('names the zone of the times it shows', () => {
    // The previews' account is in Indiana: each time is on its clock, and none in UTC.
    const said = text(main(path));
    expect(said.match(/\d{2}:\d{2}(?! EST)/g)).toBeNull();
    expect(said).not.toContain('UTC');
  });
});
