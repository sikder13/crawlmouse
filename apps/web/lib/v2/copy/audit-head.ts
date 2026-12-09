/**
 * The audit pages' head, as the owner-approved files draw it (v2-audit-sections.html, approved
 * 2026-12-09 01:21 ET; note 183): the breadcrumb with the page's two actions, the underlined section
 * tabs ending with Link map, and the meta line above the headline. Same words on every segment
 * page but the page's own title, so the change is built once per page from that title.
 */
import type { CopyChange, LockedScreen } from '../copy-registry';

const TABS = 'Overview Crawler access Without JavaScript Structure Content Signals Changes';

const PAGES: [LockedScreen, string][] = [
  ['segment-access', 'Crawler access'],
  ['segment-nojs', 'Readable without JavaScript'],
  ['segment-structure', 'Site structure'],
  ['segment-content', 'Content an answer engine can quote'],
  ['segment-signals', 'Agent-readiness signals'],
  ['segment-changes', 'Changes'],
];

export const AUDIT_HEAD_CHANGES: CopyChange[] = PAGES.map(([screen, title]) => ({
  screen,
  kind: 'ruling',
  locked: `Share Re-run, free Log in example-outfitter.com / ${title} · kept until 26 Oct, 02:34 UTC ${TABS}`,
  rendered: `Pricing Log in Free audit example-outfitter.com ${title} Create a public link Start the audit ${TABS} Link map example-outfitter.com Audit of 25 Oct 2026, 02:34 UTC`,
  source:
    'Owner ruling, note 183: the audit pages are built to v2-audit-sections.html. Its public header has Pricing and Log in; the former Share and Re-run links are the breadcrumb’s "Create a public link" and "Start the audit" (same routes); the tabs end with Link map; the meta line names the site and the audit time, and the coverage beside them is an addition.',
}));
