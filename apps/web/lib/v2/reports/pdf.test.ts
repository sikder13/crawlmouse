import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import fc from 'fast-check';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFPage, PDFString } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixture } from '../fixtures';
import type { ReportDoc } from './generate';
import { auditDoc, compareDoc } from './generate-doc';
import { FONT_DIR, FONT_FILES, PDF_TOKENS, measureWith, openPdf, renderPdf } from './pdf';
import { drawDoc } from './pdf-layout';
import { anyDoc, expectDrawsTheDocument, recorder } from './pdf-test-support';

const HOME = 'https://crawlmouse.com/';
const BAD = fixture('bad-site');
const AUDIT = auditDoc(
  { dataset: BAD, checkId: 'c0000000-0000-4000-8000-000000000001' },
  { home: HOME },
);

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** What pdf-lib's own `drawText` is given while `doc` is rendered: the text that reaches the file. */
async function textsReachingTheFile(
  doc: ReportDoc,
): Promise<{ texts: string[]; bytes: Uint8Array }> {
  const texts: string[] = [];
  const real = PDFPage.prototype.drawText;
  vi.spyOn(PDFPage.prototype, 'drawText').mockImplementation(function (
    this: PDFPage,
    text,
    options,
  ) {
    texts.push(text);
    return real.call(this, text, options);
  });
  const bytes = await renderPdf(doc);
  vi.restoreAllMocks();
  return { texts, bytes };
}

/** What `drawDoc` gives a sink for `doc`, measured with the fonts a render embeds. */
async function recorded(doc: ReportDoc) {
  const { fonts } = await openPdf();
  const { sink, drawn } = recorder();
  drawDoc(doc, measureWith(fonts), sink);
  return drawn;
}

/** The address of each link annotation of a file, by page. */
async function linksOf(bytes: Uint8Array): Promise<string[][]> {
  const pdf = await PDFDocument.load(bytes);
  return pdf.getPages().map((page) => {
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (!annots) return [];
    return annots.asArray().map((ref) => {
      const action = pdf.context.lookup(ref, PDFDict).lookup(PDFName.of('A'), PDFDict);
      return action.lookup(PDFName.of('URI'), PDFString).decodeText();
    });
  });
}

const sha = (file: string) =>
  createHash('sha256')
    .update(readFileSync(path.join(process.cwd(), FONT_DIR, file)))
    .digest('hex');

describe('the font files', () => {
  it('are IBM Plex Sans, Sans Condensed SemiBold and Mono, beside the Plex licence', () => {
    expect(FONT_FILES).toEqual({
      regular: 'IBMPlexSans-Regular.ttf',
      semibold: 'IBMPlexSansCondensed-SemiBold.ttf',
      mono: 'IBMPlexMono-Regular.ttf',
    });
    const licence = readFileSync(path.join(process.cwd(), FONT_DIR, 'OFL-IBM-Plex.txt'), 'utf8');
    expect(licence).toMatch(/^Copyright © 2017 IBM Corp\. with Reserved Font Name "Plex"/);
    expect(licence).toContain('SIL OPEN FONT LICENSE Version 1.1');
  });

  // The sha256 of each file in IBM's npm release @ibm/plex@5.1.3 (fonts/README.md), and of its
  // LICENSE.txt: the files are IBM's, unmodified.
  it('are IBM’s own files and licence, byte for byte', () => {
    expect({
      ...Object.fromEntries(Object.values(FONT_FILES).map((f) => [f, sha(f)])),
      'OFL-IBM-Plex.txt': sha('OFL-IBM-Plex.txt'),
    }).toEqual({
      'IBMPlexSans-Regular.ttf': '208607f209c1277f4e998624d163d4a5c8c562ddc48bdadbb4393e21c21772da',
      'IBMPlexSansCondensed-SemiBold.ttf':
        'a61dbc00d9ced5cd5b3558859f904d6b91290aa19d0961d8cebd930fb833b483',
      'IBMPlexMono-Regular.ttf': '0b1292004f8bc6ff82d4490820e01e42cf839248822c0b9835aa795a8235f79c',
      'OFL-IBM-Plex.txt': '7e6b2818edbd8f6a01ae80641cc8f16a51080d08fb4e532be3a0b6f74adb07da',
    });
  });

  // The latin subsets the web pages load (lib/font-files/, Google Fonts' cut) are what the earlier,
  // converted files were made from. IBM's files hold more characters than those, and of the subset's
  // own characters lack only the ones listed: spaces and marks Google's build adds.
  it.each([
    [
      'IBMPlexSans-Regular.ttf',
      'IBMPlexSans',
      'ibm-plex-sans.woff2',
      [0x2002, 0x2009, 0x200b, 0xfeff, 0xfffd],
    ],
    [
      'IBMPlexSansCondensed-SemiBold.ttf',
      'IBMPlexSansCond-SmBld',
      'ibm-plex-sans-condensed-600.woff2',
      [],
    ],
    [
      'IBMPlexMono-Regular.ttf',
      'IBMPlexMono',
      'ibm-plex-mono-400.woff2',
      [0xa4, 0x2032, 0x2033, 0x2215],
    ],
  ])('%s carries IBM’s name and more than the latin subset', (file, name, subset, lacks) => {
    type Font = { postscriptName: string; copyright: string; characterSet: number[] };
    const open = (p: string) =>
      fontkit.create(readFileSync(path.join(process.cwd(), p))) as never as Font;
    const font = open(path.join(FONT_DIR, file));
    const latin = open(path.join('lib/font-files', subset));
    expect(font.postscriptName).toBe(name);
    expect(font.copyright).toMatch(/IBM Corp/);
    const has = new Set(font.characterSet);
    expect(latin.characterSet.filter((c) => !has.has(c))).toEqual(lacks);
    expect(font.characterSet.length).toBeGreaterThan(2 * latin.characterSet.length);
    // Latin Extended-A, which the latin subset drops.
    expect(has.has('Ł'.codePointAt(0)!)).toBe(true);
    expect(latin.characterSet.includes('Ł'.codePointAt(0)!)).toBe(false);
  });

  it('leave the Geist files on disk, unreferenced, for a later cleanup (issue #426)', () => {
    expect(sha('Geist-Regular.ttf')).toBe(
      '2c460a7a71063e53491f343d44b382267bc0cf496e31db64865f962af3152e68',
    );
    expect(Object.values(FONT_FILES).join(' ')).not.toMatch(/geist/i);
  });
});

describe('what the file is set in, and coloured with (issue #426)', () => {
  /** The BaseFont of each font the file embeds, without its subset tag. */
  async function fontNamesOf(bytes: Uint8Array): Promise<string[]> {
    const pdf = await PDFDocument.load(bytes);
    const names = new Set<string>();
    for (const [, obj] of pdf.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFDict)) continue;
      if (obj.get(PDFName.of('Type')) !== PDFName.of('Font')) continue;
      const base = obj.get(PDFName.of('BaseFont'));
      if (base instanceof PDFName) names.add(base.decodeText().replace(/^[A-Z]{6}\+/, ''));
    }
    return [...names].sort();
  }

  it('embeds IBM Plex, under IBM’s PostScript names, and no Geist', async () => {
    const names = await fontNamesOf(await renderPdf(AUDIT));
    expect(names).toEqual(['IBMPlexMono', 'IBMPlexSans', 'IBMPlexSansCond-SmBld']);
    expect(names.join(' ')).not.toMatch(/geist/i);
  });

  it('names each page font resource after its font’s BaseFont, so the two agree', async () => {
    const pdf = await PDFDocument.load(await renderPdf(AUDIT));
    let seen = 0;
    for (const page of pdf.getPages()) {
      const fonts = page.node.Resources()?.lookupMaybe(PDFName.of('Font'), PDFDict);
      for (const [key, ref] of fonts?.entries() ?? []) {
        const font = pdf.context.lookup(ref, PDFDict);
        const base = font.lookup(PDFName.of('BaseFont'), PDFName).decodeText();
        expect(key.decodeText().startsWith(base + '-'), `${key.decodeText()} / ${base}`).toBe(true);
        expect(font.get(PDFName.of('ToUnicode'))).toBeDefined();
        seen++;
      }
    }
    expect(seen).toBeGreaterThanOrEqual(3);
  });

  it('keeps its text readable: pdf.js extracts the drawn words from every face', async () => {
    const { texts, bytes } = await textsReachingTheFile(AUDIT);
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const loading = pdfjs.getDocument({
      data: bytes.slice(),
      useSystemFonts: false,
      disableFontFace: true,
    });
    const doc = await loading.promise;
    let extracted = '';
    for (let i = 1; i <= doc.numPages; i++) {
      const content = await (await doc.getPage(i)).getTextContent();
      for (const item of content.items) if ('str' in item) extracted += item.str + '\n';
    }
    await loading.destroy();
    const squash = (s: string) => s.replace(/\s+/g, '');
    expect(extracted).not.toContain('�');
    // Each string pdf-lib was given to draw is found in the extracted text.
    const all = squash(extracted);
    for (const t of texts) expect(all, t).toContain(squash(t));
  }, 60_000);

  it('draws with v2 light token values, read from styles/v2/tokens.css', () => {
    const tokens = readFileSync(path.join(process.cwd(), 'styles/v2/tokens.css'), 'utf8');
    const light = tokens.slice(0, tokens.indexOf('@media (prefers-color-scheme: dark)'));
    for (const [name, value] of Object.entries(PDF_TOKENS)) {
      expect(new RegExp(`${name}:\\s*([^;]+);`).exec(light)?.[1]?.trim(), name).toBe(value);
    }
  });

  it('gives pdf-lib those colours for text and rules, and no other', async () => {
    const colours = new Set<string>();
    const hex = (c: { red: number; green: number; blue: number }) =>
      '#' +
      [c.red, c.green, c.blue]
        .map((v) =>
          Math.round(v * 255)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('');
    const text = PDFPage.prototype.drawText;
    const line = PDFPage.prototype.drawLine;
    const rect = PDFPage.prototype.drawRectangle;
    vi.spyOn(PDFPage.prototype, 'drawText').mockImplementation(function (this: PDFPage, t, o) {
      colours.add(hex(o!.color as never));
      return text.call(this, t, o);
    });
    vi.spyOn(PDFPage.prototype, 'drawLine').mockImplementation(function (this: PDFPage, o) {
      colours.add(hex(o.color as never));
      return line.call(this, o);
    });
    vi.spyOn(PDFPage.prototype, 'drawRectangle').mockImplementation(function (this: PDFPage, o) {
      colours.add(hex(o!.color as never));
      return rect.call(this, o);
    });
    await renderPdf(AUDIT);
    expect(colours.size).toBeGreaterThan(1);
    for (const c of colours) expect(Object.values(PDF_TOKENS)).toContain(c);
  });
});

describe('renderPdf', () => {
  it('makes a PDF of A4 pages titled as the document, with its fonts embedded as subsets', async () => {
    const bytes = await renderPdf(AUDIT);
    expect(Buffer.from(bytes.subarray(0, 5)).toString('latin1')).toBe('%PDF-');
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getTitle()).toBe('Audit report');
    expect(pdf.getPageCount()).toBeGreaterThan(1);
    for (const page of pdf.getPages()) {
      expect(page.getSize()).toEqual({ width: 595.28, height: 841.89 });
    }
    // Each font is embedded as a subset: the file is smaller than the three font files together.
    const whole = Object.values(FONT_FILES).reduce(
      (n, f) => n + readFileSync(path.join(process.cwd(), FONT_DIR, f)).length,
      0,
    );
    expect(bytes.length).toBeLessThan(whole / 2);
  });

  it('gives pdf-lib the texts drawDoc draws, in order, and no other', async () => {
    const { texts } = await textsReachingTheFile(AUDIT);
    const drawn = await recorded(AUDIT);
    expect(texts).toEqual(drawn.texts.map((t) => t.text));
    expectDrawsTheDocument(AUDIT, drawn);
    expect(texts).toContain('example-outfitter.com');
    expect(texts).toContain('Cloudflare firewall rule (error 1020)');
  });

  it('links the footer line of each page to the home page', async () => {
    const bytes = await renderPdf(AUDIT);
    const links = await linksOf(bytes);
    expect(links.length).toBeGreaterThan(1);
    expect(links).toEqual(links.map(() => [HOME]));
  });

  it('writes a link only for an http or https address', async () => {
    const withHref = (href: string) => renderPdf({ ...AUDIT, footer: { ...AUDIT.footer, href } });
    for (const href of ['javascript:alert(1)', 'file:///etc/passwd', 'not an address', '']) {
      expect((await linksOf(await withHref(href))).flat(), href).toEqual([]);
    }
    expect((await linksOf(await withHref('http://example.com/a (b)\\c')))[0]).toEqual([
      'http://example.com/a%20(b)/c',
    ]);
  });

  it('gives the same bytes for the same document, whatever the clock says', async () => {
    const first = await renderPdf(AUDIT);
    vi.useFakeTimers({ now: new Date('2031-05-06T07:08:09Z'), toFake: ['Date'] });
    const later = await renderPdf(AUDIT);
    vi.useRealTimers();
    expect(Buffer.from(later).equals(Buffer.from(first))).toBe(true);
    const pdf = await PDFDocument.load(first, { updateMetadata: false });
    expect([pdf.getCreationDate(), pdf.getModificationDate(), pdf.getProducer()]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    const other = await renderPdf(
      compareDoc(
        { dataset: BAD, checkId: 'c0000000-0000-4000-8000-000000000005' },
        { dataset: BAD, checkId: 'c0000000-0000-4000-8000-000000000006' },
        { home: HOME },
      ),
    );
    expect(Buffer.from(other).equals(Buffer.from(first))).toBe(false);
  });

  it('property: the text that reaches the file is the document’s strings, each whole, and the pages’ numbers', async () => {
    await fc.assert(
      fc.asyncProperty(anyDoc, async (doc) => {
        const { texts, bytes } = await textsReachingTheFile(doc);
        const drawn = await recorded(doc);
        expect(texts).toEqual(drawn.texts.map((t) => t.text));
        expectDrawsTheDocument(doc, drawn);
        expect((await PDFDocument.load(bytes)).getPageCount()).toBe(drawn.pages);
      }),
      { numRuns: 40 },
    );
  }, 240_000);
});
