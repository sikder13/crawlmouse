import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { boundedFetch } from './bounded-fetch';
import { cookieMethodsFor } from './cookie-methods';

export async function supabaseServer() {
  const cookieStore = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    // Its reads are bounded and asked once more (bounded-fetch.ts); writes are not.
    { cookies: cookieMethodsFor(cookieStore), global: { fetch: boundedFetch() } },
  );
}
