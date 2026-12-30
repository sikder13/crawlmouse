/**
 * The address of an agency's client list (the matrix), which every link and redirect that means the
 * list uses. With V2_AGENCY_TODAY on for the reader the Today board takes /agency, and the list is
 * read beside it at `?view=clients`; with it off, the list is /agency. Read on the server: the
 * switch is not in a browser's bundle.
 */
import { agencyTodayOn } from '../sprint-switch';
import { AGENCY_NAV, EVERY_CLIENT_HREF } from './account-actions';

/** Where `userId` reads the client list; null, a reader not known, has the switch only when it is on for all. */
export const clientListHref = (userId: string | null): string =>
  agencyTodayOn(userId) ? EVERY_CLIENT_HREF : AGENCY_NAV[0].href;
