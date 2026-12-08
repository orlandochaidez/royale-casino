// Copies each embedded slot's built site folder into public/slots/<gameId>/ byte for byte, then adds TWO lines to the
// copy's index.html, before the game's module script: the save shim and the loading-messages script
// (public/slot-loading.js). The standalone folders are only read.
// Writes public/slots/manifest.json with sha256 of every file, and fails if any copied file differs from its source.
// Usage: node scripts/sync-slots.mjs [--check]     SITE_DIR=<site clone> (default ../orlandochaidez.github.io, then ../site-tmp)
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const SLOTS = [
  { id: 'dragon-fortune', folder: 'arcade/lucky-lights-slots', keys: 'dragonFortune.' },
  { id: 'sirena-bonita', folder: 'arcade/sirena-bonita-slots', keys: 'sirenaBonita.' },
];
const site = [process.env.SITE_DIR, join(root, '../orlandochaidez.github.io'), join(root, '../site-tmp')].filter(Boolean).find((d) => existsSync(join(d, SLOTS[0].folder)));
const outRoot = join(root, 'public/slots');
const check = process.argv.includes('--check');
if (!site) {
  if (existsSync(join(outRoot, 'manifest.json'))) {
    console.warn('sync-slots: site clone not found; keeping the existing copies in public/slots');
    process.exit(0);
  }
  console.error('sync-slots: site clone not found. Set SITE_DIR to the orlandochaidez.github.io clone.');
  process.exit(1);
}
const sha = (b) => createHash('sha256').update(b).digest('hex');
const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
const tag = (s) =>
  `<script src="../../slot-save-shim.js" data-game="${s.id}" data-keys="${s.keys}"></script>\n  <script src="../../slot-loading.js" data-start="1"></script>`;

const manifest = { source: relative(root, site) || '.', generatedAt: new Date().toISOString(), games: {} };
for (const s of SLOTS) {
  const src = join(site, s.folder);
  const dst = join(outRoot, s.id);
  if (!check) {
    rmSync(dst, { recursive: true, force: true });
    mkdirSync(dst, { recursive: true });
    cpSync(src, dst, { recursive: true });
    const html = readFileSync(join(src, 'index.html'), 'utf8');
    const at = html.search(/<script type="module"/);
    if (at < 0) throw new Error(`${s.id}: no module script in index.html`);
    writeFileSync(join(dst, 'index.html'), html.slice(0, at) + tag(s) + '\n  ' + html.slice(at));
  }
  const files = {};
  for (const f of walk(src)) {
    const rel = relative(src, f);
    const a = readFileSync(f);
    const b = readFileSync(join(dst, rel));
    if (rel === 'index.html') {
      const expected = a.toString('utf8').replace(/<script type="module"/, tag(s) + '\n  <script type="module"');
      if (b.toString('utf8') !== expected) throw new Error(`${s.id}: index.html differs from the source by more than the shim and loading lines`);
    } else if (!a.equals(b)) throw new Error(`${s.id}: ${rel} is not byte-identical to the source`);
    files[rel] = sha(a);
  }
  const extra = walk(dst).map((f) => relative(dst, f)).filter((r) => !(r in files));
  if (extra.length) throw new Error(`${s.id}: copy has files the source lacks: ${extra.join(', ')}`);
  manifest.games[s.id] = { source: s.folder, files: Object.keys(files).length, sourceIndexSha256: files['index.html'], copyIndexSha256: sha(readFileSync(join(dst, 'index.html'))), fileHashes: files };
  console.log(`sync-slots: ${s.id} <- ${s.folder}: ${Object.keys(files).length} files, identical except the shim and loading lines in index.html`);
}
if (!check) writeFileSync(join(outRoot, 'manifest.json'), JSON.stringify(manifest, null, 1));
