/**
 * How long an audit nobody keeps stays readable, in a module that imports nothing: the 404s' copy
 * reads it, and that copy is bundled into client components, which `limits.ts` cannot be, because it
 * reads the Inngest functions' bounds (`inngest/check`). The same split as `deploy-bucket.ts`.
 */
/** An audit nobody keeps stays readable this long after it was requested (CC-22b D8). */
export const ANONYMOUS_EXPIRY_HOURS = 24;
