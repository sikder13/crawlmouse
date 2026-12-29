/** The incident alert, the recovery and the weekly digest (S-645). */
import { describe, expect, it } from 'vitest';
import { FIVE_PARTS, type FiveParts } from '../../monitor/five-parts';
import type { RenderedMail } from '../types';
import { incidentAlertTemplate, type IncidentAlertInput } from './incident-alert';
import { lastedText } from './incident-parts';
import { incidentRecoveryTemplate } from './incident-recovery';
import { bodyTargets } from './inspect';
import { DIGEST_SITE_ITEMS, weeklyDigestTemplate, type DigestItem } from './weekly-digest';

const SITE = 'b0000000-0000-4000-8000-0000000000bb';
const SITE_2 = 'b0000000-0000-4000-8000-0000000000cc';
const UNSUB = 'https://crawlmouse.com/unsubscribe?t=abc.def';

const parts: FiveParts = {
  what_changed: 'OAI-SearchBot is refused with a 403',
  where: 'Product pages, 8 of 8 watched',
  likely_cause: 'A firewall rule that started today',
  next_step: 'Allow OAI-SearchBot in the firewall',
  what_tested: 'Each page as OAI-SearchBot and as a browser',
};
const alert: IncidentAlertInput = {
  host: 'example-outfitter.com',
  siteId: SITE,
  condition: 'block',
  openedAt: '2026-10-30T10:02:00Z',
  zone: 'America/Indiana/Indianapolis',
  parts,
  source: 'daily_look',
  unsubscribeUrl: UNSUB,
};
const recovery = { ...alert, recoveredAt: '2026-10-30T13:14:30Z' };
const item = (o: Partial<DigestItem> = {}): DigestItem => ({
  seenAt: '2026-10-28T10:00:00Z',
  parts,
  source: 'full_audit',
  ...o,
});
const digest = {
  since: '2026-10-23T13:00:00Z',
  until: '2026-10-30T13:00:00Z',
  zone: 'America/New_York',
  sites: [{ siteId: SITE, host: 'example-outfitter.com', items: [item()] }],
  unsubscribeUrl: UNSUB,
};

const MAILS: [string, RenderedMail, string][] = [
  ['the incident alert', incidentAlertTemplate(alert), 'Daily watch'],
  ['the recovery', incidentRecoveryTemplate(recovery), 'Daily watch'],
  ['the weekly digest', weeklyDigestTemplate(digest), 'Full audit'],
];

/** The three mails of a change whose row holds `source`. */
const mailsSeenBy = (source: string): RenderedMail[] => [
  incidentAlertTemplate({ ...alert, source }),
  incidentRecoveryTemplate({ ...recovery, source }),
  weeklyDigestTemplate({
    ...digest,
    sites: [{ ...digest.sites[0]!, items: [item({ source })] }],
  }),
];

const LABELS = ['What changed', 'Where', 'Likely cause', 'One next step', 'What we tested'];

/** Where each string first stands in `text` after the one before it; -1 once one is missing. */
function inOrder(text: string, strings: readonly string[]): number[] {
  let from = 0;
  return strings.map((s) => {
    const at = from === -1 ? -1 : text.indexOf(s, from);
    from = at === -1 ? -1 : at + s.length;
    return at;
  });
}

describe.each(MAILS)('%s', (_, mail, source) => {
  it('shows the five parts in order, each under its label, then how it was seen', () => {
    const lines = [
      ...LABELS.map((label, k) => `${label}: ${parts[FIVE_PARTS[k]!]}`),
      `How it was seen: ${source}`,
    ];
    expect(mail.text).toContain(lines.join('\n'));
    const pairs = [
      ...LABELS.flatMap((label, k) => [`>${label}</p>`, `>${parts[FIVE_PARTS[k]!]}</p>`]),
      '>How it was seen</p>',
      `>${source}</p>`,
    ];
    expect(inOrder(mail.html, pairs)).not.toContain(-1);
  });

  it('has one orange button, whose link is in the text part too, and names no level but ours', () => {
    const buttons = [...mail.html.matchAll(/bgcolor="#f26a2e"><a href="([^"]+)"/g)];
    expect(buttons).toHaveLength(1);
    expect(mail.text).toContain(buttons[0]![1]);
    expect(`${mail.subject}\n${mail.text}`).not.toMatch(/\b(critical|warning|info)\b/i);
    expect(mail.text).toContain(`Unsubscribe: ${UNSUB}`);
  });
});

describe('how it was seen, in each mail', () => {
  it.each([
    ['full_audit', 'Full audit'],
    ['daily_look', 'Daily watch'],
    ['hourly_robots_read', 'Hourly robots.txt read'],
    ['deploy_look', 'Deploy check'],
    ['rival_look', 'Competitor check'],
    ['fix_retest', 'Fix retest'],
  ])('shows %s in words, and not the stored value', (source, label) => {
    for (const mail of mailsSeenBy(source)) {
      expect(mail.text).toContain(`How it was seen: ${label}`);
      expect(mail.html).toContain(`>${label}</p>`);
      expect(mail.text + mail.html).not.toContain(source);
    }
  });

  it('is left out for a value with no label', () => {
    for (const mail of mailsSeenBy('weekly_look')) {
      expect(mail.text + mail.html).not.toMatch(/weekly_look|How it was seen/);
    }
  });
});

describe('the incident alert', () => {
  const mail = incidentAlertTemplate(alert);

  it('says it is urgent, on which site, and when a second read confirmed it', () => {
    expect(mail.subject).toBe('Urgent: example-outfitter.com');
    expect(mail.text).toContain('A second read confirmed this on Fri 30 Oct at 06:02 EDT.');
    expect(mail.text).toContain('What happened, in five parts\nWhat changed: ');
  });

  it('promises one recovery message, in the words of its condition', () => {
    const tail = 'everyone told here gets one recovery message with how long it lasted.';
    expect(mail.text).toContain(`When the block ends, ${tail}`);
    const lost = incidentAlertTemplate({ ...alert, condition: 'text_loss' });
    expect(lost.text).toContain(`When the text is back, ${tail}`);
    expect(lost.text).not.toContain('block');
  });

  it('links to the site, the alert rules and the unsubscribe page only', () => {
    expect(bodyTargets(mail.html)).toEqual([
      `https://crawlmouse.com/sites/${SITE}`,
      'https://crawlmouse.com/alerts',
      UNSUB,
    ]);
    expect(() => incidentAlertTemplate({ ...alert, siteId: 'https://evil.example' })).toThrow(
      RangeError,
    );
  });

  it('leaves out how it was seen when the change does not say', () => {
    const none = incidentAlertTemplate({ ...alert, source: null });
    expect(none.text).not.toContain('How it was seen');
    expect(none.html).not.toContain('How it was seen');
  });
});

describe('the recovery', () => {
  it('says what ended and how long it lasted', () => {
    const mail = incidentRecoveryTemplate(recovery);
    expect(mail.subject).toBe('Recovered: example-outfitter.com');
    expect(mail.text).toContain(
      'The block ended. It lasted 3 h 12 min, from Fri 30 Oct at 06:02 EDT to Fri 30 Oct at 09:14 EDT.',
    );
    const text = incidentRecoveryTemplate({ ...recovery, condition: 'text_loss' }).text;
    expect(text).toContain('The text is back. It lasted 3 h 12 min');
  });

  it.each([
    ['2026-10-30T10:02:59Z', 'less than a minute'],
    ['2026-10-30T10:03:00Z', '1 min'],
    ['2026-10-30T12:02:00Z', '2 h'],
    ['2026-10-31T10:32:00Z', '1 day'],
    ['2026-11-01T13:02:00Z', '2 days 3 h'],
  ])('ending %s lasted %s', (to, lasted) => {
    expect(lastedText('2026-10-30T10:02:00Z', to)).toBe(lasted);
  });

  it('refuses an end before the start, and a time that is not one', () => {
    expect(() => lastedText('2026-10-30T10:02:00Z', '2026-10-30T10:01:00Z')).toThrow(RangeError);
    expect(() => lastedText('2026-10-30T10:02:00Z', 'soon')).toThrow(RangeError);
  });
});

describe('the weekly digest', () => {
  it('counts what it lists and names the week on the account’s clock', () => {
    const mail = weeklyDigestTemplate({
      ...digest,
      sites: [
        { siteId: SITE_2, host: 'zebra.example', items: [item()] },
        ...digest.sites,
        { siteId: SITE_2, host: 'quiet.example', items: [] },
      ],
    });
    expect(mail.subject).toBe('Worth knowing this week: 2 changes on 2 sites');
    expect(mail.text).toContain('What we saw from 23 Oct to 30 Oct.');
    expect(mail.text).toContain('Seen on Wed 28 Oct at 06:00 EDT');
    expect(mail.text).not.toContain('quiet.example');
    expect(
      inOrder(mail.text, ['example-outfitter.com: 1 change', 'zebra.example: 1 change']),
    ).not.toContain(-1);
  });

  it('lists a site’s newest first, and says how many it left out', () => {
    const items = Array.from({ length: DIGEST_SITE_ITEMS + 2 }, (_, k) =>
      item({
        seenAt: new Date(Date.parse('2026-10-24T00:00:00Z') + k * 3_600_000).toISOString(),
        parts: { ...parts, what_changed: `change number ${k}.` },
      }),
    );
    const { text } = weeklyDigestTemplate({
      ...digest,
      sites: [{ ...digest.sites[0]!, items }],
    });
    const shown = [...text.matchAll(/change number (\d+)\./g)].map((m) => Number(m[1]));
    expect(shown).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
    expect(text).toContain('And 2 more on the site’s page.');
  });

  it('refuses a week with nothing worth knowing', () => {
    expect(() => weeklyDigestTemplate({ ...digest, sites: [] })).toThrow(RangeError);
    expect(() =>
      weeklyDigestTemplate({ ...digest, sites: [{ ...digest.sites[0]!, items: [] }] }),
    ).toThrow(RangeError);
  });
});
