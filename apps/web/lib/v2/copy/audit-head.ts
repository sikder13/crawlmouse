/**
 * The audit pages' head, as the owner-approved redesign draws it (d1/092, approved 9 Dec 15:13 ET;
 * notes 183 and 185): "Share with client" in the header, the crumb (site / page), the underlined
 * section tabs, and the meta line above the headline. Same words on every segment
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
  rendered: `Share with client Re-run, free Log in example-outfitter.com ${title} ${TABS} Audit of 25 Oct 2026, 02:34 UTC`,
  source:
    'Owner ruling, notes 183 and 185: the audit pages are built to d1/092 (access.html). Its header has "Share with client" (the former Share link, same route) and Log in, and Re-run stays beside them; the crumb is the site, then the page; the meta line names the audit time, and the coverage and kept-until beside it are additions.',
}));
