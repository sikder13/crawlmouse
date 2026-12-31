/**
 * The switch to an incident's own account (issue #803): its two addresses, the incident's page and the
 * route beside it that records the account and sends the reader back, and which requests that route
 * acts on. An address is built here from the incident's id and one of the two confirmation words, so
 * nothing else of a link is carried, and it names no account and no host.
 */
import { isId } from '../account/route';

/** The word of the confirmation a link asks for, as `confirmParam` reads it, or null for none. */
type Word = 'acknowledge' | 'intended' | null;

function address<P extends '' | '/workspace'>(id: string, path: P, word: Word) {
  if (!isId(id)) throw new RangeError('incident-workspace: not an incident id');
  return `/alerts/${id}${path}${word === null ? '' : `?confirm=${word}`}` as const;
}

/** The incident's page, with the confirmation the link asked for. */
export const incidentPath = (id: string, word: Word) => address(id, '', word);

/** The route that switches to the incident's account and goes on to `incidentPath`. */
export const incidentWorkspacePath = (id: string, word: Word) => address(id, '/workspace', word);

/** What a browser or the router puts on a request made before the person has asked for the page. */
const ROUTER_PREFETCH = ['next-router-prefetch', 'next-router-segment-prefetch'];
const PURPOSE = ['purpose', 'sec-purpose', 'x-purpose', 'x-moz'];

/** Whether a request is a prefetch or a prerender. */
export const isSpeculative = (headers: Headers): boolean =>
  ROUTER_PREFETCH.some((name) => headers.has(name)) ||
  PURPOSE.some((name) => /prefetch|prerender/i.test(headers.get(name) ?? ''));

/** Whether a browser made the request to show its answer as the page: not a fetch, a frame or an image. */
export const isDocumentNavigation = (headers: Headers): boolean =>
  headers.get('sec-fetch-mode') === 'navigate' && headers.get('sec-fetch-dest') === 'document';
