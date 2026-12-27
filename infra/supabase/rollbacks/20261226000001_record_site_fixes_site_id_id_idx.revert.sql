-- Revert of infra/supabase/migrations/20261226000001_record_site_fixes_site_id_id_idx.sql.
--
-- Do not run this on production while the fix reads depend on site_fixes_site_id_id_idx.
-- That index is in use on production and helps the read that was timing out. Dropping it
-- would remove that help. This file exists so the recorded migration has a rollback.

drop index if exists public.site_fixes_site_id_id_idx;
