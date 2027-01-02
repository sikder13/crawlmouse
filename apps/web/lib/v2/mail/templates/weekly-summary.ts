/**
 * The weekly summary (CC-28 D6): one email per account per week, to one recipient seat, listing the
 * week's changes by site. Sites with a problem come first; within a site, problems first; each site
 * says how its grades moved over the week.
 *
 * A quiet week (no change on any site the seat reads, and at least one of them checked) is said as
 * such: how many sites were checked, and each site's next check, read from `sites.next_check_at`. A
 * week with no change and no check is not rendered: this refuses one, and the caller sends nothing.
 *
 * Outside strings are bounded and escaped as in the alert (alert.ts); the only links are pages of the
 * mail origin (`mailOrigin()`, links.ts) built from ids, and the signed unsubscribe URL.
 */
import { wholeScore } from '../../letters';
import type { GradeName } from '@crawlmouse/types/v2';
import { dayDate, dayMonth } from '../../format';
import { count, plural } from '../../words';
import { html, oneLine } from '../escape';
import { layout } from '../layout';
import type { RenderedMail, Template } from '../types';
import {
  BOUNDS,
  capRows,
  GRADE_NAMES,
  isProblem,
  link,
  pageUrl,
  problemsFirst,
  rowsHtml,
  rowsText,
  rowText,
  type MailChange,
} from './alert';
import { listedChanges } from '../../view/listed-changes';
import { mailOrigin } from '../links';
import { button } from './parts';
import { clockTime } from './when';

/** The rows one site lists before it says how many more there are. */
export const SUMMARY_SITE_ROWS = 10;

export type SummaryChange = MailChange & { detected_at: string };

export interface SummarySite {
  siteId: string;
  host: string;
  changes: readonly SummaryChange[];
  /** The site's checks that ended (finished or partial) in the week; absent counts as none. */
  checked?: number;
  /** `sites.next_check_at`; null when none is scheduled (a paused site). */
  nextCheckAt?: string | null;
}

export interface WeeklySummaryInput {
  /** The week covered: from `since` up to `until`, read in the account's zone. */
  since: string;
  until: string;
  zone: string;
  sites: readonly SummarySite[];
  unsubscribeUrl: string;
}

export interface GradeMovement {
  grade: GradeName;
  from: string;
  to: string;
  fromScore: number;
  toScore: number;
}

/**
 * Each grade's move over the week: its first delta's start to its last delta's end, by time. Listed
 * only when its letter moved over the week (N9, CTO ruling): a letter held in a row, or one that
 * moved and came back, is left out.
 */
export function gradeMovement(changes: readonly SummaryChange[]): GradeMovement[] {
  const timed = [...changes].sort((a, b) => Date.parse(a.detected_at) - Date.parse(b.detected_at));
  const out = new Map<GradeName, GradeMovement>();
  for (const c of timed) {
    for (const d of c.grade_deltas) {
      const was = out.get(d.grade);
      out.set(d.grade, {
        grade: d.grade,
        from: was?.from ?? d.from_grade,
        fromScore: was?.fromScore ?? d.from_score,
        to: d.to_grade,
        toScore: d.to_score,
      });
    }
  }
  return (['technical_seo', 'ai_readability'] as const)
    .flatMap((g) => out.get(g) ?? [])
    .filter((m) => m.from !== m.to);
}

export const SUMMARY_COPY = {
  subject: (n: number, sites: number, problems: number) =>
    `Your week on Crawlmouse: ${count(n)} ${plural(n, 'change', 'changes')} on ${count(sites)} ${plural(sites, 'site', 'sites')}${problems ? `, ${count(problems)} ${plural(problems, 'problem', 'problems')}` : ''}`,
  title: 'Your week',
  intro: (since: string, until: string) => `What your checks found from ${since} to ${until}.`,
  site: (host: string, n: number) => `${host}: ${count(n)} ${plural(n, 'change', 'changes')}`,
  grades: (moves: readonly GradeMovement[]) =>
    moves.length
      ? `Grades: ${moves.map((m) => `${GRADE_NAMES[m.grade]} ${m.from} ${wholeScore(m.fromScore)} → ${m.to} ${wholeScore(m.toScore)}`).join(', ')}`
      : 'No grade moved.',
  more: (n: number) => `And ${count(n)} more on the site’s page.`,
  /** A quiet week: no change on any site the reader sees, and at least one site checked. */
  quietSubject: (checked: number) =>
    `Your week on Crawlmouse: ${count(checked)} ${plural(checked, 'site', 'sites')} checked, nothing changed`,
  quietIntro: (checked: number, since: string, until: string) =>
    `${count(checked)} ${plural(checked, 'site', 'sites')} checked this week, nothing changed (${since} to ${until}).`,
  nextCheck: (host: string, when: string | null) =>
    when === null ? `${host}: no check scheduled` : `${host}: next check ${when}`,
  openSite: 'Open the site',
  log: 'See every change',
  why: 'You get this weekly summary because it is on for you in a Crawlmouse account.',
};

const siteOrder = (a: SummarySite, b: SummarySite) =>
  Number(b.changes.some(isProblem)) - Number(a.changes.some(isProblem)) ||
  a.host.localeCompare(b.host);

export const weeklySummaryTemplate: Template<WeeklySummaryInput> = (input): RenderedMail => {
  // The changes a reader is shown and counted (F-302), whoever built the input.
  const sites = input.sites
    .map((s) => ({ ...s, changes: listedChanges(s.changes) }))
    .filter((s) => s.changes.length > 0);
  if (sites.length === 0) return quietWeek(input);
  const ordered = [...sites].sort(siteOrder);
  const total = sites.reduce((n, s) => n + s.changes.length, 0);
  const problems = sites.reduce((n, s) => n + s.changes.filter(isProblem).length, 0);
  // `until` is the start of the next week: the last day covered is the one before it.
  const lastDay = new Date(Date.parse(input.until) - 1).toISOString();
  const intro = SUMMARY_COPY.intro(
    dayMonth(input.since, input.zone),
    dayMonth(lastDay, input.zone),
  );
  const log = `${mailOrigin()}/changes`;

  const htmlParts: string[] = [`<p style="margin:0 0 16px">${html(intro)}</p>`];
  const textParts: string[] = [SUMMARY_COPY.title, '', intro];
  for (const s of ordered) {
    const host = oneLine(s.host, BOUNDS.host);
    const { shown, more } = capRows(problemsFirst(s.changes), SUMMARY_SITE_ROWS);
    const rows = shown.map(rowText);
    const grades = SUMMARY_COPY.grades(gradeMovement(s.changes));
    const href = pageUrl('/sites/', s.siteId);
    const heading = SUMMARY_COPY.site(host, s.changes.length);
    htmlParts.push(
      `<h2 style="font-size:16px;margin:20px 0 8px">${html(heading)}</h2>`,
      `<p style="margin:0 0 8px">${html(grades)}</p>`,
      rowsHtml(rows),
      more ? `<p style="margin:0 0 8px">${html(SUMMARY_COPY.more(more))}</p>` : '',
      link(href, SUMMARY_COPY.openSite),
    );
    textParts.push(
      '',
      heading,
      grades,
      rowsText(rows),
      ...(more ? [SUMMARY_COPY.more(more)] : []),
      `${SUMMARY_COPY.openSite}: ${href}`,
    );
  }
  htmlParts.push(button(log, SUMMARY_COPY.log));
  textParts.push(
    '',
    `${SUMMARY_COPY.log}: ${log}`,
    '',
    SUMMARY_COPY.why,
    `Unsubscribe: ${input.unsubscribeUrl}`,
  );
  return {
    subject: SUMMARY_COPY.subject(total, sites.length, problems),
    text: textParts.join('\n'),
    html: layout({
      title: SUMMARY_COPY.title,
      body: htmlParts.join(''),
      why: SUMMARY_COPY.why,
      unsubscribeUrl: input.unsubscribeUrl,
    }),
  };
};

/** The week with no change on the reader's sites: how many were checked, and when each is next. */
function quietWeek(input: WeeklySummaryInput): RenderedMail {
  const checked = input.sites.filter((s) => (s.checked ?? 0) > 0).length;
  if (checked === 0) throw new RangeError('a weekly summary with no change and no check');
  const lastDay = new Date(Date.parse(input.until) - 1).toISOString();
  const intro = SUMMARY_COPY.quietIntro(
    checked,
    dayMonth(input.since, input.zone),
    dayMonth(lastDay, input.zone),
  );
  const htmlParts: string[] = [`<p style="margin:0 0 16px">${html(intro)}</p>`];
  const textParts: string[] = [SUMMARY_COPY.title, '', intro];
  for (const s of [...input.sites].sort((a, b) => a.host.localeCompare(b.host))) {
    const host = oneLine(s.host, BOUNDS.host);
    const at = s.nextCheckAt ?? null;
    const line = SUMMARY_COPY.nextCheck(
      host,
      at === null ? null : `${dayDate(at, input.zone)}, ${clockTime(at, input.zone)}`,
    );
    const href = pageUrl('/sites/', s.siteId);
    htmlParts.push(
      `<p style="margin:0 0 8px">${html(line)}</p>`,
      link(href, SUMMARY_COPY.openSite),
    );
    textParts.push('', line, `${SUMMARY_COPY.openSite}: ${href}`);
  }
  textParts.push('', SUMMARY_COPY.why, `Unsubscribe: ${input.unsubscribeUrl}`);
  return {
    subject: SUMMARY_COPY.quietSubject(checked),
    text: textParts.join('\n'),
    html: layout({
      title: SUMMARY_COPY.title,
      body: htmlParts.join(''),
      why: SUMMARY_COPY.why,
      unsubscribeUrl: input.unsubscribeUrl,
    }),
  };
}
