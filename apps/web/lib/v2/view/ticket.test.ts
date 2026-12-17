import { describe, expect, it } from 'vitest';
import { FixTypeSchema } from '@crawlmouse/types/v2';
import { TICKET_COPY, TICKET_TEMPLATES } from '../copy/ticket';
import { coverageLine, findingTicket, type TicketInput } from './ticket';

/**
 * S-10: the model case, a store audit. Its client summary is the issue's own sentence, compared
 * exactly; the Markdown is the whole document "Copy as Markdown" hands over, compared exactly.
 */
const TENTREE: TicketInput = {
  type: 'missing_schema_description',
  confidence: 'confirmed',
  affected: 483,
  evaluated: 591,
  kind: 'product',
  template: '/products/*',
  example: '/products/6-panel-thicket-hat',
  passing: '/products/organic-cotton-tee',
  coverage: { crawled: 1300, discovered: 3993 },
  retestHref: null,
};

const TENTREE_SUMMARY =
  'Review the product description template. Of 591 product pages evaluated, 483 failed the structured-description check. Some software reading the page may miss that description. We crawled 1,300 of 3,993 discovered pages. We have not measured a loss of traffic or AI mentions.';

const TENTREE_MARKDOWN = `# Product description missing from structured data

Confidence: confirmed

## Client summary

${TENTREE_SUMMARY}

## Developer ticket

- Example URL: \`/products/6-panel-thicket-hat\`
- Passing comparison: \`/products/organic-cotton-tee\`
- Affected: 483 of 591 product pages evaluated
- Template: \`/products/*\`

### Reproduce

- Start with \`/products/6-panel-thicket-hat\`.
- Compare the original HTML with a passing product, \`/products/organic-cotton-tee\`.
- Inspect the Product entry in JSON-LD for a missing or empty description, a parsing issue, or markup that appears only after JavaScript.

### Change only what is confirmed

- If the field is absent, use the product's existing description in the server-delivered Product entry.
- Preserve price, availability and variants.
- If the field exists, review the detector before changing the store.

### Prove

- Rerun this rule on \`/products/6-panel-thicket-hat\`; record the time and the description field before and after.
- Retest the affected URLs in the background; list passes, failures and unavailable separately.
- Claim resolution only for confirmed passes.
- Retest: not available yet.
`;

describe('findingTicket, the tentree-style example (S-10)', () => {
  const t = findingTicket(TENTREE);

  it('writes the client summary exactly', () => {
    expect(t.summary.text).toBe(TENTREE_SUMMARY);
    expect(t.summary.coverageLine).toBe('We crawled 1,300 of 3,993 discovered pages.');
    expect(t.summary.notMeasuredLine).toBe(
      'We have not measured a loss of traffic or AI mentions.',
    );
    expect(t.summary.confidence).toBe('Confidence: confirmed');
  });

  it('writes the Markdown exactly', () => {
    expect(t.markdown).toBe(TENTREE_MARKDOWN);
  });

  it('exposes the ticket’s fields', () => {
    expect(t.ticket).toMatchObject({
      title: 'Product description missing from structured data',
      needsReview: false,
      note: null,
      example: '/products/6-panel-thicket-hat',
      passing: '/products/organic-cotton-tee',
      affected: { count: 483, evaluated: 591, line: '483 of 591 product pages evaluated' },
      template: '/products/*',
      retestHref: null,
    });
    expect(t.ticket.reproduce[0]).toBe('Start with `/products/6-panel-thicket-hat`.');
  });

  it('links the retest once it exists', () => {
    const linked = findingTicket({ ...TENTREE, retestHref: '/sites/x/retest' });
    expect(linked.ticket.retestHref).toBe('/sites/x/retest');
    expect(linked.markdown).toContain('- Retest: /sites/x/retest\n');
    expect(linked.markdown).not.toContain('not available yet');
  });
});

describe('findingTicket, honesty rules', () => {
  const ALL_TYPES = [...FixTypeSchema.options, 'a_type_from_tomorrow'];

  it.each(ALL_TYPES)(
    '%s: a confidence label, the coverage line and the not-measured line, no loss figures',
    (type) => {
      const t = findingTicket({ ...TENTREE, type });
      expect(t.markdown).toContain('Confidence: confirmed');
      expect(t.summary.text).toContain(t.summary.coverageLine);
      expect(t.summary.text.endsWith(TICKET_COPY.NOT_MEASURED)).toBe(true);
      // Sampled evidence is stated over the pages evaluated, never as the site.
      expect(t.summary.text).toContain('Of 591 product pages evaluated, 483 failed');
      expect(t.markdown).not.toMatch(/\$|revenue|lost \d|% of traffic|\ball pages\b/i);
      expect(t.ticket.reproduce.length).toBeGreaterThan(0);
      expect(t.ticket.change.length).toBeGreaterThan(0);
      expect(t.ticket.prove).toContain('Claim resolution only for confirmed passes.');
    },
  );

  it('renders no "undefined" or "null" from any template, with or without a kind or a passing URL', () => {
    for (const type of ALL_TYPES) {
      for (const kind of ['product', null]) {
        for (const passing of ['/p/ok', null]) {
          const md = findingTicket({ ...TENTREE, type, kind, passing, template: null }).markdown;
          expect(md, `${type} ${kind} ${passing}`).not.toMatch(/undefined|null/);
        }
      }
    }
  });

  it('says so when no passing page was found, and drops the comparison line', () => {
    const t = findingTicket({ ...TENTREE, passing: null });
    expect(t.markdown).toContain('- Passing comparison: none found');
    expect(t.ticket.reproduce.join(' ')).not.toContain('passing');
  });

  it('says so when no template was identified', () => {
    expect(findingTicket({ ...TENTREE, template: null }).markdown).toContain(
      '- Template: not identified',
    );
  });

  it('carries the confidence as stored', () => {
    expect(findingTicket({ ...TENTREE, confidence: 'likely' }).summary.confidence).toBe(
      'Confidence: likely',
    );
    expect(findingTicket({ ...TENTREE, confidence: 'inconclusive' }).markdown).toContain(
      'Confidence: inconclusive',
    );
  });

  it('refuses counts that cannot be true', () => {
    expect(() => findingTicket({ ...TENTREE, affected: 600 })).toThrow(/between 0/);
    expect(() => findingTicket({ ...TENTREE, affected: -1 })).toThrow(/between 0/);
    expect(() => findingTicket({ ...TENTREE, evaluated: 1.5 })).toThrow(/integers/);
  });
});

describe('findingTicket, an unknown type', () => {
  const t = findingTicket({ ...TENTREE, type: 'a_type_from_tomorrow' });

  it('falls back to the generic ticket, marked Needs review', () => {
    expect(t.ticket.needsReview).toBe(true);
    expect(t.ticket.title).toBe('Needs review: Finding to review');
    expect(t.ticket.note).toBe(TICKET_COPY.needsReviewNote);
    expect(t.markdown.startsWith('# Needs review: Finding to review\n')).toBe(true);
    expect(t.markdown).toContain(TICKET_COPY.needsReviewNote);
    expect(t.summary.text).toBe(
      'Review this finding before acting on it. Of 591 product pages evaluated, 483 failed this check. We crawled 1,300 of 3,993 discovered pages. We have not measured a loss of traffic or AI mentions.',
    );
  });

  it('a prototype key is not a template', () => {
    for (const type of ['__proto__', 'constructor', 'toString']) {
      expect(findingTicket({ ...TENTREE, type }).ticket.needsReview).toBe(true);
    }
  });

  it('every templated type is a real finding type, and none is marked Needs review', () => {
    for (const type of Object.keys(TICKET_TEMPLATES)) {
      expect(FixTypeSchema.options).toContain(type);
      expect(findingTicket({ ...TENTREE, type }).ticket.needsReview).toBe(false);
    }
  });
});

describe('coverageLine', () => {
  it.each([
    [{ crawled: 1300, discovered: 3993 }, 'We crawled 1,300 of 3,993 discovered pages.'],
    [{ crawled: 40, discovered: 40 }, 'We crawled all 40 discovered pages.'],
    [{ crawled: 12, discovered: null }, 'We crawled 12 pages.'],
  ])('%o', (c, line) => {
    expect(coverageLine(c)).toBe(line);
  });
});
