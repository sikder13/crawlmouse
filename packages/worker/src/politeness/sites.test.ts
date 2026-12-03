import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { systemClock } from '../clock.js';
import { MAX_BACKOFF_GAP_MS, STOP_AFTER_429S, STOP_COOLDOWN_MS, Sites } from './sites.js';

beforeEach(() => vi.useFakeTimers({ now: 5_000_000 }));
afterEach(() => vi.useRealTimers());

describe('Sites: stop rules', () => {
  it('stops a site on its STOP_AFTER_429S-th 429 in a row, not the one before', () => {
    const sites = new Sites(systemClock);
    for (let i = 1; i < STOP_AFTER_429S; i++) sites.record429('example.com', 'crawl');
    expect(sites.stopOf('example.com', 'crawl')).toBeNull();
    sites.record429('example.com', 'crawl');
    expect(sites.stopOf('example.com', 'crawl')).toMatchObject({ reason: 'three_429_responses' });
  });

  it('ends the run of 429s on any other answer', () => {
    const sites = new Sites(systemClock);
    for (let i = 1; i < STOP_AFTER_429S; i++) sites.record429('example.com', 'crawl');
    sites.recordAnswer('example.com', 'crawl');
    for (let i = 1; i < STOP_AFTER_429S; i++) sites.record429('example.com', 'crawl');
    expect(sites.stopOf('example.com', 'crawl')).toBeNull();
  });

  it('slows the site on each 429, to at most MAX_BACKOFF_GAP_MS, and keeps it slowed', () => {
    const sites = new Sites(systemClock);
    const gaps = [];
    for (let i = 1; i < STOP_AFTER_429S; i++) {
      sites.record429('example.com', 'crawl');
      gaps.push(sites.limiter('example.com').gapMs());
    }
    expect(gaps).toEqual([1_000, 2_000, 4_000, 8_000, 8_000].slice(0, STOP_AFTER_429S - 1));
    expect(Math.max(...gaps)).toBe(MAX_BACKOFF_GAP_MS);
    sites.recordAnswer('example.com', 'crawl');
    expect(sites.limiter('example.com').gapMs()).toBe(MAX_BACKOFF_GAP_MS);
  });

  it('stops on four consecutive challenged pages, and a served page resets the run', () => {
    const sites = new Sites(systemClock);
    for (const challenged of [true, true, true, false, true, true, true]) {
      sites.recordPage('example.com', 'crawl', challenged);
    }
    expect(sites.stopOf('example.com', 'crawl')).toBeNull();
    sites.recordPage('example.com', 'crawl', true);
    expect(sites.stopOf('example.com', 'crawl')).toMatchObject({
      reason: 'four_consecutive_challenged_pages',
    });
  });

  it('keeps sites apart: a stop on one does not touch another', () => {
    const sites = new Sites(systemClock);
    for (let i = 0; i < STOP_AFTER_429S; i++) sites.record429('a.example', 'crawl');
    expect(sites.stopOf('b.example', 'crawl')).toBeNull();
  });

  it('lifts a stop after the cooldown and starts the counts again', () => {
    const sites = new Sites(systemClock);
    for (let i = 0; i < STOP_AFTER_429S; i++) sites.record429('example.com', 'crawl');
    vi.advanceTimersByTime(STOP_COOLDOWN_MS - 1);
    expect(sites.stopOf('example.com', 'crawl')).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(sites.stopOf('example.com', 'crawl')).toBeNull();
    sites.record429('example.com', 'crawl');
    expect(sites.stopOf('example.com', 'crawl')).toBeNull();
  });
});

describe('Sites: memory', () => {
  it('forgets an idle site, but never a stopped one', () => {
    const sites = new Sites(systemClock);
    sites.limiter('idle.example');
    for (let i = 0; i < STOP_AFTER_429S; i++) sites.record429('stopped.example', 'crawl');
    vi.advanceTimersByTime(61_000);
    sites.sweep(null);
    expect(Object.keys(sites.requestsPerSite())).toEqual(['stopped.example']);
  });

  it('holds a site with a long gap until that gap has passed, so pacing survives forgetting', () => {
    const sites = new Sites(systemClock);
    sites.limiter('slow.example').raiseGapMs(90_000);
    vi.advanceTimersByTime(61_000);
    sites.sweep(null);
    expect(Object.keys(sites.requestsPerSite())).toEqual(['slow.example']);
    vi.advanceTimersByTime(29_000);
    sites.sweep(null);
    expect(Object.keys(sites.requestsPerSite())).toEqual([]);
  });

  it('holds a site a running batch has used, however idle, and forgets it once that batch is over', () => {
    const sites = new Sites(systemClock);
    const batchStart = Date.now();
    sites.limiter('read.example').raiseGapMs(5_000);
    vi.advanceTimersByTime(61_000);
    sites.sweep(batchStart);
    expect(sites.limiter('read.example').gapMs()).toBe(5_000);
    vi.advanceTimersByTime(61_000);
    sites.sweep(null);
    expect(Object.keys(sites.requestsPerSite())).toEqual([]);
  });

  it('holds a site a second batch uses again, though an earlier one made it', () => {
    const sites = new Sites(systemClock);
    sites.limiter('again.example').raiseGapMs(5_000);
    vi.advanceTimersByTime(1_000);
    const secondBatch = Date.now();
    sites.limiter('again.example');
    vi.advanceTimersByTime(61_000);
    sites.sweep(secondBatch);
    expect(Object.keys(sites.requestsPerSite())).toEqual(['again.example']);
  });

  it('forgets a site last used before the oldest running batch began', () => {
    const sites = new Sites(systemClock);
    sites.limiter('before.example');
    vi.advanceTimersByTime(1);
    const batchStart = Date.now();
    vi.advanceTimersByTime(61_000);
    sites.sweep(batchStart);
    expect(Object.keys(sites.requestsPerSite())).toEqual([]);
  });
});

describe('Sites: a stop is kept per class (R3b, e1 note 031)', () => {
  it('the crawler tests’ stop does not stop our crawl, nor the crawl’s the tests', () => {
    const sites = new Sites(systemClock);
    for (let i = 0; i < STOP_AFTER_429S; i++) sites.record429('example.com', 'tests', '0');
    expect(sites.stopOf('example.com', 'tests')).toMatchObject({ reason: 'three_429_responses' });
    expect(sites.stopOf('example.com', 'crawl')).toBeNull();
    const other = new Sites(systemClock);
    for (let i = 0; i < STOP_AFTER_429S; i++) other.record429('example.com', 'crawl', '0');
    expect(other.stopOf('example.com', 'crawl')).not.toBeNull();
    expect(other.stopOf('example.com', 'tests')).toBeNull();
  });

  it('each class keeps its own run: an answer to one does not end the other’s, and challenged pages too', () => {
    const sites = new Sites(systemClock);
    for (let i = 1; i < STOP_AFTER_429S; i++) sites.record429('example.com', 'tests', '0');
    sites.recordAnswer('example.com', 'crawl');
    sites.record429('example.com', 'tests', '0');
    expect(sites.stopOf('example.com', 'tests')).not.toBeNull();
    for (let i = 0; i < 4; i++) sites.recordPage('example.com', 'tests', true);
    expect(sites.stopOf('example.com', 'crawl')).toBeNull();
  });

  it('the pace is the site’s: a 429 to the tests still slows our crawl', () => {
    const sites = new Sites(systemClock);
    const before = sites.limiter('example.com').gapMs();
    sites.record429('example.com', 'tests', '0');
    expect(sites.limiter('example.com').gapMs()).toBeGreaterThan(before);
  });
});
