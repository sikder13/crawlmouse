import type { FullRenderControlView } from '../../../../lib/v2/account/full-render-view';
import { ActionControl } from '../account/ActionControl';
import styles from './FullRenderControl.module.css';

/**
 * Row 17's full render on the site page and the Without-JS page (CTO notes 064, 065): for Pro and
 * Agency, "Render every page, up to 500 pages a run" with the month's count left and the request, or
 * the reason it cannot be asked now, and what the site's last full render did (CTO note 103); for
 * Free, the plan line and no control.
 */
export function FullRenderControl({ data }: { data: FullRenderControlView }) {
  if (data.kind === 'plan') {
    return (
      <p className={styles.line} data-v2-addition="" data-v2-full-render="plan">
        {data.line}
      </p>
    );
  }
  return (
    <div className={styles.panel} data-v2-addition="" data-v2-full-render="control">
      <div>
        <div className={styles.title}>{data.title}</div>
        <p className={styles.line}>
          {data.left}
          {data.disabled ? `. ${data.disabled}` : ''}
        </p>
        {data.note ? (
          <p className={styles.line} data-v2-full-render="last">
            {data.note}
          </p>
        ) : null}
      </div>
      {data.action ? <ActionControl action={data.action} size="sm" /> : null}
    </div>
  );
}
