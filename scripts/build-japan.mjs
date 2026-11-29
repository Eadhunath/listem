// Build src/data/japan-prefectures.ts from Natural Earth's admin-1 states and provinces.
//
// SOURCE
//   Natural Earth 1:10m Cultural Vectors, "Admin 1 – States, Provinces" (v5.x), filtered to
//   adm0_a3 = JPN (47 prefectures, keyed by iso_3166_2 JP-01 .. JP-47).
//   https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-1-states-provinces/
//   Raw files:  https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/10m_cultural/ne_10m_admin_1_states_provinces.{shp,shx,dbf,prj,cpg}
//
// LICENCE
//   Public domain (https://www.naturalearthdata.com/about/terms-of-use/). No attribution required;
//   credited in the footer anyway.
//
// MAP
//   Lambert conformal conic centred on Japan. The Nansei islands south of 29°N (all of Okinawa,
//   plus Kagoshima's Amami islands) are moved together, as projected geometry, into an inset in
//   the empty Sea of Japan north-west of Honshu (INSET below); the outline is merged after the
//   move, so it matches. Natural Earth files the Amami islands under Okinawa; they are put back
//   in Kagoshima. Tiny islands are dropped; major ones (Sado, Awaji, Tsushima, Oki, Amami,
//   Okinawa, Miyako, Yaeyama...) are kept.
//
// Usage: node scripts/build-japan.mjs   (npm run data:japan)
// The raw shapefile is treated as untrusted data and only parsed (by mapshaper), never executed.

import { existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import mapshaper from 'mapshaper';
import * as topojson from 'topojson-client';
import { layoutLabels, validateLabels, labelLiteral, previewSvg, polylabel } from './lib/labels.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RAW_DIR = join(ROOT, 'scripts', 'raw', 'japan');
const OUT = join(ROOT, 'src', 'data', 'japan-prefectures.ts');
const PREVIEW = process.env.JAPAN_PREVIEW; // optional path for a label-layout preview SVG
const BASE = 'ne_10m_admin_1_states_provinces';
const BASE_URL = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/10m_cultural/';
const RAW_FILES = [`${BASE}.shp`, `${BASE}.shx`, `${BASE}.dbf`, `${BASE}.prj`];

const missing = RAW_FILES.filter((f) => !existsSync(join(RAW_DIR, f)));
if (missing.length) {
  console.error(`Missing raw data in ${RAW_DIR}: ${missing.join(', ')}`);
  console.error('Download them (e.g. with curl) from:');
  for (const f of [...RAW_FILES, `${BASE}.cpg`]) console.error(`  ${BASE_URL}${f}`);
  process.exit(1);
}

// ---- tunables -------------------------------------------------------------------------------
const WIDTH = 1000;
const MARGIN = 10;
const DECIMALS = 1; // output coordinate precision
const SIMPLIFY_INTERVAL = 1500; // metres (projected) – Visvalingam interval
const MIN_RING_KM2 = 120; // drop unshared rings smaller than this...
const MIN_RING_KM2_SMALL = { okinawa: 100 }; // ...or this (keeps Miyako, drops the Daito islands)
const MARKER_KM2 = 0; // no markers: every prefecture is big enough to see when filled
// Inset: everything south of NANSEI_LAT (Okinawa, and Kagoshima's Amami islands) keeps its relative
// geography and is translated so its bounding box sits this far (metres) in from the top-left
// corner of the mainland's bounding box, in the empty Sea of Japan.
const NANSEI_LAT = 29;
const INSET = { left: 30000, top: 30000 };

// ---- map labels (scripts/lib/labels.mjs) --------------------------------------------------------
const EXTRA_RIGHT = 0; // extra viewBox width on the right for call-outs
const LABEL_SIZE = 15; // font-size, viewBox units
const LABEL_OVERRIDES = {
  kagawa: { callout: true, anchor: [331, 846], at: [330, 930] },
  ehime: { nudge: [-6, -4] },
  kyoto: { nudge: [6, 0] },
  kochi: { overflow: [2.5, 0.5] },
  tokushima: { overflow: [2.5, 0.5] },
  wakayama: { side: 'below' },
  osaka: { anchor: [424, 834], side: 'below' },
  kumamoto: { side: 'left' },
};
const LABEL_COLUMNS = [];
// Lambert conformal conic centred on Japan.
const PROJ = '+proj=lcc +lat_1=30 +lat_2=42 +lat_0=36 +lon_0=136 +datum=WGS84 +units=m';

// ---- names ----------------------------------------------------------------------------------
// iso_3166_2 -> [display name, aliases]. Macron forms (Tōkyō, Hyōgo...) need no alias: normalize()
// strips accents. No "-ken/-fu/-to" forms, and no alias that a plain name is a prefix of (M1/M2):
// "Hokkaidou" would stop "hokkaido" auto-accepting.
const META = {
  'JP-01': ['Hokkaido', []],
  'JP-02': ['Aomori', []],
  'JP-03': ['Iwate', []],
  'JP-04': ['Miyagi', []],
  'JP-05': ['Akita', []],
  'JP-06': ['Yamagata', []],
  'JP-07': ['Fukushima', []],
  'JP-08': ['Ibaraki', ['Ibaragi']],
  'JP-09': ['Tochigi', []],
  'JP-10': ['Gunma', ['Gumma']],
  'JP-11': ['Saitama', []],
  'JP-12': ['Chiba', []],
  'JP-13': ['Tokyo', ['Toukyou']],
  'JP-14': ['Kanagawa', []],
  'JP-15': ['Niigata', []],
  'JP-16': ['Toyama', []],
  'JP-17': ['Ishikawa', []],
  'JP-18': ['Fukui', []],
  'JP-19': ['Yamanashi', []],
  'JP-20': ['Nagano', []],
  'JP-21': ['Gifu', []],
  'JP-22': ['Shizuoka', []],
  'JP-23': ['Aichi', []],
  'JP-24': ['Mie', []],
  'JP-25': ['Shiga', []],
  'JP-26': ['Kyoto', ['Kyouto']],
  'JP-27': ['Osaka', ['Oosaka', 'Ohsaka']],
  'JP-28': ['Hyogo', ['Hyougo']],
  'JP-29': ['Nara', []],
  'JP-30': ['Wakayama', []],
  'JP-31': ['Tottori', []],
  'JP-32': ['Shimane', []],
  'JP-33': ['Okayama', []],
  'JP-34': ['Hiroshima', []],
  'JP-35': ['Yamaguchi', []],
  'JP-36': ['Tokushima', []],
  'JP-37': ['Kagawa', []],
  'JP-38': ['Ehime', []],
  'JP-39': ['Kochi', ['Kouchi']],
  'JP-40': ['Fukuoka', []],
  'JP-41': ['Saga', []],
  'JP-42': ['Nagasaki', []],
  'JP-43': ['Kumamoto', []],
  'JP-44': ['Oita', ['Ooita']],
  'JP-45': ['Miyazaki', []],
  'JP-46': ['Kagoshima', []],
  'JP-47': ['Okinawa', []],
};

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ---- read, filter, project, simplify on shared topology -------------------------------------
// Parts south of NANSEI_LAT (Okinawa, and Kagoshima's Amami islands) are tagged nansei=1 and kept
// as separate geometries, so they can be moved into the inset together.
const shp = join(RAW_DIR, `${BASE}.shp`).replace(/\\/g, '/');
const out = await mapshaper.applyCommands(
  `-i "${shp}" -filter "adm0_a3 == 'JPN'" -filter-fields iso_3166_2 -explode ` +
    // Natural Earth puts the Amami islands (Kagoshima) in Okinawa's feature: move them back.
    `-each "if (iso_3166_2 == 'JP-47' && this.centroidY > 26.95 && this.centroidX > 128.3) iso_3166_2 = 'JP-46'" ` +
    `-each "nansei = this.centroidY < ${NANSEI_LAT} ? 1 : 0" -proj ${PROJ} ` +
    `-simplify interval=${SIMPLIFY_INTERVAL} keep-shapes -dissolve iso_3166_2,nansei -o format=topojson no-quantization out.json`,
);
const topo = JSON.parse(out['out.json']);
const layer = Object.values(topo.objects)[0];
const arcs = topo.arcs; // absolute projected metres (no quantization)

// Arc usage counts (shared arcs must never be dropped).
const arcUse = new Map();
const ringsOf = (g) => (g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : []);
const arcIds = (g) => ringsOf(g).flat(2).map((a) => (a < 0 ? ~a : a));
for (const g of layer.geometries) for (const i of arcIds(g)) arcUse.set(i, (arcUse.get(i) || 0) + 1);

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

// Filtered geometry per source geometry (MultiPolygon of arc rings), then grouped per prefecture.
const parts = layer.geometries.map((g) => {
  const iso = g.properties.iso_3166_2;
  if (!META[iso]) throw new Error(`Unexpected prefecture code: ${iso}`);
  const minKm2 = MIN_RING_KM2_SMALL[slug(META[iso][0])] ?? MIN_RING_KM2;
  const polys = [];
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
    if (kept.length) polys.push(kept);
  }
  return { g, iso, nansei: g.properties.nansei === 1, polys };
});
const regionsRaw = Object.entries(META).map(([iso, [name, aliases]]) => {
  const polys = parts.filter((p) => p.iso === iso).flatMap((p) => p.polys);
  if (!polys.length) throw new Error(`no geometry kept for ${name} (${iso})`);
  return { iso, id: slug(name), name, aliases, polys };
});

// ---- inset: translate the nansei parts' arcs (they share none with the rest) -----------------
const bboxOf = (polysList) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const polys of polysList) for (const poly of polys) for (const [x, y] of ringCoords(poly[0])) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1 };
};
{
  const inset = parts.filter((p) => p.nansei);
  if (!inset.some((p) => p.iso === 'JP-47' && p.polys.length) || parts.some((p) => p.iso === 'JP-47' && !p.nansei && p.polys.length)) {
    throw new Error('expected all of Okinawa south of NANSEI_LAT');
  }
  const rest = bboxOf(parts.filter((p) => !p.nansei).map((p) => p.polys));
  const ib = bboxOf(inset.map((p) => p.polys));
  const dx = rest.x0 + INSET.left - ib.x0;
  const dy = rest.y1 - INSET.top - ib.y1; // projected y points north
  const own = new Set(inset.flatMap((p) => arcIds(p.g)));
  for (const p of parts) if (!p.nansei) for (const i of arcIds(p.g)) if (own.has(i)) throw new Error('inset part shares an arc with the mainland');
  for (const i of own) arcs[i] = arcs[i].map(([x, y]) => [x + dx, y + dy]);
}

// ---- fit to viewBox ---------------------------------------------------------------------------
const { x0, x1, y0, y1 } = bboxOf(regionsRaw.map((r) => r.polys));
const k = (WIDTH - 2 * MARGIN) / (x1 - x0);
const HEIGHT = Math.ceil((y1 - y0) * k + 2 * MARGIN);
const VIEW_W = WIDTH + EXTRA_RIGHT;
const P = 10 ** DECIMALS;
const tx = ([x, y]) => [Math.round((MARGIN + (x - x0) * k) * P), Math.round((MARGIN + (y1 - y) * k) * P)]; // ints ×P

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
  let bestPoly = null, bestArea = -1, bestKm2 = 0;
  const allRings = [];
  for (const poly of r.polys) {
    const rs = poly.map(ringUnits).filter((ring) => ring.length >= 3);
    allRings.push(...rs);
    if (!rs.length) continue;
    const a = Math.abs(area(rs[0]));
    if (a > bestArea) { bestArea = a; bestPoly = rs; bestKm2 = Math.abs(area(ringCoords(poly[0]))) / 1e6; }
  }
  const region = { id: r.id, name: r.name, aliases: r.aliases, group: 'state', label: null, d };
  if (bestKm2 < MARKER_KM2) {
    const [mx, my] = polylabel(bestPoly);
    region.marker = [round1(mx), round1(my)];
  }
  Object.defineProperty(region, 'geo', { value: { rings: allRings, pole: polylabel(bestPoly) }, enumerable: false });
  return region;
});
regions.sort((a, b) => a.name.localeCompare(b.name));

// ---- outline (dissolve all regions on the shared topology, after the inset move) ------------
const merged = topojson.merge(
  topo,
  regionsRaw.map((r) => ({ type: 'MultiPolygon', arcs: r.polys })),
);
const outline = encodePolys(merged.coordinates, (c) => c.slice(0, -1));

// ---- sanity checks ----------------------------------------------------------------------------
const EXPECTED = Object.values(META).map(([n]) => n).sort();
if (regions.length !== 47) throw new Error(`expected 47 regions, got ${regions.length}`);
if (regions.map((r) => r.name).sort().join('|') !== EXPECTED.join('|')) throw new Error('prefecture list mismatch');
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
const ts = `// GENERATED by scripts/build-japan.mjs — do not edit by hand.
// Source: Natural Earth 1:10m admin-1 states and provinces, Japan's 47 prefectures:
//   https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-1-states-provinces/
// Licence: public domain — https://www.naturalearthdata.com/about/terms-of-use/
// Modified: projected (Lambert conformal conic), simplified, small islands dropped, Okinawa moved
//   into an inset, coordinates rounded.
import type { Quiz } from '../types';

const quiz: Quiz = {
  id: 'japan/prefectures',
  place: 'japan',
  list: 'prefectures',
  title: 'Japan',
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
console.log(`viewBox ${viewBox}; ${regions.length} regions`);
console.log(`size ${Buffer.byteLength(ts)} B raw, ${gzipSync(ts).length} B gzip`);
if (regions.some((r) => r.marker)) console.log(`markers: ${regions.filter((r) => r.marker).map((r) => r.id).join(', ')}`);
for (const kind of ['inside', 'wrapped', 'overflow', 'callout', 'column', 'failed']) {
  const ids = regions.filter((r) => kinds.get(r.id) === kind).map((r) => r.id);
  if (ids.length) console.log(`labels ${kind}: ${ids.length}${kind !== 'inside' && kind !== 'wrapped' ? ` (${ids.join(', ')})` : ''}`);
}
