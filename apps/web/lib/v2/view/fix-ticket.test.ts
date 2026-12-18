import { describe, expect, it } from 'vitest';
import { fixture } from '../fixtures';
import { CHECKS } from '../recordings';
import { TICKET_COPY } from '../copy/ticket';
import { fixTicket, fixTicketInput } from './fix-ticket';

describe('fixTicketInput and fixTicket', () => {
  const dataset = fixture('bad-site');
  const checkId = CHECKS.badFirstAudit;

  it('returns null for an unknown fix id', () => {
    expect(fixTicketInput(dataset, checkId, '00000000-0000-4000-8000-000000000000')).toBeNull();
    expect(fixTicket(dataset, checkId, '00000000-0000-4000-8000-000000000000')).toBeNull();
  });

  it('builds a valid FindingTicket for every fix in the bad-site fixture', () => {
    for (const f of dataset.fixes) {
      const input = fixTicketInput(dataset, checkId, f.id);
      expect(input).not.toBeNull();
      expect(input!.affected).toBeGreaterThanOrEqual(0);
      expect(input!.affected).toBeLessThanOrEqual(input!.evaluated);
      expect(input!.example.length).toBeGreaterThan(0);

      const built = fixTicket(dataset, checkId, f.id)!;
      expect(built.summary.text).toContain(TICKET_COPY.NOT_MEASURED);
      expect(built.ticket.reproduce.length).toBeGreaterThan(0);
      expect(built.ticket.change.length).toBeGreaterThan(0);
      expect(built.ticket.prove.length).toBeGreaterThan(0);
      expect(built.markdown).toContain(`## ${TICKET_COPY.headings.summary}`);
      expect(built.markdown).toContain(`## ${TICKET_COPY.headings.ticket}`);
    }
  });

  it('shortens same-host URLs to paths and includes coverage counts from the check', () => {
    const first = dataset.fixes[0]!;
    const input = fixTicketInput(dataset, checkId, first.id)!;
    expect(input.example.startsWith('/')).toBe(true);
    expect(input.coverage.crawled).toBeGreaterThan(0);
    expect(input.retestHref).toBeNull();
  });
});
