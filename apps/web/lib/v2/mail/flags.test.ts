import { describe, expect, it } from 'vitest';
import { alertDeps } from '../monitor/functions';
import { recoveryNoticesOn, withheldEmailOn } from './flags';

/** Issue #537: a deploy that carries the code sends neither message until its variable is `1`. */
describe('the switches of the recovery notice and the withheld-score email', () => {
  it.each([
    [undefined, false],
    ['', false],
    ['0', false],
    ['true', false],
    ['1', true],
    [' 1 ', true],
  ])('%j reads as %s', (value, on) => {
    expect(recoveryNoticesOn({ V2_RECOVERY_NOTICES: value })).toBe(on);
    expect(withheldEmailOn({ V2_WITHHELD_EMAIL: value })).toBe(on);
  });

  it('production reads earlier alerts, which a recovery notice needs, only with the switch on', () => {
    const env = {
      NEXT_PUBLIC_SUPABASE_URL: 'https://db.example',
      SUPABASE_SERVICE_ROLE_KEY: 'stand-in',
    };
    expect(alertDeps(env).earlier).toBeUndefined();
    expect(alertDeps({ ...env, V2_RECOVERY_NOTICES: '1' }).earlier).toBeTypeOf('function');
  });
});
