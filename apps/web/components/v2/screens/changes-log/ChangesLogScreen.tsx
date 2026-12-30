import { Card } from '../../Card';
import { StatusPill } from '../../StatusPill';
import { VerdictCell } from '../../VerdictCell';
import { VisuallyHidden } from '../../VisuallyHidden';
import type {
  ChangesBandView,
  ChangesLogRowView,
  ChangesLogView,
  FilterLinkView,
} from '../../../../lib/v2/view/changes-log';
import { AccountFrame } from '../account/AccountFrame';
import { HeadlineCard } from '../dashboard-pro/ProDashboardScreen';
import shared from '../account/AccountScreen.module.css';
import styles from './ChangesLogScreen.module.css';

/** One filter: its name, then its choices as chips that are links, the one in force marked. */
export function FilterGroup({ name, links }: { name: string; links: FilterLinkView[] }) {
  return (
    <ul className={styles.group} aria-label={name}>
      <li className={styles.groupName} aria-hidden="true">
        {name}
      </li>
      {links.map((l) => (
        <li key={l.href}>
          <a href={l.href} className={styles.chip} aria-current={l.current ? 'true' : undefined}>
            {l.label}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** The band as the dashboard's headline card draws it (the file's `.hl`). */
const bandCard = (b: ChangesBandView) => ({
  situation: 'changes',
  meta: b.eyebrow,
  title: b.title,
  lead: b.lead,
  actions: b.action ? [{ ...b.action, primary: true }] : [],
  evidence: {
    title: b.facts.title,
    rows: b.facts.rows.map((r) => ({ label: r.label, value: r.value, note: r.sub })),
  },
});

/** A row's line under its sentence: the site, where, how many pages, the effect, the cause, the time. */
const lineOf = (r: ChangesLogRowView) =>
  [r.site, r.where, r.pages, r.effect === 'none' ? null : r.effect, r.cause, r.time]
    .filter(Boolean)
    .join(' · ');

function Row({ r }: { r: ChangesLogRowView }) {
  return (
    <li
      className={styles.li}
      data-v2-change-row={r.kind}
      data-v2-verdicts={r.verdict?.verdict ?? undefined}
    >
      <div className={styles.main}>
        <span>
          <StatusPill state={r.pill.state}>{r.pill.label}</StatusPill>
        </span>
        <b className={styles.title}>
          {r.summary}
          {r.subject ? <span className={styles.subject}> · {r.subject}</span> : null}
        </b>
        {r.verdict ? (
          <VerdictCell verdict={r.verdict.verdict} evidence={r.verdict.evidence} />
        ) : null}
        <span className={styles.sub}>{lineOf(r)}</span>
      </div>
      <a className={styles.lnk} href={r.link.href}>
        {r.link.label}
        <VisuallyHidden>{`: ${r.summary} (${r.site}, ${r.when})`}</VisuallyHidden>
        <svg className={styles.arrow} viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 8h10M9 4l4 4-4 4" />
        </svg>
      </a>
    </li>
  );
}

/**
 * Every change across the account, as d1/research/v2-changes.html draws it (r5): the head band with
 * the latest check day's largest change, then "All changes", whose filters are links that set the
 * page's query, and whose rows are grouped by the day they happened. The band's fix is the page's one
 * orange element.
 */
export function ChangesLogScreen({ data }: { data: ChangesLogView }) {
  return (
    <AccountFrame shell={data.shell}>
      {data.band ? (
        // The band's verdicts vouch a "blocked" in its title (FACTS I2).
        <div data-v2-verdicts={data.band.verdicts.join(' ') || undefined}>
          <HeadlineCard h={bandCard(data.band)} />
        </div>
      ) : (
        <header className={shared.header}>
          <h1 className={shared.title}>{data.title}</h1>
        </header>
      )}
      {data.notice ? (
        <p role="status" className={styles.notice}>
          {data.notice}
        </p>
      ) : null}
      <Card as="section" className={shared.panel} aria-labelledby="changes-all">
        <div className={styles.head}>
          <h2 id="changes-all" className={styles.h2}>
            {data.listTitle}
          </h2>
          {data.headline ? (
            <span className={styles.meta}>
              {data.headline}
              {data.newNote ? ` ${data.newNote}` : null}
            </span>
          ) : null}
        </div>
        <nav className={styles.filters} aria-label={data.filtersLabel}>
          {data.filters.map((f) => (
            <FilterGroup key={f.name} name={f.name} links={f.links} />
          ))}
        </nav>
        {data.rows.length ? (
          <div aria-label={data.tableLabel} role="region">
            {data.days.map((d) => (
              <section key={d.label} aria-label={d.label}>
                <h3 className={styles.day} data-v2-day={d.label}>
                  {d.label}
                </h3>
                <ul className={styles.list}>
                  {d.rows.map((r) => (
                    <Row key={r.key} r={r} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <p className={styles.empty}>{data.empty}</p>
        )}
      </Card>
    </AccountFrame>
  );
}
