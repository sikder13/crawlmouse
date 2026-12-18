import { describe, it, expect } from 'vitest';
import { shouldSendEvent, AUTOCAPTURE_SAMPLE_RATE } from './analytics-sampling';
import { FUNNEL_EVENTS } from './analytics-events';

describe('shouldSendEvent', () => {
  it('always keeps named funnel events regardless of the sample roll', () => {
    expect(shouldSendEvent('audit-submitted', 0.999)).toBe(true);
    expect(shouldSendEvent('pro-upgrade', 0.999)).toBe(true);
    expect(shouldSendEvent('$pageview', 0.999)).toBe(true);
  });

  it('samples high-volume autocapture/pageleave at the configured rate (boundary)', () => {
    expect(shouldSendEvent('$autocapture', 0.05)).toBe(true); // under 0.10 → kept
    expect(shouldSendEvent('$autocapture', 0.5)).toBe(false); // over 0.10 → dropped
    expect(shouldSendEvent('$pageleave', 0.5)).toBe(false);
    // Exactly at the rate is dropped (strict `<`), so the boundary is deterministic.
    expect(shouldSendEvent('$autocapture', AUTOCAPTURE_SAMPLE_RATE)).toBe(false);
    expect(shouldSendEvent('$autocapture', AUTOCAPTURE_SAMPLE_RATE - 0.0001)).toBe(true);
  });

  it('keeps unknown custom events (only the explicit noisy set is sampled)', () => {
    expect(shouldSendEvent('some-custom-event', 0.999)).toBe(true);
  });

  // PostHog person-properties events ride the funnel allow-list too; pin them so a refactor of
  // ALWAYS_KEEP can't silently start sampling identity payloads.
  it('always keeps $identify and $set', () => {
    expect(shouldSendEvent('$identify', 0.999)).toBe(true);
    expect(shouldSendEvent('$set', 0.999)).toBe(true);
  });
});

describe('FUNNEL_EVENTS list-drift lock', () => {
  it('has exactly the 85 funnel events (7 launch + 1 A-1 rename + 9 conversion-spine + 10 SPEC 04 viral loop + 7 SPEC 05 AI + 2 CC-25 account door + 6 CC-22b public check flow + 2 CC-26b + 5 CC-27b + 3 CC-28 monitoring + 3 CC-29 + 10 CC-31 + 7 CC-41 payment events + 1 CC-41 sign-up + 1 CC-41 survey trigger + 5 A-2 funnel + 2 S-10 ticket + 2 S-13 share + 2 S-14 retest) with no duplicates', () => {
    expect(FUNNEL_EVENTS.length).toBe(85);
    expect(new Set(FUNNEL_EVENTS).size).toBe(85);
    // S-13: a non-owner's view of a share link, and a sign-up that arrived from one.
    expect(FUNNEL_EVENTS).toContain('share_viewed');
    expect(FUNNEL_EVENTS).toContain('share_signup');
    // S-14: a retest asked for, and a fix a re-check confirmed.
    expect(FUNNEL_EVENTS).toContain('retest_requested');
    expect(FUNNEL_EVENTS).toContain('fix_verified');
    // S-10: the developer ticket's copy and send.
    expect(FUNNEL_EVENTS).toContain('ticket_copied');
    expect(FUNNEL_EVENTS).toContain('ticket_sent');
    // A-2: the stranger-to-paid funnel's browser events.
    for (const e of [
      'finding_expanded',
      'upgrade_prompt_shown',
      'cta_clicked',
      'login_link_requested',
      'fix_copied',
    ]) {
      expect(FUNNEL_EVENTS).toContain(e);
    }
    // A-1: the snake_case name of `email-captured`, sent beside it for one release.
    expect(FUNNEL_EVENTS).toContain('email_captured');
    for (const e of [
      'pricing_viewed',
      'plan_chosen',
      'report_viewed',
      'report_minted',
      'fix_done_confirmed',
    ]) {
      expect(FUNNEL_EVENTS).toContain(e);
    }
    for (const e of [
      'trial_started',
      'site_added',
      'fix_marked_done',
      'fix_closed',
      'account_email_changed',
      'account_deletion_requested',
      'account_deletion_confirmed',
      'account_restored',
      'account_purged',
      'alert_sent',
      'summary_sent',
      'unsubscribed',
    ]) {
      expect(FUNNEL_EVENTS).toContain(e);
    }
    for (const e of [
      'home_viewed',
      'check_started',
      'check_finished',
      'result_viewed',
      'fix_opened',
      'keep_clicked',
      'fix_marked_done',
      'fix_closed',
    ]) {
      expect(FUNNEL_EVENTS).toContain(e);
    }
    // the SPEC 02 conversion-spine cohort is present (snake_case, distinct from the kebab launch ones)
    for (const e of [
      'grade_revealed',
      'gap_viewed',
      'free_fix_viewed',
      'action_packet_copied',
      'wall_viewed',
      'upgrade_clicked',
      'checkout_started',
      'reaudit_clicked',
      'delta_viewed',
    ]) {
      expect(FUNNEL_EVENTS).toContain(e);
    }
    // the SPEC 04 viral-loop cohort is present
    for (const e of [
      'report_minted',
      'report_claimed',
      'report_hidden',
      'whitelabel_enabled',
      'report_pdf_printed',
      'share_completed',
      'compare_viewed',
      'leaderboard_opt_in',
      'activity_feed_first_event',
      'referral_landing',
    ]) {
      expect(FUNNEL_EVENTS).toContain(e);
    }
    // SPEC 05 AI/agent-readiness cohort (§14)
    for (const e of [
      'ai_score_revealed',
      'ai_homepage_view_opened',
      'ai_whataisees_opened',
      'ai_packet_copied',
      'llms_txt_generated',
      'ai_finding_expanded',
      'ai_report_section_viewed',
    ]) {
      expect(FUNNEL_EVENTS).toContain(e);
    }
  });

  it('keeps every funnel event regardless of the sample roll (all in ALWAYS_KEEP)', () => {
    // The worst-case roll (just under 1) must never drop a funnel event — proves each member is in
    // the allow-list, so the cost-control sampler can never silently discard launch funnel data.
    for (const event of FUNNEL_EVENTS) {
      expect(shouldSendEvent(event, 0.999)).toBe(true);
    }
  });
});
