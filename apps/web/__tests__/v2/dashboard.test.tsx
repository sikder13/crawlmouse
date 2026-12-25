/**
 * The dashboard against Final-Dashboard-Day0 and Final-Dashboard: the visible text outside the rail
 * equals the locked HTML with the registered changes applied (lib/v2/copy/dashboard.ts) and nothing
 * else, one orange element, the rail's links and counts, and every action stopped.
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DashboardScreen } from '../../components/v2/screens/dashboard/DashboardScreen';
import { SiteScreen } from '../../components/v2/screens/site/SiteScreen';
import {
  dashboardPreview,
  shellPreview,
  sitePreview,
} from '../../app/(v2-preview)/v2-preview/_preview/accounts';
import { ACCOUNT_ACTIONS } from '../../lib/v2/view/dashboard';
import { expected, firstDifference, locked, renderedText, withoutShell } from './_lib/lock';

const render = (name: Parameters<typeof dashboardPreview>[0]) =>
  renderToStaticMarkup(<DashboardScreen data={dashboardPreview(name)} />);
const primaries = (html: string) => html.match(/data-v2-primary=""/g) ?? [];
/** The rail's link labels in order, counts removed, from a nav's markup. */
const railLabels = (nav: string) =>
  [...nav.matchAll(/<a [^>]*>(?:<span>)?([^<]+)/g)].map((m) =>
    m[1]!.trim().replaceAll('&amp;', '&'),
  );

describe.each([
  ['day0', 'Final-Dashboard-Day0.dc.html', 'dashboard-day0'],
  ['home', 'Final-Dashboard.dc.html', 'dashboard'],
] as const)('Dashboard %s against %s', (name, file, screen) => {
  const html = render(name);
  const lockedHtml = locked(file);

  it('reads as the locked HTML outside the rail, with each registered change and nothing else', () => {
    expect(
      firstDifference(
        expected(withoutShell(lockedHtml).rest, screen),
        renderedText(withoutShell(html).rest),
      ),
    ).toBeNull();
  });

  it('has the rail’s links in the locked order, with Seats before Settings, counted from the view model', () => {
    // Ours: the rail's links, then Plan & billing, which the shell keeps in the rail's foot (PR a).
    const ours = withoutShell(html)
      .cut.filter((c) => /aria-label="Main"|data-v2-rail-plan=""/.test(c))
      .join('');
    const [theirs] = withoutShell(lockedHtml).cut;
    // The locked rail has no Seats; it was reached only by typing its address (D-24, F-287). Nor
    // Plan & billing, reached only through Settings (note 015); both previews read as the owner.
    // v2-flows §1 lists Reports before Competitors; the locked rail had them the other way round.
    const lockedOrder = railLabels(theirs!);
    const locked = lockedOrder.filter((l) => l !== 'Reports');
    locked.splice(locked.indexOf('Competitors'), 0, 'Reports');
    expect(lockedOrder).toContain('Reports');
    const settings = locked.indexOf('Settings');
    expect(settings).toBeGreaterThan(0);
    expect(railLabels(ours)).toEqual([
      ...locked.slice(0, settings),
      'Seats',
      ...locked.slice(settings),
      'Plan & billing',
    ]);
    const data = dashboardPreview(name);
    for (const n of data.shell.nav) {
      if (n.count) expect(ours).toContain(`<span>${n.label}</span><span`);
    }
    expect(ours).toMatch(/aria-current="page"[^>]*><span>Sites</);
  });

  it('has exactly one orange element, in the header (DESIGN-LOCK §7.5)', () => {
    expect(primaries(html)).toHaveLength(1);
    const header = html.slice(
      html.indexOf('<header', html.indexOf('<main')),
      html.indexOf('</header>', html.indexOf('<main')),
    );
    expect(primaries(header)).toHaveLength(1);
  });

  it('posts every form to a route CC-26b or CC-27b owns, or the rail’s sign-out or Feedback, never with a GET', () => {
    const routes = [
      ...Object.values(ACCOUNT_ACTIONS).map(
        (a) => new RegExp(`^${a.route.replace(/\[\w+\]/g, '[^/]+')}$`),
      ),
      // The rail's Sign out (D-23): the logout route the sign-in pages already post to.
      /^\/api\/auth\/logout$/,
      // The rail's Feedback button without script (#499).
      /^\/api\/feedback$/,
    ];
    const forms = [...html.matchAll(/<form [^>]*>/g)].map(([tag]) => [
      tag,
      tag.match(/ method="([^"]+)"/)?.[1],
      tag.match(/ action="([^"]+)"/)?.[1],
    ]);
    expect(forms.length).toBeGreaterThan(0);
    for (const [, method, action] of forms) {
      expect(method).toBe('post');
      expect(
        routes.some((r) => r.test(action!)),
        action,
      ).toBe(true);
    }
  });
});

describe.each(['clean', 'withheld'] as const)('Dashboard, %s', (name) => {
  const html = render(name);
  it('has exactly one orange element', () => {
    expect(primaries(html)).toHaveLength(1);
  });
});

describe('Dashboard, clean: the one-time trial offer (H5)', () => {
  it('offers 14 days of Pro as an ordinary button, the company’s ask and not the reader’s action', () => {
    const html = render('clean');
    expect(html).toContain('Start 14 days of Pro');
    const card = html.slice(html.indexOf('Start 14 days of Pro'));
    expect(card.slice(0, card.indexOf('</section>'))).not.toContain('data-v2-primary');
  });
});

describe('Dashboard, withheld: the sites the health mean leaves out (D5)', () => {
  it('says how many and why, beside the mean', () => {
    expect(render('withheld')).toContain('1 site excluded: AI readability withheld');
  });
});

describe('Each action’s context reaches the page it is on', () => {
  /** Every action in a view model: an object with a route and a non-empty context. */
  const contexts = (data: unknown): string[] => {
    const out: string[] = [];
    const walk = (x: unknown) => {
      if (Array.isArray(x)) x.forEach(walk);
      else if (x && typeof x === 'object') {
        const o = x as Record<string, unknown>;
        if (typeof o.route === 'string' && typeof o.context === 'string' && o.context) {
          out.push(o.context);
        }
        Object.values(o).forEach(walk);
      }
    };
    walk(data);
    return out;
  };
  const text = (html: string) =>
    html
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&#x27;|&#39;/g, "'")
      .replace(/&quot;/g, '"');

  it.each(['day0', 'home', 'clean', 'withheld'] as const)('dashboard, %s', (name) => {
    const data = dashboardPreview(name);
    // On Free the screen draws the shell and the Free body in place of the rest (DashboardScreen).
    const found = contexts(data.free ? { shell: data.shell, free: data.free } : data);
    const page = text(renderToStaticMarkup(<DashboardScreen data={data} />));
    for (const c of found) expect(page, c).toContain(c);
    if (name === 'home') expect(found).toContain('the other changes');
  });

  it.each(['home', 'clean', 'withheld'] as const)('site, %s', (name) => {
    const data = sitePreview(name);
    const found = contexts(data);
    const page = text(renderToStaticMarkup(<SiteScreen data={data} shell={shellPreview(name)} />));
    if (name !== 'clean') expect(found.length).toBeGreaterThan(0);
    for (const c of found) expect(page, c).toContain(c);
  });
});
