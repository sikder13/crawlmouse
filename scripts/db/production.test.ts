import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { PROBE_DELAYS_MS, type Db, type Row } from './db';
import { DOC_PATH } from './docs';
import { listMigrations } from './files';
import {
  LOCK_HOLDERS,
  advisoryLockIds,
  applyUnderLock,
  connectionClosed,
  driftProblems,
  gateProblems,
  lockHolders,
  manifestProblems,
  oneDryRun,
  recordedVersions,
  report,
  sessionLock,
  type ApplySteps,
} from './production';
import { DB_OPS_LOCK_KEY, rollbackOrderProblem } from './rollback';
import { parseSummary, type DryRunSummary } from './summary';
import { HISTORY_TABLE, migratedDb, pgliteDb } from './test-support';

// The v2 set as it stood when production recorded 006b. Later files are left out: P1
// (20261106000001_service_role_parity) is applied to production before any dry run sees it, and its
// rollback is deliberately empty, so it cannot be a pending file here.
const pending = listMigrations().filter(
  (f) => f.version > '20261101000001' && f.version <= '20261103000001',
);
const PRODUCTION = { acls: 'a'.repeat(32), columns: 'b'.repeat(32) };
const summary = (over: Partial<DryRunSummary> = {}): DryRunSummary => ({
  passed: true,
  commit: 'abc',
  branch: 'pr-1',
  finishedAt: '2026-11-05T00:00:00Z',
  steps: [],
  files: pending.map((f) => ({ file: f.file, sha256: f.sha256 })),
  rollbacks: [],
  production: { ...PRODUCTION },
  ...over,
});

describe('the gate before the owner approves', () => {
  it('passes when the dry run passed with these exact bytes on this production', () => {
    expect(pending).toHaveLength(4);
    expect(gateProblems(pending, summary(), PRODUCTION)).toEqual([]);
  });

  it('refuses a dry run that did not pass', () => {
    expect(gateProblems(pending, summary({ passed: false }), PRODUCTION)).toEqual([
      'the dry run did not pass',
    ]);
  });

  it('refuses a pending file the dry run did not apply', () => {
    const s = summary({ files: summary().files.slice(1) });
    expect(gateProblems(pending, s, PRODUCTION)).toEqual([
      `${pending[0]!.file} was not in the dry run`,
      oneDryRun(pending),
    ]);
  });

  it('says once that one dry run must cover every pending file, naming them all', () => {
    const s = summary({ files: summary().files.slice(2) });
    const problems = gateProblems(pending, s, PRODUCTION);
    expect(problems).toHaveLength(3);
    const advice = problems.at(-1)!;
    expect(advice).toContain(`all ${pending.length} pending files`);
    for (const f of pending) expect(advice).toContain(f.file);
    expect(advice).toContain('dry_run_pr');
  });

  it('does not give that advice for a file whose bytes changed', () => {
    const files = summary().files.map((f, i) => (i === 0 ? { ...f, sha256: '0'.repeat(64) } : f));
    expect(gateProblems(pending, summary({ files }), PRODUCTION).join('\n')).not.toContain(
      'dry_run_pr',
    );
  });

  it('refuses a pending file whose bytes changed after the dry run', () => {
    const files = summary().files.map((f, i) => (i === 2 ? { ...f, sha256: '0'.repeat(64) } : f));
    expect(gateProblems(pending, summary({ files }), PRODUCTION)).toEqual([
      `${pending[2]!.file} differs from the bytes the dry run applied`,
    ]);
  });

  it.each([
    [
      'a section that changed',
      { ...PRODUCTION, acls: 'c'.repeat(32) },
      ["production's acls section changed since the dry run read it"],
    ],
    [
      'a section the dry run did not see',
      { ...PRODUCTION, types: 'd'.repeat(32) },
      ["production's types section changed since the dry run read it"],
    ],
  ])(
    'refuses when production differs from what the dry run tested: %s',
    (_label, now, problems) => {
      expect(gateProblems(pending, summary(), now)).toEqual(problems);
    },
  );

  it('refuses a dry run that recorded no fingerprint of production', () => {
    expect(gateProblems(pending, summary({ production: {} }), PRODUCTION)).toEqual([
      'the dry run recorded no fingerprint of production',
    ]);
  });
});

describe('parseSummary reads the artifact as data to check', () => {
  const text = (over: Record<string, unknown>) => JSON.stringify({ ...summary(), ...over });

  it('accepts what the dry run writes', () => {
    expect(parseSummary(text({})).passed).toBe(true);
  });

  it.each([
    ['passed as the string "false"', { passed: 'false' }],
    ['a sha256 that is not one', { files: [{ file: pending[0]!.file, sha256: 'x' }] }],
    ['a file name with a path', { files: [{ file: '../x.sql', sha256: '0'.repeat(64) }] }],
    ['no rollbacks list', { rollbacks: undefined }],
    ['a production digest that is not an md5', { production: { acls: 'zz' } }],
  ])('refuses %s', (_label, over) => {
    expect(() => parseSummary(text(over))).toThrow(/not shaped as dry-run.ts writes it/);
  });
});

describe('the manifest check after the owner approves', () => {
  const manifest = pending.map((f) => ({ file: f.file, sha256: f.sha256 }));

  it('passes when production still has exactly the approved files pending', () => {
    expect(manifestProblems(manifest, pending)).toEqual([]);
  });

  it.each([
    ['one fewer pending', pending.slice(1)],
    [
      'one more pending',
      [...listMigrations().filter((f) => f.version === '20261101000001'), ...pending],
    ],
    ['a changed file', pending.map((f, i) => (i === 0 ? { ...f, sha256: 'f'.repeat(64) } : f))],
  ])('refuses %s', (_label, now) => {
    expect(manifestProblems(manifest, now)[0]).toMatch(/not the approved manifest/);
  });
});

describe('a production rollback runs newest first', () => {
  const recorded = ['20261102000002', '20261102000003', '20261103000001'];

  it('allows the newest recorded migration', () => {
    expect(rollbackOrderProblem('20261103000001', recorded)).toBeNull();
  });

  it('refuses an older one while a newer one is applied', () => {
    expect(rollbackOrderProblem('20261102000003', recorded)).toBe(
      '20261103000001 is newer than 20261102000003 and still applied: roll back newest first',
    );
  });

  it('refuses one production does not record', () => {
    expect(rollbackOrderProblem('20261104000001', recorded)).toMatch(/does not record/);
  });
});

describe('the fingerprint check after the owner approves', () => {
  it('passes when production is still what the plan read', () => {
    expect(driftProblems(PRODUCTION, { ...PRODUCTION }, 'the plan')).toEqual([]);
  });

  it('refuses when a section changed between the plan and the approval', () => {
    expect(
      driftProblems(PRODUCTION, { ...PRODUCTION, columns: 'e'.repeat(32) }, 'the plan'),
    ).toEqual(["production's columns section changed since the plan read it"]);
  });

  it('refuses when the plan recorded nothing', () => {
    expect(driftProblems({}, PRODUCTION, 'the plan')).toEqual([
      'the plan recorded no fingerprint of production',
    ]);
  });
});

describe('the production apply holds the lock across every check and the push', () => {
  const manifest = pending.map((f) => ({ file: f.file, sha256: f.sha256 }));

  function steps(over: Partial<ApplySteps> = {}) {
    const calls: string[] = [];
    const s: ApplySteps = {
      lock: async () => {
        calls.push('lock');
        return async () => {
          calls.push('release');
        };
      },
      pending: async () => (calls.push('pending'), pending),
      fingerprint: async () => (calls.push('fingerprint'), { ...PRODUCTION }),
      listed: async () => (calls.push('listed'), pending.map((f) => f.file)),
      push: async () => {
        calls.push('push');
      },
      recorded: async () => (calls.push('recorded'), pending.map((f) => f.version)),
      lockHolders: async () => (calls.push('lockHolders'), []),
      ...over,
    };
    return { s, calls };
  }

  it('locks before it reads anything and releases after the push', async () => {
    const { s, calls } = steps();
    expect(await applyUnderLock(manifest, PRODUCTION, s)).toEqual({
      applied: true,
      lockConnectionClosed: false,
    });
    expect(calls).toEqual(['lock', 'pending', 'fingerprint', 'listed', 'push', 'release']);
  });

  it('a rollback seen under the lock stops the push, and the lock is released', async () => {
    // The newest file was rolled back before the lock was taken: one more file is pending.
    const more = [...listMigrations().filter((f) => f.version === '20261101000001'), ...pending];
    const { s, calls } = steps({ pending: async () => (calls.push('pending'), more) });
    await expect(applyUnderLock(manifest, PRODUCTION, s)).rejects.toThrow(
      /not the approved manifest/,
    );
    expect(calls).toEqual(['lock', 'pending', 'release']);
  });

  it('production that changed since the plan stops the push', async () => {
    const { s, calls } = steps({
      fingerprint: async () => (calls.push('fingerprint'), { ...PRODUCTION, acls: 'f'.repeat(32) }),
    });
    await expect(applyUnderLock(manifest, PRODUCTION, s)).rejects.toThrow(/acls section changed/);
    expect(calls).not.toContain('push');
    expect(calls.at(-1)).toBe('release');
  });

  it('a failed release after a failed push reports the push failure, and logs the release', async () => {
    const logged: string[] = [];
    const { s: st } = steps({
      lock: async () => async () => {
        throw new Error('the lock was lost');
      },
      push: async () => {
        throw new Error('supabase db push exited with 1');
      },
    });
    await expect(applyUnderLock(manifest, PRODUCTION, st, (l) => logged.push(l))).rejects.toThrow(
      'supabase db push exited with 1',
    );
    expect(logged).toEqual(['releasing the lock also failed: Error: the lock was lost']);
  });

  it('a failed release after a successful push fails the apply', async () => {
    const { s: st, calls } = steps({
      lock: async () => async () => {
        throw new Error('the advisory lock was not held at the end of the push');
      },
    });
    await expect(applyUnderLock(manifest, PRODUCTION, st)).rejects.toThrow(/was not held/);
    // Only a closed connection takes the recovery's reads.
    expect(calls).not.toContain('recorded');
    expect(calls).not.toContain('lockHolders');
  });
});

describe('the advisory lock as pg_locks shows it', () => {
  it('splits the key into classid (high 32 bits) and objid (low 32 bits)', () => {
    // 7_406_230_501 = 1 * 2^32 + 3_111_263_205
    expect(advisoryLockIds(DB_OPS_LOCK_KEY)).toEqual({ classid: 1, objid: 3_111_263_205 });
    expect(advisoryLockIds(5)).toEqual({ classid: 0, objid: 5 });
    expect(() => advisoryLockIds(-1)).toThrow(/not a non-negative safe integer/);
  });

  it('LOCK_HOLDERS finds the session pg_advisory_lock gave it to, and none once it is released', async () => {
    const pg = new PGlite();
    const db = pgliteDb(pg);
    expect(await lockHolders(db)).toEqual([]);
    await pg.query('select pg_advisory_lock($1)', [DB_OPS_LOCK_KEY]);
    const [{ pid }] = (await pg.query<{ pid: number }>('select pg_backend_pid() as pid')).rows as [
      { pid: number },
    ];
    expect(await lockHolders(db)).toEqual([pid]);
    // Another key's lock is not this one, whichever half it shares.
    await pg.query('select pg_advisory_unlock_all()');
    await pg.query('select pg_advisory_lock($1)', [3_111_263_205]);
    await pg.query('select pg_advisory_lock(1, $1)', [-1_183_704_091]);
    expect(await lockHolders(db)).toEqual([]);
    // The read-only Management API takes no parameters: the query carries its constants.
    expect(LOCK_HOLDERS).not.toMatch(/\$\d/);
    await pg.close();
  });

  it('docs/ops/db-migrations.md gives the owner the same lock to look for', () => {
    const { classid, objid } = advisoryLockIds(DB_OPS_LOCK_KEY);
    const doc = readFileSync(DOC_PATH, 'utf8');
    expect(doc).toContain(
      `locktype = 'advisory' and classid = ${classid} and objid = ${objid} and objsubid = 1`,
    );
    expect(doc).toContain(`(key \`${DB_OPS_LOCK_KEY}\`)`);
  });
});

describe('connectionClosed', () => {
  it.each([
    ['postgres.js, the pooler closed it', closed()],
    ['a reset socket', Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })],
    ['a broken pipe', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })],
  ])('is true for %s', (_label, err) => {
    expect(connectionClosed(err)).toBe(true);
  });

  it.each([
    [
      'a lock that was not held',
      new Error('the advisory lock was not held at the end of the push'),
    ],
    ['a statement timeout', Object.assign(new Error('canceling statement'), { code: '57014' })],
    ['a string', 'CONNECTION_CLOSED'],
  ])('is false for %s', (_label, err) => {
    expect(connectionClosed(err)).toBe(false);
  });
});

function closed(): Error {
  return Object.assign(
    new Error('write CONNECTION_CLOSED aws-2-us-east-1.pooler.supabase.com:5432'),
    { code: 'CONNECTION_CLOSED' },
  );
}

describe('the production apply when the pooler closes the lock connection across the push', () => {
  const manifest = pending.map((f) => ({ file: f.file, sha256: f.sha256 }));

  /**
   * PGlite stands for production: its one backend takes the advisory lock through `sessionLock`,
   * and the history table is the one the CLI writes. The lock connection refuses every use once the
   * push has run, as the pooler's did in run 47544052739. `serverSession` says whether the server
   * session ended with it (the lock is gone) or the pooler kept it (the lock is still held).
   */
  async function production(options: { serverSession: 'ended' | 'kept'; records?: number }) {
    const pg = new PGlite();
    await pg.exec(HISTORY_TABLE);
    const db = pgliteDb(pg);
    let pushed = false;
    const live = () => {
      if (pushed) throw closed();
    };
    const lockConnection: Db = {
      async query<T extends Row>(text: string, params?: readonly unknown[]) {
        live();
        return db.query<T>(text, params);
      },
      async exec(text: string) {
        live();
        return db.exec(text);
      },
      async transaction<T>(fn: (tx: Db) => Promise<T>) {
        live();
        return db.transaction(fn);
      },
      close: async () => {},
    };
    const steps: ApplySteps = {
      lock: () => sessionLock(lockConnection),
      pending: async () => pending,
      fingerprint: async () => ({ ...PRODUCTION }),
      listed: async () => pending.map((f) => f.file),
      push: async () => {
        for (const f of pending.slice(0, options.records ?? pending.length)) {
          await pg.query(
            'insert into supabase_migrations.schema_migrations (version, name, statements) values ($1, $2, $3)',
            [f.version, f.name, [f.sql]],
          );
        }
        pushed = true;
        if (options.serverSession === 'ended') await pg.query('select pg_advisory_unlock_all()');
      },
      recorded: () => recordedVersions(db),
      lockHolders: () => lockHolders(db),
    };
    const [{ pid }] = (await pg.query<{ pid: number }>('select pg_backend_pid() as pid')).rows as [
      { pid: number },
    ];
    return { pg, steps, pid };
  }

  it('reports applied, with the closed connection named, when every file is recorded and the lock is gone', async () => {
    const { pg, steps } = await production({ serverSession: 'ended' });
    const logged: string[] = [];
    expect(await applyUnderLock(manifest, PRODUCTION, steps, (l) => logged.push(l))).toEqual({
      applied: true,
      lockConnectionClosed: true,
    });
    expect(logged).toEqual([
      'the connection holding the advisory lock closed after the push (write CONNECTION_CLOSED aws-2-us-east-1.pooler.supabase.com:5432); production records every manifest file and no session holds the lock',
    ]);
    await pg.close();
  });

  it('fails naming the pid, and the statement that ends it, when the lock is still held', async () => {
    const { pg, steps, pid } = await production({ serverSession: 'kept' });
    const failure = applyUnderLock(manifest, PRODUCTION, steps, () => {});
    await expect(failure).rejects.toThrow(
      `the advisory lock ${DB_OPS_LOCK_KEY} is still held by pid ${pid}`,
    );
    await expect(failure).rejects.toThrow(`select pg_terminate_backend(${pid});`);
    await pg.close();
  });

  it('fails naming the file production does not record, as a failed release did before', async () => {
    const { pg, steps } = await production({ serverSession: 'ended', records: pending.length - 1 });
    const failure = applyUnderLock(manifest, PRODUCTION, steps, () => {});
    await expect(failure).rejects.toThrow(
      `production's history does not record ${pending.at(-1)!.file}`,
    );
    await expect(failure).rejects.toThrow(/write CONNECTION_CLOSED/);
    await pg.close();
  });

  it('the release throws when the lock was not held at the end of the push', async () => {
    const pg = new PGlite();
    const db = pgliteDb(pg);
    const release = await sessionLock(db);
    await pg.query('select pg_advisory_unlock_all()');
    await expect(release()).rejects.toThrow(/was not held at the end of the push/);
    await pg.close();
  });

  it('after a failed push, a closed lock connection logs the pid holding the lock', async () => {
    const { pg, steps, pid } = await production({ serverSession: 'kept' });
    const logged: string[] = [];
    const failing: ApplySteps = {
      ...steps,
      push: async () => {
        await steps.push();
        throw new Error('supabase db push exited with 1');
      },
    };
    await expect(
      applyUnderLock(manifest, PRODUCTION, failing, (l) => logged.push(l)),
    ).rejects.toThrow('supabase db push exited with 1');
    expect(logged[0]).toMatch(/^releasing the lock also failed: Error: write CONNECTION_CLOSED/);
    expect(logged[1]).toContain(`select pg_terminate_backend(${pid});`);
    await pg.close();
  });
});

describe('the report after a push opens its connection through openReady', () => {
  /**
   * Production as a migrated PGlite, behind a pooler that refuses the first `refused` connections
   * the report opens: each fails its first statement with `write CONNECTION_CLOSED`, as the
   * connection opened after the push did in run 47548909841.
   */
  async function pooler(refused: number) {
    const pg = await migratedDb();
    const record = {
      opened: 0,
      closed: 0,
      refusedStatements: [] as string[],
      slept: [] as number[],
    };
    const open = (): Db => {
      const db = pgliteDb(pg);
      const n = ++record.opened;
      let refuse = n <= refused;
      const live = (text: string) => {
        if (refuse) {
          refuse = false;
          record.refusedStatements.push(text);
          throw closed();
        }
      };
      return {
        async query<T extends Row>(text: string, params?: readonly unknown[]) {
          live(text);
          return db.query<T>(text, params);
        },
        async exec(text: string) {
          live(text);
          return db.exec(text);
        },
        async transaction<T>(fn: (tx: Db) => Promise<T>) {
          live('begin');
          return db.transaction(fn);
        },
        close: async () => {
          record.closed += 1;
        },
      };
    };
    const written: string[] = [];
    const options = {
      sleep: async (ms: number) => {
        record.slept.push(ms);
      },
      log: () => {},
      write: (markdown: string) => {
        written.push(markdown);
      },
    };
    return { pg, open, record, written, options };
  }

  it('writes the checks and the fingerprint when the first five connections are refused', async () => {
    const { pg, open, record, written, options } = await pooler(5);
    await report(open, '### Applied to production', options);
    expect(record.opened).toBe(6);
    expect(record.closed).toBe(6);
    // Only the probe was refused, never a check or the fingerprint.
    expect(record.refusedStatements).toEqual(Array(5).fill('select 1'));
    expect(record.slept).toEqual(PROBE_DELAYS_MS);
    expect(written).toHaveLength(1);
    expect(written[0]).toMatch(/^### Applied to production\n/);
    expect(written[0]).toContain('Fingerprint:');
    await pg.close();
  }, 300_000);

  it('fails listing the tries, and writes nothing, when six are refused', async () => {
    const { pg, open, record, written, options } = await pooler(6);
    await expect(report(open, '### Applied to production', options)).rejects.toThrow(
      /^no usable connection after 6 tries over 15\.5 s: try 1 after 500 ms: write CONNECTION_CLOSED .*; try 6 after 4000 ms: write CONNECTION_CLOSED aws-2-us-east-1\.pooler\.supabase\.com:5432$/,
    );
    expect(record.opened).toBe(6);
    expect(record.closed).toBe(6);
    expect(written).toEqual([]);
    await pg.close();
  }, 300_000);
});
