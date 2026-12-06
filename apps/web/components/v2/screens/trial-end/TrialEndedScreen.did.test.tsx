/**
 * Note 049 (b): after a trial has ended, the page keeps what the trial did, above the plan to choose
 * again, marked as an addition to the locked screen.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { FixtureDataset } from '@crawlmouse/types/v2';
import { fixture } from '../../../../lib/v2/fixtures';
import { trialPage } from '../../../../lib/v2/view/trial-end';
import { TrialEndedScreen } from './TrialEndScreen';

const BAD = 'a0000000-0000-4000-8000-000000000001';

function ended(): FixtureDataset {
  const d = fixture('bad-site');
  return {
    ...d,
    accounts: d.accounts.map((a) =>
      a.id === BAD
        ? {
            ...a,
            state: 'free',
            trial_ends_at: null,
            state_history: [
              ...a.state_history,
              { state: 'free', since: '2026-11-08T02:41:00.000Z' },
            ],
          }
        : a,
    ),
  };
}

describe('Trial ended keeps what the trial did', () => {
  it('draws it before the banner that holds the plan to choose again, as an addition', () => {
    const p = trialPage(ended(), { accountId: BAD, now: '2026-11-09T15:00:00.000Z' });
    if (p?.kind !== 'after') throw new Error('expected the after state');
    const html = renderToStaticMarkup(<TrialEndedScreen data={p.view} />);
    const did = html.indexOf(p.view.did.title);
    const banner = html.indexOf(p.view.banner.title);
    expect(did).toBeGreaterThan(-1);
    expect(banner).toBeGreaterThan(did);
    // The block sits inside the addition marker.
    const marker = html.lastIndexOf('data-v2-addition', did);
    expect(marker).toBeGreaterThan(-1);
    for (const r of p.view.did.rows) expect(html).toContain(r.label);
  });
});
