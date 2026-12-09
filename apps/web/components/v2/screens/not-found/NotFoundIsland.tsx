'use client';

import type { ComponentType } from 'react';
import dynamic from 'next/dynamic';
import { NOT_FOUND_COPY as COPY } from '@/lib/v2/copy/not-found';

/**
 * What a 404 says while the v2 screen's chunk loads on a client-side move to it, and in its place when
 * that chunk cannot load. A 404 opened by its address arrives drawn in full from the server.
 */
function NotFoundFallback() {
  return (
    <main>
      <h1>{COPY.title}</h1>
      <p>{COPY.lead}</p>
      {COPY.links.map((l) => (
        <a key={l.href} href={l.href}>
          {l.label}
        </a>
      ))}
    </main>
  );
}

// Rendered on the server too (note 133): the 404 arrives drawn, header, footer and form, in the
// HTML. The `import()` sits directly in the loader so next/dynamic can see which module it loads and
// link that module's stylesheets with the server HTML; they still load on a 404 and nowhere else. A
// chunk that cannot load (a dropped connection, a stale deployment) gives the plain 404 instead of
// the global error page.
const Screen = dynamic(
  () =>
    import('./NotFoundScreen')
      .then((m): ComponentType => m.NotFoundScreen)
      .catch(() => NotFoundFallback),
  { loading: NotFoundFallback },
);

/**
 * The site's 404 (RC-20). Next serialises the root `not-found` into the payload of every page, so
 * this holds only the words above and a client reference: the shell, its footer and the v2
 * stylesheets come with a 404 that is actually shown (measured on a production build, B question
 * 013), drawn in its server HTML since note 133.
 */
export function NotFoundIsland() {
  return <Screen />;
}
