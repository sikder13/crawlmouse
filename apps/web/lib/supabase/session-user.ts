/**
 * The request's session client and the user it is signed in as, or null. The user is the Auth
 * server's answer (`auth.getUser()`), asked once per server render: React's `cache()` drops it with
 * the request. The two come together, so a caller reads as the client that was checked.
 */
import 'server-only';
import { cache } from 'react';
import { supabaseServer } from './server';

export const sessionUser = cache(async () => {
  const session = await supabaseServer();
  const {
    data: { user },
  } = await session.auth.getUser();
  return { session, user };
});
