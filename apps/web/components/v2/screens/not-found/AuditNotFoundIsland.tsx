'use client';

import type { ComponentType } from 'react';
import dynamic from 'next/dynamic';
import { AUDIT_NOT_FOUND_COPY as COPY } from '@/lib/v2/copy/not-found';

/** What the page says before the v2 screen has loaded, and all it says without JavaScript. */
function AuditNotFoundFallback() {
  return (
    <main>
      <h1>{COPY.title}</h1>
      <p>{COPY.lead}</p>
      <p>{COPY.reasons.rows[0].text}</p>
      <a href={COPY.primary.href}>{COPY.primary.label}</a>
    </main>
  );
}

/** The v2 screen, or the plain page when its chunk cannot load (as the root 404's island does). */
export const loadAuditNotFoundScreen = (
  load: () => Promise<{ AuditNotFoundScreen: ComponentType }> = () =>
    import('./AuditNotFoundScreen'),
): Promise<ComponentType> =>
  load()
    .then((m) => m.AuditNotFoundScreen)
    .catch(() => AuditNotFoundFallback);

const Screen = dynamic(() => loadAuditNotFoundScreen(), {
  ssr: false,
  loading: AuditNotFoundFallback,
});

/**
 * An audit or fix the reader cannot see. Its route sits under `/audit/[id]`, which serves v1's 404
 * with V2_CHECKS_PUBLIC off; a static edge to the v2 screen would link the v2 stylesheets there too
 * (commit 7070000f6). So the route holds only these words and a client reference, and the shell
 * and its stylesheets load when the page is actually shown, as the root 404 does (NotFoundIsland).
 */
export function AuditNotFoundIsland() {
  return <Screen />;
}
