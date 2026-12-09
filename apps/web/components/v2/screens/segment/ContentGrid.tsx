'use client';

import { useState } from 'react';
import { Heading } from '../../Heading';
import { RecordTable } from '../../RecordTable';
import { StatusPill } from '../../StatusPill';
import { VisuallyHidden } from '../../VisuallyHidden';
import type { ContentCell, ContentView } from '../../../../lib/v2/view/segment/content';
import { CopyText } from './CopyText';
import layout from '../../layout.module.css';
import table from '../../Table.module.css';
import { RawBlock, SelectionStatus } from './SegmentParts';
import styles from './SegmentScreen.module.css';
import own from './ContentScreen.module.css';

type Props = { grid: NonNullable<ContentView['grid']> } & Pick<
  ContentView,
  'initial' | 'noFailing'
>;

/**
 * The quotability checks by section, in the framed table the owner-approved file draws (a card
 * per check on a phone). Each result is a button: selecting it (click, or Enter or
 * Space on a focused button) shows the pages in the record that fail that check there, and the
 * first words a crawler reads of one of them, in a band that announces the change.
 */
export function ContentGrid({ grid, initial, noFailing }: Props) {
  const [selected, setSelected] = useState<string | null>(initial);
  const found = grid.rows
    .flatMap((r) => r.cells.map((c) => (c ? { row: r, c } : null)))
    .find((x) => x?.c.id === selected);

  const cellButton = (label: string, c: ContentCell) => (
    <button
      type="button"
      className={own.select}
      aria-pressed={c.id === selected}
      aria-controls="content-evidence"
      onClick={() => setSelected(c.id)}
      data-v2-cell={c.id}
    >
      <VisuallyHidden>{`${c.section}, ${label}: `}</VisuallyHidden>
      <StatusPill state={c.state}>{c.text}</StatusPill>
    </button>
  );

  return (
    <>
      <RecordTable
        label="Quotability checks by section"
        columns={[
          { header: 'What it looks for' },
          ...grid.columns.map((c) => ({ header: c.label })),
        ]}
        rows={grid.rows.map((r) => ({
          key: r.check,
          cells: [
            <>
              <b className={own.check}>{r.label}</b>
              <span className={own.why}>{r.why}</span>
            </>,
            ...r.cells.map((c, i) =>
              c ? (
                <span key={c.id}>{cellButton(r.label, c)}</span>
              ) : (
                <span key={i} className={table.mutedCell}>
                  —
                </span>
              ),
            ),
          ],
        }))}
      />
      {grid.notChecked ? (
        <p className={own.notChecked} data-v2-addition="">
          {grid.notChecked}
        </p>
      ) : null}
      <SelectionStatus
        text={
          found
            ? `${found.c.section}, ${found.row.label}: ${found.c.text}; the pages are below`
            : ''
        }
      />
      {found ? (
        <div id="content-evidence" className={styles.evidence} data-v2-evidence-band="">
          {found.c.evidence ? (
            <div className={`${layout.row} ${styles.evidenceHead}`}>
              <Heading level={3} size="s" className={styles.evidenceTitle}>
                {found.c.evidence.title}
              </Heading>
              <CopyText text={found.c.evidence.text}>Copy</CopyText>
            </div>
          ) : null}
          <div className={styles.g2}>
            {found.c.evidence ? (
              <RawBlock label="First words, rendered">{found.c.evidence.text}</RawBlock>
            ) : null}
            <div className={own.failingCol} data-v2-addition="">
              {found.c.failing.length ? (
                <>
                  <p className={`${styles.muted} ${styles.small}`}>
                    Pages in this record that fail “{found.row.label}” in the {found.c.section}:
                  </p>
                  <ul className={own.failing}>
                    {found.c.failing.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className={`${styles.muted} ${styles.small}`}>{noFailing}</p>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
