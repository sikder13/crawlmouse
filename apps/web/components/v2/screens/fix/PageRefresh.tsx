'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';

const Refresh = createContext<() => void>(() => {});

/**
 * Lets the live fix page's controls ask for the page's server-drawn parts again without a reload
 * (issue #617): the proof card is drawn on the server, so the status line's poll asks for it when it
 * reads a re-check's result. Outside this provider, as in a preview, asking does nothing.
 */
export function PageRefresh({ children }: { children: ReactNode }) {
  const router = useRouter();
  return <Refresh.Provider value={() => router.refresh()}>{children}</Refresh.Provider>;
}

export const usePageRefresh = () => useContext(Refresh);
