/**
 * The four public pages' previews with every sprint feature on for everyone: each draws the whole
 * page with a sentence each feature adds, and the same primary actions as the page has without them.
 */
import type { ReactElement } from 'react';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/registry';
import { SPRINT_ON } from '../../app/(v2-preview)/v2-preview/_preview/sprint';
import { sprintPublic } from '../../lib/v2/sprint-flags';

vi.mock('server-only', () => ({}));
// The fonts come from next/font/google, which only Next's compiler loads.
vi.mock('@/lib/marketing-fonts', () => ({ MARKETING_FONT_VARIABLES: '' }));

const PAGES = {
  '/v2-preview/screens/pricing/sprint': {
    load: () => import('../../app/(v2-preview)/v2-preview/screens/pricing/sprint/page'),
    without: () => import('../../app/(v2-preview)/v2-preview/screens/pricing/buy/page'),
    says: [
      'Watched daily; robots.txt read every hour',
      'A Today board',
      'Can I get a refund?',
      'one reminder 30 days before a yearly plan renews',
    ],
  },
  '/v2-preview/screens/agencies/sprint': {
    load: () => import('../../app/(v2-preview)/v2-preview/screens/agencies/sprint/page'),
    without: () => import('../../app/(v2-preview)/v2-preview/screens/agencies/page'),
    says: ['Which clients need you this morning', 'Alerts routed per client', 'Proof report'],
  },
  '/v2-preview/screens/product/sprint': {
    load: () => import('../../app/(v2-preview)/v2-preview/screens/product/sprint/page'),
    without: null,
    says: [
      'Every paid site is looked at once a day',
      'One next step',
      'Outgoing webhook',
      'one message per problem, however many pages it touches',
      'email · Slack · webhook',
    ],
  },
  '/v2-preview/screens/home/sprint': {
    load: () => import('../../app/(v2-preview)/v2-preview/screens/home/sprint/page'),
    without: () => import('../../app/(v2-preview)/v2-preview/screens/home/buy/page'),
    says: [
      'Watched every day on Pro',
      'a Today board for every client',
      'Buy Agency',
      'One next step',
    ],
  },
} as const;

const primaries = (html: string) => (html.match(/data-v2-primary=""/g) ?? []).length;
const draw = async (load: () => Promise<{ default: unknown }>) => {
  const { default: Page } = await load();
  return renderToStaticMarkup((Page as () => ReactElement)());
};

afterEach(() => vi.unstubAllEnvs());

describe.each(Object.entries(PAGES))('%s', (path, { load, without, says }) => {
  it('is registered, and draws the page with what the sprint adds', async () => {
    expect(PREVIEWS.find((p) => p.path === path)).toMatchObject({ kind: 'screen' });
    const html = await draw(load);
    const { document } = new JSDOM(html).window;
    expect(document.querySelectorAll('h1')).toHaveLength(1);
    for (const text of says) expect(document.body.textContent).toContain(text);
    if (without) expect(primaries(html)).toBe(primaries(await draw(without)));
  });

  it('is a 404 on a Vercel deployment', async () => {
    vi.stubEnv('VERCEL', '1');
    await expect(draw(load)).rejects.toThrow(/NEXT_(?:HTTP_ERROR_FALLBACK;404|NOT_FOUND)/);
  });
});

it('they show what the switches at 1 show', () => {
  for (const name of [
    'V2_MONITORING_ENGINE',
    'V2_MONITORING_UI',
    'V2_INCIDENT_ALERTS',
    'V2_WEBHOOKS_AND_DEPLOY_HOOKS',
    'V2_AGENCY_TODAY',
    'V2_PROOF_REPORTS_V1',
    'V2_DIRECT_BUY',
    'V2_YEARLY_RENEWAL_EMAIL',
  ])
    vi.stubEnv(name, '1');
  expect(sprintPublic()).toEqual(SPRINT_ON);
});
