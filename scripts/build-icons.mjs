// Generates the brand assets in public/ from one description of the mark. Run: npm run icons
//
// The mark is a list: three rows, each an apostrophe for a bullet (the one in "list 'em") and a
// bar for the name. The rows together make an E; the bullets and the bottom bar are in --accent
// and make an L inside it, the rest is in --text: L, E, "list 'em". It is drawn from round-capped strokes only, so
// the same geometry gives the SVG favicon and, through the tiny rasteriser below, the PNG that
// iOS wants. No dependencies. The header in index.html inlines the same strokes without the
// tile, coloured from the tokens so they follow the theme: keep the two in step.
//
//   public/favicon.svg           browser tab
//   public/apple-touch-icon.png  iOS home screen (180px, full bleed: iOS rounds the corners)
//   public/logo.svg              mark and name on a tile, for the README (link previews: build-og.mjs)
//   public/icon-192.png, icon-512.png, manifest.webmanifest
//                                Android home screen. Full bleed, so the same file is also the
//                                maskable icon: the mark sits inside the 80% safe circle.

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const pub = resolve(dirname(fileURLToPath(import.meta.url)), '../public');

// Colours: the dark palette in src/tokens.css. The tile does not follow the theme.
const BG = '#323437';
const TEXT = '#d1d0c5';
const ACCENT = '#e2b714';
const FONT = "ui-monospace, 'SF Mono', 'Cascadia Mono', 'Roboto Mono', Menlo, Consolas, monospace";

// ---- the mark, on a 32 x 32 grid -----------------------------------------------------
const SIZE = 32;
const RADIUS = 7; // tile corner
const STROKE = 3;
const ROWS = [
  { y: 8, end: 25, bar: TEXT },
  { y: 16, end: 21, bar: TEXT },
  { y: 24, end: 25, bar: ACCENT }, // the foot of the L
];
const STROKES = ROWS.flatMap(({ y, end, bar }) => [
  { color: ACCENT, points: [[9, y - 1.25], [8, y + 1.25]] }, // apostrophe bullet
  { color: bar, points: [[14.5, y], [end, y]] }, // the name
]);

const d = (points) => points.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');
const markPaths = STROKES.map((s) => `<path d="${d(s.points)}" stroke="${s.color}"/>`).join('');
const mark = `<g fill="none" stroke-width="${STROKE}" stroke-linecap="round">${markPaths}</g>`;

const favicon =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}">` +
  `<rect width="${SIZE}" height="${SIZE}" rx="${RADIUS}" fill="${BG}"/>${mark}</svg>
`;

// The name is live text in the system monospace stack, as in the app: no font is shipped.
// textLength pins its width, which otherwise differs between monospace fonts.
const logo =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 120" role="img" aria-label="list 'em">` +
  `<rect width="420" height="120" rx="20" fill="${BG}"/>` +
  `<g transform="translate(22 20) scale(2.5)">${mark}</g>` +
  `<text x="116" y="79" textLength="270" font-family="${FONT}" font-size="60" fill="${TEXT}">` +
  `list <tspan fill="${ACCENT}">’</tspan>em</text></svg>
`;

// ---- rasteriser: round-capped strokes on a flat tile, 4 x 4 supersampled ------------------
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function distToSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

function colorAt(x, y) {
  let hit = BG;
  for (const s of STROKES) {
    for (let i = 1; i < s.points.length; i++) {
      if (distToSegment(x, y, s.points[i - 1], s.points[i]) <= STROKE / 2) hit = s.color;
    }
  }
  return rgb(hit);
}

function raster(px) {
  const SS = 4;
  const rows = Buffer.alloc(px * (1 + px * 3)); // each row: filter byte 0, then RGB
  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      const sum = [0, 0, 0];
      for (let j = 0; j < SS; j++) {
        for (let i = 0; i < SS; i++) {
          const c = colorAt(((x + (i + 0.5) / SS) * SIZE) / px, ((y + (j + 0.5) / SS) * SIZE) / px);
          for (let k = 0; k < 3; k++) sum[k] += c[k];
        }
      }
      const o = y * (1 + px * 3) + 1 + x * 3;
      for (let k = 0; k < 3; k++) rows[o + k] = Math.round(sum[k] / (SS * SS));
    }
  }
  return png(px, rows);
}

// ---- PNG encoder (8-bit RGB, no alpha) -----------------------------------------------------
const CRC = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  let crc = 0xffffffff;
  for (const byte of body) crc = CRC[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, body.length + 4);
  return out;
}

function png(px, rows) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(px, 0);
  head.writeUInt32BE(px, 4);
  head.set([8, 2, 0, 0, 0], 8); // bit depth 8, colour type 2 (RGB)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---- write ---------------------------------------------------------------------------
const files = {
  'favicon.svg': favicon,
  'logo.svg': logo,
  'apple-touch-icon.png': raster(180),
  'icon-192.png': raster(192),
  'icon-512.png': raster(512),
  // Paths are relative to the manifest, so it works at / and under a sub-path (/listem/).
  'manifest.webmanifest':
    JSON.stringify(
      {
        name: 'listem',
        short_name: 'listem',
        description: 'A minimalist typing game: name every state, county, prefecture or country on the map.',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: BG,
        theme_color: BG,
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      null,
      2,
    ) + '\n',
};
for (const [name, data] of Object.entries(files)) {
  writeFileSync(resolve(pub, name), data);
  console.log(`${name}  ${data.length} bytes`);
}
