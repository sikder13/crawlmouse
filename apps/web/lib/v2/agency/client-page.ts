/**
 * What `/agency/clients/[siteId]` and its before-and-after page open for the request being served
 * (issue #733): the caller's session, who they are, and the client the address names. The layout and
 * the page both ask, and React's `cache` answers the second one from the first within a request. It
 * writes nothing.
 */
import 'server-only';
import { cache } from 'react';
import { supabaseServer } from '../../supabase/server';
import { siteOfCaller } from '../account/pages';
import { isId } from '../account/route';

/**
 * `site` is null when the client is not the caller's to open: a malformed id, no such site, a removed
 * one, one their seat does not cover, or a staging copy on an Agency account. A staging copy on an
 * account below Agency is returned, since that page is the gate. It is null for a signed-out caller
 * too (`user` null), with no site read.
 */
export const openClient = cache(async (siteId: string) => {
  const session = await supabaseServer();
  const {
    data: { user },
  } = await session.auth.getUser();
  if (!user || !isId(siteId)) return { session, user, site: null };
  const site = await siteOfCaller(session, user.id, siteId, new Date());
  const copy = site !== null && site.staging && site.tier === 'agency';
  return { session, user, site: copy ? null : site };
});
