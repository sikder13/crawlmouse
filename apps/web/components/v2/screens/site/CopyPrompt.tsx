'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '../../Button';
import { SITE_COPY } from '../../../../lib/v2/copy/site';
import styles from '../segment/SegmentScreen.module.css';

const SAY = SITE_COPY.copyPrompt;

/** How long the "Copied" notice stays, as `CopyText` keeps it. */
const NOTICE_MS = 3000;

/** The prompt `href` answers with, or the sentence that says why there is none. */
async function promptAt(href: string): Promise<{ prompt: string } | { problem: string }> {
  try {
    const res = await fetch(href, { headers: { accept: 'application/json' } });
    if (res.status === 402) return { problem: SAY.paywall };
    if (res.status === 404) return { problem: SAY.none };
    if (!res.ok) return { problem: SAY.failed };
    const { prompt } = (await res.json()) as { prompt?: unknown };
    return typeof prompt === 'string' && prompt !== '' ? { prompt } : { problem: SAY.failed };
  } catch {
    return { problem: SAY.failed };
  }
}

/**
 * The site page's "Copy all as one prompt" (issue #683). The page does not hold the packets: a press
 * fetches the prompt (`GET /api/sites/[id]/fixes-prompt`) and copies it. The status region says
 * "Copied", or why nothing was, which stays until the next press.
 */
export function CopyPrompt({ href, children }: { href: string; children: string }) {
  const [notice, setNotice] = useState('');
  const busy = useRef(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    if (busy.current) return;
    busy.current = true;
    window.clearTimeout(timer.current);
    setNotice(SAY.copying);
    const answer = await promptAt(href);
    if ('problem' in answer) {
      setNotice(answer.problem);
    } else {
      try {
        if (!navigator.clipboard) throw new Error('no clipboard API');
        await navigator.clipboard.writeText(answer.prompt);
        setNotice(SAY.copied);
        timer.current = window.setTimeout(() => setNotice(''), NOTICE_MS);
      } catch {
        setNotice(SAY.refused);
      }
    }
    busy.current = false;
  };

  return (
    <>
      <Button variant="quiet" size="sm" onClick={() => void copy()}>
        {children}
      </Button>
      <span role="status" className={styles.notice}>
        {notice}
      </span>
    </>
  );
}
