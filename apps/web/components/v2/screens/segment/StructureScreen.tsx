import type { ReactNode } from 'react';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { ScrollRegion } from '../../ScrollRegion';
import { StatusPill } from '../../StatusPill';
import { Table } from '../../Table';
import { MapSvg } from '../../map/MapSvg';
import { hasPacketToCopy } from '../../../../lib/v2/view/no-packet';
import type { StructureMapView, StructureView } from '../../../../lib/v2/view/segment/structure';
import { ExportCsv, FixThese, ProLine, VerdictCard } from './SegmentParts';
import { SegmentShell } from './SegmentShell';
import layout from '../../layout.module.css';
import styles from './SegmentScreen.module.css';
import own from './StructureScreen.module.css';

/** The crawl's link map, static here, with its legend in a band under it. */
function LinkMap({ map }: { map: StructureMapView }) {
  return (
    <Card as="section" className={own.stage}>
      <ScrollRegion label="Link map" className={own.mapScroll}>
        <div className={own.canvas}>
          <MapSvg nodes={map.nodes} positions={map.positions} label={map.label} />
        </div>
      </ScrollRegion>
      <div className={`${layout.row} ${own.legend}`}>
        <span className={layout.row}>
          <span className={own.keyDot} />
          page
        </span>
        {map.legend.jsOnly ? (
          <span className={layout.row}>
            <span className={own.keyTriangle} />
            JavaScript-only · {map.legend.jsOnly}
          </span>
        ) : null}
        {map.legend.orphans ? (
          <span className={layout.row}>
            <span className={own.keySquare} />
            orphan · {map.legend.orphans}
          </span>
        ) : null}
        {map.legend.jsLinks ? (
          <span className={layout.row}>
            <span className={own.keyDash} />
            JavaScript-only link
          </span>
        ) : null}
        <span className={layout.mut}>{map.caption}</span>
        <Button variant="quiet" size="sm" href={map.exploreHref} className={own.explore}>
          {map.explore}
        </Button>
      </div>
    </Card>
  );
}

/** What a row read, then the pages it names; those the sitemap leaves out are links, one a line. */
function IndexingFound({ row }: { row: StructureView['indexing']['rows'][number] }) {
  const { found, pages, leftOut } = row;
  const list = (links: NonNullable<typeof leftOut>['shown']) => (
    <ul className={own.leftOut}>
      {links.map((l, i) => (
        <li key={`${i} ${l.href}`}>
          <a href={l.href} target="_blank" rel="noreferrer">
            {l.path}
          </a>
        </li>
      ))}
    </ul>
  );
  return (
    <div>
      {found}
      {pages ? <div className={own.indexingPages}>{pages}</div> : null}
      {leftOut ? (
        <>
          <div className={own.leftOutLabel}>Not in the sitemap:</div>
          {list(leftOut.shown)}
          {leftOut.more ? (
            <details className={own.leftOutMore}>
              <summary>{leftOut.more}</summary>
              <div>
                {list(leftOut.rest)}
                {leftOut.unlisted ? (
                  <div className={own.leftOutLabel}>{leftOut.unlisted}</div>
                ) : null}
              </div>
            </details>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/**
 * What can keep a page out of search (issue #532), in the orphan table's style: each check with its
 * next step, or "Nothing to do." once when all pass. A row's cells stack on a phone.
 */
function Indexing({ data }: { data: StructureView['indexing'] }) {
  const steps = data.summary === null;
  return (
    <Card as="section" className={styles.panel}>
      <div className={`${layout.row} ${styles.hd}`}>
        <div>
          <Heading level={2} size="s">
            {data.heading}
          </Heading>
          <div className={styles.sub}>{data.sub}</div>
          {data.summary ? <p className={own.indexingSummary}>{data.summary}</p> : null}
        </div>
      </div>
      <Table
        label="Indexing checks"
        roles
        className={`${own.stacked} ${own.indexing}`}
        columns={[
          { header: 'Check' },
          { header: 'Status' },
          { header: 'What the audit read' },
          ...(steps ? [{ header: 'Next step' }] : []),
        ]}
        rows={data.rows.map((r) => ({
          key: r.key,
          cells: [
            r.name,
            <StatusPill key="s" state={r.status.state}>
              {r.status.label}
            </StatusPill>,
            <IndexingFound key="f" row={r} />,
            ...(steps
              ? [
                  r.next === null ? (
                    <span key="n" className={own.noNext}>
                      —
                    </span>
                  ) : (
                    <div key="n">
                      <span className={own.cellName} aria-hidden="true">
                        Next step
                      </span>
                      {r.next}
                    </div>
                  ),
                ]
              : []),
          ],
        }))}
      />
    </Card>
  );
}

const ORPHAN_COLUMNS = [
  { header: 'Page', mono: true },
  { header: 'Links in', numeric: true, mono: true },
  { header: 'Found via' },
  { header: 'Suggested parent', mono: true },
  { header: 'Crawlers that read its text', numeric: true, mono: true },
  { header: 'Last changed', numeric: true, mono: true, muted: true },
];

/**
 * An orphan's value. On a phone, where the header is not drawn, the stylesheet draws its column's
 * name beside it from `data-label`, so the row's own text holds the values alone.
 */
function OrphanCell({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className={own.orphanCell} data-label={name}>
      <span>{children}</span>
    </div>
  );
}

/**
 * Site structure, to d1/092: the head, the section's fixes ranked, then the crawl's map and the
 * orphan pages with where each belongs, what can keep a page out of search, and the Pro line.
 */
export function StructureScreen({ data }: { data: StructureView }) {
  const { frame, headline, orphans } = data;
  return (
    <SegmentShell frame={frame} keep={data.keep} nextPrimary={!hasPacketToCopy(data.fixes)}>
      <VerdictCard
        frame={frame}
        title={headline.title}
        pill={headline.pill}
        body={headline.body}
        tiles={data.tiles}
        coverage={{ pages: data.coverage }}
      />
      <FixThese id="fixes" fixes={data.fixes} asks={frame} />
      {data.map ? <LinkMap map={data.map} /> : null}
      <Card as="section" className={styles.panel}>
        <div className={`${layout.row} ${styles.hd}`}>
          <div>
            <Heading level={2} size="s">
              {orphans.heading}
            </Heading>
            {orphans.sub ? <div className={styles.sub}>{orphans.sub}</div> : null}
          </div>
          {orphans.rows.length ? (
            <div className={`${layout.row} ${styles.hdActions}`}>
              <Button variant="quiet" size="sm" href={orphans.explorerHref}>
                Open in the explorer
              </Button>
              <ExportCsv frame={frame} offer="Export CSV with Pro" />
            </div>
          ) : null}
        </div>
        {orphans.rows.length ? (
          <Table
            label="Orphan pages"
            roles
            className={`${own.stacked} ${own.orphans}`}
            columns={ORPHAN_COLUMNS}
            rows={orphans.rows.map((r) => ({
              key: r.page,
              cells: [
                r.page,
                ...[r.linksIn, r.foundVia, r.parent, r.reading, r.lastChanged].map((value, i) => (
                  <OrphanCell key={i} name={ORPHAN_COLUMNS[i + 1]!.header}>
                    {value}
                  </OrphanCell>
                )),
              ],
            }))}
          />
        ) : null}
        {orphans.unlisted ? <p className={styles.footnote}>{orphans.unlisted}</p> : null}
        {orphans.notes.map((n) => (
          <p key={n} className={styles.footnote}>
            {n}
          </p>
        ))}
      </Card>
      <Indexing data={data.indexing} />
      <ProLine
        lead="A new page often goes live with nothing linking to it."
        text="Pro re-runs the audit weekly and emails you when one appears."
        href={frame.offerHref}
      />
    </SegmentShell>
  );
}
