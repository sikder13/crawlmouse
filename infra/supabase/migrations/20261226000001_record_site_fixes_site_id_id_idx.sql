-- Record the index public.site_fixes_site_id_id_idx, which already exists on production.
-- It was applied directly on December 25, 2026, after the owner approved it, and no migration
-- file recorded it. This file records it so the code and the database agree.
--
-- On production the index already exists, so this statement changes nothing there.
-- On a database that does not have it, this creates it.
--
-- Revert: infra/supabase/rollbacks/20261226000001_record_site_fixes_site_id_id_idx.revert.sql.

create index if not exists site_fixes_site_id_id_idx on public.site_fixes (site_id, id);
