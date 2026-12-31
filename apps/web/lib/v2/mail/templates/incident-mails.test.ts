/** The incident alert, the recovery and the weekly digest (S-645, S-660). */
import { describe, expect, it } from 'vitest';
import { FIVE_PARTS, type FiveParts } from '../../monitor/five-parts';
import { whatOf } from '../../monitor/incident-engine';
import { endedClause, incidentSentence } from '../../monitor/incident-sentence';
import { CONFIRM_ACTIONS, CONFIRM_PARAM } from '../../monitor/incidents';
import { html as escaped } from '../escape';
import { SUBJECT_MAX } from '../headers';
import type { RenderedMail } from '../types';
import { incidentAlertTemplate, type IncidentAlertInput } from './incident-alert';
import { lastedText } from './incident-parts';
import { incidentRecoveryTemplate, type IncidentRecoveryInput } from './incident-recovery';
import { bodyTargets, startTags } from './inspect';
import { para } from './parts';
import { DIGEST_SITE_ITEMS, weeklyDigestTemplate, type DigestItem } from './weekly-digest';

const SITE = 'b0000000-0000-4000-8000-0000000000bb';
const SITE_2 = 'b0000000-0000-4000-8000-0000000000cc';
const INCIDENT = 'd0000000-0000-4000-8000-0000000000dd';
const INCIDENT_PAGE = `https://crawlmouse.com/alerts/${INCIDENT}`;
const UNSUB = 'https://crawlmouse.com/unsubscribe?t=abc.def';

const parts: FiveParts = {
  what_changed: 'robots.txt now blocks OAI-SearchBot',
  where: 'https://example-outfitter.com/robots.txt',
  likely_cause: 'A new robots.txt rule for OAI-SearchBot',
  next_step: 'Allow OAI-SearchBot in robots.txt',
  what_tested: 'Read robots.txt twice, 2 minutes apart',
};
const alert: IncidentAlertInput = {
  host: 'example-outfitter.com',
  incidentId: INCIDENT,
  level: 'urgent',
  what: { condition: 'block', crawler: 'ChatGPT search' },
  openedAt: '2026-10-30T10:02:00Z',
  zone: 'America/Indiana/Indianapolis',
  parts,
  source: 'hourly_robots_read',
  unsubscribeUrl: UNSUB,
};
const recovery: IncidentRecoveryInput = {
  host: alert.host,
  incidentId: INCIDENT,
  what: alert.what,
  openedAt: alert.openedAt,
  recoveredAt: '2026-10-30T13:14:30Z',
  parts,
  unsubscribeUrl: UNSUB,
};
const textLoss = { condition: 'text_loss', page: '/products' } as const;
const digestParts: FiveParts = {
  what_changed: 'The page title is now empty',
  where: 'https://example-outfitter.com/products',
  likely_cause: 'A change to the products template',
  next_step: 'Put the title back in the products template',
  what_tested: 'Read the page and compared it with the day before',
};
const item = (o: Partial<DigestItem> = {}): DigestItem => ({
  seenAt: '2026-10-28T10:00:00Z',
  parts: digestParts,
  source: 'daily_look',
  ...o,
});
const digest = {
  since: '2026-10-23T13:00:00Z',
  until: '2026-10-30T13:00:00Z',
  zone: 'America/New_York',
  sites: [{ siteId: SITE, host: 'example-outfitter.com', items: [item()] }],
  unsubscribeUrl: UNSUB,
};

const MAILS: [string, RenderedMail][] = [
  ['the incident alert', incidentAlertTemplate(alert)],
  ['the recovery', incidentRecoveryTemplate(recovery)],
  ['the weekly digest', weeklyDigestTemplate(digest)],
];

/** The two mails that say how a change was seen, for a change whose row holds `source`. */
const mailsSeenBy = (source: string): RenderedMail[] => [
  incidentAlertTemplate({ ...alert, source }),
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

/** The heading of the HTML part, and the first line of the text part. */
const headings = (mail: RenderedMail) => [
  /<h1[^>]*>([^<]*)<\/h1>/.exec(mail.html)?.[1],
  mail.text.split('\n')[0],
];

/** Each link of the HTML part as [label, target]. */
const linksOf = (mail: RenderedMail) =>
  [...mail.html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => [m[2], m[1]]);

describe.each(MAILS)('%s', (_, mail) => {
  it('has one orange button, whose link is in the text part too, and names no level but ours', () => {
    const buttons = [...mail.html.matchAll(/bgcolor="#f26a2e"><a href="([^"]+)"/g)];
    expect(buttons).toHaveLength(1);
    expect(mail.text).toContain(buttons[0]![1]);
    expect(`${mail.subject}\n${mail.text}`).not.toMatch(/\b(critical|warning|info)\b/i);
  });

  it('says why it was sent and carries the unsubscribe link, in both parts', () => {
    expect(mail.text).toMatch(/^You get this /m);
    expect(mail.text).toContain(`Unsubscribe: ${UNSUB}`);
    expect(mail.html).toContain('>You get this ');
    expect(linksOf(mail)).toContainEqual(['Unsubscribe', UNSUB]);
  });
});

describe('the five parts, in the alert and the digest', () => {
  it.each([
    ['the incident alert', MAILS[0]![1], parts, 'Hourly robots.txt read'],
    ['the weekly digest', MAILS[2]![1], digestParts, 'Daily watch'],
  ])('%s shows them in order, each under its label, then how it was seen', (_, mail, p, seen) => {
    const lines = [
      ...LABELS.map((label, k) => `${label}: ${p[FIVE_PARTS[k]!]}`),
      `How it was seen: ${seen}`,
    ];
    expect(mail.text).toContain(lines.join('\n'));
    const pairs = [
      ...LABELS.flatMap((label, k) => [`>${label}</p>`, `>${p[FIVE_PARTS[k]!]}</p>`]),
      '>How it was seen</p>',
      `>${seen}</p>`,
    ];
    expect(inOrder(mail.html, pairs)).not.toContain(-1);
  });
});

describe('how it was seen, in the alert and the digest', () => {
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

describe('the incident’s sentence', () => {
  const host = 'example-outfitter.com';

  it('names the crawler it is given, blocked and allowed again', () => {
    const what = { condition: 'block', crawler: 'Perplexity' } as const;
    expect(incidentSentence(what, host)).toBe('Perplexity is blocked on example-outfitter.com');
    expect(incidentSentence(what, host, '12 min')).toBe(
      'Perplexity is allowed again on example-outfitter.com, after 12 min',
    );
  });

  it.each([
    [['OAI-SearchBot'], 'OAI-SearchBot is'],
    [['Bingbot', 'Googlebot'], 'Bingbot and 1 more are'],
    [['Bingbot', 'B', 'C', 'D', 'E', 'F'], 'Bingbot and 5 more are'],
  ])('agrees with how many crawlers its cause names: %j', (uas, who) => {
    const what = whatOf(JSON.stringify(['blocked', 'robots', uas]))!;
    const opened = incidentAlertTemplate({ ...alert, what });
    expect(opened.subject).toBe(`Urgent: ${who} blocked on ${host}`);
    expect(headings(opened)).toEqual([`${who} blocked on ${host}`, `${who} blocked on ${host}`]);
    const over = incidentRecoveryTemplate({ ...recovery, what });
    const back = `${who} allowed again on ${host}, after 3 h 12 min`;
    expect(over.subject).toBe(back);
    expect(headings(over)).toEqual([back, back]);
    expect(endedClause(what)).toBe(`${who} allowed again`);
  });

  it('names the page that lost its text, and has it back', () => {
    expect(incidentSentence(textLoss, host)).toBe(
      'The page /products lost most of its text on example-outfitter.com',
    );
    expect(incidentSentence(textLoss, host, '2 days 3 h')).toBe(
      'The page /products has its text back on example-outfitter.com, after 2 days 3 h',
    );
  });
});

describe('the incident alert', () => {
  const mail = incidentAlertTemplate(alert);
  const sentence = 'ChatGPT search is blocked on example-outfitter.com';

  it('is headed by its own sentence, and says when a second read confirmed it', () => {
    expect(headings(mail)).toEqual([sentence, sentence]);
    expect(mail.subject).toBe(`Urgent: ${sentence}`);
    const intro = 'A second read confirmed this on Fri 30 Oct at 06:02 EDT.';
    expect(mail.text).toContain(`${sentence}\n\n${intro}\n\nWhat we know\n`);
    expect(mail.html).toContain(`>${intro}</p>`);
  });

  describe.each(['worth_knowing', 'for_the_record'] as const)('at the level %s', (level) => {
    it.each([
      ['a crawler block', alert.what, sentence],
      [
        'a page that lost most of its text',
        textLoss,
        'The page /products lost most of its text on example-outfitter.com',
      ],
    ])('says nothing of a second read, and keeps the rest, for %s', (_, what, says) => {
      const quiet = incidentAlertTemplate({ ...alert, level, what });
      expect(quiet.text + quiet.html).not.toMatch(/second read|confirmed this|06:02/i);

      // The heading, "What we know" and the five parts, with one blank line where the sentence was.
      expect(headings(quiet)).toEqual([says, says]);
      const known = LABELS.map((label, k) => `${label}: ${parts[FIVE_PARTS[k]!]}`).join('\n');
      expect(quiet.text.startsWith(`${says}\n\nWhat we know\n${known}\n`)).toBe(true);
      expect(quiet.text).not.toContain('\n\n\n');
      expect(quiet.html).toMatch(/<h2[^>]*>What we know<\/h2><table/);
      expect(
        inOrder(
          quiet.html,
          LABELS.flatMap((label, k) => [`>${label}</p>`, `>${parts[FIVE_PARTS[k]!]}</p>`]),
        ),
      ).not.toContain(-1);
      expect(quiet.html).not.toMatch(/<p[^>]*>\s*<\/p>/);

      // The links are the urgent alert's, in both parts.
      expect(linksOf(quiet)).toEqual(linksOf(mail));
      expect(bodyTargets(quiet.html)).toEqual(bodyTargets(mail.html));
      for (const target of bodyTargets(mail.html)) expect(quiet.text).toContain(`: ${target}`);

      // Against the urgent alert for the same incident, only the sentence is gone.
      const urgent = incidentAlertTemplate({ ...alert, what });
      const intro = 'A second read confirmed this on Fri 30 Oct at 06:02 EDT.';
      expect(quiet.text).toBe(urgent.text.replace(`${intro}\n\n`, ''));
      expect(quiet.html).toBe(urgent.html.replace(para(intro), ''));
    });
  });

  it.each(['worth_knowing', 'for_the_record'] as const)(
    'has the sentence alone as its subject at the level %s',
    (level) => {
      const quiet = incidentAlertTemplate({ ...alert, level });
      expect(quiet.subject).toBe(sentence);
      expect(headings(quiet)).toEqual([sentence, sentence]);
    },
  );

  it('says which page lost its text', () => {
    const lost = incidentAlertTemplate({ ...alert, what: textLoss });
    const says = 'The page /products lost most of its text on example-outfitter.com';
    expect(lost.subject).toBe(`Urgent: ${says}`);
    expect(headings(lost)).toEqual([says, says]);
  });

  it('titles the five parts "What we know"', () => {
    expect(mail.text).toContain('\nWhat we know\nWhat changed: ');
    expect(mail.html).toMatch(/<h2[^>]*>What we know<\/h2><table/);
    expect(mail.text + mail.html).not.toContain('in five parts');
  });

  it('promises one recovery message, in the words of its condition', () => {
    const tail = 'everyone told here gets one recovery message with how long it lasted.';
    expect(mail.text).toContain(`When the block ends, ${tail}`);
    const lost = incidentAlertTemplate({ ...alert, what: textLoss });
    expect(lost.text).toContain(`When the text is back, ${tail}`);
    expect(lost.text).not.toContain('the block');
  });

  it('links to the incident, its two actions, the alert rules and the unsubscribe page only', () => {
    expect(bodyTargets(mail.html)).toEqual([
      INCIDENT_PAGE,
      `${INCIDENT_PAGE}?confirm=acknowledge`,
      `${INCIDENT_PAGE}?confirm=intended`,
      'https://crawlmouse.com/alerts',
      UNSUB,
    ]);
    const labelled = [
      ['Open the incident', INCIDENT_PAGE],
      ['I’m on it', `${INCIDENT_PAGE}?confirm=acknowledge`],
      ['This is intended', `${INCIDENT_PAGE}?confirm=intended`],
    ];
    // The two actions come straight after the button, in both parts.
    const links = linksOf(mail);
    const at = links.findIndex(([label]) => label === 'Open the incident');
    expect(links.slice(at, at + 3)).toEqual(labelled);
    expect(mail.text).toContain(labelled.map(([label, url]) => `${label}: ${url}`).join('\n'));
  });

  it('puts only the incident’s path and the confirmation in an action link', () => {
    const actions = bodyTargets(mail.html).filter((u) => u.includes('?confirm'));
    expect(actions).toHaveLength(2);
    const values = actions.map((u) => {
      const url = new URL(u);
      expect(url.pathname).toBe(`/alerts/${INCIDENT}`);
      expect([url.hash, url.username, url.password]).toEqual(['', '', '']);
      expect([...url.searchParams.keys()]).toEqual([CONFIRM_PARAM]);
      return url.searchParams.get(CONFIRM_PARAM);
    });
    expect(values).toEqual([CONFIRM_ACTIONS.acknowledge, CONFIRM_ACTIONS.intended]);
  });

  it('leaves out how it was seen when the change does not say', () => {
    const none = incidentAlertTemplate({ ...alert, source: null });
    expect(none.text).not.toContain('How it was seen');
    expect(none.html).not.toContain('How it was seen');
  });
});

describe('an incident id that is not one', () => {
  it.each(['https://evil.example', '', '../sites', `${INCIDENT}?x=1`, `${INCIDENT}\n`])(
    'is refused by the alert and the recovery: %j',
    (incidentId) => {
      expect(() => incidentAlertTemplate({ ...alert, incidentId })).toThrow(RangeError);
      expect(() => incidentRecoveryTemplate({ ...recovery, incidentId })).toThrow(RangeError);
    },
  );
});

describe('the recovery', () => {
  const mail = incidentRecoveryTemplate(recovery);

  it('starts with what recovered and how long it lasted, as its subject does', () => {
    const says = 'ChatGPT search is allowed again on example-outfitter.com, after 3 h 12 min';
    expect(mail.subject).toBe(says);
    expect(headings(mail)).toEqual([says, says]);
    const text = incidentRecoveryTemplate({ ...recovery, what: textLoss });
    const back = 'The page /products has its text back on example-outfitter.com, after 3 h 12 min';
    expect(text.subject).toBe(back);
    expect(headings(text)).toEqual([back, back]);
  });

  /** The recovery's labelled lines, from each part, for a change and a condition. */
  const rowsOf = (what_changed: string, what: IncidentRecoveryInput['what']) => {
    const m = incidentRecoveryTemplate({ ...recovery, what, parts: { ...parts, what_changed } });
    const block = m.text.split('\n\n')[1]!;
    return {
      text: block.split('\n').map((l) => l.split(/: (.*)/s).slice(0, 2)),
      html: [
        ...m.html.matchAll(/<p class="em-mut"[^>]*>([^<]*)<\/p><p class="em-tx"[^>]*>([^<]*)</g),
      ].map((r) => [r[1], r[2]]),
      both: m.text + m.html,
    };
  };

  it.each([
    [
      'robots.txt, in the preview’s words',
      'robots.txt now blocks OAI-SearchBot',
      alert.what,
      'robots.txt allows OAI-SearchBot again',
      'robots.txt blocked OAI-SearchBot',
    ],
    [
      'robots.txt, one crawler',
      'OAI-SearchBot is blocked by robots.txt',
      alert.what,
      'robots.txt allows OAI-SearchBot again',
      'robots.txt blocked OAI-SearchBot',
    ],
    [
      'robots.txt, several crawlers',
      'Claude-SearchBot, OAI-SearchBot and PerplexityBot are blocked by robots.txt',
      alert.what,
      'robots.txt allows Claude-SearchBot, OAI-SearchBot and PerplexityBot again',
      'robots.txt blocked Claude-SearchBot, OAI-SearchBot and PerplexityBot',
    ],
    [
      'robots.txt, more crawlers than are listed',
      'Bingbot, ChatGPT-User, Claude-SearchBot, Googlebot, OAI-SearchBot and 2 more are blocked by robots.txt',
      alert.what,
      'robots.txt allows Bingbot, ChatGPT-User, Claude-SearchBot, Googlebot, OAI-SearchBot and 2 more again',
      'robots.txt blocked Bingbot, ChatGPT-User, Claude-SearchBot, Googlebot, OAI-SearchBot and 2 more',
    ],
    [
      'the site, one crawler',
      'OAI-SearchBot is blocked or refused by the site',
      alert.what,
      'The site allows OAI-SearchBot again',
      'The site blocked or refused OAI-SearchBot',
    ],
    [
      'the site, several crawlers',
      'OAI-SearchBot and PerplexityBot are blocked or refused by the site',
      alert.what,
      'The site allows OAI-SearchBot and PerplexityBot again',
      'The site blocked or refused OAI-SearchBot and PerplexityBot',
    ],
    [
      'text loss',
      '/products lost most of its text: it had 800 words',
      textLoss,
      'The page /products has its text back',
      'The page /products lost most of its text',
    ],
    [
      'text loss on a path that reads like a sentence',
      '/is-blocked/now-blocks lost most of its text: it had 800 words',
      { condition: 'text_loss', page: '/is-blocked/now-blocks' } as const,
      'The page /is-blocked/now-blocks has its text back',
      'The page /is-blocked/now-blocks lost most of its text',
    ],
  ])('says what is so now, what it was, then where: %s', (_, change, what, now, was) => {
    const rows = rowsOf(change, what);
    const expected = [
      ['What changed', now],
      ['What it was', was],
      ['Where', parts.where],
    ];
    expect(rows.text).toEqual(expected);
    expect(rows.html).toEqual(expected);
    expect(rows.both).not.toContain(change);
    if (now.startsWith('The site')) expect(rows.both).not.toContain('robots.txt blocked');
  });

  it.each([
    'OAI-SearchBot gets a 403',
    'OAI-SearchBot is blocked by robots.txt, and more',
    'Something else is blocked by robots.txt',
  ])('claims no state now for a block in words it does not know: %s', (change) => {
    const rows = rowsOf(change, alert.what);
    const expected = [
      ['What had changed', 'ChatGPT search was blocked or refused'],
      ['Where', parts.where],
    ];
    expect(rows.text).toEqual(expected);
    expect(rows.html).toEqual(expected);
    expect(rows.both).not.toMatch(/What changed|What it was|\bnow\b/);
  });

  it('leaves the alert and the digest with the change as it was told', () => {
    for (const change of [
      'OAI-SearchBot is blocked by robots.txt',
      'OAI-SearchBot is blocked or refused by the site',
      '/products lost most of its text: it had 800 words',
    ]) {
      const told = { ...parts, what_changed: change };
      const mails = [
        incidentAlertTemplate({ ...alert, parts: told }),
        weeklyDigestTemplate({
          ...digest,
          sites: [{ ...digest.sites[0]!, items: [item({ parts: told })] }],
        }),
      ];
      for (const m of mails) {
        expect(m.text).toContain(`What changed: ${change}\nWhere: ${parts.where}\n`);
        expect(
          inOrder(m.html, ['>What changed</p>', `>${change}</p>`, '>Where</p>']),
        ).not.toContain(-1);
        expect(m.text + m.html).not.toMatch(/What it was|What had changed/);
      }
    }
  });

  it('drops the rest', () => {
    const both = mail.text + mail.html;
    for (const gone of [
      parts.what_changed,
      ...LABELS.slice(2),
      parts.likely_cause,
      parts.next_step,
      parts.what_tested,
      'How it was seen',
      'What we know',
      '06:02',
      '09:14',
      '30 Oct',
    ]) {
      expect(both, gone).not.toContain(gone);
    }
  });

  it('links to the incident and the unsubscribe page only, with no action', () => {
    expect(bodyTargets(mail.html)).toEqual([INCIDENT_PAGE, UNSUB]);
    expect(linksOf(mail)).toContainEqual(['Open the incident', INCIDENT_PAGE]);
    expect(mail.text).toContain(`Open the incident: ${INCIDENT_PAGE}\n`);
    expect(mail.text + mail.html).not.toMatch(/confirm=|on it|This is intended/);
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
  it('links each site by "Open the site"', () => {
    const mail = weeklyDigestTemplate(digest);
    const site = `https://crawlmouse.com/sites/${SITE}`;
    expect(linksOf(mail)).toContainEqual(['Open the site', site]);
    expect(mail.text).toContain(`Open the site: ${site}`);
    expect(bodyTargets(mail.html)).toEqual([site, 'https://crawlmouse.com/changes', UNSUB]);
    expect(() =>
      weeklyDigestTemplate({
        ...digest,
        sites: [{ ...digest.sites[0]!, siteId: 'https://evil.example' }],
      }),
    ).toThrow(RangeError);
  });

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
        parts: { ...digestParts, what_changed: `change number ${k}.` },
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

describe('X1: text the site controls stays text', () => {
  const HOSTILE = [
    ['a script element', '<script>alert(1)</script>'],
    ['an image with an event handler', '<img src=x onerror=alert(1)>'],
    ['a javascript: link', '<a href="javascript:alert(1)">x</a>'],
    ['Slack-style mentions', '<!channel> <!here> <@U012AB3CD> @here'],
    ['masked links', '<https://evil.example/|Open> [Open](https://evil.example/)'],
    ['line breaks', 'x\r\nBcc: victim@example.com\ry\nz'],
  ] as const;

  /** Each mail with `s` as its host, its crawler or page (so in its heading) and its five parts. */
  const render = (s: string): RenderedMail[] => {
    const all = Object.fromEntries(FIVE_PARTS.map((k) => [k, s])) as FiveParts;
    const whats = [
      { condition: 'block', crawler: s },
      { condition: 'text_loss', page: s },
    ] as const;
    return [
      ...whats.flatMap((what) => [
        incidentAlertTemplate({ ...alert, host: s, what, parts: all }),
        incidentRecoveryTemplate({ ...recovery, host: s, what, parts: all }),
      ]),
      weeklyDigestTemplate({
        ...digest,
        sites: [{ siteId: SITE, host: s, items: [item({ parts: all })] }],
      }),
    ];
  };
  /** The elements and targets of a message, which the outside text must not add to. */
  const shape = (mail: RenderedMail) => ({
    tags: startTags(mail.html).map((t) => [t.name, t.attributes.map(([name]) => name)]),
    targets: bodyTargets(mail.html),
  });
  const plain = render('plain').map(shape);

  it.each(HOSTILE)('%s', (_, bad) => {
    const mails = render(bad);
    expect(mails.map(shape)).toEqual(plain);
    const line = bad.replace(/[\r\n]+/g, ' ');
    for (const mail of mails) {
      expect(mail.subject).not.toMatch(/[\r\n]/);
      expect(mail.text).toContain(line);
      expect(mail.text).not.toMatch(/^(Bcc:|y$|z$)/m);
      expect(mail.html).toContain(escaped(line));
      expect(headings(mail).every((h) => h !== undefined && !/[\r\n]/.test(h))).toBe(true);
    }
  });

  it('keeps a subject of the longest names within a header, counted as the header counts', () => {
    for (const s of ['h'.repeat(10_000), '😀'.repeat(300)]) {
      for (const mail of render(s)) {
        expect(mail.subject.length).toBeLessThanOrEqual(SUBJECT_MAX);
        // Cut no shorter than it has to be, give or take a character of two units.
        if (!mail.subject.startsWith('Worth knowing')) {
          expect(mail.subject.length).toBeGreaterThan(SUBJECT_MAX - 4);
          expect(mail.subject.endsWith('…')).toBe(true);
        }
      }
    }
  });
});
