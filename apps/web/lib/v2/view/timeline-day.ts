/** The shapes the shared Timeline pieces draw: one row a day, its level and how it was seen. */

/** How much an event matters. */
export type Level = 'urgent' | 'worth_knowing' | 'for_the_record' | 'recovered';

/** How a result was seen. */
export type Evidence = 'declared' | 'simulated' | 'observed';

export interface TimelineDay {
  /** "Sun 27 Dec", in the account's zone: one row for each day. */
  day: string;
  level: Level;
  /** The day's result in a word or two; the level's own name when left out. */
  result?: string;
  changed: string;
  seen: readonly Evidence[];
  /** What found it, in words, before the evidence labels: "Daily watch". */
  seenBy?: readonly string[];
  told: string;
}
