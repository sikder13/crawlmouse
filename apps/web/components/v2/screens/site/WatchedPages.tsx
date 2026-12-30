import { WATCHED_PAGES_COPY as COPY } from '../../../../lib/v2/copy/watched-pages';
import type { WatchedPagesView } from '../../../../lib/v2/view/watched-pages';
import { AccountFrame } from '../account/AccountFrame';
import { HeadlineCard } from '../dashboard-pro/ProDashboardScreen';
import { WatchedPagesList } from './WatchedPagesList';

/**
 * One site's watched pages (issue #696), a section of the Timeline: what each last answered, and for
 * the owner a form to add one and a button to remove one.
 */
export function WatchedPages({ data }: { data: WatchedPagesView }) {
  return (
    <AccountFrame shell={data.shell}>
      <HeadlineCard
        h={{
          situation: 'watched_pages',
          meta: data.site.host,
          title: COPY.title,
          lead: data.lead,
          actions: [{ label: COPY.back, href: data.timelineHref, primary: false }],
          evidence: null,
        }}
      />
      <WatchedPagesList
        site={data.site}
        pages={data.pages}
        max={data.max}
        canAdd={data.canAdd}
        canRemove={data.canRemove}
        note={data.note}
      />
    </AccountFrame>
  );
}
