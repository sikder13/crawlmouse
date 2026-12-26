'use client';

import { createContext, useContext } from 'react';
import type { SiteCheckStatus } from '../../../../lib/v2/view/first-check';

/** The latest answer about the site's check under way, or null where none has come (a preview). */
const CheckNow = createContext<SiteCheckStatus | null>(null);

export const CheckNowProvider = CheckNow.Provider;

/** The latest answer about this check; null for none yet, and for an answer about another check. */
export function useCheckNow(
  checkId: string | undefined,
): (SiteCheckStatus & { check: NonNullable<SiteCheckStatus['check']> }) | null {
  const status = useContext(CheckNow);
  return status?.check && status.check.id === checkId ? { ...status, check: status.check } : null;
}
