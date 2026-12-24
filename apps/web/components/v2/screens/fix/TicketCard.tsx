'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '../../Button';
import { Card } from '../../Card';
import { Heading } from '../../Heading';
import { track } from '../../../../lib/analytics';
import { TICKET_COPY } from '../../../../lib/v2/copy/ticket';
import type { ActionView } from '../../../../lib/v2/view/account-actions';
import type { FindingTicket } from '../../../../lib/v2/view/ticket';
import { FIX_WORKSPACE_COPY as W } from '../../../../lib/v2/copy/fix-workspace';
import type { PacketBodyView } from '../../../../lib/v2/view/fix';
import { ActionControl } from '../account/ActionControl';
import styles from './FixScreen.module.css';
import { ChosenDeveloperForm } from './PacketChoice';

/** `ticket_copied`'s properties: no ticket text, address or URL (S-10). */
export interface TicketCopied {
  finding_type: string;
  surface: 'result' | 'site' | 'report';
  plan: 'free' | 'pro' | 'agency';
}

/** How long the "Copied" notice stays before the status region empties again. */
const NOTICE_MS = 3000;

/**
 * The fix page's Send to developer step: a finding's client summary and developer ticket (S-10),
 * folded under its three actions: copy the whole as
 * Markdown, which sends one `ticket_copied` when the copy succeeds; send it by email (`send`, the
 * email-developer form, whose route sends `ticket_sent` and holds Free to its tickets); and open
 * the ticket's own page (`href`). `send` is null where the plan's tickets are spent, and
 * `remaining` then says so.
 */
export function TicketCard({
  data,
  event,
  send,
  href,
  remaining = null,
  bodies = null,
}: {
  data: FindingTicket;
  event: TicketCopied;
  send: ActionView | null;
  href: string | null;
  remaining?: string | null;
  /** The packet's bodies: the mail then holds the framework the reader chose. */
  bodies?: PacketBodyView[] | null;
}) {
  const { summary, ticket } = data;
  const h = TICKET_COPY.headings;
  const f = TICKET_COPY.fields;
  const [notice, setNotice] = useState('');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const say = (words: string) => {
    setNotice(words);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNotice(''), NOTICE_MS);
  };

  const copy = async () => {
    try {
      if (!navigator.clipboard) throw new Error('no clipboard API');
      await navigator.clipboard.writeText(data.markdown);
      say(TICKET_COPY.actions.copied);
      track('ticket_copied', { ...event });
    } catch {
      say(TICKET_COPY.actions.copyRefused);
    }
  };

  return (
    <Card as="section" className={styles.card} aria-label={W.send}>
      <Heading level={2} size="s">
        {W.send}
      </Heading>
      <p className={styles.body}>{ticket.title}</p>
      <div className={styles.hdSub}>{ticket.confidence}</div>
      {ticket.note ? (
        <p className={styles.body} data-v2-needs-review="">
          {ticket.note}
        </p>
      ) : null}

      <div className={styles.stepActions}>
        <Button variant="default" size="sm" onClick={() => void copy()}>
          {TICKET_COPY.actions.copy}
        </Button>
        <span role="status">{notice}</span>
        {send ? (
          bodies ? (
            <ChosenDeveloperForm action={send} bodies={bodies} />
          ) : (
            <ActionControl action={send} />
          )
        ) : null}
        {href ? (
          <Button variant="quiet" size="sm" href={href}>
            {TICKET_COPY.actions.open}
          </Button>
        ) : null}
      </div>
      {remaining ? <p className={styles.body}>{remaining}</p> : null}

      <details className={styles.fold} data-v2-technical="">
        <summary>{W.ticketDetail}</summary>
        <div className={styles.ticketDetail}>
          <Heading level={3} size="s">
            {h.summary}
          </Heading>
          <p className={styles.body}>{summary.text}</p>

          <Heading level={3} size="s">
            {h.ticket}
          </Heading>
          <dl className={`${styles.body} ${styles.facts}`}>
            <dt>{f.example}</dt>
            <dd>
              <code>{ticket.example}</code>
            </dd>
            <dt>{f.passing}</dt>
            <dd>
              {ticket.passing === null ? TICKET_COPY.noPassing : <code>{ticket.passing}</code>}
            </dd>
            <dt>{f.affected}</dt>
            <dd>{ticket.affected.line}</dd>
            <dt>{f.template}</dt>
            <dd>
              {ticket.template === null ? TICKET_COPY.noTemplate : <code>{ticket.template}</code>}
            </dd>
          </dl>
          {(
            [
              [h.reproduce, ticket.reproduce],
              [h.change, ticket.change],
            ] as const
          ).map(([title, lines]) => (
            <div key={title}>
              <Heading level={3} size="s">
                {title}
              </Heading>
              <ul className={styles.body}>
                {lines.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </div>
          ))}
          <Heading level={3} size="s">
            {h.prove}
          </Heading>
          <ul className={styles.body}>
            {ticket.prove.map((l) => (
              <li key={l}>{l}</li>
            ))}
            <li>
              {ticket.retestHref === null ? (
                TICKET_COPY.retest(null)
              ) : (
                <a href={ticket.retestHref}>Retest</a>
              )}
            </li>
          </ul>
        </div>
      </details>
    </Card>
  );
}
