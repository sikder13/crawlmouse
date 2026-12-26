import { describe, expect, it } from 'vitest';
import { INITIAL_STATE, reduce, stateAt, type CrawlState } from '../progress';
import { recording } from '../recordings';
import { SITEMAP_URL_CAP } from '../sitemap-cap';
import { KEY_WORDS, runClock, runEarly, runKey, runSteps, runTick, runWords } from './running';

/**
 * The words of the running check, pinned to what the approved file (Running 3, note 031) shows.
 * The file plays the product's own bad-site and challenged-site recordings, so at a moment where
 * both have applied the same events the words must agree: the file's text was read off it at each
 * of its review states (d2/research/v2-running-3.html, captured 9 Dec 2026), not written here.
 */

const HOST = 'example-outfitter.com';
const bad = recording('bad-site').events;
const at = (t: number) => stateAt(bad, t);
const events = (...es: Parameters<typeof reduce>[1][]) => es.reduce(reduce, INITIAL_STATE);
const key = (s: CrawlState) => runKey(s).map((k) => KEY_WORDS[k]);
const strip = (s: CrawlState) => runSteps(s).map((x) => `${x.state}:${x.label}`);

describe('the first finding of a running check (S-513)', () => {
  const read = (path: string, links: number, status = 200, at_ms = 1) =>
    ({
      type: 'page_fetched',
      at_ms,
      url: `https://shop.example${path}`,
      identity: 'browser',
      purpose: 'crawl',
      status,
      ms: 5,
      links,
    }) as const;
  const fix = (n: number, title: string) =>
    ({
      type: 'finding',
      at_ms: 10 + n,
      fingerprint: `0f1e00000000000${n}`,
      title,
      section: 'structure',
      affected_pages: 1,
    }) as const;

  it('is nothing before a page is read: no placeholder', () => {
    expect(runEarly(INITIAL_STATE)).toBeNull();
    expect(
      runEarly(events({ type: 'stage', at_ms: 0, phase: 'robots_and_sitemap', state: 'now' })),
    ).toBeNull();
  });

  it('is what the first page read answered, until a fix is found', () => {
    const text = (...es: Parameters<typeof events>) => runEarly(events(...es))?.text;
    expect(runEarly(events(read('', 1204), read('/a', 7)))).toEqual({
      label: 'Found so far',
      text: 'The homepage has 1,204 internal links in its HTML.',
      more: null,
    });
    expect(text(read('', 1))).toBe('The homepage has 1 internal link in its HTML.');
    expect(text(read('', 0))).toBe('The homepage has no internal links in its HTML.');
    expect(text(read('/a?b=1', 2))).toBe('/a?b=1 has 2 internal links in its HTML.');
    expect(text(read('', 3, 503))).toBe('The homepage answered with an error (503).');
  });

  it('is the first fix the stream sent, which later ones do not replace, with their count', () => {
    const one = events(read('', 3), fix(1, 'Correct the canonical of A'));
    expect(runEarly(one)).toEqual({
      label: 'First fix found',
      text: 'Correct the canonical of A',
      more: null,
    });
    const three = [fix(2, 'B'), fix(3, 'C')].reduce(reduce, one);
    expect(runEarly(three)).toMatchObject({
      text: 'Correct the canonical of A',
      more: 'and 2 more so far',
    });
  });

  it('gives way to the result once the check has ended', () => {
    const found = events(read('', 3), fix(1, 'A'));
    expect(runEarly(reduce(found, { type: 'ended', at_ms: 20, status: 'failed' }))).toBeNull();
    expect(runEarly(at(Number.MAX_SAFE_INTEGER))).toBeNull();
  });
});

describe('a big audit waiting in line (issue #575)', () => {
  it('says its place, how many run at once, that it starts by itself, and how long each takes', () => {
    expect(runWords(INITIAL_STATE, HOST, 'audit', 2)).toEqual({
      eyebrow: 'In line',
      heading: 'example-outfitter.com has not started yet.',
      line: 'Number 2 in line. At most four large audits run at once, and this one starts by itself when its turn comes. Large audits usually take 20 to 60 minutes each.',
      slow: null,
    });
  });

  it('says nothing of a line without a place, once a step has started, or once it has ended', () => {
    expect(runWords(INITIAL_STATE, HOST, 'audit').eyebrow).toBe('Starting');
    const started = events({
      type: 'stage',
      at_ms: 0,
      phase: 'robots_and_sitemap',
      state: 'now',
    });
    expect(runWords(started, HOST, 'audit', 1)).toEqual(runWords(started, HOST, 'audit'));
    const ended = events({ type: 'ended', at_ms: 5, status: 'failed' });
    expect(runWords(ended, HOST, 'audit', 1)).toEqual(runWords(ended, HOST, 'audit'));
  });
});

describe('the running check, as the file words each moment of the bad-site recording', () => {
  it('0:47, mid-crawl (the file’s "Crawling, mid")', () => {
    const s = at(47_000);
    expect(runWords(s, HOST, 'audit')).toEqual({
      eyebrow: 'Step 3 of 6 · Every page',
      heading: 'Checking example-outfitter.com',
      line: 'Following every internal link from the homepage.',
      slow: null,
    });
    expect([s.pages_crawled, s.links_found, runClock(s.elapsed_ms)]).toEqual([128, 412, '0:47']);
    expect(runTick(s)).toEqual({ path: '/collections/packs', meta: '200 · 125 ms · 38 links' });
    expect(key(s)).toEqual([
      'page read',
      'found, not read yet',
      'first link found to a page',
      'no link to it found yet',
    ]);
    expect(strip(s)).toEqual([
      'done:robots.txt and sitemap',
      'done:Homepage',
      'now:Every page',
      'next:AI crawler tests',
      'next:Text without JavaScript',
      'next:Grades',
    ]);
  });

  it('the later steps, each with its own line', () => {
    expect(runWords(at(98_000), HOST, 'audit')).toMatchObject({
      eyebrow: 'Step 4 of 6 · AI crawler tests',
      line: 'Asking for a sample of these pages as each AI crawler. Their answers are in the result.',
    });
    expect(runWords(at(118_000), HOST, 'audit')).toMatchObject({
      eyebrow: 'Step 5 of 6 · Text without JavaScript',
      line: 'Measuring how much text arrives without JavaScript.',
    });
    expect(runWords(at(129_000), HOST, 'audit')).toMatchObject({
      eyebrow: 'Step 6 of 6 · Grades',
      line: 'Working out the two grades.',
    });
    expect(runTick(at(118_000))).toEqual({
      path: '/collections/mesa-knifes',
      meta: '200 · 324 ms · 27 links',
    });
    expect(key(at(118_000))).toEqual([
      'page read',
      'first link found to a page',
      'a link only JavaScript makes',
      'no link to it found yet',
    ]);
  });

  it('finished: the heading says in how long, every step is done, and nothing is "just read"', () => {
    const s = at(Number.MAX_SAFE_INTEGER);
    expect(runWords(s, HOST, 'audit')).toEqual({
      eyebrow: 'Finished',
      heading: 'The audit of example-outfitter.com finished in 2:11.',
      line: 'The result is ready.',
      slow: null,
    });
    expect([s.pages_crawled, s.links_found]).toEqual([214, 779]);
    expect(runTick(s)).toBeNull();
    expect(runSteps(s).every((x) => x.state === 'done')).toBe(true);
  });

  it('a signed-in site’s check is a "check", a visitor’s is an "audit"', () => {
    const s = at(Number.MAX_SAFE_INTEGER);
    expect(runWords(s, HOST, 'check').heading).toBe(
      'The check of example-outfitter.com finished in 2:11.',
    );
  });
});

describe('the running check, on states the recordings do not reach', () => {
  const started = events(
    { type: 'stage', at_ms: 0, phase: 'robots_and_sitemap', state: 'now' },
    { type: 'stage', at_ms: 4000, phase: 'robots_and_sitemap', state: 'done' },
    { type: 'discovered', at_ms: 4000, robots_txt: 'found', sitemap_urls: 214 },
    { type: 'stage', at_ms: 4000, phase: 'homepage', state: 'now' },
  );

  it('before any step: "Starting", and the first step’s line', () => {
    expect(runWords(INITIAL_STATE, HOST, 'audit')).toEqual({
      eyebrow: 'Starting',
      heading: 'Checking example-outfitter.com',
      line: 'Reading robots.txt and the sitemap.',
      slow: null,
    });
    expect(key(INITIAL_STATE)).toEqual([]);
    expect(runTick(INITIAL_STATE)).toBeNull();
  });

  it('the homepage step adds what discovery found (the file’s "Homepage" state)', () => {
    expect(runWords(started, HOST, 'audit').line).toBe(
      'Fetching the homepage as a browser. robots.txt found, 214 URLs in the sitemap.',
    );
  });

  it('at the sitemap cap, the count is what discovery read, not the sitemap’s size', () => {
    const capped = events(
      { type: 'stage', at_ms: 0, phase: 'robots_and_sitemap', state: 'now' },
      { type: 'discovered', at_ms: 3000, robots_txt: 'not_found', sitemap_urls: SITEMAP_URL_CAP },
    );
    const { line } = runWords(capped, HOST, 'audit');
    expect(line).toBe(
      'No robots.txt, 5,000 sitemap addresses read, as many as an audit reads from a sitemap.',
    );
    // Issue #565: the sitemap's limit is not the crawl's, and the line is in plain words.
    const step2 = runWords(
      reduce(
        reduce(capped, {
          type: 'stage',
          at_ms: 4000,
          phase: 'robots_and_sitemap',
          state: 'done',
        }),
        { type: 'stage', at_ms: 4000, phase: 'homepage', state: 'now' },
      ),
      HOST,
      'audit',
    );
    expect(step2.eyebrow).toBe('Step 2 of 6 · Homepage');
    expect(step2.line).toBe(`Fetching the homepage as a browser. ${line}`);
    expect(step2.line).not.toMatch(/obeyed|the most an audit reads/);
  });

  it('in line: how long it has waited, what discovery found, and no place in a line', () => {
    const s = {
      ...reduce(started, { type: 'waiting', at_ms: 10_000, since_ms: 10_000 }),
      elapsed_ms: 22_000,
    };
    expect(runWords(s, HOST, 'audit')).toEqual({
      eyebrow: 'In line',
      heading: 'example-outfitter.com starts in a moment.',
      line: 'Waiting for a free crawler: 0:12 so far. robots.txt found, 214 URLs in the sitemap.',
      slow: null,
    });
    // In line before discovery: the wait alone.
    const early = {
      ...reduce(INITIAL_STATE, { type: 'waiting', at_ms: 1000, since_ms: 1000 }),
      elapsed_ms: 6000,
    };
    expect(runWords(early, HOST, 'audit').line).toBe('Waiting for a free crawler: 0:05 so far.');
  });

  it('slow: once no page has come back for ten seconds, and not before (the file’s "slow", 0:21)', () => {
    const s = at(47_000);
    const last = s.fetches.filter((f) => f.purpose === 'crawl').at(-1)!.at_ms;
    expect(runWords({ ...s, elapsed_ms: last + 9_999 }, HOST, 'audit').slow).toBeNull();
    expect(runWords({ ...s, elapsed_ms: last + 10_000 }, HOST, 'audit').slow).toMatch(
      /^No page has come back for 0:10\./,
    );
    expect(runWords({ ...s, elapsed_ms: 68_000 }, HOST, 'audit').slow).toBe(
      'No page has come back for 0:21. A slow site makes the audit take longer; if it stops answering, the audit stops and says so.',
    );
  });

  it('partly and stopped: what became of it, and that the map is every page read', () => {
    const partly = stateAt(recording('challenged-site').events, Number.MAX_SAFE_INTEGER);
    expect(runWords(partly, 'granitepeak.example', 'audit')).toEqual({
      eyebrow: 'Finished, partly',
      // No cause: the stream holds none, and a page cap or a spent time budget ends a check so too.
      heading: 'The audit of granitepeak.example finished, partly, in 3:34.',
      line: 'The map shows every page we read.',
      slow: null,
    });
    const stopped = reduce(at(24_000), { type: 'ended', at_ms: 24_000, status: 'failed' });
    expect(runWords(stopped, HOST, 'audit')).toEqual({
      eyebrow: 'Stopped',
      heading: 'The audit of example-outfitter.com stopped before it could finish.',
      line: 'The map shows every page we read.',
      slow: null,
    });
    // A check that stopped did not do the steps it never reached.
    expect(runSteps(stopped).map((x) => x.state)).toEqual(runSteps(at(24_000)).map((x) => x.state));
  });

  it('names an error on the key only when a page read answered with one', () => {
    const s = events(
      { type: 'stage', at_ms: 0, phase: 'robots_and_sitemap', state: 'now' },
      { type: 'stage', at_ms: 1000, phase: 'robots_and_sitemap', state: 'done' },
      { type: 'stage', at_ms: 1000, phase: 'homepage', state: 'now' },
      {
        type: 'page_fetched',
        at_ms: 1500,
        url: 'https://example.test/',
        identity: 'browser',
        purpose: 'crawl',
        status: 200,
        ms: 90,
        links: 1,
      },
      {
        type: 'page_linked',
        at_ms: 1500,
        url: 'https://example.test/gone',
        from: 'https://example.test/',
        via: 'link',
      },
    );
    expect(key(s)).not.toContain('answered with an error');
    const gone = reduce(s, {
      type: 'page_fetched',
      at_ms: 2000,
      url: 'https://example.test/gone',
      identity: 'browser',
      purpose: 'crawl',
      status: 404,
      ms: 40,
      links: 0,
    });
    expect(key(gone)).toContain('answered with an error');
    expect(runTick(gone)).toEqual({ path: '/gone', meta: '404 · 40 ms · 0 links' });
  });
});
