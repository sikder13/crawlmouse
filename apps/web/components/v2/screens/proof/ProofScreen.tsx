import { Heading } from '../../Heading';
import { StatusPill } from '../../StatusPill';
import { Table } from '../../Table';
import layout from '../../layout.module.css';
import shell from '../../PageShell.module.css';
import { PROOF_COPY as COPY } from '../../../../lib/v2/copy/proof';
import type { ProofBlockView, ProofSideView, ProofView } from '../../../../lib/v2/view/proof';
import styles from './ProofScreen.module.css';

/**
 * The proof page (CC-31 D6b): a report's stored document, drawn for a client to read, in D2's
 * shared report (research/v2-public-report.html, p_compare, p_proven, p_baseline). Each string it
 * shows is one of the view's, or a label of `PROOF_COPY`, in an element of its own, and it has no
 * action: no button, no form and no orange element. The breadcrumb names the site, the document's
 * first line; its other lines are the meta list over the title. Each section is a card; a
 * before-and-after pair is two sides with an arrow between them, one under the other on a phone.
 */
export function ProofScreen({
  data,
  back,
}: {
  data: ProofView;
  /**
   * A member's way back to the page the report was opened from (QA dashboard walk D-28): the
   * signed-in reader of `/reports/<id>` had none. A client's share link passes none.
   */
  back?: { href: string; label: string };
}) {
  const [site, ...meta] = data.lines;
  return (
    <div className={shell.shell} data-v2-shell="" data-v2-proof="">
      <main className={`${layout.wrap} ${styles.main}`}>
        <nav className={styles.crumb} aria-label="Breadcrumb">
          <ol>
            {back ? (
              <li data-v2-proof-back="">
                <a href={back.href}>{back.label}</a>
              </li>
            ) : (
              <li>
                <span>{COPY.shared}</span>
              </li>
            )}
            {site !== undefined ? (
              <li>
                <span aria-current="page">{site}</span>
              </li>
            ) : null}
          </ol>
          <div className={styles.pact} data-v2-proof-crumb-actions="">
            <StatusPill state="neutral">{COPY.readOnly}</StatusPill>
          </div>
        </nav>
        {data.cover ? (
          // S-531: the page's one h1 stays the report's title, so the cover's is a paragraph.
          <section className={styles.cover} aria-label={COPY.cover} data-v2-proof-cover="">
            <p className={styles.coverTitle}>{data.cover.title}</p>
            <Facts rows={data.cover.rows} />
          </section>
        ) : null}
        <header className={styles.head}>
          {meta.length ? (
            <ul className={styles.meta}>
              {meta.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          ) : null}
          <Heading level={1} size="l">
            {data.title}
          </Heading>
        </header>
        {data.sections.map((section, i) => (
          <section key={i} className={styles.card} data-v2-proof-card="">
            {section.heading ? (
              <Heading level={2} size="s">
                {section.heading}
              </Heading>
            ) : null}
            {section.blocks.map((block, j) => (
              // A pair's title sits one level under its section's heading, or under the page's
              // title where the section has none, so the outline has no gap.
              <Block key={j} block={block} pairLevel={section.heading ? 3 : 2} />
            ))}
          </section>
        ))}
        {data.notMeasured ? (
          <section className={styles.card} data-v2-proof-card="">
            <Heading level={2} size="s">
              {data.notMeasured.title}
            </Heading>
            <ul className={styles.sentences}>
              {data.notMeasured.items.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          </section>
        ) : null}
      </main>
      <footer className={`${layout.wrap} ${styles.foot}`}>
        {data.footer.href ? (
          <a href={data.footer.href}>{data.footer.text}</a>
        ) : (
          <span>{data.footer.text}</span>
        )}
      </footer>
    </div>
  );
}

function Facts({ rows }: { rows: { label: string; value: string }[] }) {
  return (
    <dl className={styles.facts}>
      {rows.map((row, i) => (
        <div key={i} className={styles.fact}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Block({ block, pairLevel }: { block: ProofBlockView; pairLevel: 2 | 3 }) {
  switch (block.type) {
    case 'text':
      return <p className={styles.text}>{block.text}</p>;
    case 'facts':
      return <Facts rows={block.rows} />;
    case 'table':
      return (
        <div className={styles.tableWrap}>
          <Table
            label={block.label}
            // The first cell names its row where each row has one: an empty header cell names
            // nothing, so a table with such a row keeps plain cells.
            rowHeader={block.rows.every((cells) => (cells[0] ?? '').trim() !== '')}
            heading={block.caption ? <p className={styles.caption}>{block.caption}</p> : null}
            columns={block.columns.map((header) => ({ header }))}
            rows={block.rows.map((cells, i) => ({ key: String(i), cells }))}
          />
        </div>
      );
    case 'pair':
      return (
        <article className={styles.pair}>
          {block.title ? (
            <Heading level={pairLevel} size="s">
              {block.title}
            </Heading>
          ) : null}
          <div className={styles.sides} data-v2-pair-sides="">
            <Side side={block.before} />
            <span className={styles.arrow} aria-hidden="true" data-arrow={COPY.arrow} />
            <Side side={block.after} />
          </div>
        </article>
      );
  }
}

function Side({ side }: { side: ProofSideView }) {
  return (
    <div className={styles.side} data-v2-proof-side="">
      <p className={styles.sideLabel}>
        <span>{side.label}</span>
        <span className={styles.date}>{side.date}</span>
      </p>
      <p className={styles.value}>{side.value}</p>
      {side.evidence.length ? (
        <ul className={styles.sentences}>
          {side.evidence.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
