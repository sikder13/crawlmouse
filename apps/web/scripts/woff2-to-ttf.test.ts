/**
 * scripts/woff2-to-ttf.mjs (issue #426): the client-report PDF's IBM Plex TrueType files are the
 * repository's latin WOFF2 files, converted. Each glyph's outline and advance in the converted file
 * equals fontkit's own reading of the WOFF2 file, and the committed files are the converter's output.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { woff2ToTtf } from './woff2-to-ttf.mjs';

const WEB = join(__dirname, '..');
const SOURCES = [
  ['ibm-plex-sans.woff2', 'IBMPlexSans-Regular.ttf'],
  ['ibm-plex-sans-condensed-600.woff2', 'IBMPlexSansCondensed-SemiBold.ttf'],
  ['ibm-plex-mono-400.woff2', 'IBMPlexMono-Regular.ttf'],
] as const;

interface Glyph {
  advanceWidth: number;
  path: { toSVG(): string };
}
interface Font {
  numGlyphs: number;
  postscriptName: string;
  unitsPerEm: number;
  getGlyph(id: number): Glyph;
  characterSet: number[];
}
const open = (bytes: Buffer): Font => fontkit.create(bytes) as unknown as Font;

describe.each(SOURCES)('%s as %s', (woff2File, ttfFile) => {
  const woff2 = readFileSync(join(WEB, 'lib/font-files', woff2File));
  const ttf = woff2ToTtf(woff2);

  it('is the committed file, byte for byte', () => {
    expect(Buffer.compare(ttf, readFileSync(join(WEB, 'lib/v2/reports/fonts', ttfFile)))).toBe(0);
  });

  it('has every glyph’s outline and advance as fontkit reads them from the WOFF2 file', () => {
    const from = open(woff2);
    const to = open(ttf);
    expect(to.numGlyphs).toBe(from.numGlyphs);
    expect(to.postscriptName).toBe(from.postscriptName);
    expect(to.unitsPerEm).toBe(from.unitsPerEm);
    expect(to.characterSet).toEqual(from.characterSet);
    // Not a comparison of empty outlines: most glyphs draw something.
    const drawn = Array.from({ length: to.numGlyphs }, (_, id) => to.getGlyph(id).path.toSVG());
    expect(drawn.filter((d) => d.length > 0).length).toBeGreaterThan(to.numGlyphs / 2);
    for (let id = 0; id < from.numGlyphs; id++) {
      const a = from.getGlyph(id);
      const b = to.getGlyph(id);
      expect(b.advanceWidth, `glyph ${id} advance`).toBe(a.advanceWidth);
      expect(b.path.toSVG(), `glyph ${id} outline`).toBe(a.path.toSVG());
    }
  });

  it('can be embedded by pdf-lib as a subset, which the WOFF2 file cannot', async () => {
    const pdf = await PDFDocument.create();
    pdf.registerFontkit(fontkit);
    const font = await pdf.embedFont(new Uint8Array(ttf), { subset: true });
    pdf.addPage().drawText('example-outfitter.com 1020 “Crawlmouse” é', { font, size: 10 });
    expect((await pdf.save()).length).toBeGreaterThan(0);
  });
});

it('reads only a WOFF2 file', () => {
  expect(() => woff2ToTtf(Buffer.from('not a font at all'))).toThrow(/not a WOFF2 file/);
});
