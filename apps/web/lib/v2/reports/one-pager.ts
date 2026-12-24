/**
 * The prospect one-pager as a PDF (S-540): `onePagerDoc` drawn on one A4 page.
 *
 * It is made in the request and handed to the caller: no `reports` row and no stored file. A
 * prospect's audit is of a site no account keeps, and `create_report` writes a row only for a site of
 * the account's own.
 */
import { onePagerDoc, ONE_PAGER_FIXES, type CheckRecords, type DocOptions } from './generate-doc';
import type { ReportDoc } from './generate';
import { measureWith, openPdf, renderPdf } from './pdf';
import { drawDoc, type Measure } from './pdf-layout';

/** How many pages `doc` takes. */
export function pageCount(doc: ReportDoc, measure: Measure): number {
  let pages = 0;
  const nothing = () => {};
  drawDoc(doc, measure, {
    page: () => void pages++,
    text: nothing,
    rule: nothing,
    mark: nothing,
    link: nothing,
  });
  return pages;
}

/**
 * The one-pager's document that fits a page: with the most fixes that do, from `ONE_PAGER_FIXES`
 * down to none. The fix to start with is under Next step whatever the list holds, and the caption of
 * a shortened list says how many fixes there are. Text long enough to pass a page with no list at all
 * runs on, rather than being cut.
 */
export function fitOnePager(
  records: CheckRecords,
  options: DocOptions,
  measure: Measure,
): ReportDoc {
  for (let most = ONE_PAGER_FIXES; most > 0; most--) {
    const doc = onePagerDoc(records, options, most);
    if (pageCount(doc, measure) === 1) return doc;
  }
  return onePagerDoc(records, options, 0);
}

/** The one-pager's bytes. */
export async function renderOnePager(
  records: CheckRecords,
  options: DocOptions,
): Promise<Uint8Array> {
  const { fonts } = await openPdf();
  return renderPdf(fitOnePager(records, options, measureWith(fonts)));
}
