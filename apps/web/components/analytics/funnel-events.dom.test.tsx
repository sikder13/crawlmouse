// @vitest-environment jsdom
/**
 * A-2 — the stranger-to-paid funnel's browser events, from the components a visitor uses: each
 * fires once per action, with the documented properties (lib/analytics-registry.ts), with no
 * address, check id or email in them, and none from a preview (no audit page around it).
 */
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EVENT_REGISTRY } from '@/lib/analytics-registry';
import {
  AuditPageProvider,
  UpgradeButton,
  UpgradePromptShown,
} from '../v2/screens/result/AuditPage';
import { FindingFold } from '../v2/screens/result/FindingFold';
import { KeepBar } from '../v2/screens/result/KeepBar';
import { CopyText } from '../v2/screens/segment/CopyText';
import { LoginForm } from '../v2/screens/login/LoginForm';
import { SignupForm } from '../v2/screens/signup/SignupForm';
import { CtaLink } from './CtaLink';
import { CtaButton } from '../v2/CtaButton';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/lib/turnstile-client', () => ({
  turnstileEnabled: () => false,
  TURNSTILE_SITE_KEY: undefined,
}));
const sent = vi.hoisted(() => ({
  events: [] as { event: string; props: Record<string, unknown>; options?: unknown }[],
  identified: false,
}));
vi.mock('@/lib/analytics', () => ({
  track: (event: string, props: Record<string, unknown>, options?: unknown) =>
    sent.events.push({ event, props, ...(options === undefined ? {} : { options }) }),
  browserIsIdentified: () => sent.identified,
}));

const CHECK = '0b8c6f8e-3c55-4d1b-9a7a-2f0c4f9d6c11';
const EMAIL = 'keeper@example.com';
const page = { checkId: CHECK, checkRef: 'ref-1', from: 'result' as const, links: {} };

let root: Root | null = null;
let went: string[];

function mount(node: ReactNode): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  act(() => {
    root = createRoot(host);
    root.render(node);
  });
  return host;
}
const live = (node: ReactNode) => <AuditPageProvider page={page}>{node}</AuditPageProvider>;
const click = (el: Element) => act(() => (el as HTMLElement).click());

async function submit(host: HTMLElement, email = EMAIL) {
  (host.querySelector('input[name="email"]') as HTMLInputElement).value = email;
  await act(async () => {
    host
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 0));
  });
}

/** Every property an event carries is in its registry row. */
function documented() {
  for (const { event, props } of sent.events) {
    const allowed = new Set(
      EVENT_REGISTRY[event as keyof typeof EVENT_REGISTRY].senders.flatMap((s) => s.properties),
    );
    for (const key of Object.keys(props)) expect(allowed, `${event}.${key}`).toContain(key);
  }
}

beforeEach(() => {
  sent.events.length = 0;
  sent.identified = false;
  went = [];
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
  vi.stubGlobal('location', {
    ...window.location,
    pathname: `/audit/${CHECK}/overview`,
    assign: (u: string) => went.push(u),
  });
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async () => undefined },
    configurable: true,
  });
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});
afterEach(() => {
  expect(JSON.stringify(sent.events)).not.toContain(CHECK);
  expect(JSON.stringify(sent.events)).not.toContain(EMAIL);
});

describe('keep_clicked', () => {
  it('is sent once per Keep submit, at once, before the page moves to Check your email', async () => {
    const host = mount(live(<KeepBar domain="x.com" expires="26 Oct" initial="open" />));
    await submit(host);
    expect(sent.events).toEqual([
      {
        event: 'keep_clicked',
        props: { from: 'result', check_ref: 'ref-1' },
        options: { instant: true },
      },
    ]);
    expect(went).toEqual(['/check-email?kind=from-audit&site=x.com']);
    documented();
  });
});

describe('finding_expanded', () => {
  const finding = { type: 'access', severity: 'bad', surface: 'ai' as const };

  it('is sent each time the fold opens, never when it closes', () => {
    const host = mount(
      live(
        <FindingFold finding={finding}>
          <summary>s</summary>
        </FindingFold>,
      ),
    );
    const details = host.querySelector('details')!;
    for (const open of [true, false, true]) {
      act(() => {
        details.open = open;
        details.dispatchEvent(new Event('toggle'));
      });
    }
    expect(sent.events).toEqual([
      {
        event: 'finding_expanded',
        props: { finding_type: 'access', severity: 'bad', surface: 'ai', check_ref: 'ref-1' },
      },
      {
        event: 'finding_expanded',
        props: { finding_type: 'access', severity: 'bad', surface: 'ai', check_ref: 'ref-1' },
      },
    ]);
    documented();
  });

  it('is not sent from a preview, or for a fold that is no finding', () => {
    const host = mount(
      <>
        <FindingFold finding={finding}>
          <summary>a</summary>
        </FindingFold>
        {live(
          <FindingFold finding={null}>
            <summary>b</summary>
          </FindingFold>,
        )}
      </>,
    );
    for (const details of host.querySelectorAll('details')) {
      act(() => {
        details.open = true;
        details.dispatchEvent(new Event('toggle'));
      });
    }
    expect(sent.events).toEqual([]);
  });
});

describe('upgrade_prompt_shown and upgrade_clicked', () => {
  it('sends the prompt once when drawn, and one click per press with return_to written ~', () => {
    const host = mount(
      live(
        <>
          <UpgradePromptShown trigger="locked_fix" surface="fix_wall" plan="free" />
          <UpgradeButton href="#keep" trigger="locked_fix" surface="fix_wall">
            See this fix with Pro
          </UpgradeButton>
        </>,
      ),
    );
    click(host.querySelector('a')!);
    expect(sent.events).toEqual([
      {
        event: 'upgrade_prompt_shown',
        props: { trigger: 'locked_fix', surface: 'fix_wall', plan: 'free' },
      },
      {
        event: 'upgrade_clicked',
        props: { trigger: 'locked_fix', surface: 'fix_wall', return_to: '/audit/~/overview' },
        options: { instant: true },
      },
    ]);
    documented();
  });

  it('sends neither from a preview', () => {
    const host = mount(
      <>
        <UpgradePromptShown trigger="more_fixes" surface="result_panel" plan="free" />
        <UpgradeButton href="#keep" trigger="more_fixes" surface="result_panel">
          Keep
        </UpgradeButton>
      </>,
    );
    click(host.querySelector('a')!);
    expect(sent.events).toEqual([]);
  });
});

describe('fix_copied', () => {
  it('is sent once per copy of a fix on an audit page, and not for other copies', async () => {
    const host = mount(
      live(
        <>
          <CopyText text="the packet" fix={{ type: 'prompt', fix_id: 'fx-1', surface: 'result' }}>
            Copy as a prompt
          </CopyText>
          <CopyText text="a raw response">Copy</CopyText>
        </>,
      ),
    );
    const [fixButton, other] = host.querySelectorAll('button');
    await act(async () => {
      fixButton!.click();
      other!.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(sent.events).toEqual([
      { event: 'fix_copied', props: { type: 'prompt', fix_id: 'fx-1', surface: 'result' } },
    ]);
    documented();
  });

  it('is not sent when the browser refuses the copy', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async () => Promise.reject(new Error('denied')) },
      configurable: true,
    });
    const host = mount(
      live(
        <CopyText text="p" fix={{ type: 'prompt', fix_id: 'fx-1', surface: 'result' }}>
          Copy
        </CopyText>,
      ),
    );
    await act(async () => {
      host.querySelector('button')!.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(sent.events).toEqual([]);
  });
});

describe('cta_clicked', () => {
  it('is sent once per click, at once, with the destination’s shape and not its query', () => {
    const host = mount(
      <>
        <CtaLink href="/signup?plan=pro&email=x" ctaId="plan_pro" location="pricing">
          Start
        </CtaLink>
        <CtaButton href="/signup?agency=1" ctaId="agency_trial" location="agencies">
          Trial
        </CtaButton>
      </>,
    );
    for (const a of host.querySelectorAll('a')) {
      a.addEventListener('click', (e) => e.preventDefault());
      click(a);
    }
    expect(sent.events).toEqual([
      {
        event: 'cta_clicked',
        props: { cta_id: 'plan_pro', location: 'pricing', destination: '/signup' },
        options: { instant: true },
      },
      {
        event: 'cta_clicked',
        props: { cta_id: 'agency_trial', location: 'agencies', destination: '/signup' },
        options: { instant: true },
      },
    ]);
    documented();
  });
});

describe('login_link_requested', () => {
  it('is sent once per sign-in submit with no address, from the log-in and sign-up forms', async () => {
    sent.identified = true;
    await submit(mount(<LoginForm doorOpen />));
    act(() => root?.unmount());
    sent.identified = false;
    const host = mount(<SignupForm checksPublic />);
    (host.querySelector('input[name="site"]') as HTMLInputElement).value = 'shop.example';
    await submit(host);
    expect(sent.events).toEqual([
      {
        event: 'login_link_requested',
        props: { from_page: 'login', is_returning: true },
        options: { instant: true },
      },
      {
        event: 'login_link_requested',
        props: { from_page: 'signup', is_returning: false },
        options: { instant: true },
      },
    ]);
    expect(JSON.stringify(sent.events)).not.toContain('shop.example');
    documented();
  });
});
