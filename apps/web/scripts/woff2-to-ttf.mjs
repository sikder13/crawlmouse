/**
 * A WOFF2 file as the TrueType (sfnt) file it was made from, with Node's own brotli and no
 * dependency (issue #426). The client-report PDF embeds its fonts with pdf-lib, whose fontkit cannot
 * subset a WOFF2 font; the repository's IBM Plex faces are the latin WOFF2 files in `lib/font-files/`,
 * so the PDF's TrueType files are made from those.
 *
 * It follows the W3C WOFF2 recommendation, section 5: the table directory, the one brotli stream,
 * the transformed `glyf` and `loca` (5.1, 5.2) and the transformed `hmtx` (5.4). A simple glyph is
 * written with every coordinate as a 16-bit delta, so the bytes differ from the font's original
 * `glyf`; the outlines and metrics do not, and `woff2-to-ttf.test.ts` compares every glyph's outline
 * and advance with fontkit's own reading of the WOFF2 file. Collections (`ttcf`) are not read.
 *
 *   node scripts/woff2-to-ttf.mjs <in.woff2> <out.ttf>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const KNOWN_TAGS = [
  'cmap',
  'head',
  'hhea',
  'hmtx',
  'maxp',
  'name',
  'OS/2',
  'post',
  'cvt ',
  'fpgm',
  'glyf',
  'loca',
  'prep',
  'CFF ',
  'VORG',
  'EBDT',
  'EBLC',
  'gasp',
  'hdmx',
  'kern',
  'LTSH',
  'PCLT',
  'VDMX',
  'vhea',
  'vmtx',
  'BASE',
  'GDEF',
  'GPOS',
  'GSUB',
  'EBSC',
  'JSTF',
  'MATH',
  'CBDT',
  'CBLC',
  'COLR',
  'CPAL',
  'SVG ',
  'sbix',
  'acnt',
  'avar',
  'bdat',
  'bloc',
  'bsln',
  'cvar',
  'fdsc',
  'feat',
  'fmtx',
  'fvar',
  'gvar',
  'hsty',
  'just',
  'lcar',
  'mort',
  'morx',
  'opbd',
  'prop',
  'trak',
  'Zapf',
  'Silf',
  'Glat',
  'Gloc',
  'Feat',
  'Sill',
];

/** A cursor over a buffer. */
class Reader {
  constructor(buf, pos = 0) {
    this.buf = buf;
    this.pos = pos;
  }
  u8() {
    return this.buf.readUInt8(this.pos++);
  }
  u16() {
    const v = this.buf.readUInt16BE(this.pos);
    this.pos += 2;
    return v;
  }
  i16() {
    const v = this.buf.readInt16BE(this.pos);
    this.pos += 2;
    return v;
  }
  u32() {
    const v = this.buf.readUInt32BE(this.pos);
    this.pos += 4;
    return v;
  }
  bytes(n) {
    const v = this.buf.subarray(this.pos, this.pos + n);
    if (v.length !== n) throw new Error('woff2: read past the end of a stream');
    this.pos += n;
    return v;
  }
  /** UIntBase128 (WOFF2 6.1.1). */
  base128() {
    let v = 0;
    for (let i = 0; i < 5; i++) {
      const b = this.u8();
      if (i === 0 && b === 0x80) throw new Error('woff2: UIntBase128 with a leading zero');
      if (v & 0xfe000000) throw new Error('woff2: UIntBase128 overflow');
      v = (v << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) return v >>> 0;
    }
    throw new Error('woff2: UIntBase128 longer than five bytes');
  }
  /** 255UInt16 (WOFF2 6.1.2). */
  u255() {
    const code = this.u8();
    if (code === 253) return this.u16();
    if (code === 255) return this.u8() + 253;
    if (code === 254) return this.u8() + 506;
    return code;
  }
}

const withSign = (flag, base) => (flag & 1 ? base : -base);

/** One point's (dx, dy) from its flag and the glyph stream (WOFF2 5.2, the triplet encoding). */
function triplet(flag, r) {
  if (flag < 10) return [0, withSign(flag, ((flag & 14) << 7) + r.u8())];
  if (flag < 20) return [withSign(flag, (((flag - 10) & 14) << 7) + r.u8()), 0];
  if (flag < 84) {
    const b0 = flag - 20;
    const b1 = r.u8();
    return [
      withSign(flag, 1 + (b0 & 0x30) + (b1 >> 4)),
      withSign(flag >> 1, 1 + ((b0 & 0x0c) << 2) + (b1 & 0x0f)),
    ];
  }
  if (flag < 120) {
    const b0 = flag - 84;
    const x = r.u8();
    const y = r.u8();
    return [
      withSign(flag, 1 + (Math.floor(b0 / 12) << 8) + x),
      withSign(flag >> 1, 1 + (((b0 % 12) >> 2) << 8) + y),
    ];
  }
  if (flag < 124) {
    const a = r.u8();
    const b = r.u8();
    const c = r.u8();
    return [withSign(flag, (a << 4) + (b >> 4)), withSign(flag >> 1, ((b & 0x0f) << 8) + c)];
  }
  const a = r.u16();
  const b = r.u16();
  return [withSign(flag, a), withSign(flag >> 1, b)];
}

const i16 = (n) => {
  const b = Buffer.alloc(2);
  b.writeInt16BE(n);
  return b;
};
const u16 = (n) => {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(n);
  return b;
};

/** The transformed `glyf` table as `glyf` and `loca`, and each glyph's xMin (for `hmtx`). */
function untransformGlyf(data) {
  const h = new Reader(data);
  h.u16(); // reserved
  const optionFlags = h.u16();
  const numGlyphs = h.u16();
  const indexFormat = h.u16();
  const sizes = Array.from({ length: 7 }, () => h.u32());
  let at = h.pos;
  const streams = sizes.map((n) => {
    const s = new Reader(data.subarray(at, at + n));
    at += n;
    return s;
  });
  const [nContour, nPoints, flags, glyph, composite, bbox, instructions] = streams;
  if (optionFlags & 1) throw new Error('woff2: overlapSimpleBitmap is not read');
  const bitmapLength = 4 * Math.floor((numGlyphs + 31) / 32);
  const bboxBitmap = bbox.bytes(bitmapLength);
  const hasBbox = (i) => (bboxBitmap[i >> 3] & (0x80 >> (i & 7))) !== 0;

  const glyphs = [];
  const xMins = [];
  for (let i = 0; i < numGlyphs; i++) {
    const contours = nContour.i16();
    if (contours === 0) {
      if (hasBbox(i)) throw new Error(`woff2: empty glyph ${i} has a bounding box`);
      glyphs.push(Buffer.alloc(0));
      xMins.push(0);
      continue;
    }
    if (contours > 0) {
      const ends = [];
      let total = 0;
      for (let c = 0; c < contours; c++) {
        total += nPoints.u255();
        ends.push(total - 1);
      }
      const onCurve = [];
      const xs = [];
      const ys = [];
      let x = 0;
      let y = 0;
      for (let p = 0; p < total; p++) {
        const raw = flags.u8();
        onCurve.push((raw & 0x80) === 0);
        const [dx, dy] = triplet(raw & 0x7f, glyph);
        x += dx;
        y += dy;
        xs.push(x);
        ys.push(y);
      }
      const instructionLength = glyph.u255();
      const code = instructions.bytes(instructionLength);
      let box;
      if (hasBbox(i)) box = [bbox.i16(), bbox.i16(), bbox.i16(), bbox.i16()];
      else box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      const parts = [
        i16(contours),
        ...box.map(i16),
        ...ends.map(u16),
        u16(instructionLength),
        code,
      ];
      parts.push(Buffer.from(onCurve.map((on) => (on ? 1 : 0))));
      let prev = 0;
      for (const v of xs) {
        parts.push(i16(v - prev));
        prev = v;
      }
      prev = 0;
      for (const v of ys) {
        parts.push(i16(v - prev));
        prev = v;
      }
      glyphs.push(Buffer.concat(parts));
      xMins.push(box[0]);
      continue;
    }
    // A composite glyph: its component records are copied as they are.
    if (!hasBbox(i)) throw new Error(`woff2: composite glyph ${i} has no bounding box`);
    const box = [bbox.i16(), bbox.i16(), bbox.i16(), bbox.i16()];
    const start = composite.pos;
    let more = true;
    let haveInstructions = false;
    while (more) {
      const f = composite.u16();
      composite.u16(); // glyph index
      let n = f & 0x0001 ? 4 : 2;
      if (f & 0x0008) n += 2;
      else if (f & 0x0040) n += 4;
      else if (f & 0x0080) n += 8;
      composite.bytes(n);
      if (f & 0x0100) haveInstructions = true;
      more = (f & 0x0020) !== 0;
    }
    const parts = [i16(contours), ...box.map(i16), composite.buf.subarray(start, composite.pos)];
    if (haveInstructions) {
      const instructionLength = glyph.u255();
      parts.push(u16(instructionLength), instructions.bytes(instructionLength));
    }
    glyphs.push(Buffer.concat(parts));
    xMins.push(box[0]);
  }

  const offsets = [];
  const padded = [];
  let offset = 0;
  for (const g of glyphs) {
    offsets.push(offset);
    const pad = (4 - (g.length % 4)) % 4;
    padded.push(g, Buffer.alloc(pad));
    offset += g.length + pad;
  }
  offsets.push(offset);
  const loca = Buffer.concat(
    offsets.map((o) => {
      if (indexFormat === 0) return u16(o / 2);
      const b = Buffer.alloc(4);
      b.writeUInt32BE(o);
      return b;
    }),
  );
  return { glyf: Buffer.concat(padded), loca, xMins, numGlyphs, indexFormat };
}

/** The transformed `hmtx` table, untransformed (WOFF2 5.4). */
function untransformHmtx(data, numberOfHMetrics, numGlyphs, xMins) {
  const r = new Reader(data);
  const f = r.u8();
  const advances = Array.from({ length: numberOfHMetrics }, () => r.u16());
  const lsbs = Array.from({ length: numberOfHMetrics }, (_, i) => (f & 1 ? xMins[i] : r.i16()));
  const rest = Array.from({ length: numGlyphs - numberOfHMetrics }, (_, i) =>
    f & 2 ? xMins[numberOfHMetrics + i] : r.i16(),
  );
  const parts = [];
  for (let i = 0; i < numberOfHMetrics; i++) parts.push(u16(advances[i]), i16(lsbs[i]));
  for (const l of rest) parts.push(i16(l));
  return Buffer.concat(parts);
}

function checksum(buf) {
  const padded = Buffer.concat([buf, Buffer.alloc((4 - (buf.length % 4)) % 4)]);
  let sum = 0;
  for (let i = 0; i < padded.length; i += 4) sum = (sum + padded.readUInt32BE(i)) >>> 0;
  return sum;
}

/** `woff2` (the bytes of a WOFF2 file) as the bytes of a TrueType file. */
export function woff2ToTtf(woff2) {
  const buf = Buffer.from(woff2);
  const r = new Reader(buf);
  if (r.u32() !== 0x774f4632) throw new Error('woff2: not a WOFF2 file');
  const flavor = r.u32();
  if (flavor === 0x74746366) throw new Error('woff2: a font collection is not read');
  r.u32(); // length
  const numTables = r.u16();
  r.u16(); // reserved
  r.u32(); // totalSfntSize
  const totalCompressedSize = r.u32();
  r.bytes(24); // versions, metadata and private blocks

  const entries = [];
  for (let i = 0; i < numTables; i++) {
    const flags = r.u8();
    const tag = (flags & 0x3f) === 0x3f ? r.bytes(4).toString('latin1') : KNOWN_TAGS[flags & 0x3f];
    const version = (flags >> 6) & 3;
    const origLength = r.base128();
    const nullTransform = tag === 'glyf' || tag === 'loca' ? version === 3 : version === 0;
    const transformLength = nullTransform ? origLength : r.base128();
    entries.push({ tag, transformed: !nullTransform, origLength, transformLength });
  }
  const stream = brotliDecompressSync(r.bytes(totalCompressedSize));
  let at = 0;
  const raw = new Map();
  for (const e of entries) {
    raw.set(e.tag, stream.subarray(at, at + e.transformLength));
    at += e.transformLength;
  }

  const tables = new Map();
  let xMins = null;
  let numGlyphs = 0;
  for (const e of entries) {
    if (e.tag === 'loca') continue;
    if (e.tag === 'glyf' && e.transformed) {
      const g = untransformGlyf(raw.get('glyf'));
      tables.set('glyf', g.glyf);
      tables.set('loca', g.loca);
      xMins = g.xMins;
      numGlyphs = g.numGlyphs;
      const head = Buffer.from(raw.get('head'));
      head.writeInt16BE(g.indexFormat, 50); // indexToLocFormat
      raw.set('head', head);
    } else if (e.tag !== 'hmtx' || !e.transformed) {
      tables.set(e.tag, Buffer.from(raw.get(e.tag)));
    }
  }
  if (!tables.has('loca') && raw.has('loca')) tables.set('loca', Buffer.from(raw.get('loca')));
  const hmtxEntry = entries.find((e) => e.tag === 'hmtx');
  if (hmtxEntry?.transformed) {
    if (!xMins) throw new Error('woff2: a transformed hmtx needs a transformed glyf');
    const numberOfHMetrics = raw.get('hhea').readUInt16BE(34);
    tables.set('hmtx', untransformHmtx(raw.get('hmtx'), numberOfHMetrics, numGlyphs, xMins));
  }
  const head = Buffer.from(raw.get('head'));
  head.writeUInt32BE(0, 8); // checksumAdjustment, set below
  tables.set('head', head);

  const tags = [...tables.keys()].sort();
  const n = tags.length;
  const entrySelector = Math.floor(Math.log2(n));
  const searchRange = 2 ** entrySelector * 16;
  const header = Buffer.alloc(12 + 16 * n);
  header.writeUInt32BE(flavor, 0);
  header.writeUInt16BE(n, 4);
  header.writeUInt16BE(searchRange, 6);
  header.writeUInt16BE(entrySelector, 8);
  header.writeUInt16BE(n * 16 - searchRange, 10);
  let offset = header.length;
  const bodies = [];
  tags.forEach((tag, i) => {
    const t = tables.get(tag);
    const rec = 12 + 16 * i;
    header.write(tag, rec, 4, 'latin1');
    header.writeUInt32BE(checksum(t), rec + 4);
    header.writeUInt32BE(offset, rec + 8);
    header.writeUInt32BE(t.length, rec + 12);
    const pad = (4 - (t.length % 4)) % 4;
    bodies.push(t, Buffer.alloc(pad));
    offset += t.length + pad;
  });
  const font = Buffer.concat([header, ...bodies]);
  const headAt = header.readUInt32BE(12 + 16 * tags.indexOf('head') + 8);
  font.writeUInt32BE((0xb1b0afba - checksum(font)) >>> 0, headAt + 8);
  return font;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [from, to] = process.argv.slice(2);
  if (!from || !to) {
    console.error('usage: node scripts/woff2-to-ttf.mjs <in.woff2> <out.ttf>');
    process.exit(2);
  }
  writeFileSync(to, woff2ToTtf(readFileSync(from)));
}
