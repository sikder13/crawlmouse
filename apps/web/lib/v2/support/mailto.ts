/**
 * The support link (CC-33 D5): a `mailto:` to the support address with a fixed subject and a body
 * whose first lines carry the ids the page has. Each value is kept only when it has the shape of its
 * field (an id, the path, a fix type, a Sentry event id, an error's digest); anything else is dropped, never escaped and
 * kept, so no value can carry a line break, an address or a header into the email. The property test
 * beside this file holds that for any string in any field.
 */
import { SUPPORT_COPY, SUPPORT_EMAIL } from '../copy/support';

export type SupportTopic = keyof typeof SUPPORT_COPY.mail.subject;

export interface SupportRequest {
  topic: SupportTopic;
  /** The page's path, as the browser shows it. */
  path: string;
  accountId?: string | null;
  siteId?: string | null;
  checkId?: string | null;
  fixId?: string | null;
  fixType?: string | null;
  /** The Sentry event id of the error the page showed. */
  eventId?: string | null;
  /**
   * `error.digest`: Next's hash of an error thrown on the server, which the browser receives in place
   * of the error's message and which matches the error in the server's logs (Next 15's error.js
   * reference).
   */
  digest?: string | null;
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENT_ID = /^[0-9a-f]{32}$/i;
const DIGEST = /^[0-9A-Za-z]{1,32}$/;
const PATH = /^\/[A-Za-z0-9/_.-]{0,200}$/;
/**
 * The contract's fix types (FixTypeSchema), as plain strings. global-error.tsx imports this file and
 * ships in every page's bundle; the schema is a zod enum, and zod probes Function("") when it loads,
 * which the CSP reports as eval. mailto.test.ts pins this list to FixTypeSchema.options.
 */
export const FIX_TYPE_NAMES = [
  'robots_txt_blocks_crawler',
  'edge_rule_blocks_crawler',
  'client_rendered_template',
  'orphan_pages',
  'quotable_opening',
  'generic_anchor_text',
  'deep_pages',
  'specs_as_images',
  'missing_author_date',
  'js_only_navigation',
  'redirect_chain',
  'duplicate_pagination',
  'canonical_mismatch',
  'hreflang_gap',
  'missing_schema_description',
  'no_question_headings',
] as const;

const FIX_TYPES: ReadonlySet<string> = new Set(FIX_TYPE_NAMES);

const isFixType = (v: string) => FIX_TYPES.has(v);

/** The body's id lines, in order: each field's label and the test its value must pass. */
const FIELDS: readonly [keyof SupportRequest, string, (v: string) => boolean][] = [
  ['path', 'Page', (v) => PATH.test(v)],
  ['accountId', 'Account', (v) => ID.test(v)],
  ['siteId', 'Site', (v) => ID.test(v)],
  ['checkId', 'Check', (v) => ID.test(v)],
  ['fixId', 'Fix', (v) => ID.test(v)],
  ['fixType', 'Fix type', isFixType],
  ['eventId', 'Reference', (v) => EVENT_ID.test(v)],
  ['digest', 'Server reference', (v) => DIGEST.test(v)],
];

const topicOf = (input: SupportRequest): SupportTopic =>
  Object.hasOwn(SUPPORT_COPY.mail.subject, input.topic) ? input.topic : 'general';

/** One id line of the support email: its label ("Page", "Site", "Reference", …) and its value. */
export interface SupportLine {
  field: keyof SupportRequest;
  label: string;
  value: string;
}

/**
 * The id lines the support email carries, in its order: each field whose value passes its test.
 * The email's body is built from these, and a page that says what the email holds reads them too,
 * so the two cannot disagree.
 */
export function supportLines(input: SupportRequest): SupportLine[] {
  return FIELDS.flatMap(([field, label, accepts]) => {
    const value = input[field];
    return typeof value === 'string' && accepts(value) ? [{ field, label, value }] : [];
  });
}

/** The line after the ids, where the reader starts writing. */
export const supportPrompt = (input: SupportRequest): string =>
  SUPPORT_COPY.mail.prompt[topicOf(input)];

export function supportMailto(input: SupportRequest): string {
  const topic = topicOf(input);
  const lines = supportLines(input).map((l) => `${l.label}: ${l.value}`);
  const body = [...lines, '', SUPPORT_COPY.mail.prompt[topic], ''].join('\r\n');
  const subject = SUPPORT_COPY.mail.subject[topic];
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

const SITE_PAGE =
  /^\/sites\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i;

/** The ids a path names: a site page's site id. */
export function idsInPath(path: string | null): { siteId?: string } {
  const site = path === null ? null : SITE_PAGE.exec(path);
  return site ? { siteId: site[1]! } : {};
}
