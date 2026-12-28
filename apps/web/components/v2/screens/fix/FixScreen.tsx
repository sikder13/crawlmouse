import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { SUPPORT_COPY } from '../../../../lib/v2/copy/support';
import type { ActionView } from '../../../../lib/v2/view/account-actions';
import type { FixView } from '../../../../lib/v2/view/fix';
import { Notice, type NoticeView } from '../account/Notice';
import { ResultShell } from '../result/ResultScreen';
import { KeepBar } from '../result/KeepBar';
import { UpgradeButton, UpgradePromptShown } from '../result/AuditPage';
import { RecommendationTag } from '../segment/SegmentParts';
import { SegmentTabs } from '../segment/SegmentTabs';
import { PageHead } from '../result/PageHead';
import { FrameworkSwitch } from './FrameworkSwitch';
import { ChosenDeveloperForm, ChosenPacket, PacketChoice } from './PacketChoice';
import layout from '../../layout.module.css';
import segment from '../segment/SegmentScreen.module.css';
import styles from './FixScreen.module.css';
import { LiveActions } from '../account/LiveActions';
import { FixStateLive } from './FixStateLive';
import { CodeSpans } from './CodeSpans';
import { TicketCard, type TicketCopied } from './TicketCard';
import type { FindingTicket } from '../../../../lib/v2/view/ticket';
import type { FixProofCardView, FixProofPreviewView } from '../../../../lib/v2/view/fix-proof-card';
import { FIX_WORKSPACE_COPY, RETEST_ANCHOR } from '../../../../lib/v2/copy/fix-workspace';
import { FixProofCard, FixProofPreview } from './FixProofCard';
import { RetestButton, type RetestOffer } from './RetestButton';

/** S-14: the live fix page's proof card and its Retest offer. */
export interface FixProofMount {
  card: FixProofCardView | null;
  retest: RetestOffer | null;
  /** What the proof will compare, shown in the card's place until there is one. */
  preview?: FixProofPreviewView | null;
}

/** S-10: the live fix page's client summary and developer ticket card. */
export interface FixTicketView {
  data: FindingTicket;
  event: TicketCopied;
  send: ActionView | null;
  href: string | null;
  remaining?: string | null;
}

/**
 * The packet card of an open fix: the packet as written for the chosen framework and what to do
 * with it, or the sentence saying why the fix has none.
 */
export function PacketCard({
  data,
  developer,
  primary = true,
  workspace = false,
}: {
  data: Extract<FixView, { kind: 'open' }>;
  /** The live fix page: the technical detail folded, and the framework switch in this card. */
  workspace?: boolean;
  developer?: ActionView | null;
  /** False where the page's head holds the one primary action (the signed-in fix page). */
  primary?: boolean;
}) {
  const p = data.packet;
  return (
    <Card as="section" className={segment.panel}>
      {p ? (
        <ChosenPacket
          bodies={p.bodies}
          download={p.download}
          ask={data.frame.keptUntil === null ? null : data.frame.keepHref}
          primary={primary}
          technical={workspace ? data.head.lede : null}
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
      {workspace && data.switcher ? (
        <div className={styles.developer}>
          <Heading level={3} size="s">
            {data.switcher.heading}
          </Heading>
          <p className={styles.body}>{data.switcher.detected}</p>
          <FrameworkSwitch options={data.switcher.options} />
        </div>
      ) : null}
    </Card>
  );
}

type OpenFix = Extract<FixView, { kind: 'open' }>;

/** Mark done: what happens once the fix ships, and the control or the ask that starts it. */
function ShippedCard({
  shipped,
  heading,
}: {
  shipped: NonNullable<OpenFix['shipped']>;
  heading: string;
}) {
  return (
    <Card as="section" className={styles.card}>
      <Heading level={2} size="s">
        {heading}
      </Heading>
      {shipped.body ? <p className={styles.body}>{shipped.body}</p> : null}
      {shipped.live ? (
        // What happened after Mark done and the button itself (journey 6c, note 023):
        // drawn from the data, answered at once on a press, and read again while a
        // re-check runs. The view gives it only on a kept audit, which a member reads.
        <LiveActions>
          <FixStateLive
            initial={shipped.state}
            markable={shipped.markDone !== null}
            live={shipped.live}
            lineClassName={styles.body}
            actionClassName={styles.cardAction}
          />
        </LiveActions>
      ) : shipped.action ? (
        <Button href={shipped.action.href} className={styles.cardAction}>
          {shipped.action.label}
        </Button>
      ) : null}
    </Card>
  );
}

/**
 * The live fix page's one path (issue #515): the packet, send to developer, mark done, retest and
 * proof, in that order. Mark done is left out where the view has none, and Retest and proof where
 * the page passes no `proof` (an audit nobody keeps, whose keep bar is the ask).
 */
function FixPath({
  data,
  ticket,
  proof,
}: {
  data: OpenFix;
  ticket: FixTicketView;
  proof: FixProofMount | null;
}) {
  const copy = FIX_WORKSPACE_COPY;
  return (
    <ol className={styles.path} aria-label={copy.path} data-v2-addition="" data-v2-fix-path="">
      <li data-v2-fix-step="packet">
        <PacketCard data={data} workspace />
      </li>
      <li data-v2-fix-step="send" data-v2-fix-ticket="">
        <LiveActions>
          <TicketCard
            data={ticket.data}
            event={ticket.event}
            send={ticket.send}
            href={ticket.href}
            remaining={ticket.remaining ?? null}
            bodies={data.packet?.bodies ?? null}
          />
        </LiveActions>
      </li>
      {data.shipped ? (
        <li data-v2-fix-step="done">
          <ShippedCard shipped={data.shipped} heading={copy.markDone} />
        </li>
      ) : null}
      {proof ? (
        <li id={RETEST_ANCHOR} data-v2-fix-step="retest">
          <Card as="section" className={styles.card} data-v2-fix-retest="">
            <Heading level={2} size="s">
              {copy.retest}
            </Heading>
            {proof.retest ? (
              <div className={`${styles.body} ${styles.stepActions}`}>
                <LiveActions>
                  {/* Keyed by the result, so a new one puts the button back after a retest. */}
                  <RetestButton key={proof.card?.after?.at ?? ''} offer={proof.retest} />
                </LiveActions>
              </div>
            ) : (
              <p className={styles.body}>{copy.retestWaits}</p>
            )}
          </Card>
        </li>
      ) : null}
      {proof?.card ? (
        <li data-v2-fix-step="proof">
          <FixProofCard card={proof.card} retest={null} />
        </li>
      ) : proof?.preview ? (
        <li data-v2-fix-step="proof">
          <FixProofPreview preview={proof.preview} />
        </li>
      ) : null}
    </ol>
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
          <UpgradePromptShown trigger="locked_fix" surface="fix_wall" plan="free" />
          <UpgradeButton
            variant={primary ? 'primary' : 'default'}
            href={data.wall.action.href}
            trigger="locked_fix"
            surface="fix_wall"
          >
            {data.wall.action.label}
          </UpgradeButton>
        </div>
      ) : null}
    </Card>
  );
}

/**
 * The fix page (Final-Fix): the fix's verdict and estimated effect, then, as the plan allows, its
 * packet or the ask that opens it, the before and after, and the keep bar. `support` is the live
 * page's support link (CC-33 D5), `developer` its form that emails the fix and `notice` what that
 * form did; a preview passes none and shows none. With a `ticket`, as the live page passes for every
 * open fix, the page leads with the ticket's plain summary and lays its cards out as one path
 * (`FixPath`); without one it is the locked screen's layout.
 */
export function FixScreen({
  data,
  support,
  developer,
  notice,
  ticket,
  proof,
}: {
  data: FixView;
  support?: string;
  developer?: ActionView | null;
  notice?: NoticeView | null;
  ticket?: FixTicketView | null;
  proof?: FixProofMount | null;
}) {
  const { frame, head } = data;
  const path = data.kind === 'open' && ticket ? { data, ticket } : null;
  const lede = path ? [path.ticket.data.summary.text] : head.lede;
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
      <PageHead
        domain={frame.domain}
        overview={frame.overview}
        section={frame.section}
        title={frame.position}
        note={frame.keptUntil ? `kept until ${frame.keptUntil}` : null}
      />
      {/* Under the crumb, as on the tab pages: beside it, a phone squeezed the tabs to a sliver. */}
      <SegmentTabs tabs={frame.tabs} />

      <Card as="section" className={styles.verdict}>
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
        {lede.map((l) => (
          <p key={l} className={styles.lede}>
            <CodeSpans line={l} className={styles.ledeCode} />
          </p>
        ))}
        {head.tiles.length ? (
          <div className={`${layout.row} ${styles.tiles}`}>
            {head.tiles.map((t) => (
              <div key={t.label}>
                <div className={styles.tileLabel}>{t.label}</div>
                <div className={styles.tileValue}>{t.value}</div>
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
            data.beforeAfter || (!path && data.kind === 'open' && (data.shipped || data.switcher))
              ? styles.grid
              : `${styles.grid} ${styles.single}`
          }
        >
          <PacketChoice>
            {path ? (
              <FixPath data={path.data} ticket={path.ticket} proof={proof ?? null} />
            ) : data.kind === 'open' ? (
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
              {!path && data.kind === 'open' && data.shipped ? (
                <ShippedCard shipped={data.shipped} heading={data.shipped.heading} />
              ) : null}
              {!path && data.kind === 'open' && data.switcher ? (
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

      {path ? null : proof?.card ? (
        <FixProofCard
          card={proof.card}
          retest={proof.card.outcome === 'pending' ? null : proof.retest}
        />
      ) : proof?.retest ? (
        <Card as="section" className={styles.card} data-v2-addition="" data-v2-fix-retest="">
          <LiveActions>
            <RetestButton offer={proof.retest} />
          </LiveActions>
        </Card>
      ) : null}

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
