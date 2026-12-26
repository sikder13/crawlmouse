import type { SiteCheckStatus } from '../../../../lib/v2/view/first-check';

/** The least time between two questions about a site's check while it is under way. */
export const CHECK_POLL_MS = 10_000;

/** The answer of `GET /api/sites/[id]/status`, or null when it did not give one. */
export async function askStatus(
  siteId: string,
  signal: AbortSignal,
): Promise<SiteCheckStatus | null> {
  try {
    const res = await fetch(`/api/sites/${siteId}/status`, { cache: 'no-store', signal });
    if (!res.ok) return null;
    const body = (await res.json()) as Partial<SiteCheckStatus> | null;
    return typeof body?.now === 'string' && body.check !== undefined
      ? {
          now: body.now,
          check: body.check,
          ...(typeof body.place === 'number' && { place: body.place }),
        }
      : null;
  } catch {
    return null;
  }
}
