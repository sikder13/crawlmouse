import type { ReactNode } from 'react';
import { TIMELINE_COPY as COPY } from '../../../../lib/v2/copy/timeline';
import { WATCHED_PAGES_COPY } from '../../../../lib/v2/copy/watched-pages';
import { TIMELINE_PATH, type TimelineScreenView } from '../../../../lib/v2/view/timeline-screen';
import { watchedPagesHref } from '../../../../lib/v2/view/watched-pages';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { Select } from '../../Select';
import { TimelineTable } from '../../shared/TimelineTable';
import { AccountFrame } from '../account/AccountFrame';
import { CardHead } from '../account/parts';
import shared from '../account/AccountScreen.module.css';
import { CrawlerStrip } from './CrawlerStrip';
import { RobotsDiffCard } from './RobotsDiffCard';
import { TimelineHeadline } from './TimelineHeadline';
import styles from './TimelineScreen.module.css';

/** The days shown before the reader asks for the earlier ones. */
export const NEWEST_DAYS = 14;

/**
 * One site's Timeline (issue #696): what is wrong or how today went, each crawler's access day by
 * day, the newest robots.txt change, then a row for each day. Free keeps no history and shows none.
 */
export function TimelineScreen({
  data,
  checkNow,
}: {
  data: TimelineScreenView;
  /**
   * The "Check now" control, drawn on a watched site only. It keeps one place in every state, so the
   * refresh that follows a look does not take away the line it is announcing.
   */
  checkNow?: ReactNode;
}) {
  const { site, view } = data;
  const earlier = view?.rows.slice(NEWEST_DAYS) ?? [];
  const { opened } = data;
  const picker = site !== null && site.options.length > 1;
  const check = view && view.state !== 'free' ? checkNow : null;
  const watched = site && view && view.state !== 'free' ? watchedPagesHref(site.id) : null;
  return (
    <AccountFrame shell={data.shell}>
      {picker || check || watched ? (
        <div className={styles.top}>
          {picker ? (
            <form method="get" action={TIMELINE_PATH} className={styles.pick}>
              <Select
                id="timeline-site"
                label={COPY.site.label}
                name="site"
                options={site.options}
                defaultValue={site.id}
              />
              <Button type="submit" variant="quiet">
                {COPY.site.show}
              </Button>
            </form>
          ) : null}
          {check}
          {watched ? (
            <a href={watched} className={styles.watched}>
              {WATCHED_PAGES_COPY.link}
            </a>
          ) : null}
        </div>
      ) : null}

      <TimelineHeadline data={data} />

      {site && view && view.state !== 'free' ? (
        <>
          <CrawlerStrip strip={view.strip} start={view.stripStart} days={view.daysShown} />
          {view.robots ? <RobotsDiffCard change={view.robots} host={site.host} /> : null}
          <Card as="section" className={shared.panel}>
            <CardHead title={COPY.daysTitle} />
            <TimelineTable
              days={view.rows.slice(0, NEWEST_DAYS)}
              label={COPY.daysTitle}
              opened={opened}
            />
            {earlier.length > 0 ? (
              <details
                className={styles.earlier}
                open={earlier.some((d) => d.day === opened?.day) || undefined}
              >
                <summary>{COPY.earlier(earlier.length)}</summary>
                <div>
                  <TimelineTable days={earlier} label={COPY.earlierTitle} opened={opened} />
                </div>
              </details>
            ) : null}
            <p className={`${shared.foot} ${styles.history}`}>{view.history}</p>
          </Card>
        </>
      ) : null}
    </AccountFrame>
  );
}
