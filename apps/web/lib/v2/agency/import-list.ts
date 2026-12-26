/**
 * A pasted list or a CSV of client sites, read as the domains to import (issue #542). Pure, with no
 * network call: the shape of each address is `hostFromSiteInput`'s, and the engine's guard admits
 * the hosts later, in the route.
 *
 * With a header row that names an address column (`ADDRESS_HEADERS`), each line gives that column's
 * cell and the other columns are left out. Without one, each filled cell is an address, so a list on
 * one line or one address a line both read. What cannot be read as a site address is kept as an
 * entry with no host, for the caller to report.
 */
import { hostFromSiteInput } from '../../auth/site-host';

/** The most domains one import takes. */
export const IMPORT_MAX = 25;

/** The longest text an import takes: 25 addresses, and a CSV's other columns. */
export const IMPORT_TEXT_MAX = 64_000;

/** Where the form posts its JSON, `{domains: string}`. */
export const IMPORT_ENDPOINT = '/api/agency/import';

/** The names of an address column, in the order they are looked for. */
const ADDRESS_HEADERS = [
  'domain',
  'domains',
  'domain name',
  'website',
  'websites',
  'website url',
  'url',
  'urls',
  'site url',
  'site address',
  'client site address',
  'site',
  'sites',
  'host',
  'hostname',
];

export interface ImportEntry {
  /** What the list holds, as the result names it. */
  input: string;
  /** The canonical host, or null when the entry is not a site address. */
  host: string | null;
  /** The list has it earlier too. */
  repeat: boolean;
}

export type ImportPlan =
  | { ok: true; entries: ImportEntry[] }
  | { ok: false; code: 'empty_list' }
  | { ok: false; code: 'too_many_domains'; count: number; over: string };

/** The separator the first line uses most, a comma when it uses none. */
function separatorOf(text: string): string {
  const line = text.split(/\r?\n/).find((l) => l.trim() !== '') ?? '';
  const uses = (s: string) => line.split(s).length;
  return [',', ';', '\t'].reduce((best, s) => (uses(s) > uses(best) ? s : best));
}

/** The text's lines as cells, trimmed; a cell that starts with a quote runs to its closing one. */
function records(text: string): string[][] {
  const separator = separatorOf(text);
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endCell = () => {
    row.push(cell.trim());
    cell = '';
  };
  const endRow = () => {
    endCell();
    if (row.some((c) => c !== '')) out.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (c === separator) endCell();
    else if (c === '\n' || c === '\r') endRow();
    else cell += c;
  }
  endRow();
  return out;
}

/** The entries of `text`, each once: `address` is null for a line whose address cell is empty. */
function addresses(text: string): { input: string; address: string | null }[] {
  const rows = records(text.replace(/^\uFEFF/, ''));
  const [first = [], ...lines] = rows;
  const head = first.map((c) => c.toLowerCase());
  const named = ADDRESS_HEADERS.find((h) => head.includes(h));
  if (named === undefined) {
    return rows.flatMap((r) => r.filter((c) => c !== '').map((c) => ({ input: c, address: c })));
  }
  const column = head.indexOf(named);
  return lines.map((r) => {
    const cell = r[column] ?? '';
    return cell === ''
      ? { input: r.filter((c) => c !== '').join(', '), address: null }
      : { input: cell, address: cell };
  });
}

/**
 * What an import of `text` is: its entries in order, or why the whole list is refused. The limit
 * counts different entries, one that is not an address included, so a list over it is refused before
 * anything is looked up or written.
 */
export function planImport(text: string): ImportPlan {
  const seen = new Set<string>();
  const entries = addresses(text).map(({ input, address }): ImportEntry => {
    const host = address === null ? null : hostFromSiteInput(address);
    const key = host ?? `not an address: ${input.toLowerCase()}`;
    const repeat = seen.has(key);
    seen.add(key);
    return { input, host, repeat };
  });
  if (entries.length === 0) return { ok: false, code: 'empty_list' };
  const different = entries.filter((e) => !e.repeat);
  if (different.length > IMPORT_MAX) {
    return {
      ok: false,
      code: 'too_many_domains',
      count: different.length,
      over: different[IMPORT_MAX]!.input,
    };
  }
  return { ok: true, entries };
}

/** What became of one entry; every one but `added` adds nothing. */
export type ImportOutcome =
  | 'added'
  | 'repeated'
  | 'invalid_host'
  | 'host_refused'
  | 'site_exists'
  | 'upgrade_required'
  | 'adds_capped'
  | 'domain_capped'
  | 'capacity'
  | 'failed';

export interface ImportResult {
  input: string;
  outcome: ImportOutcome;
  /** The outcome in words, for the entry's row. */
  message: string;
}

/** The route's answer to a list it took: one result per entry, in the list's order. */
export interface ImportAnswer {
  added: number;
  results: ImportResult[];
}
