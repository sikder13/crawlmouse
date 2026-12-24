'use client';

import { useState } from 'react';
import { Button } from '../../Button';
import { VisuallyHidden } from '../../VisuallyHidden';
import { SITE_COPY } from '../../../../lib/v2/copy/site';
import type { SettingSecret } from '../../../../lib/v2/view/site';
import { CopyText } from '../segment/CopyText';
import styles from './SiteScreen.module.css';

/**
 * A setting whose text holds a credential: masked until Show is pressed, and again on Hide. Copy
 * takes the full address, masked or not. The text is left out of session recordings either way:
 * `ph-no-capture` is the recorder's class for an element it leaves out of a recording and of
 * autocapture; `data-ph-mask` is the selector this project's recorder masks
 * (instrumentation-client.ts).
 */
export function SecretValue({
  value,
  secret,
  className,
}: {
  value: string;
  secret: SettingSecret;
  className: string;
}) {
  const [shown, setShown] = useState(false);
  const C = SITE_COPY.secret;
  return (
    <div className={styles.secret}>
      <span className={`${className} ph-no-capture`} data-ph-mask="" data-v2-secret="">
        {shown ? value : value.replaceAll(secret.address, secret.masked)}
      </span>
      <span className={styles.secretActions}>
        <Button variant="quiet" size="sm" onClick={() => setShown((s) => !s)}>
          {shown ? C.hide : C.show}
          <VisuallyHidden>{` ${secret.what}`}</VisuallyHidden>
        </Button>
        {secret.copy ? <CopyText text={secret.address}>{C.copy}</CopyText> : null}
      </span>
    </div>
  );
}
