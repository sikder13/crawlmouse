/**
 * A page the worker read only in part (its body cut at the keep, or past the tag limit) keeps no
 * content features, so the schema.org declaration counted it as not read: docs.python.org's
 * genindex-all (2,153,125 bytes) and changelog (7,575,243 bytes) left the declaration undecided on
 * 431 pages read (note 090). What the kept part says of JSON-LD is read instead (`jsonLdKept`):
 * `present` when a complete block names a type, `absent` when the head was read and no block is
 * there, and neither when the cut fell inside a block or inside the head.
 */
import { describe, expect, it } from 'vitest';
import { MAX_KEPT_BYTES } from '../fetch/fetcher.js';
import { readPage } from './read.js';

const kept = (body: string, bodyCut = true) =>
  readPage({ body, bodyCut, finalUrl: 'https://a.test/p' }).read!.jsonLdKept;

const BLOCK = '<script type="application/ld+json">{"@type":"TechArticle","name":"x"}</script>';
const HEAD = '<html><head><title>T</title>';
const BODY = '</head><body><h1>Index</h1><p>Words a reader can read.</p>';

describe('the JSON-LD of a page read in part', () => {
  it('is not asked of a page read whole', () => {
    expect(kept(`${HEAD}${BLOCK}${BODY}</body></html>`, false)).toBeNull();
  });

  // The cut, moved across what the rule keys on: the head's end, a block's end, the body's start.
  it.each([
    ['inside the head, before any block', `${HEAD}<meta name="d" content="`, 'cut_in_head'],
    ['inside the head, after a complete block', `${HEAD}${BLOCK}<meta name="d"`, 'present'],
    ['in the body, after a complete block in the head', `${HEAD}${BLOCK}${BODY}<p>more`, 'present'],
    ['in the body, a complete block in the body', `${HEAD}${BODY}${BLOCK}<p>more`, 'present'],
    ['in the body, no block in what was kept', `${HEAD}${BODY}<p>more`, 'absent'],
    [
      'in the middle of the only block, in the head',
      `${HEAD}<script type="application/ld+json">{"@type":"TechArt`,
      'cut_in_block',
    ],
    [
      'in the middle of the only block, in the body',
      `${HEAD}${BODY}<script type="application/ld+json">{"@type":"TechArt`,
      'cut_in_block',
    ],
    [
      'in the middle of a second block, after a complete one',
      `${HEAD}${BLOCK}${BODY}<script type="application/ld+json">{"@type":"Bread`,
      'present',
    ],
  ])('cut %s', (_, body, expected) => {
    expect(kept(body)).toBe(expected);
  });

  it('a block whose JSON is whole but whose closing tag was cut is neither present nor absent', () => {
    // Parsed on its own, the text would name a type: it is still a block cut mid-way.
    expect(kept(`${HEAD}${BODY}<script type="application/ld+json">{"@type":"TechArticle"}`)).toBe(
      'cut_in_block',
    );
  });

  // The spelling of the opening tag, varied: what is cut mid-way is never read as absent.
  it.each([
    ['unquoted', '<script type=application/ld+json>{"@type":"A'],
    ['single-quoted, attribute first', "<script id='s' type='application/ld+json'>{\"@type\":\"A"],
    ['upper case', '<SCRIPT TYPE="application/ld+json">{"@type":"A'],
  ])('a block cut mid-way, opened %s, is not absent', (_, open) => {
    expect(kept(`${HEAD}${BODY}${open}`)).not.toBe('absent');
  });

  it('a block that names no type is not a declaration', () => {
    const untyped = '<script type="application/ld+json">{"name":"x"}</script>';
    expect(kept(`${HEAD}${untyped}${BODY}<p>more`)).toBe('absent');
  });

  it('a page that leaves out the optional </head> is read from its <body>', () => {
    expect(kept('<html><head><title>T</title><body><p>more')).toBe('absent');
  });

  it('a body over the keep is read in part at the keep', () => {
    const body = `${HEAD}${BLOCK}${BODY}<p>${'a '.repeat(MAX_KEPT_BYTES)}</p></body></html>`;
    expect(body.length).toBeGreaterThan(MAX_KEPT_BYTES);
    expect(kept(body, false)).toBe('present');
  });
});
