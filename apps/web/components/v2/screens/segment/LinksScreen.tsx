import type { ReactNode } from 'react';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { StatusPill } from '../../StatusPill';
import { RecordTable } from '../../RecordTable';
import {
  NO_LINK_TEXT,
  REQUESTED_AS,
  type BasicsColumnView,
  type ErrorRowView,
  type LinksView,
  type PageRef,
  type ShortList,
} from '../../../../lib/v2/view/segment/links';
import {
  EXTERNAL_HEADING,
  type ExternalLinksView,
  type ExternalRowView,
} from '../../../../lib/v2/view/segment/external-links';
import { VerdictCard } from './SegmentParts';
import { SegmentShell } from './SegmentShell';
import layout from '../../layout.module.css';
import styles from './SegmentScreen.module.css';
import own from './LinksScreen.module.css';

/** A list of at most ten, then "and N more" opening the rest. */
function Short<T>({
  list,
  item,
  keyOf,
}: {
  list: ShortList<T>;
  item: (x: T) => ReactNode;
  keyOf: (x: T, i: number) => string;
}) {
  return (
    <>
      <ul className={own.list}>
        {list.shown.map((x, i) => (
          <li key={keyOf(x, i)} className={own.breakAnywhere}>
            {item(x)}
          </li>
        ))}
      </ul>
      {list.more ? (
        <details className={own.more}>
          <summary>{list.more}</summary>
          <ul className={own.list}>
            {list.rest.map((x, i) => (
              <li key={keyOf(x, i + list.shown.length)} className={own.breakAnywhere}>
                {item(x)}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}

const path = (p: PageRef) => <span className={own.mono}>{p.path}</span>;
const byUrl = (p: PageRef) => p.url;

/** The page's URL, and the URLs of the record that redirect to it. */
function PageCell({ r }: { r: ErrorRowView }) {
  return (
    <span className={`${own.mono} ${own.breakAnywhere}`}>
      {r.path}
      {r.via.length ? (
        <span className={own.anchor}> (redirected from {r.via.join(', ')})</span>
      ) : null}
    </span>
  );
}

/** "/a, /b and 1 more", then the links in the record that lead to the page, each with its text. */
function LinkedFrom({ r }: { r: ErrorRowView }) {
  return (
    <div className={own.breakAnywhere}>
      {r.linkedSummary}
      {r.linkedFrom.length ? (
        <details className={own.more}>
          <summary>Linked from</summary>
          <ul className={own.list}>
            {r.linkedFrom.map((l, i) => (
              <li key={`${l.url}-${i}`} className={own.breakAnywhere}>
                {path(l)}{' '}
                <span className={own.anchor}>
                  {l.anchor === null ? NO_LINK_TEXT : <>&ldquo;{l.anchor}&rdquo;</>}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/** A table of pages that answered an error: the page, its status, and the links that lead to it. */
function ErrorTable({
  label,
  pageHeader,
  tone,
  rows,
}: {
  label: string;
  pageHeader: string;
  tone: 'bad' | 'neutral';
  rows: ErrorRowView[];
}) {
  return (
    <RecordTable
      label={label}
      columns={[
        { header: pageHeader },
        { header: 'Status', mono: true },
        { header: 'Linked from' },
      ]}
      rows={rows.map((r) => ({
        // One row per URL and status: a URL that answered two statuses is two rows.
        key: `${r.status} ${r.url}`,
        cells: [
          <PageCell key="p" r={r} />,
          <StatusPill key="s" state={tone}>
            {String(r.status)}
          </StatusPill>,
          <LinkedFrom key="f" r={r} />,
        ],
      }))}
    />
  );
}

/** One check's card inside the panel; a card holding a table takes the whole row. */
function Check({
  heading,
  wide = false,
  children,
}: {
  heading: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={wide ? `${own.check} ${own.wide}` : own.check}>
      <Heading level={3} size="s">
        {heading}
      </Heading>
      {children}
    </section>
  );
}

/** A check of pages that answered an error, drawn only when it found one. */
function ErrorCheck({
  heading,
  rows,
  pageHeader,
  tone,
}: {
  heading: string;
  rows: ErrorRowView[];
  pageHeader: string;
  tone: 'bad' | 'neutral';
}) {
  if (!rows.length) return null;
  return (
    <Check heading={heading} wide>
      <ErrorTable label={heading} pageHeader={pageHeader} tone={tone} rows={rows} />
    </Check>
  );
}

function Basics({ col }: { col: BasicsColumnView }) {
  return (
    <Check heading={col.heading}>
      <div className={own.line}>{col.missingLine}</div>
      {col.missing.shown.length ? <Short list={col.missing} item={path} keyOf={byUrl} /> : null}
      <div className={own.line}>{col.sharedLine}</div>
      {col.shared.shown.length ? (
        <Short
          list={col.shared}
          keyOf={(g) => g.text}
          item={(g) => (
            <div className={own.group}>
              {g.line}
              <Short list={g.pages} item={path} keyOf={byUrl} />
            </div>
          )}
        />
      ) : null}
    </Check>
  );
}

function ExternalTable({ label, rows }: { label: string; rows: ExternalRowView[] }) {
  return (
    <RecordTable
      label={label}
      columns={[{ header: 'Link' }, { header: 'Result' }, { header: 'Linked from' }]}
      rows={rows.map((r) => ({
        key: r.url,
        cells: [
          <span key="u" className={`${own.mono} ${own.breakAnywhere}`}>
            {r.url}
          </span>,
          <StatusPill key="r" state={r.pill.state}>
            {r.pill.label}
          </StatusPill>,
          <span key="f" className={`${own.mono} ${own.breakAnywhere}`}>
            {r.linkedFrom}
          </span>,
        ],
      }))}
    />
  );
}

/** The external links check of a paid account's audit (F-11). */
function External({ data }: { data: ExternalLinksView }) {
  const { shown, rest, more } = data.rows;
  return (
    <Check heading={EXTERNAL_HEADING} wide>
      {data.lines.map((l) => (
        <p key={l} className={own.line}>
          {l}
        </p>
      ))}
      {shown.length ? (
        <div className={own.table}>
          <ExternalTable label={EXTERNAL_HEADING} rows={shown} />
        </div>
      ) : null}
      {more ? (
        <details className={own.more}>
          <summary>{more}</summary>
          <div className={own.table}>
            <ExternalTable label={`${EXTERNAL_HEADING}, ${more}`} rows={rest} />
          </div>
        </details>
      ) : null}
    </Check>
  );
}

/**
 * Links and pages (row 5), drawn as the owner-approved file draws it (d2 research,
 * v2-audit-sections.html, `data-tab="links"`; CTO note 093): one panel with a card per check. The
 * missing pages a link in the record leads to and the pages of the
 * record that link to them, the missing pages the record links to from 0 pages, the pages that
 * answered another error, redirects, and the titles and meta descriptions that are missing or shared. Headings are not read yet, and
 * the page says so. `external` is the external links card (F-11): the page passes it for a paid
 * account's kept audit only, and without it no word of the check is drawn.
 */
export function LinksScreen({
  data,
  external = null,
}: {
  data: LinksView;
  external?: ExternalLinksView | null;
}) {
  const { frame } = data;
  return (
    <SegmentShell frame={frame} keep={data.keep} nextPrimary>
      <VerdictCard
        frame={frame}
        title={data.headline.title}
        pill={data.headline.pill}
        body={data.body}
        tiles={data.tiles}
        coverage={data.coverage}
      />
      <Card as="section" className={styles.panel}>
        <div className={`${layout.row} ${own.head}`}>
          <Heading level={2} size="s">
            What we checked on each page
          </Heading>
          <span className={own.checked}>{data.coverage.read}</span>
        </div>
        <div className={own.grid}>
          <ErrorCheck
            heading="Broken links"
            rows={data.broken.rows}
            pageHeader="Missing page"
            tone="bad"
          />
          <ErrorCheck
            heading={data.unlinked.heading}
            rows={data.unlinked.rows}
            pageHeader="Missing page"
            tone="bad"
          />
          {data.errors.rows.length ? (
            <ErrorCheck
              heading={data.errors.heading}
              rows={data.errors.rows}
              pageHeader="Page"
              tone="neutral"
            />
          ) : data.broken.rows.length ? null : (
            <Check heading={data.errors.heading}>
              <p className={own.line}>{data.broken.empty}</p>
            </Check>
          )}
          {data.redirects.empty ? (
            <Check heading="Redirects">
              <p className={own.line}>{data.redirects.empty}</p>
            </Check>
          ) : (
            <Check heading="Redirects" wide>
              <RecordTable
                label="Redirects"
                columns={[
                  { header: REQUESTED_AS },
                  { header: 'Hops', mono: true },
                  { header: 'Ends at' },
                ]}
                rows={data.redirects.rows.map((r) => ({
                  key: r.url,
                  cells: [
                    <span key="p" className={`${own.mono} ${own.breakAnywhere}`}>
                      {r.path}
                    </span>,
                    <span key="h" className={`${own.mono} ${own.breakAnywhere}`}>
                      {r.hops}
                    </span>,
                    r.loop ? (
                      <StatusPill key="e" state="bad">
                        {r.endsText}
                      </StatusPill>
                    ) : (
                      <span key="e" className={`${own.mono} ${own.breakAnywhere}`}>
                        {r.endsText}
                      </span>
                    ),
                  ],
                }))}
              />
            </Check>
          )}
          {external ? <External data={external} /> : null}
          <Basics col={data.titles} />
          <Basics col={data.descriptions} />
          <Check heading="Headings">
            <p className={own.line}>{data.headings}</p>
          </Check>
        </div>
      </Card>
    </SegmentShell>
  );
}
