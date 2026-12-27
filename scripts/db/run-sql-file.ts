import type postgres from 'postgres';

/**
 * Runs a file's text, several statements in one simple query, on one connection taken from the pool.
 *
 * The race tests hold several connections, and postgres.js refuses a `begin` sent to such a pool
 * (UNSAFE_TRANSACTION: its next statement could go to another connection). A migration may carry its
 * own begin and commit, as 20261224123154_e2_staged_persist.sql does, so each file gets a reserved
 * connection, which postgres.js allows and which holds the file's whole transaction.
 */
export async function runSqlFile(sql: postgres.Sql, text: string): Promise<void> {
  const connection = await sql.reserve();
  try {
    await connection.unsafe(text).simple();
  } finally {
    connection.release();
  }
}
