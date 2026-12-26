'use client';

import { IN_LINE_COPY } from '../../../../lib/v2/copy/in-line';
import type { InFlight } from '../../../../lib/v2/view/account';
import { firstCheckText, type SiteCheckStatus } from '../../../../lib/v2/view/first-check';
import type { FirstCheckView, SiteView } from '../../../../lib/v2/view/site';
import { ActionControl } from '../account/ActionControl';
import { Facts } from '../account/Facts';
import shared from '../account/AccountScreen.module.css';
import { useCheckNow } from './CheckNow';
import styles from './SiteScreen.module.css';

/**
 * The place in line of the page's check (issue #588): the latest answer's, else the one the page was
 * built with. An answer with none says the check is in no line now.
 */
function InLine({ now, built }: { now: SiteCheckStatus | null; built: number | undefined }) {
  const place = now ? now.place : built;
  return place === undefined ? null : (
    <p className={styles.inLine} data-v2-addition="" data-v2-in-line="site">
      {IN_LINE_COPY.site(place)}
    </p>
  );
}

/**
 * The first check's head: as the page was built, then as the latest answer about the check has it
 * (`CheckNow`). The title and the actions are the page's own.
 */
export function FirstCheckHead({
  data,
}: {
  data: Pick<FirstCheckView, 'title' | 'line' | 'state' | 'actions' | 'facts' | 'live' | 'place'>;
}) {
  const now = useCheckNow(data.live?.checkId);
  const { state, line, facts } = now && data.live ? firstCheckText(data.live, now) : data;
  return (
    <div className={styles.head}>
      <header className={shared.header} data-v2-addition="" data-v2-first-check={state}>
        <div>
          <h1 className={shared.title}>{data.title}</h1>
          <div className={shared.line}>{line}</div>
          <InLine now={now} built={data.place} />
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
 * The site page's head. While a check runs, its line and its card say where the check is, as the
 * page was built and then as the latest answer about the check has it.
 */
export function SiteHead({ header }: { header: SiteView['header'] }) {
  const now = useCheckNow(header.live?.checkId);
  const { line, facts } =
    (now && header.live?.byStatus[now.check.status as InFlight['status']]) || header;
  return (
    <div className={styles.head}>
      <header className={shared.header}>
        <div>
          <h1 className={shared.title} data-v2-verdicts={header.verdicts.join(' ') || undefined}>
            {header.title}
          </h1>
          <div className={shared.line}>{line}</div>
          <InLine now={now} built={header.place} />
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
