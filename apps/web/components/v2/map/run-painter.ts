import { MAP_VIEWBOX, type Point } from '../../../lib/v2/map-layout';
import { RUN_RADII, type SceneEdge, type SceneNode, type Tier } from '../../../lib/v2/view/run-map';

/**
 * Paints the running check's map on two canvases (Running 3, note 031; the file's third drawing):
 * links on one, pages on the other, each sized in device pixels with every page's centre on a whole
 * device pixel. Positions come from the product's layout, in its view box; a new layout moves each
 * page from where it is drawn to where it now belongs.
 *
 * Motion, from the file: a link draws along its length from the page it is on (560 ms, easing out,
 * with a bright tip), the page it reaches lands as it arrives (420 ms, swelling under 2% past full size once, no bounce), a
 * page fills when read (240 ms), and the newest eight pages glow, each fading over 1.5 s. With
 * `still` (reduced motion) nothing animates: every paint is the map as it is now.
 *
 * What it paints is counted as it paints: `painted` is the pages drawn in the last paint, so a
 * test reads what is on the canvas rather than the pixels of a glow.
 */

const EDGE_MS = 560;
const NODE_MS = 420;
const FILL_MS = 240;
const GLOW_MS = 1500;
const GLOW_N = 8;
/** How long a page takes to move to its place in a new layout (motion.ts, mapSettles). */
const MOVE_MS = 600;
/** Before anything: a page or link with this time is drawn settled, as if it had always been there. */
const NEVER = -1e12;

const eo3 = (p: number) => 1 - Math.pow(1 - p, 3);
/** The file's landing curve: past full size once, by under 2% (peak 1.0176 at p ≈ 0.73), then rest. */
const settle = (p: number) => {
  const c = 0.7;
  const q = p - 1;
  return 1 + (c + 1) * q * q * q + c * q * q;
};

export interface Colours {
  edge: string;
  node: string;
  hub: string;
  acc: string;
  js: string;
  bad: string;
  s1: string;
  fg2: string;
  /** "r,g,b". */
  glow: string;
  /** The labels' font family. */
  font: string;
}

interface NodeRec {
  node: SceneNode;
  from: Point;
  to: Point;
  moveT: number;
  /** When it landed. */
  t: number;
  /** When it filled (was read); null while hollow. */
  tr: number | null;
}

interface EdgeRec {
  edge: SceneEdge;
  t: number;
}

export class RunPainter {
  private nodes = new Map<string, NodeRec>();
  private edges = new Map<string, EdgeRec>();
  private newest: NodeRec[] = [];
  private busyUntil = 0;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private narrow = false;
  /** The sections the map names, and where; placed again when the scene or the size changes. */
  private named: { id: string; text: string; count: string }[] = [];
  private placed: Label[] | null = null;
  /** The home page, in CSS pixels, after the last paint; null without one. */
  home: Point | null = null;
  /** Pages drawn in the last paint. */
  painted = 0;
  /** Sections named in the last paint. */
  labels = 0;
  /** Of those, the pages drawn mid-way: landing, moving to a new place, or filling in. */
  midway = 0;

  /** How many pages it holds. */
  get size(): number {
    return this.nodes.size;
  }

  constructor(
    private readonly edgesCtx: CanvasRenderingContext2D,
    private readonly nodesCtx: CanvasRenderingContext2D,
    private colours: Colours,
  ) {}

  setColours(c: Colours) {
    this.colours = c;
  }

  /** The drawing area in CSS pixels; on a phone the map is turned a quarter, so a wide site fills a tall screen. */
  resize(w: number, h: number, dpr: number) {
    this.w = w;
    this.h = h;
    this.dpr = Math.max(1, Math.min(3, dpr));
    this.narrow = w < 700;
    this.placed = null;
    for (const ctx of [this.edgesCtx, this.nodesCtx]) {
      ctx.canvas.width = Math.round(w * this.dpr);
      ctx.canvas.height = Math.round(h * this.dpr);
    }
  }

  /**
   * Takes the scene now laid out. `settled` draws whatever is new where it belongs at once: a map
   * opened, reloaded or brought back mid-check shows every page so far, not a replay of them.
   */
  update(scene: { nodes: SceneNode[]; edges: SceneEdge[] }, now: number, settled: boolean) {
    const seen = new Set<string>();
    for (const n of scene.nodes) {
      seen.add(n.id);
      const rec = this.nodes.get(n.id);
      const read = n.look !== 'hollow';
      if (!rec) {
        const t = settled ? NEVER : now;
        const r: NodeRec = { node: n, from: n.at, to: n.at, moveT: NEVER, t, tr: read ? t : null };
        this.nodes.set(n.id, r);
        if (!settled) {
          this.newest.push(r);
          if (this.newest.length > GLOW_N) this.newest.shift();
          this.busy(now + Math.max(NODE_MS, GLOW_MS));
        }
        continue;
      }
      if (rec.to.x !== n.at.x || rec.to.y !== n.at.y) {
        rec.from = settled ? n.at : this.position(rec, now);
        rec.to = n.at;
        rec.moveT = settled ? NEVER : now;
        if (!settled) this.busy(now + MOVE_MS);
      }
      if (read && rec.tr === null) {
        rec.tr = settled ? NEVER : now;
        if (!settled) this.busy(now + FILL_MS);
      }
      rec.node = n;
    }
    for (const id of [...this.nodes.keys()]) if (!seen.has(id)) this.nodes.delete(id);
    this.newest = this.newest.filter((r) => seen.has(r.node.id));
    const edgeIds = new Set<string>();
    for (const e of scene.edges) {
      edgeIds.add(e.id);
      const rec = this.edges.get(e.id);
      if (rec) rec.edge = e;
      else {
        this.edges.set(e.id, { edge: e, t: settled ? NEVER : now });
        if (!settled) this.busy(now + EDGE_MS);
      }
    }
    for (const id of [...this.edges.keys()]) if (!edgeIds.has(id)) this.edges.delete(id);
    this.named = sections(scene, this.narrow ? 2 : 4);
    this.placed = null;
  }

  /** Whether anything is still moving at `now`. */
  moving(now: number): boolean {
    return now < this.busyUntil;
  }

  private busy(until: number) {
    if (until > this.busyUntil) this.busyUntil = until;
  }

  private position(rec: NodeRec, now: number): Point {
    const p = (now - rec.moveT) / MOVE_MS;
    if (p >= 1) return rec.to;
    if (p <= 0) return rec.from;
    const k = eo3(p);
    return {
      x: rec.from.x + (rec.to.x - rec.from.x) * k,
      y: rec.from.y + (rec.to.y - rec.from.y) * k,
    };
  }

  /** The view box, fitted into the drawing area and centred; turned a quarter on a phone. */
  private project(): (p: Point) => Point {
    const vw = this.narrow ? MAP_VIEWBOX.height : MAP_VIEWBOX.width;
    const vh = this.narrow ? MAP_VIEWBOX.width : MAP_VIEWBOX.height;
    const pad = this.narrow ? 8 : 12;
    const sc = Math.min((this.w - 2 * pad) / vw, (this.h - 2 * pad) / vh);
    const ox = (this.w - vw * sc) / 2;
    const oy = (this.h - vh * sc) / 2;
    const snap = (v: number) => Math.round(v * this.dpr) / this.dpr;
    return this.narrow
      ? (p) => ({ x: snap(ox + p.y * sc), y: snap(oy + p.x * sc) })
      : (p) => ({ x: snap(ox + p.x * sc), y: snap(oy + p.y * sc) });
  }

  /** Paints the map as it is at `now`; with `still`, as it is when every motion has ended. */
  paint(now: number, still: boolean) {
    const t = still ? Number.POSITIVE_INFINITY : now;
    const c = this.colours;
    const lw = Math.max(1, Math.round(this.dpr)) / this.dpr;
    const radii = RUN_RADII[this.narrow ? 1 : 0];
    const xE = this.edgesCtx;
    const xN = this.nodesCtx;
    for (const x of [xE, xN]) {
      x.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      x.clearRect(0, 0, this.w, this.h);
    }
    const proj = this.project();
    const at = new Map<string, Point>();
    for (const [id, rec] of this.nodes) at.set(id, proj(this.position(rec, t)));

    // Links: every finished one in one stroke per kind; one still drawing, from its page outwards.
    const plain = new Path2D();
    const dashed = new Path2D();
    const tips: [number, number, number][] = [];
    for (const { edge, t: start } of this.edges.values()) {
      const a = at.get(edge.parent) ?? proj(edge.from);
      const b = at.get(edge.id) ?? proj(edge.to);
      let p = (t - start) / EDGE_MS;
      if (p <= 0) continue;
      const path = edge.javascript ? dashed : plain;
      path.moveTo(a.x, a.y);
      if (p >= 1) path.lineTo(b.x, b.y);
      else {
        p = eo3(p);
        const x = a.x + (b.x - a.x) * p;
        const y = a.y + (b.y - a.y) * p;
        path.lineTo(x, y);
        tips.push([x, y, 1 - p]);
      }
    }
    xE.lineWidth = lw;
    xE.lineCap = 'round';
    xE.strokeStyle = c.edge;
    xE.setLineDash([]);
    xE.stroke(plain);
    xE.strokeStyle = c.js;
    xE.setLineDash([3, 2.5]);
    xE.stroke(dashed);
    xE.setLineDash([]);

    // Glow: the newest arrivals only, fading out.
    for (const rec of this.newest) {
      const k = (t - rec.t) / GLOW_MS;
      if (k < 0 || k >= 1) continue;
      const p = at.get(rec.node.id)!;
      const r = radii[rec.node.tier]! + 11;
      const g = xN.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      g.addColorStop(0, `rgba(${c.glow},${0.55 * (1 - k) * (1 - k)})`);
      g.addColorStop(0.35, `rgba(${c.glow},${0.18 * (1 - k) * (1 - k)})`);
      g.addColorStop(1, `rgba(${c.glow},0)`);
      xN.fillStyle = g;
      xN.fillRect(p.x - r, p.y - r, r * 2, r * 2);
    }
    for (const [x, y, a] of tips) {
      xN.globalAlpha = 0.9 * a;
      xN.fillStyle = `rgb(${c.glow})`;
      xN.beginPath();
      xN.arc(x, y, 1.6, 0, Math.PI * 2);
      xN.fill();
    }
    xN.globalAlpha = 1;

    // Pages.
    let painted = 0;
    let midway = 0;
    for (const rec of this.nodes.values()) {
      const land = (t - rec.t) / NODE_MS;
      // At its very first moment a page is not yet visible, so it is neither drawn nor counted.
      if (land <= 0) continue;
      const p = at.get(rec.node.id)!;
      const r = radii[rec.node.tier]!;
      const fill = rec.tr === null ? 0 : Math.min(1, Math.max(0, (t - rec.tr) / FILL_MS));
      xN.save();
      if (land < 1) {
        const s = settle(land);
        xN.globalAlpha = Math.min(1, land * 2.2);
        xN.translate(p.x, p.y);
        xN.scale(s, s);
        xN.translate(-p.x, -p.y);
      }
      this.page(xN, rec.node, p, r, fill, lw);
      xN.restore();
      painted++;
      if (land < 1 || (fill > 0 && fill < 1) || t - rec.moveT < MOVE_MS) midway++;
    }
    this.painted = painted;

    // The sections' names, each where it touches no other name and no page (the file's 56 places).
    const homeRec = [...this.nodes.values()].find((r) => r.node.tier === 0);
    this.home = homeRec ? at.get(homeRec.node.id)! : null;
    this.placed ??= this.place(proj, radii);
    const hair = new Path2D();
    xN.font = `600 12px ${c.font}`;
    xN.textBaseline = 'top';
    xN.lineJoin = 'round';
    for (const l of this.placed) {
      const p = at.get(l.id);
      if (!p) continue;
      if (l.far) {
        const cx = Math.max(l.x, Math.min(p.x, l.x + l.w));
        const cy = Math.max(l.y, Math.min(p.y, l.y + l.h));
        const d = Math.hypot(cx - p.x, cy - p.y) || 1;
        const k = (radii[l.tier]! + 3) / d;
        hair.moveTo(p.x + (cx - p.x) * k, p.y + (cy - p.y) * k);
        hair.lineTo(cx, cy);
      }
      const name = `${l.text} `;
      xN.lineWidth = 4;
      xN.strokeStyle = c.s1;
      xN.fillStyle = c.hub;
      xN.strokeText(name, l.x + 2, l.y + 2);
      xN.fillText(name, l.x + 2, l.y + 2);
      const nx = l.x + 2 + xN.measureText(name).width;
      xN.font = `500 12px ${c.font}`;
      xN.fillStyle = c.fg2;
      xN.strokeText(`· ${l.count}`, nx, l.y + 2);
      xN.fillText(`· ${l.count}`, nx, l.y + 2);
      xN.font = `600 12px ${c.font}`;
    }
    xN.lineWidth = lw;
    xN.strokeStyle = c.fg2;
    xN.globalAlpha = 0.6;
    xN.stroke(hair);
    xN.globalAlpha = 1;
    this.labels = this.placed.length;
    this.midway = midway;
  }

  /**
   * Each named section takes the first of 56 places around it (eight directions, seven distances)
   * that touches no other name, no page and no edge of the drawing area; with none free it is not
   * named. The box is measured for a two-digit count. Pages are taken where they are going.
   */
  private place(proj: (p: Point) => Point, radii: readonly number[]): Label[] {
    const x = this.nodesCtx;
    x.font = `600 12px ${this.colours.font}`;
    const pages = [...this.nodes.values()].map((r) => ({
      id: r.node.id,
      at: proj(r.to),
      r: radii[r.node.tier]!,
    }));
    const out: Label[] = [];
    for (const n of this.named) {
      const rec = this.nodes.get(n.id);
      if (!rec) continue;
      const a = proj(rec.to);
      const tier = rec.node.tier;
      const w = Math.ceil(x.measureText(`${n.text} · 99`).width) + 4;
      const h = 16;
      const r = radii[tier]! + 5;
      const spots: [number, number][] = [];
      for (const d of [r, r + 9, r + 18, r + 30, r + 44, r + 60, r + 78]) {
        spots.push(
          [a.x - w / 2, a.y - d - h],
          [a.x - w / 2, a.y + d],
          [a.x + d, a.y - h / 2],
          [a.x - d - w, a.y - h / 2],
          [a.x + d * 0.7, a.y - d * 0.7 - h],
          [a.x - d * 0.7 - w, a.y - d * 0.7 - h],
          [a.x + d * 0.7, a.y + d * 0.7],
          [a.x - d * 0.7 - w, a.y + d * 0.7],
        );
      }
      const hit = (bx: number, by: number) => {
        if (bx < 2 || by < 2 || bx + w > this.w - 2 || by + h > this.h - 2) return true;
        for (const l of out) {
          if (bx < l.x + l.w + 4 && bx + w + 4 > l.x && by < l.y + l.h + 2 && by + h + 2 > l.y) {
            return true;
          }
        }
        for (const m of pages) {
          if (m.id === n.id) continue;
          const q = m.r + 2;
          const cx = Math.max(bx, Math.min(m.at.x, bx + w));
          const cy = Math.max(by, Math.min(m.at.y, by + h));
          if ((cx - m.at.x) ** 2 + (cy - m.at.y) ** 2 < q * q) return true;
        }
        return false;
      };
      for (const [bx, by] of spots) {
        if (hit(bx, by)) continue;
        const near = Math.hypot(
          Math.max(bx, Math.min(a.x, bx + w)) - a.x,
          Math.max(by, Math.min(a.y, by + h)) - a.y,
        );
        out.push({
          id: n.id,
          text: n.text,
          count: n.count,
          tier,
          x: Math.round(bx),
          y: Math.round(by),
          w,
          h,
          far: near > r + 12,
        });
        break;
      }
    }
    return out;
  }

  private page(
    x: CanvasRenderingContext2D,
    n: SceneNode,
    p: Point,
    r: number,
    fill: number,
    lw: number,
  ) {
    const c = this.colours;
    const disc = (rad: number) => {
      x.beginPath();
      x.arc(p.x, p.y, rad, 0, Math.PI * 2);
    };
    if (n.tier === 0) {
      disc(r + 3.5);
      x.lineWidth = lw;
      x.strokeStyle = c.acc;
      const a = x.globalAlpha;
      x.globalAlpha = a * 0.55;
      x.stroke();
      x.globalAlpha = a;
    }
    if (n.look === 'no_link') {
      // A dashed ring keeps eight even dashes at every size, so a small page still reads as a ring.
      const d = (2 * Math.PI * r) / 16;
      disc(r);
      x.fillStyle = c.s1;
      x.fill();
      x.lineWidth = lw;
      x.strokeStyle = c.fg2;
      x.setLineDash([d, d]);
      x.stroke();
      x.setLineDash([]);
      return;
    }
    if (fill < 1) {
      disc(r);
      x.fillStyle = c.s1;
      x.fill();
      x.lineWidth = lw;
      x.strokeStyle = c.node;
      x.stroke();
    }
    if (fill > 0) {
      disc(r);
      const a = x.globalAlpha;
      x.globalAlpha = a * fill;
      x.fillStyle =
        n.look === 'error' ? c.bad : n.tier === 0 ? c.acc : n.tier === 3 ? c.node : c.hub;
      x.fill();
      x.globalAlpha = a;
      if (n.look === 'error') {
        x.save();
        disc(r);
        x.clip();
        x.beginPath();
        x.moveTo(p.x - 6, p.y + 6);
        x.lineTo(p.x + 6, p.y - 6);
        x.lineWidth = lw;
        x.strokeStyle = c.s1;
        x.stroke();
        x.restore();
      }
    }
  }
}

interface Label {
  id: string;
  text: string;
  count: string;
  tier: Tier;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Placed away from its section: a hairline ties it there. */
  far: boolean;
}

/**
 * The sections the map names: pages one click from the home page with three or more pages hanging
 * under them, the most first, at most `max`. A name is the last part of the page's path, and its
 * count the pages under it now.
 */
export function sections(
  scene: { nodes: SceneNode[]; edges: SceneEdge[] },
  max: number,
): { id: string; text: string; count: string }[] {
  const kids = new Map<string, string[]>();
  for (const e of scene.edges) {
    const list = kids.get(e.parent);
    if (list) list.push(e.id);
    else kids.set(e.parent, [e.id]);
  }
  const under = (id: string): number => {
    let n = 0;
    const stack = [...(kids.get(id) ?? [])];
    const seen = new Set<string>();
    while (stack.length) {
      const c = stack.pop()!;
      if (seen.has(c)) continue;
      seen.add(c);
      n++;
      stack.push(...(kids.get(c) ?? []));
    }
    return n;
  };
  return scene.nodes
    .filter((n) => n.tier === 1 || n.tier === 2)
    .map((n) => ({ n, below: under(n.id) }))
    .filter((x) => x.below >= 3)
    .sort((a, b) => b.below - a.below || (a.n.id < b.n.id ? -1 : 1))
    .slice(0, max)
    .map(({ n, below }) => {
      let text = n.id;
      try {
        text = new URL(n.id).pathname.split('/').filter(Boolean).pop() ?? n.id;
      } catch {
        // Not a URL: named as it is.
      }
      return { id: n.id, text, count: below.toLocaleString('en-US') };
    });
}
