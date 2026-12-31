/** A proof report's document holds the strings its page draws, and the renderer draws each of them. */
import { describe, expect, it } from 'vitest';
import { decemberProof, exampleProof } from '../../fixtures/v2/proof';
import { proofFromRecord } from '../view/proof-from-record';
import { docStrings } from './generate';
import { openPdf, measureWith } from './pdf';
import { drawDoc } from './pdf-layout';
import { expectDrawsTheDocument, recorder } from './pdf-test-support';
import { proofDoc } from './proof-doc';

const HOME = { home: 'https://crawlmouse.com/' };
const ZONE = 'America/Indiana/Indianapolis';

describe('proofDoc', () => {
  const report = proofFromRecord(decemberProof(ZONE));
  const doc = proofDoc(report, HOME);

  it('says each fix, incident, gap and standing of the report', () => {
    const said = docStrings(doc).join('\n');
    for (const s of [
      report.title,
      report.lead,
      report.host,
      ...report.fixes.flatMap((f) => [f.fix, f.before, f.after, f.proven]),
      ...report.incidents.flatMap((i) => [i.started, i.what, i.lasted, i.state.label]),
      ...report.stands.rows.map((r) => r.value),
      ...report.notMeasured,
    ])
      expect(said).toContain(s);
  });

  it('gives the grades over the period as a table, a point to a row', () => {
    const [table] = doc.sections[1]!.blocks;
    expect(table).toMatchObject({
      type: 'table',
      columns: ['Full audit', 'Technical SEO', 'AI readability'],
    });
    expect(table!.type === 'table' && table!.rows).toHaveLength(6);
    expect(table!.type === 'table' && table!.rows.at(-1)).toEqual(['Mon 28 Dec', '88.1', '87.2']);
  });

  it('says why in place of a table with nothing to list', () => {
    const first = proofDoc(proofFromRecord(exampleProof('example-dental-november', ZONE)!), HOME);
    const texts = first.sections.map((s) => s.blocks[0]);
    expect(texts[1]).toEqual({
      type: 'text',
      text: 'One full audit was run, so there is no change to draw yet.',
    });
    expect(texts[2]).toEqual({ type: 'text', text: 'No fix was proven in this period.' });
    expect(texts[3]).toEqual({
      type: 'text',
      text: 'No incident is recorded in this period.',
    });
  });

  it('is drawn whole', async () => {
    const { fonts } = await openPdf();
    const { sink, drawn } = recorder();
    drawDoc(doc, measureWith(fonts), sink);
    expectDrawsTheDocument(doc, drawn);
  });
});
