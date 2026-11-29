// Static pre-rendering without a server: every quiz route gets its own index.html (title,
// description, Open Graph, a modulepreload for its map chunk), all built from the one app shell.
// Set VITE_SITE_URL (e.g. https://example.com) at build time to add canonical/og:url, og:image + sitemap.xml.
// For a sub-path host (GitHub Pages project site) build with `--base=/listem/`.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { DEFAULT_QUIZ, QUIZZES, SITE, dataFile, quizId } from './src/quizzes.meta';

interface Page {
  title: string;
  description: string;
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const text = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/**
 * STORY.md -> the "why?" dialog's paragraphs. The owner writes that file by hand; this only
 * formats it: blank lines split paragraphs, [text](url) is a link (new tab), a paragraph wrapped in
 * _underscores_ is the date line. HTML entities such as &nbsp; pass through; other HTML is escaped.
 */
const story = (md: string) =>
  md
    .trim()
    .split(/\r?\n\s*\r?\n/)
    .map((para) => {
      const p = para.replace(/\s*\r?\n\s*/g, ' ').trim();
      const when = /^_(.*)_$/.exec(p);
      const html = (when ? when[1] : p)
        .replace(/&(?![a-z]+;|#\d+;)/gi, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => `<a href="${attr(u)}" target="_blank" rel="noopener">${t}</a>`);
      return when ? `<p class="when">${html}</p>` : `<p>${html}</p>`;
    })
    .join('\n          ');

/**
 * Content-Security-Policy for the built pages (not dev: Vite's dev client injects inline code).
 * GitHub Pages can't set response headers, so it goes in a <meta>; that form ignores
 * frame-ancestors and report-uri. The one inline script (theme before first paint) is allowed by
 * its hash, computed from the built HTML so editing it never breaks the page. Inline style
 * attributes stay blocked; `el.style.x = …` from scripts is unaffected.
 */
const csp = (html: string) => {
  const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
    // Browsers normalise CRLF/CR to LF before hashing, so a Windows checkout must too.
    (m) => `'sha256-${createHash('sha256').update(m[1].replace(/\r\n?/g, '\n')).digest('base64')}'`,
  );
  return [
    "default-src 'self'",
    `script-src 'self' ${hashes.join(' ')}`.trim(),
    "style-src 'self'",
    "img-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join('; ');
};

function pages(): Plugin {
  let base = '/';
  let site = '';
  let outDir = 'dist';

  /** Fills the registry-driven parts of the shell (dev and build). */
  const shell = (html: string) => {
    const places = [...new Map(QUIZZES.map((q) => [q.place, q.name]))]
      .map(([p, name]) => `<button class="ctl" type="button" data-k="place" data-v="${attr(p)}">${text(name)}</button>`)
      .join('');
    const credits = [...new Set(QUIZZES.flatMap((q) => (q.credit ? [q.credit] : [])))]
      .map((c) => ` · <span>${c}</span>`)
      .join('');
    const why = story(readFileSync('STORY.md', 'utf8'));
    return html
      .replace('<!--places-->', places)
      .replace('<!--credits-->', credits)
      .replace(/<!--story:[^>]*-->/, why);
  };

  /**
   * One route's <head>: title, description, Open Graph, canonical, map-chunk preload.  is
   * the quiz's link-preview card in public/og/ (made by `npm run og`); previewers need an absolute
   * URL, so it is only added when VITE_SITE_URL is set.
   */
  const head = (html: string, page: Page, path: string, preload: string, image: string) => {
    // Trailing slash: each route is a folder with an index.html, and hosts redirect /x to /x/.
    const url = site && site + base + (path && path + '/');
    const img = site && site + base + image;
    const tags = [
      `<meta property="og:type" content="website" />`,
      `<meta property="og:site_name" content="${attr(SITE.name)}" />`,
      `<meta property="og:title" content="${attr(page.title)}" />`,
      `<meta property="og:description" content="${attr(page.description)}" />`,
      url && `<meta property="og:url" content="${attr(url)}" />`,
      url && `<link rel="canonical" href="${attr(url)}" />`,
      img && `<meta property="og:image" content="${attr(img)}" />`,
      img && `<meta property="og:image:width" content="1200" />`,
      img && `<meta property="og:image:height" content="630" />`,
      img && `<meta property="og:image:alt" content="${attr(page.title)}" />`,
      img && `<meta name="twitter:card" content="summary_large_image" />`,
      preload && `<link rel="modulepreload" crossorigin href="${attr(base + preload)}" />`,
    ].filter(Boolean);
    return html
      .replace(/<title>[^<]*<\/title>/, `<title>${text(page.title)}</title>`)
      .replace(/(<meta name="description" content=")[^"]*/, `$1${attr(page.description)}`)
      .replace('</head>', `  ${tags.join('\n    ')}\n  </head>`);
  };

  return {
    name: 'listem-pages',
    enforce: 'post',
    // Editing STORY.md reloads the dev page.
    handleHotUpdate({ file, server }) {
      if (file.replace(/\\/g, '/').endsWith('/STORY.md')) {
        server.ws.send({ type: 'full-reload' });
        return [];
      }
    },
    configResolved(config) {
      base = config.base;
      outDir = config.build.outDir;
      // URL() lowercases the host (CI passes the owner name as typed: "Eadhunath.github.io").
      const raw = (config.env.VITE_SITE_URL ?? '').trim();
      site = raw && new URL(raw).href.replace(/\/+$/, '');
    },
    transformIndexHtml: {
      order: 'pre',
      handler: shell,
    },
    generateBundle(_, bundle) {
      const index = bundle['index.html'];
      if (index?.type !== 'asset') this.error('index.html missing from the bundle');
      const built = String(index.source);
      const shellHtml = built.replace(
        '<meta charset="utf-8" />',
        `$&\n    <meta http-equiv="Content-Security-Policy" content="${attr(csp(built))}" />`,
      );
      if (shellHtml === built) this.error('CSP not added: <meta charset="utf-8" /> not found');
      const chunkOf = (q: (typeof QUIZZES)[number]) => {
        const file = '/' + dataFile(q);
        const chunk = Object.values(bundle).find(
          (c) => c.type === 'chunk' && c.facadeModuleId?.replace(/\\/g, '/').endsWith(file),
        );
        if (!chunk) this.error(`no chunk for ${file}`);
        return chunk.fileName;
      };
      const imageOf = (q: (typeof QUIZZES)[number]) => {
        const file = `og/${q.place}-${q.list}.png`;
        if (!existsSync(`public/${file}`)) this.error(`public/${file} missing: run npm run og`);
        return file;
      };

      // `/` usually shows the default quiz (first visit), so it preloads that map.
      const fallback = QUIZZES.find((q) => quizId(q) === DEFAULT_QUIZ) ?? QUIZZES[0];
      index.source = head(shellHtml, SITE, '', chunkOf(fallback), imageOf(fallback));
      for (const q of QUIZZES) {
        this.emitFile({
          type: 'asset',
          fileName: `${quizId(q)}/index.html`,
          source: head(shellHtml, q, quizId(q), chunkOf(q), imageOf(q)),
        });
      }

      if (site) {
        const locs = ['', ...QUIZZES.map((q) => quizId(q) + '/')].map(
          (p) => `  <url><loc>${text(site + base + p)}</loc></url>`,
        );
        this.emitFile({
          type: 'asset',
          fileName: 'sitemap.xml',
          source:
            '<?xml version="1.0" encoding="UTF-8"?>\n' +
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
            `${locs.join('\n')}\n</urlset>\n`,
        });
      }
    },
    // public/ files are copied verbatim; fix up the ones that depend on the host.
    async writeBundle() {
      // robots.txt: point crawlers at the sitemap (needs an absolute URL, so only with a site).
      if (site) {
        const robots = join(outDir, 'robots.txt');
        const txt = (await readFile(robots, 'utf8')).trimEnd();
        await writeFile(robots, `${txt}\n\nSitemap: ${site + base}sitemap.xml\n`);
      }
      // 404.html: point its root-absolute links at the base.
      if (base !== '/') {
        const file = join(outDir, '404.html');
        const html = await readFile(file, 'utf8');
        await writeFile(file, html.replace(/(href|src)="\//g, `$1="${base}`));
      }
    },
  };
}

export default defineConfig({
  appType: 'spa', // dev/preview serve the shell on /india/states etc.
  plugins: [pages()],
});
