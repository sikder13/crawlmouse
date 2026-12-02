/** The Result screen draws a partial check's job lines (owner rule R2), and none for a finished check. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { auditPage } from '../../app/audit/[id]/_lib/page-data';
import { AuditPageProvider } from '../../components/v2/screens/result/AuditPage';
import { ResultScreen } from '../../components/v2/screens/result/ResultScreen';
import { findCheck, fixture } from '../../lib/v2/fixtures';
import { CHECKS } from '../../lib/v2/recordings';
import { resultView, type ResultView } from '../../lib/v2/view/result';

const ID = CHECKS.challengedFirstAudit;
const NO_MAP = { nodes: [], positions: {} };
const html = (v: ResultView) =>
  renderToStaticMarkup(
    <AuditPageProvider page={auditPage(ID, 'result')}>
      <ResultScreen data={v} checkId={ID} />
    </AuditPageProvider>,
  );
/** The list the screen draws for the jobs, or null when it draws none. */
const jobsList = (out: string) => out.match(/<ul[^>]*data-v2-jobs[^>]*>(.*?)<\/ul>/)?.[1] ?? null;

describe('the job lines on the Result screen', () => {
  it('a partial check: one item a job, in the view’s words and order', () => {
    const d = structuredClone(fixture('challenged-site'));
    const c = findCheck(d, ID);
    c.status = 'partial';
    c.coverage = { ...c.coverage!, jobs: { crawl: true, crawler_tests: false } };
    const v = resultView(d, ID, { map: NO_MAP });
    expect(v.jobs).toHaveLength(2);
    expect(jobsList(html(v))).toBe(v.jobs!.map((l) => `<li>${l}</li>`).join(''));
    expect(v.jobs![1]).toMatch(/^Crawler tests: not finished, \d+ of \d+ pages tested$/);
  });

  it('a finished check: no list', () => {
    const d = structuredClone(fixture('challenged-site'));
    findCheck(d, ID).status = 'finished';
    const v = resultView(d, ID, { map: NO_MAP });
    expect(v.jobs).toBeNull();
    expect(jobsList(html(v))).toBeNull();
  });
});
