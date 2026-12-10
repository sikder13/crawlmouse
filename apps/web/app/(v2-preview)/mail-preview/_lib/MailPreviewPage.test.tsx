import { describe, expect, it } from 'vitest';
import { MARK_PATH } from '../../../../lib/v2/mail/layout';
import { mailUrl } from '../../../../lib/v2/mail/links';
import { htmlTargets } from '../../../../lib/v2/mail/templates/inspect';
import { MAIL_PREVIEWS } from '../../../../lib/v2/mail/templates/previews';
import { previewHtml } from './MailPreviewPage';

describe('the mail preview page (g1)', () => {
  it('loads the mark from this deployment in each preview, and changes no other target', () => {
    for (const p of MAIL_PREVIEWS) {
      const sent = p.render().html;
      const shown = previewHtml(sent);
      const before = htmlTargets(sent);
      const after = htmlTargets(shown);
      expect(
        before.filter((t) => t === mailUrl(MARK_PATH)),
        p.slug,
      ).toHaveLength(2);
      expect(
        after.filter((t) => t === MARK_PATH),
        p.slug,
      ).toHaveLength(2);
      expect(
        after.filter((t) => t !== MARK_PATH),
        p.slug,
      ).toEqual(before.filter((t) => t !== mailUrl(MARK_PATH)));
    }
  });
});
