import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { ScrollRegion } from '../../ScrollRegion';
import { Table } from '../../Table';
import { MapSvg } from '../../map/MapSvg';
import { LINK_MAP_COPY } from '../../../../lib/v2/copy/link-map';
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

/**
 * Site structure, to d1/092: the head, the section's fixes ranked, then the crawl's map and the
 * orphan pages with where each belongs, and the Pro line.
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
        action={
          data.openMap ? <Button href={data.openMap.href}>{data.openMap.label}</Button> : undefined
        }
      />
      <FixThese id="fixes" fixes={data.fixes} asks={frame} />
      {data.map ? <LinkMap map={data.map} /> : null}
      {data.noMap ? (
        <Card as="section" className={styles.panel} data-v2-no-map="">
          <div className={`${layout.row} ${styles.hd}`}>
            <Heading level={2} size="s">
              {LINK_MAP_COPY.heading}
            </Heading>
          </div>
          <p className={styles.footnote}>{data.noMap}</p>
        </Card>
      ) : null}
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
      <ProLine
        lead="A new page often goes live with nothing linking to it."
        text="Pro re-runs the audit weekly and shows the pages added or lost since the last one."
        href={frame.offerHref}
      />
    </SegmentShell>
  );
}
