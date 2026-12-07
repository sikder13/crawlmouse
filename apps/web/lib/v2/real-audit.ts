/**
 * One real audit for Home's "A real audit" card (note 057): production check
 * ae141ec6-9506-8e05-bc70-4c7d4a3dbd5a, read on 7 Dec 2026. A dated snapshot, not a live read: `/` is
 * a static page, and the card says the date it was taken. Every sentence the card shows is built from
 * these values (OPERATING-RULES §10).
 */
export interface RealAudit {
  host: string;
  checkId: string;
  finishedAt: string;
  dateLabel: string;
  pages: number;
  links: number;
  orphans: number;
  letter: string;
  score: string;
  crawlers: number;
  crawlersAllowed: number;
  fixesOpen: number;
}

export const REAL_AUDIT: RealAudit = Object.freeze({
  host: 'nahltech.com',
  checkId: 'ae141ec6-9506-8e05-bc70-4c7d4a3dbd5a',
  finishedAt: '2026-12-05T06:42:35Z',
  dateLabel: '5 Dec 2026',
  pages: 62,
  links: 1432,
  orphans: 0,
  letter: 'A−',
  score: '87.33',
  crawlers: 8,
  crawlersAllowed: 8,
  fixesOpen: 1,
});
