-- Sprint DB Change 8: let a seat, or its account, be deleted after that seat acknowledged or
-- accepted an incident.
-- Prerequisite: 20261229000001_ticket_0b_shared_record, which creates public.incidents.
-- Rollback: infra/supabase/rollbacks/20261229000009_incident_seat_pair_checks.revert.sql.
--
-- acknowledged_by and accepted_by reference public.seats with on delete set null. The original
-- checks required the seat and its time to be both set or both empty, so the set null refused the
-- delete once a seat had acknowledged or accepted an incident, and account erasure failed with it.
-- The new checks still refuse a seat with no time. They allow a time whose seat was deleted, which
-- keeps the record that someone acknowledged or accepted the incident.

set local lock_timeout = '5s';

alter table public.incidents drop constraint if exists incidents_ack_pair;
alter table public.incidents add constraint incidents_ack_pair
  check (acknowledged_by is null or acknowledged_at is not null);

alter table public.incidents drop constraint if exists incidents_accept_pair;
alter table public.incidents add constraint incidents_accept_pair
  check (accepted_by is null or accepted_at is not null);
