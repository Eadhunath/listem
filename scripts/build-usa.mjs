// Generates src/data/usa-states.ts from the us-atlas package (US Census Bureau cartographic
// boundary files, public domain). Run: npm run data:usa
//
// Pipeline: states-10m.json -> drop non-DC territories -> mapshaper topology-preserving
// simplification (shared borders stay aligned) -> d3 geoAlbersUsa fitted to a ~1000-wide
// viewBox -> rounded, relative SVG paths with invisible island rings dropped.

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import * as topojson from 'topojson-client';
import { geoAlbersUsa, geoPath } from 'd3-geo';
import mapshaper from 'mapshaper';
import { layoutLabels, validateLabels, labelLiteral, previewSvg, polylabel, pointInRings } from './lib/labels.mjs';

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(root, 'src/data/usa-states.ts');
const PREVIEW = process.env.USA_PREVIEW; // optional path for a label-layout preview SVG

// ---- tunables ----------------------------------------------------------------------
const WIDTH = 1000;
const MARGIN = 10;
// mapshaper -simplify option. interval is in metres (~4.5 km per viewBox unit for the lower 48),
// so 5000 is roughly a 1-unit tolerance: crisp at ~900px.
const SIMPLIFY = 'interval=5000';
const MIN_RING_AREA = 4; // units^2; smaller rings (tiny islands) are dropped
// units^2; regions whose filled area is smaller get a marker dot. Catches DC (~6),
// Rhode Island (~90) and Delaware (~200); Connecticut (~590) and New Jersey (~840) are
// comfortably clickable at this scale so they get none.
const MARKER_AREA = 300;

// ---- map labels (scripts/lib/labels.mjs) --------------------------------------------
const EXTRA_RIGHT = 40; // extra viewBox width on the right for call-outs
const LABEL_SIZE = 15; // font-size, viewBox units
const LABEL_OVERRIDES = {
  vermont: { callout: true, at: [866, 93] },
  'new-hampshire': { callout: true, lines: ['New', 'Hampshire'], at: [884, 58] },
  'north-carolina': { overflow: [2.5, 0.5] },
  'rhode-island': { callout: true, lines: ['Rhode', 'Island'] },
  massachusetts: { attach: 'top' },
  connecticut: { anchor: [909.5, 181] },
  maryland: { anchor: [890, 263] },
  'district-of-columbia': { lines: ['District of', 'Columbia'] },
  'west-virginia': { overflow: [2.5, 0.5] },
};
const LABEL_COLUMNS = [
  { ids: ['massachusetts', 'connecticut', 'new-jersey', 'delaware', 'maryland', 'district-of-columbia'], x: 916, yMin: 211 },
];

// ---- names and aliases -------------------------------------------------------------
// [USPS code, ...extra aliases]
const META = {
  Alabama: ['AL'], Alaska: ['AK'], Arizona: ['AZ'], Arkansas: ['AR'], California: ['CA'],
  Colorado: ['CO'], Connecticut: ['CT'], Delaware: ['DE'],
  'District of Columbia': ['DC', 'D.C.', 'Washington DC', 'Washington D.C.'],
  Florida: ['FL'], Georgia: ['GA'], Hawaii: ['HI', "Hawai'i", 'Hawaiʻi'], Idaho: ['ID'],
  Illinois: ['IL'], Indiana: ['IN'], Iowa: ['IA'], Kansas: ['KS'], Kentucky: ['KY'],
  Louisiana: ['LA'], Maine: ['ME'], Maryland: ['MD'], Massachusetts: ['MA', 'Mass'],
  Michigan: ['MI'], Minnesota: ['MN'], Mississippi: ['MS'], Missouri: ['MO'],
  Montana: ['MT'], Nebraska: ['NE'], Nevada: ['NV'], 'New Hampshire': ['NH'],
  'New Jersey': ['NJ'], 'New Mexico': ['NM'], 'New York': ['NY'],
  'North Carolina': ['NC'], 'North Dakota': ['ND'], Ohio: ['OH'], Oklahoma: ['OK'],
  Oregon: ['OR'], Pennsylvania: ['PA'], 'Rhode Island': ['RI'],
  'South Carolina': ['SC'], 'South Dakota': ['SD'], Tennessee: ['TN'], Texas: ['TX'],
  Utah: ['UT'], Vermont: ['VT'], Virginia: ['VA'], Washington: ['WA'],
  'West Virginia': ['WV'], Wisconsin: ['WI'], Wyoming: ['WY'],
};

// ---- load + filter -----------------------------------------------------------------
const atlasPath = require.resolve('us-atlas/states-10m.json');
const atlas = JSON.parse(readFileSync(atlasPath, 'utf8'));
const usTopo = {
  ...atlas,
  objects: {
    states: {
      ...atlas.objects.states,
      geometries: atlas.objects.states.geometries.filter((g) => g.properties.name in META),
    },
  },
};
if (usTopo.objects.states.geometries.length !== 51) throw new Error('expected 51 geometries');

// ---- simplify on the topology ------------------------------------------------------
const out = await mapshaper.applyCommands(
  `-i in.json -simplify ${SIMPLIFY} keep-shapes -o out.json format=topojson`,
  { 'in.json': JSON.stringify(usTopo) },
);
const topo = JSON.parse(out['out.json']);
const objName = Object.keys(topo.objects)[0];
const obj = topo.objects[objName];
const features = topojson.feature(topo, obj).features;
const nation = topojson.merge(topo, obj.geometries);

// ---- project -----------------------------------------------------------------------
const projection = geoAlbersUsa().precision(0); // no resampling: identical shared edges
projection.fitWidth(WIDTH - 2 * MARGIN, { type: 'FeatureCollection', features });
const [[x0, y0], [x1, y1]] = geoPath(projection).bounds({ type: 'FeatureCollection', features });
const height = Math.ceil(y1 - y0 + 2 * MARGIN);
const [tx, ty] = projection.translate();
projection.translate([tx - x0 + MARGIN, ty - y0 + MARGIN]);
const VIEW_W = WIDTH + EXTRA_RIGHT;
const viewBox = `0 0 ${VIEW_W} ${height}`;

/** Projects a geometry into rings of rounded [x, y] points (rounded to 0.1). */
function rings(geometry) {
  const result = [];
  let cur = null;
  const r = (v) => Math.round(v * 10);
  const ctx = {
    moveTo(x, y) { cur = [[r(x), r(y)]]; result.push(cur); },
    lineTo(x, y) {
      const p = [r(x), r(y)];
      const last = cur[cur.length - 1];
      if (p[0] !== last[0] || p[1] !== last[1]) cur.push(p);
    },
    closePath() {},
    arc() {},
  };
  geoPath(projection, ctx)(geometry);
  return result
    .map((ring) => {
      const a = ring[0], b = ring[ring.length - 1];
      if (ring.length > 1 && a[0] === b[0] && a[1] === b[1]) ring.pop();
      return ring;
    })
    .filter((ring) => ring.length >= 3);
}

const ringArea = (ring) => {
  let s = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[(i + 1) % n];
    s += ax * by - bx * ay;
  }
  return Math.abs(s) / 200; // units are 0.1 px -> px^2
};

/** Drops tiny rings (always keeping the largest) and encodes as a compact relative path. */
function encode(rs) {
  const withArea = rs.map((ring) => ({ ring, area: ringArea(ring) }));
  const max = Math.max(...withArea.map((w) => w.area));
  const kept = withArea.filter((w) => w.area >= MIN_RING_AREA || w.area === max);
  const n = (v) => {
    const s = (v / 10).toString();
    return s.replace(/^(-?)0\./, '$1.');
  };
  // Join numbers with minimal separators: a '-' or a leading '.' after a number with a dot works as separator.
  const join = (nums) => {
    let s = '';
    let prev = '';
    for (const t of nums) {
      if (s === '') s = t;
      else if (t[0] === '-' || (t[0] === '.' && prev.includes('.'))) s += t;
      else s += ' ' + t;
      prev = t;
    }
    return s;
  };
  let d = '';
  for (const { ring } of kept) {
    const [sx, sy] = ring[0];
    d += 'M' + join([n(sx), n(sy)]);
    const deltas = [];
    for (let i = 1; i < ring.length; i++) {
      deltas.push(n(ring[i][0] - ring[i - 1][0]), n(ring[i][1] - ring[i - 1][1]));
    }
    d += 'l' + join(deltas) + 'z';
  }
  return { d, kept: kept.map((w) => w.ring) };
}

const round1 = (v) => Math.round(v * 10) / 10;

// ---- build regions -----------------------------------------------------------------
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const regions = features
  .map((f) => {
    const name = f.properties.name;
    const { d, kept } = encode(rings(f.geometry));
    const area = kept.reduce((s, ring) => s + ringArea(ring), 0);
    // Largest kept ring (viewBox units) plus any kept rings lying inside it (holes / lake islands).
    const units = kept.map((ring) => ring.map(([x, y]) => [x / 10, y / 10]));
    let li = 0;
    kept.forEach((ring, i) => { if (ringArea(ring) > ringArea(kept[li])) li = i; });
    const largestRing = units[li];
    const inner = units.filter((ring, i) => i !== li && pointInRings(ring[0][0], ring[0][1], [largestRing]));
    const region = {
      id: slug(name),
      name,
      aliases: META[name],
      group: name === 'District of Columbia' ? 'territory' : 'state',
      label: null,
      d,
    };
    if (area < MARKER_AREA) {
      const [cx, cy] = geoPath(projection).centroid(f);
      region.marker = [round1(cx), round1(cy)];
    }
    return { region, area, rings: units, pole: polylabel([largestRing, ...inner]) };
  })
  .sort((a, b) => a.region.name.localeCompare(b.region.name));

// ---- labels ------------------------------------------------------------------------
const layout = layoutLabels({
  width: VIEW_W,
  height,
  fontSize: LABEL_SIZE,
  regions: regions.map(({ region, rings: rs, pole }) => ({ id: region.id, name: region.name, rings: rs, pole, marker: region.marker })),
  overrides: LABEL_OVERRIDES,
  columns: LABEL_COLUMNS,
});
regions.forEach((r, i) => { r.region.label = layout[i].label; r.kind = layout[i].kind; });
if (process.env.LABEL_POLES) for (const r of regions) console.log(r.region.id, r.pole.map(round1).join(','), r.region.marker || '');
if (PREVIEW) {
  writeFileSync(PREVIEW, previewSvg({ width: VIEW_W, height, fontSize: LABEL_SIZE, regions: regions.map((r) => r.region), grid: +(process.env.PREVIEW_GRID || 0) }));
  console.log(`preview ${PREVIEW}`);
}
if (regions.some((r) => r.kind === 'failed')) throw new Error('label layout failed for some regions (see warnings)');
const warnings = validateLabels({ width: VIEW_W, height, fontSize: LABEL_SIZE, regions: regions.map((r) => r.region) });
for (const w of warnings) console.warn(`label warning: ${w}`);

const outline = encode(rings(nation)).d;

// ---- emit --------------------------------------------------------------------------
const q = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const line = ({ id, name, aliases, group, label, d, marker }) =>
  `    { id: ${q(id)}, name: ${q(name)}, aliases: [${aliases.map(q).join(', ')}], group: ${q(group)}, ` +
  `label: ${labelLiteral(label)}, d: ${q(d)}` +
  (marker ? `, marker: [${marker[0]}, ${marker[1]}]` : '') +
  ` },`;

const ts = `// GENERATED by scripts/build-usa.mjs — do not edit by hand. Run \`npm run data:usa\`.
// Source: us-atlas@3 states-10m.json (US Census Bureau cartographic boundaries, public domain),
// simplified with mapshaper (-simplify ${SIMPLIFY} keep-shapes, topology-preserving), projected with d3 geoAlbersUsa.
import type { Quiz } from '../types';

const quiz: Quiz = {
  id: 'usa/states',
  place: 'usa',
  list: 'states',
  title: 'USA',
  viewBox: ${q(viewBox)},
  labelSize: ${LABEL_SIZE},
  outline: ${q(outline)},
  regions: [
${regions.map((r) => line(r.region)).join('\n')}
  ],
};
export default quiz;
`;
if (/NaN|Infinity/.test(ts)) throw new Error('NaN/Infinity in output');
writeFileSync(OUT, ts);

const markers = regions.filter((r) => r.region.marker);
console.log(`wrote ${OUT}`);
console.log(`viewBox ${viewBox}; labelSize ${LABEL_SIZE}; ${regions.length} regions (${regions.filter((r) => r.region.group === 'state').length} states)`);
console.log(`markers: ${markers.map((r) => `${r.region.name} (${r.area.toFixed(0)}px²)`).join(', ')}`);
const { gzipSync } = await import('node:zlib');
console.log(`size ${Buffer.byteLength(ts)} B raw, ${gzipSync(ts).length} B gzip`);
for (const kind of ['inside', 'wrapped', 'overflow', 'callout', 'column']) {
  const ids = regions.filter((r) => r.kind === kind).map((r) => r.region.id);
  console.log(`labels ${kind}: ${ids.length}${ids.length && (kind === 'callout' || kind === 'column' || kind === 'overflow') ? ` (${ids.join(', ')})` : ''}`);
}
