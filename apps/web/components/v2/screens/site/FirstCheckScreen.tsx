import { Card } from '../../Card';
import type { FirstCheckView } from '../../../../lib/v2/view/site';
import { AccountFrame } from '../account/AccountFrame';
import { Notice, type NoticeView } from '../account/Notice';
import shared from '../account/AccountScreen.module.css';
import { FirstCheckHead } from './SiteHeads';

/** A site page before the site's first check ends with a result (an addition to Final-Site). */
export function FirstCheckScreen({
  data,
  notice,
}: {
  data: FirstCheckView;
  /** A refused form's notice, on a live page. */
  notice?: NoticeView | null;
}) {
  const { title, line, state, actions, facts, live, place } = data;
  return (
    <AccountFrame shell={data.shell} currentIs="location">
      <FirstCheckHead
        data={{ title, line, state, actions, facts, live, ...(place !== undefined && { place }) }}
      />
      <Notice notice={notice} />
      <Card as="section" className={shared.panel}>
        <div className={shared.note}>{data.body}</div>
      </Card>
    </AccountFrame>
  );
}
