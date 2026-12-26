'use strict';
// Araştırma = bir klasör. İçinde PDF'ler, arastirma.json (sekmeler, adlar) ve notlar.json (bütün notlar) durur.
// PDF'lerin içi hiç değiştirilmez.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const store = require('./store');
const META = 'arastirma.json', OUT = 'Çıkarılanlar', HOME = path.join(__dirname, '..', 'Araştırmalar'), WIN = process.platform === 'win32';
const err = (m, status = 400) => Object.assign(new Error(m), { status });
const stat = f => { try { const s = fs.statSync(f); return s.isFile() ? s : null; } catch { return null; } };
const isDir = f => { try { return fs.statSync(f).isDirectory(); } catch { return false; } };
const same = (a, b) => WIN ? a.toLowerCase() === b.toLowerCase() : a === b;
let R = null, pending = []; // R: açık araştırma { dir, meta, files }

const readMeta = dir => { let t; try { t = fs.readFileSync(path.join(dir, META), 'utf8'); } catch { return null; } try { return JSON.parse(t); } catch { throw err(`${META} okunamadı, dosya bozuk görünüyor`); } };
const saveMeta = () => store.writeJson(path.join(R.dir, META), R.meta);
exports.dir = () => { if (!R) throw err('Önce bir araştırma aç'); return R.dir; };
exports.key = () => { exports.dir(); return R.meta.id; };
exports.textRoot = () => { const d = path.join(store.DIR, 'metin', exports.key()); fs.mkdirSync(d, { recursive: true }); return d; };
exports.textFile = id => path.join(exports.textRoot(), id, 'makale.txt');

// ---------- PDF'ler ----------
const isPdf = f => { let h; try { h = fs.openSync(f, 'r'); const b = Buffer.alloc(1024), n = fs.readSync(h, b, 0, 1024, 0); return b.subarray(0, n).includes('%PDF-'); } catch { return false; } finally { if (h !== undefined) fs.closeSync(h); } };
const sha = (...x) => { const h = crypto.createHash('sha256'); x.forEach(v => h.update(v)); return h.digest('hex').slice(0, 8); };
function walk(dir, depth = 0, out = []) {
  let items = []; try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const it of items) {
    if (it.name.startsWith('.') || it.name === OUT) continue; const f = path.join(dir, it.name);
    if (it.isDirectory()) { if (depth < 3 && !fs.existsSync(path.join(f, META))) walk(f, depth + 1, out); } else if (/\.pdf$/i.test(it.name)) { const s = stat(f); if (s && out.length < 1000) out.push({ file: path.relative(R.dir, f).split(path.sep).join('/'), size: s.size, mtime: s.mtimeMs }); }
  }
  return out;
}
// Klasördeki PDF'leri listeye eşler. Kimlik içerikten gelir: dosyanın adı ya da klasörün yeri değişse de notlar kaybolmaz.
function scan() {
  const P = R.meta.papers, found = walk(R.dir), byName = new Map(Object.entries(P).map(([id, p]) => [p.file, id])), seen = new Set(), later = []; let changed = false;
  for (const f of found) { const id = byName.get(f.file); if (!id) { later.push(f); continue; } seen.add(id); if (P[id].size !== f.size || P[id].mtime !== f.mtime) { Object.assign(P[id], f); changed = true; } }
  for (const f of later) {
    let data; try { data = fs.readFileSync(path.join(R.dir, f.file)); } catch { continue; } if (!data.subarray(0, 1024).includes('%PDF-')) continue;
    let id = sha(data); if (seen.has(id)) id = sha(data, f.file); if (seen.has(id)) continue; P[id] = { ...P[id], ...f }; seen.add(id); changed = true;
  }
  R.found = seen; if (changed) saveMeta();
}
const get = id => { exports.dir(); if (typeof id !== 'string' || !Object.hasOwn(R.meta.papers, id)) throw err('Bu makale araştırmada yok', 404); return R.meta.papers[id]; };
exports.has = id => !!R && typeof id === 'string' && Object.hasOwn(R.meta.papers, id);
exports.file = id => path.join(R.dir, get(id).file);
exports.view = id => {
  const p = get(id), f = path.join(R.dir, p.file), s = stat(f);
  return { id, path: f, file: p.file, name: p.label || p.title || path.basename(p.file).replace(/\.pdf$/i, ''), pages: p.pages || 0, exists: !!s, hasText: !!s && p.textOf === s.mtimeMs + ':' + s.size && fs.existsSync(exports.textFile(id)), scanned: !!p.scanned };
};
exports.state = () => {
  if (!R) return { research: null, researches: list(), base: store.config().parent || HOME, waiting: pending.length, old: oldPaths().length };
  scan(); const m = R.meta; m.open = m.open.filter(exports.has);
  return { research: { name: m.name, path: R.dir }, papers: Object.keys(m.papers).filter(id => R.found.has(id) || m.open.includes(id)).map(exports.view).sort((a, b) => a.name.localeCompare(b.name, 'tr', { numeric: true })), open: m.open, active: m.open.includes(m.active) ? m.active : m.open[0] || null };
};
const freeName = name => { const base = path.basename(String(name || 'makale').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')).replace(/\.pdf$/i, '').slice(0, 150).trim() || 'makale'; let f = path.join(R.dir, base + '.pdf'); for (let i = 2; fs.existsSync(f); i++) f = path.join(R.dir, `${base} (${i}).pdf`); return f; };
function openIds(ids) { const m = R.meta; for (const id of ids) if (!m.open.includes(id)) m.open.push(id); if (ids.length) m.active = ids[0]; saveMeta(); }
// Seçilen PDF'leri araştırma klasörüne kopyalar; aynısı zaten varsa onu açar.
exports.add = paths => {
  exports.dir(); if (!Array.isArray(paths) || !paths.length) throw err('Dosya seçilmedi'); scan(); const ids = [], bad = [];
  for (const raw of paths.slice(0, 300)) {
    try {
      const f = fs.realpathSync.native(path.resolve(String(raw))); if (!stat(f) || !isPdf(f)) throw 0;
      const inside = Object.entries(R.meta.papers).find(([id, p]) => R.found.has(id) && same(path.resolve(R.dir, p.file), f)); if (inside) { ids.push(inside[0]); continue; }
      const id = sha(fs.readFileSync(f)); if (!R.found.has(id)) { const to = freeName(path.basename(f)); fs.copyFileSync(f, to, fs.constants.COPYFILE_EXCL); scan(); if (!R.found.has(id)) throw 0; } ids.push(id);
    } catch { bad.push(path.basename(String(raw))); }
  }
  openIds([...new Set(ids)]); return { ids: [...new Set(ids)], bad, ...exports.state() };
};
exports.dropped = (name, stream) => new Promise((resolve, reject) => {
  exports.dir(); const tmp = path.join(R.dir, `.yukleniyor-${crypto.randomUUID()}`), out = fs.createWriteStream(tmp, { flags: 'wx' }); let size = 0; const fail = e => { out.destroy(); fs.rmSync(tmp, { force: true }); reject(e); };
  stream.on('data', c => { size += c.length; if (size > 300e6) { stream.destroy(); fail(err('Dosya çok büyük')); } }); stream.on('error', fail); stream.on('aborted', () => fail(err('Yükleme yarıda kesildi'))); out.on('error', fail);
  out.on('finish', () => { try {
    if (!isPdf(tmp)) throw err(`${path.basename(String(name))} bir PDF değil`); scan(); const id = sha(fs.readFileSync(tmp)); if (R.found.has(id)) { fs.rmSync(tmp, { force: true }); return resolve({ path: exports.file(id) }); }
    const to = freeName(name); fs.renameSync(tmp, to); resolve({ path: to }); } catch (e) { fail(e); } }); stream.pipe(out);
});
exports.tabs = b => { exports.dir(); if (!Array.isArray(b.open)) throw err('Geçersiz istek'); R.meta.open = [...new Set(b.open)].filter(exports.has); R.meta.active = R.meta.open.includes(b.active) ? b.active : R.meta.open[0] || null; saveMeta(); };
exports.rename = b => { const p = get(b.id), n = String(b.name || '').trim().slice(0, 200); if (n) p.label = n; else delete p.label; saveMeta(); return exports.view(b.id); };
// Araştırmadan çıkarılan PDF silinmez, alt klasöre taşınır; notları notlar.json içinde kalır.
exports.remove = b => {
  get(b.id); const f = exports.file(b.id);
  if (stat(f)) { const d = path.join(R.dir, OUT); fs.mkdirSync(d, { recursive: true }); const base = path.basename(f, path.extname(f)); let to = path.join(d, path.basename(f)); for (let i = 2; fs.existsSync(to); i++) to = path.join(d, `${base} (${i}).pdf`); fs.renameSync(f, to); }
  delete R.meta.papers[b.id]; R.meta.open = R.meta.open.filter(x => x !== b.id); saveMeta(); return exports.state();
};
// Metni tarayıcıdaki PDF.js çıkarır, sayfa sayfa buraya yollar.
exports.putText = b => {
  const p = get(b.id), s = stat(exports.file(b.id)); if (!s) throw err('PDF dosyası yerinde yok'); if (!Array.isArray(b.pages) || b.pages.some(x => typeof x !== 'string')) throw err('Geçersiz istek');
  const f = exports.textFile(b.id); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b.pages.map((t, i) => `=== PAGE ${i + 1} ===\n${t.trim()}\n`).join('\n'));
  p.pages = b.pages.length; p.textOf = s.mtimeMs + ':' + s.size; p.scanned = b.pages.join('').replace(/\s/g, '').length < b.pages.length * 40; if (typeof b.title === 'string' && b.title.trim()) p.title = b.title.trim().slice(0, 200);
  saveMeta(); return exports.view(b.id);
};
exports.pages = id => { get(id); let t; try { t = fs.readFileSync(exports.textFile(id), 'utf8'); } catch { return []; } return t.split(/^=== PAGE \d+ ===\n/m).slice(1); };
exports.putImage = (id, page, data) => {
  get(id); const m = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(data || ''); if (!m || !Number.isInteger(page) || page < 1) throw err('Geçersiz görüntü');
  const name = `alan-s${page}-${crypto.randomUUID().slice(0, 8)}.${m[1] === 'png' ? 'png' : 'jpg'}`, f = path.join(exports.textRoot(), id, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.from(m[2], 'base64'));
  return { file: `${id}/${name}`, type: 'image/' + m[1], data: m[2] };
};

// ---------- Araştırmalar ----------
const list = () => store.config().researches.map(x => {
  let name = path.basename(x.path), papers = 0, notes = 0; const exists = isDir(x.path);
  if (exists) { try { name = readMeta(x.path)?.name || name; } catch {} try { papers = fs.readdirSync(x.path).filter(f => /\.pdf$/i.test(f) && !f.startsWith('.')).length; } catch {} try { notes = Object.values(JSON.parse(fs.readFileSync(path.join(x.path, 'notlar.json'), 'utf8')).papers).reduce((n, p) => n + p.notes.length, 0); } catch {} }
  return { path: x.path, name, papers, notes, exists, last: x.last || 0 };
}).sort((a, b) => b.last - a.last);
function enter(dir) {
  const meta = readMeta(dir) || { id: crypto.randomUUID(), name: path.basename(dir), created: new Date().toISOString() }; for (const [k, v] of [['id', crypto.randomUUID()], ['papers', {}], ['open', []]]) meta[k] ||= v;
  if (!/^[\w-]{8,60}$/.test(meta.id)) meta.id = crypto.randomUUID(); // klasör adında kullanılıyor
  R = { dir, meta, found: new Set() }; saveMeta(); const c = store.config(); c.researches = [{ path: dir, last: Date.now() }, ...c.researches.filter(x => !same(x.path, dir))]; store.save();
  if (pending.length) { const p = pending; pending = []; exports.add(p); }
}
exports.create = b => {
  const name = String(b.name || '').trim().slice(0, 100), folder = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '').replace(/[. ]+$/, '').trim(); if (!folder || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(folder)) throw err('Araştırmaya bir ad ver');
  const c = store.config(), parent = path.resolve(String(b.parent || c.parent || HOME)), dir = path.join(parent, folder); if (fs.existsSync(dir)) throw err('Bu yerde aynı adda bir klasör zaten var. Başka bir ad ver ya da "Var olan klasörü aç" ile onu aç.');
  try { fs.mkdirSync(dir, { recursive: true }); } catch { throw err('Klasör oluşturulamadı, başka bir yer seç'); } c.parent = same(parent, HOME) ? '' : parent;
  store.writeJson(path.join(dir, META), { id: crypto.randomUUID(), name, created: new Date().toISOString(), papers: {}, open: [] }); if (b.old) { pending = [...pending, ...oldPaths()]; } enter(fs.realpathSync.native(dir)); if (b.old) dropOld();
};
exports.openResearch = b => {
  let d; try { d = fs.realpathSync.native(path.resolve(String(b.path))); if (!isDir(d)) throw 0; } catch { throw err('Bu klasör açılamadı'); }
  if (path.dirname(d) === d || same(d, os.homedir())) throw err('Tüm diski veya kullanıcı klasörünü değil, araştırmanın kendi klasörünü seç'); enter(d);
};
exports.close = () => { R = null; };
exports.forget = b => { const c = store.config(); c.researches = c.researches.filter(x => x.path !== b.path); store.save(); return exports.state(); };
// Önceki sürümde klasörsüz açılmış makaleler.
const oldPaths = () => Object.values(store.config().papers || {}).map(p => p.path).filter(f => f && stat(f));
const dropOld = exports.dropOld = () => { const c = store.config(); if (c.papers) { c.oldPapers = c.papers; delete c.papers; delete c.open; delete c.active; store.save(); } };
// Simgenin üstüne bırakılan PDF'ler: açık araştırma varsa oraya, yoksa sıradaki açılacak araştırmaya.
exports.give = paths => { if (R) return exports.add(paths); pending.push(...paths.filter(p => typeof p === 'string')); return exports.state(); };

exports.browse = p => {
  const home = os.homedir(), c = store.config();
  const places = [['İndirilenler', 'Downloads'], ['Masaüstü', 'Desktop'], ['Belgeler', 'Documents']].flatMap(([label, d]) => [path.join(home, d), path.join(home, 'OneDrive', d)].filter(x => fs.existsSync(x)).slice(0, 1).map(x => ({ label, path: x })));
  if (WIN) for (const l of 'CDEFGHIJ') if (fs.existsSync(l + ':\\')) places.push({ label: l + ':', path: l + ':\\' });
  let dir = p || (c.lastDir && fs.existsSync(c.lastDir) ? c.lastDir : places[0]?.path || home), items;
  dir = path.resolve(String(dir)); if (same(dir, HOME) && !fs.existsSync(dir)) dir = path.dirname(dir); try { if (stat(dir)) dir = path.dirname(dir); items = fs.readdirSync(dir, { withFileTypes: true }); } catch { throw err('Bu klasör açılamadı'); }
  const dirs = [], files = [];
  for (const it of items) {
    if (it.name.startsWith('.') || it.name.startsWith('$')) continue; const full = path.join(dir, it.name);
    if (it.isDirectory()) dirs.push({ name: it.name, path: full }); else if (/\.pdf$/i.test(it.name)) { const s = stat(full); if (s) files.push({ name: it.name, path: full, size: s.size, time: s.mtimeMs }); }
  }
  return { path: dir, parent: path.dirname(dir) === dir ? null : path.dirname(dir), dirs: dirs.sort((a, b) => a.name.localeCompare(b.name, 'tr', { numeric: true })), files: files.sort((a, b) => b.time - a.time), places };
};
exports.pickedFrom = d => { const c = store.config(); if (typeof d === 'string' && isDir(d) && c.lastDir !== d) { c.lastDir = d; store.save(); } };
