/**
 * The result view's plain constants, in a module that imports nothing. Client screens take them from
 * here: `result.ts` reaches the engine's packet registry (through `segment/fixes.ts`, for fix 1's
 * steps), and a client bundle that imported a constant from it would pull Node's `crypto`, `dns`,
 * `http`, `https` and `net` in with it. `result.ts` re-exports both, so its other importers are
 * unchanged.
 */

/** The AI readability grade's label: what the views and a snapshot's grades call it. */
export const AI_READABILITY_LABEL = 'AI readability';

/**
 * FACTS: anonymous audits are visible for 24 hours. An unkept result whose check stores no expiry
 * (the bad site shown as it was before it was kept) expires this long after its finish.
 */
export const ANONYMOUS_VISIBLE_MS = 24 * 60 * 60 * 1000;
