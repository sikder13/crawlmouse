-- Rollback for 20261230000002_account_frame_function.
-- Drops only the function that migration added. It holds no data.
-- Unset V2_ACCOUNT_FRAME_FN and redeploy the web app before applying this rollback: with the switch
-- on, every signed-in page calls the function.

set local lock_timeout = '5s';

drop function if exists public.account_frame(uuid);

notify pgrst, 'reload schema';
