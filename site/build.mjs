// Static site generator for the image-to-game guide.
// Usage: node site/build.mjs            (from the repo root, or from site/)
// Output: ../docs  (GitHub Pages root; relative URLs only)
//
// Inputs:
//   ../guide/*.md           tutorial chapters (YAML front matter: title, order, summary, figures)
//                           falls back to site/fixtures/*.md while guide/ has no chapters
//   site/media/*            images and the hero film (already <= budget; copied as-is)
//   site/fonts/*            self-hosted woff2 + OFL licence texts
//   site/src/site.css|js    site styles and the small progressive-enhancement script
//   ../game/dist  (or $GAME_DIST) the built game; copied to docs/play/
//   ../LICENSE, ../ASSETS-LICENSE.md  printed on the credits block of the home page
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';
import YAML from 'yaml';

const SITE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SITE, '..');
const OUT = path.join(REPO, 'docs');
const MEDIA = path.join(SITE, 'media');
const errors = [];
const warnings = [];
// alt text per media file (site/figure-alt.json); figures use it, never the caption
const altMap = JSON.parse(fs.readFileSync(path.join(SITE, 'figure-alt.json'), 'utf8'));

const rel = (p) => path.relative(REPO, p) || '.';
const esc = (s = '') =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const stripTags = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
const slugify = (s) =>
  stripTags(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'section';

// ---------- image dimensions (PNG / JPEG / WebP) without dependencies ----------
function imageSize(buf) {
  if (buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a')
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
        return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
      i += 2 + len;
    }
  }
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const fourcc = buf.toString('ascii', 12, 16);
    if (fourcc === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
    if (fourcc === 'VP8L') {
      const b0 = buf[21], b1 = buf[22], b2 = buf[23], b3 = buf[24];
      return { w: 1 + (((b1 & 0x3f) << 8) | b0), h: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) };
    }
    if (fourcc === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
  }
  return null;
}
const dimCache = new Map();
function dims(name) {
  if (!dimCache.has(name)) {
    const d = imageSize(fs.readFileSync(path.join(MEDIA, name)));
    if (!d) errors.push(`cannot read image size: media/${name}`);
    dimCache.set(name, d || { w: 16, h: 9 });
  }
  return dimCache.get(name);
}

// Resolve a figure/image reference to a file in site/media. Accepts "media/x.webp",
// "site/media/x.webp", "../media/x.webp", or a bare file name.
function mediaName(src) {
  if (/^(https?:|data:|mailto:)/.test(src)) return null;
  const clean = src.split(/[?#]/)[0];
  const name = path.basename(clean);
  if (!fs.existsSync(path.join(MEDIA, name))) {
    errors.push(`missing media file for reference "${src}" (expected site/media/${name})`);
    return null;
  }
  return name;
}

// ---------- chapters ----------
function loadChapters(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.md') && !f.startsWith('_'))
    .sort()
    .map((file) => {
      const raw = fs.readFileSync(path.join(dir, file), 'utf8');
      const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
      let fm = {};
      if (m) {
        try { fm = YAML.parse(m[1]) || {}; } catch (e) { errors.push(`bad front matter in ${file}: ${e.message}`); }
      }
      const body = m ? raw.slice(m[0].length) : raw;
      const slug = file.replace(/\.md$/, '');
      const num = (slug.match(/^(\d+)/) || [])[1];
      const figures = (fm.figures || []).map((f) => (typeof f === 'string' ? { src: f } : f));
      return {
        slug,
        file,
        title: fm.title || (body.match(/^#\s+(.+)$/m) || [])[1] || slug,
        order: Number(fm.order ?? num ?? 999),
        summary: fm.summary || '',
        figures,
        body,
      };
    })
    .sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug));
}

const guideDir = path.join(REPO, 'guide');
const guideHasChapters = fs.existsSync(guideDir) && fs.readdirSync(guideDir).some((f) => f.endsWith('.md'));
const chapterDir = guideDir;
const chapters = loadChapters(chapterDir);
const chapterSlugs = new Set(chapters.map((c) => c.slug));
console.log(`chapters: ${chapters.length} from guide/`);
if (!guideHasChapters) errors.push('guide/ has no chapters');
if (chapters.length < 10) warnings.push(`only ${chapters.length} chapter(s) found; plan expects 10 (00..09)`);

// ---------- markdown ----------
const md = new Marked({ gfm: true });

function renderFigure(fig, root, altFallback) {
  const name = mediaName(fig.src);
  if (!name) return '';
  const d = dims(name);
  const alt = fig.alt || altMap[name] || '';
  if (!alt) errors.push(`figure ${fig.src} has no alt text (add it to site/figure-alt.json)`);
  const cap = fig.caption ? `<figcaption>${esc(fig.caption)}</figcaption>` : '';
  return `<figure class="fig"><img src="${root}media/${name}" alt="${esc(alt)}" width="${d.w}" height="${d.h}" loading="lazy" decoding="async">${cap}</figure>`;
}

function transformBody(chapter, root) {
  // drop the first H1 (the page title is rendered by the template)
  let src = chapter.body.replace(/^\s*#\s+.+\r?\n?/, '');
  let html = md.parse(src, { async: false });

  // headings get ids (for in-page anchors)
  const seen = new Map();
  html = html.replace(/<h([23])>([\s\S]*?)<\/h\1>/g, (_, lvl, inner) => {
    let id = slugify(inner);
    const n = seen.get(id) || 0;
    seen.set(id, n + 1);
    if (n) id = `${id}-${n + 1}`;
    return `<h${lvl} id="${id}">${inner}</h${lvl}>`;
  });

  // images -> media/ under the page root
  html = html.replace(/<img([^>]*?)src="([^"]+)"([^>]*)>/g, (all, pre, src2, post) => {
    if (/^(https?:|data:)/.test(src2)) return all;
    const name = mediaName(src2);
    if (!name) return all;
    const d = dims(name);
    const alt = (all.match(/alt="([^"]*)"/) || [])[1] || altMap[name] || '';
    if (!alt) errors.push(`image ${src2} in ${chapter.file} has no alt text`);
    const keepAlt = /alt="/.test(pre + post) ? '' : ` alt="${esc(alt)}"`;
    return `<img${pre}src="${root}media/${name}"${keepAlt}${post.replace(/\s*(width|height)="[^"]*"/g, '')} width="${d.w}" height="${d.h}" loading="lazy" decoding="async">`;
  });

  // links to other chapters: NN-slug.md -> NN-slug.html
  html = html.replace(/href="([^"#:]+?)\.md(#[^"]*)?"/g, (all, base, frag = '') => {
    const target = path.posix.basename(base);
    if (!chapterSlugs.has(target)) warnings.push(`${chapter.file} links to unknown chapter ${base}.md`);
    return `href="${base}.html${frag}"`;
  });

  // "What can go wrong" blockquotes become warning boxes
  html = html.replace(/<blockquote>([\s\S]*?)<\/blockquote>/g, (all, inner) => {
    if (!/<p>\s*<strong>\s*What can go wrong\s*(?:<\/strong>|:)/i.test(inner)) return all;
    const cleaned = inner.replace(/<p>\s*<strong>\s*What can go wrong\s*:?\s*<\/strong>\s*/i, '<p class="warn-title">What can go wrong</p>\n<p>');
    return `<aside class="warn" aria-label="What can go wrong">${cleaned.replace(/<p>\s*<\/p>/g, '')}</aside>`;
  });

  // local links must not be root-relative (breaks under /<repo>/)
  return html;
}

// ---------- templates ----------
function page({ root, title, description, body, bodyClass = '', head = '' }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="icon" href="data:,">
<link rel="stylesheet" href="${root}assets/site.css">
${head}</head>
<body class="${bodyClass}">
<a class="skip" href="#main">Skip to content</a>
<header class="site-header">
  <a class="brand" href="${root}index.html">Image to Game</a>
  <nav class="site-nav" aria-label="Main">
    <a href="${root}index.html#play">Play</a>
    <a href="${root}guide/index.html">Guide</a>
    <a href="${root}index.html#credits">Credits</a>
  </nav>
</header>
<main id="main">
${body}
</main>
<footer class="site-footer">
  <p>Relic Zero is a small browser platformer built from one image. Code and artwork: MIT. Artwork generated locally with Ming models. <a href="${root}index.html#credits">Licence and credits</a>.</p>
</footer>
<script src="${root}assets/site.js" defer></script>
</body>
</html>
`;
}

const chapterHref = (slug, root) => (chapterSlugs.has(slug) ? `${root}guide/${slug}.html` : `${root}guide/index.html`);
const pad = (n) => String(n).padStart(2, '0');

function homePage() {
  const root = '';
  const figs = {
    original: { src: 'relic-zero-original.webp', alt: 'The single generated image: a jungle temple ruin at dusk, with waterfalls and a stone path.' },
    layers: [
      ['layer-sky.webp', 'Sky'],
      ['layer-far.webp', 'Far mountains'],
      ['layer-mid.webp', 'Midground ruins'],
      ['layer-terrain.webp', 'Terrain'],
      ['layer-fore.webp', 'Foreground'],
    ],
    scenes: [
      ['scene1-jungle-ruins.webp', 'Scene 1: jungle ruins with a crystal relic and a crawler enemy.'],
      ['scene2-waterfall-ruins.webp', 'Scene 2: waterfall ruins over a turquoise pool.'],
      ['scene3-temple-summit.webp', 'Scene 3: temple summit with a purple door.'],
    ],
    hero: { src: 'hero-frames.webp', alt: 'Side-view sprite sheets of the hero: run, idle, jump, fall, land, hurt, win.' },
    game: { src: 'gameplay-frame.webp', alt: 'Relic Zero in play: the hero on the jungle floor.' },
  };
  const cell = (num, inner, caption, slug, label) => `
      <li class="cell">
        <p class="cell-num">Step ${num}</p>
        ${inner}
        <p class="cell-cap">${caption}</p>
        <p class="cell-link"><a href="${chapterHref(slug, root)}">${esc(label)} &rarr;</a></p>
      </li>`;
  const img = (name, alt, extra = '') => {
    const n = mediaName(name);
    const d = n ? dims(n) : { w: 16, h: 9 };
    return `<img src="media/${name}" alt="${esc(alt)}" width="${d.w}" height="${d.h}" loading="lazy" decoding="async"${extra}>`;
  };
  const layersHtml = `<div class="exploded" role="img" aria-label="The scene split into five layers: sky, far mountains, midground ruins, terrain and foreground.">${figs.layers
    .map(([n, a], i) => `<img src="media/${n}" alt="" style="--i:${i}" loading="lazy" decoding="async">`)
    .join('')}</div>`;
  const scenesHtml = `<div class="stack">${figs.scenes.map(([n, a]) => img(n, a)).join('')}</div>`;

  const strip = [
    cell(1, `<figure class="cell-fig">${img(figs.original.src, figs.original.alt)}</figure>`,
      'One prompt, one image from Ming Image 0.2 Design.', '02-generate', 'Generate the scene'),
    cell(2, layersHtml, 'Ming Layer cuts the image into five transparent layers.', '03-split-into-layers', 'Split into layers'),
    cell(3, scenesHtml, 'Two more scenes, joined into one 7680 px level.', '08-grow-the-world', 'Grow the world'),
    cell(4, `<figure class="cell-fig">${img(figs.hero.src, figs.hero.alt)}</figure>`,
      'The hero, animated from side-view sprite sheets.', '07-animate-the-hero', 'Animate the hero'),
    cell(5, `<figure class="cell-fig">${img(figs.game.src, figs.game.alt)}</figure>`,
      'The same assets, running in a Canvas 2D engine.', '06-the-engine', 'Build the engine'),
  ].join('');

  const licText = (() => {
    const lic = path.join(REPO, 'LICENSE');
    return fs.existsSync(lic) ? fs.readFileSync(lic, 'utf8') : (warnings.push('LICENSE not found'), '');
  })();
  const assetLic = (() => {
    const f = path.join(REPO, 'ASSETS-LICENSE.md');
    return fs.existsSync(f) ? md.parse(fs.readFileSync(f, 'utf8').replace(/^#\s+.+\r?\n/, ''), { async: false }) : '';
  })();

  const body = `
<section class="hero" aria-labelledby="hero-h">
  <div class="hero-grid">
    <div class="hero-copy">
      <h1 id="hero-h" class="hero-line">This whole game was <span class="amber">one</span> image.</h1>
      <p class="hero-sub">Relic Zero is a small browser platformer. Ming Image 0.2 Design drew one side-scrolling scene, Ming Layer cut it into layers, and a guide shows how to make the same kind of game from your own image.</p>
      <div class="cta">
        <a class="btn btn-red" href="#play">Play it</a>
        <a class="btn btn-line" href="guide/index.html">Build your own</a>
      </div>
    </div>
    <figure class="hero-frame">
      <video class="hero-film" autoplay muted loop playsinline preload="metadata" controls
        poster="media/relic-zero-film-poster.jpg"
        aria-label="43-second film: gameplay, the one image it came from, its layers, the three scenes, the hero frames, and the full run.">
        <source src="media/relic-zero-film.mp4" type="video/mp4">
      </video>
      <figcaption>The launch film, made with HyperFrames (43 s, silent).</figcaption>
    </figure>
  </div>
</section>

<section class="pipeline section" aria-labelledby="pipe-h">
  <h2 id="pipe-h">From one image to a playable level</h2>
  <p class="lead">Every picture below comes from the same pipeline. Each one links to the chapter that makes it.</p>
  <ol class="strip">${strip}
  </ol>
</section>

<section id="play" class="play section" aria-labelledby="play-h">
  <h2 id="play-h">Play</h2>
  <p class="lead">The game runs right here in your browser. Click to start, then use the keys.</p>
  <div class="player" data-src="play/index.html">
    <button class="player-poster" type="button" aria-label="Start Relic Zero in this page">
      ${img(figs.game.src, figs.game.alt)}
      <span class="btn btn-red">Click to play</span>
    </button>
    <noscript><p><a href="play/index.html">Open the game</a></p></noscript>
  </div>
  <p class="keys"><b>A/D</b> or <b>&larr;/&rarr;</b> move &middot; <b>Space/W/&uarr;</b> jump &middot; land on guardians to disable them &middot; <b>Esc</b> pause &middot; <b>R</b> restart &middot; <b>M</b> mute.
  <a href="play/index.html">Open the game full page</a>.</p>
</section>

<section class="build section" aria-labelledby="build-h">
  <h2 id="build-h">Build your own</h2>
  <p class="lead">The guide walks through the same tools with your own image: one prompt, one generated scene, the layer split, cleanup, terrain, the engine, an animated hero, more scenes, and a shipped package with a launch film.</p>
  <p><a class="btn btn-line" href="guide/index.html">Open the guide</a></p>
</section>

<section id="credits" class="credits section" aria-labelledby="credits-h">
  <h2 id="credits-h">Licence and credits</h2>
  <p>Code and artwork are MIT. The artwork was generated locally with the Ming models
  (inclusionAI/Ming-Image-0.2-Design and its Layer variant, both MIT). No model weights are distributed.
  The guide text and the film are part of the same project.</p>
  <details><summary>MIT licence (code)</summary><pre class="licence">${esc(licText)}</pre></details>
  <details><summary>Artwork licence</summary><div class="prose licence-md">${assetLic}</div></details>
</section>`;

  return page({
    root,
    title: 'Image to Game: this whole game was one image',
    description: 'Relic Zero is a browser platformer built from one AI-generated image. Watch the film, play it, and follow the guide to build your own.',
    body,
    bodyClass: 'home',
    head: `<link rel="preload" href="${root}assets/fonts/archivo-black-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>\n`,
  });
}

function guideIndexPage() {
  const root = '../';
  const items = chapters
    .map((c) => `<li><span class="num">${pad(c.order)}</span><div><a href="${c.slug}.html">${esc(c.title)}</a><p>${esc(c.summary)}</p></div></li>`)
    .join('\n');
  const body = `
<div class="guide-index section">
  <p class="kicker">Guide</p>
  <h1>Build a game from one image</h1>
  <p class="lead">Ten short chapters. You start with a prompt and end with a packaged browser game and a launch film. Every command runs against the repo layout, and every number comes from the measured runs.</p>
  <ol class="chapter-list">
${items}
  </ol>
</div>`;
  return page({
    root,
    title: 'Guide · Image to Game',
    description: 'Step-by-step guide: from one prompt to a playable, shippable browser game.',
    body,
    bodyClass: 'guide',
  });
}

function chapterPage(c, i) {
  const root = '../';
  const prev = chapters[i - 1];
  const next = chapters[i + 1];
  const figs = c.figures.map((f) => renderFigure(f, root, c.title)).join('\n');
  const html = transformBody(c, root);
  const navItems = chapters
    .map((x) => `<li><a href="${x.slug}.html"${x.slug === c.slug ? ' aria-current="page"' : ''}><span class="num">${pad(x.order)}</span>${esc(x.title)}</a></li>`)
    .join('\n');
  const options = chapters
    .map((x) => `<option value="${x.slug}.html"${x.slug === c.slug ? ' selected' : ''}>${pad(x.order)} ${esc(x.title)}</option>`)
    .join('');
  const prevNext = `<nav class="prevnext" aria-label="Chapter steps">
    ${prev ? `<a class="pn prev" href="${prev.slug}.html"><span>Previous</span>${esc(prev.title)}</a>` : '<span></span>'}
    ${next ? `<a class="pn next" href="${next.slug}.html"><span>Next</span>${esc(next.title)}</a>` : '<span></span>'}
  </nav>`;
  const body = `
<div class="guide-layout">
  <aside class="guide-nav" aria-label="Chapters">
    <p class="kicker"><a href="index.html">Guide</a></p>
    <ol>${navItems}</ol>
  </aside>
  <div class="guide-main">
    <label class="chapter-select-wrap">Chapter
      <select class="chapter-select" aria-label="Choose a chapter">${options}</select>
    </label>
    <article class="prose">
      <p class="kicker">Chapter ${pad(c.order)}</p>
      <h1>${esc(c.title)}</h1>
      ${c.summary ? `<p class="lead">${esc(c.summary)}</p>` : ''}
      ${figs}
      ${html}
    </article>
    ${prevNext}
  </div>
</div>`;
  return page({
    root,
    title: `${c.title} · Image to Game guide`,
    description: c.summary || c.title,
    body,
    bodyClass: 'guide chapter',
  });
}

function notFoundPage() {
  return page({
    root: '',
    title: 'Page not found · Image to Game',
    description: 'This page does not exist.',
    body: `<div class="section narrow"><p class="kicker">404</p><h1>Page not found</h1><p class="lead">The link may be old. Start from the home page or the guide.</p><p><a class="btn btn-line" href="index.html">Home</a> <a class="btn btn-line" href="guide/index.html">Guide</a></p></div>`,
    bodyClass: 'notfound',
  });
}

// ---------- write ----------
function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else if (!e.name.startsWith('.')) fs.copyFileSync(s, d);
  }
}
function write(rel_, content) {
  const p = path.join(OUT, rel_);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

// assets
copyDir(path.join(SITE, 'src'), path.join(OUT, 'assets'));
copyDir(path.join(SITE, 'fonts'), path.join(OUT, 'assets', 'fonts'));
copyDir(MEDIA, path.join(OUT, 'media'));

// the game
const gameEnv = process.env.GAME_DIST;
const gameDir = gameEnv ? path.resolve(gameEnv) : path.join(REPO, 'game', 'dist');
if (fs.existsSync(path.join(gameDir, 'index.html'))) {
  copyDir(gameDir, path.join(OUT, 'play'));
  console.log(`game: copied ${gameEnv ? '$GAME_DIST' : 'game/dist'} -> docs/play/`);
} else {
  errors.push('no game build found: set GAME_DIST or build game/ into game/dist (index.html required)');
}

// pages
write('index.html', homePage());
write('guide/index.html', guideIndexPage());
chapters.forEach((c, i) => write(`guide/${c.slug}.html`, chapterPage(c, i)));
write('404.html', notFoundPage());

// report on media/ usage
const usedMedia = new Set(fs.readdirSync(MEDIA));
const pagesText = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.isDirectory()) walk(path.join(d, e.name));
    else if (e.name.endsWith('.html')) pagesText.push(fs.readFileSync(path.join(d, e.name), 'utf8'));
  }
})(OUT);
const all = pagesText.join('\n');
const unused = [...usedMedia].filter((f) => !all.includes(f));
if (unused.length) warnings.push(`media not referenced by any page: ${unused.join(', ')}`);

for (const [name] of Object.entries(altMap)) if (!fs.existsSync(path.join(MEDIA, name))) warnings.push(`figure-alt.json names a missing file: ${name}`);
const pageCount = 2 + chapters.length + 1;
const bytes = (function size(d) {
  let s = 0;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    s += e.isDirectory() ? size(p) : fs.statSync(p).size;
  }
  return s;
})(OUT);
console.log(`pages: ${pageCount} (index, guide index, ${chapters.length} chapters, 404)`);
console.log(`docs: ${rel(OUT)}  ${(bytes / 1024 / 1024).toFixed(2)} MiB`);
for (const w of warnings) console.log(`warning: ${w}`);
for (const e of errors) console.error(`error: ${e}`);
if (errors.length) {
  console.error(`build FAILED with ${errors.length} error(s)`);
  process.exit(1);
}
console.log('build OK');
