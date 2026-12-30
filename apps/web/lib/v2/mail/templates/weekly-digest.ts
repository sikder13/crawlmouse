/**
 * The weekly digest (S-645): what was worth knowing on the account's sites in the week, sent Friday
 * 09:00 on the account's clock (monitor/delivery-rules.ts). By site, and within a site newest first,
 * each with its five parts in order. Rendered by the development-only preview (previews.ts); nothing
 * sends it. It is separate from weekly-summary.ts, the Monday summary sent today.
 *
 * A week with nothing worth knowing is refused: no all-quiet note is sent. Outside strings and links
 * are held as in the incident alert (incident-alert.ts).
 */
import { dayMonth } from '../../format';
import type { FiveParts } from '../../monitor/five-parts';
import { count, plural } from '../../words';
import { oneLine } from '../escape';
import { layout } from '../layout';
import { mailUrl } from '../links';
import type { RenderedMail, Template } from '../types';
import { BOUNDS, capRows, pageUrl } from './alert';
import { INCIDENT_COPY, partsHtml, partsText, whenText } from './incident-parts';
import { button, linkPara, para, small, subheading } from './parts';

/** The items one site lists before it says how many more there are. */
export const DIGEST_SITE_ITEMS = 10;

export interface DigestItem {
  seenAt: string;
  parts: FiveParts;
  /** The incident's `seen_source`: how it was seen; null when it does not say. */
  source: string | null;
}

export interface DigestSite {
  siteId: string;
  host: string;
  items: readonly DigestItem[];
}

export interface WeeklyDigestInput {
  /** The week covered: from the last digest to this one, read in the account's zone. */
  since: string;
  until: string;
  zone: string;
  sites: readonly DigestSite[];
  unsubscribeUrl: string;
}

const things = (n: number) => `${count(n)} ${plural(n, 'change', 'changes')}`;

export const WEEKLY_DIGEST_COPY = {
  subject: (n: number, sites: number) =>
    `Worth knowing this week: ${things(n)} on ${count(sites)} ${plural(sites, 'site', 'sites')}`,
  title: 'Worth knowing this week',
  intro: (since: string, until: string) => `What we saw from ${since} to ${until}.`,
  site: (host: string, n: number) => `${host}: ${things(n)}`,
  seen: (when: string) => `Seen on ${when}`,
  more: (n: number) => `And ${count(n)} more on the site’s page.`,
  log: 'See every change',
  why: 'You get this weekly digest because it is on for you in a Crawlmouse account.',
};

export const weeklyDigestTemplate: Template<WeeklyDigestInput> = (input): RenderedMail => {
  const sites = input.sites
    .filter((s) => s.items.length > 0)
    .sort((a, b) => a.host.localeCompare(b.host));
  if (sites.length === 0) throw new RangeError('a weekly digest with nothing worth knowing');
  const total = sites.reduce((n, s) => n + s.items.length, 0);
  const intro = WEEKLY_DIGEST_COPY.intro(
    dayMonth(input.since, input.zone),
    dayMonth(input.until, input.zone),
  );
  const log = mailUrl('/changes');

  const htmlParts = [para(intro)];
  const textParts = [WEEKLY_DIGEST_COPY.title, '', intro];
  for (const s of sites) {
    const heading = WEEKLY_DIGEST_COPY.site(oneLine(s.host, BOUNDS.host), s.items.length);
    const newest = [...s.items].sort((a, b) => Date.parse(b.seenAt) - Date.parse(a.seenAt));
    const { shown, more } = capRows(newest, DIGEST_SITE_ITEMS);
    const href = pageUrl('/sites/', s.siteId);
    htmlParts.push(subheading(heading));
    textParts.push('', heading);
    for (const item of shown) {
      const seen = WEEKLY_DIGEST_COPY.seen(whenText(item.seenAt, input.zone));
      htmlParts.push(small(seen), partsHtml(item.parts, item.source));
      textParts.push('', seen, partsText(item.parts, item.source));
    }
    if (more) {
      htmlParts.push(para(WEEKLY_DIGEST_COPY.more(more)));
      textParts.push('', WEEKLY_DIGEST_COPY.more(more));
    }
    htmlParts.push(linkPara(href, INCIDENT_COPY.open));
    textParts.push('', `${INCIDENT_COPY.open}: ${href}`);
  }
  htmlParts.push(button(log, WEEKLY_DIGEST_COPY.log));
  textParts.push(
    '',
    `${WEEKLY_DIGEST_COPY.log}: ${log}`,
    '',
    WEEKLY_DIGEST_COPY.why,
    `Unsubscribe: ${input.unsubscribeUrl}`,
  );
  return {
    subject: WEEKLY_DIGEST_COPY.subject(total, sites.length),
    text: textParts.join('\n'),
    html: layout({
      title: WEEKLY_DIGEST_COPY.title,
      body: htmlParts.join(''),
      why: WEEKLY_DIGEST_COPY.why,
      unsubscribeUrl: input.unsubscribeUrl,
    }),
  };
};
