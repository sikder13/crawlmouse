import { resultChecks, type AccountView } from './account';

/** A queued large audit and its place in line, as the dashboard shows it. */
export interface InLineCheck {
  siteId: string;
  checkId: string;
  host: string;
  /** The site already has a saved result. */
  recheck: boolean;
  /** 1 for the next to start. */
  place: number;
}

/** The account's checks in line at `v.now`, the next to start first; `places` is `readPlaces`'s. */
export function inLineChecks(
  v: AccountView,
  places: ReadonlyMap<string, number> = new Map(),
): InLineCheck[] {
  return v.inFlight
    .flatMap((f): InLineCheck[] => {
      const place = places.get(f.checkId);
      const site = v.d.sites.find((s) => s.id === f.siteId);
      if (f.status !== 'queued' || place === undefined || !site) return [];
      const recheck = resultChecks(v, site.id).length > 0;
      return [{ siteId: site.id, checkId: f.checkId, host: site.host, recheck, place }];
    })
    .sort((a, b) => a.place - b.place);
}
