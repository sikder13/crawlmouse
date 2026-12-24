import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Change } from '@crawlmouse/types/v2';
import { findCheck, fixture } from '../../fixtures';
import { changesView } from './changes';
import { asFirstSeen, edited } from './test-helpers';

const HISTORY = 'c0000000-0000-4000-8000-000000000006';
const CHALLENGED_RECHECK = 'c0000000-0000-4000-8000-0000000000ca';

const first = (name: Parameters<typeof edited>[0], edit?: Parameters<typeof edited>[1]) => {
  const { d, id } = edited(name, edit);
  return changesView(d, id, { asFirstSeen: asFirstSeen(name) });
};

describe('changesView: a first audit', () => {
  it('says nothing has changed, counts one audit, and lists it with its grades', () => {
    const v = first('bad-site');
    expect(v.state).toBe('first');
    expect(v.headline).toEqual({
      title: 'Nothing has changed yet, because nothing has checked again.',
      pill: { state: 'neutral', label: '1 audit' },
    });
    expect(v.tiles).toEqual([
      { label: 'Audits of this site', value: '1', note: null },
      { label: 'Kept until', value: '26 Oct, 02:34 UTC', note: null },
      { label: 'Next check', value: 'none scheduled', note: null },
    ]);
    expect(v.history).toEqual([
      {
        key: 'c0000000-0000-4000-8000-000000000001',
        when: '25 Oct 2026, 02:34 UTC',
        label: 'First audit · Technical SEO B · 79 · AI readability D · 41',
      },
    ]);
  });

  it('a first audit has no example rows', () => {
    for (const name of ['bad-site', 'clean-site', 'challenged-site'] as const) {
      const v = first(name);
      expect(v.state).toBe('first');
      expect(v.rows).toEqual([]);
      expect(v).not.toHaveProperty('example');
      expect(v.empty!.body).toBe('Changes appear here after the next check of this site.');
      // The removed example's own words, from another store.
      expect(JSON.stringify(v)).not.toMatch(/another store|ClaudeBot blocked on all pages/);
    }
    // A later check has rows of its own, and no empty state.
    expect(changesView(fixture('bad-site'), HISTORY).empty).toBeNull();
  });

  it('says an account keeps it, and when it is next checked, once one does', () => {
    const v = first('challenged-site');
    expect(v.tiles.slice(1)).toEqual([
      { label: 'Kept', value: 'by an account', note: null },
      { label: 'Next check', value: 'weekly, Fri around 06:00', note: null },
    ]);
    expect(v.history[0]!.label).toBe(
      'First audit · Technical SEO C+ · 67 · AI readability withheld',
    );
    expect(v.keep).toBeNull();
    expect(v.historyNote).toBeNull();
  });

  it('reads the grades in the history from the check', () => {
    const v = first('bad-site', (c) => {
      c.technical_seo!.grade = 'B-';
      c.technical_seo!.score = 77;
    });
    expect(v.history[0]!.label).toBe('First audit · Technical SEO B- · 77 · AI readability D · 41');
  });
});

describe('changesView: a check that found changes', () => {
  const v = changesView(fixture('bad-site'), HISTORY);

  it('lists every change of the check, and counts them in the headline', () => {
    expect(v.state).toBe('changes');
    expect(v.rows.map((r) => r.summary)).toEqual([
      'Claude-SearchBot is now blocked on example-outfitter.com',
      'ClaudeBot is now blocked on example-outfitter.com',
      'AI readability moved from D to F',
      '17 pages changed content',
    ]);
    expect(v.headline).toEqual({
      title: 'Four changes found at the Fri 06:02 EDT check.',
      pill: { state: 'neutral', label: '4 changes' },
    });
    expect(v.history).toHaveLength(6);
  });

  it('leaves out a change the same site recorded at another check', () => {
    const d = structuredClone(fixture('bad-site'));
    const earlier = { ...d.changes[0]!, id: '90000000-0000-4000-8000-0000000000ff' };
    earlier.check_id = 'c0000000-0000-4000-8000-000000000005';
    earlier.summary = 'An earlier change at the check before';
    d.changes.push(earlier);
    const rows = changesView(d, HISTORY).rows.map((r) => r.summary);
    expect(rows).toHaveLength(4);
    expect(rows).not.toContain('An earlier change at the check before');
  });

  it('says when, where, the effect, the robots.txt lines and who was told, in the account’s time', () => {
    const [claude, , grade, content] = v.rows;
    expect(claude).toMatchObject({
      when: 'Fri 06:02 EDT',
      kind: 'opened',
      pill: { state: 'bad', label: 'opened' },
      subject: 'crawler access',
      where: 'robots.txt',
      pages: '214 pages',
      effect: 'none',
      verdict: { verdict: 'disallowed_by_robots', evidence: 'declared' },
      told: 'email and Slack #seo, Fri 06:03 EDT',
    });
    expect(claude!.cause).toBe(
      'First observed after robots.txt changed Thu 19:40: a group for "User-agent: ClaudeBot" and "User-agent: Claude-SearchBot" with "Disallow: /" was added.',
    );
    expect(claude!.diff).toEqual([
      { sign: '+', line: 'User-agent: ClaudeBot' },
      { sign: '+', line: 'User-agent: Claude-SearchBot' },
      { sign: '+', line: 'Disallow: /' },
    ]);
    expect(grade!.effect).toBe('AI readability 41 → 22');
    expect(grade!.cause).toBe('First observed at this check; we found no cause.');
    expect(content!.cause).toBe(
      'First observed at this check. What we found: price and stock updates; grades unaffected.',
    );
    expect(content!.told).toBe('nobody was notified');
  });

  // The engine's own cause text is quoted as found, so inputs that contain the phrase are left out:
  // what this pins is the page's wording around it, which says "first observed", never "caused by".
  it('words every cause as first observed or first seen, never as caused by (property)', () => {
    const base = fixture('bad-site').changes[0]!;
    const changeArb = fc.record({
      kind: fc.constantFrom('opened', 'resolved', 'changed'),
      text: fc.string({ minLength: 1, maxLength: 40 }).filter((s) => !/caused by/i.test(s)),
      dated: fc.boolean(),
      hasCause: fc.boolean(),
      told: fc.boolean(),
      seenEarlier: fc.boolean(),
    });
    fc.assert(
      fc.property(fc.array(changeArb, { minLength: 1, maxLength: 5 }), (specs) => {
        const d = structuredClone(fixture('bad-site'));
        // Each change gets a fix of its own, first seen at the first audit or at this check (F-213).
        d.fixes = specs.map((s, i) => ({
          ...d.fixes.find((f) => f.id === base.fix_id)!,
          id: `80000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`,
          first_seen_check_id: s.seenEarlier ? 'c0000000-0000-4000-8000-000000000001' : HISTORY,
        }));
        d.changes = specs.map(
          (s, i): Change => ({
            ...base,
            id: `90000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`,
            kind: s.kind as Change['kind'],
            cause: s.hasCause
              ? { text: s.text, changed_at: s.dated ? base.cause!.changed_at : null, diff: null }
              : null,
            notified: s.told ? base.notified : null,
            fix_id: `80000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`,
          }),
        );
        // An opened row for a fix first seen earlier came back: the engine records a `reopened` event
        // for it at this check (diff/lifecycle.ts), which is what the pill reads.
        d.fix_events = specs.flatMap((s, i) =>
          s.seenEarlier && s.kind === 'opened'
            ? [
                {
                  id: `e0000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`,
                  fix_id: `80000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`,
                  at: base.detected_at,
                  kind: 'reopened' as const,
                  check_id: HISTORY,
                },
              ]
            : [],
        );
        const view = changesView(d, HISTORY);
        return (
          view.rows.length === specs.length &&
          view.rows.every(
            (r, i) =>
              // Seen earlier only for an opened row: a resolved or changed one was observed here.
              (specs[i]!.seenEarlier && specs[i]!.kind === 'opened'
                ? /^First seen at the Sat 24 Oct 22:34 EDT check[.;]/.test(r.cause)
                : /^First observed /.test(r.cause)) &&
              !/\bcaused by\b/i.test(r.cause) &&
              // D-33: the pill says "reopened" exactly when the fix came back at this check.
              r.pill.label ===
                (specs[i]!.seenEarlier && specs[i]!.kind === 'opened'
                  ? 'reopened'
                  : specs[i]!.kind),
          )
        );
      }),
    );
  });

  it('counts two audits and one change for the challenged site’s re-check', () => {
    const c = changesView(fixture('challenged-site'), CHALLENGED_RECHECK);
    expect(c.history).toHaveLength(2);
    expect(c.rows).toHaveLength(1);
    expect(c.headline.title).toBe('One change found at the Wed 15:13 EDT check.');
    expect(c.rows[0]!.told).toBe('email and Slack #clients-granitepeak, Wed 15:14 EDT');
  });

  it('compares with the check before it', () => {
    const prev = findCheck(fixture('bad-site'), 'c0000000-0000-4000-8000-000000000005');
    expect(v.coverage.read).toBe(
      `Compared with the check of ${new Date(prev.finished_at!).getUTCDate()} Oct 2026, ${prev.finished_at!.slice(11, 16)} UTC`,
    );
  });
});

describe('changesView: a fix found again (F-213)', () => {
  const FIRST_AUDIT = 'c0000000-0000-4000-8000-000000000001';
  const OPENED = '90000000-0000-4000-8000-000000000001'; // Claude-SearchBot, fix …000
  const REOPENED = {
    text: 'Marked done on 2026-10-28, and found again on this check.',
    changed_at: null,
    diff: null,
  };
  /** bad-site with change …001's fix first seen at `seenAt`, and the change's cause set to `cause`. */
  function reopened(seenAt: string, cause: Change['cause'] = REOPENED) {
    const d = structuredClone(fixture('bad-site'));
    const change = d.changes.find((c) => c.id === OPENED)!;
    change.cause = cause;
    d.fixes.find((f) => f.id === change.fix_id)!.first_seen_check_id = seenAt;
    // A fix first seen earlier came back here: the engine records its `reopened` event at this check.
    if (seenAt !== HISTORY) {
      d.fix_events.push({
        id: 'e0000000-0000-4000-8000-0000000000fa',
        fix_id: change.fix_id!,
        at: change.detected_at,
        kind: 'reopened',
        check_id: HISTORY,
      } as (typeof d.fix_events)[number]);
    }
    return changesView(d, HISTORY).rows.find((r) => r.key === OPENED)!;
  }

  it('says where it was first seen, not "first observed at this check"', () => {
    // The first audit finished 2026-10-25T02:34Z: Sat 24 Oct 22:34 in Indiana (EDT, UTC−4). The
    // day is named: a reopened fix can be weeks old, and a weekday alone would not say which check.
    expect(reopened(FIRST_AUDIT).cause).toBe(
      'First seen at the Sat 24 Oct 22:34 EDT check. What we found: Marked done on 2026-10-28, and found again on this check.',
    );
  });

  it('says so with no cause, and with a dated one', () => {
    expect(reopened(FIRST_AUDIT, null).cause).toBe(
      'First seen at the Sat 24 Oct 22:34 EDT check; we found no cause.',
    );
    const dated = fixture('bad-site').changes.find((c) => c.id === OPENED)!.cause!;
    expect(reopened(FIRST_AUDIT, dated).cause).toBe(
      'First seen at the Sat 24 Oct 22:34 EDT check. What we found: robots.txt changed Thu 19:40: a group for "User-agent: ClaudeBot" and "User-agent: Claude-SearchBot" with "Disallow: /" was added.',
    );
  });

  it('says another check when the dataset does not hold the one it was first seen at', () => {
    expect(reopened('c0000000-0000-4000-8000-0000000000ff').cause).toBe(
      'First seen at another check. What we found: Marked done on 2026-10-28, and found again on this check.',
    );
  });

  it('does not call a check queued after this one the check it was first seen at', () => {
    const d = structuredClone(fixture('bad-site'));
    const change = d.changes.find((c) => c.id === OPENED)!;
    change.cause = REOPENED;
    d.fixes.find((f) => f.id === change.fix_id)!.first_seen_check_id = FIRST_AUDIT;
    // The first audit moved after the row's own check (…006, queued 2026-10-30).
    d.checks.find((c) => c.id === FIRST_AUDIT)!.queued_at = '2026-10-31T00:00:00Z';
    expect(changesView(d, HISTORY).rows.find((r) => r.key === OPENED)!.cause).toBe(
      'First observed at this check. What we found: Marked done on 2026-10-28, and found again on this check.',
    );
  });

  // D-33 (QA's dashboard walk): a fix marked done and found again was labelled "opened".
  it('labels the row "reopened" when the fix came back at this check (D-33)', () => {
    expect(reopened(FIRST_AUDIT).pill).toEqual({ state: 'bad', label: 'reopened' });
    expect(reopened('c0000000-0000-4000-8000-0000000000ff').pill).toEqual({
      state: 'bad',
      label: 'reopened',
    });
    // First seen at this check: a new fix, "opened" as before.
    expect(reopened(HISTORY).pill).toEqual({ state: 'bad', label: 'opened' });
  });

  it('keeps the row\'s kind "opened", so a filter by kind still finds it (D-33)', () => {
    expect(reopened(FIRST_AUDIT).kind).toBe('opened');
  });

  it('reads as before for a fix first seen at this check', () => {
    expect(reopened(HISTORY).cause).toBe(
      'First observed at this check. What we found: Marked done on 2026-10-28, and found again on this check.',
    );
  });

  it('leaves a resolved row of an earlier fix as observed at this check', () => {
    const d = structuredClone(fixture('bad-site'));
    const change = d.changes.find((c) => c.id === OPENED)!;
    change.kind = 'resolved';
    change.cause = null;
    d.fixes.find((f) => f.id === change.fix_id)!.first_seen_check_id = FIRST_AUDIT;
    expect(changesView(d, HISTORY).rows.find((r) => r.key === OPENED)!.cause).toBe(
      'First observed at this check; we found no cause.',
    );
  });
});
