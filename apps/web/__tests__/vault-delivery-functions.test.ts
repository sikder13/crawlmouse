import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyAllMigrations,
  freshDb,
  readMigration,
  readRollback,
} from './helpers/pglite-migrations';

const MIGRATION = '20261229000008_sprint_vault_delivery_functions.sql';
const ROLLBACK = '20261229000008_sprint_vault_delivery_functions.revert.sql';
const NAMES = [
  'delivery_webhook_url_host',
  'read_client_slack_for_sending',
  'read_webhook_destination_for_sending',
  'rotate_webhook_signing_secret',
  'save_client_alert_route',
  'save_webhook_destination',
];

let db: PGlite;
beforeAll(async () => {
  db = await freshDb();
  await applyAllMigrations(db);
}, 300_000);
afterAll(async () => db?.close());

async function functions() {
  const { rows } = await db.query<{
    name: string;
    definer: boolean;
    anon: boolean;
    authenticated: boolean;
    service: boolean;
  }>(
    `select p.proname as name, p.prosecdef as definer,
            has_function_privilege('anon', p.oid, 'execute') as anon,
            has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
            has_function_privilege('service_role', p.oid, 'execute') as service
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = any($1::text[])
      order by p.proname`,
    [NAMES],
  );
  return rows;
}

// The same checks run in the rolled-back staging dry run. The block ends by raising CZ001,
// which removes every fixture row and returns the names of the checks that passed.
const BEHAVIOR = String.raw`
do $test$
declare
  a1 uuid := gen_random_uuid();
  a2 uuid := gen_random_uuid();
  af uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid();
  s2 uuid := gen_random_uuid();
  s3 uuid := gen_random_uuid();
  d1 uuid; d2 uuid; d3 uuid;
  r1 uuid; r2 uuid;
  j jsonb;
  x record;
  n integer;
  v_base integer;
  v_role text;
  v_call text;
  v_res jsonb := '[]'::jsonb;
  url1 text := 'https://healthy.lab.crawlmouse.com/hooks/one-' || replace(gen_random_uuid()::text,'-','');
  url2 text := 'https://fixme.lab.crawlmouse.com:8443/hooks/two-' || replace(gen_random_uuid()::text,'-','');
  k1 text := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
  k2 text := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
  k3 text := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
  sl1 text := 'https://hooks.slack.com/services/T0000/B0000/' || replace(gen_random_uuid()::text,'-','');
  sl2 text := 'https://hooks.slack.com/services/T0000/B0000/' || replace(gen_random_uuid()::text,'-','');
begin
  select count(*) into v_base from vault.secrets;

  insert into public.accounts(id,kind,name,state,tier,seat_limit,site_limit,state_history,internal,current_subscription_id)
  values
   (a1,'agency','vault dry run 1','agency','agency',5,10,'[{"state":"agency"}]',true,'sub_dryrun1'),
   (a2,'agency','vault dry run 2','agency','agency',5,10,'[{"state":"agency"}]',true,'sub_dryrun2'),
   (af,'personal','vault dry run free','free','free',1,1,'[{"state":"free"}]',true,null);
  insert into public.sites(id,account_id,host,paused_reason,client_name) values
   (s1,a1,'healthy.lab.crawlmouse.com','user',' Client One '),
   (s2,a1,'fixme.lab.crawlmouse.com','user','Client One'),
   (s3,a2,'healthy.lab.crawlmouse.com','user','Client One');

  perform set_config('role','service_role',true);

  j := public.save_webhook_destination(a1,null,'Default',url1,k1);
  d1 := (j->>'id')::uuid;
  if not (j->>'created')::boolean or j->>'url_host' <> 'healthy.lab.crawlmouse.com'
     or j->>'url_last4' <> right(url1,4)
     or position(url1 in j::text)>0 or position(k1 in j::text)>0 or position('vault' in j::text)>0 then
    raise exception 'FAIL create webhook';
  end if;
  v_res := v_res || '"create webhook returns only safe metadata"'::jsonb;

  select * into x from public.read_webhook_destination_for_sending(a1,s1);
  if x.destination_id is distinct from d1 or x.webhook_url is distinct from url1 or x.signing_secret is distinct from k1 then
    raise exception 'FAIL read webhook';
  end if;
  v_res := v_res || '"read webhook for sending"'::jsonb;

  j := public.save_webhook_destination(a1,s1,'Site',url2,k1,true,'urgent',false);
  d2 := (j->>'id')::uuid;
  select * into x from public.read_webhook_destination_for_sending(a1,s1);
  if x.destination_id is distinct from d2 or x.min_level <> 'urgent' or x.include_recovery then
    raise exception 'FAIL site override';
  end if;
  select * into x from public.read_webhook_destination_for_sending(a1,s1,d1);
  if x.destination_id is distinct from d1 then raise exception 'FAIL explicit destination'; end if;
  v_res := v_res || '"site override and explicit destination"'::jsonb;

  j := public.save_webhook_destination(p_account=>a1,p_site=>null,p_label=>'Renamed',p_destination=>d1);
  select * into x from public.read_webhook_destination_for_sending(a1,null);
  if (j->>'created')::boolean or (j->>'signing_changed')::boolean or x.webhook_url<>url1 or x.signing_secret<>k1 or x.label<>'Renamed' then
    raise exception 'FAIL preserve on update';
  end if;
  j := public.save_webhook_destination(a1,null,'Renamed',url2,k3);
  select * into x from public.read_webhook_destination_for_sending(a1,null);
  if not (j->>'signing_changed')::boolean or x.destination_id<>d1 or x.webhook_url<>url2 or x.signing_secret<>k3 then
    raise exception 'FAIL update both secrets';
  end if;
  v_res := v_res || '"update preserves or replaces secrets"'::jsonb;

  j := public.rotate_webhook_signing_secret(a1,d1,k2);
  select * into x from public.read_webhook_destination_for_sending(a1,null);
  if x.signing_secret<>k2 or x.webhook_url<>url2 or position(k2 in j::text)>0 then
    raise exception 'FAIL rotate';
  end if;
  v_res := v_res || '"rotate signing secret"'::jsonb;

  j := public.save_webhook_destination(a2,s3,'Other',url1,k1);
  d3 := (j->>'id')::uuid;

  for x in select * from (values
    ('rotate other account',format('select public.rotate_webhook_signing_secret(%L,%L,%L)',a2,d1,k3),'P0002'),
    ('update other account',format('select public.save_webhook_destination(p_account=>%L,p_site=>null,p_label=>%L,p_url=>%L,p_signing_secret=>%L,p_destination=>%L)',a2,'x',url1,k1,d1),'P0002'),
    ('save on other account site',format('select public.save_webhook_destination(%L,%L,%L,%L,%L)',a2,s1,'x',url1,k1),'P0002'),
    ('rotate same secret',format('select public.rotate_webhook_signing_secret(%L,%L,%L)',a1,d1,k2),'22023'),
    ('http URL',format('select public.save_webhook_destination(%L,null,%L,%L)',a1,'x','http://healthy.lab.crawlmouse.com/a'),'22023'),
    ('private IP URL',format('select public.save_webhook_destination(%L,null,%L,%L)',a1,'x','https://127.0.0.1/a'),'22023'),
    ('local URL',format('select public.save_webhook_destination(%L,null,%L,%L)',a1,'x','https://service.internal./a'),'22023'),
    ('credentials URL',format('select public.save_webhook_destination(%L,null,%L,%L)',a1,'x','https://user@healthy.lab.crawlmouse.com/a'),'22023'),
    ('short signing secret',format('select public.save_webhook_destination(%L,%L,%L,%L,%L)',a1,s2,'x',url1,'short'),'22023'),
    ('incomplete create',format('select public.save_webhook_destination(%L,%L,%L,%L)',a1,s2,'x',url1),'22023'),
    ('free account',format('select public.save_webhook_destination(%L,null,%L,%L,%L)',af,'x',url1,k1),'23514'),
    ('route other account site',format('select public.save_client_alert_route(%L,%L,null,%L)',a2,s1,sl1),'P0002'),
    ('route other account webhook',format('select public.save_client_alert_route(p_account=>%L,p_site=>%L,p_client_label=>null,p_slack_url=>%L,p_webhook_destination_id=>%L)',a1,s1,sl1,d3),'P0002'),
    ('unknown client',format('select public.save_client_alert_route(%L,null,%L,%L)',a1,'Nobody',sl1),'P0002'),
    ('non Slack URL',format('select public.save_client_alert_route(%L,%L,null,%L)',a1,s1,url1),'22023')
  ) t(name,statement,code)
  loop
    begin
      execute x.statement;
      raise exception 'FAIL accepted: %',x.name using errcode='XX001';
    exception when others then
      if sqlstate <> x.code then
        raise exception 'FAIL %: expected %, got % (%)',x.name,x.code,sqlstate,sqlerrm;
      end if;
    end;
  end loop;
  v_res := v_res || '"15 cross-account, invalid and unpaid writes refused"'::jsonb;

  if exists(select 1 from public.read_webhook_destination_for_sending(a2,null,d1))
     or exists(select 1 from public.read_webhook_destination_for_sending(a2,s1))
     or exists(select 1 from public.read_webhook_destination_for_sending(a1,s2,d2)) then
    raise exception 'FAIL cross-account read';
  end if;
  v_res := v_res || '"cross-account reads return nothing"'::jsonb;

  j := public.save_client_alert_route(a1,null,'client one',sl1,'#client',false,true,'urgent',array['client@example.com'],d1);
  r1 := (j->>'id')::uuid;
  if j->>'client_key'<>'client one' or j->>'slack_last4'<>right(sl1,4)
     or position(sl1 in j::text)>0 or position('vault' in j::text)>0 then
    raise exception 'FAIL create client route';
  end if;
  select * into x from public.read_client_slack_for_sending(a1,s1);
  if x.route_id is distinct from r1 or x.slack_url<>sl1 then raise exception 'FAIL read client group'; end if;

  j := public.save_client_alert_route(a1,s1,null,sl2);
  r2 := (j->>'id')::uuid;
  select * into x from public.read_client_slack_for_sending(a1,s1);
  if x.route_id is distinct from r2 or x.slack_url<>sl2 then raise exception 'FAIL site route'; end if;
  select * into x from public.read_client_slack_for_sending(a1,s2);
  if x.route_id is distinct from r1 then raise exception 'FAIL group fallback'; end if;
  if exists(select 1 from public.read_client_slack_for_sending(a2,s1))
     or exists(select 1 from public.read_client_slack_for_sending(a2,s3)) then
    raise exception 'FAIL cross-account Slack';
  end if;
  v_res := v_res || '"create and read client Slack routes in order"'::jsonb;

  j := public.save_client_alert_route(p_account=>a1,p_site=>null,p_client_label=>'CLIENT ONE',p_enabled=>true,p_route=>r1);
  select * into x from public.read_client_slack_for_sending(a1,s2);
  if (j->>'created')::boolean or x.slack_url<>sl1 or (j->>'webhook_destination_id')::uuid<>d1 then
    raise exception 'FAIL preserve Slack';
  end if;
  j := public.save_client_alert_route(p_account=>a1,p_site=>null,p_client_label=>'Client One',p_slack_url=>sl2);
  select * into x from public.read_client_slack_for_sending(a1,s2);
  if x.slack_url<>sl2 or (j->>'id')::uuid<>r1 then raise exception 'FAIL replace Slack'; end if;

  j := public.save_client_alert_route(p_account=>a1,p_site=>s1,p_client_label=>null,p_clear_slack=>true);
  if j->>'slack_last4' is not null or exists(select 1 from public.read_client_slack_for_sending(a1,s1)) then
    raise exception 'FAIL clear Slack';
  end if;
  j := public.save_client_alert_route(p_account=>a1,p_site=>s1,p_client_label=>null,p_slack_url=>sl1,p_enabled=>false);
  select * into x from public.read_client_slack_for_sending(a1,s1);
  if x.route_id is distinct from r1 then raise exception 'FAIL disabled site route'; end if;
  v_res := v_res || '"keep, replace and clear client Slack secret"'::jsonb;

  perform set_config('role','postgres',true);

  select count(*) into n from vault.secrets;
  if n <> v_base + 8 then raise exception 'FAIL secret count: %',n-v_base; end if;
  if exists(select 1 from public.webhook_destinations d
              where to_jsonb(d)::text like '%' || k1 || '%' or to_jsonb(d)::text like '%' || url1 || '%') then
    raise exception 'FAIL destination stores a secret';
  end if;
  v_res := v_res || '"updates add no secrets"'::jsonb;

  foreach v_role in array array['anon','authenticated','crawl_worker','research_retention'] loop
    foreach v_call in array array[
      format('select public.save_webhook_destination(%L,null,%L,%L,%L)',a1,'x',url1,k1),
      format('select public.rotate_webhook_signing_secret(%L,%L,%L)',a1,d1,k3),
      format('select * from public.read_webhook_destination_for_sending(%L)',a1),
      format('select public.save_client_alert_route(%L,%L,null,%L)',a1,s1,sl1),
      format('select * from public.read_client_slack_for_sending(%L,%L)',a1,s1),
      format('select public.delivery_webhook_url_host(%L)',url1)
    ] loop
      begin
        perform set_config('role',v_role,true);
        execute v_call;
        raise exception 'FAIL role allowed: %',v_role using errcode='XX001';
      exception when insufficient_privilege then
        null;
      end;
      perform set_config('role','postgres',true);
    end loop;
  end loop;
  v_res := v_res || '"anon, authenticated and worker roles refused on all functions"'::jsonb;

  perform set_config('role','service_role',true);
  perform public.save_webhook_destination(p_account=>a1,p_site=>s1,p_label=>'Site',p_enabled=>false);
  select * into x from public.read_webhook_destination_for_sending(a1,s1);
  if x.destination_id is distinct from d1 then raise exception 'FAIL disabled override'; end if;
  perform set_config('role','postgres',true);

  update public.sites set removed_at=now() where id=s1;
  perform set_config('role','service_role',true);
  if exists(select 1 from public.read_webhook_destination_for_sending(a1,s1))
     or exists(select 1 from public.read_webhook_destination_for_sending(a1,null,d2))
     or exists(select 1 from public.read_client_slack_for_sending(a1,s1)) then
    raise exception 'FAIL removed site';
  end if;
  perform set_config('role','postgres',true);

  update public.accounts set state='free',tier='free',current_subscription_id=null,
    state_history=state_history || '[{"state":"free"}]'::jsonb where id=a1;
  perform set_config('role','service_role',true);
  if exists(select 1 from public.read_webhook_destination_for_sending(a1,null))
     or exists(select 1 from public.read_client_slack_for_sending(a1,s2)) then
    raise exception 'FAIL downgrade';
  end if;
  perform set_config('role','postgres',true);

  update public.accounts set deleted_at=now() where id=a2;
  perform set_config('role','service_role',true);
  if exists(select 1 from public.read_webhook_destination_for_sending(a2,s3)) then
    raise exception 'FAIL deleted account';
  end if;
  perform set_config('role','postgres',true);
  v_res := v_res || '"disabled, removed, downgraded and deleted cases"'::jsonb;

  delete from public.accounts where id in (a1,a2,af);
  select count(*) into n from vault.secrets;
  if n <> v_base then raise exception 'FAIL cascade cleanup: %',n-v_base; end if;
  v_res := v_res || '"account deletion removes all test Vault secrets"'::jsonb;

  raise exception using errcode='CZ001',message=v_res::text;
end;
$test$;

`;

describe('Vault functions for webhooks and client Slack routes', () => {
  it('lets only service_role execute the delivery functions', async () => {
    const rows = await functions();
    expect(rows.map((r) => r.name)).toEqual(NAMES);
    for (const r of rows) {
      expect(r.anon, r.name).toBe(false);
      expect(r.authenticated, r.name).toBe(false);
      expect(r.service, r.name).toBe(r.name !== 'delivery_webhook_url_host');
      expect(r.definer, r.name).toBe(r.name !== 'delivery_webhook_url_host');
    }
  });

  it('creates, updates, rotates and reads within one account, and refuses other callers', async () => {
    let passed: string[] = [];
    try {
      await db.exec(BEHAVIOR);
    } catch (e) {
      const error = e as { code?: string; message?: string };
      if (error.code !== 'CZ001') throw e;
      passed = JSON.parse(error.message ?? '[]') as string[];
    }
    expect(passed).toHaveLength(13);
    const left = await db.query<{ n: number }>(
      `select ((select count(*) from public.webhook_destinations) +
              (select count(*) from public.client_alert_routes))::int as n`,
    );
    expect(left.rows[0]!.n).toBe(0);
  }, 60_000);

  it('rolls back only its own functions, keeping stored destinations and secrets', async () => {
    const other = await freshDb();
    try {
      await applyAllMigrations(other);
      const account = crypto.randomUUID();
      await other.query(
        `insert into public.accounts(id, kind, state, tier, seat_limit, site_limit, state_history, current_subscription_id)
          values ($1, 'agency', 'agency', 'agency', 5, 10, '[{"state":"agency"}]', 'sub_test')`,
        [account],
      );
      await other.query(`select public.save_webhook_destination($1, null, 'Default', $2, $3)`, [
        account,
        'https://healthy.lab.crawlmouse.com/hooks/' + crypto.randomUUID(),
        crypto.randomUUID() + crypto.randomUUID(),
      ]);
      const before = await other.query(
        `select id, url_vault_secret_id, signing_vault_secret_id from public.webhook_destinations`,
      );
      await other.exec(readRollback(ROLLBACK));
      const gone = await other.query<{ n: number }>(
        `select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = any($1::text[])`,
        [NAMES],
      );
      expect(gone.rows[0]!.n).toBe(0);
      const after = await other.query(
        `select id, url_vault_secret_id, signing_vault_secret_id from public.webhook_destinations`,
      );
      expect(after.rows).toEqual(before.rows);
      const secrets = await other.query<{ n: number }>(
        `select count(*)::int as n from vault.secrets where name like 'webhook_url:%' or name like 'webhook_signing:%'`,
      );
      expect(secrets.rows[0]!.n).toBe(2);
      await other.exec(readMigration(MIGRATION));
      const read = await other.query(
        `select destination_id from public.read_webhook_destination_for_sending($1)`,
        [account],
      );
      expect(read.rows).toHaveLength(1);
    } finally {
      await other.close();
    }
  }, 300_000);
});
