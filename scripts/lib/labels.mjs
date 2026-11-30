// Build-time map label layout shared by scripts/build-usa.mjs and scripts/build-india.mjs.
//
// Every region gets its full proper-case name. Text metrics are fixed by the contract in
// src/types.ts (RegionLabel): monospace, glyph advance 0.6em, line height 1.15em, font-size =
// Quiz.labelSize, each line centred on x, (x, y) = centre of the whole block.
//
// Greedy layout, in this order:
//   1. inside      one line, then wrapped (2, or 3 for very long names), fully inside the region
//   2. (precheck)  regions that cannot even overflow (ignoring other labels) become call-outs
//   3. columns     hand-configured stacks of call-outs (e.g. the US north-east)
//   4. call-outs   label in open sea / outside the country, straight leader to the region
//   5. overflow    centre inside the region, text may poke past the border by ~4 glyphs per
//                  side horizontally / a line vertically, with at least 70% of the block on land
//   6. call-outs   for anything step 5 could not place
// Per-quiz overrides fine-tune the result (see layoutLabels).

export const GLYPH = 0.6; // em
export const LINE_H = 1.15; // em

const round1 = (v) => Math.round(v * 10) / 10;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// ---- geometry primitives ------------------------------------------------------------------------
/** Even-odd point in polygon over any number of rings. */
export function pointInRings(x, y, rings) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}
function segDist2(px, py, ax, ay, bx, by) {
  let dx = bx - ax, dy = by - ay;
  if (dx || dy) {
    const t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy);
    if (t > 1) { ax = bx; ay = by; } else if (t > 0) { ax += dx * t; ay += dy * t; }
  }
  dx = px - ax; dy = py - ay;
  return dx * dx + dy * dy;
}
/** Signed distance to the polygon boundary (positive inside; even-odd rule, so holes count). */
export function signedDist(x, y, polyRings) {
  let inside = false, min = Infinity;
  for (const ring of polyRings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
      const d2 = segDist2(x, y, a[0], a[1], b[0], b[1]);
      if (d2 < min) min = d2;
    }
  }
  return (inside ? 1 : -1) * Math.sqrt(min);
}
/** Pole of inaccessibility (polylabel-style quadtree search). polyRings[0] = exterior, the rest = holes. */
export function polylabel(polyRings, precision = 0.05) {
  const outer = polyRings[0];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of outer) {
    if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y;
  }
  const size = Math.min(maxX - minX, maxY - minY);
  if (!(size > 0)) return [minX, minY];
  const cell = (x, y, h) => {
    const d = signedDist(x, y, polyRings);
    return { x, y, h, d, max: d + h * Math.SQRT2 };
  };
  const heap = []; // binary max-heap on cell.max
  const push = (c) => {
    heap.push(c);
    for (let i = heap.length - 1; i > 0;) {
      const p = (i - 1) >> 1;
      if (heap[p].max >= heap[i].max) break;
      [heap[p], heap[i]] = [heap[i], heap[p]]; i = p;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l].max > heap[m].max) m = l;
        if (r < heap.length && heap[r].max > heap[m].max) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
      }
    }
    return top;
  };
  const h0 = size / 2;
  for (let x = minX; x < maxX; x += size) for (let y = minY; y < maxY; y += size) push(cell(x + h0, y + h0, h0));
  let a = 0, cx = 0, cy = 0; // seed with the area centroid and the bbox centre
  for (let i = 0, j = outer.length - 1; i < outer.length; j = i++) {
    const f = outer[j][0] * outer[i][1] - outer[i][0] * outer[j][1];
    a += f; cx += (outer[j][0] + outer[i][0]) * f; cy += (outer[j][1] + outer[i][1]) * f;
  }
  let best = a ? cell(cx / (3 * a), cy / (3 * a), 0) : cell(outer[0][0], outer[0][1], 0);
  const bb = cell((minX + maxX) / 2, (minY + maxY) / 2, 0);
  if (bb.d > best.d) best = bb;
  while (heap.length) {
    const c = pop();
    if (c.d > best.d) best = c;
    if (c.max - best.d <= precision) continue;
    const h = c.h / 2;
    push(cell(c.x - h, c.y - h, h)); push(cell(c.x + h, c.y - h, h));
    push(cell(c.x - h, c.y + h, h)); push(cell(c.x + h, c.y + h, h));
  }
  return [best.x, best.y];
}

const rectsOverlap = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const grow = (r, dx, dy = dx) => ({ x0: r.x0 - dx, y0: r.y0 - dy, x1: r.x1 + dx, y1: r.y1 + dy });
function rectCircle(r, cx, cy, rad) {
  const nx = clamp(cx, r.x0, r.x1), ny = clamp(cy, r.y0, r.y1);
  return (nx - cx) ** 2 + (ny - cy) ** 2 < rad * rad;
}
/** Segment vs closed rectangle (Liang-Barsky); works for degenerate rectangles too. */
function segRect(ax, ay, bx, by, r) {
  let t0 = 0, t1 = 1;
  const dx = bx - ax, dy = by - ay;
  const p = [-dx, dx, -dy, dy], q = [ax - r.x0, r.x1 - ax, ay - r.y0, r.y1 - ay];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return false; continue; }
    const t = q[i] / p[i];
    if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return true;
}
function segSeg(a, b, c, d) {
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}
const segCircle = (a, b, c, rad) => segDist2(c[0], c[1], a[0], a[1], b[0], b[1]) < rad * rad;

// ---- text ---------------------------------------------------------------------------------------
/** Width and height of a text block, viewBox units. */
export const blockSize = (lines, fs) => ({
  w: Math.max(...lines.map((l) => l.length)) * GLYPH * fs,
  h: lines.length * LINE_H * fs,
});
/** [one line, best 2-line split, best 3-line split (long names only)], breaking only at spaces. */
export function wrapOptions(name) {
  const words = name.split(' ');
  const opts = [[name]];
  const score = (ls) => {
    const lens = ls.map((l) => l.length);
    const max = Math.max(...lens), mean = lens.reduce((s, v) => s + v, 0) / lens.length;
    return max * 1000 + lens.reduce((s, v) => s + (v - mean) ** 2, 0);
  };
  const join = (a, b) => words.slice(a, b).join(' ');
  if (words.length >= 2) {
    let best = null;
    for (let i = 1; i < words.length; i++) {
      const ls = [join(0, i), join(i)];
      if (!best || score(ls) < score(best)) best = ls;
    }
    opts.push(best);
  }
  if (words.length >= 3 && name.length >= 18) {
    let best = null;
    for (let i = 1; i < words.length; i++) for (let j = i + 1; j < words.length; j++) {
      const ls = [join(0, i), join(i, j), join(j)];
      if (!best || score(ls) < score(best)) best = ls;
    }
    opts.push(best);
  }
  return opts;
}

// ---- raster (land mask + region ids) ------------------------------------------------------------
function buildRaster(regs, width, height, R) {
  const W = Math.ceil(width * R), H = Math.ceil(height * R);
  const id = new Int16Array(W * H).fill(-1);
  regs.forEach((reg) => {
    const edges = [];
    for (const ring of reg.rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j], b = ring[i];
      if (a[1] !== b[1]) edges.push(a[0], a[1], b[0], b[1]);
    }
    const j0 = Math.max(0, Math.floor(reg.bb.y0 * R)), j1 = Math.min(H - 1, Math.ceil(reg.bb.y1 * R));
    for (let j = j0; j <= j1; j++) {
      const yc = (j + 0.5) / R;
      const xs = [];
      for (let e = 0; e < edges.length; e += 4) {
        const ax = edges[e], ay = edges[e + 1], bx = edges[e + 2], by = edges[e + 3];
        if ((ay > yc) !== (by > yc)) xs.push(ax + ((yc - ay) * (bx - ax)) / (by - ay));
      }
      xs.sort((p, q) => p - q);
      for (let t = 0; t + 1 < xs.length; t += 2) {
        const i0 = Math.max(0, Math.ceil(xs[t] * R - 0.5)), i1 = Math.min(W - 1, Math.ceil(xs[t + 1] * R - 0.5) - 1);
        for (let i = i0; i <= i1; i++) id[j * W + i] = reg.k;
      }
    }
    // tiny islands that cover no cell centre still count as land
    for (const ring of reg.rings) for (const [x, y] of ring) {
      const i = clamp(Math.floor(x * R), 0, W - 1), j = clamp(Math.floor(y * R), 0, H - 1);
      if (id[j * W + i] < 0) id[j * W + i] = reg.k;
    }
  });
  const S = new Int32Array((W + 1) * (H + 1));
  for (let j = 0; j < H; j++) {
    let row = 0;
    for (let i = 0; i < W; i++) {
      row += id[j * W + i] >= 0 ? 1 : 0;
      S[(j + 1) * (W + 1) + i + 1] = S[j * (W + 1) + i + 1] + row;
    }
  }
  const sum = (i0, j0, i1, j1) => S[j1 * (W + 1) + i1] - S[j0 * (W + 1) + i1] - S[j1 * (W + 1) + i0] + S[j0 * (W + 1) + i0];
  return {
    /** Any land cell touching the rectangle. */
    landAny(r) {
      const i0 = clamp(Math.floor(r.x0 * R), 0, W), i1 = clamp(Math.ceil(r.x1 * R), 0, W);
      const j0 = clamp(Math.floor(r.y0 * R), 0, H), j1 = clamp(Math.ceil(r.y1 * R), 0, H);
      return i1 > i0 && j1 > j0 && sum(i0, j0, i1, j1) > 0;
    },
    /** Every cell fully inside the rectangle is land. */
    landAll(r) {
      const i0 = clamp(Math.ceil(r.x0 * R), 0, W), i1 = clamp(Math.floor(r.x1 * R), 0, W);
      const j0 = clamp(Math.ceil(r.y0 * R), 0, H), j1 = clamp(Math.floor(r.y1 * R), 0, H);
      if (i1 <= i0 || j1 <= j0) return true;
      return sum(i0, j0, i1, j1) === (i1 - i0) * (j1 - j0);
    },
    /** Fraction of the rectangle's cells that are land (any region). */
    landFrac(r) {
      const i0 = clamp(Math.floor(r.x0 * R), 0, W), i1 = clamp(Math.ceil(r.x1 * R), 0, W);
      const j0 = clamp(Math.floor(r.y0 * R), 0, H), j1 = clamp(Math.ceil(r.y1 * R), 0, H);
      if (i1 <= i0 || j1 <= j0) return 1;
      return sum(i0, j0, i1, j1) / ((i1 - i0) * (j1 - j0));
    },
    /** Fraction of the rectangle's cells not belonging to region k. */
    outsideFrac(r, k) {
      const i0 = clamp(Math.floor(r.x0 * R), 0, W), i1 = clamp(Math.ceil(r.x1 * R), 0, W);
      const j0 = clamp(Math.floor(r.y0 * R), 0, H), j1 = clamp(Math.ceil(r.y1 * R), 0, H);
      let out = 0;
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) if (id[j * W + i] !== k) out++;
      return out / Math.max(1, (i1 - i0) * (j1 - j0));
    },
    area(k) {
      let n = 0;
      for (let t = 0; t < id.length; t++) if (id[t] === k) n++;
      return n / (R * R);
    },
  };
}

// ---- layout -------------------------------------------------------------------------------------
/**
 * @param {object} o
 * @param {number} o.width   viewBox width  (viewBox origin is 0,0)
 * @param {number} o.height  viewBox height
 * @param {number} o.fontSize
 * @param {{id: string, name: string, rings: number[][][], pole: number[], marker?: number[]}[]} o.regions
 *   rings: every ring of the region in viewBox units (even-odd); pole: its pole of inaccessibility.
 * @param {Record<string, {
 *   callout?: boolean,      force a call-out
 *   lines?: string[],       forced line breaks
 *   side?: 'left'|'right'|'above'|'below', call-out must sit on this side of its target
 *   at?: number[],          fixed call-out block centre
 *   anchor?: number[],      leader target (default: marker, else pole)
 *   nudge?: number[],       shift the final block by [dx, dy]
 *   maxDist?: number,       call-out search radius
 *   overflow?: number[],    allowed overflow per side [glyphs, lines] (default [4, 1])
 *   attach?: 'left'|'right'|'top'|'bottom', leader attachment edge
 * }>} [o.overrides]
 * @param {{ids: string[], x: number, yMin?: number, yMax?: number, gap?: number}[]} [o.columns]
 *   stacks of call-outs whose blocks are left-aligned at x, in target-y order, leaders running left.
 */
export function layoutLabels(o) {
  const { width, height, fontSize: fs, overrides = {}, columns = [] } = o;
  // Share of an overflowing block that must be on land (any region); 1 = all of it.
  const LAND = o.land ?? 0.7;
  const onLand = (r) => (LAND >= 1 ? raster.landAll(r) : raster.landFrac(r) >= LAND);
  const OV = o.overflow || [4, 1];
  const markerR = width * 0.01;
  const PAD = 0.3 * fs; // between label blocks
  const GAP = 0.25 * fs; // between a block and its leader
  const MARGIN = 0.4 * fs; // viewBox margin
  const COAST = 0.3 * fs; // call-out clearance from land
  const CLEAR = 0.12 * fs; // block clearance from dots and leaders

  const regs = o.regions.map((r, k) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const ringBB = r.rings.map((ring) => {
      let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (const [x, y] of ring) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; }
      x0 = Math.min(x0, a); y0 = Math.min(y0, b); x1 = Math.max(x1, c); y1 = Math.max(y1, d);
      return { x0: a, y0: b, x1: c, y1: d };
    });
    const ov = overrides[r.id] || {};
    return { ...r, k, ringBB, bb: { x0, y0, x1, y1 }, ov, target: ov.anchor || r.marker || r.pole };
  });
  for (const r of regs) if (r.ov.anchor && !pointInRings(r.ov.anchor[0], r.ov.anchor[1], r.rings)) console.warn(`label: anchor for ${r.id} is not inside it`);
  for (const id of Object.keys(overrides)) if (!regs.some((r) => r.id === id)) throw new Error(`override for unknown region ${id}`);
  const raster = buildRaster(regs, width, height, 2);
  for (const r of regs) r.area = raster.area(r.k);
  const markers = regs.filter((r) => r.marker).map((r) => ({ id: r.id, c: r.marker }));

  const placed = new Map(); // id -> { id, x, y, lines, rect, kind, leader? }
  const leaders = []; // { id, a, b }

  const blockRect = (x, y, lines) => {
    const { w, h } = blockSize(lines, fs);
    return { x0: x - w / 2, y0: y - h / 2, x1: x + w / 2, y1: y + h / 2 };
  };
  const inView = (r) => r.x0 >= MARGIN && r.y0 >= MARGIN && r.x1 <= width - MARGIN && r.y1 <= height - MARGIN;
  const options = (reg) => (reg.ov.lines ? [reg.ov.lines] : wrapOptions(reg.name));

  function rectInRegion(r, reg) {
    if (r.x0 < reg.bb.x0 || r.y0 < reg.bb.y0 || r.x1 > reg.bb.x1 || r.y1 > reg.bb.y1) return false;
    if (!pointInRings((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2, reg.rings)) return false;
    for (let t = 0; t < reg.rings.length; t++) {
      const bb = reg.ringBB[t];
      if (bb.x1 < r.x0 || bb.x0 > r.x1 || bb.y1 < r.y0 || bb.y0 > r.y1) continue;
      const ring = reg.rings[t];
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        if (segRect(ring[j][0], ring[j][1], ring[i][0], ring[i][1], r)) return false;
      }
    }
    return true;
  }
  /** Block clear of other labels, all dots and other leaders. */
  function clearOf(rect, id, { labels = true, lines = true } = {}) {
    if (labels) for (const p of placed.values()) if (p.id !== id && rectsOverlap(grow(rect, PAD), p.rect)) return false;
    const g = grow(rect, CLEAR);
    for (const m of markers) if (rectCircle(g, m.c[0], m.c[1], markerR)) return false;
    if (lines) for (const l of leaders) if (l.id !== id && segRect(l.a[0], l.a[1], l.b[0], l.b[1], g)) return false;
    return true;
  }
  function leaderBlocker(a, b, id) {
    for (const p of placed.values()) if (p.id !== id && segRect(a[0], a[1], b[0], b[1], grow(p.rect, CLEAR))) return 'label ' + p.id;
    for (const l of leaders) if (l.id !== id && segSeg(a, b, l.a, l.b)) return 'leader ' + l.id;
    for (const m of markers) if (m.id !== id && segCircle(a, b, m.c, markerR + CLEAR)) return 'dot ' + m.id;
    return '?';
  }
  function blocker(rect, id) {
    for (const p of placed.values()) if (p.id !== id && rectsOverlap(grow(rect, PAD), p.rect)) return 'label ' + p.id;
    const g = grow(rect, CLEAR);
    for (const m of markers) if (rectCircle(g, m.c[0], m.c[1], markerR)) return 'dot ' + m.id;
    for (const l of leaders) if (l.id !== id && segRect(l.a[0], l.a[1], l.b[0], l.b[1], g)) return 'leader ' + l.id;
    return '?';
  }
  // Land checks for on-region text use the ink box: glyphs fill ~0.75em of the 1.15em line.
  /** On-region blocks must not hide a neighbour's pole (tiny unmarked regions). */
  const coversOtherPole = (rect, reg) =>
    regs.some((o2) => o2 !== reg && !o2.marker && rectCircle(grow(rect, 0.2 * fs), o2.pole[0], o2.pole[1], 0.01));
  const leaderClear = (a, b, id) => {
    for (const p of placed.values()) if (p.id !== id && segRect(a[0], a[1], b[0], b[1], grow(p.rect, CLEAR))) return false;
    for (const l of leaders) if (l.id !== id && segSeg(a, b, l.a, l.b)) return false;
    for (const m of markers) if (m.id !== id && segCircle(a, b, m.c, markerR + CLEAR)) return false;
    return true;
  };
  function makeLeader(rect, reg, attach = reg.ov.attach) {
    const T = reg.target;
    // Attach at the middle of a side edge, or anywhere along the top/bottom edge (kept 0.5em in
    // from the ends) - whichever valid point is closest to the target.
    const cy = (rect.y0 + rect.y1) / 2;
    const tx = clamp(T[0], Math.min(rect.x0 + 0.5 * fs, (rect.x0 + rect.x1) / 2), Math.max(rect.x1 - 0.5 * fs, (rect.x0 + rect.x1) / 2));
    const cands = [];
    const att = attach;
    if (T[0] < rect.x0 - GAP && (!att || att === 'left')) cands.push([rect.x0 - GAP, cy]);
    if (T[0] > rect.x1 + GAP && (!att || att === 'right')) cands.push([rect.x1 + GAP, cy]);
    if (T[1] < rect.y0 - GAP && (!att || att === 'top')) cands.push([tx, rect.y0 - GAP]);
    if (T[1] > rect.y1 + GAP && (!att || att === 'bottom')) cands.push([tx, rect.y1 + GAP]);
    if (!cands.length) return null;
    let a = cands[0];
    for (const c of cands) if (Math.hypot(c[0] - T[0], c[1] - T[1]) < Math.hypot(a[0] - T[0], a[1] - T[1])) a = c;
    // a leader must not run back across its own block
    if (segRect(a[0], a[1], T[0], T[1], grow(rect, -0.5))) return null;
    let b = T;
    const len = Math.hypot(T[0] - a[0], T[1] - a[1]);
    if (reg.marker && !reg.ov.anchor) {
      if (len <= markerR + 0.5) return null;
      b = [T[0] - ((T[0] - a[0]) / len) * markerR, T[1] - ((T[1] - a[1]) / len) * markerR];
    }
    return { a, b, len: Math.hypot(b[0] - a[0], b[1] - a[1]) };
  }
  function place(reg, x, y, lines, kind, leader) {
    if (reg.ov.nudge && kind !== 'column') {
      const [dx, dy] = reg.ov.nudge;
      x += dx; y += dy;
      if (leader) {
        leader = makeLeader(blockRect(x, y, lines), reg);
        if (!leader) throw new Error(`label: nudge leaves the call-out for ${reg.id} without a leader`);
      }
    }
    const p = { id: reg.id, x, y, lines, rect: blockRect(x, y, lines), kind };
    if (leader) {
      p.leader = [leader.a[0], leader.a[1], leader.b[0], leader.b[1]];
      leaders.push({ id: reg.id, a: leader.a, b: leader.b });
    }
    placed.set(reg.id, p);
  }
  /** Slide (x, y) to the middle of the span where test still holds, first along x then y. */
  function centre(x, y, lines, test, maxShift) {
    const ok = (a, b) => test(blockRect(a, b, lines));
    for (let it = 0; it < 2; it++) {
      let lo = x, hi = x;
      while (x - lo < maxShift && ok(lo - 0.5, y)) lo -= 0.5;
      while (hi - x < maxShift && ok(hi + 0.5, y)) hi += 0.5;
      if (ok((lo + hi) / 2, y)) x = (lo + hi) / 2;
      lo = y; hi = y;
      while (y - lo < maxShift && ok(x, lo - 0.5)) lo -= 0.5;
      while (hi - y < maxShift && ok(x, hi + 0.5)) hi += 0.5;
      if (ok(x, (lo + hi) / 2)) y = (lo + hi) / 2;
    }
    return [x, y];
  }

  const gridCache = new Map();
  function innerGrid(reg) {
    if (gridCache.has(reg.id)) return gridCache.get(reg.id);
    const step = fs / 4, pts = [];
    for (let x = reg.bb.x0 + step / 2; x < reg.bb.x1; x += step) for (let y = reg.bb.y0 + step / 2; y < reg.bb.y1; y += step) {
      if (pointInRings(x, y, reg.rings)) pts.push([x, y, Math.hypot(x - reg.pole[0], y - reg.pole[1])]);
    }
    pts.push([reg.pole[0], reg.pole[1], 0]);
    pts.sort((a, b) => a[2] - b[2]);
    gridCache.set(reg.id, pts);
    return pts;
  }

  function findInside(reg) {
    for (const lines of options(reg)) {
      const { w, h } = blockSize(lines, fs);
      if (w > reg.bb.x1 - reg.bb.x0 || h > reg.bb.y1 - reg.bb.y0) continue;
      const test = (r) => inView(r) && rectInRegion(r, reg) && clearOf(r, reg.id);
      for (const [x, y] of innerGrid(reg)) {
        if (test(blockRect(x, y, lines))) {
          const [cx, cy] = centre(x, y, lines, test, 4 * fs);
          return { x: cx, y: cy, lines };
        }
      }
    }
    return null;
  }

  function findOverflow(reg, ignoreOthers) {
    let best = null;
    const opts = options(reg);
    for (const lines of opts) {
      const { w, h } = blockSize(lines, fs);
      const [og, ol] = reg.ov.overflow || OV;
      const ix = Math.min(og * GLYPH * fs, w / 2), iy = Math.min(ol * LINE_H * fs, h / 2);
      const dbg = process.env.LABEL_DEBUG === reg.id ? { view: 0, inset: 0, land: 0, clear: 0, pole: 0 } : null;
      for (const [x, y, dist] of innerGrid(reg)) {
        const rect = blockRect(x, y, lines);
        if (!inView(rect)) { if (dbg) dbg.view++; continue; }
        if (!rectInRegion({ x0: rect.x0 + ix, y0: rect.y0 + iy, x1: rect.x1 - ix, y1: rect.y1 - iy }, reg)) { if (dbg) dbg.inset++; continue; }
        if (!onLand(grow(rect, -0.05 * fs, -0.2 * fs))) { if (dbg) dbg.land++; continue; }
        if (!clearOf(rect, reg.id, ignoreOthers ? { labels: false, lines: false } : undefined)) { if (dbg) { dbg.clear++; const b = blocker(rect, reg.id); dbg[b] = (dbg[b] || 0) + 1; } continue; }
        if (coversOtherPole(rect, reg)) { if (dbg) dbg.pole++; continue; }
        const score = raster.outsideFrac(rect, reg.k) * 3 + dist / (fs * 20) + 0.25 * (lines.length - 1);
        if (!best || score < best.score) best = { x, y, lines, score };
        if (ignoreOthers) return best;
      }
      if (dbg) console.log(reg.id, lines, ignoreOthers, dbg);
    }
    return best;
  }

  function findCallout(reg) {
    const T = reg.target;
    const side = reg.ov.side;
    const sideOk = (r) =>
      !side ||
      (side === 'left' && r.x1 < T[0]) || (side === 'right' && r.x0 > T[0]) ||
      (side === 'above' && r.y1 < T[1]) || (side === 'below' && r.y0 > T[1]);
    const test = (r) => {
      if (!inView(r) || !sideOk(r) || raster.landAny(grow(r, COAST)) || !clearOf(r, reg.id)) return null;
      const l = makeLeader(r, reg);
      return l && leaderClear(l.a, l.b, reg.id) ? l : null;
    };
    if (reg.ov.at) {
      for (const lines of options(reg)) {
        const l = test(blockRect(reg.ov.at[0], reg.ov.at[1], lines));
        if (l) return { x: reg.ov.at[0], y: reg.ov.at[1], lines, leader: l };
      }
      const r = blockRect(reg.ov.at[0], reg.ov.at[1], options(reg)[0]);
      const l = makeLeader(r, reg);
      const why = [!inView(r) && 'view', !sideOk(r) && 'side', raster.landAny(grow(r, COAST)) && 'land', !clearOf(r, reg.id) && blocker(r, reg.id), !l && 'no leader', l && !leaderClear(l.a, l.b, reg.id) && 'leader ' + leaderBlocker(l.a, l.b, reg.id)].filter(Boolean);
      console.warn(`label: fixed call-out position for ${reg.id} is invalid (${why.join(', ')}); searching`);
    }
    const R = reg.ov.maxDist || 0.35 * width;
    const step = fs / 3;
    let best = null;
    options(reg).forEach((lines, li) => {
      const { w, h } = blockSize(lines, fs);
      for (let x = Math.max(MARGIN + w / 2, T[0] - R); x <= Math.min(width - MARGIN - w / 2, T[0] + R); x += step) {
        for (let y = Math.max(MARGIN + h / 2, T[1] - R); y <= Math.min(height - MARGIN - h / 2, T[1] + R); y += step) {
          const r = blockRect(x, y, lines);
          const l = test(r);
          if (!l || l.len < 0.6 * fs) continue; // a visible stub, so the call-out reads as deliberate
          const score = l.len + li * 0.8 * fs;
          if (!best || score < best.score) best = { x, y, lines, leader: l, score };
        }
      }
    });
    return best;
  }

  function placeColumn(col) {
    const gap = col.gap ?? PAD;
    const items = col.ids.map((id) => {
      const reg = regs.find((r) => r.id === id);
      if (!reg) throw new Error(`column: unknown region ${id}`);
      const lines = options(reg)[0];
      return { reg, lines, ...blockSize(lines, fs), want: reg.target[1] + (reg.ov.nudge ? reg.ov.nudge[1] : 0) };
    }).sort((a, b) => a.want - b.want);
    // Try every order (columns are small) and keep the one with no conflicts and the shortest leaders.
    const perms = (arr) => (arr.length <= 1 ? [arr] : arr.flatMap((v, i) => perms([...arr.slice(0, i), ...arr.slice(i + 1)]).map((p) => [v, ...p])));
    let best = null;
    for (const order of col.fixed || items.length > 8 ? [items] : perms(items)) {
      stack(order);
      const geo = order.map((it) => {
        const rect = blockRect(col.x + it.w / 2, it.y, it.lines);
        return { it, rect, l: makeLeader(rect, it.reg, it.reg.ov.attach || col.attach || 'left') };
      });
      let bad = 0, len = 0;
      for (const g of geo) {
        if (!inView(g.rect) || raster.landAny(grow(g.rect, COAST)) || !clearOf(g.rect, g.it.reg.id)) bad++;
        if (!g.l) { bad++; continue; }
        len += g.l.len;
        if (!leaderClear(g.l.a, g.l.b, g.it.reg.id)) bad++;
        for (const h of geo) {
          if (h === g) continue;
          if (segRect(g.l.a[0], g.l.a[1], g.l.b[0], g.l.b[1], grow(h.rect, CLEAR))) bad++;
          if (h.l && segSeg(g.l.a, g.l.b, h.l.a, h.l.b)) bad++;
        }
      }
      const score = bad * 1e4 + len;
      if (!best || score < best.score) best = { score, order: [...order], ys: order.map((it) => it.y) };
    }
    best.order.forEach((it, i) => { it.y = best.ys[i]; });
    items.splice(0, items.length, ...best.order);

    function stack(order) {
    // 1-D cluster relaxation: blocks keep their order, sit as close to their targets as possible.
    let clusters = order.map((it) => ({ items: [it] }));
    const layoutCluster = (c) => {
      let off = 0;
      const offs = c.items.map((it) => { const o2 = off + it.h / 2; off += it.h + gap; return o2; });
      const total = off - gap;
      const mean = c.items.reduce((s, it, i) => s + it.want - offs[i], 0) / c.items.length;
      c.top = clamp(mean, col.yMin ?? MARGIN, (col.yMax ?? height - MARGIN) - total);
      c.bottom = c.top + total;
      c.items.forEach((it, i) => { it.y = c.top + offs[i]; });
    };
    clusters.forEach(layoutCluster);
    for (let merged = true; merged;) {
      merged = false;
      for (let i = 0; i + 1 < clusters.length; i++) {
        if (clusters[i].bottom + gap > clusters[i + 1].top) {
          clusters.splice(i, 2, { items: [...clusters[i].items, ...clusters[i + 1].items] });
          layoutCluster(clusters[i]);
          merged = true;
          break;
        }
      }
    }
    }
    for (const it of items) {
      const x = col.x + it.w / 2;
      const rect = blockRect(x, it.y, it.lines);
      const l = makeLeader(rect, it.reg, it.reg.ov.attach || col.attach || 'left');
      const bad = [];
      if (!inView(rect)) bad.push('outside viewBox');
      if (raster.landAny(grow(rect, COAST))) bad.push('on land');
      if (!clearOf(rect, it.reg.id)) bad.push('overlaps');
      if (!l) bad.push('no leader');
      else if (!leaderClear(l.a, l.b, it.reg.id)) bad.push('leader blocked');
      if (bad.length) bad.push(blocker(rect, it.reg.id), l ? leaderBlocker(l.a, l.b, it.reg.id) : '');
      if (bad.length) console.warn(`label: column block for ${it.reg.id}: ${bad.join(', ')}`);
      place(it.reg, x, it.y, it.lines, 'column', l);
    }
  }

  // 1. inside
  const inColumn = new Set(columns.flatMap((c) => c.ids));
  const byAreaDesc = [...regs].sort((a, b) => b.area - a.area);
  const pending = [];
  for (const reg of byAreaDesc) {
    if (reg.ov.callout || inColumn.has(reg.id)) continue;
    const f = findInside(reg);
    if (f) place(reg, f.x, f.y, f.lines, f.lines.length === 1 ? 'inside' : 'wrapped');
    else pending.push(reg);
  }
  // 2. precheck
  const callouts = [], overflow = [];
  for (const reg of pending) (findOverflow(reg, true) ? overflow : callouts).push(reg);
  for (const reg of regs) if (reg.ov.callout && !inColumn.has(reg.id)) callouts.push(reg);
  // 3. columns
  for (const col of columns) placeColumn(col);
  // 4. call-outs (smallest first)
  const doCallout = (reg) => {
    const f = findCallout(reg);
    if (!f) {
      console.warn(`label: no call-out position for ${reg.id}`);
      return place(reg, reg.target[0], reg.target[1], options(reg)[0], 'failed');
    }
    place(reg, f.x, f.y, f.lines, 'callout', f.leader);
  };
  callouts.sort((a, b) => a.area - b.area).forEach(doCallout);
  // 5. overflow (smallest first), 6. call-outs for failures
  for (const reg of overflow.sort((a, b) => a.area - b.area)) {
    const f = findOverflow(reg, false);
    if (f) {
      const test = (r) => {
        const [og, ol] = reg.ov.overflow || OV;
        const ix = Math.min(og * GLYPH * fs, (r.x1 - r.x0) / 2), iy = Math.min(ol * LINE_H * fs, (r.y1 - r.y0) / 2);
        return inView(r) && rectInRegion({ x0: r.x0 + ix, y0: r.y0 + iy, x1: r.x1 - ix, y1: r.y1 - iy }, reg) &&
          onLand(grow(r, -0.05 * fs, -0.2 * fs)) && clearOf(r, reg.id) && !coversOtherPole(r, reg);
      };
      const [cx, cy] = centre(f.x, f.y, f.lines, test, 0.5 * fs);
      place(reg, cx, cy, f.lines, 'overflow');
    } else doCallout(reg);
  }

  return regs.map((reg) => {
    const p = placed.get(reg.id);
    const label = { x: round1(p.x), y: round1(p.y), lines: p.lines };
    if (p.leader) label.leader = p.leader.map(round1);
    return { id: reg.id, kind: p.kind, label };
  });
}

// ---- validation ---------------------------------------------------------------------------------
/** Throws on any contract violation; returns a list of soft warnings. */
export function validateLabels({ width, height, fontSize: fs, regions }) {
  const errors = [], warnings = [];
  const markerR = width * 0.01;
  const rects = regions.map((r) => {
    const { x, y, lines, leader } = r.label;
    if (!Array.isArray(lines) || lines.length < 1 || lines.length > 3 || lines.some((l) => typeof l !== 'string' || !l.trim() || l !== l.trim())) {
      errors.push(`${r.id}: bad lines ${JSON.stringify(lines)}`);
    } else if (lines.join(' ') !== r.name) errors.push(`${r.id}: lines ${JSON.stringify(lines)} do not spell "${r.name}"`);
    for (const v of [x, y, ...(leader || [])]) if (!Number.isFinite(v)) errors.push(`${r.id}: non-finite number`);
    const { w, h } = blockSize(lines, fs);
    const rect = { x0: x - w / 2, y0: y - h / 2, x1: x + w / 2, y1: y + h / 2 };
    if (rect.x0 < 0 || rect.y0 < 0 || rect.x1 > width || rect.y1 > height) errors.push(`${r.id}: block outside viewBox`);
    return rect;
  });
  for (let i = 0; i < regions.length; i++) {
    for (let j = i + 1; j < regions.length; j++) {
      if (rectsOverlap(rects[i], rects[j])) errors.push(`label blocks overlap: ${regions[i].id} / ${regions[j].id}`);
      else if (rectsOverlap(grow(rects[i], 0.25 * fs), rects[j])) warnings.push(`tight: ${regions[i].id} / ${regions[j].id}`);
    }
    for (let j = 0; j < regions.length; j++) {
      if (i === j) continue;
      const m = regions[j].marker;
      if (m && rectCircle(rects[i], m[0], m[1], markerR)) errors.push(`${regions[i].id} label covers ${regions[j].id} dot`);
      const l = regions[j].label.leader;
      if (l && segRect(l[0], l[1], l[2], l[3], rects[i])) errors.push(`${regions[i].id} label crossed by ${regions[j].id} leader`);
      const l2 = regions[i].label.leader;
      if (l && l2 && j > i && segSeg([l[0], l[1]], [l[2], l[3]], [l2[0], l2[1]], [l2[2], l2[3]])) errors.push(`leaders cross: ${regions[i].id} / ${regions[j].id}`);
    }
  }
  if (errors.length) throw new Error(`label layout invalid:\n  ${errors.join('\n  ')}`);
  return warnings;
}

/** TypeScript literal for a RegionLabel. */
export function labelLiteral({ x, y, lines, leader }) {
  const q = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  return `{ x: ${x}, y: ${y}, lines: [${lines.map(q).join(', ')}]${leader ? `, leader: [${leader.join(', ')}]` : ''} }`;
}

/** A static SVG that mimics the game's end state, for eyeballing the layout. */
export function previewSvg({ width, height, fontSize: fs, regions, pxWidth = 1600, grid = 0 }) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const px = width / pxWidth;
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" fill="#323437"/>`];
  for (const r of regions) out.push(`<path d="${r.d}" fill="#e2b714" stroke="#323437" stroke-width="${(0.8 * px).toFixed(2)}" stroke-linejoin="round"/>`);
  for (const r of regions) {
    const l = r.label.leader;
    if (l) out.push(`<line x1="${l[0]}" y1="${l[1]}" x2="${l[2]}" y2="${l[3]}" stroke="#646669" stroke-width="${px.toFixed(2)}"/>`);
  }
  for (const r of regions) {
    if (r.marker) out.push(`<circle cx="${r.marker[0]}" cy="${r.marker[1]}" r="${width * 0.01}" fill="#e2b714" stroke="#323437" stroke-width="${px.toFixed(2)}"/>`);
  }
  if (grid) {
    out.push(`<g stroke="#5ad" stroke-width="${(0.5 * px).toFixed(2)}" opacity=".8" font-size="${fs * 0.22}" fill="#5ad">`);
    for (let x = 0; x <= width; x += grid) out.push(`<line x1="${x}" y1="0" x2="${x}" y2="${height}"/>`);
    for (let y = 0; y <= height; y += grid) out.push(`<line x1="0" y1="${y}" x2="${width}" y2="${y}"/>`);
    for (let x = 0; x <= width; x += 2 * grid) for (let y = 0; y <= height; y += 2 * grid) out.push(`<text x="${x + 1}" y="${y - 1}" stroke="none">${x},${y}</text>`);
    out.push('</g>');
  }
  out.push(`<g font-family="ui-monospace, 'Cascadia Mono', Consolas, monospace" font-size="${fs}" text-anchor="middle" dominant-baseline="central">`);
  for (const r of regions) {
    const { x, y, lines, leader } = r.label;
    const fill = leader ? '#d1d0c5' : '#323437';
    lines.forEach((s, i) => {
      const ly = y + (i - (lines.length - 1) / 2) * LINE_H * fs;
      out.push(`<text x="${x}" y="${round1(ly)}" fill="${fill}">${esc(s)}</text>`);
    });
  }
  out.push('</g></svg>');
  return out.join('\n');
}
