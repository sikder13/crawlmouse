/**
 * Why a stored message was not sent (issue #762), beside "Not sent" in the Sent log and in the incident
 * page's message steps: in words for the listed reasons, and nothing for any other.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { IncidentScreen } from '../../../components/v2/screens/alerts/IncidentScreen';
import { fixture } from '../fixtures';
import type { IncidentDelivery } from '../monitor/incident-stored';
import { storedIncidentView } from './stored-incident';
import { storedSentView } from './stored-sent';

const d = fixture('bad-site');
const site = d.sites[0]!;
const viewer = { accountId: d.accounts[0]!.id, now: d.as_of };

type Outcome = Pick<IncidentDelivery, 'status' | 'reason'>;

const sentRow = ({ status, reason }: Outcome) => {
  const view = storedSentView(
    d,
    viewer,
    {
      sites: 1,
      rows: [
        {
          id: 'm1',
          host: site.host,
          kind: 'recovered',
          channel: 'email',
          to: 'o…@example.test',
          status,
          reason,
          recordedAt: d.as_of,
          sentAt: null,
          incident: null,
        },
      ],
      cut: { sites: false, messages: false },
    },
    100,
  );
  if (view.tab !== 'sent') throw new Error('not the Sent log');
  return view.rows[0]!;
};

const incident = ({ status, reason }: Outcome) =>
  storedIncidentView(d, viewer, {
    site: { id: site.id, accountId: d.accounts[0]!.id, host: site.host },
    incident: {
      id: '1c000000-0000-4000-8000-000000000001',
      site_id: site.id,
      cause_key: 'robots:gptbot',
      level: 'urgent',
      opened_at: d.as_of,
      last_seen_at: d.as_of,
      acknowledged_by: null,
      acknowledged_at: null,
      acknowledged_note: null,
      accepted_by: null,
      accepted_at: null,
      accepted_note: null,
      closed_at: null,
      close_reason: null,
      five_part: null,
    },
    history: {
      read: true,
      more: false,
      deliveries: [
        {
          id: 'm1',
          message_kind: 'recovered',
          channel: 'email',
          destination_label: 'o…@example.test',
          status,
          reason,
          created_at: d.as_of,
          sent_at: null,
        },
      ],
    },
  });
const step = (o: Outcome) => incident(o).steps.find((s) => s.key === 'm1')!;

const LISTED = [
  ['recovery_off', 'Recovery messages are off for this destination'],
  ['client_not_told', 'Client alerts are off for this site'],
  ['recipient_gone', 'Destination removed'],
  ['webhook_switch_off', 'Switched off'],
  ['webhook_off', 'Switched off'],
] as const;

describe('a message that was not sent', () => {
  it.each(LISTED)('for %s says "%s" on both pages', (reason, words) => {
    const o = { status: 'suppressed', reason } as const;
    for (const row of [sentRow(o), step(o)]) {
      expect(row.result.label).toBe('Not sent');
      expect(row.resultNote).toBe(words);
      expect(JSON.stringify(row)).not.toContain(reason);
    }
    const html = renderToStaticMarkup(<IncidentScreen data={incident(o)} />);
    expect(html).toContain(words);
    expect(html).not.toContain(reason);
  });

  it.each(['daily_cap', 'constructor', '__proto__', null])('for %s has no note', (reason) => {
    const o = { status: 'suppressed', reason } as const;
    for (const row of [sentRow(o), step(o)]) {
      expect(row.result.label).toBe('Not sent');
      expect(row.resultNote).toBeNull();
    }
  });
});

describe('a message with another result', () => {
  it.each(['failed', 'sent', 'pending'] as const)('%s has no such note', (status) => {
    for (const [reason] of LISTED) {
      expect(sentRow({ status, reason }).resultNote).toBeNull();
      expect(step({ status, reason }).resultNote).toBeNull();
    }
  });

  it('that bounced reads as it did', () => {
    const o = { status: 'failed', reason: 'bounced' } as const;
    expect(sentRow(o)).toMatchObject({
      result: { label: 'Failed' },
      resultNote: 'The email bounced',
    });
    expect(step(o)).toMatchObject({ result: { label: 'Bounced' }, resultNote: null });
  });
});
