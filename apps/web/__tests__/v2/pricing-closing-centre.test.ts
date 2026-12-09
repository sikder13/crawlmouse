/**
 * Pricing's closing is centred (`.m2 .final { text-align: center }`), and its lead is a 60ch box
 * (`.m2 .lead { max-width: 60ch }`). A box narrower than its line is placed by its margins, not by
 * text-align, so without auto side margins it sits at the left under a centred heading (owner, 9 Dec).
 * Home's closing lead carries `margin: 14px auto 0` inline, and Product's closing has no lead.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  join(__dirname, '../../components/v2/screens/pricing/Pricing.module.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations of every top-level rule whose selector list names `selector` exactly. */
function declarations(selector: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sels = m[1]!.split(',').map((s) => s.trim().replace(/\s+/g, ' '));
    if (!sels.includes(selector)) continue;
    for (const d of m[2]!.split(';')) {
      const [k, ...v] = d.split(':');
      if (k && v.length) out[k.trim()] = v.join(':').trim();
    }
  }
  return out;
}

describe('Pricing closing: the lead is centred under the heading', () => {
  it('the closing centres its text and the lead is a narrower box', () => {
    expect(declarations('.m2 .final')['text-align']).toBe('center');
    expect(declarations('.m2 .lead')['max-width']).toBe('60ch');
  });

  it('so the closing’s lead takes auto side margins', () => {
    const d = declarations('.m2 .final .lead');
    expect([d['margin-left'], d['margin-right']]).toEqual(['auto', 'auto']);
  });
});
