/**
 * How the screens print timestamps, template names and lists. Kept apart from the view models so
 * each rule is written once and tested at its edges.
 */

function parts(ts: string, opts: Intl.DateTimeFormatOptions, timeZone = 'UTC') {
  const map: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat('en-GB', {
    ...opts,
    timeZone,
    hourCycle: 'h23',
  }).formatToParts(new Date(ts))) {
    map[p.type] = p.value;
  }
  return map;
}

/**
 * `timeZone` when this runtime knows the name, else UTC. A browser's zone data can be older than the
 * server's, and `Intl` throws a RangeError on a name it does not hold, which would take a client
 * component's page down (#653). Used only where the text names its zone, so what falls back says UTC.
 */
function shownZone(timeZone: string): string {
  if (timeZone === 'UTC') return timeZone;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone });
    return timeZone;
  } catch (error) {
    if (error instanceof RangeError) return 'UTC';
    throw error;
  }
}

/** "25 Oct 2026, 02:34 UTC". */
export function dateTimeUtc(ts: string): string {
  return dateTimeZoned(ts, 'UTC');
}

/** "Sun 25 Oct 2026, 02:34 UTC": when a shared report's check finished. */
export function weekdayDateTimeUtc(ts: string): string {
  const p = parts(ts, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${p.weekday} ${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute} UTC`;
}

/** "Thu 12 Nov 2026", the UTC date: the day a report was shared. */
export function weekdayDateUtc(ts: string): string {
  const p = parts(ts, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  return `${p.weekday} ${p.day} ${p.month} ${p.year}`;
}

/** "26 Oct, 02:34 UTC". */
export function dayTimeUtc(ts: string): string {
  return dayTimeZoned(ts, 'UTC');
}

/** "25 Oct 2026 at 02:33 UTC": when the crawler tests ran (the segment pages), in the given zone. */
export function testedAt(ts: string, timeZone = 'UTC'): string {
  const zone = shownZone(timeZone);
  const p = parts(ts, { day: 'numeric', month: 'short', year: 'numeric' }, zone);
  return `${p.day} ${p.month} ${p.year} at ${hourMinuteZoned(ts, zone)}`;
}

/** "02:33:07 UTC": when one response came back, in the given zone. */
export function timeOfDay(ts: string, timeZone = 'UTC'): string {
  const zone = shownZone(timeZone);
  const p = parts(ts, { hour: '2-digit', minute: '2-digit', second: '2-digit' }, zone);
  return `${p.hour}:${p.minute}:${p.second} ${zoneName(ts, zone)}`;
}

/** "Fri 06:02", in the given zone: how the account's own clock reads it. */
export function weekdayTime(ts: string, timeZone: string): string {
  const p = parts(ts, { weekday: 'short', hour: '2-digit', minute: '2-digit' }, timeZone);
  return `${p.weekday} ${p.hour}:${p.minute}`;
}

/** "Thu", in the given zone. */
export function weekday(ts: string, timeZone: string): string {
  return parts(ts, { weekday: 'short' }, timeZone).weekday!;
}

/** "Thursday", in the given zone: "Since Thursday's check". */
export function weekdayLong(ts: string, timeZone: string): string {
  return parts(ts, { weekday: 'long' }, timeZone).weekday!;
}

/** "Sat 24 Oct", in the given zone. */
export function dayDate(ts: string, timeZone: string): string {
  const p = parts(ts, { weekday: 'short', day: 'numeric', month: 'short' }, timeZone);
  return `${p.weekday} ${p.day} ${p.month}`;
}

/** "Sat 7 Nov 2026", in the given zone: a date that stands alone, with its year. */
export function dayDateYear(ts: string, timeZone: string): string {
  const p = parts(
    ts,
    { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' },
    timeZone,
  );
  return `${p.weekday} ${p.day} ${p.month} ${p.year}`;
}

/** "24 Oct", in the given zone. */
export function dayMonth(ts: string, timeZone: string): string {
  const p = parts(ts, { day: 'numeric', month: 'short' }, timeZone);
  return `${p.day} ${p.month}`;
}

/** "24", in the given zone: a chart axis after its first label. */
export function dayOfMonth(ts: string, timeZone: string): string {
  return parts(ts, { day: 'numeric' }, timeZone).day!;
}

/** "06:02", in the given zone. */
export function hourMinute(ts: string, timeZone: string): string {
  const p = parts(ts, { hour: '2-digit', minute: '2-digit' }, timeZone);
  return `${p.hour}:${p.minute}`;
}

/** "Sun 27 Dec, 21:40 EST", in the given zone, which it names (D-17). */
export function dayDateTime(ts: string, timeZone: string): string {
  return `${dayDate(ts, timeZone)}, ${hourMinuteZoned(ts, timeZone)}`;
}

/** "December", in the given zone. */
export function monthLong(ts: string, timeZone: string): string {
  return parts(ts, { month: 'long' }, timeZone).month!;
}

/** "2026-12", in the given zone. */
export function monthKey(ts: string, timeZone: string): string {
  const p = parts(ts, { year: 'numeric', month: '2-digit' }, timeZone);
  return `${p.year}-${p.month}`;
}

/** The zone's short name at that instant: "UTC", "EST", "GMT+1" (D-17). */
export function zoneName(ts: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'short' })
    .formatToParts(new Date(ts))
    .find((p) => p.type === 'timeZoneName')!.value;
}

/** "06:02 EST": the time with its zone named, as the account pages show every time (D-17). */
export function hourMinuteZoned(ts: string, timeZone: string): string {
  const zone = shownZone(timeZone);
  return `${hourMinute(ts, zone)} ${zoneName(ts, zone)}`;
}

/** "Thu 14:12 EST": the weekday and time with its zone named (D-17). */
export function weekdayTimeZoned(ts: string, timeZone: string): string {
  const zone = shownZone(timeZone);
  return `${weekdayTime(ts, zone)} ${zoneName(ts, zone)}`;
}

/** "25 Oct, 22:34 EDT", in the given zone, which it names (D-17). */
export function dayTimeZoned(ts: string, timeZone: string): string {
  const zone = shownZone(timeZone);
  return `${dayMonth(ts, zone)}, ${hourMinuteZoned(ts, zone)}`;
}

/** "24 Oct 2026, 22:34 EDT", in the given zone, which it names (D-17). */
export function dateTimeZoned(ts: string, timeZone: string): string {
  const zone = shownZone(timeZone);
  const p = parts(ts, { day: 'numeric', month: 'short', year: 'numeric' }, zone);
  return `${p.day} ${p.month} ${p.year}, ${hourMinuteZoned(ts, zone)}`;
}

/** "Sat 24 Oct 2026, 22:31 EDT": the same with its weekday. */
export function weekdayDateTimeZoned(ts: string, timeZone: string): string {
  const zone = shownZone(timeZone);
  return `${dayDateYear(ts, zone)}, ${hourMinuteZoned(ts, zone)}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The calendar date an instant falls on in the zone, as midnight UTC of that date. */
function localDate(ts: string, timeZone: string): number {
  const p = parts(ts, { year: 'numeric', month: '2-digit', day: '2-digit' }, timeZone);
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day));
}

/** How many dates apart two instants are on the zone's calendar; negative when `to` is earlier. */
export function calendarDays(from: string, to: string, timeZone: string): number {
  return Math.round((localDate(to, timeZone) - localDate(from, timeZone)) / DAY_MS);
}

/** Whether two instants fall on the same date in the zone ("last check today 06:02"). */
export const sameDay = (a: string, b: string, timeZone: string) =>
  calendarDays(a, b, timeZone) === 0;

/** How far the zone's clock is ahead of UTC at an instant, in milliseconds. */
function offsetAt(t: number, timeZone: string): number {
  const p = parts(
    new Date(t).toISOString(),
    {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    },
    timeZone,
  );
  const wall = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(p.hour),
    Number(p.minute),
    Number(p.second),
  );
  return wall - Math.floor(t / 1000) * 1000;
}

/**
 * The instant at which the zone's clock reads `hour`:00 on a date (given as midnight UTC of that
 * date). The offset is read a second time at the first guess, so an hour on the far side of a
 * change of offset lands on the right instant.
 */
function atLocalHour(date: number, hour: number, timeZone: string): number {
  return atLocalTime(date, hour * 60 * 60 * 1000, timeZone);
}

/** The instant the zone's clock reads `ms` past midnight on a date given as midnight UTC. */
function atLocalTime(date: number, ms: number, timeZone: string): number {
  const wall = date + ms;
  const first = wall - offsetAt(wall, timeZone);
  return wall - offsetAt(first, timeZone);
}

/** The instant a month ("2026-12") begins in the zone; `after` months later when given. */
export function monthStart(month: string, timeZone: string, after = 0): string {
  const [year, m] = month.split('-').map(Number);
  return new Date(atLocalHour(Date.UTC(year!, m! - 1 + after, 1), 0, timeZone)).toISOString();
}

/**
 * The same clock time `days` calendar days earlier in the zone: "three days before the trial ends"
 * as the account reads it, which differs from 72 hours across a change of offset.
 */
export function daysBefore(ts: string, days: number, timeZone: string): string {
  const t = Date.parse(ts);
  const date = localDate(ts, timeZone);
  const clock = t + offsetAt(t, timeZone) - date;
  return new Date(atLocalTime(date - days * DAY_MS, clock, timeZone)).toISOString();
}

/**
 * The next weekly check after `now`: the first instant strictly after it at which the zone's clock
 * reads the schedule's ISO weekday (1 Monday … 7 Sunday) and hour.
 */
export function nextWeekly(
  schedule: { iso_weekday: number; hour_local: number },
  now: string,
  timeZone: string,
): string {
  const today = localDate(now, timeZone);
  for (let i = 0; i <= 7; i++) {
    const date = today + i * DAY_MS;
    if ((new Date(date).getUTCDay() || 7) !== schedule.iso_weekday) continue;
    const at = atLocalHour(date, schedule.hour_local, timeZone);
    if (at > Date.parse(now)) return new Date(at).toISOString();
  }
  throw new Error(`No weekly check within eight days of ${now}`);
}

/**
 * The next monthly check after `now`: the first given ISO weekday of a month at the hour on the
 * zone's clock, strictly after `now`, this month or a later one (`next_check_after`, migration
 * v2_028, whose monthly branch this mirrors).
 */
export function nextMonthly(
  schedule: { iso_weekday: number; hour_local: number },
  now: string,
  timeZone: string,
): string {
  const today = new Date(localDate(now, timeZone));
  for (let i = 0; i <= 2; i++) {
    const first = Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + i, 1);
    const shift = (schedule.iso_weekday - (new Date(first).getUTCDay() || 7) + 7) % 7;
    const at = atLocalHour(first + shift * DAY_MS, schedule.hour_local, timeZone);
    if (at > Date.parse(now)) return new Date(at).toISOString();
  }
  throw new Error(`No monthly check within three months of ${now}`);
}

/** "2 min 11 s", "54 s". */
export function duration(ms: number): string {
  // Whole seconds elapsed, as the crawl screen's clock counts them, so the two never disagree.
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  return m ? `${m} min ${s % 60} s` : `${s} s`;
}

/** "0:47": the crawl screen's elapsed clock. */
export function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const LIST = new Intl.ListFormat('en-GB', { style: 'long', type: 'conjunction' });

/** "a", "a and b", "a, b and c": British usage, no comma before "and", as the locked copy writes. */
export function listOf(items: readonly string[]): string {
  return LIST.format(items);
}

/** How many items listSome names before it counts the rest. */
export const LIST_NAMED = 3;

/**
 * A list a sentence can carry however long the data is: at most LIST_NAMED items named, then the
 * rest counted ("a, b, c and 30 other templates"). A list one longer than that is named in full,
 * so it never ends "and 1 other". Q1 r4 #4: a site with forty page groups named every one.
 */
export function listSome(
  items: readonly string[],
  other: readonly [one: string, many: string] = ['other template', 'other templates'],
): string {
  if (items.length <= LIST_NAMED + 1) return listOf(items);
  const rest = items.length - LIST_NAMED;
  return listOf([...items.slice(0, LIST_NAMED), `${rest.toLocaleString('en-US')} ${other[1]}`]);
}

/** A share as a whole percentage, as the screens print it. */
export const percent = (share: number) => Math.round(share * 100);

/**
 * How each template is named in a sentence, by its label. format.test.ts checks every contract
 * fixture's templates are listed here. A label that is not listed is named by `nounOfKey`.
 */
export const TEMPLATE_NOUNS: Record<string, { inList: string; adjective: string; pages: string }> =
  {
    Homepage: { inList: 'homepage', adjective: 'home', pages: 'the homepage' },
    Collections: { inList: 'collections', adjective: 'collection', pages: 'collection pages' },
    Products: { inList: 'products', adjective: 'product', pages: 'product pages' },
    Blog: { inList: 'blog', adjective: 'blog', pages: 'blog posts' },
    Journal: { inList: 'journal', adjective: 'journal', pages: 'journal posts' },
    Guides: { inList: 'guides', adjective: 'guide', pages: 'guides' },
    Services: { inList: 'services', adjective: 'service', pages: 'service pages' },
    Aircraft: { inList: 'aircraft', adjective: 'aircraft', pages: 'aircraft pages' },
    News: { inList: 'news', adjective: 'news', pages: 'news posts' },
    Vehicles: { inList: 'vehicles', adjective: 'vehicle', pages: 'vehicle pages' },
    Work: { inList: 'work', adjective: 'work', pages: 'work pages' },
  };

type TemplateNoun = (typeof TEMPLATE_NOUNS)[string];

/** The listed labels that name a section of pages. "Homepage" names one page, the path "/". */
const SECTION_NAMES = Object.keys(TEMPLATE_NOUNS).filter((name) => name !== 'Homepage');

const PLACEHOLDER = /^\{[^}]+\}$/;

/**
 * The noun for a label that is not in TEMPLATE_NOUNS. A measured check labels a template with its
 * key ("/", "/blog/{slug}", "/about": packages/engine/src/v2/build/assemble.ts `templatesOf`), so a
 * label that is a path is named from the path, as the engine's fix titles name it
 * (packages/engine/src/v2/build/template-noun.ts; format.test.ts compares `pages` with the engine's
 * noun over generated keys): "/" is the homepage; a first segment that names a listed section, with
 * a placeholder after it, is that section; a path with no placeholder is one page; any other is the
 * pages under its first segment. In a list and as an adjective the path stands for itself. A label
 * that is not a path is used as it is written.
 */
function nounOfKey(label: string): TemplateNoun {
  if (!label.startsWith('/')) {
    return { inList: label, adjective: label, pages: `${label} pages` };
  }
  const segments = label.split('/').filter(Boolean);
  const [first] = segments;
  if (first === undefined) return TEMPLATE_NOUNS.Homepage!;
  if (!segments.some((s) => PLACEHOLDER.test(s))) {
    return { inList: label, adjective: label, pages: `the ${label} page` };
  }
  const section = SECTION_NAMES.find((name) => name.toLowerCase() === first);
  if (section) return TEMPLATE_NOUNS[section]!;
  return {
    inList: label,
    adjective: label,
    pages: PLACEHOLDER.test(first) ? `pages like ${label}` : `pages under /${first}/`,
  };
}

export function templateNoun(label: string): TemplateNoun {
  return Object.hasOwn(TEMPLATE_NOUNS, label) ? TEMPLATE_NOUNS[label]! : nounOfKey(label);
}
