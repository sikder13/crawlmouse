// @vitest-environment jsdom
/**
 * The sign-up path's clicks (issue #504): the "Keep this audit" bar of a result page, clicked
 * through to the sign-up request, and the upgrade prompts of the result page and the Free
 * dashboard: what they say Pro adds, and where a click on each leads. The waiting screen's email
 * ask is waiting-email-stored.test.tsx.
 */
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  freeBackDataset,
  freeBackViewer,
  freeFirstViewer,
} from '../../app/(v2-preview)/v2-preview/_preview/accounts';
import { RESULT_PREVIEWS } from '../../app/(v2-preview)/v2-preview/_preview/screens';
import { auditPage } from '../../app/audit/[id]/_lib/page-data';
import { LiveActions } from '../../components/v2/screens/account/LiveActions';
import { DashboardScreen } from '../../components/v2/screens/dashboard/DashboardScreen';
import { AuditPageProvider } from '../../components/v2/screens/result/AuditPage';
import { ResultScreen } from '../../components/v2/screens/result/ResultScreen';
import { PlanScreen } from '../../components/v2/screens/settings/PlanScreen';
import { fixture } from '../../lib/v2/fixtures';
import { CHECKS } from '../../lib/v2/recordings';
import { dashboardView } from '../../lib/v2/view/dashboard';
import { settingsView } from '../../lib/v2/view/settings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined }),
  usePathname: () => '/',
}));
vi.mock('@/lib/turnstile-client', () => ({
  turnstileEnabled: () => false,
  TURNSTILE_SITE_KEY: undefined,
}));

const EMAIL = 'visitor@example.com';
const CHECK = CHECKS.badFirstAudit;

let root: Root | null = null;

function mount(node: ReactNode): HTMLElement {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}

const button = (within: ParentNode, label: string): HTMLButtonElement => {
  const found = [...within.querySelectorAll('button')].filter((b) => b.textContent === label);
  expect(found, label).toHaveLength(1);
  return found[0]!;
};

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a result nobody has kept', () => {
  let asked: { url: string; body: unknown }[];
  let went: string[];

  beforeEach(() => {
    asked = [];
    went = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      asked.push({ url, body: JSON.parse(String(init.body)) });
      return new Response('{"ok":true}', { status: 200 });
    });
    vi.stubGlobal('location', {
      ...window.location,
      pathname: `/audit/${CHECK}/overview`,
      assign: (u: string) => went.push(u),
    });
    // A page long enough to scroll, at its top.
    vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(5000);
    vi.stubGlobal('scrollY', 0);
  });

  /** The page as CheckPage draws it: the check's id comes from the audit page around the screen. */
  const open = () =>
    mount(
      <AuditPageProvider page={auditPage(CHECK, 'result')}>
        <ResultScreen data={RESULT_PREVIEWS['bad-site']()} />
      </AuditPageProvider>,
    );
  const bar = (host: HTMLElement) => host.querySelector<HTMLElement>('#keep')!;
  const scroll = () => {
    vi.stubGlobal('scrollY', 500);
    act(() => void window.dispatchEvent(new Event('scroll')));
  };

  async function keep(host: HTMLElement) {
    bar(host).querySelector<HTMLInputElement>('input[name="email"]')!.value = EMAIL;
    await act(async () => {
      button(bar(host), 'Keep it').click();
      await vi.waitFor(() => expect(went).toHaveLength(1));
    });
  }
  /** The free account's sign-up: a link is asked for that claims this check, and the page moves on. */
  function expectSignUp() {
    expect(asked).toEqual([
      {
        url: '/api/auth/magic-link',
        body: expect.objectContaining({ email: EMAIL, claimCheckId: CHECK }),
      },
    ]);
    expect(went).toEqual([expect.stringMatching(/^\/check-email\?kind=from-audit&site=/)]);
  }

  it('shows the keep bar once the reader scrolls, and a click on it reaches sign-up', async () => {
    const host = open();
    expect(bar(host).textContent).toBe('');
    scroll();
    expect(bar(host).textContent).toContain('Keep this audit.');
    expect(bar(host).textContent).toContain('One email creates a free account');
    await keep(host);
    expectSignUp();
  });

  it('put away, the bar still offers “Keep this audit”, which reaches sign-up', async () => {
    const host = open();
    scroll();
    act(() => button(bar(host), 'Not now').click());
    expect(bar(host).querySelector('form')).toBeNull();
    act(() => button(bar(host), 'Keep this audit').click());
    await keep(host);
    expectSignUp();
  });

  it('the upgrade prompt names what Pro adds, and a click reaches the trial’s sign-up', async () => {
    const host = open();
    const prompt = host.querySelector<HTMLElement>('#pro')!;
    for (const adds of [
      'this site checked every week',
      're-runs the audit weekly',
      'tells you when a crawler is blocked',
      'compares you with one competitor',
      '14 days',
    ]) {
      expect(prompt.textContent).toContain(adds);
    }
    expect(bar(host).querySelector('form')).toBeNull();
    const cta = [...prompt.querySelectorAll('a')].find((a) =>
      a.textContent!.startsWith('Keep this audit, start 14 days'),
    )!;
    act(() => cta.click());
    expect(bar(host).textContent).toContain('starts 14 days of Pro');
    await keep(host);
    expectSignUp();
  });
});

describe('the Free dashboard’s upgrade prompt', () => {
  const cases = [
    ['a trial still to use', () => fixture('bad-site'), freeFirstViewer],
    ['a trial already used', freeBackDataset, freeBackViewer],
  ] as const;

  it.each(cases)('%s: names what Pro adds, and leads to the purchase', (_name, data, viewer) => {
    const host = mount(<DashboardScreen data={dashboardView(data(), viewer())} />);
    const prompt = host.querySelector<HTMLElement>('[data-v2-free-pro]')!;
    expect(prompt.querySelector('h2')!.textContent).toBe('What Pro adds');
    for (const adds of [
      'Weekly, not monthly',
      'Every one, with its steps',
      'Sites and seats',
      'A re-check shows each fix worked',
    ]) {
      expect(prompt.textContent).toContain(adds);
    }

    const followed: (string | null)[] = [];
    const follow = (e: MouseEvent) => {
      const link = (e.target as Element).closest('a');
      if (!link) return;
      e.preventDefault();
      followed.push(link.getAttribute('href'));
    };
    document.addEventListener('click', follow);
    act(() => prompt.querySelector('a')!.click());
    document.removeEventListener('click', follow);
    expect(followed).toEqual(['/settings/plan']);

    // The page the click opens, for the same account, with paid plans open.
    const plan = mount(
      <LiveActions>
        <PlanScreen data={settingsView(data(), viewer(), { billingOpen: true })} />
      </LiveActions>,
    );
    const posted: { to: string | null; plan: FormDataEntryValue | null }[] = [];
    const submitted = (e: SubmitEvent) => {
      e.preventDefault();
      const form = e.target as HTMLFormElement;
      posted.push({ to: form.getAttribute('action'), plan: new FormData(form).get('plan') });
    };
    document.addEventListener('submit', submitted);
    act(() =>
      plan.querySelector<HTMLButtonElement>('form[action="/api/billing/checkout"] button')!.click(),
    );
    document.removeEventListener('submit', submitted);
    expect(posted).toEqual([{ to: '/api/billing/checkout', plan: 'pro' }]);
  });
});
