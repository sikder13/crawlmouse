/**
 * A-2 — the properties of the funnel's click events, built from what the page knows, so no event
 * carries an address with an id or a token in it (docs/analytics/funnel.md).
 *
 * Check: `pnpm --filter @crawlmouse/web exec vitest run components/analytics/funnel-props.test.ts`.
 */
import { sanitiseUrl } from '../../lib/analytics/url-sanitiser';

/**
 * An in-page anchor, as a call to action names one (`#keep`, `#pro`, `#agency-plus`): lowercase
 * words joined by hyphens, with no digit, so an id cannot pass for one.
 */
const ANCHOR = /^#[a-z]{1,20}(-[a-z]{1,20}){0,3}$/;

/**
 * Where a link goes, as an event may say it: an in-page anchor as written, `mailto` for a mail link
 * (never its address), and any other address as `sanitiseUrl` writes it (a naming path segment as
 * `~`, the query cut to `utm_*` and `ref`, no fragment).
 */
export function destinationOf(href: string): string {
  if (ANCHOR.test(href)) return href;
  if (/^mailto:/i.test(href)) return 'mailto';
  return sanitiseUrl(href);
}

/** Where a call to action sits (`cta_clicked`'s `location`). */
export type CtaLocation = 'hero' | 'nav' | 'pricing' | 'home_plans' | 'agencies';

export type CtaProps = {
  cta_id: string;
  location: CtaLocation;
  destination: string;
};

export const ctaProps = (ctaId: string, location: CtaLocation, href: string): CtaProps => ({
  cta_id: ctaId,
  location,
  destination: destinationOf(href),
});

/** Which grade a section's findings count towards (`finding_expanded`'s `surface`). */
export type FindingSurface = 'seo' | 'ai';

export interface FindingTag {
  /** The section the finding is in: a segment key (`access`, `structure`, …). */
  type: string;
  /** The finding's verdict, as its pill says it (`ok`, `warn`, `bad`, …). */
  severity: string;
  surface: FindingSurface;
}

/**
 * The result page's sections and the grade each one's findings count towards: crawler access, the
 * page without JavaScript, quotable content and the agent signals are AI readability; structure and
 * links are Technical SEO. Changes is a comparison, not a finding, and has none.
 */
export const SECTION_SURFACE: Readonly<Record<string, FindingSurface>> = {
  access: 'ai',
  nojs: 'ai',
  content: 'ai',
  signals: 'ai',
  structure: 'seo',
  links: 'seo',
};

/**
 * The finding a result-page section's door stands for, read from the segment its link opens
 * (`/audit/<id>/<segment>`); null for a door whose link names no section above (a preview's `#`).
 */
export function findingOfDoor(href: string, severity: string): FindingTag | null {
  const path = href.split(/[?#]/)[0] ?? '';
  const last = path.split('/').filter(Boolean).at(-1);
  if (last === undefined || !Object.hasOwn(SECTION_SURFACE, last)) return null;
  return { type: last, severity, surface: SECTION_SURFACE[last]! };
}

/** What an upsell offers to open (`upgrade_prompt_shown` and `upgrade_clicked`'s `trigger`). */
export type UpgradeTrigger =
  | 'locked_fix'
  | 'more_fixes'
  | 'competitor'
  | 'hidden_findings'
  | 'csv_export'
  | 'pdf_export';

/** Which upsell it is (`surface`). */
export type UpgradeSurface =
  | 'result_panel'
  | 'result_fixes'
  | 'result_competitor'
  | 'fix_wall'
  | 'segment_fixes'
  | 'segment_export'
  | 'result_header'
  | 'audit_card';

export type UpgradeClickProps = {
  trigger: UpgradeTrigger;
  surface: UpgradeSurface;
  return_to: string;
};

/**
 * `upgrade_clicked`'s properties. `return_to` is the page the reader would come back to, as
 * `sanitiseUrl` writes it: `/audit/<id>/overview` is `/audit/~/overview`.
 */
export const upgradeClickProps = (
  trigger: UpgradeTrigger,
  surface: UpgradeSurface,
  returnTo: string,
): UpgradeClickProps => ({ trigger, surface, return_to: sanitiseUrl(returnTo) });
