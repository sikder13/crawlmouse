// @vitest-environment jsdom
/**
 * S-12: `finding_expanded` from the mounted first screen: one each time a finding's fold is
 * opened, with only documented properties and never the check's id. (`report_viewed` is sent from
 * the server: app/audit/[id]/_lib/report-viewed.test.ts.)
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EVENT_REGISTRY } from '../../lib/analytics-registry';
import { AuditPageProvider } from '../../components/v2/screens/result/AuditPage';
import { ResultScreen } from '../../components/v2/screens/result/ResultScreen';
import { fixture } from '../../lib/v2/fixtures';
import { CHECKS } from '../../lib/v2/recordings';
import { resultView } from '../../lib/v2/view/result';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const sent = vi.hoisted(() => ({ events: [] as { event: string; props: object }[] }));
vi.mock('@/lib/analytics', () => ({
  track: (event: string, props: object) => sent.events.push({ event, props }),
  browserIsIdentified: () => false,
}));

const ID = CHECKS.badFirstAudit;
const page = { checkId: ID, checkRef: 'ref-1', from: 'result' as const, links: {} };
/** The findings' folds: "Show the check" inside a finding opens its command, not another finding. */
const FINDINGS = 'details:not([data-v2-check-fold])';
let root: Root | null = null;

function mount() {
  // The doors open their segments, as on the real page, so each fold names its finding.
  const v = resultView(fixture('bad-site'), ID, {
    map: { nodes: [], positions: {} },
    segmentHref: (key) => `/audit/x/${key}`,
  });
  const host = document.createElement('div');
  document.body.appendChild(host);
  act(() => {
    root = createRoot(host);
    root.render(
      <AuditPageProvider page={page}>
        <ResultScreen data={v} checkId={ID} />
      </AuditPageProvider>,
    );
  });
  return host;
}

function open(fold: HTMLDetailsElement) {
  act(() => {
    fold.open = true;
    fold.dispatchEvent(new Event('toggle'));
  });
}

beforeEach(() => {
  sent.events.length = 0;
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  expect(JSON.stringify(sent.events)).not.toContain(ID);
});

describe('finding_expanded on the first screen', () => {
  it('is sent once each time a finding is opened', () => {
    const host = mount();
    const folds = [...host.querySelectorAll<HTMLDetailsElement>(FINDINGS)];
    expect(folds.length).toBeGreaterThan(1);
    open(folds[0]!);
    open(folds[1]!);
    const expanded = sent.events.filter((e) => e.event === 'finding_expanded');
    expect(expanded).toHaveLength(2);
    for (const e of expanded) expect(e.props).toMatchObject({ check_ref: 'ref-1' });
  });

  it('sends only properties its registry row documents', () => {
    open(mount().querySelector<HTMLDetailsElement>(FINDINGS)!);
    expect(sent.events.length).toBeGreaterThan(0);
    for (const { event, props } of sent.events) {
      const allowed = new Set(
        EVENT_REGISTRY[event as keyof typeof EVENT_REGISTRY].senders.flatMap((s) => s.properties),
      );
      for (const key of Object.keys(props)) expect(allowed, `${event}.${key}`).toContain(key);
    }
  });
});
