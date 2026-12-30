import { afterEach, describe, expect, it, vi } from 'vitest';
import { clientListHref } from './client-list';

const LISTED = 'b0000000-0000-4000-8000-000000000001';
const OTHER = 'b0000000-0000-4000-8000-000000000002';

afterEach(() => vi.unstubAllEnvs());

describe('the client list’s address', () => {
  it.each([
    ['', '/agency', '/agency', '/agency'],
    ['0', '/agency', '/agency', '/agency'],
    ['1', '/agency?view=clients', '/agency?view=clients', '/agency?view=clients'],
    ['preview', '/agency?view=clients', '/agency', '/agency'],
  ])(
    'with V2_AGENCY_TODAY at %j is %s for a listed reader, %s for another and %s for one not known',
    (value, listed, other, unknown) => {
      vi.stubEnv('V2_AGENCY_TODAY', value);
      vi.stubEnv('V2_SPRINT_PREVIEW_USERS', LISTED);
      expect([LISTED, OTHER, null].map(clientListHref)).toEqual([listed, other, unknown]);
    },
  );
});
