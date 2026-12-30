import type { PGlite, Transaction } from '@electric-sql/pglite';

/**
 * CC-06b's guards, shared by v2-006b-data-foundations.test.ts (which enforces them) and
 * data-foundations-spec.ts (which renders them into docs/specs/v2/06b-data-foundations.md).
 */

type Db = PGlite | Transaction;

/**
 * Every table in `public` with a check_id column, classified. A measurement table names the lineage
 * that produced each row; a derived table records something about a check without being a
 * measurement of the site. A table added later with a check_id is unclassified and fails.
 */
export const MEASUREMENT_TABLES = ['access_tests', 'link_edges', 'page_results'];
export const DERIVED_TABLES = [
  'alert_events',
  'changes',
  'check_ledger_drafts',
  'check_ledger_links',
  'crawl_batches',
  'persist_chunks',
  'persist_row_slices',
  'persist_state',
  'evidence_blobs',
  'fix_events',
  // Ticket 1: a fix's re-check result, recorded against the check that produced it.
  'fix_rechecks',
  'frontier',
  'frontier_politeness',
  'full_render_uses',
  // Sprint Change 1: a monitoring look, which may name the full check it led to.
  'looks',
  'public_reports',
  'render_reservations',
  'usage_events',
];

/** What breaks the lineage rule in `d`, as readable strings. */
export async function lineageViolations(d: Db): Promise<string[]> {
  const bad: string[] = [];
  const { rows: withCheck } = await d.query<{ t: string }>(
    `select c.relname as t from pg_attribute a join pg_class c on c.oid = a.attrelid
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p') and a.attname = 'check_id'
        and not a.attisdropped order by 1`,
  );
  for (const { t } of withCheck)
    if (!MEASUREMENT_TABLES.includes(t) && !DERIVED_TABLES.includes(t))
      bad.push(`${t}: has check_id but is neither a measurement nor a derived table`);
  const lineageFk = async (schema: string, table: string) =>
    (
      await d.query<{ notnull: boolean }>(
        `select a.attnotnull as notnull from pg_constraint k
           join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
          where k.conrelid = (quote_ident($1) || '.' || quote_ident($2))::regclass
            and k.contype = 'f' and k.confrelid = 'public.measurement_lineages'::regclass
            and a.attname = 'lineage_id' and cardinality(k.conkey) = 1`,
        [schema, table],
      )
    ).rows[0];
  for (const t of MEASUREMENT_TABLES) {
    const fk = await lineageFk('public', t);
    if (!fk) bad.push(`${t}: no lineage_id foreign key to measurement_lineages`);
    else if (!fk.notnull) bad.push(`${t}: lineage_id is nullable`);
  }
  // A check's lineage is set exactly when it has results (checks_lineage, in v2-003-check-tables).
  if (!(await lineageFk('public', 'checks'))) bad.push('checks: no lineage_id foreign key');
  const run = await lineageFk('research', 'check_runs');
  if (!run?.notnull) bad.push('research.check_runs: no required lineage_id foreign key');
  return bad;
}

/**
 * Every column the ledger may hold, with its type. The de-identification guard: a column not listed
 * here (an account_id, a seat, an email, a URL, a check id under any name) fails, and so does any
 * reference from the ledger into a customer table.
 */
export const LEDGER_COLUMNS: Record<string, string> = {
  'check_runs.id': 'uuid',
  'check_runs.observed_month': 'date',
  'check_runs.site_key': 'text',
  'check_runs.site_key_version': 'smallint',
  'check_runs.lineage_id': 'uuid',
  'check_runs.supersedes_id': 'uuid',
  'check_runs.supersedes_month': 'date',
  'check_runs.cms': 'text',
  'check_runs.frontend_framework': 'text',
  'check_runs.edge_vendor': 'text',
  'check_runs.without_js_state': 'text',
  'check_runs.share_2xx': 'numeric(3,2)',
  'check_runs.share_3xx': 'numeric(3,2)',
  'check_runs.share_4xx': 'numeric(3,2)',
  'check_runs.share_5xx': 'numeric(3,2)',
  'check_runs.share_unanswered': 'numeric(3,2)',
  'check_runs.signals_detected': 'text[]',
  'check_runs.signals_indeterminate': 'text[]',
  'crawler_observations.run_id': 'uuid',
  'crawler_observations.observed_month': 'date',
  'crawler_observations.crawler': 'text',
  'crawler_observations.verdict': 'text',
  'crawler_observations.measurement_status': 'text',
  'crawler_observations.cause': 'text',
  'crawler_observations.robots_rule': 'text',
};
/**
 * The one table outside the ledger it may reference, pinned like the ledger: exactly these columns,
 * with these types, and no reference of its own. Exempting it by name alone would let it gain an
 * account column unseen.
 */
export const LINEAGE_COLUMNS: Record<string, string> = {
  id: 'uuid',
  engine_sha: 'text',
  detector_ruleset_version: 'text',
  crawler_registry_version: 'text',
  worker_release: 'text',
  population_version: 'text',
  created_at: 'timestamp with time zone',
};
/** The only references the ledger may make outside itself. */
export const LEDGER_REFERENCES = ['research.check_runs → public.measurement_lineages'];
/**
 * The only functions in `research`, by signature, each with the md5 of its whole definition
 * (pg_get_functiondef), so a replaced body or a changed volatility fails the guard. A migration that
 * changes one updates its hash here, in review.
 */
export const LEDGER_FUNCTIONS: Record<string, string> = {
  'research.check_runs_supersedes_same_site()': 'bba99bf487f205f92495f25ef2e4a181',
  'research.ledger_append_only()': 'a541a8e90704d6656841a00d5932fc47',
  'research.text_array_distinct(text[])': '41f3d8ecd6c9c38bb741aa4e2617c475',
};
/** The only triggers on a ledger table or partition, by name, with the function each runs. */
export const LEDGER_TRIGGERS: Record<string, string> = {
  check_runs_append_only: 'research.ledger_append_only',
  check_runs_no_truncate: 'research.ledger_append_only',
  check_runs_supersedes_same_site: 'research.check_runs_supersedes_same_site',
  crawler_observations_append_only: 'research.ledger_append_only',
  crawler_observations_no_truncate: 'research.ledger_append_only',
};

/**
 * The one view outside `research` that may read the ledger (CC-41 D5, rulings Q6): monthly counts by
 * crawler and verdict, with no site key and no run. It is allowed by name and by the md5 of its
 * definition (pg_get_viewdef), so a second view, or this one changed to show more, still fails the
 * guard. A migration that changes it updates the hash here, in review.
 */
export const ALLOWED_LEDGER_VIEW = {
  name: 'analytics.ledger_monthly',
  md5: '4ccbf178fa4277f7f9c3eec70825d7b6',
} as const;

/**
 * The ledger's relations: every relation in `research`, and every partition (in `partitions`) of one.
 * A relation in `partitions` that is no partition of a month-partitioned table is reported too, so the
 * schema cannot hold a side table out of the guard's sight.
 */
const LEDGER_RELATIONS = `
  with recursive ledger(oid) as (
    select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'research'
    union
    select i.inhrelid from pg_inherits i join ledger l on l.oid = i.inhparent
  )
  select oid from ledger`;

/** The relation each catalog object belongs to: an index's table, a constraint's, a trigger's… */
const OWNER_OF = `
  select 'pg_class'::regclass as classid, c.oid as objid,
         coalesce((select x.indrelid from pg_index x where x.indexrelid = c.oid), c.oid) as rel
    from pg_class c
  union all select 'pg_constraint'::regclass, oid, conrelid from pg_constraint where conrelid <> 0
  union all select 'pg_attrdef'::regclass, oid, adrelid from pg_attrdef
  union all select 'pg_trigger'::regclass, oid, tgrelid from pg_trigger
  union all select 'pg_policy'::regclass, oid, polrelid from pg_policy
  union all select 'pg_rewrite'::regclass, oid, ev_class from pg_rewrite
  union all select 'pg_type'::regclass, oid, typrelid from pg_type where typrelid <> 0
  union all select 'pg_type'::regclass, a.oid, t.typrelid from pg_type a join pg_type t on t.oid = a.typelem
   where t.typrelid <> 0`;

export async function deidentificationViolations(d: Db): Promise<string[]> {
  const bad: string[] = [];
  // The rules below name measurement_lineages; without it they could not run, so report that alone.
  const { rows: lineageTable } = await d.query<{ t: string | null }>(
    `select to_regclass('public.measurement_lineages')::text as t`,
  );
  if (lineageTable[0]!.t === null)
    return ['public.measurement_lineages: missing (renamed or dropped)'];
  const { rows: cols } = await d.query<{ col: string; type: string }>(
    `select c.relname || '.' || a.attname as col, format_type(a.atttypid, a.atttypmod) as type
       from pg_attribute a join pg_class c on c.oid = a.attrelid
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'research' and c.relkind in ('r', 'p', 'v', 'm', 'f')
        and a.attnum > 0 and not a.attisdropped order by 1`,
  );
  const seen = new Set<string>();
  for (const { col, type } of cols) {
    seen.add(col);
    if (!(col in LEDGER_COLUMNS)) bad.push(`research.${col}: not an allowed ledger column`);
    else if (LEDGER_COLUMNS[col] !== type)
      bad.push(`research.${col}: is ${type}, allowed ${LEDGER_COLUMNS[col]}`);
  }
  for (const col of Object.keys(LEDGER_COLUMNS))
    if (!seen.has(col)) bad.push(`research.${col}: allowed but missing`);

  // Foreign keys declared on a ledger relation or one of its partitions (a clone the parent's key
  // made has conparentid set), named by the parents of both ends.
  const { rows: refs } = await d.query<{ r: string; internal: boolean }>(
    `with ledger as (${LEDGER_RELATIONS}),
          root as (
            select c.oid, coalesce((select p.oid from pg_inherits i join pg_class p on p.oid = i.inhparent
                                     where i.inhrelid = c.oid), c.oid) as root
              from pg_class c)
     select rn.nspname || '.' || rc.relname || ' → ' || fn.nspname || '.' || fc.relname as r,
            f.root in (select oid from ledger) as internal
       from pg_constraint k
       join root r on r.oid = k.conrelid join pg_class rc on rc.oid = r.root
       join pg_namespace rn on rn.oid = rc.relnamespace
       join root f on f.oid = k.confrelid join pg_class fc on fc.oid = f.root
       join pg_namespace fn on fn.oid = fc.relnamespace
      where k.contype = 'f' and k.conparentid = 0 and k.conrelid in (select oid from ledger)`,
  );
  for (const { r, internal } of refs)
    if (!internal && !LEDGER_REFERENCES.includes(r))
      bad.push(`${r}: the ledger may not reference a customer table`);

  // Every kind of relation, not only tables: a sequence or a composite type is a relation too, and a
  // sequence default on a ledger column would record insertion order.
  const { rows: strays } = await d.query<{ r: string }>(
    `select n.nspname || '.' || c.relname as r from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'partitions'
        and not exists (select 1 from pg_inherits i join pg_class p on p.oid = i.inhparent
                         where i.inhrelid = c.oid and p.relkind = 'p'
                           and p.relnamespace in ('public'::regnamespace, 'research'::regnamespace))
        and not exists (select 1 from pg_index x join pg_inherits i on i.inhrelid = x.indrelid
                         join pg_class p on p.oid = i.inhparent
                         where x.indexrelid = c.oid
                           and p.relnamespace in ('public'::regnamespace, 'research'::regnamespace))
      order by 1`,
  );
  for (const { r } of strays)
    bad.push(`${r}: \`partitions\` holds only partitions and their indexes`);
  const { rows: kinds } = await d.query<{ r: string; k: string }>(
    `select n.nspname || '.' || c.relname as r, c.relkind::text as k
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'research' and c.relkind not in ('r', 'p', 'i', 'I') order by 1`,
  );
  for (const { r, k } of kinds)
    bad.push(`${r}: \`research\` holds only tables and indexes (relkind ${k})`);

  const { rows: fns } = await d.query<{ f: string; h: string }>(
    `select p.oid::regprocedure::text as f, md5(pg_get_functiondef(p.oid)) as h
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'research' order by 1`,
  );
  for (const { f, h } of fns) {
    if (!Object.hasOwn(LEDGER_FUNCTIONS, f)) bad.push(`${f}: not an allowed ledger function`);
    else if (LEDGER_FUNCTIONS[f] !== h) bad.push(`${f}: its definition is not the allowed one`);
  }

  const { rows: triggers } = await d.query<{ t: string; rel: string; fn: string }>(
    `select t.tgname as t, t.tgrelid::regclass::text as rel, t.tgfoid::regproc::text as fn
       from pg_trigger t where not t.tgisinternal and t.tgrelid in (${LEDGER_RELATIONS}) order by 2, 1`,
  );
  for (const { t, rel, fn } of triggers)
    if (LEDGER_TRIGGERS[t] !== fn)
      bad.push(`${rel}: trigger ${t} (${fn}) is not an allowed ledger trigger`);

  // A rule is a side effect attached to the table, like a trigger; the ledger has none.
  const { rows: ruled } = await d.query<{ rel: string; rule: string }>(
    `select r.ev_class::regclass::text as rel, r.rulename as rule from pg_rewrite r
      where r.ev_class in (${LEDGER_RELATIONS}) and r.rulename <> '_RETURN' order by 1, 2`,
  );
  for (const { rel, rule } of ruled) bad.push(`${rel}: rule ${rule} is not allowed on the ledger`);

  // A function a CHECK, a policy or a default on the ledger calls runs on every write or read.
  const { rows: called } = await d.query<{ rel: string; f: string }>(
    `with ledger as (${LEDGER_RELATIONS}),
          owned as (
            select 'pg_constraint'::regclass as classid, oid, conrelid as rel from pg_constraint
            union all select 'pg_policy'::regclass, oid, polrelid from pg_policy
            union all select 'pg_attrdef'::regclass, oid, adrelid from pg_attrdef)
     select distinct o.rel::regclass::text as rel, d.refobjid::regprocedure::text as f
       from pg_depend d join owned o on o.classid = d.classid and o.oid = d.objid
      where d.refclassid = 'pg_proc'::regclass and o.rel in (select oid from ledger)
      order by 1, 2`,
  );
  for (const { rel, f } of called)
    if (!Object.hasOwn(LEDGER_FUNCTIONS, f))
      bad.push(`${rel}: calls ${f}, which is not an allowed ledger function`);

  // The two rules the checks above are instances of, read from pg_depend, whatever attaches the
  // object (a view, a key, a rule, a SQL-bodied function; a CHECK through an operator or a cast):
  // nothing outside the ledger depends on it but the link table's key; and the ledger's own objects
  // depend on nothing outside it but its two schemas, its functions, measurement_lineages and that key.
  const { rows: inbound } = await d.query<{ dep: string; target: string }>(
    `with ledger as (${LEDGER_RELATIONS}), owner_of as (${OWNER_OF})
     select pg_describe_object(d.classid, d.objid, d.objsubid) as dep,
            pg_describe_object(d.refclassid, d.refobjid, d.refobjsubid) as target
       from pg_depend d left join owner_of o on o.classid = d.classid and o.objid = d.objid
      where ((d.refclassid = 'pg_class'::regclass and d.refobjid in (select oid from ledger))
             -- A ledger table's row type, and its array type: a function returning ledger rows, a
             -- column holding one.
             or (d.refclassid = 'pg_type'::regclass and d.refobjid in (
                   select t.oid from pg_type t where t.typrelid in (select oid from ledger)
                   union select a.oid from pg_type a join pg_type t on t.oid = a.typelem
                    where t.typrelid in (select oid from ledger))))
        and (o.rel is null or o.rel not in (select oid from ledger))
        and not (o.rel = 'public.check_ledger_links'::regclass and d.classid = 'pg_constraint'::regclass
                 and (select contype from pg_constraint where oid = d.objid) = 'f')
        and not (d.classid = 'pg_class'::regclass
                 and (select relnamespace from pg_class where oid = d.objid) = 'pg_toast'::regnamespace)
      order by 1, 2`,
  );
  const { rows: allowedView } = await d.query<{ h: string | null }>(
    `select md5(pg_get_viewdef(to_regclass($1))) as h`,
    [ALLOWED_LEDGER_VIEW.name],
  );
  const viewHash = allowedView[0]?.h ?? null;
  const viewAllowed = viewHash === ALLOWED_LEDGER_VIEW.md5;
  if (viewHash !== null && !viewAllowed)
    bad.push(`${ALLOWED_LEDGER_VIEW.name}: its definition is not the allowed one`);
  for (const { dep, target } of inbound) {
    if (viewAllowed && dep === `rule _RETURN on view ${ALLOWED_LEDGER_VIEW.name}`) continue;
    bad.push(`${dep} depends on the ledger (${target})`);
  }
  const { rows: outbound } = await d.query<{ dep: string; target: string }>(
    `with ledger as (${LEDGER_RELATIONS}), owner_of as (${OWNER_OF})
     select pg_describe_object(d.classid, d.objid, d.objsubid) as dep,
            pg_describe_object(d.refclassid, d.refobjid, d.refobjsubid) as target
       from pg_depend d join owner_of o on o.classid = d.classid and o.objid = d.objid
       left join owner_of t on t.classid = d.refclassid and t.objid = d.refobjid
      where o.rel in (select oid from ledger)
        and not coalesce(t.rel in (select oid from ledger), false)
        and not coalesce(t.rel = 'public.measurement_lineages'::regclass, false)
        and not (d.refclassid = 'pg_namespace'::regclass
                 and d.refobjid in ('research'::regnamespace, 'partitions'::regnamespace))
        and not (d.refclassid = 'pg_proc'::regclass
                 and d.refobjid::regprocedure::text = any ($1::text[]))
        and not (t.rel = 'public.check_ledger_links'::regclass and d.refclassid = 'pg_constraint'::regclass
                 and (select contype from pg_constraint where oid = d.refobjid) = 'f')
      order by 1, 2`,
    [Object.keys(LEDGER_FUNCTIONS)],
  );
  for (const { dep, target } of outbound)
    bad.push(`${dep} depends on ${target}, outside the ledger`);
  const { rows: lineage } = await d.query<{ col: string; type: string }>(
    `select a.attname as col, format_type(a.atttypid, a.atttypmod) as type from pg_attribute a
      where a.attrelid = 'public.measurement_lineages'::regclass and a.attnum > 0 and not a.attisdropped
      order by a.attnum`,
  );
  const lineageSeen = new Set<string>();
  for (const { col, type } of lineage) {
    lineageSeen.add(col);
    if (!Object.hasOwn(LINEAGE_COLUMNS, col))
      bad.push(`public.measurement_lineages.${col}: not an allowed lineage column`);
    else if (LINEAGE_COLUMNS[col] !== type)
      bad.push(`public.measurement_lineages.${col}: is ${type}, allowed ${LINEAGE_COLUMNS[col]}`);
  }
  for (const col of Object.keys(LINEAGE_COLUMNS))
    if (!lineageSeen.has(col)) bad.push(`public.measurement_lineages.${col}: allowed but missing`);
  const { rows: lineageRefs } = await d.query<{ r: string }>(
    `select conname || ' → ' || confrelid::regclass::text as r from pg_constraint
      where conrelid = 'public.measurement_lineages'::regclass and contype = 'f' order by 1`,
  );
  for (const { r } of lineageRefs)
    bad.push(`public.measurement_lineages: ${r}: a lineage references nothing`);
  return bad;
}
