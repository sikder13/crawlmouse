/**
 * Note 049 (b): after a trial has ended, the page keeps what the trial did, above the plan to choose
 * again, marked as an addition to the locked screen.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { FixtureDataset } from '@crawlmouse/types/v2';
import { fixture } from '../../../../lib/v2/fixtures';
import { trialPage } from '../../../../lib/v2/view/trial-end';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { trialEndPreview } from '../../../../app/(v2-preview)/v2-preview/_preview/screens';
import { TrialEndedScreen, TrialEndScreen } from './TrialEndScreen';
import styles from './TrialEndScreen.module.css';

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

// D2's after-trial page (research/v2-small-pages.html, te_free and te_one): the lists are ruled tables
// under uppercase labels, the panel and banner take D2's padding and faces. The reminder page before
// the end is the locked Final-TrialEnd and keeps its own parts.
describe('Trial ended in D2’s parts', () => {
  const css = readFileSync(join(__dirname, 'TrialEndScreen.module.css'), 'utf8');
  /** The declarations of the rule whose selector list is exactly `selector`, outside any @media. */
  const rule = (selector: string) => {
    const top = css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '');
    const m = [...top.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(
      (r) =>
        r[1]!
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .trim()
          .replace(/\s+/g, ' ') === selector,
    );
    if (!m) throw new Error(`no rule ${selector}`);
    return m[2]!.replace(/\s+/g, ' ').trim();
  };

  const p = trialPage(ended(), { accountId: BAD, now: '2026-11-09T15:00:00.000Z' });
  if (p?.kind !== 'after') throw new Error('expected the after state');
  const after = renderToStaticMarkup(<TrialEndedScreen data={p.view} />);
  const before = renderToStaticMarkup(<TrialEndScreen data={trialEndPreview()} />);
  const count = (html: string, cls: string) =>
    (html.match(new RegExp(`class="[^"]*\\b${cls}\\b`, 'g')) ?? []).length;

  it('draws the did table and both lists as ruled tables, and the lists under D2’s labels', () => {
    expect(count(after, styles.teTable!)).toBe(3);
    expect(count(after, styles.teLh!)).toBe(2);
    expect(count(after, styles.listHead!)).toBe(0);
  });

  it('leaves the locked reminder page’s parts as they were', () => {
    for (const cls of [styles.teTable!, styles.teLh!, styles.teBanner!, styles.tePanel!]) {
      expect(count(before, cls), cls).toBe(0);
    }
    expect(count(before, styles.listHead!)).toBe(2);
  });

  it('holds D2’s values: the rule above each row, the label face, the banner title', () => {
    expect(rule('.teTable table th, .teTable table td')).toContain(
      'border-top: 1px solid var(--v2-line2);',
    );
    expect(rule('.teLh')).toContain('text-transform: uppercase;');
    expect(rule('.teLh')).toContain('font: 600 13px var(--v2-font-body);');
    expect(rule('.teBt')).toContain('font: 600 19px/1.35 var(--v2-font-display);');
    expect(rule('.teH1')).toContain('font: 600 28px/1.25 var(--v2-font-display);');
    expect(rule('.teLists')).toContain('gap: 20px 32px;');
  });

  it('pads the reminder page’s banner 22px by 24px, on the banner it draws', () => {
    expect(count(before, styles.banner!)).toBe(1);
    expect(rule('.banner')).toContain('padding: 22px 24px;');
  });
});
