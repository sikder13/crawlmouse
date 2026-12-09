'use client';

import { useEffect, useState } from 'react';
import type { TocEntry } from './longform';
import styles from '@/components/v2/longform/longform.module.css';

/** How far below the top of the window a heading counts as the one being read: under the header. */
const READ_LINE = 120;

/**
 * "On this page" at 1040px and wider: the page's sections, the one being read marked with
 * `aria-current="location"`. The list is in the server's HTML; only the mark needs the script.
 */
export function ContentsRail({ entries }: { entries: readonly TocEntry[] }) {
  const [current, setCurrent] = useState<string | null>(null);

  useEffect(() => {
    const headings = entries
      .map((e) => document.getElementById(e.id))
      .filter((h): h is HTMLElement => h !== null);
    if (headings.length === 0) return;
    let frame = 0;
    const mark = () => {
      frame = 0;
      let here = headings[0]!;
      for (const h of headings) if (h.getBoundingClientRect().top < READ_LINE) here = h;
      setCurrent(here.id);
    };
    const onScroll = () => {
      if (frame === 0) frame = requestAnimationFrame(mark);
    };
    mark();
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', onScroll, { passive: true });
    return () => {
      removeEventListener('scroll', onScroll);
      removeEventListener('resize', onScroll);
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, [entries]);

  return (
    <nav className={styles.toc} aria-label="On this page" data-v2-contents="rail">
      <p className={styles.tocHead}>On this page</p>
      <ol>
        {entries.map((e) => (
          <li key={e.id}>
            <a href={`#${e.id}`} aria-current={current === e.id ? 'location' : undefined}>
              {e.text}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
