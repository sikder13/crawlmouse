import { describe, expect, it } from 'vitest';
import { safeNextPath } from '../../../../lib/safe-next-path';
import { confirmParam, incidentLoginPath, pendingConfirm } from './incident-confirm';

const ID = '0b9f0a52-6f2c-4a51-9b1e-3f5f0c2f7a10';
const open = { acknowledged_at: null, closed_at: null };
const nextOf = (href: string) => new URL(href, 'https://c.invalid').searchParams.get('next');

const NOT_WORDS = [
  undefined,
  '',
  'accept',
  'ACKNOWLEDGE',
  'acknowledge ',
  'toString',
  'https://evil.example',
  ['acknowledge', 'intended'],
  ['acknowledge'],
];

describe('the confirm parameter', () => {
  it('is one of the two words the emails link with', () => {
    expect(confirmParam('acknowledge')).toBe('acknowledge');
    expect(confirmParam('intended')).toBe('intended');
    for (const v of NOT_WORDS) expect(confirmParam(v), String(v)).toBeNull();
  });

  it('makes its action ready on an open stored incident, and nothing else does', () => {
    expect(pendingConfirm(open, 'acknowledge')).toBe('acknowledge');
    expect(pendingConfirm(open, 'intended')).toBe('accept');
    for (const v of NOT_WORDS) expect(pendingConfirm(open, v), String(v)).toBeNull();
  });

  it('makes nothing ready on a closed incident, or on a sample', () => {
    const closed = { acknowledged_at: null, closed_at: '2026-12-29T09:00:00Z' };
    for (const v of ['acknowledge', 'intended']) {
      expect(pendingConfirm(closed, v)).toBeNull();
      expect(pendingConfirm(null, v)).toBeNull();
    }
  });

  it('does not ask again for an acknowledgement already made, and still offers intended', () => {
    const taken = { acknowledged_at: '2026-12-29T09:00:00Z', closed_at: null };
    expect(pendingConfirm(taken, 'acknowledge')).toBeNull();
    expect(pendingConfirm(taken, 'intended')).toBe('accept');
  });
});

describe('the way back from signing in', () => {
  it('keeps the incident and the word, and the sign-in takes it as it is', () => {
    for (const word of ['acknowledge', 'intended']) {
      const next = nextOf(incidentLoginPath(ID, word));
      expect(next).toBe(`/alerts/${ID}?confirm=${word}`);
      expect(safeNextPath(next)).toBe(next);
    }
    expect(nextOf(incidentLoginPath(ID))).toBe(`/alerts/${ID}`);
  });

  it('carries no address or anything else a link supplies', () => {
    for (const v of [...NOT_WORDS, 'acknowledge&next=https://evil.example', '//evil.example'])
      expect(nextOf(incidentLoginPath(ID, v)), String(v)).toBe(`/alerts/${ID}`);
    for (const id of [
      '//evil.example',
      'https://evil.example',
      '..%2f..%2fevil',
      `${ID}/../../x`,
      `${ID}?next=https://evil.example`,
      '',
    ])
      expect(nextOf(incidentLoginPath(id, 'acknowledge')), id).toBe('/alerts');
  });
});
