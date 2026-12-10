// Link checker for the generated docs/ tree.
// Usage: node site/check_links.mjs [docs-dir]
// Checks every href / src / poster / srcset entry and CSS url() in the output:
//  - relative targets must exist (directories need index.html)
//  - #fragments must match an id or name in the target page
//  - root-relative paths (/x) are errors: they break under /<repo-name>/ on GitHub Pages
// External http(s), mailto, tel and data: URLs are counted and skipped (no network access).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = path.dirname(fileURLToPath(import.meta.url));
const DOCS = path.resolve(process.argv[2] || path.join(SITE, '..', 'docs'));

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const files = walk(DOCS);
const htmlFiles = files.filter((f) => f.endsWith('.html'));
const cssFiles = files.filter((f) => f.endsWith('.css'));
const idCache = new Map();
const idsOf = (file) => {
  if (!idCache.has(file)) {
    const text = fs.readFileSync(file, 'utf8');
    const ids = new Set();
    for (const m of text.matchAll(/\s(?:id|name)="([^"]+)"/g)) ids.add(m[1]);
    idCache.set(file, ids);
  }
  return idCache.get(file);
};

const problems = [];
let checked = 0;
let external = 0;

function checkRef(fromFile, ref, kind) {
  ref = ref.trim();
  if (!ref) return;
  if (/^(https?:|mailto:|tel:|data:|javascript:)/i.test(ref)) { external++; return; }
  const where = `${path.relative(DOCS, fromFile)} [${kind}] ${ref}`;
  if (ref.startsWith('//')) { problems.push(`${where}: protocol-relative URL`); return; }
  if (ref.startsWith('/')) { problems.push(`${where}: root-relative path breaks under /<repo>/`); return; }
  checked++;
  const [pathPart, frag] = ref.split('#');
  const cleanPath = pathPart.split('?')[0];
  let target = fromFile;
  if (cleanPath) {
    target = path.resolve(path.dirname(fromFile), decodeURIComponent(cleanPath));
    if (!target.startsWith(DOCS + path.sep) && target !== DOCS) {
      problems.push(`${where}: escapes docs/`);
      return;
    }
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) target = path.join(target, 'index.html');
    if (!fs.existsSync(target)) { problems.push(`${where}: target missing`); return; }
  }
  if (frag !== undefined && frag !== '' && target.endsWith('.html')) {
    if (!idsOf(target).has(decodeURIComponent(frag))) problems.push(`${where}: no id "${frag}" in target`);
  }
}

for (const f of htmlFiles) {
  const text = fs.readFileSync(f, 'utf8');
  // strip <script> bodies so JS strings are not parsed as markup
  const markup = text.replace(/<script[\s\S]*?<\/script>/gi, '');
  for (const m of markup.matchAll(/\s(href|src|poster|data-src)="([^"]*)"/g)) checkRef(f, m[2], m[1]);
  for (const m of markup.matchAll(/\ssrcset="([^"]*)"/g)) {
    for (const part of m[1].split(',')) checkRef(f, part.trim().split(/\s+/)[0], 'srcset');
  }
  for (const m of markup.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) checkRef(f, m[1], 'css-url');
}
for (const f of cssFiles) {
  const text = fs.readFileSync(f, 'utf8');
  for (const m of text.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) checkRef(f, m[1], 'css-url');
}

console.log(`files: ${files.length} (${htmlFiles.length} html, ${cssFiles.length} css)`);
console.log(`internal references checked: ${checked}; external skipped: ${external}`);
if (problems.length) {
  for (const p of problems) console.log(`BROKEN: ${p}`);
  console.log(`broken links: ${problems.length}`);
  process.exit(1);
}
console.log('broken links: 0');
