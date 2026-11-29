// Generates the link-preview images (og:image) in public/og/, one per quiz. Run: npm run og
//
// Each card is the wordmark and "name the <list> / of <Place>" on the left and the quiz's own map
// on the right, part-filled in --accent like a run in progress. Dark palette only. Run by hand when
// a quiz is added or a map changes shape; the PNGs are committed, so builds stay dependency-free.
//
// Rasterising text without dependencies is not worth writing, so the SVG is screenshotted by a
// local Chrome or Edge in headless mode (set CHROME to a browser path to override). Text uses the
// system monospace stack, as in the app.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public/og');
const W = 1200;
const H = 630;

// Dark palette in src/tokens.css.
const BG = '#323437';
const TEXT = '#d1d0c5';
const FAINT = '#45474b';
const ACCENT = '#e2b714';
const FONT = "ui-monospace, 'SF Mono', 'Cascadia Mono', 'Roboto Mono', Menlo, Consolas, monospace";

const browser = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p) => p && existsSync(p));
if (!browser) throw new Error('No Chrome or Edge found; set CHROME to a browser executable.');

/** A generated quiz data module, loaded without a TypeScript toolchain (it is plain data). */
async function loadQuiz(file) {
  const src = readFileSync(file, 'utf8')
    .replace(/^import .*$/m, '')
    .replace(/const quiz: Quiz =/, 'const quiz =');
  return (await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'))).default;
}

/** "listem · name the states of the USA" -> ["name the states", "of the USA"], from the registry. */
function taglines() {
  const meta = readFileSync(join(root, 'src/quizzes.meta.ts'), 'utf8');
  const lines = {};
  for (const m of meta.matchAll(/place: '([^']+)',[\s\S]*?list: '([^']+)',[\s\S]*?title: '([^']+)'/g)) {
    const [, place, list, title] = m;
    const t = /· (name the .+?) (of .+)$/.exec(title);
    if (!t) throw new Error(`can't split the title "${title}"`);
    lines[`${place}/${list}`] = [t[1], t[2]];
  }
  return lines;
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

// About 60% named, the same every run.
const named = (id) => [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 10 < 6;

const mark =
  `<g fill="none" stroke-width="3" stroke-linecap="round">` +
  `<path d="M9 6.75L8 9.25M9 14.75L8 17.25M9 22.75L8 25.25M14.5 24L25 24" stroke="${ACCENT}"/>` +
  `<path d="M14.5 8L25 8M14.5 16L21 16" stroke="${TEXT}"/></g>`;

function card(quiz, [line1, line2]) {
  const regions = quiz.regions
    .map((r) => `<path d="${r.d}" fill="${named(r.id) ? ACCENT : FAINT}"/>`)
    .join('');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">` +
    `<rect width="${W}" height="${H}" fill="${BG}"/>` +
    `<g transform="translate(80 175) scale(4)">${mark}</g>` +
    `<text x="228" y="260" font-family="${FONT}" font-size="76" fill="${TEXT}">list <tspan fill="${ACCENT}">’</tspan>em</text>` +
    `<text font-family="${FONT}" font-size="40" fill="${TEXT}">` +
    `<tspan x="88" y="385">${esc(line1)}</tspan><tspan x="88" y="435">${esc(line2)}</tspan></text>` +
    `<svg x="640" y="40" width="520" height="550" viewBox="${quiz.viewBox}" preserveAspectRatio="xMidYMid meet">` +
    `<g stroke="${BG}" stroke-width="1.2" stroke-linejoin="round">${regions}</g></svg>` +
    `</svg>`
  );
}

const lines = taglines();
const tmp = mkdtempSync(join(tmpdir(), 'listem-og-'));
mkdirSync(outDir, { recursive: true });
try {
  for (const file of readdirSync(join(root, 'src/data')).filter((f) => f.endsWith('.ts'))) {
    const quiz = await loadQuiz(join(root, 'src/data', file));
    const tagline = lines[quiz.id];
    if (!tagline) throw new Error(`${quiz.id} is not in src/quizzes.meta.ts`);
    const page = join(tmp, `${quiz.place}-${quiz.list}.html`);
    writeFileSync(page, `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;overflow:hidden}svg{display:block}</style>${card(quiz, tagline)}`);
    const png = join(outDir, `${quiz.place}-${quiz.list}.png`);
    execFileSync(browser, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      `--window-size=${W},${H}`,
      `--user-data-dir=${join(tmp, 'profile')}`,
      `--screenshot=${png}`,
      pathToFileURL(page).href,
    ], { stdio: 'ignore' });
    console.log(`og/${quiz.place}-${quiz.list}.png  ${statSync(png).size} bytes`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
