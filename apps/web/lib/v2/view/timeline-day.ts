/** The shapes the shared Timeline pieces draw: one row a day, its level and how it was seen. */

/** How much an event matters. */
export type Level = 'urgent' | 'worth_knowing' | 'for_the_record' | 'recovered';

/** How a result was seen. */
export type Evidence = 'declared' | 'simulated' | 'observed';

/** One sentence of a cell: `all` is there where it stands for several, each of which it lists. */
export interface TimelineLine {
  text: string;
  all?: { label: string; lines: readonly string[] };
}

export interface TimelineDay {
  /** "Sun 27 Dec", in the account's zone: one row for each day. */
  day: string;
  level: Level;
  /** The day's result in a word or two; the level's own name when left out. */
  result?: string;
  changed: string;
  /** `changed` sentence by sentence, where one of them stands for several. */
  changedLines?: readonly TimelineLine[];
  seen: readonly Evidence[];
  /** What found it, in words, before the evidence labels: "Daily watch". */
  seenBy?: readonly string[];
  told: string;
  /** `told` message by message, where one of them stands for several. */
  toldLines?: readonly TimelineLine[];
}
