// @vitest-environment jsdom
/**
 * Issue #696: "Check now" on a status line. A live page's press posts once to that site's manual-look
 * route; a preview's does nothing.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));

import type { MonitoringStatusView } from '../../../../lib/v2/view/monitoring-status';
import { LiveActions } from './LiveActions';
import { MonitoringStatuses } from './MonitoringStatus';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const status = (siteId: string): MonitoringStatusView => ({
  siteId,
  host: `${siteId}.example`,
  line: {
    state: 'unchecked',
    sentence: 'Not checked today.',
    action: { label: 'Check now', href: '/timeline' },
  },
  openIncidents: 0,
  checkNow: [],
});
const statuses = [status('one'), status('two')];

let root: Root;
let box: HTMLElement;
const post = vi.fn(async () => Response.json({ started: false, message: 'Used up.' }));

beforeEach(() => {
  vi.stubGlobal('fetch', post);
  post.mockClear();
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.unstubAllGlobals();
});

const press = (n: number) =>
  act(async () => {
    box.querySelectorAll('button')[n]!.click();
  });

it('posts once, for the site of its own row, and says there what came back', async () => {
  act(() =>
    root.render(
      <LiveActions>
        <MonitoringStatuses statuses={statuses} />
      </LiveActions>,
    ),
  );
  await press(1);
  expect(post.mock.calls).toEqual([
    ['/api/sites/two/manual-look', expect.objectContaining({ method: 'POST' })],
  ]);
  const rows = [...box.querySelectorAll('tbody tr')].map((tr) => tr.textContent);
  expect(rows[0]).not.toContain('Used up.');
  expect(rows[1]).toContain('Used up.');
});

it('does nothing on a preview', async () => {
  act(() => root.render(<MonitoringStatuses statuses={statuses} />));
  await press(0);
  expect(post).not.toHaveBeenCalled();
});
