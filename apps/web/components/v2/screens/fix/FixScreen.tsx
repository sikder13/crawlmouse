import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { SUPPORT_COPY } from '../../../../lib/v2/copy/support';
import type { ActionView } from '../../../../lib/v2/view/account-actions';
import type { FixView } from '../../../../lib/v2/view/fix';
import { Notice, type NoticeView } from '../account/Notice';
import { ResultShell } from '../result/ResultScreen';
import { KeepBar } from '../result/KeepBar';
import { RecommendationTag } from '../segment/SegmentParts';
import { SegmentTabs } from '../segment/SegmentTabs';
import { FrameworkSwitch } from './FrameworkSwitch';
import { ChosenDeveloperForm, ChosenPacket, PacketChoice } from './PacketChoice';
import layout from '../../layout.module.css';
import segment from '../segment/SegmentScreen.module.css';
import styles from './FixScreen.module.css';
import { LiveActions } from '../account/LiveActions';
import { MarkDone } from '../site/MarkDone';

/**
 * The packet card of an open fix: the packet as written for the chosen framework and what to do
 * with it, or the sentence saying why the fix has none.
 */
function PacketCard({
  data,
  developer,
}: {
  data: Extract<FixView, { kind: 'open' }>;
  developer?: ActionView | null;
}) {
  const p = data.packet;
  return (
    <Card as="section" className={segment.panel}>
      {p ? (
        <ChosenPacket
          bodies={p.bodies}
          download={p.download}
          ask={data.frame.keptUntil === null ? null : data.frame.keepHref}
        />
      ) : (
        <div className={styles.hd}>
          <Heading level={2} size="s">
            The packet
          </Heading>
          <div className={styles.hdSub}>{data.notWritten}</div>
        </div>
      )}
      {p && developer ? (
        <div className={styles.developer} data-v2-addition="">
          <ChosenDeveloperForm action={developer} bodies={p.bodies} />
        </div>
      ) : null}
    </Card>
  );
}

/** Where a locked fix's packet would be: what it holds, and the one ask that opens it. */
function WallCard({
  data,
  primary,
}: {
  data: Extract<FixView, { kind: 'locked' }>;
  primary: boolean;
}) {
  return (
    <Card as="section" className={segment.panel}>
      <div className={styles.hd}>
        <Heading level={2} size="s">
          {data.wall.heading}
        </Heading>
        <div className={styles.hdSub}>{data.wall.body}</div>
      </div>
      {data.wall.action ? (
        <div className={`${layout.row} ${styles.actions}`}>
          <Button variant={primary ? 'primary' : 'default'} href={data.wall.action.href}>
            {data.wall.action.label}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

/**
 * The fix page (Final-Fix): the fix's verdict and estimated effect, then, as the plan allows, its
 * packet or the ask that opens it, the before and after, and the keep bar. `support` is the live
 * page's support link (CC-33 D5), `developer` its form that emails the fix and `notice` what that
 * form did; a preview passes none and shows none.
 */
export function FixScreen({
  data,
  support,
  developer,
  notice,
}: {
  data: FixView;
  support?: string;
  developer?: ActionView | null;
  notice?: NoticeView | null;
}) {
  const { frame, head } = data;
  const copies = data.kind === 'open' && data.packet !== null;
  const keepPrimary = Boolean(data.keep?.primary);
  const nextPrimary = !copies && !keepPrimary && data.kind === 'open' && frame.next !== null;
  return (
    <ResultShell
      share={{ keptUntil: frame.keptUntil }}
      signedIn={frame.keptUntil === null}
      rerun
      mainClassName={segment.main}
    >
      <Notice notice={notice} />
      <div className={`${layout.row} ${segment.crumbRow}`}>
        <div className={`${layout.row} ${segment.crumb}`}>
          <a href={frame.overview}>{frame.domain}</a>
          <span className={layout.mut}>/</span>
          <a href={frame.section.href}>{frame.section.title}</a>
          <span className={layout.mut}>/</span>
          <span>{frame.position}</span>
          {frame.keptUntil ? (
            <span className={layout.mut}>· kept until {frame.keptUntil}</span>
          ) : null}
        </div>
        <SegmentTabs tabs={frame.tabs} />
      </div>

      <Card as="section" className={segment.verdict}>
        <div className={`${layout.row} ${styles.head}`}>
          <Heading level={1} size="m">
            {head.title}
          </Heading>
          <span className={`${layout.row} ${styles.effect}`}>
            {/* A fix with no effect to name draws none (F-274). */}
            {head.points ? <span className={styles.points}>{head.points}</span> : null}
            {head.unit}
            <RecommendationTag r={head.recommendation} />
          </span>
        </div>
        {data.kind === 'resolved' ? (
          <p className={styles.lede} data-v2-addition="">
            {data.resolved}
          </p>
        ) : null}
        {head.lede.map((l) => (
          <p key={l} className={styles.lede}>
            {l}
          </p>
        ))}
        {head.tiles.length ? (
          <div className={`${layout.row} ${segment.tiles}`}>
            {head.tiles.map((t) => (
              <div key={t.label}>
                <div className={segment.tileLabel}>{t.label}</div>
                <div className={segment.tileValue}>{t.value}</div>
              </div>
            ))}
          </div>
        ) : null}
      </Card>

      {data.kind === 'resolved' && data.proof ? (
        // "Fixed, and proven" (Goal 1 row 22): the verified fix's before and after, or on a plan
        // whose proofs are spent, the counter in its place.
        <Card as="section" className={styles.card} data-v2-addition="" data-v2-fix-proof="">
          <Heading level={2} size="s">
            {data.proof.title}
          </Heading>
          {data.proof.kind === 'shown' ? (
            data.proof.lines.map((l) => (
              <p key={l} className={styles.body}>
                {l}
              </p>
            ))
          ) : (
            <>
              <p className={styles.body}>{data.proof.counter}</p>
              <Button href={data.proof.action.href} className={styles.cardAction}>
                {data.proof.action.label}
              </Button>
            </>
          )}
        </Card>
      ) : null}
      {data.kind === 'resolved' ? null : (
        // The side column holds the before and after, and an open fix's cards; with none of them
        // the packet card takes the whole width.
        <section
          className={
            data.beforeAfter || (data.kind === 'open' && (data.shipped || data.switcher))
              ? styles.grid
              : `${styles.grid} ${styles.single}`
          }
        >
          <PacketChoice>
            {data.kind === 'open' ? (
              <PacketCard data={data} developer={developer} />
            ) : (
              <WallCard data={data} primary={!keepPrimary} />
            )}
            <div className={styles.side}>
              {data.beforeAfter ? (
                <Card as="section" className={styles.card}>
                  <Heading level={2} size="s">
                    Before and after, one page
                  </Heading>
                  <table aria-label="Before and after" className={styles.table}>
                    <thead>
                      <tr>
                        <th>
                          <span className={layout.srOnly} data-v2-sr-only="">
                            Measure
                          </span>
                        </th>
                        <th className={styles.num}>Today</th>
                        <th className={styles.num}>After</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.beforeAfter.rows.map((r) => (
                        <tr key={r.label}>
                          <th scope="row">{r.label}</th>
                          <td className={`${styles.num} ${styles.mono}`}>{r.today}</td>
                          <td className={`${styles.num} ${styles.mono}`}>{r.after}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {data.beforeAfter.footnote ? (
                    <div className={styles.footnote}>{data.beforeAfter.footnote}</div>
                  ) : null}
                </Card>
              ) : null}
              {data.kind === 'open' && data.shipped ? (
                <Card as="section" className={styles.card}>
                  <Heading level={2} size="s">
                    {data.shipped.heading}
                  </Heading>
                  <p className={styles.body}>{data.shipped.body}</p>
                  {data.shipped.state ? (
                    // What happened after Mark done, from the data (journey 6c).
                    <p className={styles.body} role="status" data-v2-addition="">
                      <strong>{data.shipped.state.line}</strong>
                      {data.shipped.state.link ? (
                        <>
                          {' '}
                          <a href={data.shipped.state.link.href}>{data.shipped.state.link.label}</a>
                        </>
                      ) : null}
                    </p>
                  ) : null}
                  {data.shipped.markDone ? (
                    // The site page's own Mark done (journey 6a): live here as the developer form
                    // is, since the view gives it only on a kept audit, which a member reads.
                    <div className={styles.cardAction}>
                      <LiveActions>
                        <MarkDone
                          action={data.shipped.markDone.action}
                          fixType={data.shipped.markDone.fixType}
                          inPlace
                        />
                      </LiveActions>
                    </div>
                  ) : data.shipped.action ? (
                    <Button href={data.shipped.action.href} className={styles.cardAction}>
                      {data.shipped.action.label}
                    </Button>
                  ) : null}
                </Card>
              ) : null}
              {data.kind === 'open' && data.switcher ? (
                <Card as="section" className={styles.card}>
                  <Heading level={2} size="s">
                    {data.switcher.heading}
                  </Heading>
                  <p className={styles.body}>{data.switcher.detected}</p>
                  <FrameworkSwitch options={data.switcher.options} />
                </Card>
              ) : null}
            </div>
          </PacketChoice>
        </section>
      )}

      {data.keep && frame.keptUntil ? (
        <KeepBar domain={frame.domain} expires={frame.keptUntil} inline={data.keep} />
      ) : null}
      {support ? (
        <p className={styles.support} data-v2-addition="">
          {SUPPORT_COPY.fix.lead} <a href={support}>{SUPPORT_COPY.fix.link}</a>
        </p>
      ) : null}
      <div className={`${layout.row} ${segment.nav}`}>
        <Button variant="quiet" href={frame.back.href}>
          {frame.back.label}
        </Button>
        {frame.next ? (
          <Button variant={nextPrimary ? 'primary' : 'default'} href={frame.next.href}>
            {frame.next.label}
          </Button>
        ) : null}
      </div>
    </ResultShell>
  );
}
