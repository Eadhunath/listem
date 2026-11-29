// Build src/data/ireland-counties.ts from Tailte Éireann's county boundaries.
//
// SOURCE
//   Tailte Éireann (formerly Ordnance Survey Ireland), "Counties - National Statutory Boundaries -
//   2019 - Generalised 20m" (26 features, attribute ENGLISH; Dublin, Cork, Galway, Limerick,
//   Waterford and Tipperary are each one feature, so no dissolving is needed).
//   Item:      https://www.arcgis.com/home/item.html?id=7ef9c5102d61424295e98505a00251ea
//   Open data: https://data-osi.opendata.arcgis.com/ (also listed on data.gov.ie)
//   Raw file (GeoJSON, WGS84), saved as scripts/raw/ireland/counties-generalised-20m.geojson:
//     https://services-eu1.arcgis.com/FH5XCsx8rYXqnjF5/arcgis/rest/services/Counties___OSi_National_Statutory_Boundaries___Generalised_20m/FeatureServer/0/query?where=1%3D1&outFields=ENGLISH,GAEILGE,CO_ID&outSR=4326&f=geojson
//
// LICENCE
//   CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), per the item's licence text:
//   "Tailte Éireann content published as open data is licenced under a Creative Commons
//   Attribution 4.0 International (CC BY 4.0) licence". Access information: "© Tailte Éireann".
//
// REQUIRED ATTRIBUTION
//   "Ireland county boundaries © Tailte Éireann (https://data-osi.opendata.arcgis.com/), CC BY 4.0"
//
// Usage: node scripts/build-ireland.mjs   (npm run data:ireland)
// The raw GeoJSON is treated as untrusted data and only parsed (by mapshaper), never executed.

import { existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import mapshaper from 'mapshaper';
import * as topojson from 'topojson-client';
import { layoutLabels, validateLabels, labelLiteral, previewSvg, polylabel } from './lib/labels.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RAW_DIR = join(ROOT, 'scripts', 'raw', 'ireland');
const RAW_FILE = 'counties-generalised-20m.geojson';
const OUT = join(ROOT, 'src', 'data', 'ireland-counties.ts');
const PREVIEW = process.env.IRELAND_PREVIEW; // optional path for a label-layout preview SVG
const RAW_URL =
  'https://services-eu1.arcgis.com/FH5XCsx8rYXqnjF5/arcgis/rest/services/Counties___OSi_National_Statutory_Boundaries___Generalised_20m/FeatureServer/0/query?where=1%3D1&outFields=ENGLISH,GAEILGE,CO_ID&outSR=4326&f=geojson';

if (!existsSync(join(RAW_DIR, RAW_FILE))) {
  console.error(`Missing raw data: ${join(RAW_DIR, RAW_FILE)}`);
  console.error('Download it (e.g. with curl -o) from:');
  console.error(`  ${RAW_URL}`);
  process.exit(1);
}

// ---- tunables -------------------------------------------------------------------------------
// Ireland is taller than wide (~1:1.4); 800 wide gives a height close to India's.
const WIDTH = 800;
const MARGIN = 10;
const DECIMALS = 1; // output coordinate precision
const SIMPLIFY_INTERVAL = 500; // metres (projected) – Visvalingam interval (~1.3 viewBox units)
const MIN_RING_KM2 = 4; // drop unshared rings (islands) smaller than this

// ---- map labels (scripts/lib/labels.mjs) --------------------------------------------------------
const LABEL_SIZE = 15; // font-size, viewBox units
const LABEL_OVERRIDES = {};
const LABEL_COLUMNS = [];
// Irish Transverse Mercator (EPSG:2157).
const PROJ = '+proj=tmerc +lat_0=53.5 +lon_0=-8 +k=0.99982 +x_0=600000 +y_0=750000 +ellps=GRS80 +units=m +no_defs';

// ---- names ----------------------------------------------------------------------------------
// source ENGLISH -> [display name, aliases]
// Aliases are old names people still type; Irish names only where they are in common use in
// English (Laoighis). No "County X" / "Co X" forms: 26 near-identical aliases each, better
// handled (if at all) by the matcher.
const META = {
  CARLOW: ['Carlow', []],
  CAVAN: ['Cavan', []],
  CLARE: ['Clare', []],
  CORK: ['Cork', []],
  DONEGAL: ['Donegal', []],
  DUBLIN: ['Dublin', []],
  GALWAY: ['Galway', []],
  KERRY: ['Kerry', []],
  KILDARE: ['Kildare', []],
  KILKENNY: ['Kilkenny', []],
  LAOIS: ['Laois', ['Laoighis', 'Leix', "Queen's County"]],
  LEITRIM: ['Leitrim', []],
  LIMERICK: ['Limerick', []],
  LONGFORD: ['Longford', []],
  LOUTH: ['Louth', []],
  MAYO: ['Mayo', []],
  MEATH: ['Meath', []],
  MONAGHAN: ['Monaghan', []],
  OFFALY: ['Offaly', ["King's County"]],
  ROSCOMMON: ['Roscommon', []],
  SLIGO: ['Sligo', []],
  TIPPERARY: ['Tipperary', ['Tipp']],
  WATERFORD: ['Waterford', []],
  WESTMEATH: ['Westmeath', []],
  WEXFORD: ['Wexford', []],
  WICKLOW: ['Wicklow', []],
};

const slug = (s) => s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ---- read, project, simplify on shared topology ---------------------------------------------
const src = join(RAW_DIR, RAW_FILE).replace(/\\/g, '/');
const out = await mapshaper.applyCommands(
  `-i "${src}" snap -filter-fields ENGLISH -explode -proj ${PROJ} -simplify interval=${SIMPLIFY_INTERVAL} keep-shapes -dissolve ENGLISH -o format=topojson no-quantization out.json`,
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

// Build filtered per-region geometry (MultiPolygon of arc rings).
const regionsRaw = layer.geometries.map((g) => {
  const srcName = g.properties.ENGLISH;
  const meta = META[srcName];
  if (!meta) throw new Error(`Unexpected source name: ${srcName}`);
  const [name, aliases] = meta;
  const polys = [];
  for (const poly of ringsOf(g)) {
    const kept = [];
    poly.forEach((ring, ri) => {
      const shared = ring.some((a) => arcUse.get(a < 0 ? ~a : a) > 1);
      const a = Math.abs(area(ringCoords(ring))) / 1e6;
      if (!shared && a < MIN_RING_KM2) {
        if (ri === 0) kept.length = 0; // dropping the exterior drops the whole polygon
        return;
      }
      if (ri !== 0 && kept.length === 0) return; // hole of a dropped polygon
      kept.push(ring);
    });
    if (kept.length) polys.push(kept);
  }
  return { id: slug(name), name, aliases, polys };
});

// ---- fit to viewBox ---------------------------------------------------------------------------
let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
for (const r of regionsRaw) for (const poly of r.polys) for (const [x, y] of ringCoords(poly[0])) {
  if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
}
const k = (WIDTH - 2 * MARGIN) / (x1 - x0);
const HEIGHT = Math.ceil((y1 - y0) * k + 2 * MARGIN);
const VIEW_W = WIDTH;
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
// No markers: the smallest counties (Louth, Carlow, Dublin) are ~800-900 km², easily visible here.
const regions = regionsRaw.map((r) => {
  const d = encodePolys(r.polys, ringCoords);
  let bestPoly = null, bestArea = -1;
  const allRings = [];
  for (const poly of r.polys) {
    const rs = poly.map(ringUnits).filter((ring) => ring.length >= 3);
    allRings.push(...rs);
    if (!rs.length) continue;
    const a = Math.abs(area(rs[0]));
    if (a > bestArea) { bestArea = a; bestPoly = rs; }
  }
  const region = { id: r.id, name: r.name, aliases: r.aliases, group: 'state', label: null, d };
  Object.defineProperty(region, 'geo', { value: { rings: allRings, pole: polylabel(bestPoly) }, enumerable: false });
  return region;
});
regions.sort((a, b) => a.name.localeCompare(b.name));

// ---- outline (dissolve all regions on the shared topology) -----------------------------------
const merged = topojson.merge(
  topo,
  regionsRaw.map((r) => ({ type: 'MultiPolygon', arcs: r.polys })),
);
const outline = encodePolys(merged.coordinates, (c) => c.slice(0, -1));

// ---- sanity checks ----------------------------------------------------------------------------
const EXPECTED = ['Carlow', 'Cavan', 'Clare', 'Cork', 'Donegal', 'Dublin', 'Galway', 'Kerry', 'Kildare', 'Kilkenny',
  'Laois', 'Leitrim', 'Limerick', 'Longford', 'Louth', 'Mayo', 'Meath', 'Monaghan', 'Offaly', 'Roscommon', 'Sligo',
  'Tipperary', 'Waterford', 'Westmeath', 'Wexford', 'Wicklow'];
if (regions.length !== 26) throw new Error(`expected 26 regions, got ${regions.length}`);
if (regions.map((r) => r.name).join('|') !== EXPECTED.join('|')) throw new Error(`county list mismatch: ${regions.map((r) => r.name)}`);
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
if (process.env.LABEL_POLES) for (const r of regions) console.log(r.id, r.geo.pole.map(round1).join(','));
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
  return `    { ${parts.join(', ')} },`;
});
const ts = `// GENERATED by scripts/build-ireland.mjs — do not edit by hand.
// Source: Tailte Éireann, "Counties - National Statutory Boundaries - 2019 - Generalised 20m"
//   (26 counties of the Republic of Ireland): https://data-osi.opendata.arcgis.com/
// Licence: CC BY 4.0 — https://creativecommons.org/licenses/by/4.0/
// Attribution: "Ireland county boundaries © Tailte Éireann (https://data-osi.opendata.arcgis.com/), CC BY 4.0"
// Modified: projected (Irish Transverse Mercator), simplified, small islands dropped, coordinates rounded.
import type { Quiz } from '../types';

const quiz: Quiz = {
  id: 'ireland/counties',
  place: 'ireland',
  list: 'counties',
  title: 'ireland',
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
console.log(`viewBox ${viewBox}; ${regions.length} counties`);
console.log(`size ${Buffer.byteLength(ts)} B raw, ${gzipSync(ts).length} B gzip`);
for (const kind of ['inside', 'wrapped', 'overflow', 'callout', 'column', 'failed']) {
  const ids = regions.filter((r) => kinds.get(r.id) === kind).map((r) => r.id);
  if (ids.length) console.log(`labels ${kind}: ${ids.length}${kind !== 'inside' && kind !== 'wrapped' ? ` (${ids.join(', ')})` : ''}`);
}
