import { SUBPROCESSORS } from '@/lib/legal/subprocessors';
import { Table } from '../../Table';
import { LongformScreen } from './LongformScreen';

/**
 * `/subprocessors` on the long-form template. The words are v1's page's
 * (`app/subprocessors/page.tsx`), in its order; the list of vendors is a list of records, so it is
 * one v2 table at every width (rule 8), scrolling inside its own box on a phone, where v1 drew a
 * table and, below 768px, the same rows again as cards. The table opts into `shade`, so on a phone
 * the edge it continues past is shaded and the Region column does not read as cut off.
 */
export function SubprocessorsScreen() {
  return (
    <LongformScreen
      title="Subprocessors"
      updated={<>Last updated: 2026-06-07 &middot; Version 1.0</>}
      intro={
        <>
          <p>
            To run Crawlmouse we rely on the vetted third-party vendors below. Each one processes
            only the data it needs for the purpose shown, under a data-processing agreement. We
            announce changes to this list at least 30 days in advance on this page.
          </p>
          <p>
            Where these vendors process EU/UK personal data in the United States, most are certified
            under the EU-US Data Privacy Framework; Supabase and Inngest are not, so transfers to
            them rely on Standard Contractual Clauses. See our <a href="/privacy">Privacy Policy</a>{' '}
            for details.
          </p>
          <div data-v2-subprocessors="">
            <Table
              label="Subprocessors"
              rowHeader
              shade
              columns={[
                { header: 'Subprocessor' },
                { header: 'Purpose' },
                { header: 'Data' },
                { header: 'Region' },
              ]}
              rows={SUBPROCESSORS.map((s) => ({
                key: s.name,
                cells: [s.name, s.purpose, s.data, s.region],
              }))}
            />
          </div>
          <p>
            Questions about a vendor on this list? Email{' '}
            <a href="mailto:privacy@crawlmouse.com">privacy@crawlmouse.com</a>.
          </p>
        </>
      }
    />
  );
}
