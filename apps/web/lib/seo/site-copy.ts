import { GATES } from '../entitlement-v2';
import { ALL_SHOWN, isSoon, type Features } from '../v2/features';
import { numberWord } from '../v2/words';

/**
 * What the site says about itself once v2 is public (CC-40 D2), served only while V2_CHECKS_PUBLIC
 * is on; with it off every caller serves its v1 text unchanged. The home title, description and
 * llms descriptor are the CTO's ruling 3 of 2026-11-15 (owner-delegated), each one constant here.
 * `site-copy.test.tsx` holds the title and description to the lengths their decision names.
 */

/** The v2 home's `<title>`, absolute (no " · Crawlmouse" suffix). Owner string; at most 60 characters. */
export const V2_HOME_TITLE = 'Crawlmouse — Free AI Crawler & SEO Checker for Any Website';

/** The v2 home's meta description, also its Open Graph and Twitter text. Owner string; 120–155 characters. */
export const V2_HOME_DESCRIPTION =
  'See what Googlebot, GPTBot, ClaudeBot and PerplexityBot actually get from your site, and how to ' +
  'fix what blocks them. Free check, nothing to install.';

/**
 * The `/llms.txt` descriptor: ruling 3's wording, except that "gives the fix for each problem it
 * finds" is true only on Pro and Agency, so it names what Free gives, read from GATES (questions Q14).
 * The plans and prices that follow it are generated (lib/seo/llms-v2.ts). With `ai_letter` hidden
 * (the Goal 1 switch, read by the route), it grades SEO and names no AI readability grade.
 */
export function v2LlmsDescriptor(features: Features = ALL_SHOWN): string {
  const free = GATES.free.fixesVisible;
  const freeFixes = free === 'all' ? 'every one' : `${numberWord(free)} per check`;
  return (
    'Crawlmouse (by Nahl Technologies) checks whether search engines and AI crawlers can read a ' +
    'website. It fetches the site as Googlebot, GPTBot, ClaudeBot and PerplexityBot, shows what each ' +
    `one received, ${!features.ai_letter ? 'grades SEO' : isSoon(features, 'ai_letter') ? 'grades SEO (an AI readability grade is coming soon)' : 'grades SEO and AI readability'}, and gives the fix for the problems it finds: ${freeFixes} ` +
    'on the free plan, every one on Pro and Agency. Free for one site, no install.'
  );
}

/**
 * The root share card's words: the v2 home's H1 question without its "actually"
 * (components/v2/screens/home/HomeScreen.tsx), and a sub and footer that restate that page's sub and
 * its Free plan card.
 */
export const V2_SHARE_CARD = {
  alt: V2_HOME_TITLE,
  headline: 'Can ChatGPT, Claude and Google read your site?',
  sub: 'See what each crawler gets back, and hear when it changes.',
  footer: 'Free · No install · Re-checked monthly',
} as const;

/** The root share card's words while V2_CHECKS_PUBLIC is off: v1's, as main served them. */
export const V1_SHARE_CARD = {
  alt: "Crawlmouse — Grade your site's internal linking",
  headline: "Grade your site's internal linking",
  sub: 'Find orphan pages, weak hubs, and deep pages — in seconds.',
  footer: 'Free · No install · Instantly shareable',
} as const;

/** The company behind Crawlmouse, for Organization structured data. No street address, by decision. */
export const PARENT_ORGANIZATION = {
  name: 'Nahl Technologies Inc',
  url: 'https://nahltech.com',
  address: { locality: 'Indianapolis', region: 'IN', country: 'US' },
} as const;
