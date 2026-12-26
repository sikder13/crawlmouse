'use client';

import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  IMPORT_ENDPOINT,
  IMPORT_TEXT_MAX,
  type ImportAnswer,
} from '../../../../lib/v2/agency/import-list';
import { MATRIX_COPY } from '../../../../lib/v2/copy/agency';
import type { MatrixView } from '../../../../lib/v2/view/agency-matrix';
import { Button } from '../../Button';
import { Card } from '../../Card';
import field from '../../Field.module.css';
import { StatusPill } from '../../StatusPill';
import { Table } from '../../Table';
import { useLive } from '../account/LiveActions';
import shared from '../account/AccountScreen.module.css';
import styles from './AgencyScreen.module.css';

const COPY = MATRIX_COPY.import;

type State = 'idle' | 'sending' | { error: string } | ImportAnswer;
type Importer = NonNullable<MatrixView['importer']>;

/**
 * The import of a list or a CSV of client sites (issue #542), on a live page only, as the add-site
 * field is. A chosen file fills the list, so what is sent can be read and changed first. The answer is
 * drawn as one row per address, and the page's own list is read again under it.
 */
export function ImportSites({ importer }: { importer: Importer }) {
  return useLive() ? <ImportForm importer={importer} /> : null;
}

function ImportForm({ importer }: { importer: Importer }) {
  const id = useId();
  const router = useRouter();
  const list = useRef<HTMLTextAreaElement>(null);
  const [state, setState] = useState<State>('idle');
  // As the page opened: an import that adds the first client does not fold its own results away.
  const [open] = useState(importer.open);
  const sending = state === 'sending';
  const error = typeof state === 'object' && 'error' in state ? state.error : null;
  const answer = typeof state === 'object' && 'results' in state ? state : null;

  // Every site of the plan is in use: the results of the import that filled it stay.
  if (importer.left === 0 && state === 'idle') return null;

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    const text = file.size > IMPORT_TEXT_MAX ? null : await file.text().catch(() => '\0');
    // The same file can be chosen again once it is changed.
    input.value = '';
    if (text === null) return setState({ error: COPY.tooLong });
    // A spreadsheet's own file is not text: it holds zero bytes.
    if (text.includes('\0')) return setState({ error: COPY.notText });
    if (list.current) list.current.value = text;
    setState('idle');
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (sending) return;
    const domains = list.current?.value ?? '';
    if (domains.trim() === '') return setState({ error: COPY.empty });
    setState('sending');
    try {
      const res = await fetch(IMPORT_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ domains }),
      });
      if (res.status === 401) return setState({ error: COPY.signedOut });
      const body = (await res.json()) as ImportAnswer | { message?: string };
      if (!('results' in body)) return setState({ error: body.message ?? COPY.failed });
      if (body.added === body.results.length && list.current) list.current.value = '';
      setState(body);
    } catch {
      setState({ error: COPY.failed });
    }
    // Also after a lost answer: what it added is then in the list.
    router.refresh();
  }

  return (
    <Card as="section" className={shared.panel} data-v2-addition="">
      <details open={open}>
        <summary className={styles.importSummary}>{COPY.summary}</summary>
        <form
          method="post"
          action={IMPORT_ENDPOINT}
          className={`${styles.form} ${styles.importForm}`}
          onSubmit={submit}
          noValidate
        >
          <p id={`${id}-hint`} className={styles.importHint}>
            {COPY.hint}
          </p>
          <div className={`${styles.stack} ${styles.importField}`}>
            <label htmlFor={`${id}-list`} className={styles.label}>
              {COPY.list}
            </label>
            <textarea
              ref={list}
              id={`${id}-list`}
              name="domains"
              rows={6}
              placeholder={COPY.placeholder}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={error !== null || undefined}
              aria-describedby={`${id}-hint ${id}-error`}
              className={`${field.input} ${styles.importList}`}
            />
          </div>
          <div className={`${styles.stack} ${styles.importField}`}>
            <label htmlFor={`${id}-file`} className={styles.label}>
              {COPY.file}
            </label>
            <input
              id={`${id}-file`}
              type="file"
              accept=".csv,.txt,text/csv,text/plain"
              className={styles.importFile}
              onChange={onFile}
            />
          </div>
          <p id={`${id}-error`} role="alert" className={styles.importError}>
            {error}
          </p>
          <Button type="submit" busy={sending} disabled={sending}>
            {sending ? COPY.sending : COPY.submit}
          </Button>
        </form>
        <p role="status" className={styles.importDone}>
          {answer ? COPY.done(answer.added, answer.results.length) : null}
        </p>
        {answer ? (
          <Table
            label={COPY.resultsLabel}
            rowHeader
            className={`${shared.rowHeaded} ${styles.importResults}`}
            columns={[
              { header: COPY.columns.address, mono: true },
              { header: COPY.columns.result },
              { header: COPY.columns.why },
            ]}
            rows={answer.results.map((r, i) => ({
              key: String(i),
              cells: [
                <span key="a" className={shared.breakAnywhere}>
                  {r.input}
                </span>,
                r.outcome === 'added' ? (
                  <StatusPill key="s" state="ok">
                    {COPY.added}
                  </StatusPill>
                ) : (
                  <StatusPill key="s" state="warn">
                    {COPY.notAdded}
                  </StatusPill>
                ),
                r.message,
              ],
            }))}
          />
        ) : null}
      </details>
    </Card>
  );
}
