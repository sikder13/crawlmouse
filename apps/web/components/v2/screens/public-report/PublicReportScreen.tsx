import { Button } from '../../Button';
import type { PublicDecisionView } from '../../../../lib/v2/view/public-report';
import { DotLetter } from '../../DotLetter';
import { PageShell } from '../../PageShell';
import { StatusPill } from '../../StatusPill';
import { VERDICTS } from '../../verdicts';
import { LOG_IN, MARKETING_NAV } from '../../footer-links';
import type {
  ClientOfferView,
  PublicGradeView,
  PublicReportView,
} from '../../../../lib/v2/view/public-report';
import { ESTIMATED } from '../../../../lib/v2/view/ai-estimate';
import { AuditForm } from '../home/AuditForm';
import styles from './PublicReportScreen.module.css';

function GradeCard({ g }: { g: PublicGradeView }) {
  return (
    <section className={`${styles.card} ${styles.grade}`} aria-label={g.label}>
      <div className={styles.gradeLabel}>
        <span>{g.label}</span>
        {g.withheld ? <StatusPill state="neutral">withheld</StatusPill> : null}
        {g.estimated ? <StatusPill state="neutral">{ESTIMATED}</StatusPill> : null}
      </div>
      {g.withheld ? (
        <div className={styles.noLetter}>
          No letter given <span>We do not grade what we could not measure.</span>
        </div>
      ) : (
        <div className={styles.letterRow} data-v2-grade-letter={g.letter}>
          <DotLetter text={g.letter!} className={styles.dots} onClassName={styles.lit} />
          <span className={styles.score}>
            <b>{g.score}</b> of 100
          </span>
        </div>
      )}
      <p className={styles.summary}>{g.summary}</p>
    </section>
  );
}

/**
 * S-13: the share report's decision block, drawn as S-12 draws it on the first screen: the verdict
 * with its confidence label, the coverage line, a tiny sample in plain words, and the AI crawlers'
 * access strip. Every word comes from the snapshot.
 */
function Decision({ d }: { d: PublicDecisionView }) {
  return (
    <section
      className={`${styles.card} ${styles.decision}`}
      aria-labelledby="decision"
      data-v2-share-decision=""
    >
      <div className={styles.sectionHead}>
        <h2 id="decision">The verdict</h2>
      </div>
      <p className={styles.verdict} data-v2-verdict="">
        {d.verdict}
      </p>
      <p className={styles.decisionMeta}>
        <span data-v2-confidence="">{d.confidence}</span>
        <span data-v2-decision-coverage="">{d.coverage}</span>
      </p>
      {d.smallSample ? (
        <p className={styles.decisionNote} data-v2-small-sample="">
          {d.smallSample}
        </p>
      ) : null}
      {d.access.length ? (
        <ul className={styles.access} aria-label="AI crawler access" data-v2-access="">
          {d.access.map((c) => (
            <li key={c.ua} className={styles.accessCell}>
              <span className={styles.accessUa}>{c.ua}</span>
              <StatusPill state={c.pill}>{c.word}</StatusPill>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/**
 * The shared report (`/r/<slug>`), read-only, from `publicReportView`, on D2's public report
 * (`research/v2-public-report.html`, screens 1 to 3). It shows the grades, what each crawler got
 * back and the fixes Free opens, with their effort and effect; it holds no fix packet, evidence or
 * link: those are in the full audit. The audit form near its foot is the one orange element.
 */
export function PublicReportScreen({
  view,
  offer,
  start = false,
}: {
  view: PublicReportView;
  offer: ClientOfferView;
  /** The form starts an audit (`POST /api/checks`); omitted (the preview), it posts nowhere. */
  start?: boolean;
}) {
  const { fixes } = view;
  return (
    <PageShell
      nav={MARKETING_NAV}
      actions={
        <Button variant="quiet" href={LOG_IN.href}>
          {LOG_IN.label}
        </Button>
      }
    >
      <main className={styles.main} data-v2-public-report="">
        <nav className={styles.crumb} aria-label="Breadcrumb">
          <ol>
            <li>
              <span>Shared audit</span>
            </li>
            <li>
              <span aria-current="page">{view.host}</span>
            </li>
          </ol>
          <StatusPill state="neutral">read-only</StatusPill>
        </nav>

        <header className={styles.head}>
          <ul className={styles.meta}>
            {view.meta.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
          <h1>{view.headline}</h1>
        </header>

        <Decision d={view.decision} />

        <div className={styles.grades}>
          {view.grades.map((g) => (
            <GradeCard key={g.label} g={g} />
          ))}
        </div>

        <section className={`${styles.card} ${styles.flush}`} aria-labelledby="crawlers">
          <div className={styles.sectionHead}>
            <h2 id="crawlers">What each crawler got back</h2>
          </div>
          <div className={styles.matrix}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Crawler</th>
                  <th scope="col">Result</th>
                  {view.showText ? (
                    <th scope="col" className={styles.num}>
                      Text it can read
                    </th>
                  ) : null}
                  <th scope="col">Cause</th>
                </tr>
              </thead>
              <tbody>
                {view.crawlers.map((c) => {
                  const v = VERDICTS[c.verdict];
                  return (
                    <tr key={c.ua}>
                      <th scope="row">{c.ua}</th>
                      <td data-label="Result">
                        <StatusPill state={v.state}>
                          {c.qualifier ? `${v.label} ${c.qualifier}` : v.label}
                        </StatusPill>
                      </td>
                      {view.showText ? (
                        <td data-label="Text it can read" className={styles.num}>
                          {c.text}
                        </td>
                      ) : null}
                      <td data-label="Cause" className={styles.mut}>
                        {c.cause}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {view.textLine ? (
            <p className={styles.tableNote} data-v2-text-line="">
              {view.textLine}
            </p>
          ) : null}
          {view.crawlerNote ? (
            <p className={`${styles.mut} ${styles.tableNote}`}>{view.crawlerNote}</p>
          ) : null}
          {/* FACTS D1: one line under every crawler table, without its sentence on our source IPs, which
              /bot does not list (CC-29 Q28; __tests__/v2/no-published-ips.test.ts). */}
          <p className={`${styles.mut} ${styles.tableNote}`}>
            Tested with tagged user agents.{' '}
            <a className={styles.link} href="/bot">
              How our crawler works
            </a>
          </p>
        </section>

        {fixes ? (
          <section className={styles.card} aria-labelledby="fixes">
            <div className={styles.sectionHead}>
              <h2 id="fixes">{fixes.heading}</h2>
              {fixes.more ? <p>{fixes.more}</p> : null}
            </div>
            <ol className={styles.fixes}>
              {fixes.rows.map((f) => (
                <li key={f.rank}>
                  <span className={styles.rank}>{f.rank}</span>
                  <span>
                    {f.title}
                    {f.scope ? <span className={styles.mut}> · {f.scope}</span> : null}
                    {f.effort ? <span className={styles.effort}>{f.effort}</span> : null}
                    {f.summary ? (
                      <span className={styles.clientSummary} data-v2-client-summary="">
                        {f.summary}
                      </span>
                    ) : null}
                    <span className={styles.findingConfidence} data-v2-finding-confidence="">
                      {f.confidence}
                    </span>
                  </span>
                  <span className={styles.effect}>{f.points}</span>
                </li>
              ))}
            </ol>
            <p className={`${styles.mut} ${styles.note}`}>
              This shared page is the verdict. The steps for each fix, the evidence for every
              response and the link map are in the full audit.
            </p>
          </section>
        ) : null}

        <section className={`${styles.card} ${styles.client}`} aria-labelledby="client">
          <div>
            <h2 id="client">Sending this to a client?</h2>
            <p className={styles.clientLead}>
              This free link is the verdict: the grades, what each crawler got back and the fixes to
              make first. A Pro report is the one you hand over.
            </p>
          </div>
          <ul className={styles.points}>
            <li>
              <b>A PDF of the whole audit.</b> Every fix with its steps, and the evidence for every
              response, on pages a client can file.
            </li>
            <li>
              <b>Your notes beside each fix.</b> What you will do, what you need from them, in your
              words.
            </li>
            <li>
              <b>The next check compared with this one.</b> Pro checks each site weekly, so the
              client sees what changed and what is still open.
            </li>
          </ul>
          <p className={styles.whiteLabel}>
            <svg className={styles.icon} viewBox="0 0 18 18" aria-hidden="true">
              <circle cx="9" cy="9" r="7.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
              <path
                d="M9 8v5M9 5.2v.1"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
            <span>
              <b>White-label, under your own name and logo, is coming to Agency.</b>
              {offer.agencyClosed
                ? ' Agency opens shortly and is not on sale yet; every report today carries the Crawlmouse name.'
                : null}
            </span>
          </p>
          <div className={styles.clientFoot}>
            <Button href="/pricing" className={styles.clientButton}>
              What Pro includes
            </Button>
            <p className={styles.mut}>{offer.proLine}</p>
          </div>
        </section>

        {view.madeWith ? (
          <p className={`${styles.mut} ${styles.madeWith}`} data-v2-made-with="">
            Made with Crawlmouse.{' '}
            <a className={styles.link} href="/?ref=share">
              Check your own site free
            </a>
          </p>
        ) : null}

        <section className={`${styles.card} ${styles.own}`} id="own" aria-labelledby="own-title">
          <div>
            <h2 id="own-title">{view.ownQuestion}</h2>
            <p>
              Free, about two minutes, nothing to install. The result is kept 24 hours; one email
              keeps it longer.
            </p>
          </div>
          <AuditForm
            fieldId="url"
            label="Audit your site"
            primary
            start={start}
            className={styles.ownForm}
            inputClassName={styles.ownInput}
            buttonClassName={styles.ownButton}
          />
        </section>

        <p className={`${styles.mut} ${styles.foot}`}>
          {view.sharedOn}
          {view.unlisted ? ' Unlisted: search engines are told not to index this page.' : null}{' '}
          <a className={styles.link} href="/takedown">
            Report this page
          </a>
        </p>
      </main>
    </PageShell>
  );
}
