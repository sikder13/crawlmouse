/**
 * The Slack side of an alert (CC-28 D5): the message, built by us as plain text, and the POST to the
 * account's incoming-webhook URL.
 *
 * The URL is a member's input, so it is held to the form CC-27b stored it under (`SLACK_WEBHOOK`, the
 * same pattern as `lib/v2/account/alert-rules.ts`), its host must be exactly `hooks.slack.com`, and the
 * engine's SSRF guard (`validateUrlOrThrow`, the check `safeFetch` makes on every hop) must pass it
 * before the request; redirects are not followed. `safeFetch` itself only makes GET requests, so the
 * POST is `fetch` behind that guard (report-C.md, "Slack"). The URL is never logged, returned, or put
 * in an error or an event: every failure is answered as a fixed code. A lookup of Slack's host that
 * fails is `slack_dns`, retried; an address the guard refuses is `slack_url_refused`, not retried.
 */
import { promises as dns } from 'node:dns';
import { validateUrlOrThrow, type DnsResolver } from '@crawlmouse/engine';
import { dayDate } from '../format';
import { clockTime } from '../mail/templates/when';
import { count, plural } from '../words';
import { oneLine } from '../mail/escape';
import {
  BOUNDS,
  capRows,
  confirmationText,
  pageUrl,
  problemsFirst,
  rowText,
  type ConfirmationLine,
  type MailChange,
} from '../mail/templates/alert';
import { lastedText, PART_SHOWN_MAX, whenText } from '../mail/templates/incident-parts';
import { FIVE_PARTS_COPY, fivePartLines, type FiveParts } from './five-parts';

/** Slack's incoming-webhook URL, as `set_account_slack_webhook` (migration 027b) holds it. */
export const SLACK_WEBHOOK = /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_/-]+$/;
export const SLACK_URL_MAX = 500;
export const SLACK_TIMEOUT_MS = 10_000;
/** The rows a Slack message lists before it says how many more there are. */
export const SLACK_ROWS_MAX = 10;

export type SlackResult = { ok: true } | { ok: false; code: string; retryable: boolean };
export type PostSlack = (url: string, text: string) => Promise<SlackResult>;

/** Slack reads `&`, `<` and `>` as markup in a message's text; these are its escapes. */
export function slackEscape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export interface SlackAlertInput {
  host: string;
  checkId: string;
  checkedAt: string;
  zone: string;
  changes: readonly MailChange[];
  /** Owner rule R4 (alert.ts `confirmationText`); absent or null when no change waited. */
  confirmation?: ConfirmationLine;
  /** Every change is a problem an earlier alert named, now resolved (issue #537). */
  recovery?: boolean;
}

export function slackAlertText(input: SlackAlertInput): string {
  const host = slackEscape(oneLine(input.host, BOUNDS.host));
  const all = problemsFirst(input.changes);
  const { shown, more } = capRows(all, SLACK_ROWS_MAX);
  const when = `${dayDate(input.checkedAt, input.zone)} ${clockTime(input.checkedAt, input.zone)}`;
  const rows = shown
    .map(rowText)
    .map((r) => `• ${r.label}: ${slackEscape(r.line)} (${slackEscape(r.detail)})`);
  const what = input.recovery
    ? `${plural(all.length, 'problem', 'problems')} resolved`
    : plural(all.length, 'change', 'changes');
  return [
    `Crawlmouse: ${count(all.length)} ${what} on ${host} at the check that finished ${when}`,
    ...(confirmationText(input.confirmation) ? [confirmationText(input.confirmation)!] : []),
    ...rows,
    ...(more ? [`And ${count(more)} more.`] : []),
    `Open the check: ${pageUrl('/audit/', input.checkId)}`,
  ].join('\n');
}

export interface SlackIncidentInput {
  host: string;
  parts: FiveParts;
  /** The incident's `seen_source`: how it was seen; null when it does not say. */
  source: string | null;
  openedAt: string;
  /** When it ended, for the recovery message; null for the urgent one. */
  recoveredAt: string | null;
  zone: string;
  /** Pages of ours, built by the caller. */
  links: { page: string; acknowledge: string; intended: string };
}

/**
 * An incident's message (issue #697): urgent when it opens, recovered when it ends. The host and the
 * parts can quote the site, so each is made one line, bounded and escaped: none can start a line of its
 * own, mention a channel or hide a link behind other words.
 */
export function slackIncidentText(input: SlackIncidentInput): string {
  const { openedAt, recoveredAt, zone, links } = input;
  const host = slackEscape(oneLine(input.host, BOUNDS.host));
  const opened = whenText(openedAt, zone);
  const parts = fivePartLines(input.parts, input.source).map(
    (l) => `• ${l.label}: ${slackEscape(oneLine(l.text, PART_SHOWN_MAX))}`,
  );
  const [title, when] =
    recoveredAt === null
      ? [`Urgent on ${host}`, `A second read confirmed this on ${opened}.`]
      : [
          `Recovered on ${host}`,
          `It lasted ${lastedText(openedAt, recoveredAt)}, from ${opened} to ${whenText(recoveredAt, zone)}.`,
        ];
  return [
    `Crawlmouse: ${title}`,
    when,
    FIVE_PARTS_COPY.title,
    ...parts,
    `Open the incident: ${links.page}`,
    ...(recoveredAt === null
      ? [`I’m on it: ${links.acknowledge}`, `This is intended: ${links.intended}`]
      : []),
  ].join('\n');
}

/** A URL in the stored form, on Slack's webhook host and nowhere else. */
export function isSlackWebhook(url: string): boolean {
  if (url.length > SLACK_URL_MAX || !SLACK_WEBHOOK.test(url)) return false;
  try {
    const u = new URL(url);
    return (
      u.protocol === 'https:' &&
      u.hostname === 'hooks.slack.com' &&
      u.port === '' &&
      u.search === ''
    );
  } catch {
    return false;
  }
}

/** A lookup of Slack's host that failed (no answer, a timeout, a resolver error): worth retrying. */
export class DnsUnavailable extends Error {
  constructor() {
    super('slack host lookup failed');
    this.name = 'DnsUnavailable';
  }
}

type Lookup = (host: string) => Promise<readonly { address: string }[]>;

/**
 * The SSRF guard's resolver for the Slack POST. The engine's default answers a failed lookup with no
 * address, which the guard refuses like a forbidden one; this one throws `DnsUnavailable` instead, so
 * the poster can tell a lookup that failed for the moment from an address the guard refuses.
 */
export function slackResolver(
  lookup: Lookup = (host) => dns.lookup(host, { all: true }),
): DnsResolver {
  return async (host) => {
    let records: readonly { address: string }[];
    try {
      records = await lookup(host);
    } catch {
      throw new DnsUnavailable();
    }
    if (records.length === 0) throw new DnsUnavailable();
    return records.map((r) => r.address);
  };
}

export interface SlackPostDeps {
  fetch: typeof fetch;
  /** The engine's SSRF check; throws for a URL it refuses. */
  validate: (url: string) => Promise<unknown>;
  timeoutMs?: number;
}

export function slackPoster(
  deps: SlackPostDeps = {
    fetch,
    validate: (url) => validateUrlOrThrow(url, { resolver: slackResolver() }),
  },
): PostSlack {
  return async (url, text) => {
    if (!isSlackWebhook(url)) return { ok: false, code: 'slack_url_refused', retryable: false };
    try {
      await deps.validate(url);
    } catch (e) {
      if (e instanceof DnsUnavailable) return { ok: false, code: 'slack_dns', retryable: true };
      return { ok: false, code: 'slack_url_refused', retryable: false };
    }
    let res: Response;
    try {
      res = await deps.fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, unfurl_links: false, unfurl_media: false }),
        redirect: 'manual',
        signal: AbortSignal.timeout(deps.timeoutMs ?? SLACK_TIMEOUT_MS),
      });
    } catch {
      return { ok: false, code: 'network', retryable: true };
    }
    if (res.status >= 200 && res.status < 300) return { ok: true };
    const retryable = res.status === 429 || res.status >= 500;
    return { ok: false, code: `slack_${res.status}`, retryable };
  };
}
