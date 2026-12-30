import { Fragment, type FocusEvent, type ReactNode } from 'react';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { coverageText, type Coverage } from '../../CoverageLine';
import { MetaLine } from '../result/PageHead';
import { UpgradeButton, UpgradePromptShown } from '../result/AuditPage';
import { LockedExport } from '../result/LockedExport';
import { Heading } from '../../Heading';
import { StatusPill, type PillState } from '../../StatusPill';
import type {
  OpenFixView,
  RecommendationView,
  SectionFixesView,
} from '../../../../lib/v2/view/segment/fixes';
import type { SegmentFrame } from '../../../../lib/v2/view/segment/frame';
import { ActionControl } from '../account/ActionControl';
import { PacketActions } from './PacketActions';
import { CopyText } from './CopyText';
import { FixText } from './FixText';
import layout from '../../layout.module.css';
import styles from './SegmentScreen.module.css';

export interface Tile {
  label: string;
  value: string;
  note: string | null;
}

/**
 * The verdict card at the top of a segment: the headline, its pill, the sentence that explains it,
 * the tiles, and what the figures rest on (the coverage line, or what was read instead).
 */
export function VerdictCard({
  frame,
  title,
  pill,
  body,
  tiles,
  coverage,
}: {
  frame: Pick<SegmentFrame, 'auditOf' | 'keptUntil'>;
  title: string;
  pill: { state: PillState; label: string } | null;
  body: ReactNode;
  tiles: Tile[];
  coverage: { pages: Coverage } | { read: string };
}) {
  const read = 'pages' in coverage ? coverageText(coverage.pages) : coverage.read;
  // The page's head card (d1/092 access.html `.top`): what the audit read, the headline and its
  // pill, the sentence that explains it, then the figures. The site is in the crumb above.
  return (
    <Card as="section" className={styles.top}>
      <MetaLine
        items={[
          ...(frame.auditOf ? [frame.auditOf] : []),
          <span key="cov" data-v2-coverage="" data-v2-addition="">
            {read}
          </span>,
          // How long an unkept audit stays, where the overview says it too.
          ...(frame.keptUntil
            ? [
                <span key="kept" data-v2-addition="">
                  Kept until {frame.keptUntil}
                </span>,
              ]
            : []),
        ]}
      />
      <div className={`${layout.row} ${styles.verdictHead}`}>
        <Heading level={1} size="m">
          {title}
        </Heading>
        {pill ? <StatusPill state={pill.state}>{pill.label}</StatusPill> : null}
      </div>
      <p className={styles.lede}>{body}</p>
      {tiles.length > 0 ? (
        <dl className={styles.facts}>
          {tiles.map((t) => (
            <div key={t.label} className={styles.fact}>
              <dt className={styles.factLabel}>{t.label}</dt>
              <dd className={styles.factDd}>
                <b className={styles.factValue}>{t.value}</b>
                {t.note ? (
                  <span className={styles.factNote} data-v2-addition="">
                    {t.note}
                  </span>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </Card>
  );
}

/**
 * Bring a control reached by keyboard fully into view inside a sideways-scrolling table or strip;
 * the browser's own scroll on focus can stop with the control, and its ring, half outside.
 */
export const revealOnFocus = (e: FocusEvent<HTMLElement>) =>
  e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });

/**
 * One short line naming what is selected, always present so each change is read out. The band it
 * describes is not a live region: read whole, it would recite raw requests and responses.
 */
export function SelectionStatus({ text }: { text: string }) {
  return (
    <p role="status" className={layout.srOnly} data-v2-sr-only="">
      {text}
    </p>
  );
}

/**
 * A raw response or excerpt, in the data face, named for assistive technology. The name sits on a
 * figure: a bare <pre> may not carry one.
 */
export function RawBlock({ label, children }: { label: string; children: ReactNode }) {
  return (
    <figure className={styles.rawFigure} aria-label={label}>
      <pre className={styles.raw}>{children}</pre>
    </figure>
  );
}

/** A fix's recommendation class, beside it, as the evidence class sits beside a verdict. */
export function RecommendationTag({ r, count }: { r: RecommendationView; count?: number }) {
  return (
    <span className={styles.cls} data-v2-addition="" data-v2-recommendation={r.cls}>
      {count === undefined ? r.label : `${r.label} × ${count}`}
    </span>
  );
}

function OpenFix({
  f,
  primary,
  asks,
  recheck,
}: {
  f: OpenFixView;
  primary: boolean;
  asks: FixAsks;
  recheck: string;
}) {
  return (
    <div className={styles.openFix}>
      <div className={`${layout.row} ${styles.openFixHead}`}>
        <span className={`${layout.row} ${styles.effect}`}>
          <strong className={styles.openFixTitle}>{f.title}</strong>
          <RecommendationTag r={f.recommendation} />
        </span>
        <span className={`${layout.row} ${styles.effect}`}>
          {/* A fix with no effect to name draws none, and no separator before its effort (F-274). */}
          {f.points ? (
            <>
              <span className={styles.effectPoints}>{f.points}</span>{' '}
            </>
          ) : null}
          {[f.unit, f.effort].filter(Boolean).join(' · ')}
        </span>
      </div>
      {f.packet === null || f.handoff === null || f.prompt === null ? (
        <p className={styles.fixPara}>{f.notWritten}</p>
      ) : (
        <>
          {f.paragraph.map((p) => (
            <p key={p} className={styles.fixPara}>
              {p}
            </p>
          ))}
          <div className={styles.packetGrid}>
            <pre className={styles.packet}>{f.packet}</pre>
            <div className={styles.handoffCol}>
              <div className={styles.handoff}>{f.handoff}</div>
              <PacketActions
                prompt={f.prompt}
                primary={primary}
                ask={asks.emailHrefs[f.id] ?? null}
                fix={{ type: 'prompt', fix_id: f.id, surface: 'segment' }}
              >
                {asks.recheckHrefs[f.id] ? (
                  <Button variant="quiet" size="sm" href={asks.recheckHrefs[f.id]}>
                    {recheck}
                  </Button>
                ) : null}
              </PacketActions>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** The asks a section's fixes make, from the page's frame. */
export type FixAsks = Pick<SegmentFrame, 'offerHref' | 'recheckHrefs' | 'emailHrefs'>;

/**
 * A page's CSV control (note 138): the export itself for a kept audit read on a paid plan, the offer
 * `offer` names for anyone else, which opens the upgrade prompt (its link is
 * `SegmentFrame.offerHref`), and nothing where neither applies.
 */
export function ExportCsv({ frame, offer }: { frame: SegmentFrame; offer: string }) {
  if (frame.exportCsv) return <ActionControl action={frame.exportCsv} variant="quiet" />;
  if (frame.offerHref === null) return null;
  return (
    <LockedExport
      label={offer}
      href={frame.offerHref}
      trigger="csv_export"
      surface="segment_export"
    />
  );
}

/**
 * A section's fixes: its open ones with their packets, and the rest as Pro rows. An open fix with no
 * packet shows its head and why it has none (`notWritten`). The copy button of the first open fix that has a packet is
 * the page's orange element (FACTS orange convention).
 */
export function SectionFixes({
  id,
  heading,
  fixes,
  note,
  footnote,
  asks,
}: {
  /** The card's anchor, for a link from another page ("#fixes"). */
  id?: string;
  heading: string;
  fixes: SectionFixesView;
  /** Where the fixes' asks go (SegmentFrame): the email ask, the re-check and the Pro rows' offer. */
  asks: FixAsks;
  /** Said above the fixes: why none is open here, or what the free ones are. */
  note?: ReactNode;
  /** Said under the fixes, where a locked page puts its note there. */
  footnote?: ReactNode;
}) {
  const firstWithPacket = fixes.open.findIndex((f) => f.packet !== null);
  return (
    <Card as="section" id={id} className={styles.panel}>
      <div className={`${layout.row} ${styles.hd}`}>
        <Heading level={2} size="s">
          {heading}
        </Heading>
        <span className={styles.fixesCount}>{fixes.summary}</span>
      </div>
      {note ? <div className={styles.fixNote}>{note}</div> : null}
      {fixes.open.map((f, i) => (
        <OpenFix
          key={f.id}
          f={f}
          primary={i === firstWithPacket}
          asks={asks}
          recheck={fixes.recheck}
        />
      ))}
      {fixes.pro.map((p) => (
        <div key={p.key} className={`${layout.row} ${styles.proRow}`}>
          <div>
            <strong>{p.title}</strong>{' '}
            <span className={layout.mut}>
              {[p.scope, p.points]
                .filter(Boolean)
                .map((x) => `· ${x}`)
                .join(' ')}
            </span>{' '}
            {p.recommendations.map((r) => (
              <RecommendationTag key={r.cls} r={r} count={p.count > 1 ? r.count : undefined} />
            ))}
          </div>
          {asks.offerHref ? (
            <Button size="sm" href={asks.offerHref}>
              See this fix with Pro
            </Button>
          ) : null}
        </div>
      ))}
      {footnote ? <div className={`${styles.fixNote} ${styles.fixFoot}`}>{footnote}</div> : null}
    </Card>
  );
}

/**
 * "Fix these" (d1/092, the pattern for every detail tab): the section's open fixes ranked, each with
 * its title, its estimated effect and effort, its action, the sentences that say what and why, and
 * the steps folded under it; then its Pro fixes, named with their effect and marked Pro. Built from
 * the same `SectionFixesView` as `SectionFixes`, so every ask it makes is the one that made before:
 * the copy, the email to a developer, the re-check and the Pro offer.
 */
export function FixThese({
  id,
  fixes,
  asks,
  heading = 'Fix these',
  note,
}: {
  id?: string;
  fixes: SectionFixesView;
  asks: FixAsks;
  heading?: string;
  /** Said under the heading: why none is open here, or what the free ones are. */
  note?: ReactNode;
}) {
  const firstWithPacket = fixes.open.findIndex((f) => f.packet !== null);
  return (
    <Card as="section" id={id} className={styles.grp}>
      <div className={styles.grpHead}>
        <Heading level={2} size="s">
          {heading}
        </Heading>
        <span className={styles.grpNote}>{fixes.summary}</span>
      </div>
      {note ? <div className={styles.fixNote}>{note}</div> : null}
      {fixes.pro.length && asks.offerHref ? (
        <UpgradePromptShown trigger="locked_fix" surface="segment_fixes" plan="free" />
      ) : null}
      <ol className={styles.fxList}>
        {fixes.open.map((f, i) => (
          <FixRow
            key={f.id}
            rank={i + 1}
            f={f}
            primary={i === firstWithPacket}
            asks={asks}
            recheck={fixes.recheck}
          />
        ))}
        {fixes.pro.map((p, i) => (
          <li key={p.key} className={`${styles.fx} ${styles.fxLocked}`} data-v2-pro-fix="">
            <span className={styles.fxRank}>{fixes.open.length + i + 1}</span>
            <span className={styles.fxTitle}>
              <FixText text={p.title} />
              {p.recommendations
                .filter((r) => r.cls === 'experimental')
                .map((r) => (
                  <Fragment key={r.cls}>
                    {' '}
                    <RecommendationTag r={r} count={p.count > 1 ? r.count : undefined} />
                  </Fragment>
                ))}
              {p.scope ? <span className={styles.fxScope}>{p.scope}</span> : null}
            </span>
            {/* A bare figure ("+2 SEO") in the data face; a sentence about the effect in the text face. */}
            <span
              className={`${styles.fxGain} ${BARE_FIGURE.test(p.points) ? styles.fxFigure : ''}`}
            >
              {p.points}
            </span>
            <span className={styles.fxAct}>
              {asks.offerHref ? (
                <UpgradeButton
                  size="sm"
                  href={asks.offerHref}
                  trigger="locked_fix"
                  surface="segment_fixes"
                >
                  See this fix with Pro
                </UpgradeButton>
              ) : (
                <span className={styles.proTag}>Pro</span>
              )}
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** An effect that is only a signed figure and its unit, with no sentence after it. */
export const BARE_FIGURE = /^[+−-]?\d[\d.,]*( [\p{L}-]+){0,2}$/u;

function FixRow({
  rank,
  f,
  primary,
  asks,
  recheck,
}: {
  rank: number;
  f: OpenFixView;
  primary: boolean;
  asks: FixAsks;
  recheck: string;
}) {
  const ask = asks.emailHrefs[f.id] ?? null;
  const again = asks.recheckHrefs[f.id] ?? null;
  return (
    <li className={styles.fx} data-v2-open-fix="">
      <span className={styles.fxRank}>{rank}</span>
      <span className={styles.fxTitle}>
        <FixText text={f.title} /> <RecommendationTag r={f.recommendation} />
      </span>
      <span className={styles.fxGain}>
        {f.points ? (
          // A bare figure ("+4 SEO") is set in mono; a sentence stays in the body face (note 189).
          <b
            className={
              BARE_FIGURE.test(`${f.points} ${f.unit}`)
                ? `${styles.fxPoints} ${styles.fxFigure}`
                : styles.fxPoints
            }
          >
            {f.points} {f.unit}
          </b>
        ) : null}
        <span className={styles.fxEffort}>
          {[`fix ${f.number}`, f.effort].filter(Boolean).join(' · ')}
        </span>
      </span>
      <span className={styles.fxAct}>
        {f.prompt ? (
          <CopyText
            text={f.prompt}
            ariaLabel="Copy as a prompt for your coding tool"
            variant={primary ? 'primary' : 'default'}
            size="sm"
            fix={{ type: 'prompt', fix_id: f.id, surface: 'segment' }}
          >
            Copy as a prompt
          </CopyText>
        ) : null}
      </span>
      <div className={styles.fxWhy}>
        {f.packet === null ? (
          <p>{f.notWritten}</p>
        ) : (
          f.paragraph.map((p) => (
            <p key={p}>
              <FixText text={p} />
            </p>
          ))
        )}
      </div>
      {f.packet !== null ? (
        <details className={styles.fold}>
          <summary>The fix, step by step</summary>
          <div className={styles.packetGrid}>
            <pre className={styles.packet}>{f.packet}</pre>
            <div className={styles.handoffCol}>
              {f.handoff ? <div className={styles.handoff}>{f.handoff}</div> : null}
              <div className={layout.row}>
                {ask ? (
                  <Button variant="quiet" size="sm" href={ask}>
                    Email this fix to my developer
                  </Button>
                ) : null}
                {again ? (
                  <Button variant="quiet" size="sm" href={again}>
                    {recheck}
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
        </details>
      ) : null}
    </li>
  );
}

/**
 * "Seen, no effect on your grade" (d1/092): what the section saw that the grade does not count,
 * folded by default. The summary names them; each row says what was seen and why it is not scored.
 * Draws nothing when there is nothing to name.
 */
export function SeenNoEffect({
  summary,
  rows,
  heading = 'Seen, no effect on your grade',
}: {
  summary: string;
  /** `tag` labels a row's class, where the row is not a confirmed finding. */
  rows: { name: string; text: string; tag?: RecommendationView }[];
  heading?: string;
}) {
  if (rows.length === 0) return null;
  return (
    <details className={`${styles.grp} ${styles.watch}`} data-v2-seen-no-effect="">
      <summary>
        <span>
          <b>{heading}</b> · {summary}
        </span>
      </summary>
      {rows.map((r) => (
        <div key={r.name} className={styles.watchRow}>
          <b>{r.name}</b>
          <span>
            {r.text}
            {r.tag ? (
              <>
                {' '}
                <RecommendationTag r={r.tag} />
              </>
            ) : null}
          </span>
        </div>
      ))}
    </details>
  );
}

/**
 * The page's Pro line (d1/092 `.pro-h`): what Pro watches on this page, and the offer. Draws
 * nothing where the reader has no offer to see (`SegmentFrame.offerHref` is null).
 */
export function ProLine({
  lead,
  text,
  href,
  action = 'Start 14 days of Pro',
}: {
  lead: string;
  text: string;
  href: string | null;
  action?: string;
}) {
  if (href === null) return null;
  return (
    <Card className={styles.proLine}>
      <p data-v2-pro-line="">
        <b>{lead}</b> {text}
      </p>
      <Button href={href}>{action}</Button>
    </Card>
  );
}
