/**
 * S-10: a finding's client summary and developer ticket, built so that each can be forwarded as it
 * stands. The summary is the action, the measured failure over the pages evaluated, a hedged
 * consequence, the crawl's coverage line and the "not measured" line. The ticket names an example
 * URL, a passing URL to compare with, the affected count and template, then Reproduce, Change only
 * what is confirmed, and Prove with the retest link.
 *
 * Every count, URL and label is read from `TicketInput`; the words are lib/v2/copy/ticket.ts's. A
 * finding type with no template there gets the generic ticket, marked Needs review.
 */
import type { Fix } from '@crawlmouse/types/v2';
import { GENERIC_TICKET, TICKET_COPY, TICKET_TEMPLATES, type TicketSlots } from '../copy/ticket';
import { count, plural } from '../words';

/** What a finding's summary and ticket are built from. */
export interface TicketInput {
  /** The finding's type, `Fix['type']`; a type with no template gets the generic ticket. */
  type: string;
  confidence: Fix['confidence'];
  /** Pages that failed the check. */
  affected: number;
  /** Pages the check evaluated: the denominator of `affected`, never the site. */
  evaluated: number;
  /** The kind of page the template serves ("product"), or null. */
  kind: string | null;
  /** The template the pages share (`Fix['template_key']`), or null. */
  template: string | null;
  /** A failing URL to start from. */
  example: string;
  /** A passing URL of the same kind, or null when none was found. */
  passing: string | null;
  coverage: {
    crawled: number;
    /** Pages discovered; null when discovery did not count them. */
    discovered: number | null;
  };
  /** The retest's address (S-14), or null until it exists. */
  retestHref: string | null;
}

export interface ClientSummary {
  /** The paragraph to forward. */
  text: string;
  coverageLine: string;
  notMeasuredLine: string;
  confidence: string;
}

export interface DeveloperTicket {
  title: string;
  /** True for a type with no template: the generic ticket. */
  needsReview: boolean;
  /** The Needs review note, or null. */
  note: string | null;
  confidence: string;
  example: string;
  passing: string | null;
  affected: { count: number; evaluated: number; line: string };
  template: string | null;
  reproduce: string[];
  change: string[];
  prove: string[];
  retestHref: string | null;
}

export interface FindingTicket {
  summary: ClientSummary;
  ticket: DeveloperTicket;
  /** Summary and ticket as one Markdown document: what "Copy as Markdown" copies. */
  markdown: string;
}

function noun(kind: string | null, n: number): string {
  const pages = plural(n, 'page', 'pages');
  return kind === null ? pages : `${kind} ${pages}`;
}

export function coverageLine(c: TicketInput['coverage']): string {
  const discovered = c.discovered === null ? null : count(c.discovered);
  const all = c.discovered !== null && c.crawled >= c.discovered;
  return TICKET_COPY.coverage(count(c.crawled), discovered, all);
}

/** The finding's client summary and developer ticket. */
export function findingTicket(input: TicketInput): FindingTicket {
  if (!Number.isInteger(input.affected) || !Number.isInteger(input.evaluated)) {
    throw new Error('findingTicket: counts must be integers');
  }
  if (input.affected < 0 || input.affected > input.evaluated) {
    throw new Error('findingTicket: affected must be between 0 and the pages evaluated');
  }
  const known = Object.hasOwn(TICKET_TEMPLATES, input.type);
  const t = known ? TICKET_TEMPLATES[input.type]! : GENERIC_TICKET;
  const slots: TicketSlots = { kind: input.kind, example: input.example, passing: input.passing };
  const confidence = TICKET_COPY.confidence(input.confidence);
  const evaluatedNoun = noun(input.kind, input.evaluated);

  const cover = coverageLine(input.coverage);
  const text = [
    t.action(slots),
    TICKET_COPY.failed(count(input.affected), count(input.evaluated), evaluatedNoun, t.check),
    ...(t.consequence === null ? [] : [t.consequence]),
    cover,
    TICKET_COPY.NOT_MEASURED,
  ].join(' ');

  const summary: ClientSummary = {
    text,
    coverageLine: cover,
    notMeasuredLine: TICKET_COPY.NOT_MEASURED,
    confidence,
  };

  const ticket: DeveloperTicket = {
    title: known ? t.title(slots) : `${TICKET_COPY.needsReview}: ${t.title(slots)}`,
    needsReview: !known,
    note: known ? null : TICKET_COPY.needsReviewNote,
    confidence,
    example: input.example,
    passing: input.passing,
    affected: {
      count: input.affected,
      evaluated: input.evaluated,
      line: TICKET_COPY.affectedField(count(input.affected), count(input.evaluated), evaluatedNoun),
    },
    template: input.template,
    reproduce: [TICKET_COPY.start(input.example), ...t.reproduce(slots)],
    change: t.change(slots),
    prove: TICKET_COPY.prove(input.example, t.evidence),
    retestHref: input.retestHref,
  };

  return { summary, ticket, markdown: ticketMarkdown(summary, ticket) };
}

const bullets = (lines: readonly string[]) => lines.map((l) => `- ${l}`);
const code = (s: string) => `\`${s}\``;

/** The summary and ticket as Markdown: headings, fields and bullet lists, no numbering. */
export function ticketMarkdown(summary: ClientSummary, ticket: DeveloperTicket): string {
  const f = TICKET_COPY.fields;
  const h = TICKET_COPY.headings;
  return [
    `# ${ticket.title}`,
    '',
    ticket.confidence,
    ...(ticket.note === null ? [] : ['', ticket.note]),
    '',
    `## ${h.summary}`,
    '',
    summary.text,
    '',
    `## ${h.ticket}`,
    '',
    `- ${f.example}: ${code(ticket.example)}`,
    `- ${f.passing}: ${ticket.passing === null ? TICKET_COPY.noPassing : code(ticket.passing)}`,
    `- ${f.affected}: ${ticket.affected.line}`,
    `- ${f.template}: ${ticket.template === null ? TICKET_COPY.noTemplate : code(ticket.template)}`,
    '',
    `### ${h.reproduce}`,
    '',
    ...bullets(ticket.reproduce),
    '',
    `### ${h.change}`,
    '',
    ...bullets(ticket.change),
    '',
    `### ${h.prove}`,
    '',
    ...bullets([...ticket.prove, TICKET_COPY.retest(ticket.retestHref)]),
    '',
  ].join('\n');
}
