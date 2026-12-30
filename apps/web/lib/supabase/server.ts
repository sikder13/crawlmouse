import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { boundedFetch } from './bounded-fetch';
import { cookieMethodsFor } from './cookie-methods';
import { countedFetch, countedSession } from './request-recorder';

/**
 * The caller's own client, from the request's session cookie. React's `cache()` keeps it for one
 * server render, so a layout and its page share it; the next request makes its own. A route handler
 * has no such render, and each call there makes a client, as before.
 */
export const supabaseServer = cache(async () => {
  const cookieStore = await cookies();
  const client = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    // Its reads are bounded and asked once more (bounded-fetch.ts); writes are not. The counter
    // (request-recorder.ts, staging only) sits inside the bound, so it sees each attempt.
    {
      cookies: cookieMethodsFor(cookieStore),
      global: { fetch: boundedFetch(countedFetch('user')) },
    },
  );
  return countedSession(client);
});
