// @vitest-environment jsdom
/**
 * The without-JavaScript page's "Full render" button on a live audit (note 154's sweep). It is an
 * `ActionControl`, which stops its submit unless a `LiveActions` sits above it: the page the route
 * renders must let the press post, as the form does with no JavaScript. The check is the preview's
 * bad-site fixture, rendered by `SegmentBody` as the route renders a ready check.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { fixture } from '../../../../lib/v2/fixtures';
import { CHECKS } from '../../../../lib/v2/recordings';
import { fullRenderControl } from '../../../../lib/v2/account/full-render-view';
import type { ReadyCheck } from './page-data';

vi.mock('server-only', () => ({}));
const { SegmentBody } = await import('./ReadyPage');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const read = {
  state: 'ready',
  dataset: fixture('bad-site'),
  checkId: CHECKS.badFirstAudit,
  kept: true,
  plan: 'pro',
  competitors: 0,
} as unknown as ReadyCheck;

describe('the audit’s without-JavaScript page, live', () => {
  it('a press on "Full render" posts the form, not stopped', () => {
    const control = fullRenderControl({
      limit: 5,
      used: 0,
      ready: true,
      running: false,
      dayRoom: true,
      siteId: '50000000-0000-4000-8000-000000000001',
    });
    expect(control.kind === 'control' && control.action).toBeTruthy();
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<SegmentBody read={read} segment="nojs" fullRender={control} />));
    const forms = [...host.querySelectorAll<HTMLFormElement>('form[method="post"]')].filter((f) =>
      [...new FormData(f).entries()].some(([k, v]) => k === 'full_render' && v === '1'),
    );
    expect(forms).toHaveLength(1);
    const button = forms[0]!.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    const sent: boolean[] = [];
    const listen = (e: Event) => {
      sent.push(e.defaultPrevented);
      e.preventDefault();
    };
    document.addEventListener('submit', listen);
    act(() => button.click());
    document.removeEventListener('submit', listen);
    expect(sent).toEqual([false]);
  });
});
