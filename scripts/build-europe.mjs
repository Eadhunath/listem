// Build src/data/europe-countries.ts from Natural Earth's admin-0 country boundaries.
//
// SOURCE
//   Natural Earth 1:50m "Admin 0 – Countries", version 4.1.0, as redistributed in TopoJSON by the
//   `world-atlas` npm package (v2.0.2, node_modules/world-atlas/countries-50m.json, attribute
//   `name`). https://www.naturalearthdata.com/ , https://github.com/topojson/world-atlas
//   1:50m keeps the microstates (1:110m drops them).
//
// LICENCE
//   Natural Earth is public domain ("All versions of Natural Earth raster + vector map data found
//   on this website are in the public domain"). world-atlas itself is ISC.
//
// BOUNDARY FIXES (the source follows de facto control in places)
//   - Crimea: Natural Earth 4.1.0 draws Crimea as part of Russia. It is moved back to Ukraine, the
//     internationally recognised border: every Russian polygon lying wholly inside the Crimea box
//     (CRIMEA_BOX) is reassigned to Ukraine before the shared topology is built, so the Perekop
//     border disappears in the dissolve. The build fails if no polygon moves.
//   - Northern Cyprus ("N. Cyprus", which here also contains the UN buffer zone) merges into Cyprus.
//   - Kosovo is its own feature in the source and stays separate from Serbia.
//   - Åland merges into Finland. Crown dependencies (Jersey, Guernsey, Isle of Man) are not part of
//     the UK and the Faroe Islands (like Greenland) are not counted as Denmark: they are left out.
//   - Overseas parts (French Guiana, Réunion, Canaries, Madeira, Azores, Svalbard...) fall outside
//     the frame, which runs from Iceland to the Urals and from Crete/Cyprus to the North Cape.
//     Russia (and Kazakhstan's absence) is simply cut at the frame edge.
//
// Usage: node scripts/build-europe.mjs   (npm run data:europe)
// The input is only parsed (by topojson-client and mapshaper), never executed.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import mapshaper from 'mapshaper';
import * as topojson from 'topojson-client';
import { layoutLabels, validateLabels, labelLiteral, previewSvg, polylabel } from './lib/labels.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'node_modules', 'world-atlas', 'countries-50m.json');
const OUT = join(ROOT, 'src', 'data', 'europe-countries.ts');
const PREVIEW = process.env.EUROPE_PREVIEW; // optional path for a label-layout preview SVG

// ---- tunables -------------------------------------------------------------------------------
const WIDTH = 1000;
const MARGIN = 10;
const DECIMALS = 1; // output coordinate precision
const SIMPLIFY_INTERVAL = 4000; // metres (projected) – Visvalingam interval (~1 viewBox unit)
const MIN_RING_KM2 = 300; // drop unshared rings (islands) smaller than this, never a region's largest part
// Frame, EPSG:3035 metres: Iceland to the Urals, Crete to the North Cape.
const CLIP = { x0: 2700000, y0: 1380000, x1: 6900000, y1: 5450000 };
// Rough lon/lat window: polygons wholly outside it (overseas parts) are dropped before projecting.
const LONLAT = { x0: -32, y0: 30, x1: 75, y1: 82 };
const CRIMEA_BOX = { x0: 32.3, y0: 44.3, x1: 36.7, y1: 46.25 };
// viewBox units²: regions whose filled area is smaller get a marker dot. Catches the microstates
// (Vatican, Monaco, San Marino, Liechtenstein, Andorra, Malta) and Luxembourg (~150).
const MARKER_AREA = 250;

// ---- map labels (scripts/lib/labels.mjs) --------------------------------------------------------
const EXTRA_RIGHT = 0; // extra viewBox width on the right for call-outs (none needed; the at: points assume 0)
// font-size, viewBox units. Laid out at 17 with the labels.mjs defaults (70% on land, overflow 4 glyphs / 1 line; India recipe,
// 2026-11-29): the overrides below are tuned for exactly that and will not hold at other settings.
// Small countries that were call-outs at 13 stay call-outs; on-land names may spill a little.
const LABEL_SIZE = 17;
const LABEL_OVERRIDES = {
  // North Sea stack. The gap between Britain and Jutland is too narrow for Liechtenstein below
  // y~407, so Denmark sits above it with its leader to the tip of Jutland, clear of the
  // Liechtenstein leader that runs south across Germany. The Alpine microstates and Luxembourg
  // have no nearby sea, so their leaders are long at any size.
  denmark: { callout: true, at: [283, 372], anchor: [388, 395] },
  liechtenstein: { at: [289, 404] },
  netherlands: { callout: true, at: [290, 442] },
  luxembourg: { at: [132, 576] },
  germany: { nudge: [12, 0] }, // off the Liechtenstein leader
  france: { nudge: [-25, 0] }, // room for Switzerland
  switzerland: { overflow: [4.5, 1] }, // squeezed by the Liechtenstein dot
  // Western Mediterranean: Andorra keeps its spot under the dot, so San Marino goes below the Balearics.
  andorra: { at: [256, 820] },
  'san-marino': { at: [299, 877] },
  // Balkans (owner, 11-30: names should sit on their own country, leaders end clearly inside it).
  // Kosovo, North Macedonia and Albania have no room nearby at 17, so they stack over the hatched
  // Turkey land (the layout treats it as sea) with near-horizontal leaders running west, clear of
  // the Bulgaria and Greece names and of Turkey's own name. Montenegro keeps the Ionian spot the
  // search finds, its leader ending at its pole: the Adriatic is too narrow for its name and
  // Vatican City fills the Tyrrhenian, so no shorter call-out exists.
  kosovo: { callout: true, at: [775, 752], anchor: [597, 756] },
  'north-macedonia': { callout: true, lines: ['North', 'Macedonia'], at: [778, 788] },
  albania: { callout: true, at: [772, 824], anchor: [595, 820] },
  // On-land names nudged onto their own country: Bosnia west (its long line spills into the sea
  // rather than Serbia), Serbia down onto its centre, Croatia into its Slavonian arm, Hungary onto its middle.
  'bosnia-and-herzegovina': { lines: ['Bosnia and', 'Herzegovina'], overflow: [5, 1], nudge: [-14, 4] },
  serbia: { nudge: [-14.7, 18.3] },
  croatia: { nudge: [-7, 0] },
  hungary: { nudge: [12, -8] },
};
const LABEL_COLUMNS = [];
// Lambert azimuthal equal-area, ETRS89-LAEA Europe (EPSG:3035).
const PROJ = '+proj=laea +lat_0=52 +lon_0=10 +x_0=4321000 +y_0=3210000 +ellps=GRS80 +units=m +no_defs';

// ---- names ----------------------------------------------------------------------------------
// source name -> [display name, aliases]. Never add an alias that a plain name is a prefix of
// (e.g. "Russian Federation" would stop "Russia" auto-accepting, M1/M2).
const META = {
  Albania: ['Albania', []],
  Andorra: ['Andorra', []],
  Austria: ['Austria', []],
  Belarus: ['Belarus', ['Belorussia', 'Byelorussia']],
  Belgium: ['Belgium', []],
  'Bosnia and Herz.': ['Bosnia and Herzegovina', ['Bosnia', 'Bosnia-Herzegovina']],
  Bulgaria: ['Bulgaria', []],
  Croatia: ['Croatia', []],
  Cyprus: ['Cyprus', []],
  Czechia: ['Czechia', ['Czech Republic']],
  Denmark: ['Denmark', []],
  Estonia: ['Estonia', []],
  Finland: ['Finland', []],
  France: ['France', []],
  Germany: ['Germany', []],
  Greece: ['Greece', []],
  Hungary: ['Hungary', []],
  Iceland: ['Iceland', []],
  Ireland: ['Ireland', ['Republic of Ireland', 'Eire']],
  Italy: ['Italy', []],
  Kosovo: ['Kosovo', []],
  Latvia: ['Latvia', []],
  Liechtenstein: ['Liechtenstein', []],
  Lithuania: ['Lithuania', []],
  Luxembourg: ['Luxembourg', []],
  Malta: ['Malta', []],
  Moldova: ['Moldova', ['Moldavia']],
  Monaco: ['Monaco', []],
  Montenegro: ['Montenegro', []],
  Netherlands: ['Netherlands', ['Holland']],
  Macedonia: ['North Macedonia', ['Macedonia']],
  Norway: ['Norway', []],
  Poland: ['Poland', []],
  Portugal: ['Portugal', []],
  Romania: ['Romania', []],
  Russia: ['Russia', []],
  'San Marino': ['San Marino', []],
  Serbia: ['Serbia', []],
  Slovakia: ['Slovakia', []],
  Slovenia: ['Slovenia', []],
  Spain: ['Spain', []],
  Sweden: ['Sweden', []],
  Switzerland: ['Switzerland', []],
  Ukraine: ['Ukraine', []],
  'United Kingdom': ['United Kingdom', ['UK', 'Great Britain', 'Britain']],
  Vatican: ['Vatican City', ['Vatican', 'Holy See']],
};
// Source features folded into a listed country.
// Countries in the frame that are often argued to be European but are not in this quiz. Drawn
// hatched with their names (Quiz.context) so nobody wonders whether they count. Armenia and
// Azerbaijan fall outside the frame.
const CONTEXT = ['Turkey', 'Georgia', 'Kazakhstan'];
const CONTEXT_MIN_LABEL = 600; // viewBox units²; smaller slivers (Kazakhstan) stay unnamed
const MERGE = { 'N. Cyprus': 'Cyprus', Åland: 'Finland' };

const slug = (s) => s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ---- read, fix boundaries -----------------------------------------------------------------------
const world = JSON.parse(readFileSync(SRC, 'utf8'));
const fc = topojson.feature(world, world.objects.countries);
const polysOf = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []);
const bboxOf = (ring) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1 };
};
const within = (b, box) => b.x0 >= box.x0 && b.y0 >= box.y0 && b.x1 <= box.x1 && b.y1 <= box.y1;
const meets = (b, box) => !(b.x1 < box.x0 || b.x0 > box.x1 || b.y1 < box.y0 || b.y0 > box.y1);

const byName = new Map(); // source name -> polygons
for (const f of fc.features) {
  const name = MERGE[f.properties.name] || f.properties.name;
  if (!META[name] && !CONTEXT.includes(name)) continue;
  const polys = polysOf(f.geometry).filter((p) => meets(bboxOf(p[0]), LONLAT));
  byName.set(name, [...(byName.get(name) || []), ...polys]);
}
const missingSrc = Object.keys(META).filter((n) => !byName.has(n));
if (missingSrc.length) throw new Error(`missing source features: ${missingSrc.join(', ')}`);
// Russia's rings cross the antimeridian (Chukotka): unwrap to 0..360 so planar clipping works.
byName.set('Russia', byName.get('Russia').map((p) => p.map((ring) => ring.map(([x, y]) => [x < 0 ? x + 360 : x, y]))));
// Crimea -> Ukraine.
const crimea = byName.get('Russia').filter((p) => within(bboxOf(p[0]), CRIMEA_BOX));
if (!crimea.length) throw new Error('no Crimean polygon found in Russia; check the source');
byName.set('Russia', byName.get('Russia').filter((p) => !crimea.includes(p)));
byName.set('Ukraine', [...byName.get('Ukraine'), ...crimea]);

const geojson = {
  type: 'FeatureCollection',
  features: [...byName].map(([name, coordinates]) => ({ type: 'Feature', properties: { NAME: name }, geometry: { type: 'MultiPolygon', coordinates } })),
};

// ---- project, clip, simplify on shared topology -------------------------------------------------
const out = await mapshaper.applyCommands(
  `-i in.json snap -explode -clip bbox=${LONLAT.x0},${LONLAT.y0},${LONLAT.x1},${LONLAT.y1} -proj ${PROJ} -clip bbox=${CLIP.x0},${CLIP.y0},${CLIP.x1},${CLIP.y1} -simplify interval=${SIMPLIFY_INTERVAL} keep-shapes -dissolve NAME -o format=topojson no-quantization out.json`,
  { 'in.json': JSON.stringify(geojson) },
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
  let A = 0, cx = 0, cy = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % n];
    const c = x0 * y1 - x1 * y0;
    A += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c;
  }
  return [cx / (3 * A), cy / (3 * A), Math.abs(A / 2)];
}

// Build filtered per-region geometry (MultiPolygon of arc rings).
const allRaw = layer.geometries.map((g) => {
  const srcName = g.properties.NAME;
  const [name, aliases] = META[srcName] || [srcName, []];
  const all = ringsOf(g);
  const areaOf = (poly) => Math.abs(area(ringCoords(poly[0])));
  const largest = all.reduce((best, p) => (!best || areaOf(p) > areaOf(best) ? p : best), null);
  const polys = [];
  for (const poly of all) {
    const kept = [];
    poly.forEach((ring, ri) => {
      const shared = ring.some((a) => arcUse.get(a < 0 ? ~a : a) > 1);
      const a = Math.abs(area(ringCoords(ring))) / 1e6;
      if (!shared && a < MIN_RING_KM2 && poly !== largest) {
        if (ri === 0) kept.length = 0; // dropping the exterior drops the whole polygon
        return;
      }
      if (ri !== 0 && kept.length === 0) return; // hole of a dropped polygon
      kept.push(ring);
    });
    if (kept.length) polys.push(kept);
  }
  return { id: slug(name), name, aliases, polys, context: !META[srcName] };
});
const regionsRaw = allRaw.filter((r) => !r.context);
const contextRaw = allRaw.filter((r) => r.context && r.polys.length);

// ---- fit to viewBox ---------------------------------------------------------------------------
let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
for (const r of regionsRaw) for (const poly of r.polys) for (const [x, y] of ringCoords(poly[0])) {
  if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
}
const k = (WIDTH - 2 * MARGIN) / (x1 - x0);
const HEIGHT = Math.ceil((y1 - y0) * k + 2 * MARGIN);
const VIEW_W = WIDTH + EXTRA_RIGHT;
const P = 10 ** DECIMALS;
const tx = ([x, y], p = P) => [Math.round((MARGIN + (x - x0) * k) * p), Math.round((MARGIN + (y1 - y) * k) * p)]; // ints ×p

const num = (v, p) => {
  const dec = Math.round(Math.log10(p));
  let s = (v / p).toFixed(dec).replace(/\.?0+$/, '');
  if (s === '-0') s = '0';
  return s.replace(/^(-?)0\./, '$1.');
};
// join numbers with minimal separators
function joinNums(nums, p) {
  let s = '';
  for (const n of nums) {
    const t = num(n, p);
    if (s && t[0] !== '-' && !(t[0] === '.' && /\.\d*$/.test(s))) s += ' ';
    s += t;
  }
  return s;
}
function encodeRing(pts, p = P) {
  const q = [];
  for (const pt of pts) {
    const t = tx(pt, p);
    const last = q[q.length - 1];
    if (!last || last[0] !== t[0] || last[1] !== t[1]) q.push(t);
  }
  if (q.length > 1 && q[0][0] === q[q.length - 1][0] && q[0][1] === q[q.length - 1][1]) q.pop();
  if (q.length < 3) return '';
  const nums = [];
  for (let i = 1; i < q.length; i++) nums.push(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]);
  return `M${joinNums(q[0], p)}l${joinNums(nums, p)}z`;
}
const encodePolys = (polys, toCoords, p = P) => polys.map((poly) => poly.map((r) => encodeRing(toCoords(r), p)).join('')).join('');

const round1 = (v) => Math.round(v * 10) / 10;
/** A ring as rounded viewBox-unit points, exactly as encodeRing writes it. */
const ringUnits = (ring) => ringCoords(ring).map((p) => tx(p)).map(([x, y]) => [x / P, y / P]);

// ---- regions ----------------------------------------------------------------------------------
const regions = regionsRaw.map((r) => {
  // The Vatican is ~0.2 units across and currently survives at 0.1 precision. Should a source
  // change make a region round away entirely, write it at 0.01 precision instead.
  let d = encodePolys(r.polys, ringCoords);
  if (!d) d = encodePolys(r.polys, ringCoords, 100);
  let bestPoly = null, bestArea = -1, A = 0, mx = 0, my = 0;
  const allRings = [];
  for (const poly of r.polys) {
    const [cx, cy, a] = centroid(ringCoords(poly[0]));
    A += a; mx += cx * a; my += cy * a;
    const rs = poly.map(ringUnits).filter((ring) => ring.length >= 3);
    allRings.push(...rs);
    if (!rs.length) continue;
    const ua = Math.abs(area(rs[0]));
    if (ua > bestArea) { bestArea = ua; bestPoly = rs; }
  }
  const filled = (A / 1e6) * (k * 1000) ** 2; // viewBox units²
  const region = { id: r.id, name: r.name, aliases: r.aliases, group: 'state', label: null, d };
  if (filled < MARKER_AREA) {
    // Marker at the area-weighted centroid of all parts (Malta + Gozo).
    const [px, py] = tx([mx / A, my / A]);
    region.marker = [px / P, py / P];
  }
  if (!bestPoly) {
    // Too small to survive rounding at 0.1: a degenerate ring around the marker for layout.
    const [cx, cy] = region.marker;
    bestPoly = [[[cx - 0.2, cy - 0.2], [cx + 0.2, cy - 0.2], [cx + 0.2, cy + 0.2], [cx - 0.2, cy + 0.2]]];
    allRings.push(bestPoly[0]);
  }
  Object.defineProperty(region, 'geo', { value: { rings: allRings, pole: polylabel(bestPoly), filled }, enumerable: false });
  return region;
});
regions.sort((a, b) => a.name.localeCompare(b.name));

// ---- outline (dissolve all regions on the shared topology) -----------------------------------
const merged = topojson.merge(
  topo,
  regionsRaw.map((r) => ({ type: 'MultiPolygon', arcs: r.polys })),
);
const outline = encodePolys(merged.coordinates, (c) => c.slice(0, -1));

// ---- context land (not in the quiz) ------------------------------------------------------------
const context = contextRaw.map((r) => {
  let A = 0, best = null, bestArea = -1;
  for (const poly of r.polys) {
    A += Math.abs(area(ringCoords(poly[0])));
    const rs = poly.map(ringUnits).filter((ring) => ring.length >= 3);
    if (rs.length && Math.abs(area(rs[0])) > bestArea) { bestArea = Math.abs(area(rs[0])); best = rs; }
  }
  const filled = (A / 1e6) * (k * 1000) ** 2;
  const c = { name: r.name, d: encodePolys(r.polys, ringCoords) };
  if (best && filled >= CONTEXT_MIN_LABEL) {
    // One line at the pole of inaccessibility, kept inside the frame.
    const half = (r.name.length * 0.6 * LABEL_SIZE) / 2 + 4;
    const [px, py] = polylabel(best);
    c.label = [round1(Math.min(Math.max(px, half), VIEW_W - half)), round1(py)];
  }
  return c;
}).sort((a, b) => a.name.localeCompare(b.name));
if (context.length !== CONTEXT.length) throw new Error(`context land missing: got ${context.map((c) => c.name)}`);

// ---- sanity checks ----------------------------------------------------------------------------
const EXPECTED = Object.values(META).map(([n]) => n).sort((a, b) => a.localeCompare(b));
if (regions.length !== 46) throw new Error(`expected 46 regions, got ${regions.length}`);
if (regions.map((r) => r.name).join('|') !== EXPECTED.join('|')) throw new Error(`country list mismatch: ${regions.map((r) => r.name)}`);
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
if (process.env.LABEL_POLES) for (const r of regions) console.log(r.id, r.geo.pole.map(round1).join(','), r.marker || '', Math.round(r.geo.filled));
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
const contextLines = context.map((c) => `    { name: ${q(c.name)}, d: ${q(c.d)}${c.label ? `, label: [${c.label.join(', ')}]` : ''} },`);
const ts = `// GENERATED by scripts/build-europe.mjs — do not edit by hand.
// Source: Natural Earth 1:50m Admin 0 – Countries, v4.1.0 (via the world-atlas npm package, v2.0.2):
//   https://www.naturalearthdata.com/
// Licence: public domain.
// Context land (hatched, not in the quiz): ${CONTEXT.join(', ')}.
// Modified: Crimea returned to Ukraine, Northern Cyprus merged into Cyprus, Åland into Finland;
//   clipped to Europe, projected (LAEA Europe, EPSG:3035), simplified, small islands dropped,
//   coordinates rounded.
import type { Quiz } from '../types';

const quiz: Quiz = {
  id: 'europe/countries',
  place: 'europe',
  list: 'countries',
  title: 'Europe',
  viewBox: ${q(viewBox)},
  labelSize: ${LABEL_SIZE},
  outline: ${q(outline)},
  regions: [
${lines.join('\n')}
  ],
  context: [
${contextLines.join('\n')}
  ],
};
export default quiz;
`;
if (/NaN|Infinity/.test(ts)) throw new Error('NaN/Infinity in output');
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, ts);

const { gzipSync } = await import('node:zlib');
console.log(`wrote ${OUT}`);
console.log(`viewBox ${viewBox}; ${regions.length} countries; Crimea polygons moved: ${crimea.length}`);
console.log(`size ${Buffer.byteLength(ts)} B raw, ${gzipSync(ts).length} B gzip`);
console.log(`markers: ${regions.filter((r) => r.marker).map((r) => `${r.id} (${r.geo.filled.toFixed(1)}u²)`).join(', ')}`);
for (const kind of ['inside', 'wrapped', 'overflow', 'callout', 'column', 'failed']) {
  const ids = regions.filter((r) => kinds.get(r.id) === kind).map((r) => r.id);
  if (ids.length) console.log(`labels ${kind}: ${ids.length}${kind !== 'inside' && kind !== 'wrapped' ? ` (${ids.join(', ')})` : ''}`);
}
