/**
 * The request buckets, in a module that imports nothing: the site page's copy reads the deploy hook's,
 * and that copy is bundled into client components (`PublicLink.tsx`), which `limits.ts` cannot be,
 * because it reads the Inngest functions' bounds (`inngest/check`). The dashboard's path reads both
 * from here too, so that a page does not load the background job for two numbers.
 */
/** Deploy hooks in one 10-minute bucket are one check (ARCH-2 §4.1, J9). */
export const DEPLOY_BUCKET_S = 600;
/** Manual and fix re-check requests in one 2-minute bucket are one check (ARCH-2 §4.1). */
export const MANUAL_BUCKET_S = 120;
