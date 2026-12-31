import { CopyText } from '../segment/CopyText';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { coverageText } from '../../CoverageLine';
import { Grade } from '../../Grade';
import { Heading } from '../../Heading';
import { PageShell } from '../../PageShell';
import { Glyph, StatusPill } from '../../StatusPill';
import { Table } from '../../Table';
import { VerdictCell } from '../../VerdictCell';
import { VisuallyHidden } from '../../VisuallyHidden';
import { LOG_IN } from '../../footer-links';
import { ACCOUNT_NAV } from '../../../../lib/v2/view/account-actions';
import { MapSvg } from '../../map/MapSvg';
import type { DoorView, GradeView, ResultView } from '../../../../lib/v2/view/result';
import { hasTextShare } from '../../../../lib/v2/view/text-share';
import type { DecisionView, EvidenceView } from '../../../../lib/v2/view/decision';
import type { PagesReadView, ReadPage, TestedView } from '../../../../lib/v2/view/refused';
import { ESTIMATED } from '../../../../lib/v2/view/ai-estimate';
import { ALLOW_CRAWLER_LINE } from '../../../../lib/v2/sentences';
import { capitalise, count, numberWord, plural } from '../../../../lib/v2/words';
import { findingOfDoor } from '../../../analytics/funnel-props';
import { AuditLink, AuditLinkWords, UpgradeButton, UpgradePromptShown } from './AuditPage';
import { FindingFold } from './FindingFold';
import { KeepBar } from './KeepBar';
import { ReportActions } from './ReportActions';
import { RetryAudit } from './RetryAudit';
import { FixText } from '../segment/FixText';
import { BARE_FIGURE, RecommendationTag } from '../segment/SegmentParts';
import { EXPERIMENTAL } from '../../../../lib/v2/view/segment/fixes';
import layout from '../../layout.module.css';
import styles from './ResultScreen.module.css';

/** How long a link to an audit nobody has kept lasts: as long as the audit, to its expiry. */
const shareNote = (keptUntil: string | null) =>
  keptUntil === null ? undefined : `The link lasts as long as this audit: until ${keptUntil}`;

/** The public header's entry to the signed-in shell (HeaderSlot's), offered in place of Log in. */
const SIGNED_IN_ENTRY = { label: 'Dashboard', href: ACCOUNT_NAV[0].href } as const;

/**
 * The Result page's frame. Its header offers what the state can do: `share` a finished result,
 * `rerun` a finished, failed or expired audit. Its caller passes `signedIn` for a kept audit's
 * result, fix, map and segment pages, which then offer Dashboard in place of Log in; the waiting,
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
              {/* On a phone the label reads "Share"; the rest stays in the name a screen reader
                  hears (Q1 note 208), so it is clipped out of sight, never removed. */}
              {share.label?.startsWith('Share ') ? (
                <>
                  Share<span className={styles.shareTail}>{share.label.replace(/^Share/, '')}</span>
                </>
              ) : (
                (share.label ?? 'Share')
              )}
            </AuditLink>
          ) : null}
          {rerun ? (
            // Shown at every width: an action shows on a phone (owner ruling 2026-11-08; Q1 note 208),
            // where d1/092's `.hide-s` hid it.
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

/**
 * A grade card (d1/092 `.gap`): the label, the letter with its score in the data face, the score as
 * a bar, and what the grade rests on. A withheld grade keeps the shared Grade, which draws neither.
 */
function GradeCard({ g }: { g: GradeView }) {
  return (
    <Card className={styles.gap}>
      {g.withheld || g.letter === null || g.score === null ? (
        <Grade label={g.label} withheld size="lg">
          {g.summary}
        </Grade>
      ) : (
        <>
          <div className={styles.gapLabel}>{g.label}</div>
          <div className={styles.gapRow}>
            <span className={`${styles.gapLetter} ${g.tone === 'bad' ? styles.gapBad : ''}`}>
              {g.letter}
            </span>
            <span className={styles.gapScore}>{g.score} / 100</span>
            {g.estimated ? (
              <span className={styles.tag} data-v2-grade-estimated="">
                {ESTIMATED}
              </span>
            ) : null}
          </div>
          <div className={styles.gapBar} aria-hidden="true">
            <i style={{ width: `${Math.max(0, Math.min(100, g.score))}%` }} />
          </div>
          <p className={styles.gapHow}>{g.summary}</p>
        </>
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
  const textShown = crawlers !== null && hasTextShare(crawlers);

  return (
    <ResultShell
      keep={
        kept ? null : <KeepBar domain={data.domain} expires={data.keptUntil!} checkId={checkId} />
      }
      share={{ keptUntil: data.keptUntil, label: 'Share with client' }}
      actions={kept ? <ReportActions /> : null}
      signedIn={kept}
      rerun
    >
      <section className={styles.hero}>
        <div className={styles.heroText}>
          <ul className={styles.meta}>
            <li className={styles.metaSite}>{data.domain}</li>
            <li>{data.crawledLine}</li>
            <li>{data.crawledAt}</li>
            {kept ? null : (
              <li>
                <AuditLinkWords
                  to="share"
                  otherwise={`this result is kept until ${data.keptUntil}`}
                >{`this result and its share link are kept until ${data.keptUntil}`}</AuditLinkWords>
              </li>
            )}
          </ul>
          <Heading level={1} size="m" className={styles.headline}>
            {headline(data)}
          </Heading>
          <Decision d={data.decision} refused={data.refusal !== null} />
          {data.refusal ? (
            <div className={styles.refusal} data-v2-addition="" data-v2-refusal="">
              <p className={styles.decisionNote}>{ALLOW_CRAWLER_LINE}</p>
              <RetryAudit host={data.domain} />
            </div>
          ) : null}
          {data.jobs?.length ? (
            <ul className={`${layout.mut} ${styles.note}`} data-v2-jobs="">
              {data.jobs.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : null}
          {notice ? (
            <p role="note" className={`${layout.mut} ${styles.note}`}>
              {notice}
            </p>
          ) : null}
        </div>
        <div className={styles.gaps}>
          {/* AI readability first, as d1/092 leads with it; the view keeps its own order. */}
          {[grades[1], grades[0]].map((g) => (
            <GradeCard key={g.label} g={g} />
          ))}
        </div>
      </section>

      {data.read ? <PagesRead r={data.read} /> : null}

      {fixes ? (
        <div className={kept ? styles.oneCol : styles.twoCol}>
          <Card as="section" className={styles.fixes}>
            <div className={styles.secHead}>
              <Heading level={2} size="s">
                {capitalise(numberWord(fixes.total))} {plural(fixes.total, 'fix', 'fixes')}, largest
                effect first
              </Heading>
              <span className={styles.secNote}>{fixes.summary}</span>
            </div>
            <Table
              label={`${capitalise(numberWord(fixes.total))} ${plural(fixes.total, 'fix', 'fixes')}, largest effect first`}
              columns={[
                // Named for a screen reader: axe refuses an empty header (Result, withheld).
                { header: <VisuallyHidden>Number</VisuallyHidden>, muted: true },
                { header: 'Fix' },
                { header: 'Moves' },
                { header: 'Effort', muted: true },
                { header: 'Open', numeric: true },
              ]}
              rows={fixes.rows.map((f) => ({
                key: f.key,
                muted: !f.open,
                cells: [
                  <span key="n" className={styles.rank}>
                    {f.place}
                  </span>,
                  <span key="t">
                    <FixText text={f.title} />
                    {/* The comma stays with the title's text, so no reader puts a space before it. */}
                    {f.scope ? (
                      <>
                        , <span className={layout.mut}>{f.scope}</span>
                      </>
                    ) : null}
                    {f.experimental ? (
                      <>
                        {' '}
                        <RecommendationTag
                          r={EXPERIMENTAL}
                          count={f.count > 1 ? f.experimental : undefined}
                        />
                      </>
                    ) : null}
                  </span>,
                  <span
                    key="p"
                    className={[
                      f.open ? styles.gain : null,
                      BARE_FIGURE.test(f.points) ? styles.figure : null,
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    {f.points}
                  </span>,
                  f.open ? (f.effort ?? '') : '',
                  f.open ? (
                    <Button key="o" variant="quiet" size="sm" href={f.href}>
                      Open
                    </Button>
                  ) : (
                    <UpgradeButton
                      key="o"
                      variant="quiet"
                      size="sm"
                      href={f.href}
                      className={styles.mutedButton}
                      trigger="locked_fix"
                      surface="result_fixes"
                    >
                      See with Pro
                    </UpgradeButton>
                  ),
                ],
              }))}
            />
          </Card>
          {kept ? null : (
            <Card as="section" className={styles.panel} id="pro" aria-label="Pro">
              <UpgradePromptShown trigger="more_fixes" surface="result_panel" plan="free" />
              <Heading level={2} size="s" className={styles.proTitle}>
                All {numberWord(fixes.total)}, and this site checked every week.
              </Heading>
              <p className={styles.proBody}>
                Pro re-runs the audit weekly, tells you when a crawler is blocked or a template
                breaks, and compares you with one competitor. Keeping this audit starts 14 days of
                it; nothing you can see is deleted after.
              </p>
              {/* CTO 187: no Agency price or feature on a Free or Pro screen while Agency is not open. */}
              <div className={styles.panelActions}>
                <UpgradeButton href="#keep" trigger="more_fixes" surface="result_panel">
                  Keep this audit, start 14 days of{'\u00a0'}Pro
                </UpgradeButton>
                <AuditLink to="pro" variant="quiet" size="sm">
                  What Pro includes
                </AuditLink>
              </div>
            </Card>
          )}
        </div>
      ) : kept || first.kind === 'not-served' || !data.competitorPrompt ? null : (
        <div data-v2-addition="">
          <Card as="section" tone="sunken" className={styles.competitor}>
            <UpgradePromptShown trigger="competitor" surface="result_competitor" plan="free" />
            <Heading level={2} size="s" className={styles.proTitle}>
              Is a competitor this readable?
            </Heading>
            <p className={styles.proBody}>
              Pro checks one competitor per site the same way, every week: which crawlers get in,
              how much text arrives without JavaScript, and both grades side by side. Keeping this
              audit starts 14 days of it; nothing you can see is deleted after.
            </p>
            <div className={`${layout.row} ${styles.actions}`}>
              <UpgradeButton href="#keep" trigger="competitor" surface="result_competitor">
                Keep this audit, start 14 days of{'\u00a0'}Pro
              </UpgradeButton>
            </div>
          </Card>
        </div>
      )}

      {first.kind === 'fix' && first.confirm ? (
        <>
          <Card as="section" className={styles.fixCard} id="fix1">
            <div className={styles.kick}>
              <span className={styles.tag}>{first.confirm.label}</span>
              <StatusPill state="warn">{first.confirm.badge}</StatusPill>
            </div>
            <Heading level={2} size="s" className={styles.fixTitle}>
              {first.cardTitle}
            </Heading>
            <p className={styles.why}>{first.body}</p>
            <CheckFold evidence={first.evidence} steps={first.steps} />
            <FindingControls href={first.href} />
            <div className={`${layout.row} ${styles.actions}`}>
              <Button variant="primary" href={first.confirm.recheck.href}>
                {first.confirm.recheck.label}
              </Button>
              {first.prompt ? (
                <CopyText text={first.prompt} ariaLabel="Copy as a prompt for your coding tool">
                  Copy as a prompt
                </CopyText>
              ) : null}
              <Button href={first.href}>Open the fix</Button>
              <AuditLink to="emailFix" size="sm" title={shareNote(data.keptUntil)}>
                Email this fix to my developer
              </AuditLink>
            </div>
          </Card>
          {first.confirm.keep ? (
            <Card as="section" tone="sunken" className={styles.competitor}>
              <p className={styles.proBody}>{first.confirm.keep.body}</p>
              <div className={`${layout.row} ${styles.actions}`}>
                <Button href={first.confirm.keep.href}>{first.confirm.keep.label}</Button>
              </div>
            </Card>
          ) : null}
        </>
      ) : first.kind === 'fix' ? (
        <Card as="section" className={styles.fixCard} id="fix1">
          <div className={styles.kick}>
            <span className={styles.tag}>If you fix one thing today</span>
          </div>
          <Heading level={2} size="s" className={styles.fixTitle}>
            <FixText text={first.cardTitle} />
          </Heading>
          <p className={styles.why}>
            <FixText text={first.body} />
          </p>
          {/* The fix in plain words first; its evidence, steps and check are one press away. */}
          <CheckFold evidence={first.evidence} steps={first.steps} />
          <FindingControls href={first.href} />
          <div className={`${layout.row} ${styles.actions}`}>
            {/* d1/092: the one orange element is the free fix's "Copy as a prompt". */}
            {first.prompt ? (
              <CopyText
                text={first.prompt}
                ariaLabel="Copy as a prompt for your coding tool"
                variant="primary"
                fix={{ type: 'prompt', fix_id: fixIdOf(first.href), surface: 'result' }}
              >
                Copy as a prompt
              </CopyText>
            ) : null}
            <Button variant={first.prompt ? 'default' : 'primary'} href={first.href}>
              Open the fix
            </Button>
            <AuditLink to="emailFix" size="sm" title={shareNote(data.keptUntil)}>
              Email this fix to my developer
            </AuditLink>
          </div>
        </Card>
      ) : (
        <Card as="section" className={styles.fixCard}>
          <div className={styles.kick}>
            <span className={styles.tag}>{first.label}</span>
          </div>
          <Heading level={2} size="s" className={styles.fixTitle}>
            {first.title}
          </Heading>
          <p className={styles.why}>{first.body}</p>
          {first.logIdentity ? (
            <div className={styles.logIdentity}>
              <div className={styles.why}>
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

      <Card as="section" className={styles.checks}>
        <div className={styles.secHead}>
          <Heading level={2} size="s">
            Everything we checked
          </Heading>
          <span className={styles.secNote}>
            Open any section for the full table, the evidence and the fixes.
          </span>
        </div>
        <ul className={styles.checkList}>
          {doors.map((d) => (
            <CheckRow key={d.title} door={d} kept={kept} />
          ))}
        </ul>
      </Card>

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
                { header: data.refusal === null ? 'Verdict' : 'What was tested' },
                { header: 'Status', numeric: true, mono: true },
                ...(textShown
                  ? [
                      {
                        header:
                          data.refusal === null
                            ? 'Text it can read'
                            : 'Text it read on those pages',
                        numeric: true,
                        mono: true,
                      },
                    ]
                  : []),
              ]}
              rows={crawlers.map((c) => ({
                key: c.ua,
                cells: [
                  c.ua,
                  c.group,
                  c.tested ? (
                    <Tested key="v" t={c.tested} />
                  ) : (
                    <VerdictCell key="v" verdict={c.verdict} evidence={c.evidence} />
                  ),
                  c.status,
                  ...(textShown ? [c.text] : []),
                ],
              }))}
            />
            {data.textLine ? (
              <p className={styles.tableLine} data-v2-text-line="">
                {data.textLine}
              </p>
            ) : null}
          </Card>
        </div>
      ) : null}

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
              {map.nodes || map.dot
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

/**
 * The overview's headline (d1/092): how AI search reads the site, from the AI readability letter.
 * An estimated letter is said to be "about" that letter. When the grade is withheld it says the
 * audit finished instead; it names nothing the data does not hold (§10). A site whose one page read
 * is empty until JavaScript runs is told that, whatever its grade. An audit the site refused leads with
 * that before anything else, so no letter from the pages it did read stands as the site's answer (S-610).
 */
export function headline(
  data: Pick<ResultView, 'domain' | 'grades' | 'emptyPage' | 'refusal'>,
): string {
  if (data.refusal !== null) return data.refusal;
  if (data.emptyPage) {
    return `AI crawlers see an empty page on ${data.domain}.`;
  }
  const ai = data.grades[1];
  if (ai.withheld || ai.letter === null) return `The audit of ${data.domain} finished.`;
  const article = /^[AEF]/.test(ai.letter) ? 'an' : 'a';
  return `AI search reads ${data.domain} as ${ai.estimated ? 'about ' : ''}${article} ${ai.letter}.`;
}

/** The words of the first screen's finding control (S-12) and of the fold above it. */
export const FINDING_CONTROLS = {
  ticket: 'Open ticket',
  check: 'Show the check',
} as const;

/**
 * S-12: the first screen's answer, under the headline: the verdict with its confidence label, the
 * coverage line, a tiny sample in plain words, and each AI crawler's access. Drawn on the server
 * with the rest of the hero, so it moves nothing once the page has painted. For an audit the site
 * `refused` (S-610) there is no confidence label, the pages read stand in place of the coverage line,
 * and each crawler's line says what was tested.
 */
function Decision({ d, refused }: { d: DecisionView; refused: boolean }) {
  return (
    <div className={styles.decision} data-v2-addition="" data-v2-decision="">
      <p className={styles.verdict} data-v2-verdict="">
        <FixText text={d.verdict} />
      </p>
      <p className={styles.decisionMeta}>
        {d.confidence === null ? null : <span data-v2-confidence="">{d.confidence}</span>}
        <span data-v2-decision-coverage="">{d.read ?? coverageText(d.coverage)}</span>
      </p>
      {d.smallSample ? (
        <p className={styles.decisionNote} data-v2-small-sample="">
          {d.smallSample}
        </p>
      ) : null}
      {d.access.length ? (
        <ul
          className={refused ? styles.testedList : styles.access}
          aria-label="AI crawler access"
          data-v2-access=""
        >
          {d.access.map((c) => (
            <li key={c.ua} className={refused ? styles.testedRow : styles.accessCell}>
              <span className={styles.accessUa}>{c.ua}</span>
              {refused ? (
                <Tested t={{ words: c.word, state: c.pill }} />
              ) : (
                <StatusPill state={c.pill}>{c.word}</StatusPill>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * S-610: what a crawler was tested on, with its state's glyph. Not a StatusPill, which is one short
 * line: these words wrap on a phone.
 */
function Tested({ t }: { t: TestedView }) {
  return (
    <span className={styles.tested} data-v2-tested={t.state}>
      <Glyph state={t.state} className={styles.testedGlyph} />
      <span>{t.words}</span>
    </span>
  );
}

/** S-610: the pages a refused audit read, by path, and whether they gave a finding. */
function PagesRead({ r }: { r: PagesReadView }) {
  const table = (label: string, pages: readonly ReadPage[]) => (
    <Table
      label={label}
      columns={[
        { header: 'Page', mono: true },
        { header: 'Status', numeric: true, mono: true },
      ]}
      rows={pages.map((p) => ({ key: p.url, cells: [p.path, p.status] }))}
    />
  );
  return (
    <Card as="section" className={styles.pagesRead} data-v2-addition="" data-v2-pages-read="">
      <div className={styles.secHead}>
        <Heading level={2} size="s">
          Pages read before the refusal
        </Heading>
      </div>
      <p className={styles.readLine}>
        {r.line} {r.findings}
      </p>
      {r.pages.shown.length ? table('Pages read before the refusal', r.pages.shown) : null}
      {r.pages.more ? (
        <details className={`${styles.checkFold} ${styles.readMore}`}>
          <summary>{r.pages.more}</summary>
          {table('More pages read before the refusal', r.pages.rest)}
        </details>
      ) : null}
    </Card>
  );
}

/** S-12: what the check recorded of the top finding, as it printed it. */
function Evidence({ evidence }: { evidence: EvidenceView | null }) {
  if (!evidence) return null;
  return (
    <div className={styles.evidence} data-v2-addition="" data-v2-evidence-snippet="">
      <div className={styles.evidenceLabel}>What we recorded</div>
      {evidence.command ? <code className={styles.evidenceCommand}>{evidence.command}</code> : null}
      <samp className={styles.evidenceOutput}>{evidence.output}</samp>
    </div>
  );
}

/**
 * What the check recorded of the top finding and the packet's steps, with the exact check in them,
 * closed until the reader opens it. Nothing when the fix has neither.
 */
function CheckFold({ evidence, steps }: { evidence: EvidenceView | null; steps: string | null }) {
  if (!evidence && !steps) return null;
  return (
    <details className={styles.checkFold} data-v2-addition="" data-v2-check-fold="">
      <summary>{FINDING_CONTROLS.check}</summary>
      <Evidence evidence={evidence} />
      {steps ? <pre className={styles.steps}>{steps}</pre> : null}
    </details>
  );
}

/** S-12: the top finding's next control. Open ticket goes to the finding's page. */
function FindingControls({ href }: { href: string }) {
  return (
    <div className={styles.controls} data-v2-addition="" data-v2-finding-controls="">
      <div className={`${layout.row} ${styles.actions}`}>
        <Button size="sm" href={href}>
          {FINDING_CONTROLS.ticket}
        </Button>
      </div>
    </div>
  );
}

/** The fix id a fix page's address ends with (`…/fix/<fixId>`); null for any other (a preview's `#`). */
const fixIdOf = (href: string): string | null => /\/fix\/([^/?#]+)$/.exec(href)?.[1] ?? null;

/** One row of "Everything we checked": the section, its verdict, its fixes, and how it was measured. */
function CheckRow({ door: d, kept }: { door: DoorView; kept: boolean }) {
  return (
    <li
      className={`${styles.check} ${d.keep && !kept ? styles.checkKeep : ''}`}
      data-v2-addition={d.added ? '' : undefined}
    >
      <span className={styles.checkName}>{d.title}</span>
      <span className={styles.checkRes}>
        <StatusPill state={d.pill.state}>{d.pill.label}</StatusPill>
      </span>
      <span className={styles.checkFix}>{d.footer}</span>
      {d.proofs?.length ? null : (
        <a className={styles.checkOpen} href={d.href}>
          Open<VisuallyHidden>{`: ${d.title}`}</VisuallyHidden>
        </a>
      )}
      {d.proofs?.length ? (
        // Note 012: each resolution the check verified, linked to its "Fixed, and proven" card.
        <ul className={styles.checkProofs} data-v2-addition="">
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
      <FindingFold className={styles.checkFold} finding={findingOfDoor(d.href, d.pill.state)}>
        <summary>
          {'pages' in d.coverage ? (
            <span data-v2-coverage="" data-v2-addition="">
              {coverageText(d.coverage.pages)}
            </span>
          ) : (
            <span data-v2-coverage="" data-v2-addition="">
              {d.coverage.read}
            </span>
          )}
        </summary>
        <p className={styles.checkBody}>{d.body}</p>
      </FindingFold>
    </li>
  );
}
