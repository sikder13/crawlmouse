'use client';

import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { WATCHED_PAGES_COPY as COPY } from '../../../../lib/v2/copy/watched-pages';
import type { WatchedPagesView, WatchedPageView } from '../../../../lib/v2/view/watched-pages';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { Field } from '../../Field';
import { StatusPill } from '../../StatusPill';
import { Table } from '../../Table';
import { useRefresh } from '../../../../lib/use-refresh';
import stack from '../../shared/TimelineTable.module.css';
import shared from '../account/AccountScreen.module.css';
import { useLive } from '../account/LiveActions';
import { CardHead } from '../account/parts';
import styles from './WatchedPages.module.css';

/** The sentence for an answer that changed nothing: the route's own, else one for its status. */
function refusal(status: number, message: unknown): string {
  if (typeof message === 'string' && message !== '') return message;
  if (status === 401) return COPY.said.signedOut;
  if (status === 404) return COPY.said.notFound;
  return COPY.said.noAnswer;
}

/** What is said of a page added: where it is read when not as typed, and a 404 or 410 it answered. */
function addedText(path: string, servedAt: unknown, status: unknown): string {
  return [
    COPY.said.added(path),
    ...(typeof servedAt === 'string' ? [COPY.said.servedAt(servedAt)] : []),
    ...(status === 404 || status === 410 ? [COPY.said.gone(status)] : []),
  ].join(' ');
}

type ListProps = Omit<WatchedPagesView, 'shell' | 'timelineHref' | 'lead'>;

/** The form and the table. A preview draws the controls and they do nothing. */
export function WatchedPagesList(props: ListProps) {
  return useLive() ? <LiveList {...props} /> : <List {...props} onSaved={null} />;
}

/** Has the page read again after each change, so the rows shown are the database's. */
function LiveList(props: ListProps) {
  const [, refresh] = useRefresh();
  return <List {...props} onSaved={refresh} />;
}

/** Each press sends one request; none where `onSaved` is null. */
function List({
  site,
  pages,
  max,
  canAdd,
  canRemove,
  note,
  onSaved,
}: ListProps & { onSaved: (() => void) | null }) {
  /** Set on the press itself: a second one can come before the buttons are drawn disabled. */
  const sending = useRef(false);
  const status = useRef<HTMLParagraphElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** `refused` is a 400 to the form: what was typed cannot be used. */
  const [said, setSaid] = useState<{ text: string; bad: boolean; refused?: boolean }>({
    text: '',
    bad: false,
  });

  const send = async (what: string, method: 'POST' | 'DELETE', body: object, done: string) => {
    if (!onSaved || sending.current) return false;
    sending.current = true;
    setBusy(what);
    setSaid({ text: '', bad: false });
    let saved = false;
    try {
      const res = await fetch(`/api/sites/${encodeURIComponent(site.id)}/watched-pages`, {
        method,
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
      });
      const answer = (await res.json().catch(() => null)) as {
        added?: unknown;
        removed?: unknown;
        page?: { path?: unknown; last_status?: unknown };
        servedAt?: unknown;
        message?: unknown;
      } | null;
      saved = res.ok && (answer?.added === true || answer?.removed === true);
      const path = answer?.page?.path;
      setSaid(
        saved
          ? {
              text:
                typeof path === 'string'
                  ? addedText(path, answer?.servedAt, answer?.page?.last_status)
                  : done,
              bad: false,
            }
          : {
              text: refusal(res.status, answer?.message),
              bad: !res.ok || !answer?.message,
              refused: method === 'POST' && res.status === 400,
            },
      );
      if (saved) onSaved();
    } catch {
      setSaid({ text: COPY.said.noAnswer, bad: true });
    }
    sending.current = false;
    setBusy(null);
    return saved;
  };

  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const fields = new FormData(form);
    const url = String(fields.get('url') ?? '');
    const label = String(fields.get('label') ?? '');
    if (await send('add', 'POST', { url, label }, COPY.said.added(url))) form.reset();
  };

  const remove = async (page: WatchedPageView) => {
    if (await send(page.id, 'DELETE', { id: page.id }, COPY.said.removed(page.path))) {
      // The pressed button goes with its row, so the reader is left at what was said.
      status.current?.focus();
    }
  };

  const full = pages.length >= max;
  const columns = [
    COPY.columns.page,
    COPY.columns.state,
    COPY.columns.checked,
    COPY.columns.changed,
    ...(canRemove ? [COPY.removeColumn] : []),
  ];
  return (
    <>
      {canAdd && !full ? (
        <Card as="section" className={shared.panel}>
          <CardHead title={COPY.form.title} />
          <form className={styles.form} onSubmit={add} noValidate>
            <div className={styles.address}>
              <Field
                id="watched-url"
                name="url"
                label={COPY.form.url}
                placeholder={COPY.form.urlHint}
                autoComplete="off"
                describedBy="watched-said"
                invalid={said.refused}
                className={styles.input}
              />
            </div>
            <div className={styles.name}>
              <Field
                id="watched-label"
                name="label"
                label={COPY.form.label}
                autoComplete="off"
                className={styles.input}
              />
            </div>
            <Button
              type="submit"
              variant="primary"
              disabled={busy !== null}
              busy={busy === 'add' || undefined}
            >
              {busy === 'add' ? COPY.form.busy : COPY.form.submit}
            </Button>
          </form>
        </Card>
      ) : null}
      {note || (canAdd && full) ? (
        <p className={styles.note}>{note ?? COPY.form.full(max)}</p>
      ) : null}
      {/* In the page while empty, so a screen reader announces what is put into it. */}
      <p
        id="watched-said"
        ref={status}
        role="status"
        tabIndex={-1}
        className={said.bad ? `${styles.said} ${styles.bad}` : styles.said}
      >
        {said.text}
      </p>

      <Card as="section" className={shared.panel}>
        <CardHead title={COPY.tableTitle} sub={COPY.used(pages.length, max)} />
        {pages.length === 0 ? (
          <p className={styles.empty}>
            {COPY.empty}
            {canAdd ? ` ${COPY.emptyOwner}` : null}
          </p>
        ) : (
          <div className={`${stack.stacked} ${styles.table}`}>
            <Table
              shade
              label={COPY.tableTitle}
              rowHeader
              // A phone lays each row out as a block: the roles keep it read as a table.
              roles
              className={shared.rowHeaded}
              columns={columns.map((header) => ({ header }))}
              rows={pages.map((p) => ({
                key: p.id,
                cells: [
                  <span key="p" className={styles.page}>
                    <span className={styles.path}>{p.path}</span>
                    {p.label ? <span className={styles.label}>{p.label}</span> : null}
                  </span>,
                  <span key="s" className={styles.state}>
                    <StatusPill state={p.state.pill}>{p.state.text}</StatusPill>
                    {p.state.crawlers ? (
                      <span className={styles.crawlers}>{p.state.crawlers}</span>
                    ) : null}
                    {p.warning ? <span className={styles.warning}>{p.warning}</span> : null}
                  </span>,
                  <Named key="c" name={COPY.columns.checked}>
                    {p.checked}
                  </Named>,
                  <Named key="d" name={COPY.columns.changed}>
                    {p.changed}
                  </Named>,
                  ...(canRemove
                    ? [
                        <Button
                          key="r"
                          size="sm"
                          variant="quiet"
                          disabled={busy !== null}
                          busy={busy === p.id || undefined}
                          ariaLabel={`${busy === p.id ? COPY.removing : COPY.remove} ${p.path}`}
                          onClick={() => void remove(p)}
                        >
                          {busy === p.id ? COPY.removing : COPY.remove}
                        </Button>,
                      ]
                    : []),
                ],
              }))}
            />
          </div>
        )}
      </Card>
    </>
  );
}

/** A cell with its column's name before it, which a phone draws and a screen reader has already. */
function Named({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <span className={stack.cellName} aria-hidden="true">
        {name}
      </span>
      {children}
    </>
  );
}
