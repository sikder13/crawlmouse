import type { AccessCause, AccessTest, EvidenceClass, Verdict } from '@crawlmouse/types/v2';
import { canonicalizeUrl } from '@crawlmouse/engine/worker';
import type { Clock } from '../clock.js';
import type { FetchOutcome } from '../fetch/fetcher.js';
import { CANARY, CONTROL, CRAWLERS, type Identity } from '../identities.js';
import { oursAllow, tokenAllows } from '../politeness/robots.js';
import { accessTestRow } from '../rows/access-test.js';
import { detached } from '../rows/detached.js';
import { isHtml, mediaTypeOf, NOT_HTML } from '../rows/text.js';
import { isNotRead, type PageReader, type WordCount } from '../reader/read.js';
import * as say from '../verdict/limitations.js';
import type { WitnessName } from '../verdict/limitations.js';
import { BODY_TIEBREAK_BYTES, readResponse, type ResponseReading } from '../verdict/response.js';
import { decide, isRefusal, type Cell, type Observed, type Row } from '../verdict/table.js';
import type { Vantage } from '../vantage.js';
import type { Findings } from './findings.js';
import { politeFetch, type FetchContext, type NotRequested } from './polite-fetch.js';
import { pathOf, type BatchRobots, type SiteBlock } from './site-rules.js';

/**
 * An access batch: for each sampled page, one untagged browser control request, then each testable
 * crawler robots.txt allows, then, if any of them was refused, the tagged Googlebot canary. Pages are
 * taken one at a time and the requests within a page one at a time, all through the site's limiter.
 *
 * When the control is challenged or refused, the crawlers are not requested: what they got would show
 * how the site treats our requests, which the control has already shown.
 *
 * Rows per page: the control's, then one per crawler, then the canary's when it was requested.
 */

export interface AccessPage {
  url: string;
  template_key: string;
}

export interface AccessRun {
  ctx: FetchContext;
  robots: BatchRobots;
  findings: Findings;
  clock: Clock;
  reader: PageReader;
  checkId: string;
  /** Set when robots.txt, or the batch itself, keeps every page from being requested. */
  blocked: SiteBlock | NotRequested | null;
  /** Called after each page, for progress. */
  pageDone: () => void;
  vantage?: Vantage;
}

/**
 * What every crawler's row is on a page the batch did not request (a stopped batch, robots.txt that
 * could not be read): written without the decision table, so named here for the drift test
 * (verdict/engine-mirror.test.ts).
 */
export const NOT_REQUESTED_ROW = {
  verdict: 'not_measured',
  evidence: 'simulated',
  cause: null,
} as const satisfies { verdict: Verdict; evidence: EvidenceClass; cause: AccessCause | null };

/** One identity's request on a page, or why it was not made for a batch-level reason. */
interface Probe {
  identity: Identity;
  fetch: FetchOutcome | null;
  /** The URL of the last request made, whose outcome `fetch` holds; absent when none was. */
  answeredBy?: string;
  observed: Observed;
  reading: ResponseReading | null;
  words: number | null;
  /** What limits the word count, when something does. */
  readNote: string | null;
  /** The response's media type, when it was served. */
  mediaType: string | null;
  /** Set when the request was not made because the batch or the site had stopped. */
  cut: NotRequested | null;
  /** Set when the batch or the site stopped before a redirect of this response was followed. */
  redirectCut: NotRequested | null;
}

type RowMaker = (
  ua: string | null,
  identity: Identity,
  verdict: Verdict,
  evidence: EvidenceClass,
  cause: AccessCause | null,
  limitations: string[],
  fetch: FetchOutcome | null,
  words: number | null,
  witness?: WitnessName | null,
) => AccessTest;

const skipped = (identity: Identity, cut: NotRequested | null = null): Probe => ({
  identity,
  fetch: null,
  observed: 'not_requested',
  reading: null,
  words: null,
  readNote: null,
  mediaType: null,
  cut,
  redirectCut: null,
});

async function probe(run: AccessRun, url: string, identity: Identity): Promise<Probe> {
  // A 429 to a crawler's name is a verdict about that crawler, not a request to slow down: it is not
  // asked again and counts towards no stop. Only the control's 429 waits the site out, slows it, is
  // asked again and counts towards a stop.
  const control = identity.role === 'control';
  const r = await politeFetch(run.ctx, url, identity, {
    offSite: 'stop',
    gate: run.robots.gate(identity),
    retryOn429: control,
    countsTowardStop: control,
  });
  if ('notRequested' in r) {
    run.findings.notRequested(r.notRequested);
    return skipped(identity, r.notRequested);
  }
  if (r.cut) run.findings.notRequested(r.cut);
  const reading = readResponse(r.fetch);
  const counted = reading.class === 'served' ? await wordsOf(run, r.fetch) : NOT_COUNTED;
  // The rows need only the start of the body. A copy, because a slice would hold the whole body.
  const fetch = { ...r.fetch, body: detached(r.fetch.body.slice(0, BODY_TIEBREAK_BYTES)) };
  return {
    identity,
    fetch,
    answeredBy: r.answeredBy,
    observed: reading.class,
    reading,
    words: counted.words,
    readNote: counted.note,
    mediaType: reading.class === 'served' ? mediaTypeOf(r.fetch) : null,
    cut: null,
    redirectCut: r.cut ?? null,
  };
}

const NOT_COUNTED = { words: null, note: null };

/**
 * Words in a served response, read on the reader. When the parse stopped at the nesting limit or the
 * reader gave no answer, the words are uncounted and the row is not measured; the batch goes on.
 */
async function wordsOf(run: AccessRun, f: FetchOutcome): Promise<WordCount> {
  if (!isHtml(f)) return { words: 0, note: NOT_HTML };
  const counted = await run.reader.words(f.body, f.bodyCut).catch(() => null);
  if (counted !== null && !isNotRead(counted)) {
    if (counted.words === null) run.findings.notRead('parse_depth_exceeded');
    return counted;
  }
  const why = counted?.failed ?? 'reader_error';
  run.findings.notRead(why);
  return { words: null, note: say.NOT_READ[why] };
}

/** The verdict the control or the canary carries about its own request. */
function methodVerdict(role: 'control' | 'canary', o: Observed): Verdict {
  if (o === 'served') return 'allowed';
  if (role === 'control') {
    return o === 'challenged' || o === 'refused' ? 'edge_blocks_automation' : 'not_measured';
  }
  const canary: Partial<Record<Observed, Verdict>> = {
    challenged: 'challenged_ua',
    refused: 'refused_unverified',
    gone: 'refused_unverified',
    rate_limited: 'rate_limited',
    payment: 'payment_required',
    redirected_away: 'redirected_away',
  };
  return canary[o] ?? 'not_measured';
}

/** The cause a method request's own row names, from what its response showed. */
function methodCause(p: Probe): AccessCause | null {
  if (p.reading?.cloudflare1020) return 'cloudflare_1020';
  const causes: Partial<Record<Observed, AccessCause>> = {
    challenged: 'automation_challenge',
    rate_limited: 'rate_limit_429',
    payment: 'pay_per_crawl_402',
    redirected_away: 'cross_host_redirect',
  };
  return causes[p.observed] ?? null;
}

/** Limitations every row that shows this request's evidence carries. */
function notesOn(p: Probe): string[] {
  return [
    ...(p.fetch?.error ? [say.requestFailed(p.fetch)] : []),
    ...(p.fetch?.redirectStop ? [say.redirectStopped(p.fetch.redirectStop, p.redirectCut)] : []),
    ...(p.reading?.challenge ? [say.challengedBy(p.reading.challenge)] : []),
    ...(p.readNote ? [p.readNote] : []),
  ];
}

/** A value the table's row order guarantees; throwing names the broken guarantee instead of shipping a bad row. */
function guaranteed<T>(v: T | null, what: string): T {
  if (v === null) throw new Error(`access batch: ${what}`);
  return v;
}

export async function runAccess(
  run: AccessRun,
  pages: readonly AccessPage[],
): Promise<{ rows: AccessTest[]; complete: number }> {
  const rows: AccessTest[] = [];
  let complete = 0;
  for (const page of pages) {
    const pageRows = await accessPage(run, page);
    rows.push(...pageRows);
    // Complete: every tested crawler got a measured verdict on the page.
    if (pageRows.every((r) => r.ua === null || r.verdict !== 'not_measured')) complete++;
    run.pageDone();
  }
  return { rows, complete };
}

async function accessPage(run: AccessRun, page: AccessPage): Promise<AccessTest[]> {
  const row: RowMaker = (
    ua,
    identity,
    verdict,
    evidence,
    cause,
    limitations,
    fetch,
    words,
    witness,
  ) =>
    accessTestRow({
      checkId: run.checkId,
      // Keyed on the canonical spelling the crawl's rows use (F-252); asked as given.
      pageUrl: canonicalizeUrl(page.url),
      templateKey: page.template_key,
      ua,
      verdict,
      evidence,
      cause,
      limitations,
      fetch,
      identity,
      testedAt: fetch?.startedAt ?? run.clock.now(),
      words,
      witness: witness ?? null,
      vantage: run.vantage,
    });
  const { verdict: nv, evidence: ne, cause: nc } = NOT_REQUESTED_ROW;
  const notMeasured = (why: string) =>
    CRAWLERS.map((c) => row(c.token, c, nv, ne, nc, [why], null, null));

  const blocked = run.blocked;
  if (blocked && 'reason' in blocked) return notMeasured(say.notRequested(blocked));
  if (blocked) return siteBlockedRows(blocked, row);

  const rules = await run.robots.forUrl(page.url);
  if ('reason' in rules) return notMeasured(say.notRequested(rules));
  const robotsFetch = rules.reading.fetch;
  const parsed = rules.reading.state === 'rules' ? rules.reading.rules : null;
  const path = pathOf(page.url);
  const oursAllowed = oursAllow(parsed, path);

  const control = oursAllowed ? await probe(run, page.url, CONTROL) : skipped(CONTROL);
  if (control.fetch)
    run.ctx.sites.recordPage(
      run.ctx.sites.keyOf(control.answeredBy ?? page.url),
      'tests',
      control.observed === 'challenged',
    );

  const crawlers: Probe[] = [];
  for (const identity of CRAWLERS) {
    const mayRequest =
      oursAllowed &&
      control.observed === 'served' &&
      tokenAllows(parsed, identity.robotsToken!, path);
    crawlers.push(mayRequest ? await probe(run, page.url, identity) : skipped(identity));
  }

  let canary = skipped(CANARY);
  // What the canary got, in words, when its outcome alone would mislead: not sent, or a redirect.
  let canaryNote: string | null = null;
  if (crawlers.some((c) => isRefusal(c.observed))) {
    if (tokenAllows(parsed, CANARY.robotsToken!, path)) {
      canary = await probe(run, page.url, CANARY);
      if (canary.cut) canaryNote = `was not requested, because ${say.stoppedBecause(canary.cut)}`;
      else if (canary.fetch?.redirectStop) canaryNote = `ended on a redirect that was not followed`;
    } else {
      canaryNote = 'was not requested, because robots.txt disallows Googlebot on this path';
    }
  }

  const rows: AccessTest[] = [];
  if (control.fetch) {
    rows.push(
      row(
        null,
        CONTROL,
        methodVerdict('control', control.observed),
        'simulated',
        methodCause(control),
        [say.CONTROL_REQUEST, ...notesOn(control)],
        control.fetch,
        control.words,
      ),
    );
  }

  const served = crawlers.filter((c) => c.observed === 'served').map((c) => c.identity.token!);
  const sameType = (c: Probe): boolean => c.mediaType !== null && c.mediaType === control.mediaType;
  // The witness for a crawler's refusal: the first other identity served, in request order (the
  // registry's, then the canary, which is sent last). The browser control is never one.
  const witnessFor = (c: Probe): WitnessName | null => {
    const other = served.find((t) => t !== c.identity.token);
    if (other !== undefined) return { role: 'crawler', ua: other };
    return canary.observed === 'served' ? { role: 'canary', ua: CANARY.token! } : null;
  };
  // Requests go in registry order, the canary last. A limit on requests per address serves the first
  // and refuses the rest, which looks like a user-agent rule when every witness came before.
  const servedOnlyBefore = (c: Probe): boolean => {
    if (canary.observed === 'served') return false;
    const at = CRAWLERS.indexOf(c.identity);
    return !crawlers.some((o, i) => i > at && o.observed === 'served');
  };
  for (const c of crawlers) {
    const witness = witnessFor(c);
    const cell: Cell = {
      robots: 'readable',
      crawlerAllowed: tokenAllows(parsed, c.identity.robotsToken!, path),
      oursAllowed,
      control: control.observed,
      crawler: c.observed,
      witnessed: witness !== null,
      words: c.words,
      controlWords: control.words,
      sameType: sameType(c),
    };
    const decided = decide(cell);
    const { fetch, words, limitations } = evidenceFor(decided, c, witness);
    rows.push(
      row(
        c.identity.token,
        c.identity,
        decided.verdict,
        decided.evidence,
        decided.cause.of({ control: control.reading, crawler: c.reading }),
        limitations,
        fetch,
        words,
        decided.id === 'refused_witnessed' ? witness : null,
      ),
    );
  }

  if (canary.fetch) {
    rows.push(
      row(
        null,
        CANARY,
        methodVerdict('canary', canary.observed),
        'simulated',
        methodCause(canary),
        [say.CANARY_REQUEST, ...notesOn(canary)],
        canary.fetch,
        canary.words,
      ),
    );
  }
  return rows;

  /** Which request a crawler's row shows as its evidence, and what that evidence cannot show. */
  function evidenceFor(
    decided: Row,
    c: Probe,
    witness: WitnessName | null,
  ): { fetch: FetchOutcome | null; words: number | null; limitations: string[] } {
    // What limits the control's word count, on the rows whose verdict compares a count with it.
    const controlCountNote = control.readNote ? [say.aboutControl(control.readNote)] : [];
    switch (decided.id) {
      case 'disallowed':
        return { fetch: robotsFetch, words: null, limitations: [say.ROBOTS_DISALLOWS_CRAWLER] };
      case 'ours_disallowed':
        return { fetch: robotsFetch, words: null, limitations: [say.ROBOTS_DISALLOWS_US] };
      case 'control_not_requested':
        return {
          fetch: null,
          words: null,
          limitations: [
            say.notRequested(guaranteed(control.cut, 'control skipped without a reason')),
          ],
        };
      case 'control_blocked':
        return {
          fetch: control.fetch,
          words: control.words,
          limitations: [say.controlBlocked(control.observed), ...notesOn(control)],
        };
      case 'control_unusable':
        return {
          fetch: control.fetch,
          words: control.words,
          limitations: [
            say.controlUnusable(control.observed, control.fetch?.redirectStop != null),
            ...notesOn(control),
          ],
        };
      case 'crawler_not_requested':
        return {
          fetch: null,
          words: null,
          limitations: [say.notRequested(guaranteed(c.cut, 'crawler skipped without a reason'))],
        };
      case 'served_uncounted':
        return {
          fetch: c.fetch,
          words: c.words,
          limitations: [
            say.TAGGED_REQUEST,
            say.uncounted(c.words, control.words, sameType(c)),
            ...notesOn(c),
            ...notesOn(control).map(say.aboutControl),
          ],
        };
      case 'served_thin':
        return {
          fetch: c.fetch,
          words: c.words,
          limitations: [
            say.TAGGED_REQUEST,
            say.thin(c.words!, control.words!),
            ...notesOn(c),
            ...controlCountNote,
          ],
        };
      case 'served':
        // Not thin, against the control's count.
        return {
          fetch: c.fetch,
          words: c.words,
          limitations: [say.TAGGED_REQUEST, ...notesOn(c), ...controlCountNote],
        };
      case 'refused_witnessed':
      case 'refused': {
        const decidedWitness = decided.id === 'refused_witnessed' ? witness : null;
        const caveats = say.witnessCaveats(
          decidedWitness,
          servedOnlyBefore(c),
          decidedWitness?.role === 'crawler'
            ? (CRAWLERS.find((x) => x.token === decidedWitness.ua)?.bareTokenOf ?? null)
            : null,
        );
        return {
          fetch: c.fetch,
          words: c.words,
          limitations: [
            say.TAGGED_REQUEST,
            say.witnessReading(
              decidedWitness,
              canary.observed,
              canaryNote,
              served.filter((t) => t !== c.identity.token),
              caveats.length > 0,
            ),
            ...caveats,
            ...notesOn(c),
          ],
        };
      }
      default:
        return { fetch: c.fetch, words: c.words, limitations: [say.TAGGED_REQUEST, ...notesOn(c)] };
    }
  }
}

/** Every crawler's row on a page of a batch that robots.txt keeps from fetching any page. */
function siteBlockedRows(blocked: SiteBlock, row: RowMaker): AccessTest[] {
  const decided = decide({
    robots: 'blocks_site',
    crawlerAllowed: true,
    oursAllowed: true,
    control: 'not_requested',
    crawler: 'not_requested',
    witnessed: false,
    words: null,
    controlWords: null,
    sameType: false,
  });
  const limitation = say.siteBlocked(blocked);
  return CRAWLERS.map((c) =>
    row(
      c.token,
      c,
      decided.verdict,
      decided.evidence,
      null,
      [limitation],
      blocked.rules.reading.fetch,
      null,
    ),
  );
}
