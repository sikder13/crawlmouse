// @vitest-environment jsdom
/**
 * A feature `V2_HIDE_FEATURES` lists as `name:coming` is named and marked "Coming soon" on each
 * surface that names it (the owner's ruling of 29 Nov), and the mark goes when the entry does.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { featureComing, featureShown, hiddenFeatures, shownFeatures } from '../../feature-switch';
import { AlertsScreen } from '../../../components/v2/screens/alerts/AlertsScreen';
import { HomeScreen } from '../../../components/v2/screens/home/HomeScreen';
import { IntegrationsScreen } from '../../../components/v2/screens/integrations/IntegrationsScreen';
import { PricingScreen } from '../../../components/v2/screens/pricing/PricingScreen';
import { SiteScreen } from '../../../components/v2/screens/site/SiteScreen';
import { planFootnote, planGroups } from '../../../components/v2/screens/signup/plan-table';
import { v2LlmsDescriptor } from '../../seo/site-copy';
import { alertDeps } from '../monitor/functions';
import { ALL_SHOWN } from '../features';
import { fixture } from '../fixtures';
import { stateAt } from '../progress';
import { CHECKS, recording } from '../recordings';
import { agenciesView } from './agencies';
import { alertsView } from './alerts';
import { checkDescription, checkPageView } from './check-pages';
import { dashboardView } from './dashboard';
import { homeView } from './home';
import { integrationsView } from './integrations';
import { mapDrawing } from './map';
import { pricingView } from './pricing';
import { siteView } from './site';

const SEVEN = [
  'ai_letter',
  'nojs',
  'rendering',
  'slack',
  'staging_deploys',
  'agency_white_label',
  'agency_domain',
];
const VALUE = SEVEN.map((f) => `${f}:coming`).join(',');
const SOON = shownFeatures({ V2_HIDE_FEATURES: VALUE });
const LIVE = shownFeatures({});

afterEach(() => vi.unstubAllEnvs());

const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const render = (el: Parameters<typeof renderToStaticMarkup>[0]) => doc(renderToStaticMarkup(el));

describe('the variable', () => {
  it('name:coming is coming and shown, not hidden and not unknown', () => {
    const r = hiddenFeatures({ V2_HIDE_FEATURES: ' Slack : COMING , nojs,typo:coming' });
    expect([...r.coming]).toEqual(['slack']);
    expect([...r.hidden]).toEqual(['nojs']);
    expect(r.unknown).toEqual(['typo:coming']);
    expect(featureShown('slack', { V2_HIDE_FEATURES: 'slack:coming' })).toBe(true);
    expect(featureComing('slack', { V2_HIDE_FEATURES: 'slack:coming' })).toBe(true);
  });

  it('hidden wins over coming, in either order', () => {
    for (const v of ['slack,slack:coming', 'slack:coming,slack']) {
      expect(featureShown('slack', { V2_HIDE_FEATURES: v })).toBe(false);
      expect(featureComing('slack', { V2_HIDE_FEATURES: v })).toBe(false);
    }
  });

  it('unset, the record is the one with nothing coming', () => {
    expect(LIVE).toEqual(ALL_SHOWN);
    expect(SOON.coming).toHaveLength(SEVEN.length);
  });
});

const home = (f: typeof SOON) =>
  render(
    <HomeScreen
      data={homeView(
        fixture('bad-site'),
        CHECKS.badFirstAudit,
        { map: mapDrawing('bad-site'), end: stateAt(recording('bad-site').events, Infinity) },
        f,
      )}
    />,
  ).body;

describe('home', () => {
  it('marks the letter, the figures, Slack and the reports under the agency’s brand', () => {
    const text = home(SOON).textContent!;
    expect(text).toContain('alerts to Slack (coming soon)');
    expect(text).toContain('reports on your domain with your logo (coming soon)');
    expect(text).toContain('Text it can read (coming soon)');
    expect(text).toContain('only through JavaScript (coming soon)');
    expect(home(SOON).querySelectorAll('[data-v2-coming]')).toHaveLength(2);
    const card = [...home(SOON).querySelectorAll('[data-v2-grade]')].find((g) =>
      g.textContent!.startsWith('AI readability'),
    )!;
    expect(card.parentElement!.textContent).toContain('Coming soon');
  });

  it('keeps each heading, and has no mark when nothing is coming', () => {
    const heads = (b: Element) => [...b.querySelectorAll('h1,h2')].map((h) => h.textContent);
    expect(heads(home(SOON))).toEqual(heads(home(LIVE)));
    expect(home(LIVE).textContent).not.toMatch(/coming soon/i);
  });
});

const flags = { accountDoor: true, checksPublic: true, billing: true, agencySales: false };
const pricing = (f: typeof SOON) =>
  render(
    <PricingScreen
      view={pricingView({ kind: 'signed_out' }, 'month', new Date('2026-11-30'), flags, f)}
    />,
  );

describe('pricing and the plan comparison', () => {
  it.each(['Slack', 'staging', '10 renders', '30 renders', 'your brand', 'scheduled'])(
    'marks the %s row',
    (label) => {
      const row = [...pricing(SOON).querySelectorAll('li')].find(
        (li) => li.firstElementChild!.textContent === label,
      )!;
      expect(row.querySelector('[data-v2-coming]')?.textContent).toContain('Coming soon');
    },
  );

  // Row 18 is proven for Pro, and Agency's row is the same feature (CTO note 124).
  it.each(['1 competitor', '3 competitors'])('leaves the %s row unmarked', (label) => {
    for (const f of [SOON, LIVE]) {
      const row = [...pricing(f).querySelectorAll('li')].find(
        (li) => li.firstElementChild!.textContent === label,
      )!;
      expect(row.querySelector('[data-v2-coming]')).toBeNull();
    }
  });

  it('leaves competitors unmarked on /agencies', () => {
    const rows = agenciesView({ billing: true, agencySales: false, accountDoor: true }, SOON);
    expect(rows.compare.rows.find((r) => r.key === 'competitors')!.label.coming).toBe(false);
  });

  it('leaves the weekly checks unmarked, with Slack in its own row', () => {
    const row = [...pricing(SOON).querySelectorAll('li')].find((li) =>
      li.textContent!.includes('alerts by email'),
    )!;
    expect(row.textContent).not.toMatch(/slack/i);
    expect(row.querySelector('[data-v2-coming]')).toBeNull();
  });

  it('marks each sentence naming the grade', () => {
    // "Included in every plan" names it twice: the crawler matrix and "Both grades, the same way".
    // Outermost only: an included item's title and text sit inside one element carrying its tags.
    const p = [...pricing(SOON).querySelectorAll('[data-capability~="ai_letter"]')].filter(
      (el) => !el.parentElement?.closest('[data-capability~="ai_letter"]'),
    );
    expect(p).toHaveLength(2);
    for (const el of p) expect(el.textContent).toContain('Coming soon');
  });

  it('Agency keeps "opens shortly", and nothing coming restores the one Slack row', () => {
    expect(pricing(SOON).body.textContent).toContain('opens shortly');
    expect(pricing(LIVE).body.textContent).toContain('alerts by email and Slack');
    expect(pricing(LIVE).body.textContent).not.toContain('Coming soon');
  });

  it('/agencies marks the white-label rows', () => {
    const rows = agenciesView({ billing: true, agencySales: false, accountDoor: true }, SOON);
    expect(rows.comingLabel).toBe('Coming soon');
    const marked = rows.compare.rows.filter((r) => r.label.coming).map((r) => r.key);
    expect(marked).toEqual(
      expect.arrayContaining(['domain', 'sender', 'onePagers', 'reports', 'matrix']),
    );
  });

  it('sign-up’s table and footer', () => {
    const rows = planGroups(SOON).flatMap((g) => g.rows.map((r) => r.what));
    expect(rows.join('\n')).toContain('alerts to Slack (coming soon)');
    expect(rows.join('\n')).toContain('staging audits (coming soon)');
    expect(planFootnote(SOON)).toContain('under your brand (coming soon)');
    expect(planFootnote(LIVE)).not.toContain('coming soon');
  });
});

describe('/llms.txt and the check pages', () => {
  it('say the letter and the figures are coming', () => {
    expect(v2LlmsDescriptor(SOON)).toContain('(an AI readability grade is coming soon)');
    expect(checkDescription('javascript', SOON)).toContain('are coming soon.');
    expect(checkPageView('javascript', SOON).sub).toContain('are coming soon.');
    expect(JSON.stringify(checkPageView('gptbot', SOON).blocks)).toContain(
      'In the AI readability grade (coming soon)',
    );
    expect(checkPageView('javascript', SOON).h1).toBe(checkPageView('javascript', LIVE).h1);
  });
});

const d = fixture('bad-site');
const viewer = { accountId: d.accounts[0]!.id, now: d.as_of };

describe('Integrations', () => {
  const page = (last4: string | null) =>
    render(<IntegrationsScreen data={integrationsView(d, viewer, last4, 'owner', SOON)} />);

  it('draws the connect control disabled, with the label and no form to post', () => {
    const card = page(null).querySelector('[data-v2-integration="slack"]')!;
    expect(card.textContent).toContain('Coming soon');
    expect(card.querySelector('form')).toBeNull();
    const button = [...card.querySelectorAll('button')];
    expect(button.map((b) => [b.textContent, b.disabled])).toEqual([['Connect Slack', true]]);
  });

  it('a stored webhook can still be disconnected, and not replaced or tested', () => {
    const forms = [
      ...page('ab12').querySelectorAll('[data-v2-integration="slack"] form input'),
    ].map((i) => i.getAttribute('name'));
    expect(forms).toContain('clearSlack');
    expect(forms).not.toContain('testSlack');
    expect(forms).not.toContain('slackWebhookUrl');
  });
});

describe('Alerts', () => {
  const seen = structuredClone(d);
  const rule = seen.alert_rules.find((r) => r.kind === 'text_drop' && r.site_id === null)!;
  rule.enabled = true;
  const label = `Text without JavaScript drops more than ${rule.threshold_points} points`;
  const row = (f: typeof SOON) =>
    [...render(<AlertsScreen data={alertsView(seen, viewer, f)} />).querySelectorAll('tr')].find(
      (tr) => tr.textContent!.includes(label),
    )!;

  it('the text rule is off, labelled, and has no switch, though it is stored on', () => {
    expect(row(SOON).querySelector('[role="switch"]')).toBeNull();
    expect(row(SOON).querySelector('[data-v2-coming]')!.textContent).toContain('Coming soon');
    expect(row(LIVE).querySelector('[role="switch"]')!.getAttribute('aria-checked')).toBe('true');
  });

  it('the view holds it off with no toggle, and reads the mark as its state', () => {
    const r = alertsView(seen, viewer, SOON).rules.rows.find((x) => x.label === label)!;
    expect([r.on, r.toggle, r.state]).toEqual([false, null, 'Coming soon']);
  });

  it('each other rule keeps its state and its switch', () => {
    const others = (f: typeof SOON) =>
      alertsView(seen, viewer, f)
        .rules.rows.filter((r) => r.label !== label)
        .map((r) => [r.label, r.on, r.toggle]);
    expect(others(SOON)).toEqual(others(LIVE));
  });

  it('Slack, not connected, reads coming soon', () => {
    const none = structuredClone(seen);
    none.accounts[0]!.integrations = [];
    const slack = alertsView(none, viewer, SOON).channels.rows.find((r) => r.label === 'Slack')!;
    expect(slack.value).toBe('Coming soon');
  });

  it('the rule is off in what sends alerts too, and on once the entry is removed', () => {
    const env = { NEXT_PUBLIC_SUPABASE_URL: 'https://x.test', SUPABASE_SERVICE_ROLE_KEY: 'k' };
    const off = alertDeps({ ...env, V2_HIDE_FEATURES: 'nojs:coming' }).ruleOff!;
    expect(off('text_drop')).toBe(true);
    expect(off('crawler_blocked')).toBe(false);
    expect(alertDeps(env).ruleOff!('text_drop')).toBe(false);
  });

  it('the site page says the same', () => {
    const site =
      d.sites.find((s) => seen.alert_rules.some((r) => r.site_id === s.id)) ?? d.sites[0]!;
    const view = siteView(seen, viewer, site.id, undefined, { features: SOON });
    const r = view.alerts.rows.find((x) => x.label === label)!;
    expect([r.on, r.soon]).toEqual([false, true]);
    const tr = [
      ...render(
        <SiteScreen data={view} shell={alertsView(seen, viewer, SOON).shell} />,
      ).querySelectorAll('tr'),
    ].find((x) => x.textContent!.includes(label))!;
    expect(tr.querySelector('[data-v2-coming]')).not.toBeNull();
    expect(tr.querySelector('[role="switch"]')).toBeNull();
  });
});

describe('the dashboard’s set-up card', () => {
  it('offers no Slack connect while it is coming', () => {
    const none = structuredClone(d);
    none.accounts[0]!.integrations = [];
    const keys = (f: typeof SOON) =>
      JSON.stringify(dashboardView(none, viewer, undefined, undefined, f)).includes(
        'Alerts to Slack, as well as email',
      );
    expect(keys(LIVE)).toBe(true);
    expect(keys(SOON)).toBe(false);
  });
});
