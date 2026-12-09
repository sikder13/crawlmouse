import type { FocusEvent, ReactNode } from 'react';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { coverageText, type Coverage } from '../../CoverageLine';
import { MetaLine } from '../result/PageHead';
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
  frame: Pick<SegmentFrame, 'domain' | 'auditOf' | 'keptUntil'>;
  title: string;
  pill: { state: PillState; label: string } | null;
  body: ReactNode;
  tiles: Tile[];
  coverage: { pages: Coverage } | { read: string };
}) {
  const read = 'pages' in coverage ? coverageText(coverage.pages) : coverage.read;
  return (
    <>
      {/* The page head (v2-audit-sections.html .shead): the meta line, the headline and its pill,
          then the sentence that explains it. The coverage sits in the meta line. */}
      <header className={styles.shead}>
        <MetaLine
          items={[
            frame.domain,
            ...(frame.auditOf ? [frame.auditOf] : []),
            <span key="cov" data-v2-coverage="" data-v2-addition="">
              {read}
            </span>,
            // The overview's meta line says how long an unkept audit stays; a segment page says
            // it in the same place (the file's segment head has no crumb line to carry it).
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
      </header>
      {tiles.length > 0 ? (
        <dl className={styles.tiles}>
          {tiles.map((t) => (
            <Card key={t.label} className={styles.tile}>
              <dt className={styles.tileLabel}>{t.label}</dt>
              <dd className={styles.tileDd}>
                <b className={styles.tileValue}>{t.value}</b>
                {t.note ? (
                  <span className={styles.tileNote} data-v2-addition="">
                    {t.note}
                  </span>
                ) : null}
              </dd>
            </Card>
          ))}
        </dl>
      ) : null}
    </>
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
 * `offer` names for anyone else (`SegmentFrame.offerHref`), and nothing where neither applies.
 */
export function ExportCsv({ frame, offer }: { frame: SegmentFrame; offer: string }) {
  if (frame.exportCsv) return <ActionControl action={frame.exportCsv} variant="quiet" />;
  if (frame.offerHref === null) return null;
  return (
    <Button variant="quiet" size="sm" href={frame.offerHref}>
      {offer}
    </Button>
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
