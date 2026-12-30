/**
 * The account Changes log's written sentences. It has no artboard (D3), so it has no lock
 * corrections; every number in these sentences is a parameter the view model counts.
 */
import { capitalise, count, numberWord, plural } from '../words';

type UnfinishedJob = 'crawl' | 'crawler_tests';
const NOT_WHAT: Readonly<Record<UnfinishedJob, string>> = {
  crawl: 'the grades, pages, links and the fixes the crawl measures',
  crawler_tests: 'crawler access, robots.txt and the AI readability grade',
};
const NOT_WHY: Readonly<Record<UnfinishedJob, string>> = {
  crawl: 'the crawl did not finish',
  crawler_tests: 'the crawler tests did not finish',
};
const CHANGES_LOG_NOT_COMPARED_SENTENCE = (jobs: readonly UnfinishedJob[]) =>
  `Not compared: ${jobs.map((j) => `${NOT_WHAT[j]} (${NOT_WHY[j]})`).join('; ')}.`;

export const CHANGES_LOG_COPY = {
  title: 'Changes',
  /** Unfiltered: how many changes, on how many sites. */
  headline: (changes: number, sites: number) =>
    `${count(changes)} ${plural(changes, 'change', 'changes')} across ${count(sites)} ${plural(sites, 'site', 'sites')}, newest first.`,
  /** Filtered: how many of the account's changes the filters keep, and which filters. */
  filtered: (shown: number, total: number, filters: readonly string[], entries = false) =>
    `${count(shown)} of ${count(total)} ${
      entries ? plural(total, 'entry', 'entries') : plural(total, 'change', 'changes')
    } match: ${filters.join(', ')}.`,
  /**
   * How many changes are new, in words, and what that counts: those opened or resolved at each
   * site's latest check (`newChanges`).
   */
  newNote: (n: number) =>
    `${capitalise(numberWord(n))} ${plural(n, 'was', 'were')} opened or resolved at a site’s latest check.`,
  /** One row for what a site's first audit found (F-100): nothing has changed yet. */
  firstAudit: (n: number) => `First audit: ${count(n)} ${plural(n, 'issue', 'issues')} found.`,
  firstAuditWhere: 'the whole site',
  firstAuditCause: 'Nothing to compare yet. The next check of this site is compared with this one.',
  /** The same row once the site has been checked again. */
  firstAuditCauseLater: 'What the first audit found. Later changes are listed as their own rows.',
  /** The headline while every row is a first audit: they are not changes. */
  firstAuditsOnly: (n: number) =>
    `${capitalise(numberWord(n))} first ${plural(n, 'audit', 'audits')}. Changes appear once a site has been checked again.`,
  /** The same, once a site has been checked again and nothing differed. */
  firstAuditsNoChange: (n: number) =>
    `${capitalise(numberWord(n))} first ${plural(n, 'audit', 'audits')}. No later check has found a change.`,
  /**
   * One row for a re-check that recorded no change (F-214), so the log shows that monitoring ran.
   * `measured` is false when either check left a section unmeasured, which the diff skips.
   */
  quiet: (trigger: string, measured: boolean) =>
    `${trigger}: ${measured ? 'nothing changed' : 'no change in what both checks measured'}.`,
  quietCause: (previous: string | null) =>
    previous ? `Compared with the check of ${previous}.` : 'Compared with the check before it.',
  quietPill: 'checked',
  /**
   * A partial check (owner rule R3): a change is compared only where the job that measures it finished
   * on both checks, so each screen names what the check did not compare and why, and never says that
   * nothing changed in what it did not compare. `jobs` are the ones that did not finish (view/jobs.ts).
   */
  notCompared: {
    sentence: CHANGES_LOG_NOT_COMPARED_SENTENCE,
    /** Both jobs unfinished: nothing at all was compared. */
    pill: (nothing: boolean) => (nothing ? 'not compared' : 'partly compared'),
    logSummary: (trigger: string, nothing: boolean) =>
      nothing
        ? `${trigger}: did not finish, so it was not compared.`
        : `${trigger}: did not finish, so it was partly compared.`,
    title: (when: string, nothing: boolean) =>
      nothing
        ? `The ${when} check did not finish, so it was not compared with the one before.`
        : `Nothing changed in what the ${when} check compared.`,
    body: (jobs: readonly UnfinishedJob[]) =>
      `${CHANGES_LOG_NOT_COMPARED_SENTENCE(jobs)} A fix it did not find there stays open.`,
    read: (jobs: readonly UnfinishedJob[], nothing: boolean) =>
      nothing
        ? CHANGES_LOG_NOT_COMPARED_SENTENCE(jobs)
        : `${CHANGES_LOG_NOT_COMPARED_SENTENCE(jobs)} The rest was compared with the latest check that measured it.`,
  },
  /** d1/research/v2-changes.html's kind names, for the filter and the filtered headline. */
  kinds: {
    opened: 'New problem',
    resolved: 'Fixed, proven',
    changed: 'Changed',
    baseline: 'New baseline',
  } as const,
  listTitle: 'All changes',
  openFix: 'Open the fix',
  openCheck: 'Open the check',
  /** A day of the list: what it holds, counted. */
  dayLabel: (day: string, changes: number, quiet: number, first: number) =>
    `${day} · ${[
      changes ? `${count(changes)} ${plural(changes, 'change', 'changes')}` : null,
      quiet ? `${count(quiet)} ${plural(quiet, 'check', 'checks')} with no change` : null,
      first ? `${count(first)} first ${plural(first, 'audit', 'audits')}` : null,
    ]
      .filter(Boolean)
      .join(', ')}`,
  /** The head band: the latest check day's largest change. */
  band: {
    eyebrow: (date: string, thisWeek: boolean) =>
      `${date} · ${thisWeek ? 'the week’s largest change' : 'the largest change that day'}`,
    sentence: (s: string) => (/[.!?]$/u.test(s) ? s : `${s}.`),
    lead: (weekday: string, changes: number, sites: number) =>
      `${weekday}’s checks found ${count(changes)} ${plural(changes, 'change', 'changes')} on ${count(sites)} ${plural(sites, 'site', 'sites')}.`,
    openFix: (ua: string | null) => (ua ? `Open the ${ua} fix` : 'Open the fix'),
    factsTitle: (day: string) => `${day}, by site`,
    changes: (n: number) => `${count(n)} ${plural(n, 'change', 'changes')}`,
    kindCount: (kind: 'opened' | 'resolved' | 'changed' | 'baseline', n: number) =>
      `${count(n)} ${
        {
          opened: plural(n, 'new problem', 'new problems'),
          resolved: 'fixed',
          changed: 'changed',
          baseline: plural(n, 'new baseline', 'new baselines'),
        }[kind]
      }`,
  },
  noChanges: 'No changes yet.',
  noMatch: 'No change matches these filters.',
  /** A site filter naming no site of this account, whether or not the id exists (F-130). */
  siteNotHere: 'That site is not one you can see here, so the filter on it is not applied.',
  allSites: 'All sites',
  allKinds: 'All',
  groups: { site: 'Site', kind: 'Kind', since: 'Since' },
  filtersLabel: 'Filters',
  table: 'Changes across the account',
  /** The log's five columns (F-100): each names what its cell holds. */
  columns: {
    site: 'Site and time',
    what: 'What changed',
    where: 'Where',
    effect: 'Effect',
    cause: 'Cause, and who was told',
  },
  told: (who: string) => `Who was told: ${who}`,
};
