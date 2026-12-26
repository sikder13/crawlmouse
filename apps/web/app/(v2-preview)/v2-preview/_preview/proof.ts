/**
 * The proof page's previews (CC-31 D6b): three stored documents and the view of each.
 *
 * The comparison and the baseline are the generator's own documents (`compareDoc`, `baselineDoc`,
 * lib/v2/reports/generate-doc.ts), made here from the contract fixtures as `POST /api/reports`
 * makes them from a check's records: bad-site's checks c…0005 and c…0006 of example-outfitter.com,
 * and clean-site's check c…0065. A check read without its account writes its times in UTC.
 *
 * The fix's proof is a document written by hand, not one `fixProofDoc` made: no fixture holds a fix
 * a check verified, and that builder refuses any other. It shows the page's layout of a pair with
 * facts under it; its sentences and values are a stand-in.
 */
import { fixture } from '../../../../lib/v2/fixtures';
import { dateTimeUtc } from '../../../../lib/v2/format';
import { withClientSections } from '../../../../lib/v2/reports/client-report-doc';
import { withSetup, type SectionKey } from '../../../../lib/v2/reports/client-report-options';
import type { ReportDoc } from '../../../../lib/v2/reports/generate';
import { baselineDoc, compareDoc } from '../../../../lib/v2/reports/generate-doc';
import { proofView, type ProofView } from '../../../../lib/v2/view/proof';

const HOME = 'https://crawlmouse.com/';

const BAD_FIFTH = 'c0000000-0000-4000-8000-000000000005';
const BAD_SIXTH = 'c0000000-0000-4000-8000-000000000006';
const CLEAN_CHECK = 'c0000000-0000-4000-8000-000000000065';

const compare = (): ReportDoc => {
  const dataset = fixture('bad-site');
  return compareDoc(
    { dataset, checkId: BAD_FIFTH },
    { dataset, checkId: BAD_SIXTH },
    { home: HOME },
  );
};

const baseline = (): ReportDoc =>
  baselineDoc({ dataset: fixture('clean-site'), checkId: CLEAN_CHECK }, { home: HOME });

const FIX: ReportDoc = {
  title: 'Fix verified',
  lines: ['example-outfitter.com', 'Checked Thu 29 Oct 08:42 and Fri 30 Oct 06:02'],
  sections: [
    {
      heading: 'Remove the Claude-SearchBot block from robots.txt',
      blocks: [
        {
          type: 'pair',
          title: 'robots.txt',
          before: {
            label: 'Before',
            date: 'Thu 29 Oct 08:42',
            value: 'Open',
            evidence: ['User-agent: Claude-SearchBot', 'Disallow: /'],
          },
          after: {
            label: 'After',
            date: 'Fri 30 Oct 06:02',
            value: 'Verified',
            evidence: ['No group names Claude-SearchBot.'],
          },
        },
        {
          type: 'facts',
          rows: [
            { label: 'Where', value: '/robots.txt' },
            { label: 'Effect on the grades', value: 'AI readability +19, estimated' },
          ],
        },
      ],
    },
  ],
  notMeasured: [],
  footer: { text: 'Checked with Crawlmouse · Fri 30 Oct', href: HOME },
};

/**
 * R-1: a client report as `generate-run.ts` stores one, the comparison of bad-site's fifth and sixth
 * checks with the summary, the fixes shipped and the grade trend first (`withClientSections`, over
 * the same records). No fix was verified between those checks, and the site has six graded checks.
 */
const clientReport = (): ReportDoc => {
  const dataset = fixture('bad-site');
  return withClientSections(
    compareDoc({ dataset, checkId: BAD_FIFTH }, { dataset, checkId: BAD_SIXTH }, { home: HOME }),
    dataset,
    BAD_SIXTH,
    BAD_FIFTH,
  );
};

const NAHLTECH_FIRST = 'c0000000-0000-4000-8000-00000000000b';
const NAHLTECH_SECOND = 'c0000000-0000-4000-8000-00000000000c';

/**
 * R-1's three sections over bad-site's nahltech.com, whose second check verified a fix: the fixes
 * shipped as a table, and a trend of two checks. The sections are the generator's; the title, lines
 * and closing line are stand-ins, and the comparison under them is left out, because those checks
 * carry too little for the audit's own views.
 */
const clientReportFixes = (): ReportDoc =>
  withClientSections(
    {
      title: 'Before and after',
      lines: ['nahltech.com', 'Checked Mon 26 Oct 19:01 and Fri 30 Oct 10:01'],
      sections: [],
      notMeasured: [],
      footer: { text: 'Checked with Crawlmouse · Fri 30 Oct', href: HOME },
    },
    fixture('bad-site'),
    NAHLTECH_SECOND,
    NAHLTECH_FIRST,
  );

/**
 * S-531: the same comparison as `generate-run.ts` stores it for an agency that left "What moved"
 * out, wrote a note and turned the cover on. The client's and the agency's names and the note are
 * stand-ins.
 */
const clientReportCover = (): ReportDoc => {
  const dataset = fixture('bad-site');
  const hidden: SectionKey[] = ['changes'];
  const at = dataset.checks.find((c) => c.id === BAD_SIXTH)!.finished_at!;
  return withSetup(
    withClientSections(
      compareDoc(
        { dataset, checkId: BAD_FIFTH },
        { dataset, checkId: BAD_SIXTH },
        { home: HOME, hidden },
      ),
      dataset,
      BAD_SIXTH,
      BAD_FIFTH,
      hidden,
    ),
    {
      options: {
        hidden,
        introNote:
          'This is the report we go through on our Monday call.\n\nThe robots.txt change is the one to decide first.',
        coverPage: true,
      },
      cover: {
        client: 'Example Outfitter',
        host: 'example-outfitter.com',
        preparedBy: 'Northwind Digital',
      },
    },
    dateTimeUtc(at),
  );
};

export const PROOF_PREVIEWS = {
  /** A compare of two checks: both grades moved, and what the later check found changed. */
  '/v2-preview/screens/proof': compare(),
  /** One fix, open at the earlier check and verified at the later. */
  '/v2-preview/screens/proof/fix': FIX,
  /** One check of a site with nothing in a crawler's way. */
  '/v2-preview/screens/proof/baseline': baseline(),
  /** R-1: a client report, no fix verified since the last report, a trend of six checks. */
  '/v2-preview/screens/proof/client-report': clientReport(),
  /** R-1: a client report's sections with one fix shipped and a trend of two checks. */
  '/v2-preview/screens/proof/client-report/fixes': clientReportFixes(),
  /** S-531: a client report with a cover page, an intro note and one section left out. */
  '/v2-preview/screens/proof/client-report/cover': clientReportCover(),
} as const satisfies Record<string, ReportDoc>;

export type ProofPreview = keyof typeof PROOF_PREVIEWS;

export const proofPreview = (path: ProofPreview): ProofView => proofView(PROOF_PREVIEWS[path]);
