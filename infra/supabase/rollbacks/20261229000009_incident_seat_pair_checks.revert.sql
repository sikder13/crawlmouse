-- Rollback for 20261229000009_incident_seat_pair_checks.
-- Restores the original checks, which require the seat and its time to be both set or both empty.
-- It fails if an incident keeps a time whose seat was deleted; such a row must be settled first.
-- With the original checks back, deleting a seat that acknowledged or accepted an incident fails
-- again, so turn V2_INCIDENT_ALERTS off before applying this rollback.

set local lock_timeout = '5s';

alter table public.incidents drop constraint if exists incidents_ack_pair;
alter table public.incidents add constraint incidents_ack_pair
  check ((acknowledged_by is null) = (acknowledged_at is null));

alter table public.incidents drop constraint if exists incidents_accept_pair;
alter table public.incidents add constraint incidents_accept_pair
  check ((accepted_by is null) = (accepted_at is null));
