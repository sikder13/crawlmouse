/**
 * S-08: the safeguard on a recommendation about JavaScript-only content.
 *
 * A word-count gap between a page's HTML response and its rendered HTML is not proof that content is
 * missing without JavaScript: a render can stop at its time limit, and a browser can add menus or
 * widgets that are not the page's content. So `jsContentVerdict` returns `recommend: true` only on
 * one of two bases:
 *   - `field_difference`: a field comparison (title, H1, main text block, JSON-LD) found a field
 *     present once rendered and absent from the HTML response;
 *   - `confirmed_absence`: the HTML response was confirmed to hold no content of its own, such as an
 *     empty SPA mount node.
 * A gap read from word counts alone is `word_count_only`, and a render that reached its time limit is
 * `render_timed_out`: both return `recommend: false` with the confidence `could_not_confirm`. The
 * tests in js-content-verdict.test.ts cover each basis.
 *
 * No cheerio import here, so packet code can read this module without an HTML parser.
 */

/** The fields a comparison can name: the page title, its H1, its main text block, its JSON-LD. */
export const JS_COMPARED_FIELDS = ['title', 'h1', 'main_text', 'json_ld'] as const;
export type JsComparedField = (typeof JS_COMPARED_FIELDS)[number];

/** Whether a field is present in the HTML response (`raw`) and in the rendered HTML (`rendered`). */
export interface JsFieldPresence {
  raw: boolean;
  rendered: boolean;
}

export interface JsContentEvidence {
  rawWords: number;
  renderedWords: number;
  /** The render reached its time limit, so what it read may still have been loading. */
  renderTimedOut?: boolean;
  /** A field-level comparison of the two sides; absent when none was made. */
  fields?: Partial<Record<JsComparedField, JsFieldPresence>>;
  /** The HTML response was confirmed to hold no content of its own (e.g. an empty mount node). */
  confirmedAbsence?: boolean;
}

/** The confidence labels result screens show for this finding. */
export const JS_CONFIDENCE_LABEL = {
  confirmed: 'confirmed',
  could_not_confirm: 'could not confirm',
} as const;
export type JsConfidence = keyof typeof JS_CONFIDENCE_LABEL;

export type JsContentBasis =
  | 'render_timed_out'
  | 'word_count_only'
  | 'field_difference'
  | 'confirmed_absence'
  | 'no_gap';

export interface JsContentVerdict {
  /** Whether a recommendation about JavaScript-only content may be made. */
  recommend: boolean;
  confidence: JsConfidence;
  basis: JsContentBasis;
  /** Fields present once rendered and absent from the HTML response, in JS_COMPARED_FIELDS order. */
  missingFields: JsComparedField[];
}

export function jsContentVerdict(e: JsContentEvidence): JsContentVerdict {
  const missingFields = JS_COMPARED_FIELDS.filter((f) => {
    const p = e.fields?.[f];
    return p !== undefined && p.rendered && !p.raw;
  });
  const v = (
    recommend: boolean,
    confidence: JsConfidence,
    basis: JsContentBasis,
  ): JsContentVerdict => ({ recommend, confidence, basis, missingFields });
  if (e.renderTimedOut === true) return v(false, 'could_not_confirm', 'render_timed_out');
  if (e.confirmedAbsence === true) return v(true, 'confirmed', 'confirmed_absence');
  if (missingFields.length > 0) return v(true, 'confirmed', 'field_difference');
  if (e.renderedWords > e.rawWords) return v(false, 'could_not_confirm', 'word_count_only');
  return v(false, 'confirmed', 'no_gap');
}

/** How many pages' renders reached the time limit, of the pages given. */
export function countCouldNotConfirm(pages: readonly JsContentEvidence[]): {
  couldNotConfirm: number;
  of: number;
} {
  return {
    couldNotConfirm: pages.filter((p) => p.renderTimedOut === true).length,
    of: pages.length,
  };
}
