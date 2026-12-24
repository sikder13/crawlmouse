import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { RecordTable } from '../../RecordTable';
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

/** What can keep a page out of search, each with the next step (issue #532): one card per row on a phone. */
function Indexing({ data }: { data: StructureView['indexing'] }) {
  return (
    <Card as="section" className={styles.panel}>
      <div className={own.indexingHead}>
        <Heading level={2} size="s">
          {data.heading}
        </Heading>
        <div className={styles.sub}>{data.sub}</div>
      </div>
      <div className={own.indexingBody}>
        <RecordTable
          label={data.heading}
          columns={[
            { header: 'Check' },
            { header: 'Status' },
            { header: 'What the audit read' },
            { header: 'Next step' },
          ]}
          rows={data.rows.map((r) => ({
            key: r.key,
            cells: [
              <b key="n" className={own.indexingName}>
                {r.name}
              </b>,
              <StatusPill key="s" state={r.status.state}>
                {r.status.label}
              </StatusPill>,
              <span key="f">
                {r.found}
                {r.pages ? <span className={own.indexingPages}>{r.pages}</span> : null}
              </span>,
              r.next,
            ],
          }))}
        />
      </div>
    </Card>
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
            columns={[
              { header: 'Page', mono: true },
              { header: 'Links in', numeric: true, mono: true },
              { header: 'Found via' },
              { header: 'Suggested parent', mono: true },
              { header: 'Crawlers that read its text', numeric: true, mono: true },
              { header: 'Last changed', numeric: true, mono: true, muted: true },
            ]}
            rows={orphans.rows.map((r) => ({
              key: r.page,
              cells: [r.page, r.linksIn, r.foundVia, r.parent, r.reading, r.lastChanged],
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
        text="Pro re-runs the audit weekly and shows the pages added or lost since the last one."
        href={frame.offerHref}
      />
    </SegmentShell>
  );
}
