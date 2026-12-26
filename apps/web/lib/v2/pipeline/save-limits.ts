/**
 * The numbers a save is cut, queued and paused by (issue #574). They are apart from persist.ts, which
 * writes with them and re-exports them, so that spec.ts can state them without importing the save
 * path. This file has no imports.
 */

/**
 * The most link edges or page rows one statement writes (F-330), each piece its own request under
 * PostgREST's 8 s timeout. A piece is also bounded by CHUNK_BYTES of JSON. It was 2,000 until issue
 * #574: production's first 2,000-page save wrote its edges in 21 pieces, the slowest 2,257 ms
 * (a2/evidence/prod-2000), and such writes were slow before the database stopped answering on 25
 * December. A built check stored with the earlier cut keeps its pieces' boundaries, and each of its
 * pieces is written in statements of at most this many rows (persist.ts `writePieces`).
 * Measured on CI in scripts/db/persist-edges.test.ts against a real Postgres with an 8 s timeout.
 */
export const PIECE_ROWS = 500;

/**
 * A save of more pieces than this, its rows' and its staged ones together, is a big save (issue
 * #574): one is written at a time across every audit. 50 is about 15,000 link edges on a small
 * result, or a few hundred fixes with their packets.
 */
export const BIG_SAVE_PIECES = 50;

/** A write slower than this is followed by a pause of persist.ts PAUSE_MS (issue #574). */
export const SLOW_WRITE_MS = 2_000;
