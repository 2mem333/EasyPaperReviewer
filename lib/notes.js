'use strict';
// Bütün işaretler ve notlar araştırma klasöründeki tek dosyada durur: notlar.json. PDF'lere yazılmaz.
// Her işlem dosyayı yeniden okuyup yalnızca ilgili notu değiştirir; dosya bozuksa üstüne yazılmaz.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const store = require('./store'), papers = require('./papers');
const err = m => Object.assign(new Error(m), { status: 400 });
const TYPES = ['highlight', 'underline', 'free'], COLORS = ['yellow', 'green', 'blue', 'pink'];
const file = () => path.join(papers.dir(), 'notlar.json');
function read() {
  let t; try { t = fs.readFileSync(file(), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { version: 1, papers: {} }; throw err('notlar.json okunamadı'); }
  let j; try { j = JSON.parse(t.replace(/^\uFEFF/, '')); } catch { throw err('notlar.json bozuk görünüyor, üstüne yazılmadı. Dosyayı düzelt ya da adını değiştir.'); }
  if (!j || typeof j.papers !== 'object' || !j.papers) throw err('notlar.json bozuk görünüyor, üstüne yazılmadı. Dosyayı düzelt ya da adını değiştir.'); return j;
}
const write = j => store.writeJson(file(), j);
exports.list = () => Object.entries(read().papers).flatMap(([paper, p]) => (Array.isArray(p.notes) ? p.notes : []).filter(n => n && n.id).map(n => ({ rects: [], text: '', note: '', ...n, paper })));
exports.backup = () => { const f = file(); if (!fs.existsSync(f)) return; read(); const d = path.join(store.DIR, 'yedek', papers.key()); fs.mkdirSync(d, { recursive: true }); fs.copyFileSync(f, path.join(d, new Date().toISOString().slice(0, 10) + '.json')); for (const x of fs.readdirSync(d).sort().slice(0, -15)) fs.rmSync(path.join(d, x)); };
const clean = b => {
  const o = {}; if (b.page !== undefined) { if (!Number.isInteger(b.page) || b.page < 1) throw err('Geçersiz istek'); o.page = b.page; }
  if (b.type !== undefined) { if (!TYPES.includes(b.type)) throw err('Geçersiz istek'); o.type = b.type; } if (b.color !== undefined) { if (!COLORS.includes(b.color)) throw err('Geçersiz istek'); o.color = b.color; }
  if (b.text !== undefined) o.text = String(b.text).slice(0, 20000); if (b.note !== undefined) o.note = String(b.note).slice(0, 50000);
  if (b.rects !== undefined) { if (!Array.isArray(b.rects) || b.rects.length > 2000 || b.rects.some(r => !Array.isArray(r) || r.length !== 5 || r.some(v => typeof v !== 'number' || !Number.isFinite(v)))) throw err('Geçersiz istek'); o.rects = b.rects; } return o;
};
exports.add = b => {
  if (!papers.has(b.paper)) throw err('Bu makale araştırmada yok'); const j = read(), now = new Date().toISOString(), p = j.papers[b.paper] ||= { file: '', notes: [] }; p.file = papers.view(b.paper).file; p.notes ||= [];
  const id = /^[0-9a-f]{12}$/.test(b.id) && !p.notes.some(n => n.id === b.id) ? b.id : crypto.randomUUID().replace(/-/g, '').slice(0, 12), n = { id, page: 1, type: 'highlight', color: 'yellow', text: '', note: '', rects: [], ...clean(b), created: b.created && !isNaN(Date.parse(b.created)) ? b.created : now, updated: now };
  p.notes.push(n); write(j); return { ...n, paper: b.paper };
};
const find = (j, id) => { for (const [paper, p] of Object.entries(j.papers)) { const i = (p.notes || []).findIndex(n => n.id === id); if (i >= 0) return { paper, p, i }; } throw err('Bu not dosyada bulunamadı'); };
exports.update = b => { const j = read(), { paper, p, i } = find(j, b.id), c = clean(b); delete c.rects; delete c.page; Object.assign(p.notes[i], c, { updated: new Date().toISOString() }); write(j); return { ...p.notes[i], paper }; };
exports.remove = b => { const j = read(), { p, i } = find(j, b.id); p.notes.splice(i, 1); write(j); };
exports.asText = ids => {
  const all = exports.list().filter(n => ids.includes(n.paper)); return ids.map(id => { const N = all.filter(n => n.paper === id).sort((a, b) => a.page - b.page); return N.length ? `# ${papers.view(id).name} (id ${id})\n` + N.map(n => `- page ${n.page}, ${n.type === 'free' ? 'free note' : n.type + ', ' + n.color}${n.text ? `: "${n.text}"` : ''}${n.note ? `\n  User's note: ${n.note.replace(/\n/g, '\n  ')}` : ''}`).join('\n') : ''; }).filter(Boolean).join('\n\n');
};
