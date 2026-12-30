/**
 * The status line's sentence, built from what the last watch recorded (OPERATING-RULES §10). Every
 * time is read in the account's zone.
 */
import { calendarDays, dayDate, hourMinute, listOf } from '../format';
import { count, plural } from '../words';

export type WatchState =
  /** The last watch ran and found nothing new. */
  | {
      state: 'unchanged';
      watchedAt: string;
      /** AI crawlers that get the pages, of those watched. */
      reached: number;
      crawlers: number;
      unchangedDays: number;
    }
  /** An incident is open. */
  | {
      state: 'urgent';
      since: string;
      blocked: readonly string[];
      /** What blocks them: "robots.txt". */
      by: string;
      pages: number;
      watchedPages: number;
      openIncidents: number;
    }
  /** Our crawler did not run when it was due. */
  | { state: 'unchecked'; dueAt: string; nextAt: string };

export interface StatusLineView {
  state: WatchState['state'];
  sentence: string;
  action: { label: string; href: string };
}

const ACTION: Record<WatchState['state'], string> = {
  unchanged: 'Open the timeline',
  urgent: 'Open the incident',
  unchecked: 'Check now',
};

/** "today", "yesterday", else "on Sat 26 Dec", in the zone. */
function dayWord(ts: string, now: string, zone: string): string {
  const ago = calendarDays(ts, now, zone);
  return ago === 0 ? 'today' : ago === 1 ? 'yesterday' : `on ${dayDate(ts, zone)}`;
}

export function statusLine(
  w: WatchState,
  { now, zone, href }: { now: string; zone: string; href: string },
): StatusLineView {
  const at = (ts: string) => hourMinute(ts, zone);
  const sentence = () => {
    switch (w.state) {
      case 'unchanged':
        return [
          `Watched ${dayWord(w.watchedAt, now, zone)} ${at(w.watchedAt)}.`,
          `${count(w.reached)} of ${count(w.crawlers)} AI ${plural(w.crawlers, 'crawler gets', 'crawlers get')} your pages.`,
          `Nothing has changed for ${count(w.unchangedDays)} ${plural(w.unchangedDays, 'day', 'days')}.`,
        ].join(' ');
      case 'urgent': {
        const all = w.pages === w.watchedPages;
        const pages = `${all ? 'all ' : ''}${count(w.pages)}${all ? '' : ` of ${count(w.watchedPages)}`}`;
        return [
          `Since ${at(w.since)} ${dayWord(w.since, now, zone)}, ${listOf(w.blocked)} ${plural(w.blocked.length, 'is', 'are')} blocked by ${w.by} on ${pages} watched ${plural(w.watchedPages, 'page', 'pages')}.`,
          `${count(w.openIncidents)} ${plural(w.openIncidents, 'incident', 'incidents')} open.`,
        ].join(' ');
      }
      case 'unchecked': {
        const next = calendarDays(now, w.nextAt, zone);
        return `Not checked today. Our crawler could not run at ${at(w.dueAt)}. The next look is ${next === 0 ? '' : `on ${dayDate(w.nextAt, zone)} `}at ${at(w.nextAt)}.`;
      }
    }
  };
  return { state: w.state, sentence: sentence(), action: { label: ACTION[w.state], href } };
}
