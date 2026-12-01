/**
 * The Goal 1 switch's answer as a plain record, for the views, copy modules and components that hide
 * what it hides. Only a server entry point reads the switch (`shownFeatures()` in
 * `lib/feature-switch.ts`, which imports 'server-only') and passes the record down; this module
 * imports that file's type alone, so a client component may import it.
 */
import type { AlertRule, FixType } from '@crawlmouse/types/v2';
import type { RiskFeature } from '../feature-switch';

/**
 * Which Goal 1 features may be named: true is shown. `coming` lists those shown but marked "Coming
 * soon" (`name:coming` in the variable); it is absent when none is.
 */
export type Features = Readonly<Record<RiskFeature, boolean>> & {
  readonly coming?: readonly RiskFeature[];
};

/** The mark the owner's ruling of 29 Nov puts on a feature that does not work yet. */
export const COMING_SOON = 'Coming soon';

export const isSoon = (features: Features, feature: RiskFeature): boolean =>
  features[feature] && (features.coming ?? []).includes(feature);

/** " (coming soon)" after a phrase that takes no pill, or nothing. */
export const soonSuffix = (soon: boolean): string =>
  soon ? ` (${COMING_SOON.toLowerCase()})` : '';

/** Nothing hidden: what a caller that passes no record gets, and what the pages show today. */
export const ALL_SHOWN: Features = Object.freeze({
  ai_letter: true,
  nojs: true,
  pages_2000: true,
  rendering: true,
  competitors: true,
  staging_deploys: true,
  sentinel: true,
  agency_white_label: true,
  agency_domain: true,
  slack: true,
});

/**
 * The fix types that are without-JavaScript findings: a template empty until scripts run, and links a
 * page adds only through JavaScript. With `nojs` hidden the /agencies one-pager lists no fix of these
 * types (`view/agencies.ts`); a minted report does not read the switch.
 */
export const NOJS_FIX_TYPES: ReadonlySet<FixType> = new Set<FixType>([
  'client_rendered_template',
  'js_only_navigation',
]);

/** Whether an alert rule is on a feature marked coming: it is off everywhere, whatever is stored. */
export const ruleSoon = (kind: AlertRule['kind'], features: Features): boolean =>
  kind === 'text_drop' && isSoon(features, 'nojs');
