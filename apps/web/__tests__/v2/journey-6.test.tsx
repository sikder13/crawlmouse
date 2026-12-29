import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Check } from '@crawlmouse/types/v2';
import { FixScreen } from '../../components/v2/screens/fix/FixScreen';
import { ACCOUNT_VIEWERS } from '../../app/(v2-preview)/v2-preview/_preview/accounts';
import { fixture } from '../../lib/v2/fixtures';
import { FIRST_AUDIT } from '../../lib/v2/view/segment/test-helpers';
import { fixStateLine, fixView } from '../../lib/v2/view/fix';
import { siteView } from '../../lib/v2/view/site';
import { dashboardView } from '../../lib/v2/view/dashboard';
import { MARK_DONE_AT, recheckMinutes } from '../../lib/v2/recheck';
import { ACCOUNT_NAV } from '../../lib/v2/view/account-actions';

// Journey rows 6a and 6b (Q1's core walk, note 016). 6a: the fix page pointed to /dashboard, the
// dashboard to "each fix page", and only the site page had Mark done. 6b: every re-check promised
// "about 2 minutes", and a 2,000-page site took 23.
const d = fixture('bad-site');
const OUTFITTER = d.sites[0]!.id;
const check = FIRST_AUDIT['bad-site'];
const fix2 = d.fixes.find((f) => f.number === 2 && f.site_id === OUTFITTER)!;
const minutesOf = (c: Check) =>
  Math.max(
    1,
    Math.round((Date.parse(c.finished_at!) - Date.parse(c.started_at ?? c.queued_at)) / 60_000),
  );

describe('recheckMinutes: a re-check takes about as long as the check it repeats', () => {
  it('rounds the check’s own run to whole minutes, and says nothing of a check that has not finished', () => {
    const c = d.checks.find((x) => x.id === check)!;
    expect(recheckMinutes(c)).toBe(minutesOf(c));
    expect(recheckMinutes({ ...c, finished_at: null })).toBeNull();
    expect(recheckMinutes(undefined)).toBeNull();
    // 1,389 s, Q1's dense.lab re-check: about 23 minutes.
    expect(
      recheckMinutes({
        ...c,
        started_at: '2026-12-02T03:00:34Z',
        finished_at: '2026-12-02T03:23:43Z',
      }),
    ).toBe(23);
  });
});

describe('6a: Mark done is on the fix page of a kept audit', () => {
  const v = fixView(d, check, fix2.id, { rerun: false });

  it('carries the site page’s own action, not a link to Sites', () => {
    if (v.kind !== 'open' || !v.shipped) throw new Error(v.kind);
    expect(v.shipped.markDone?.action).toMatchObject({
      label: 'Mark done',
      route: '/api/fixes/[id]/done',
      href: `/api/fixes/${fix2.id}/done`,
      method: 'post',
    });
    const site = siteView(d, ACCOUNT_VIEWERS.home(), OUTFITTER).fixes.rows.find(
      (r) => r.key === fix2.id,
    )!;
    expect(v.shipped.markDone?.action).toEqual(site.markDone);
    expect(v.shipped.markDone?.fixType).toBe(fix2.type);
  });

  it('draws it as a form that posts to the route, and no link to /dashboard', () => {
    const html = renderToStaticMarkup(<FixScreen data={v} />);
    const doc = new JSDOM(html).window.document;
    const form = doc.querySelector(`form[action="/api/fixes/${fix2.id}/done"]`);
    expect(form?.getAttribute('method')).toBe('post');
    expect(html).not.toContain('Mark it done from Sites');
  });
});

describe('6a: every sentence that names where Mark done is names a place that draws it', () => {
  it('each place’s words name the screen its key renders, and no screen without the control', () => {
    // The words are bound to the screen, written here apart from MARK_DONE_AT (Q1's gate on #242:
    // checking the keys alone let 'the dashboard' stand for the site page with every test green).
    const SCREEN_WORDS = { fix: 'each fix page', site: 'the site page' };
    expect(MARK_DONE_AT).toEqual(SCREEN_WORDS);
    // A rail page that draws no Mark done is named by no place: its label, or the last part of its
    // address ("Sites" is /dashboard).
    const without = ACCOUNT_NAV.flatMap((n) => [
      n.label,
      // An entry marked coming has no address.
      ...(n.href === null ? [] : [n.href.split('/').at(-1)!]),
    ]);
    for (const words of Object.values(MARK_DONE_AT)) {
      for (const name of without) expect(words.toLowerCase()).not.toContain(name.toLowerCase());
    }
  });

  it('the places named are the site page and the fix page, and each draws the control', () => {
    expect(Object.keys(MARK_DONE_AT).sort()).toEqual(['fix', 'site']);
    const drawn = {
      site: siteView(d, ACCOUNT_VIEWERS.home(), OUTFITTER).fixes.rows.some((r) => r.markDone),
      fix: (() => {
        const v = fixView(d, check, fix2.id, { rerun: false });
        return v.kind === 'open' && !!v.shipped?.markDone;
      })(),
    };
    expect(drawn).toEqual({ site: true, fix: true });
  });

  it('the dashboard’s top-fixes line names those places', () => {
    const v = dashboardView(d, ACCOUNT_VIEWERS.day0());
    const foot = v.topFixes!.foot;
    for (const place of Object.values(MARK_DONE_AT)) expect(foot).toContain(place);
    expect(foot).not.toMatch(/Each fix page has/);
  });
});

describe('6b: no re-check promises a time the data does not give', () => {
  it('the fix page says how long this check took, as the time to expect', () => {
    const v = fixView(d, check, fix2.id, { rerun: false });
    if (v.kind !== 'open' || !v.shipped) throw new Error(v.kind);
    const n = minutesOf(d.checks.find((c) => c.id === check)!);
    expect(v.shipped.body).toContain(
      `about ${n} ${n === 1 ? 'minute' : 'minutes'}, as long as this check took`,
    );
  });

  it('with no finished duration, the fix page states no time at all', () => {
    const unfinished = {
      ...d,
      checks: d.checks.map((c) => (c.id === check ? { ...c, started_at: c.finished_at } : c)),
    };
    const v = fixView(unfinished, check, fix2.id, { rerun: false });
    if (v.kind !== 'open' || !v.shipped) throw new Error(v.kind);
    expect(v.shipped.body).not.toMatch(/minute/);
  });

  it('the site page and the dashboard say the site’s last check, whatever it took', () => {
    // Every check of example-outfitter.com made to run 23 minutes, as Q1's 2,000-page re-check did.
    const slow = {
      ...d,
      checks: d.checks.map((c) =>
        c.site_id === OUTFITTER && c.finished_at
          ? { ...c, started_at: new Date(Date.parse(c.finished_at) - 23 * 60_000).toISOString() }
          : c,
      ),
    };
    expect(siteView(slow, ACCOUNT_VIEWERS.home(), OUTFITTER).fixes.sub).toBe(
      'Mark one done and it is re-checked in about 23 minutes, like its last check; it closes only when the next crawl agrees.',
    );
    expect(dashboardView(slow, ACCOUNT_VIEWERS.day0()).topFixes!.foot).toContain(
      '; a re-check takes about 23 minutes, like your last check.',
    );
  });
});

// Journey 6c (CTO note 021): after Mark done, nothing said so. The fix page now draws the state from
// the data: the fix's own status and events, and the site's re-check queued at or after the mark.
describe('6c: the fix page says what happened after Mark done, from the data', () => {
  const MARKED_AT = '2026-10-30T10:03:00Z';
  const RECHECK = 'c0000000-0000-4000-8000-0000000000e1';
  const marked = (status: 'marked_done' | 'reopened' | 'unable_to_verify') => ({
    ...d,
    fixes: d.fixes.map((f) => (f.id === fix2.id ? { ...f, status } : f)),
    fix_events: [
      ...d.fix_events,
      {
        id: 'b0000000-0000-4000-8000-0000000000c1',
        fix_id: fix2.id,
        kind: 'marked_done' as const,
        by_seat_id: null,
        at: MARKED_AT,
      },
      ...(status === 'marked_done'
        ? []
        : [
            {
              id: 'b0000000-0000-4000-8000-0000000000c2',
              fix_id: fix2.id,
              kind: status === 'reopened' ? ('reopened' as const) : ('unable_to_verify' as const),
              check_id: RECHECK,
              at: '2026-10-30T10:25:00Z',
            },
          ]),
    ],
  });
  const shipped = (
    data: typeof d,
    recheck: Parameters<typeof fixView>[3] extends infer O
      ? O extends { recheck?: infer R }
        ? R
        : never
      : never,
  ) => {
    const v = fixView(data, check, fix2.id, { rerun: false, recheck });
    if (v.kind !== 'open' || !v.shipped) throw new Error(v.kind);
    return v.shipped;
  };
  const minutes = minutesOf(d.checks.find((c) => c.id === check)!);

  it('while its re-check runs: "Marked done. Re-check running", the time, a link to watch, no button', () => {
    const s = shipped(marked('marked_done'), {
      id: RECHECK,
      status: 'running',
      queued_at: '2026-10-30T10:03:01Z',
    });
    expect(s.markDone).toBeNull();
    expect(s.state).toEqual({
      line: `Marked done. Re-check running: it takes about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, as long as this check took.`,
      link: { label: 'Watch the re-check', href: `/audit/${RECHECK}` },
      running: true,
    });
  });

  // Q1's gate on #246 (note 022): just after the mark the re-check is often waiting for capacity,
  // 'queued' or 'deferred'; it is the re-check that will verify the fix, so the page says it runs.
  it.each(['queued', 'deferred'] as const)(
    'a re-check that is %s reads as running, with the Watch link',
    (status) => {
      const s = shipped(marked('marked_done'), {
        id: RECHECK,
        status,
        queued_at: '2026-10-30T10:03:01Z',
      });
      expect(s.markDone).toBeNull();
      expect(s.state?.line).toMatch(/^Marked done\. Re-check running/);
      expect(s.state?.link).toEqual({ label: 'Watch the re-check', href: `/audit/${RECHECK}` });
      expect(s.state?.running).toBe(true);
    },
  );

  it('a re-check that has ended is not said to run', () => {
    for (const status of ['finished', 'partial', 'failed'] as const) {
      const s = shipped(marked('marked_done'), {
        id: RECHECK,
        status,
        queued_at: '2026-10-30T10:03:01Z',
      });
      expect(s.state?.line, status).toBe(
        'Marked done. No re-check is running now; the site’s next check will verify it.',
      );
      expect(s.state?.running, status).toBe(false);
    }
  });

  it('with no re-check running, says the mark stands and what verifies it, and offers no button', () => {
    const s = shipped(marked('marked_done'), null);
    expect(s.markDone).toBeNull();
    expect(s.state).toEqual({
      line: 'Marked done. No re-check is running now; the site’s next check will verify it.',
      link: null,
      running: false,
    });
  });

  it('when the re-check found it again: still open, when, and the button back', () => {
    const s = shipped(marked('reopened'), null);
    expect(s.markDone?.action.href).toBe(`/api/fixes/${fix2.id}/done`);
    expect(s.state).toEqual({
      line: 'Still open: the re-check of 30 Oct, 10:25 UTC found it again.',
      link: null,
      running: false,
    });
  });

  it('when the re-check could not verify it: says so, and the button back', () => {
    const s = shipped(marked('unable_to_verify'), null);
    expect(s.markDone).not.toBeNull();
    expect(s.state?.line).toBe(
      'The re-check of 30 Oct, 10:25 UTC could not verify it; mark it done again once it is shipped.',
    );
  });

  // Q1's 6c walk (note 023): pressing Mark done took 23.4 s, all of it the page drawn again (the
  // route took 1.05 s; the page reads the audit's 199,999 link edges), and an open page kept saying
  // "running" after the re-check ended. The page now answers the press at once and asks the fix's
  // own state, which reads no edges.
  it('a kept audit’s fix says where its state is read and what the press says at once', () => {
    for (const status of ['open', 'marked_done', 'reopened'] as const) {
      const data = status === 'open' ? d : marked(status);
      const s = shipped(data, null);
      expect(s.live, status).toEqual({
        stateHref: `/api/fixes/${fix2.id}/state?check=${check}`,
        marking: 'Marking done…',
        // Held whatever the status, so a fix that reopens while the page is open is marked again.
        mark: {
          action: expect.objectContaining({ href: `/api/fixes/${fix2.id}/done` }),
          fixType: fix2.type,
        },
      });
    }
    // An audit nobody keeps has no fix state to read: its card opens the keep bar.
    const unkept = {
      ...d,
      sites: d.sites.map((x) => (x.id === OUTFITTER ? { ...x, account_id: null } : x)),
    };
    const v = fixView(unkept, check, fix2.id, { rerun: true, recheck: null });
    if (v.kind !== 'open' || !v.shipped) throw new Error(v.kind);
    expect(v.shipped.action?.label).toBe('Mark done and re-check now');
    expect(v.shipped.live).toBeNull();
  });

  it('fixStateLine is the line the page draws, from the fix, its events and the re-check alone', () => {
    const data = marked('marked_done');
    const recheck = { id: RECHECK, status: 'running' as const, queued_at: '2026-10-30T10:03:01Z' };
    const fix = data.fixes.find((f) => f.id === fix2.id)!;
    expect(fixStateLine(fix, data.fix_events, recheck, minutes)).toEqual(
      shipped(data, recheck).state,
    );
    const reopened = marked('reopened');
    expect(
      fixStateLine(
        reopened.fixes.find((f) => f.id === fix2.id)!,
        reopened.fix_events,
        null,
        minutes,
      ),
    ).toEqual(shipped(reopened, null).state);
  });

  it('an open fix never marked has no state line; one the fixture reopened says so', () => {
    const fix1 = d.fixes.find((f) => f.number === 1 && f.site_id === OUTFITTER)!;
    expect(fix1.status).toBe('open');
    expect(d.fix_events.some((e) => e.fix_id === fix1.id)).toBe(false);
    const v = fixView(d, check, fix1.id, { rerun: false, recheck: null });
    if (v.kind !== 'open' || !v.shipped) throw new Error(v.kind);
    expect(v.shipped.state).toBeNull();
    // Fix 2 was reopened by the re-check of 28 Oct in the fixture itself.
    expect(shipped(d, null).state?.line).toBe(
      'Still open: the re-check of 28 Oct, 20:04 UTC found it again.',
    );
  });
});
