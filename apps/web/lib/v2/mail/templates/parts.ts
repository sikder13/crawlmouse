/**
 * The pieces the templates build their HTML from. Every text argument is escaped here; every href is
 * a URL from `../links.ts`, which builds them from our origin, our paths and values of a known shape.
 */
import { html, oneLine } from '../escape';
import { C, FONT, MONO } from '../layout';

/** Longest host a message shows: longer than any real one (253), shorter than a hostile one. */
export const HOST_MAX = 100;

/** A host as one line of text, bounded. Shown as text only, never as a link. */
export const hostText = (host: string): string => oneLine(host, HOST_MAX);

/** Longest account or agency name a message shows. */
export const ACCOUNT_NAME_MAX = 80;

/**
 * What a mail client may turn into a link when it meets it in plain text. The rule refuses more
 * than clients link, and says so: `@`, `:`, `/` and `\\` anywhere (an address, a scheme, a path); a
 * dot, or one of the three dots a host name's are folded from (U+FF0E, U+3002, U+FF61), with a
 * character straight after it (`example.com`, `1.2.3.4`, and also "Node.js"); an
 * invisible format character, which can split a host a filter would see; and seven digits or more,
 * with or without separators (a telephone number).
 */
const LINKABLE = /[@:/\\]|[.\uFF0E\u3002\uFF61](?=\S)|\p{Cf}|(?:\d[\s().+-]*){7,}/u;

/**
 * An account's name, which its owner typed, as one bounded line; null when it has none, and null
 * when it holds text of a shape a mail client may link (`LINKABLE`): the name goes to an address
 * its owner chose, so a message shows it only as a name. A template then writes what it writes for
 * an account with no name. An ordinary name with a dot inside a word is not shown either.
 */
export function accountNameText(name: string | null): string | null {
  const line = oneLine(name ?? '', ACCOUNT_NAME_MAX);
  return line === '' || LINKABLE.test(line) ? null : line;
}

const P = `margin:0 0 12px;font:400 15px/1.55 ${FONT};color:${C.text}`;
const SMALL = `margin:0 0 12px;font:400 13.5px/1.55 ${FONT};color:${C.muted}`;
const A = `color:${C.link};text-decoration:underline`;

/** One paragraph of plain text. */
export const para = (text: string): string => `<p class="em-tx" style="${P}">${html(text)}</p>`;

/** A paragraph that is one link: `url` from links.ts, `label` plain text. */
export const linkPara = (url: string, label: string): string =>
  `<p class="em-tx" style="${P}"><a class="em-lnk" href="${html(url)}" style="${A}">${html(label)}</a></p>`;

/** Preformatted text, kept as written: a packet's lines. */
export const pre = (text: string): string =>
  `<pre class="em-box em-tx" style="margin:0 0 12px;padding:12px 14px;background:${C.box};border-radius:6px;white-space:pre-wrap;word-break:break-word;font:13px/1.5 ${MONO};color:${C.text}">${html(text)}</pre>`;

/** A quieter closing line. */
export const small = (text: string): string =>
  `<p class="em-mut" style="${SMALL}">${html(text)}</p>`;

/** A quieter closing line that is one link: `url` from links.ts, `label` plain text. */
export const smallLink = (url: string, label: string): string =>
  `<p class="em-mut" style="${SMALL}"><a class="em-lnk" href="${html(url)}" style="${A}">${html(label)}</a></p>`;

/**
 * The message's one action (D2): an orange table button, dark text on #f26a2e, that a client which
 * drops styles still shows as a link. `url` from links.ts, `label` plain text.
 */
export const button = (url: string, label: string): string =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0 16px"><tr><td style="border-radius:6px;background:#f26a2e" bgcolor="#f26a2e"><a href="${html(url)}" style="display:inline-block;padding:13px 22px;font:600 16px/1.2 ${FONT};color:#111827;text-decoration:none;border-radius:6px">${html(label)}</a></td></tr></table>`;

const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';

/** A section heading inside a message's body (the title is the layout's `h1`). Plain text. */
export const subheading = (text: string): string =>
  `<h2 class="em-tx" style="margin:20px 0 8px;font:600 16px/1.35 ${FONT};color:${C.text}">${html(text)}</h2>`;

/**
 * A data table with a header row, so a screen reader reads each cell with its column. Each cell is
 * plain text; a hairline under each row, no shading.
 */
export const dataTable = (
  columns: readonly string[],
  rows: readonly (readonly string[])[],
): string => {
  const th = columns
    .map(
      (c) =>
        `<th scope="col" class="em-mut em-ln" style="text-align:left;padding:6px 8px 6px 0;border-bottom:1px solid ${C.line};font:600 12.5px/1.4 ${FONT};color:${C.muted}">${html(c)}</th>`,
    )
    .join('');
  const tr = rows
    .map(
      (r) =>
        `<tr>${r
          .map(
            (cell) =>
              `<td class="em-tx em-ln" style="padding:6px 8px 6px 0;border-bottom:1px solid ${C.line};font:400 13.5px/1.45 ${FONT};color:${C.text};word-break:break-word">${html(cell)}</td>`,
          )
          .join('')}</tr>`,
    )
    .join('');
  return `<table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 12px;border-collapse:collapse"><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table>`;
};
/** D2's red for a problem's mark (al_problem.html); dark mode takes `em-bad` from layout.ts. */
const BAD = '#b42318';

/**
 * The GRADES box (D2, al_problem.html): a muted uppercase label over one line, on the box colour.
 * Both arguments are plain text.
 */
export const gradesBox = (label: string, line: string): string =>
  `<table ${TABLE} width="100%" style="margin:0 0 12px"><tr><td class="em-box em-ln" style="background:${C.box};border:1px solid ${C.line};border-radius:8px;padding:14px 16px"><p class="em-mut" style="margin:0 0 4px;font:600 12px/1.3 ${FONT};letter-spacing:.04em;text-transform:uppercase;color:${C.muted}">${html(label)}</p><p class="em-tx" style="margin:0;font:400 14px/1.55 ${FONT};color:${C.text}">${html(line)}</p></td></tr></table>`;

/** One row of a list of changes. Text fields are plain text; `link.href` is a URL from links.ts. */
export interface ItemRow {
  /** A problem is marked ✕ in red; any other row • in muted. */
  problem: boolean;
  label: string;
  line: string;
  detail: string;
  note?: string | null;
  link?: { href: string; label: string } | null;
}

/**
 * D2's list of changes (al_problem.html, wk_changes.html): per row a mark and label, the line in
 * bold, the detail muted, then any note and link; a rule above each row.
 */
export const itemRows = (rows: readonly ItemRow[]): string =>
  `<table ${TABLE} width="100%" style="margin:4px 0 8px">${rows
    .map((r) => {
      const mark = r.problem
        ? `<p class="em-bad" style="margin:0 0 2px;font:600 13px/1.3 ${FONT};color:${BAD}">✕ ${html(r.label)}</p>`
        : `<p class="em-mut" style="margin:0 0 2px;font:600 13px/1.3 ${FONT};color:${C.muted}">• ${html(r.label)}</p>`;
      const note = r.note
        ? `<p class="em-tx" style="margin:0;font:400 13.5px/1.55 ${FONT};color:${C.text}">${html(r.note)}</p>`
        : '';
      const link = r.link
        ? `<p class="em-tx" style="margin:0;font:400 14px/1.55 ${FONT};color:${C.text}"><a class="em-lnk" href="${html(r.link.href)}" style="display:inline-block;padding:13px 0;color:${C.link};text-decoration:underline">${html(r.link.label)}</a></p>`
        : '';
      return `<tr><td class="em-ln" style="padding:10px 0;border-top:1px solid ${C.line}">${mark}<p class="em-tx" style="margin:0;font:600 15px/1.45 ${FONT};color:${C.text}">${html(r.line)}</p><p class="em-mut" style="margin:0;font:400 13.5px/1.55 ${FONT};color:${C.muted}">${html(r.detail)}</p>${note}${link}</td></tr>`;
    })
    .join('')}</table>`;
