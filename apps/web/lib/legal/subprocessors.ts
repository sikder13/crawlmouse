export interface Subprocessor {
  name: string;
  purpose: string;
  data: string;
  region: string;
}

/**
 * The vetted vendors that help run Crawlmouse, as `/subprocessors` lists them (v1's page and the v2
 * page read this one list). Each entry maps to a real data flow in the product.
 */
export const SUBPROCESSORS: readonly Subprocessor[] = [
  {
    name: 'Supabase',
    purpose: 'Database & authentication',
    data: 'Account and audit data',
    region: 'United States',
  },
  {
    name: 'Stripe',
    purpose: 'Payments & subscriptions',
    data: 'Billing identifiers (no card numbers)',
    region: 'United States / global',
  },
  {
    name: 'Resend',
    purpose: 'Transactional email',
    data: 'Email address',
    region: 'United States',
  },
  {
    name: 'Cloudflare',
    purpose: 'Turnstile anti-abuse, DNS & CDN',
    data: 'IP address and challenge token',
    region: 'Global edge',
  },
  {
    name: 'Vercel',
    purpose: 'Application hosting',
    data: 'Request metadata',
    region: 'United States / global edge',
  },
  {
    name: 'PostHog',
    purpose: 'Product analytics',
    data: 'Usage events and masked session replay',
    region: 'United States',
  },
  {
    name: 'Sentry',
    purpose: 'Error telemetry',
    data: 'Error context (e.g. request path, stack trace)',
    region: 'United States',
  },
  {
    name: 'Inngest',
    purpose: 'Background jobs',
    data: 'Audit job metadata',
    region: 'United States',
  },
];
