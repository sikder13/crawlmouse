import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '../../../../lib/v2/view/capabilities';
import { SITE_LIMIT_PRO } from './SiteLimitCard';

// Note 177: the card says only what Pro does today. Each capability it rests on is built.
describe('the site-limited Pro card', () => {
  it('rests only on capabilities marked built', () => {
    for (const key of SITE_LIMIT_PRO.capabilities)
      expect(CAPABILITIES[key].status, key).toBe('built');
  });
});
