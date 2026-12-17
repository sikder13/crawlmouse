import { describe, expect, it } from 'vitest';
import {
  JS_COMPARED_FIELDS,
  JS_CONFIDENCE_LABEL,
  countCouldNotConfirm,
  jsContentVerdict,
} from './js-content-verdict.js';

const present = { raw: true, rendered: true };
const renderedOnly = { raw: false, rendered: true };

describe('jsContentVerdict (S-08)', () => {
  it('word-count-only case: a large word gap alone recommends nothing and could not confirm', () => {
    const v = jsContentVerdict({ rawWords: 40, renderedWords: 1200 });
    expect(v).toEqual({
      recommend: false,
      confidence: 'could_not_confirm',
      basis: 'word_count_only',
      missingFields: [],
    });
  });

  it('word-count-only case: a comparison that finds every field in the HTML response recommends nothing', () => {
    const fields = Object.fromEntries(JS_COMPARED_FIELDS.map((f) => [f, present]));
    const v = jsContentVerdict({ rawWords: 0, renderedWords: 5000, fields });
    expect(v.recommend).toBe(false);
    expect(v.basis).toBe('word_count_only');
  });

  it('timeout case: a render that reached its limit is uncertainty, whatever the gap', () => {
    const v = jsContentVerdict({
      rawWords: 10,
      renderedWords: 900,
      renderTimedOut: true,
      fields: { h1: renderedOnly },
      confirmedAbsence: true,
    });
    expect(v.recommend).toBe(false);
    expect(v.confidence).toBe('could_not_confirm');
    expect(v.basis).toBe('render_timed_out');
    expect(JS_CONFIDENCE_LABEL[v.confidence]).toBe('could not confirm');
  });

  it('timeout case: timed-out pages are counted with the pages rendered', () => {
    const pages = [
      ...Array.from({ length: 22 }, () => ({
        rawWords: 5,
        renderedWords: 50,
        renderTimedOut: true,
      })),
      ...Array.from({ length: 3 }, () => ({ rawWords: 50, renderedWords: 50 })),
    ];
    expect(countCouldNotConfirm(pages)).toEqual({ couldNotConfirm: 22, of: 25 });
  });

  it('field-level difference case: a field present only once rendered recommends, and names it', () => {
    for (const field of JS_COMPARED_FIELDS) {
      const v = jsContentVerdict({
        rawWords: 300,
        renderedWords: 320,
        fields: { title: present, [field]: renderedOnly },
      });
      expect(v.recommend, field).toBe(true);
      expect(v.confidence, field).toBe('confirmed');
      expect(v.basis, field).toBe('field_difference');
      expect(v.missingFields, field).toEqual([field]);
    }
  });

  it('a confirmed absence recommends without a field comparison', () => {
    const v = jsContentVerdict({ rawWords: 0, renderedWords: 300, confirmedAbsence: true });
    expect(v).toMatchObject({
      recommend: true,
      confidence: 'confirmed',
      basis: 'confirmed_absence',
    });
  });

  it('no gap recommends nothing', () => {
    expect(jsContentVerdict({ rawWords: 300, renderedWords: 300 }).basis).toBe('no_gap');
  });
});
