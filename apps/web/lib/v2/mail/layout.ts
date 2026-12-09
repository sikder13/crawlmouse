/**
 * The frame every v2 email shares, drawn to D2's design (`v2-emails.html`, handoff `emails.md`): a
 * logo row, one card at most 600 px wide, a footer saying why the message was sent, then the owner's
 * line: the mark, "Nahl Technologies Inc." and links to crawlmouse.com and nahltech.com. Tables and
 * inline styles, because mail clients drop most CSS; the one `<style>` block carries the dark colours
 * (`prefers-color-scheme`, and `[data-ogsc]` for Outlook.com) and the phone padding, keyed on the
 * `em-*` classes the elements carry.
 *
 * `body` is HTML a template built from escaped values (escape.ts, parts.ts); nothing here escapes it.
 * The unsubscribe link, when given, is a URL this code signed (unsubscribe-token.ts), never a crawled
 * one. `textFrame` gives the plain-text part D2's first line and closing addresses.
 */
import { html } from './escape';
import { mailOrigin, mailUrl } from './links';

export interface LayoutInput {
  /** The message's subject, the document's title; plain text. */
  title: string;
  /** The heading at the top of the card, when it says more than the subject; plain text. */
  heading?: string;
  /** The line a client shows beside the subject in the inbox; plain text. */
  preheader?: string;
  /** Escaped HTML of the message's body. */
  body: string;
  /** Why the recipient got this, one plain-text sentence. */
  why: string;
  /** The signed unsubscribe URL, for alert and summary mail only (D7). */
  unsubscribeUrl?: string;
  /** The unsubscribe link's words; "Unsubscribe" when not given. */
  unsubscribeLabel?: string;
}

/** The owner's site, beside ours in every footer. */
export const OWNER_URL = 'https://nahltech.com';
export const OWNER_NAME = 'Nahl Technologies Inc.';
/** The mark: a hosted 64 px PNG (`public/email/`), shown at 32 px in the header and 20 px in the footer. */
export const MARK_PATH = '/email/crawlmouse-mark-64.png';

export const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
export const MONO = "SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace";

/** D2's light colours; the dark ones are in `DARK`, by class. */
export const C = {
  bg: '#eef1f6',
  card: '#ffffff',
  line: '#dfe3ea',
  text: '#0f172a',
  muted: '#475467',
  link: '#1d4ed8',
  brand: '#c2410c',
  box: '#f5f7fa',
} as const;

const DARK: ReadonlyArray<readonly [string, string]> = [
  ['em-bg', 'background:#070c16'],
  ['em-card', 'background:#111a2b;border-color:#24314a'],
  ['em-tx', 'color:#e6edf7'],
  ['em-mut', 'color:#a9b6c9'],
  ['em-box', 'background:#0c1424'],
  ['em-lnk', 'color:#9cc0ff'],
  ['em-bad', 'color:#ff9b91'],
  ['em-ok', 'color:#6ee7a8'],
  ['em-warn', 'color:#fbbf77'],
  ['em-brand', 'color:#ff8a4c'],
  ['em-ln', 'border-color:#24314a'],
];

const darkRules = (prefix: string) =>
  DARK.map(
    ([cls, rules]) =>
      `${prefix} .${cls}{${rules
        .split(';')
        .map((r) => `${r}!important`)
        .join(';')}}`,
  ).join('');

const STYLE = [
  `@media (prefers-color-scheme:dark){${darkRules(':root')}}`,
  darkRules('[data-ogsc]'),
  '@media (max-width:620px){.em-pad{padding:20px 16px!important}.em-col{display:block!important;width:100%!important;padding:0!important}}',
].join('');

const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';

const mark = (size: number, radius: number) =>
  `<img src="${html(mailUrl(MARK_PATH))}" width="${size}" height="${size}" alt="" style="display:block;width:${size}px;height:${size}px;border:0;border-radius:${radius}px">`;

function header(): string {
  return [
    `<tr><td style="padding:0 4px 8px"><a href="${html(mailUrl('/'))}" style="text-decoration:none;display:inline-block;padding:6px 0">`,
    `<table ${TABLE}><tr><td style="padding:0 10px 0 0" valign="middle">${mark(32, 7)}</td>`,
    `<td valign="middle" style="font:700 21px/1 Georgia,'Times New Roman',serif"><span class="em-tx" style="color:${C.text}">crawl</span><span class="em-brand" style="color:${C.brand}">mouse</span></td>`,
    '</tr></table></a></td></tr>',
  ].join('');
}

const FOOT_TEXT = `font:400 12.5px/1.55 ${FONT};color:${C.muted}`;
const FOOT_LINK = `display:inline-block;padding:13px 0;color:${C.muted};text-decoration:underline`;

function footer(input: LayoutInput): string {
  const unsubscribe = input.unsubscribeUrl
    ? ` <a class="em-lnk" href="${html(input.unsubscribeUrl)}" style="color:${C.link};text-decoration:underline">${html(input.unsubscribeLabel ?? 'Unsubscribe')}</a>.`
    : '';
  const site = (url: string, label: string) =>
    `<a class="em-mut" href="${html(url)}" style="${FOOT_LINK}">${html(label)}</a>`;
  return [
    '<tr><td style="padding:16px 4px 0">',
    `<p class="em-mut" style="margin:0 0 8px;${FOOT_TEXT}">${html(input.why)}${unsubscribe}</p>`,
    `<table ${TABLE}><tr><td valign="middle" style="padding:0 8px 0 0">${mark(20, 4)}</td>`,
    `<td valign="middle"><p class="em-mut" style="margin:0;${FOOT_TEXT}">${html(OWNER_NAME)} &#183; ${site(mailUrl('/'), 'crawlmouse.com')} &#183; ${site(OWNER_URL, 'nahltech.com')}</p></td>`,
    '</tr></table></td></tr>',
  ].join('');
}

export function layout(input: LayoutInput): string {
  const preheader = input.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all" aria-hidden="true">${html(input.preheader)}</div>`
    : '';
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">',
    `<title>${html(input.title)}</title><style>${STYLE}</style></head>`,
    `<body style="margin:0;padding:0">${preheader}`,
    `<table ${TABLE} width="100%" class="em-bg" style="background:${C.bg}" bgcolor="${C.bg}"><tr><td align="center" style="padding:24px 12px">`,
    `<table ${TABLE} width="600" style="width:100%;max-width:600px">`,
    header(),
    `<tr><td class="em-card em-pad em-tx" style="background:${C.card};border:1px solid ${C.line};border-radius:8px;padding:28px 32px;font:400 15px/1.55 ${FONT};color:${C.text}" bgcolor="${C.card}">`,
    `<h1 class="em-tx" style="margin:0 0 12px;font:600 22px/1.3 ${FONT};color:${C.text};letter-spacing:0">${html(input.heading ?? input.title)}</h1>`,
    input.body,
    '</td></tr>',
    footer(input),
    '</table></td></tr></table></body></html>',
  ].join('');
}

/**
 * The plain-text part's frame (D2's `.txt` exports): "Crawlmouse" on the first line, the message,
 * then `--` and both addresses.
 */
export function textFrame(text: string): string {
  return [
    'Crawlmouse',
    '',
    text,
    '',
    '--',
    `Crawlmouse: ${mailOrigin()}`,
    `${OWNER_NAME}: ${OWNER_URL}`,
  ].join('\n');
}
