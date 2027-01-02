'use client';

import { firstCheckText } from '../../../../lib/v2/view/first-check';
import type { FirstCheckView, SiteView } from '../../../../lib/v2/view/site';
import { underWayHead, type UnderWayStatus } from '../../../../lib/v2/view/under-way';
import { ActionControl } from '../account/ActionControl';
import { Facts } from '../account/Facts';
import shared from '../account/AccountScreen.module.css';
import { useCheckNow } from './CheckNow';
import styles from './SiteScreen.module.css';

/**
 * The first check's head: as the page was built, then as the latest answer about the check has it
 * (`CheckNow`). The title and the actions are the page's own.
 */
export function FirstCheckHead({
  data,
}: {
  data: Pick<FirstCheckView, 'title' | 'line' | 'state' | 'actions' | 'facts' | 'live'>;
}) {
  const now = useCheckNow(data.live?.checkId);
  const { state, line, facts } = now && data.live ? firstCheckText(data.live, now) : data;
  return (
    <div className={styles.head}>
      <header className={shared.header} data-v2-addition="" data-v2-first-check={state}>
        <div>
          <h1 className={shared.title}>{data.title}</h1>
          <div className={shared.line}>{line}</div>
        </div>
        <div className={shared.actions}>
          {data.actions.map((a) => (
            <ActionControl key={a.label} action={a} size="md" />
          ))}
        </div>
      </header>
      {facts ? <Facts title={facts.title} rows={facts.rows} data-v2-site-facts="" /> : null}
    </div>
  );
}

/**
 * The site page's head. While a check is under way, its title, line and card say where the check is,
 * as the page was built and then as the latest answer about the check has it.
 */
export function SiteHead({ header }: { header: SiteView['header'] }) {
  const now = useCheckNow(header.live?.checkId);
  const { title, line, facts } =
    now && header.live
      ? underWayHead(header.live, {
          status: now.check.status as UnderWayStatus,
          until: now.check.deferred_until,
        })
      : header;
  return (
    <div className={styles.head}>
      <header className={shared.header}>
        <div>
          <h1 className={shared.title} data-v2-verdicts={header.verdicts.join(' ') || undefined}>
            {title}
          </h1>
          <div className={shared.line}>{line}</div>
        </div>
        <div className={shared.actions}>
          {header.actions.map((a) => (
            <ActionControl key={a.label} action={a} size="md" />
          ))}
        </div>
      </header>
      <Facts title={facts.title} rows={facts.rows} data-v2-site-facts="" />
    </div>
  );
}
