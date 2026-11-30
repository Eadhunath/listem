// Build src/data/india-states.ts from DataMeet's India state boundaries.
//
// SOURCE
//   DataMeet "maps" repository, States/Admin2.* (shapefile, 36 features, attribute ST_NM)
//   https://github.com/datameet/maps/tree/master/States
//   Raw files:  https://raw.githubusercontent.com/datameet/maps/master/States/Admin2.{shp,shx,dbf,prj,cpg}
//   Updated Jan 2020 to the current 28 states + 8 UTs (Telangana, J&K and Ladakh UTs, merged
//   Dadra and Nagar Haveli and Daman and Diu); J&K / Ladakh redrawn "as per latest SOI map" (Aug 2021).
//   Boundaries follow the Survey of India depiction (full J&K + Ladakh incl. PoK, Gilgit-Baltistan
//   and Aksai Chin; Arunachal Pradesh fully included).
//
// LICENCE
//   CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), per the "Data License" section of the
//   repository README ("Unless explicitly stated, all datasets in this repository is shared under CC BY 4.0").
//   (The repository's LICENSE file is MIT; the README states CC BY 4.0 for the datasets.)
//
// REQUIRED ATTRIBUTION
//   "India state boundaries by DataMeet India community (https://github.com/datameet/maps), CC BY 4.0"
//
// Usage: node scripts/build-india.mjs   (npm run data:india)
// The raw shapefile is treated as untrusted data and only parsed (by mapshaper), never executed.

import { existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import mapshaper from 'mapshaper';
import * as topojson from 'topojson-client';
import { layoutLabels, validateLabels, labelLiteral, previewSvg, polylabel } from './lib/labels.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RAW_DIR = join(ROOT, 'scripts', 'raw', 'india');
const OUT = join(ROOT, 'src', 'data', 'india-states.ts');
const PREVIEW = process.env.INDIA_PREVIEW; // optional path for a label-layout preview SVG
const BASE_URL = 'https://raw.githubusercontent.com/datameet/maps/master/States/';
const RAW_FILES = ['Admin2.shp', 'Admin2.shx', 'Admin2.dbf', 'Admin2.prj'];

const missing = RAW_FILES.filter((f) => !existsSync(join(RAW_DIR, f)));
if (missing.length) {
  console.error(`Missing raw data in ${RAW_DIR}: ${missing.join(', ')}`);
  console.error('Download them (e.g. with curl) from:');
  for (const f of [...RAW_FILES, 'Admin2.cpg']) console.error(`  ${BASE_URL}${f}`);
  process.exit(1);
}

// ---- tunables -------------------------------------------------------------------------------
const WIDTH = 1000;
const MARGIN = 10;
const DECIMALS = 1; // output coordinate precision
const SIMPLIFY_INTERVAL = 3000; // metres (projected) – Visvalingam interval
const MIN_RING_KM2 = 25; // drop unshared rings smaller than this...
const MIN_RING_KM2_SMALL = { lakshadweep: 0.4, 'andaman-and-nicobar-islands': 3, puducherry: 1, 'dadra-and-nagar-haveli-and-daman-and-diu': 1 };

const MARKER_KM2 = 5000;

// ---- map labels (scripts/lib/labels.mjs) --------------------------------------------------------
// Extra viewBox width for call-outs. India is height-bound on laptops, so this sea costs nothing there.
const EXTRA_LEFT = 60;
const EXTRA_RIGHT = 50;
const LABEL_SIZE = 20; // font-size, viewBox units
const LABEL_OVERRIDES = {
  // Small or thin states stay call-outs: spilling them over their neighbours reads badly (owner, 11-29).
  kerala: { side: 'left', callout: true },
  nagaland: { callout: true },
  manipur: { callout: true },
  tripura: { callout: true, at: [850, 552] },
  mizoram: { callout: true },
  'andaman-and-nicobar-islands': { lines: ['Andaman and', 'Nicobar', 'Islands'] },
  'dadra-and-nagar-haveli-and-daman-and-diu': { lines: ['Dadra and', 'Nagar Haveli and', 'Daman and Diu'] },
};
const LABEL_COLUMNS = []; // marker when the region's largest part is smaller than this
// Lambert conformal conic centred on India.
const PROJ = '+proj=lcc +lat_1=12 +lat_2=32 +lat_0=22 +lon_0=82 +datum=WGS84 +units=m';

// ---- names ----------------------------------------------------------------------------------
// source ST_NM -> [display name, group, aliases]
const META = {
  'Andhra Pradesh': ['Andhra Pradesh', 'state', ['AP', 'Andhra']],
  'Arunachal Pradesh': ['Arunachal Pradesh', 'state', ['Arunachal', 'NEFA']],
  Assam: ['Assam', 'state', ['Asom']],
  Bihar: ['Bihar', 'state', []],
  Chhattisgarh: ['Chhattisgarh', 'state', ['Chattisgarh', 'CG']],
  Goa: ['Goa', 'state', []],
  Gujarat: ['Gujarat', 'state', []],
  Haryana: ['Haryana', 'state', []],
  'Himachal Pradesh': ['Himachal Pradesh', 'state', ['HP', 'Himachal']],
  Jharkhand: ['Jharkhand', 'state', []],
  Karnataka: ['Karnataka', 'state', ['Mysore', 'Mysore State']],
  Kerala: ['Kerala', 'state', []], // no "Keralam": a longer alias would stop "kerala" auto-accepting
  'Madhya Pradesh': ['Madhya Pradesh', 'state', ['MP']],
  Maharashtra: ['Maharashtra', 'state', []],
  Manipur: ['Manipur', 'state', []],
  Meghalaya: ['Meghalaya', 'state', []],
  Mizoram: ['Mizoram', 'state', []],
  Nagaland: ['Nagaland', 'state', []],
  Odisha: ['Odisha', 'state', ['Orissa']],
  Punjab: ['Punjab', 'state', []],
  Rajasthan: ['Rajasthan', 'state', []],
  Sikkim: ['Sikkim', 'state', []],
  'Tamil Nadu': ['Tamil Nadu', 'state', ['TN', 'Tamilnadu', 'Madras State']],
  Telangana: ['Telangana', 'state', ['Telengana']],
  Tripura: ['Tripura', 'state', []],
  'Uttar Pradesh': ['Uttar Pradesh', 'state', ['UP']],
  Uttarakhand: ['Uttarakhand', 'state', ['Uttaranchal']],
  'West Bengal': ['West Bengal', 'state', ['WB', 'Bengal', 'Paschimbanga']],
  'Andaman & Nicobar': [
    'Andaman and Nicobar Islands',
    'territory',
    ['Andaman and Nicobar', 'Andaman & Nicobar', 'Andaman & Nicobar Islands', 'Andaman', 'Andamans', 'A&N', 'Nicobar'],
  ],
  Chandigarh: ['Chandigarh', 'territory', []],
  'Dadra and Nagar Haveli and Daman and Diu': [
    'Dadra and Nagar Haveli and Daman and Diu',
    'territory',
    ['Dadra and Nagar Haveli', 'Daman and Diu', 'DNHDD', 'Dadra Nagar Haveli Daman Diu', 'Daman', 'Dadra', 'DNH', 'Diu'],
  ],
  Delhi: ['Delhi', 'territory', ['New Delhi', 'NCT of Delhi', 'NCT', 'National Capital Territory of Delhi']],
  'Jammu & Kashmir': ['Jammu and Kashmir', 'territory', ['J&K', 'JK', 'Kashmir', 'Jammu & Kashmir', 'Jammu', 'Jammu Kashmir']],
  Ladakh: ['Ladakh', 'territory', []],
  Lakshadweep: ['Lakshadweep', 'territory', ['Laccadives', 'Laccadive Islands']],
  Puducherry: ['Puducherry', 'territory', ['Pondicherry', 'Pondy']],
};

const slug = (s) => s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ---- read, project, simplify on shared topology ---------------------------------------------
const shp = join(RAW_DIR, 'Admin2.shp').replace(/\\/g, '/');
const out = await mapshaper.applyCommands(
  `-i "${shp}" -explode -proj ${PROJ} -simplify interval=${SIMPLIFY_INTERVAL} keep-shapes -dissolve ST_NM -o format=topojson no-quantization out.json`,
);
const topo = JSON.parse(out['out.json']);
const layer = Object.values(topo.objects)[0];
const arcs = topo.arcs; // absolute projected metres (no quantization)

// Arc usage counts (shared arcs must never be dropped).
const arcUse = new Map();
const ringsOf = (g) => (g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : []);
for (const g of layer.geometries) for (const poly of ringsOf(g)) for (const ring of poly) for (const a of ring) {
  const i = a < 0 ? ~a : a;
  arcUse.set(i, (arcUse.get(i) || 0) + 1);
}

function ringCoords(ring) {
  const pts = [];
  for (const a of ring) {
    const arc = a < 0 ? arcs[~a].slice().reverse() : arcs[a];
    for (let k = pts.length ? 1 : 0; k < arc.length; k++) pts.push(arc[k]);
  }
  return pts;
}
function area(pts) {
  let s = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % n];
    s += x0 * y1 - x1 * y0;
  }
  return s / 2;
}
function centroid(pts) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % n];
    const f = x0 * y1 - x1 * y0;
    a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
  }
  return [cx / (3 * a), cy / (3 * a), Math.abs(a / 2)];
}

// Build filtered per-region geometry (MultiPolygon of arc rings).
const regionsRaw = layer.geometries.map((g) => {
  const src = g.properties.ST_NM;
  const meta = META[src];
  if (!meta) throw new Error(`Unexpected source name: ${src}`);
  const [name, group, aliases] = meta;
  const id = slug(name);
  const minKm2 = MIN_RING_KM2_SMALL[id] ?? MIN_RING_KM2;
  const polys = [];
  let largest = null;
  const allParts = [];
  for (const poly of ringsOf(g)) {
    const kept = [];
    poly.forEach((ring, ri) => {
      const shared = ring.some((a) => arcUse.get(a < 0 ? ~a : a) > 1);
      const a = Math.abs(area(ringCoords(ring))) / 1e6;
      if (!shared && a < minKm2) {
        if (ri === 0) kept.length = 0; // dropping the exterior drops the whole polygon
        return;
      }
      if (ri !== 0 && kept.length === 0) return; // hole of a dropped polygon
      kept.push(ring);
    });
    if (!kept.length) continue;
    polys.push(kept);
    const c = centroid(ringCoords(kept[0]));
    allParts.push(c);
    if (!largest || c[2] > largest[2]) largest = c;
  }
  return { src, id, name, group, aliases, polys, largest, allParts };
});

// ---- fit to viewBox ---------------------------------------------------------------------------
let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
for (const r of regionsRaw) for (const poly of r.polys) for (const [x, y] of ringCoords(poly[0])) {
  if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
}
const k = (WIDTH - 2 * MARGIN) / (x1 - x0);
const HEIGHT = Math.ceil((y1 - y0) * k + 2 * MARGIN);
const VIEW_W = WIDTH + EXTRA_LEFT + EXTRA_RIGHT;
const P = 10 ** DECIMALS;
const tx = ([x, y]) => [Math.round((MARGIN + EXTRA_LEFT + (x - x0) * k) * P), Math.round((MARGIN + (y1 - y) * k) * P)]; // ints ×P

const num = (v) => {
  let s = (v / P).toFixed(DECIMALS).replace(/\.?0+$/, '');
  if (s === '-0') s = '0';
  return s.replace(/^(-?)0\./, '$1.');
};
// join numbers with minimal separators
function joinNums(nums) {
  let s = '';
  for (const n of nums) {
    const t = num(n);
    if (s && t[0] !== '-' && !(t[0] === '.' && /\.\d*$/.test(s))) s += ' ';
    s += t;
  }
  return s;
}
function encodeRing(pts) {
  const q = [];
  for (const p of pts) {
    const t = tx(p);
    const last = q[q.length - 1];
    if (!last || last[0] !== t[0] || last[1] !== t[1]) q.push(t);
  }
  if (q.length > 1 && q[0][0] === q[q.length - 1][0] && q[0][1] === q[q.length - 1][1]) q.pop();
  if (q.length < 3) return '';
  const nums = [];
  for (let i = 1; i < q.length; i++) nums.push(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]);
  return `M${joinNums(q[0])}l${joinNums(nums)}z`;
}
const encodePolys = (polys, toCoords) => polys.map((poly) => poly.map((r) => encodeRing(toCoords(r))).join('')).join('');

const round1 = (v) => Math.round(v * 10) / 10;
/** A ring as rounded viewBox-unit points, exactly as encodeRing writes it. */
const ringUnits = (ring) => ringCoords(ring).map((p) => tx(p)).map(([x, y]) => [x / P, y / P]);

// ---- regions ----------------------------------------------------------------------------------
const regions = regionsRaw.map((r) => {
  const d = encodePolys(r.polys, ringCoords);
  // largest projected polygon (exterior + holes)
  let bestPoly = null, bestArea = -1;
  const allRings = [];
  for (const poly of r.polys) {
    const rs = poly.map(ringUnits).filter((ring) => ring.length >= 3);
    allRings.push(...rs);
    if (!rs.length) continue;
    const a = Math.abs(area(rs[0]));
    if (a > bestArea) { bestArea = a; bestPoly = rs; }
  }
  const region = { id: r.id, name: r.name, aliases: r.aliases, group: r.group, label: null, d };
  if (r.largest[2] / 1e6 < MARKER_KM2) {
    // Main part = cluster of parts (single-linkage, centroids within CLUSTER_M) with the largest
    // total area; marker at its area-weighted centroid. This puts Puducherry's marker on the
    // (fragmented) Puducherry district rather than Karaikal, and A&N's on the Andaman group.
    // Lakshadweep is a scattered archipelago: use the centroid of all islands.
    const CLUSTER_M = r.id === 'lakshadweep' ? Infinity : 15000;
    const parts = r.allParts;
    const label = parts.map((_, i) => i);
    const find = (i) => (label[i] === i ? i : (label[i] = find(label[i])));
    for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
      if (Math.hypot(parts[i][0] - parts[j][0], parts[i][1] - parts[j][1]) < CLUSTER_M) label[find(i)] = find(j);
    }
    const sums = new Map();
    parts.forEach(([x, y, a], i) => {
      const s = sums.get(find(i)) || { A: 0, x: 0, y: 0 };
      s.A += a; s.x += x * a; s.y += y * a;
      sums.set(find(i), s);
    });
    const best = [...sums.values()].sort((a, b) => b.A - a.A)[0];
    const c = [best.x / best.A, best.y / best.A];
    const [mx, my] = tx(c);
    region.marker = [mx / P, my / P];
  }
  Object.defineProperty(region, 'geo', { value: { rings: allRings, pole: polylabel(bestPoly) }, enumerable: false });
  return region;
});
regions.sort((a, b) => (a.group === b.group ? a.name.localeCompare(b.name) : a.group === 'state' ? -1 : 1));

// ---- outline (dissolve all regions on the shared topology) -----------------------------------
const merged = topojson.merge(
  topo,
  regionsRaw.map((r) => ({ type: 'MultiPolygon', arcs: r.polys })),
);
const outline = encodePolys(merged.coordinates, (c) => c.slice(0, -1));

// ---- sanity checks ----------------------------------------------------------------------------
const EXPECTED_STATES = ['Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat',
  'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur',
  'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura',
  'Uttar Pradesh', 'Uttarakhand', 'West Bengal'];
const EXPECTED_UTS = ['Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi',
  'Jammu and Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry'];
const got = (g) => regions.filter((r) => r.group === g).map((r) => r.name).sort().join('|');
if (regions.length !== 36) throw new Error(`expected 36 regions, got ${regions.length}`);
if (got('state') !== EXPECTED_STATES.slice().sort().join('|')) throw new Error(`state list mismatch: ${got('state')}`);
if (got('territory') !== EXPECTED_UTS.slice().sort().join('|')) throw new Error(`UT list mismatch: ${got('territory')}`);
for (const r of regions) {
  if (!r.d || /NaN|Infinity/.test(r.d)) throw new Error(`bad path for ${r.id}`);
  if (new Set(r.aliases.map((a) => a.toLowerCase())).size !== r.aliases.length) throw new Error(`dup alias ${r.id}`);
}
// aliases must not collide with any other region's name/alias
const owner = new Map();
for (const r of regions) for (const n of [r.name, ...r.aliases]) {
  const key = n.toLowerCase().replace(/[^a-z0-9&]/g, '');
  if (owner.has(key) && owner.get(key) !== r.id) throw new Error(`alias collision "${n}": ${owner.get(key)} / ${r.id}`);
  owner.set(key, r.id);
}
// ---- labels -----------------------------------------------------------------------------------
const viewBox = `0 0 ${VIEW_W} ${HEIGHT}`;
const layout = layoutLabels({
  width: VIEW_W,
  height: HEIGHT,
  fontSize: LABEL_SIZE,
  regions: regions.map((r) => ({ id: r.id, name: r.name, rings: r.geo.rings, pole: r.geo.pole, marker: r.marker })),
  overrides: LABEL_OVERRIDES,
  columns: LABEL_COLUMNS,
});
const kinds = new Map();
regions.forEach((r, i) => { r.label = layout[i].label; kinds.set(r.id, layout[i].kind); });
if (process.env.LABEL_POLES) for (const r of regions) console.log(r.id, r.geo.pole.map(round1).join(','), r.marker || '');
if (PREVIEW) {
  writeFileSync(PREVIEW, previewSvg({ width: VIEW_W, height: HEIGHT, fontSize: LABEL_SIZE, regions, grid: +(process.env.PREVIEW_GRID || 0) }));
  console.log(`preview ${PREVIEW}`);
}
if ([...kinds.values()].includes('failed')) throw new Error('label layout failed for some regions (see warnings)');
for (const w of validateLabels({ width: VIEW_W, height: HEIGHT, fontSize: LABEL_SIZE, regions })) console.warn(`label warning: ${w}`);

// ---- emit ---------------------------------------------------------------------------------------
const q = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const lines = regions.map((r) => {
  const parts = [`id: ${q(r.id)}`, `name: ${q(r.name)}`, `aliases: [${r.aliases.map(q).join(', ')}]`, `group: ${q(r.group)}`,
    `label: ${labelLiteral(r.label)}`, `d: ${q(r.d)}`];
  if (r.marker) parts.push(`marker: [${r.marker.join(', ')}]`);
  return `    { ${parts.join(', ')} },`;
});
const ts = `// GENERATED by scripts/build-india.mjs — do not edit by hand.
// Source: DataMeet India community, "maps" repository, States/Admin2 (Survey of India depiction;
//   28 states + 8 UTs as of 2020, J&K/Ladakh per SOI 2021): https://github.com/datameet/maps
// Licence: CC BY 4.0 — https://creativecommons.org/licenses/by/4.0/
// Attribution: "India state boundaries by DataMeet India community (https://github.com/datameet/maps), CC BY 4.0"
// Modified: projected (Lambert conformal conic), simplified, coordinates rounded.
import type { Quiz } from '../types';

const quiz: Quiz = {
  id: 'india/states',
  place: 'india',
  list: 'states',
  title: 'India',
  viewBox: ${q(viewBox)},
  labelSize: ${LABEL_SIZE},
  outline: ${q(outline)},
  regions: [
${lines.join('\n')}
  ],
};
export default quiz;
`;
if (/NaN|Infinity/.test(ts)) throw new Error('NaN/Infinity in output');
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, ts);

const { gzipSync } = await import('node:zlib');
console.log(`wrote ${OUT}`);
console.log(`viewBox ${viewBox}; ${regions.length} regions (${regions.filter((r) => r.group === 'state').length} states, ${regions.filter((r) => r.group === 'territory').length} UTs)`);
console.log(`size ${Buffer.byteLength(ts)} B raw, ${gzipSync(ts).length} B gzip`);
console.log(`markers: ${regions.filter((r) => r.marker).map((r) => r.id).join(', ')}`);
for (const kind of ['inside', 'wrapped', 'overflow', 'callout', 'column', 'failed']) {
  const ids = regions.filter((r) => kinds.get(r.id) === kind).map((r) => r.id);
  if (ids.length) console.log(`labels ${kind}: ${ids.length}${kind !== 'inside' && kind !== 'wrapped' ? ` (${ids.join(', ')})` : ''}`);
}
