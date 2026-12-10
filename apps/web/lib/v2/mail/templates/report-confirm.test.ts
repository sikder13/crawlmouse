import { describe, expect, it } from 'vitest';
import { buildOutgoing } from '../headers';
import { smallLink } from './parts';
import { foreignTargets, bodyTargets, textUrls } from './inspect';
import { reportConfirm } from './report-confirm';

const TOKEN = 'C'.repeat(43);
const LINK = `https://crawlmouse.com/s/confirm/${TOKEN}`;
/** "Don't ask me again": the address's own token, which is not the confirmation's. */
const DECLINE_TOKEN = 'D'.repeat(43);
const DECLINE = `https://crawlmouse.com/s/decline/${DECLINE_TOKEN}`;
const HOSTILE = '<script>x</script>"\'&\r\nBcc: victim@example.com https://evil.example/';

describe('report-confirm (CC-31 D8)', () => {
  it('says which agency asks to send reports about which site, and links the confirmation and “Don’t ask me again” alone', () => {
    const m = reportConfirm({
      token: TOKEN,
      declineToken: DECLINE_TOKEN,
      agencyName: 'Summit Digital',
      host: 'example.com',
    });
    // The subject and the first words are fixed; the name its owner typed follows, quoted.
    expect(m.subject).toBe('An agency asks to send you reports about example.com');
    expect(m.text).toContain(
      'An agency asks to send you reports about example.com. The agency’s account is called “Summit Digital”. Open the link',
    );
    expect(bodyTargets(m.html)).toEqual([LINK, DECLINE]);
    expect(textUrls(m.text)).toEqual([LINK, DECLINE]);
  });

  it('says plainly that one click stops these requests for good, beside the link that does', () => {
    const m = reportConfirm({
      token: TOKEN,
      declineToken: DECLINE_TOKEN,
      agencyName: 'Summit Digital',
      host: 'example.com',
    });
    expect(m.text).toContain(
      `You can stop these requests for good with one click.\nDon’t ask me again: ${DECLINE}`,
    );
    expect(m.html).toContain('You can stop these requests for good with one click.');
    expect(m.html).toContain(smallLink(DECLINE, 'Don’t ask me again'));
  });

  it('says nothing is sent unless they confirm, and that no account is needed', () => {
    const m = reportConfirm({
      token: TOKEN,
      declineToken: DECLINE_TOKEN,
      agencyName: 'Summit Digital',
      host: 'example.com',
    });
    for (const part of [m.text, m.html]) {
      expect(part).toContain('No report is sent unless you confirm');
      expect(part).toContain('You need no account');
    }
  });

  it.each([null, '', '  '])('names no agency when the account has no name (%j)', (agencyName) => {
    const m = reportConfirm({
      token: TOKEN,
      declineToken: DECLINE_TOKEN,
      agencyName,
      host: 'example.com',
    });
    expect(m.subject).toBe('An agency asks to send you reports about example.com');
    expect(m.text).toContain(
      'An agency asks to send you reports about example.com. Open the link and confirm',
    );
    expect(m.text).not.toContain('is called');
  });

  it.each(['agencyName', 'host'] as const)(
    'escapes, bounds and folds %s, and never links it',
    (field) => {
      const input = {
        token: TOKEN,
        declineToken: DECLINE_TOKEN,
        agencyName: 'Summit Digital',
        host: 'example.com',
      };
      const m = reportConfirm({ ...input, [field]: HOSTILE.repeat(20) });
      expect(m.html).not.toContain('<script>');
      expect(m.subject).not.toMatch(/[\r\n]/);
      expect(m.subject.length).toBeLessThanOrEqual(200);
      // The subject holds none of the agency's own words, whatever they are.
      if (field === 'agencyName') {
        expect(m.subject).toBe('An agency asks to send you reports about example.com');
      }
      expect(foreignTargets(m)).toEqual([]);
      expect(bodyTargets(m.html)).toEqual([LINK, DECLINE]);
      expect(() =>
        buildOutgoing({ to: 'a@example.com', mail: m, idempotencyKey: 'report_confirm:x:1' }),
      ).not.toThrow();
    },
  );

  it.each(['', 'short', `${TOKEN}x`, '../../evil'])(
    'refuses a token that is not one (%j), rather than linking it',
    (token) => {
      expect(() =>
        reportConfirm({
          token,
          declineToken: DECLINE_TOKEN,
          agencyName: null,
          host: 'example.com',
        }),
      ).toThrow(RangeError);
    },
  );
});
