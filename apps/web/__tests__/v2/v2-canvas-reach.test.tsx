import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ACCOUNT_ELEMENTS,
  CC27_ELEMENTS,
  CC31_ELEMENTS,
  CC31_PROOF_ELEMENTS,
  CC31_REPORT_LINK_ELEMENTS,
  CC31_SEAT_ELEMENTS,
  RESULT_NAMES,
  SEGMENT_VARIANTS,
  crawlElement,
  homeElement,
  resultElement,
  segmentElement,
} from './_lib/screens';

/**
 * Issue #505: the v2 canvas on html and body (app/globals.css) is keyed on `data-v2-shell`, so a v2
 * screen drawn without one would show the v1 cream behind it. Each screen here is rendered as its
 * preview renders it. tests/visual/safety-net.spec.ts reads the canvas itself, in a browser, on
 * each preview route.
 */
const SCREENS: [string, () => React.ReactElement][] = [
  ['Home', homeElement],
  ['Crawl', () => crawlElement('bad-site', '0')],
  ...RESULT_NAMES.map((n): [string, () => React.ReactElement] => [
    `Result: ${n}`,
    () => resultElement(n),
  ]),
  ...SEGMENT_VARIANTS.map((v): [string, () => React.ReactElement] => [
    `Segment: ${v}`,
    () => segmentElement('access', v),
  ]),
  ...Object.entries({
    ...ACCOUNT_ELEMENTS,
    ...CC27_ELEMENTS,
    ...CC31_ELEMENTS,
    ...CC31_PROOF_ELEMENTS,
    ...CC31_REPORT_LINK_ELEMENTS,
    ...CC31_SEAT_ELEMENTS,
  }),
];

describe('the v2 canvas reaches each v2 screen', () => {
  it.each(SCREENS)('%s is drawn in a v2 shell', (_, el) => {
    expect(renderToStaticMarkup(el())).toMatch(/<\w+[^>]*\sdata-v2-shell=""/);
  });
});
