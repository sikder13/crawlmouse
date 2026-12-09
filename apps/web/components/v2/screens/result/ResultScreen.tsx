import { Button } from '../../Button';
import { Card } from '../../Card';
import { CoverageLine } from '../../CoverageLine';
import { Grade } from '../../Grade';
import { Heading } from '../../Heading';
import { PageShell } from '../../PageShell';
import { StatusPill } from '../../StatusPill';
import { Table } from '../../Table';
import { VerdictCell } from '../../VerdictCell';
import { VisuallyHidden } from '../../VisuallyHidden';
import { LOG_IN } from '../../footer-links';
import { ACCOUNT_NAV } from '../../../../lib/v2/view/account-actions';
import { MapSvg } from '../../map/MapSvg';
import { formatPlanPrice } from '../../../../lib/v2/copy/plan-price';
import type { DoorView, GradeView, ResultView } from '../../../../lib/v2/view/result';
import { capitalise, count, numberWord, plural } from '../../../../lib/v2/words';
import { AuditLink, AuditLinkWords } from './AuditPage';
import { KeepBar } from './KeepBar';
import layout from '../../layout.module.css';
import styles from './ResultScreen.module.css';

/** How long a link to an audit nobody has kept lasts: as long as the audit, to its expiry. */
const shareNote = (keptUntil: string | null) =>
  keptUntil === null ? undefined : `The link lasts as long as this audit: until ${keptUntil}`;

/** The signed-in shell's first rail entry (Sites, the dashboard), offered in place of Log in. */
const SIGNED_IN_ENTRY = ACCOUNT_NAV[0];

/**
 * The Result page's frame. Its header offers what the state can do: `share` a finished result,
 * `rerun` a finished, failed or expired audit. Its caller passes `signedIn` for a kept audit's
 * result, fix, map and segment pages, which then offer Sites in place of Log in; the waiting,
 * failed, refused and expired states pass nothing and offer Log in.
 */
export function ResultShell({
  children,
  keep,
  share,
  rerun = false,
  signedIn = false,
  pricing = false,
  mainClassName,
  actions,
}: {
  children: React.ReactNode;
  keep?: React.ReactNode;
  /** Controls drawn first in the header, before the page's own links (a deferred check's Cancel). */
  actions?: React.ReactNode;
  /** Replaces the result page's spacing for main (the segment pages set their own). */
  mainClassName?: string;
  /** Offer to share the result; `keptUntil` is null once it is kept. */
  share?: { keptUntil: string | null; label?: string };
  rerun?: boolean;
  /** The public header's Pricing link, as the approved audit files draw it for a signed-out reader. */
  pricing?: boolean;
  /**
   * The reader is signed in. A page passes it for a kept audit, which only a member of its account
   * can read (`readableCheck`); an audit nobody keeps does not say who reads it.
   */
  signedIn?: boolean;
}) {
  return (
    <PageShell
      header="app"
      actions={
        <>
          {actions}
          {share ? (
            <AuditLink
              to="share"
              variant={share.label ? 'default' : 'quiet'}
              size="sm"
              title={shareNote(share.keptUntil)}
            >
              {share.label ?? 'Share'}
            </AuditLink>
          ) : null}
          {rerun ? (
            <AuditLink to="rerun" variant="quiet" size="sm">
              Re-run, free
            </AuditLink>
          ) : null}
          {pricing && !signedIn ? (
            <Button variant="quiet" size="sm" href="/pricing">
              Pricing
            </Button>
          ) : null}
          {signedIn ? (
            <Button variant="quiet" size="sm" href={SIGNED_IN_ENTRY.href}>
              {SIGNED_IN_ENTRY.label}
            </Button>
          ) : (
            <Button variant="quiet" size="sm" href={LOG_IN.href}>
              {LOG_IN.label}
            </Button>
          )}
        </>
      }
    >
      {/* The room at the foot is for the keep bar; without one the page ends as the others do. */}
      <main
        className={`${layout.wrap} ${mainClassName ?? `${styles.main} ${keep ? '' : styles.mainUnbarred}`}`}
      >
        {children}
      </main>
      {keep}
    </PageShell>
  );
}

function GradeCard({ g }: { g: GradeView }) {
  return (
    <Card className={styles.gradeCard}>
      {g.withheld ? (
        <Grade label={g.label} withheld size="lg">
          {g.summary}
        </Grade>
      ) : (
        <Grade label={g.label} letter={g.letter!} score={g.score!} tone={g.tone} size="lg">
          {g.summary}
        </Grade>
      )}
      {g.basis ? (
        <p className={styles.gradeBasis} data-v2-addition="" data-v2-letter-basis="">
          {g.basis}
        </p>
      ) : null}
    </Card>
  );
}

/**
 * The Result screen (Final-Result, Final-Result-Dark) for a finished check: the bad site as
 * locked, the clean bill, or a check whose AI readability is withheld. What it says about the site
 * comes from `resultView`.
 */
export function ResultScreen({
  data,
  checkId,
  notice,
}: {
  data: ResultView;
  checkId?: string;
  /** What a partial audit did not measure (`partialNotice`), said under the heading. */
  notice?: string | null;
}) {
  const { grades, first, doors, fixes, map, crawlers } = data;
  const kept = data.keptUntil === null;

  return (
    <ResultShell
      keep={
        kept ? null : <KeepBar domain={data.domain} expires={data.keptUntil!} checkId={checkId} />
      }
      share={{ keptUntil: data.keptUntil }}
      signedIn={kept}
      rerun
    >
      <section>
        <div>
          <Heading level={1} size="m">
            {data.domain}
          </Heading>
          <div className={`${layout.mut} ${styles.meta}`}>
            {data.crawledLine} · {data.crawledAt}
            {kept ? null : (
              <AuditLinkWords
                to="share"
                otherwise={` · this result is kept until ${data.keptUntil}`}
              >{` · this result and its share link are kept until ${data.keptUntil}`}</AuditLinkWords>
            )}
          </div>
          {data.jobs?.length ? (
            <ul className={`${layout.mut} ${styles.meta}`} data-v2-jobs="">
              {data.jobs.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : null}
          {notice ? (
            <p role="note" className={`${layout.mut} ${styles.meta}`}>
              {notice}
            </p>
          ) : null}
        </div>
        <div className={styles.g31}>
          {grades.map((g) => (
            <GradeCard key={g.label} g={g} />
          ))}
          {first.kind === 'fix' ? (
            <Card tone="sunken" className={`${styles.gradeCard} ${styles.fixFirst}`}>
              <div>
                <div className={`${layout.mut} ${styles.small}`}>If you fix one thing today</div>
                <div className={styles.fixFirstTitle}>{first.title}</div>
                <div className={styles.fixFirstBody}>{first.body}</div>
              </div>
              <div className={`${layout.row} ${styles.actions}`}>
                <Button variant="primary" href={first.href}>
                  Open the fix
                </Button>
                <AuditLink
                  to="emailFix"
                  variant="quiet"
                  size="sm"
                  title={shareNote(data.keptUntil)}
                >
                  Email this fix to my developer
                </AuditLink>
              </div>
            </Card>
          ) : (
            <Card tone="sunken" className={`${styles.gradeCard} ${styles.fixFirst}`}>
              <div>
                <div className={`${layout.mut} ${styles.small}`}>{first.label}</div>
                <div className={styles.fixFirstTitle}>{first.title}</div>
                <div className={styles.fixFirstBody}>{first.body}</div>
              </div>
              {first.logIdentity ? (
                <div className={styles.logIdentity}>
                  <div className={styles.fixFirstBody}>
                    In your firewall or CDN logs, our page requests appear as:
                    <code className={styles.agent}>{first.logIdentity.agent}</code>
                    {first.logIdentity.untaggedControl
                      ? 'The browser-identity request carries no Crawlmouse tag, so it will not match this.'
                      : null}
                  </div>
                  <a href={first.logIdentity.href}>How our crawler identifies itself</a>
                </div>
              ) : null}
              {first.action ? (
                <div className={`${layout.row} ${styles.actions}`}>
                  <Button variant="primary" href={first.action.href}>
                    {first.action.label}
                  </Button>
                </div>
              ) : null}
            </Card>
          )}
        </div>
      </section>

      <section>
        <div className={`${layout.row} ${styles.sectionHead}`}>
          <Heading level={2} size="s">
            Everything we checked
          </Heading>
          <span className={`${layout.mut} ${styles.small}`}>
            Open any section for the full table, the evidence and the fixes.
          </span>
        </div>
        <div className={styles.g3}>
          {doors.map((d) => (
            <Door key={d.title} door={d} kept={kept} />
          ))}
        </div>
      </section>

      {crawlers ? (
        <div data-v2-addition="">
          <Card as="section" className={styles.crawlers}>
            <Table
              label="What each crawler got back"
              heading={
                <div className={`${layout.row} ${styles.fixesHead}`}>
                  <Heading level={2} size="s">
                    What each crawler got back
                  </Heading>
                </div>
              }
              columns={[
                { header: 'Crawler' },
                { header: 'Counts towards', muted: true },
                { header: 'Verdict' },
                { header: 'Status', numeric: true, mono: true },
                { header: 'Text it can read', numeric: true, mono: true },
              ]}
              rows={crawlers.map((c) => ({
                key: c.ua,
                cells: [
                  c.ua,
                  c.group,
                  <VerdictCell key="v" verdict={c.verdict} evidence={c.evidence} />,
                  c.status,
                  c.text,
                ],
              }))}
            />
          </Card>
        </div>
      ) : null}

      {fixes ? (
        <Card as="section" className={kept ? `${styles.fixes} ${styles.fixesAlone}` : styles.fixes}>
          <Table
            label={`${capitalise(numberWord(fixes.total))} ${plural(fixes.total, 'fix', 'fixes')}, in order of impact`}
            heading={
              <div className={`${layout.row} ${styles.fixesHead}`}>
                <Heading level={2} size="s">
                  {capitalise(numberWord(fixes.total))} {plural(fixes.total, 'fix', 'fixes')}, in
                  order of impact
                </Heading>
                <StatusPill state="ok">{fixes.open} open now</StatusPill>
                {fixes.pro ? <StatusPill state="neutral">{fixes.pro} on Pro</StatusPill> : null}
              </div>
            }
            columns={[
              { header: 'Fix' },
              { header: 'Points', numeric: true, mono: true },
              { header: 'Open', numeric: true },
            ]}
            rows={fixes.rows.map((f) => ({
              key: f.key,
              muted: !f.open,
              cells: [
                f.open ? (
                  <>
                    <strong>{f.title}</strong>
                    {f.scope ? <span className={layout.mut}> · {f.scope}</span> : null}
                  </>
                ) : (
                  f.title
                ),
                f.open ? <span className={styles.gain}>{f.points}</span> : f.points,
                f.open ? (
                  <Button variant="quiet" size="sm" href={f.href}>
                    Open
                  </Button>
                ) : (
                  <Button variant="quiet" size="sm" href={f.href} className={styles.mutedButton}>
                    See with Pro
                  </Button>
                ),
              ],
            }))}
          />
          {kept ? null : (
            <div id="pro" className={styles.pro}>
              <Heading level={2} size="s" className={styles.proTitle}>
                All {numberWord(fixes.total)}, and this site checked every week.
              </Heading>
              <p className={styles.proBody}>
                Pro re-runs the audit weekly, tells you when a crawler is blocked or a template
                breaks, and compares you with one competitor. Keeping this audit starts 14 days of
                it; nothing you can see is deleted after.
              </p>
              <p className={`${layout.mut} ${styles.proNote}`}>
                Agencies: 25 client sites and reports under your own brand,{' '}
                {formatPlanPrice('agency')} a month.
              </p>
              <div className={`${layout.row} ${styles.actions} ${styles.proActions}`}>
                <Button href="#keep">Keep this audit, start 14 days of{'\u00a0'}Pro</Button>
                <AuditLink to="pro" variant="quiet" size="sm">
                  What Pro includes
                </AuditLink>
              </div>
            </div>
          )}
        </Card>
      ) : kept || first.kind === 'not-served' || !data.competitorPrompt ? null : (
        <div data-v2-addition="">
          <Card as="section" tone="sunken" className={styles.competitor}>
            <Heading level={2} size="s" className={styles.proTitle}>
              Is a competitor this readable?
            </Heading>
            <p className={styles.proBody}>
              Pro checks one competitor per site the same way, every week: which crawlers get in,
              how much text arrives without JavaScript, and both grades side by side. Keeping this
              audit starts 14 days of it; nothing you can see is deleted after.
            </p>
            <div className={`${layout.row} ${styles.actions}`}>
              <Button href="#keep">Keep this audit, start 14 days of{'\u00a0'}Pro</Button>
            </div>
          </Card>
        </div>
      )}

      {map.served ? (
        <Card href={map.href} className={styles.mapDoor}>
          {map.nodes ? (
            <div className={styles.mapThumb}>
              <MapSvg nodes={map.nodes} positions={map.positions} className={styles.mapSvg} />
            </div>
          ) : null}
          <div className={styles.mapText}>
            <strong className={styles.doorTitle}>Explore the link map</strong>
            <div className={`${layout.mut} ${styles.small} ${styles.mapSummary}`}>
              {count(map.pages)} {plural(map.pages, 'page', 'pages')}, {count(map.links)}{' '}
              {plural(map.links, 'link', 'links')}
              {map.orphans === null
                ? ''
                : `, ${count(map.orphans)} ${plural(map.orphans, 'orphan', 'orphans')}`}
              . Select any page to see what links to it, what it links to, and which crawlers can
              reach it.
              {map.nodes
                ? ''
                : ' No drawing was stored with this audit; the map is laid out when it opens.'}
            </div>
          </div>
          <div className={styles.mapOpen}>
            <Button presentational size="sm">
              Open
            </Button>
          </div>
        </Card>
      ) : (
        <Card className={styles.mapDoor}>
          <div className={styles.mapText}>
            <strong className={styles.doorTitle}>No link map</strong>
            <div className={`${layout.mut} ${styles.small} ${styles.mapSummary}`}>
              No page was served, so there is no link map.
            </div>
          </div>
        </Card>
      )}
    </ResultShell>
  );
}

const BAR_TONE = { bad: 'barBad', warn: 'barWarn', neutral: 'barNeutral' } as const;

function Door({ door: d, kept }: { door: DoorView; kept: boolean }) {
  return (
    <Card
      // A door holding links of its own is not itself a link (a link inside a link is invalid).
      href={d.proofs?.length ? undefined : d.href}
      className={`${styles.door} ${d.keep && !kept ? styles.doorKeep : ''}`}
      data-v2-addition={d.added ? '' : undefined}
    >
      <div className={`${layout.row} ${styles.doorHead}`}>
        <strong className={styles.doorTitle}>{d.title}</strong>
        <StatusPill state={d.pill.state}>{d.pill.label}</StatusPill>
      </div>
      {d.bar ? (
        <div className={styles.doorBar}>
          <div
            className={styles[BAR_TONE[d.bar.tone]]}
            style={{ width: `${Math.max(0, Math.min(100, d.bar.percent))}%` }}
          />
        </div>
      ) : null}
      <div className={styles.doorBody}>{d.body}</div>
      {d.proofs?.length ? (
        // Note 012: each resolution the check verified, linked to its "Fixed, and proven" card.
        <ul className={styles.doorProofs} data-v2-addition="">
          {d.proofs.map((p) => (
            <li key={p.href}>
              {`${p.title} · `}
              <a href={p.href}>
                {p.label}
                <VisuallyHidden>{`: ${p.title}`}</VisuallyHidden>
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      <div data-v2-addition="">
        {'pages' in d.coverage ? (
          <CoverageLine {...d.coverage.pages} />
        ) : (
          <p className={styles.coverageRead} data-v2-coverage="">
            {d.coverage.read}
          </p>
        )}
      </div>
      <div className={`${layout.mut} ${styles.doorFoot}`}>{d.footer}</div>
    </Card>
  );
}
