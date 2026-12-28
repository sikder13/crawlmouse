-- Staging only. Do not run on production.
-- Project: crawlmouse-staging (qfgkrnnjuiasahspavbc)
-- Site: d06a17c5-ad75-4cfe-bbb2-379c00b5e679 large.lab.crawlmouse.com
-- Account: cmlab2 Agency 083f6a7d-884a-4345-aa79-ce3a3758b957
-- No secrets in this file.
--
-- Seed: copy the site's lowest-numbered existing fix into 3,000 new rows,
-- numbers 48 through 3047, fingerprints ce75556f00000001 through ce75556f00000bb8.
-- Fingerprints must match ^[0-9a-f]{16}$.
--
-- Run the seed only when the site has its original 47 rows.
-- Leave the seeded rows until the #556 re-measure is done.
-- Then run the delete and confirm the site is back to 47 fixes.

-- seed
insert into site_fixes (
  site_id, fingerprint, number, type, section, title, detail,
  recommendation_class, status, last_state, last_measured_check_id,
  first_seen_check_id, confidence, affected_pages, template_key,
  crawler_uas, rank, effect, effort, before_after, packet, gone
)
select
  src.site_id,
  'ce75556f' || lpad(to_hex(n - 47), 8, '0'),
  n,
  src.type, src.section, src.title, src.detail,
  src.recommendation_class, src.status, src.last_state, src.last_measured_check_id,
  src.first_seen_check_id, src.confidence, src.affected_pages, src.template_key,
  src.crawler_uas, src.rank, src.effect, src.effort, src.before_after, src.packet, src.gone
from site_fixes src
cross join generate_series(48, 3047) as n
where src.site_id = 'd06a17c5-ad75-4cfe-bbb2-379c00b5e679'
  and src.number = 1
  and not exists (
    select 1 from site_fixes existing
    where existing.site_id = src.site_id
      and existing.fingerprint like 'ce75556f%'
  );

-- delete, only after the re-measure
-- delete from site_fixes
-- where site_id = 'd06a17c5-ad75-4cfe-bbb2-379c00b5e679'
--   and fingerprint like 'ce75556f%';
