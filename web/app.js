import { L, lang, setLang } from './dil.js';
import * as pdfjs from './lib/pdfjs/pdf.min.mjs';
import { md, cites } from './md.js';
import { norm, loose, layerText, rangesFor } from './metin.js';
pdfjs.GlobalWorkerOptions.workerSrc = '/lib/pdfjs/pdf.worker.min.mjs';
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const { data, ...p } = props, e = Object.assign(document.createElement(tag), p); for (const k in data) e.dataset[k] = data[k]; e.append(...kids); return e; };
const raw = { raw: '' }; // makale adları: arayüz dili değişince çevrilmez
let S = null, papers = new Map(), tabs = [], cur = null, chatAbort = null;

async function call(name, body = {}) {
  let r; try { r = await fetch('/api/' + name, { method: 'POST', headers: { 'x-apv': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) }); } catch { throw new Error(L('Ai Paper Viewer kapanmış görünüyor. Ai Paper Viewer.bat dosyasını yeniden çalıştır.')); }
  const j = await r.json(); if (!r.ok) throw new Error(L(j.error)); return j;
}
let toastT; const toast = (m, label, act) => { $('toast').replaceChildren(m, ...(label ? [el('button', { type: 'button', textContent: label, onclick: () => { $('toast').hidden = true; act(); } })] : [])); $('toast').hidden = false; clearTimeout(toastT); toastT = setTimeout(() => $('toast').hidden = true, 6000); };
const guard = f => async (...a) => { try { return await f(...a); } catch (e) { toast(e.message); } };
function askBox(title, text, buttons, input) {
  return new Promise(res => {
    $('ask-title').textContent = title; $('ask-text').textContent = text; $('ask-input').hidden = input == null; $('ask-input').value = input ?? '';
    $('ask-buttons').replaceChildren(...buttons.map(([label, value], i) => el('button', { value, textContent: label, className: i === buttons.length - 1 ? 'primary' : 'ghost', type: 'button', onclick: () => $('ask-box').close(value) })));
    $('ask-box').querySelector('form').onsubmit = e => { e.preventDefault(); $('ask-box').close(buttons.at(-1)[1]); };
    $('ask-box').returnValue = ''; $('ask-box').onclose = () => res({ choice: $('ask-box').returnValue, input: $('ask-input').value.trim() }); $('ask-box').showModal();
  });
}
const nameOf = id => papers.get(id)?.name || '?';
const keep = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

// ---------- PDF belgeleri ----------
async function openDoc(id) {
  const r = await fetch('/api/pdf?id=' + id, { headers: { 'x-apv': '1' } }); if (!r.ok) throw new Error(L((await r.json()).error));
  return pdfjs.getDocument({ data: await r.arrayBuffer(), cMapUrl: '/lib/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/lib/pdfjs/standard_fonts/', wasmUrl: '/lib/pdfjs/wasm/' }).promise;
}
const closeDoc = doc => (doc?.loadingTask ?? doc)?.destroy?.();
const dpr = () => window.devicePixelRatio || 1;
let lastW = 700;
const fit = (t, v) => Math.max(.3, ((lastW = t.box.clientWidth || lastW) - 38) / v.width);
// Sayfa boyu ekran pikselinin tam katı olmalı; yoksa tarayıcı görüntüyü esnetir ve yazı bulanıklaşır.
function size(t, d) {
  const o = d._, k = dpr(), s = t.zoom || Math.min(fit(t, o.v1), 2.2), W = Math.round(o.v1.width * s * k), H = Math.round(o.v1.height * s * k);
  Object.assign(o, { s, k, W, H }); d.style.width = W / k + 'px'; d.style.height = H / k + 'px'; d.style.setProperty('--total-scale-factor', s);
}
const showZoom = () => { const p = cur?.pages[0]; $('zoom').textContent = p ? L`%${Math.round(p._.s * 75)}` : L('Sığdır'); };
function makeTab(id) {
  const box = el('div', { className: 'pdf', tabIndex: 0, hidden: true }); $('viewer').append(box);
  let place = null; try { place = JSON.parse(keep.get('yer:' + id)); } catch {}
  const t = { id, box, doc: null, pages: [], zoom: place?.zoom || null, trail: [], gen: 0, place, find: null, cite: null };
  box.onscroll = () => { hidePop(); if (t === cur) showPage(); clearTimeout(t.posT); t.posT = setTimeout(() => remember(t), 300); };
  return t;
}
const topPage = t => t.pages.findLast(p => p.offsetTop <= t.box.scrollTop + 1) || t.pages[0];
function remember(t) { if (!t.pages.length || t.box.hidden || !t.box.clientHeight) return; const p = topPage(t); t.place = { i: t.pages.indexOf(p), f: (t.box.scrollTop - p.offsetTop) / p.offsetHeight, zoom: t.zoom }; keep.set('yer:' + t.id, JSON.stringify(t.place)); }
function restore(t) { const p = t.place && t.pages[t.place.i]; if (p) t.box.scrollTop = p.offsetTop + t.place.f * p.offsetHeight; }
const load = t => t.loading ||= (async () => {
  t.box.replaceChildren(el('p', { className: 'empty', textContent: L('Açılıyor…') }));
  try { t.doc = await openDoc(t.id); await layout(t); } catch (e) { t.loading = null; if (!t.closed) t.box.replaceChildren(el('p', { className: 'empty', textContent: papers.get(t.id)?.exists === false ? L`PDF dosyası yerinde yok: ${papers.get(t.id).path}` : L`Bu PDF açılamadı: ${e.message}` })); throw e; }
  if (t === cur) { showZoom(); showPage(); drawToc(); }
  textsOf(t.id).then(() => { if (papers.get(t.id)?.scanned && t === cur) toast(L("Bu PDF taranmış, içinde seçilebilir metin yok. Claude'a sormak için \"Alan seç\" ile istediğin yeri çiz.")); }).catch(e => console.warn(e));
})();
async function layout(t) {
  const g = ++t.gen, pages = [];
  for (let n = 1; n <= t.doc.numPages; n++) { const p = await t.doc.getPage(n); if (g !== t.gen || t.closed) return; const d = el('div', { className: 'page' }); d._ = { p, n, t, v1: p.getViewport({ scale: 1 }), turn: 0 }; size(t, d); pages.push(d); }
  t.pages = pages; t.observer?.disconnect(); t.observer = new IntersectionObserver(es => es.forEach(e => { const o = e.target._; o.near = e.isIntersecting; o.near ? draw(e.target) : clear(e.target); }), { root: t.box, rootMargin: '900px' });
  t.box.replaceChildren(...pages); align(t); restore(t); pages.forEach(p => t.observer.observe(p));
}
// Ölçeği değiştirir; (x, y) ekran noktasının altındaki yer sabit kalır. Önce var olan görüntü esner, durunca net çizilir.
let redrawT;
function rescale(x, y) {
  const t = cur, box = t?.box; if (!t?.pages.length || !box.clientWidth) return; const b = box.getBoundingClientRect(); x ??= b.left + box.clientWidth / 2; y ??= b.top + 1;
  const d = t.pages.find(p => p.getBoundingClientRect().bottom >= y) || t.pages.at(-1), r = d.getBoundingClientRect(), fx = (x - r.left) / r.width, fy = (y - r.top) / r.height;
  t.pages.forEach(p => size(t, p)); const q = d.getBoundingClientRect(); box.scrollLeft += q.left + fx * q.width - x; box.scrollTop += q.top + fy * q.height - y; showZoom();
  clearTimeout(redrawT); redrawT = setTimeout(() => { align(t); t.pages.forEach(p => p._.near && draw(p)); }, 140);
}
// Sayfaları ekranın piksel ızgarasına hizalar (panel genişliği küsuratlı olabiliyor).
function align(t) {
  const k = dpr(); t.pages.forEach(p => p.style.left = p.style.top = '0px');
  const at = t.pages.map(p => p.getBoundingClientRect()), off = x => Math.round(x * k) / k - x; t.pages.forEach((p, i) => { p.style.left = off(at[i].left) + 'px'; p.style.top = off(at[i].top) + 'px'; });
}
function clear(d) {
  const o = d._, sel = getSelection(); if (sel.rangeCount && !sel.isCollapsed && sel.getRangeAt(0).intersectsNode(d)) return;
  o.turn++; o.task?.cancel(); o.layer?.cancel(); d.replaceChildren(); o.key = null;
}
const draw = d => { const o = d._, key = o.W + 'x' + o.H + '@' + o.k; if (o.key === key) return o.done; o.key = key; return o.done = paint(d, ++o.turn); };
async function paint(d, turn) {
  const o = d._; o.task?.cancel(); o.layer?.cancel(); const c = el('canvas', { width: o.W, height: o.H }), layer = el('div', { className: 'textLayer' });
  try {
    o.task = o.p.render({ canvas: c, viewport: o.p.getViewport({ scale: o.s * o.k }) }); await o.task.promise; if (o.turn !== turn) return;
    d.querySelector('canvas')?.remove(); d.prepend(c); if (d.querySelector('.textLayer')) return; // metin ve bağlantılar ölçekle birlikte kendiliğinden büyür
    o.layer = new pdfjs.TextLayer({ textContentSource: o.p.streamTextContent(), container: layer, viewport: o.p.getViewport({ scale: o.s }) }); await o.layer.render(); if (o.turn !== turn) return;
    const end = el('div', { className: 'endOfContent' }); layer.append(end); layer._end = end; layer.onpointerdown = () => layer.classList.add('selecting'); const ls = await links(d).catch(e => (console.warn(e), '')); if (o.turn !== turn) return; d.append(layer, ls); marks(d);
  } catch (e) { if (o.turn === turn && !/cancel/i.test(e.name + e.message)) { console.warn(e); o.key = null; } }
}
// PDF içindeki bağlantılar: içindekiler, atıflar, şekil numaraları ve web adresleri.
const spot = (v, x, y) => { const m = v.transform; return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; };
async function links(d) {
  const o = d._, box = el('div', { className: 'links' });
  for (const a of await o.p.getAnnotations()) {
    if (a.subtype !== 'Link' || !(a.dest || a.url)) continue; const [x1, y1] = spot(o.v1, a.rect[0], a.rect[1]), [x2, y2] = spot(o.v1, a.rect[2], a.rect[3]), w = o.v1.width, h = o.v1.height, l = el('a', { draggable: false });
    Object.assign(l.style, { left: Math.min(x1, x2) / w * 100 + '%', top: Math.min(y1, y2) / h * 100 + '%', width: Math.abs(x2 - x1) / w * 100 + '%', height: Math.abs(y2 - y1) / h * 100 + '%' });
    if (a.url) { if (!/^(https?|mailto):/i.test(a.url)) continue; Object.assign(l, { href: a.url, target: '_blank', rel: 'noopener noreferrer', title: a.url }); }
    else { l.href = '#'; l.setAttribute('aria-label', L('Belgede ilgili yere git')); l.onclick = guard(async e => { e.preventDefault(); await jump(o.t, a.dest); }); }
    box.append(l);
  }
  return box;
}
const back = el('button', { id: 'back', className: 'ghost', textContent: L('← Geri dön'), hidden: true, onclick: () => { const p = cur?.trail.pop(), d = p && cur.pages[p.i]; if (d) cur.box.scrollTop = d.offsetTop + p.f * d.offsetHeight; back.hidden = !cur?.trail.length; } });
$('viewer').append(back);
function leave(t) { const now = topPage(t); if (!now) return; t.trail.push({ i: t.pages.indexOf(now), f: (t.box.scrollTop - now.offsetTop) / now.offsetHeight }); t.trail = t.trail.slice(-30); if (t === cur) back.hidden = false; }
async function jump(t, dest) {
  const to = typeof dest === 'string' ? await t.doc.getDestination(dest) : dest; if (!Array.isArray(to)) throw new Error(L('Bu bağlantının hedefi bulunamadı'));
  const i = Number.isInteger(to[0]) ? to[0] : await t.doc.getPageIndex(to[0]), d = t.pages[i]; if (!d) return;
  const kind = to[1]?.name, y = kind === 'XYZ' ? to[3] : /^FitB?H$/.test(kind) ? to[2] : kind === 'FitR' ? to[5] : null, at = y == null ? 0 : Math.max(0, spot(d._.v1, 0, y)[1] * d._.s);
  leave(t); t.box.scrollTop = d.offsetTop + at - 14;
}
const showPage = () => {
  const t = cur, ok = !!t?.pages.length; $('page').disabled = !ok; $('page-total').textContent = ok ? '/ ' + t.pages.length : ''; if (!ok) { $('page').value = ''; return; }
  if (document.activeElement !== $('page')) $('page').value = pageNow(t);
};
const pageNow = t => { const mid = t.box.scrollTop + t.box.clientHeight * .4; return (t.pages.findLast(p => p.offsetTop <= mid) || t.pages[0])?._.n || 1; };
$('page').onfocus = e => e.target.select(); $('page').onblur = showPage;
$('page').onkeydown = e => { if (e.key !== 'Enter') return; e.preventDefault(); const d = cur?.pages[parseInt(e.target.value, 10) - 1]; if (d) { leave(cur); cur.box.scrollTop = d.offsetTop - 10; } cur?.box.focus({ preventScroll: true }); showPage(); };
const setZoom = (f, x, y) => { const p = cur?.pages[0]; if (!p) return; cur.zoom = f && Math.min(5, Math.max(.3, p._.s * f)); rescale(x, y); remember(cur); };
$('zoom-in').onclick = () => setZoom(1.2); $('zoom-out').onclick = () => setZoom(1 / 1.2); $('zoom-fit').onclick = () => setZoom(null);
// Dokunmatik yüzeyde iki parmak (tarayıcıya Ctrl+tekerlek olarak gelir): sayfayı değil, yalnızca PDF'i büyüt.
let pinch = null;
$('viewer').addEventListener('wheel', e => {
  if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); const dy = Math.max(-25, Math.min(25, e.deltaY * (e.deltaMode ? 16 : 1)));
  if (!pinch) { pinch = { f: 1 }; requestAnimationFrame(() => { const p = pinch; pinch = null; setZoom(p.f, p.x, p.y); }); }
  pinch.f *= Math.exp(-dy * .01); pinch.x = e.clientX; pinch.y = e.clientY;
}, { passive: false });
let resizeT; new ResizeObserver(() => { clearTimeout(resizeT); resizeT = setTimeout(() => rescale(), 200); }).observe($('viewer'));
(function watchDpr() { matchMedia(`(resolution: ${dpr()}dppx)`).addEventListener('change', () => { rescale(); watchDpr(); }, { once: true }); })();

// ---------- Makale metni (arama ve Claude için) ----------
const texts = new Map(); // id -> Promise<sayfa metinleri>
const badTitle = s => !s || s.length < 12 || !/\s/.test(s) || /^(untitled|microsoft word|doi:|pii:|arxiv:|layout|title)/i.test(s) || /\.(docx?|dvi|indd|tex|pdf|eps|qxd|rtf)\b/i.test(s) || /[\uFFFD\0]/.test(s);
function textsOf(id) {
  if (!texts.has(id)) texts.set(id, (async () => {
    const t = tabs.find(x => x.id === id), own = !t?.doc, doc = t?.doc || await openDoc(id), pages = [];
    try {
      for (let n = 1; n <= doc.numPages; n++) { const c = await (await doc.getPage(n)).getTextContent(); pages.push(c.items.map(x => (x.str ?? '') + (x.hasEOL ? '\n' : '')).join('')); }
      const p = papers.get(id);
      if (!p?.hasText) {
        // Dosya adı "1-s2.0-S0379.pdf" gibi anlamsızsa PDF'in içindeki başlığı kullan.
        const file = (p?.path || '').split(/[\\/]/).pop().replace(/\.pdf$/i, ''), title = (await doc.getMetadata().catch(() => null))?.info?.Title?.trim();
        const v = await call('text', { id, pages: pages.map(x => joinAccents(pdfjs.normalizeUnicode(x)).replace(/\0/g, '')), title: !/\s/.test(file) && !badTitle(title) ? title : '' });
        papers.set(id, v); drawTabs(); drawLib();
      }
    } finally { if (own) closeDoc(doc); }
    return pages;
  })().catch(e => { texts.delete(id); throw e; }));
  return texts.get(id);
}
// Times gibi fontlarda ş, ğ, İ PDF'e "işaret + harf" olarak iki parça yazılıyor; tek harfe çevirir.
const joinAccents = t => t.replace(/([\u00b8\u02d8\u02d9\u00a8\u02c6])\s*([sScCgGIuUoOaA])/g, (m, a, c) => { const x = (c + { '\u00b8': '\u0327', '\u02d8': '\u0306', '\u02d9': '\u0307', '\u00a8': '\u0308', '\u02c6': '\u0302' }[a]).normalize('NFC'); return x.length === 1 ? x : m; });
const tidy = s => joinAccents(pdfjs.normalizeUnicode(s).replace(/\0/g, '')).replace(/(\p{L})[-\u2010]\s*\n\s*(?=\p{Ll})/gu, '$1').replace(/\s+/g, ' ').trim();

// ---------- İşaretler: alıntı, arama sonucu, Claude'un gösterdiği yer ----------
function marks(d) {
  const o = d._, t = o.t, layer = d.querySelector('.textLayer'); d.querySelectorAll('.mark').forEach(m => m.remove()); if (!layer) return null;
  let first = null; const put = (r, kind) => { const m = el('div', { className: 'mark ' + kind }); Object.assign(m.style, { left: r[0] * 100 + '%', top: r[1] * 100 + '%', width: r[2] * 100 + '%', height: r[3] * 100 + '%' }); d.append(m); return m; };
  for (const q of quotes) if (q.id === t.id) for (const r of q.rects) if (r[0] === o.n) put(r.slice(1), q.data ? 'clip' : 'quote');
  const M = notes.filter(n => n.paper === t.id && n.type !== 'free'); for (const n of M) { let end = null; for (const r of n.rects) if (r[0] === o.n) { const m = end = put(r.slice(1), `ann ${n.type} c-${n.color}` + (n.id === noteOn ? ' on' : '')); m.dataset.note = n.id; } if (end && n.note && n.rects.at(-1)[0] === o.n) { const b = el('button', { type: 'button', className: `mark tag c-${n.color}`, title: n.note.slice(0, 600), ariaLabel: L('Not'), data: { note: n.id }, onclick: e => { e.stopPropagation(); openNote(n.id, end); } }); b.style.left = `min(${(n.rects.at(-1)[1] + n.rects.at(-1)[3]) * 100}%,100% - 17px)`; b.style.top = n.rects.at(-1)[2] * 100 + '%'; d.append(b); } }
  const byText = (needle, isLoose, kind, now) => rangesFor(layerText(layer), needle, isLoose).forEach((rs, k) => { const on = now == null || now === k; for (const r of boxes(d, rs)) { const m = put(r, kind + (on && now != null ? ' now' : '')); if (on) first ||= m; } });
  if (t.cite?.page === o.n) byText(t.cite.text, true, 'cite', 0);
  if (t.find) byText(t.find.q, false, 'find', t.find.hit?.page === o.n ? t.find.hit.k : -1);
  return first;
}
const allMarks = () => tabs.forEach(t => t.pages.forEach(d => d.querySelector('.textLayer') && marks(d)));
function boxes(d, ranges) {
  const b = d.getBoundingClientRect(), out = [];
  for (const g of ranges) for (const r of g.getClientRects()) if (r.width > .5 && r.height > .5) out.push([(r.left - b.left) / b.width, (r.top - b.top) / b.height, r.width / b.width, r.height / b.height]);
  return out;
}
// Bir sayfayı açar, istenen işareti görünür yere getirir.
async function goPage(t, n, look) {
  const d = t.pages[n - 1]; if (!d) return null; const b = t.box; if (d.offsetTop > b.scrollTop + b.clientHeight || d.offsetTop + d.offsetHeight < b.scrollTop) b.scrollTop = d.offsetTop - 10;
  await draw(d); const m = d.querySelector('.textLayer') && marks(d); if (!look) { b.scrollTop = d.offsetTop - 10; return d; }
  if (m) { const y = d.offsetTop + m.offsetTop; if (y < b.scrollTop + 60 || y > b.scrollTop + b.clientHeight - 90) b.scrollTop = y - b.clientHeight * .35; const x = d.offsetLeft + m.offsetLeft; if (x < b.scrollLeft || x > b.scrollLeft + b.clientWidth - 40) b.scrollLeft = x - 60; }
  return m;
}
const showCite = guard(async (id, page, text) => {
  if (!papers.has(id)) throw new Error(L('Bu makale araştırmada yok')); const t = await activate(id); await load(t); if (!t.pages[page - 1]) return; leave(t); tabs.forEach(x => x.cite = null); allMarks();
  if (!text) return void await goPage(t, page); t.cite = { page, text };
  if (await goPage(t, page, true)) return;
  // Sayfa numarası bir kaymış olabilir: komşu sayfalara bak.
  const want = loose(norm(text)).s, P = await textsOf(id), alt = [page - 1, page + 1].find(n => P[n - 1] && loose(norm(P[n - 1])).s.includes(want));
  if (alt) { t.cite.page = alt; if (await goPage(t, alt, true)) return; } t.cite = null; await goPage(t, page); toast(L('Alıntı bu sayfada bulunamadı, sayfayı kendin kontrol et'));
});
const showQuote = guard(async q => {
  const t = await activate(q.id); await load(t); leave(t); const r = q.rects?.[0], d = await goPage(t, q.page); if (r && d) t.box.scrollTop = d.offsetTop + r[2] * d.offsetHeight - t.box.clientHeight * .3;
});

// ---------- Metin seçme ----------
let prevRange = null, live = null, quotes = [];
const endSelect = () => { document.querySelectorAll('.textLayer.selecting').forEach(l => { l.append(l._end); l._end.removeAttribute('style'); l.classList.remove('selecting'); }); prevRange = null; };
// Fareyle seçerken boşluğa gelince seçimin sayfa sonuna sıçramasını önler (PDF.js görüntüleyicisindeki yöntem).
document.addEventListener('selectionchange', () => {
  const sel = getSelection(); if (!sel.rangeCount || !document.querySelector('.textLayer.selecting')) return; const q = sel.getRangeAt(0);
  document.querySelectorAll('.textLayer').forEach(l => l._end && q.intersectsNode(l) && l.classList.add('selecting'));
  const start = prevRange && (q.compareBoundaryPoints(Range.END_TO_END, prevRange) === 0 || q.compareBoundaryPoints(Range.START_TO_END, prevRange) === 0);
  let n = start ? q.startContainer : q.endContainer; if (n.nodeType === 3) n = n.parentNode;
  if (!start && q.endOffset === 0) do { while (n && !n.previousSibling) n = n.parentNode; n = n?.previousSibling; } while (n && !n.childNodes.length);
  const l = n?.parentElement?.closest('.textLayer');
  if (l?._end && n !== l._end) { Object.assign(l._end.style, { width: l.clientWidth + 'px', height: l.clientHeight + 'px', userSelect: 'text' }); n.parentElement.insertBefore(l._end, start ? n : n.nextSibling); }
  prevRange = q.cloneRange();
});
// Chrome PDF metninde bazen seçimin başladığı yeri unutuyor ve seçim boş kalıyor: başlangıcı biz tutup düzeltiyoruz.
let press = null;
const caretAt = (x, y) => { const c = document.caretPositionFromPoint ? document.caretPositionFromPoint(x, y) : null; return c && c.offsetNode?.nodeType === 3 && c.offsetNode.parentElement.closest('.textLayer') ? { n: c.offsetNode, o: c.offset } : null; };
$('viewer').addEventListener('pointerdown', e => { press = e.button === 0 && !e.shiftKey && e.pointerType !== 'touch' && e.target.closest('.textLayer') ? { x: e.clientX, y: e.clientY, at: caretAt(e.clientX, e.clientY) } : null; });
function holdStart(e) {
  if (!press?.at || !press.at.n.isConnected || Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5) return; const s = getSelection(), now = caretAt(e.clientX, e.clientY);
  if (now && (s.isCollapsed || !inLayer(s.anchorNode)) && !(now.n === press.at.n && now.o === press.at.o)) s.setBaseAndExtent(press.at.n, press.at.o, now.n, now.o);
}
addEventListener('pointermove', e => { if (press && e.buttons & 1) requestAnimationFrame(() => press && holdStart(e)); });
addEventListener('pointerup', e => { if (press) holdStart(e); press = null; }, true);
const inLayer = n => (n?.nodeType === 3 ? n.parentElement : n)?.closest?.('.textLayer');
document.addEventListener('copy', e => { const sel = getSelection(); if (!inLayer(sel.anchorNode) || sel.isCollapsed) return; e.clipboardData.setData('text/plain', joinAccents(pdfjs.normalizeUnicode(sel.toString()).replace(/\0/g, ''))); e.preventDefault(); });
function grab() {
  const sel = getSelection(); if (!cur || !sel.rangeCount || sel.isCollapsed || !(inLayer(sel.anchorNode) || inLayer(sel.focusNode))) return null;
  const g = sel.getRangeAt(0), text = tidy(sel.toString()); if (!text) return null; const rects = []; let last = null;
  for (const d of cur.pages) {
    const layer = d.querySelector('.textLayer'); if (!layer || !g.intersectsNode(layer)) continue; const w = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) { const n = w.currentNode; if (!g.intersectsNode(n)) continue; const r = document.createRange(); r.setStart(n, n === g.startContainer ? g.startOffset : 0); r.setEnd(n, n === g.endContainer ? g.endOffset : n.length); if (r.collapsed) continue; for (const x of boxes(d, [r])) rects.push([d._.n, ...x]); last = r; }
  }
  return rects.length ? { id: cur.id, page: rects[0][0], text, rects: lines(rects), at: last.getBoundingClientRect() } : null;
}
const hidePop = () => { $('pop').hidden = true; closeNote(); };
// Kelime kelime gelen kutuları satır satır birleştirir.
function lines(rects) {
  const out = [];
  for (const [n, x, y, w, h] of rects) { const p = out.at(-1), sameLine = p && p[0] === n && Math.min(p[2] + p[4], y + h) - Math.max(p[2], y) > .5 * Math.min(p[4], h), gap = p && x - (p[1] + p[3]); if (sameLine && gap > -.6 * w - .01 && gap < .03) { const x2 = Math.max(p[1] + p[3], x + w), y2 = Math.max(p[2] + p[4], y + h); p[1] = Math.min(p[1], x); p[2] = Math.min(p[2], y); p[3] = x2 - p[1]; p[4] = y2 - p[2]; } else out.push([n, x, y, w, h]); }
  return out.map(r => r.map((v, i) => i ? +v.toFixed(4) : v));
}
let fromPdf = false;
$('viewer').addEventListener('pointerdown', e => { fromPdf = !!e.target.closest('.page'); if (fromPdf) { hidePop(); if (live) { quotes = quotes.filter(q => q !== live); live = null; drawQuotes(); } } });
addEventListener('blur', endSelect);
addEventListener('pointerup', e => { endSelect(); if (fromPdf) setTimeout(() => { take(); if (!live && !e.target.closest?.('a,button')) hitNote(e); }); fromPdf = false; });
addEventListener('keyup', e => { if (e.shiftKey || e.key === 'Shift') if (inLayer(getSelection().anchorNode)) take(); });
function take() {
  const q = grab(); if (live) quotes = quotes.filter(x => x !== live); live = q; if (!q) return drawQuotes(); const { at } = q; delete q.at; quotes.push(q); drawQuotes();
  float($('pop'), at);
}
function float(p, at) {
  p.hidden = false; const v = $('viewer').getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight; let y = at.bottom + 8; if (y + h > v.bottom - 6) y = Math.max(v.top + 6, at.top - h - 8);
  p.style.left = Math.max(6, Math.min(Math.max(v.left + 6, Math.min(v.right - w - 6, at.right - w / 2)), innerWidth - w - 6)) + 'px'; p.style.top = y + 'px';
}
$('pop').onpointerdown = e => e.preventDefault();
$('pop').onclick = guard(async e => {
  const x = e.target.closest('button'), what = x?.dataset.do || (x?.dataset.color ? 'color' : ''); if (!what) return; const q = live; hidePop(); live = null; getSelection().removeAllRanges();
  if (['color', 'underline', 'note'].includes(what)) {
    quotes = quotes.filter(y => y !== q); drawQuotes(); if (!q) return; if (what === 'color') { lastColor = x.dataset.color; keep.set('renk', lastColor); }
    const n = await addNote({ paper: q.id, page: q.page, type: what === 'underline' ? 'underline' : 'highlight', color: lastColor, text: q.text, rects: q.rects }); if (what === 'note') { const m = document.querySelector(`.pdf:not([hidden]) .ann[data-note="${n.id}"]`); if (m) openNote(n.id, m, true); } return;
  }
  showPane('chat', true); drawQuotes(); if (what === 'pin') $('input').focus(); else ask(L(what === 'explain' ? 'Bu kısmı basitçe açıkla.' : 'Bu kısmı Türkçeye çevir.'));
});
// Ad "... (Kleber 2009)" gibi bitiyorsa kaynak etiketi olarak o kısım yeter.
const briefName = id => nameOf(id).match(/\(([^()]{2,40}\b(?:19|20)\d\d[a-z]?)\)/)?.[1] || short(nameOf(id), 26);
const short = (s, n = 34) => s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
function quoteBox(q, onRemove) {
  const img = 'data' in q || !q.text, b = el('div', { className: 'q' + (q === live ? ' live' : '') }, el('button', { type: 'button', onclick: () => showQuote(q), data: raw }, el('b', { textContent: short(nameOf(q.id), 60) + ', ' + L`s. ${q.page}` }), img ? q.thumb ? el('img', { src: q.thumb, alt: L`Sayfa ${q.page} görüntüsü` }) : el('span', { textContent: L`Sayfa ${q.page} görüntüsü` }) : el('span', { textContent: q.text })));
  if (onRemove) b.append(el('button', { type: 'button', className: 'x', textContent: '×', title: L('Kaldır'), ariaLabel: L('Kaldır'), onclick: onRemove })); return b;
}
function drawQuotes() { $('quotes').replaceChildren(...quotes.map(q => quoteBox(q, () => { if (q === live) { live = null; hidePop(); getSelection().removeAllRanges(); } quotes = quotes.filter(x => x !== q); drawQuotes(); }))); $('quotes').scrollTop = 1e6; allMarks(); }
// ---------- Notlar ----------
// Hepsi araştırma klasöründeki notlar.json dosyasında durur.
let notes = [], noteOn = null, lastColor = keep.get('renk') || 'yellow', allPapers = false, badNotes = ''; if (!['yellow', 'green', 'blue', 'pink'].includes(lastColor)) lastColor = 'yellow';
const COLOR = { yellow: 'Sarı', green: 'Yeşil', blue: 'Mavi', pink: 'Pembe' }, waitSave = new Map();
const noteById = id => notes.find(n => n.id === id), pagesOfNote = n => tabs.find(t => t.id === n.paper)?.pages || [];
const paintNote = n => new Set([n.page, ...n.rects.map(r => r[0])]).forEach(p => { const d = pagesOfNote(n)[p - 1]; if (d?.querySelector('.textLayer')) marks(d); });
async function addNote(b) { const n = await call('noteAdd', b); notes.push(n); paintNote(n); drawNotes(); return n; }
async function saveNote(id, change) { const n = noteById(id); if (!n) return; Object.assign(n, change); paintNote(n); await call('noteSave', { id, ...change }); }
// Yazarken yarım saniye durunca kendiliğinden kaydeder.
function typeNote(id, text) { const n = noteById(id); if (!n) return; n.note = text; clearTimeout(waitSave.get(id)); waitSave.set(id, setTimeout(() => flushNote(id), 500)); }
const flushNote = guard(async id => { if (!waitSave.has(id)) return; clearTimeout(waitSave.get(id)); waitSave.delete(id); const n = noteById(id); if (n) await saveNote(id, { note: n.note }); });
const flushAll = () => Promise.all([...waitSave.keys()].map(id => flushNote(id)));
async function dropNote(id) {
  const n = noteById(id); if (!n) return; clearTimeout(waitSave.get(id)); waitSave.delete(id); await call('noteRemove', { id }); notes = notes.filter(x => x !== n); closeNote(); paintNote(n); drawNotes();
  toast(L('Not silindi'), L('Geri al'), guard(async () => { await addNote(n); }));
}
function noteCard(n, inPop) {
  const area = el('textarea', { value: n.note, rows: 1, placeholder: L('Not yaz…'), ariaLabel: L('Not'), oninput: () => typeNote(n.id, area.value), onblur: () => flushNote(n.id).then(() => inPop && drawNotes()) }), where = (allPapers && !inPop ? '' : '') + L`s. ${n.page}`;
  const tools = el('div', { className: 'ntools' }); if (n.type !== 'free') tools.append(el('span', { className: 'dots' }, ...Object.keys(COLOR).map(c => { const b = el('button', { type: 'button', title: L(COLOR[c]), ariaLabel: L(COLOR[c]), data: { color: c }, onclick: guard(async () => { lastColor = c; keep.set('renk', c); await saveNote(n.id, { color: c }); refreshCard(n.id); }) }); if (c === n.color) b.setAttribute('aria-pressed', 'true'); return b; })), el('button', { type: 'button', className: 'nb', innerHTML: n.type === 'underline' ? '<span class="hl">A</span>' : '<u>A</u>', title: L(n.type === 'underline' ? 'Boya' : 'Altını çiz'), ariaLabel: L(n.type === 'underline' ? 'Boya' : 'Altını çiz'), onclick: guard(async () => { await saveNote(n.id, { type: n.type === 'underline' ? 'highlight' : 'underline' }); refreshCard(n.id); }) }));
  tools.append(el('span', { className: 'grow' }), el('button', { type: 'button', className: 'nb', textContent: L('Sor'), title: L('Claude\'a sor'), onclick: () => { quotes.push({ id: n.paper, page: n.page, text: [n.text, n.note && L`(Notum: ${n.note})`].filter(Boolean).join(' '), rects: n.rects }); closeNote(); showPane('chat', true); drawQuotes(); $('input').focus(); } }), el('button', { type: 'button', className: 'nb del', textContent: L('Sil'), onclick: guard(() => dropNote(n.id)) }));
  const c = el('div', { className: `note c-${n.color} t-${n.type}` + (n.id === noteOn && !inPop ? ' on' : ''), data: { id: n.id } }); if (!inPop) c.append(el('button', { type: 'button', className: 'nq', data: raw, onclick: guard(() => showNote(n.id)) }, el('b', { textContent: where }), ...(n.text ? [el('span', { textContent: n.text })] : [])));
  c.append(area, tools); return c;
}
const refreshCard = id => { const n = noteById(id), inPop = !$('note-pop').hidden && $('note-pop').firstChild?.dataset.id === id; if (inPop) $('note-pop').replaceChildren(noteCard(n, true)); drawNotes(); };
const column = n => (n.rects[0]?.[1] ?? 0) > .48 ? 1 : 0, byPlace = (a, b) => a.page - b.page || column(a) - column(b) || (a.rects[0]?.[2] ?? 0) - (b.rects[0]?.[2] ?? 0); // iki sütunlu sayfada önce sol sütun
function shownNotes() { const q = norm($('note-q').value.trim()).s; return notes.filter(n => (allPapers ? papers.has(n.paper) : n.paper === cur?.id) && (!q || norm(n.text + ' ' + n.note).s.includes(q))); }
function drawNotes() {
  const box = $('note-list'); if (box.contains(document.activeElement) && document.activeElement.localName === 'textarea') return; const top = box.scrollTop, N = shownNotes(), out = [];
  if (badNotes) out.push(el('p', { className: 'bad', textContent: L(badNotes) })); const groups = allPapers ? [...papers.values()] : cur ? [papers.get(cur.id)] : [];
  for (const p of groups) { const G = N.filter(n => n.paper === p?.id).sort(byPlace); if (G.length && allPapers) out.push(el('h3', { textContent: p.name, data: raw })); out.push(...G.map(n => noteCard(n))); }
  if (!N.length && !badNotes) out.push(el('p', { textContent: $('note-q').value ? L('Sonuç yok') : L('Henüz not yok. Makalede bir yeri fareyle seç, renge basıp boya ya da "Not ekle" de.') })); box.replaceChildren(...out); box.scrollTop = top; $('note-copy').disabled = !N.length; $('note-new').disabled = !cur;
}
function markOn(id) { const was = noteById(noteOn); noteOn = id; if (was) paintNote(was); const n = noteById(id); if (n) paintNote(n); $('note-list').querySelectorAll('.note').forEach(c => c.classList.toggle('on', c.dataset.id === id)); }
async function showNote(id) {
  const n = noteById(id); if (!n) return; const t = await activate(n.paper); await load(t); leave(t); markOn(id); const r = n.rects[0], d = t.pages[n.page - 1]; if (!d) return; await goPage(t, n.page); if (r) t.box.scrollTop = d.offsetTop + r[2] * d.offsetHeight - t.box.clientHeight * .3; drawNotes();
}
// PDF'te boyalı yere tıklayınca not kutusu orada açılır.
function hitNote(e) {
  const d = document.elementsFromPoint(e.clientX, e.clientY).find(x => x.classList?.contains('page')); if (!d) return; const b = d.getBoundingClientRect(), x = (e.clientX - b.left) / b.width, y = (e.clientY - b.top) / b.height, size = n => n.rects.reduce((s, r) => s + r[3] * r[4], 0);
  const n = notes.filter(n => n.paper === cur.id && n.rects.some(r => r[0] === d._.n && x >= r[1] && x <= r[1] + r[3] && y >= r[2] - .002 && y <= r[2] + r[4] + .002)).sort((a, b) => size(a) - size(b))[0]; if (n) openNote(n.id, [...d.querySelectorAll(`.ann[data-note="${n.id}"]`)].at(-1) || d);
}
function openNote(id, at, focus) {
  $('pop').hidden = true; const n = noteById(id); if (!n) return; markOn(id); const p = $('note-pop'); p.replaceChildren(noteCard(n, true)); const near = [...document.querySelectorAll(`.pdf:not([hidden]) .ann[data-note="${id}"]`)].at(-1) || at; float(p, near.getBoundingClientRect()); if (focus) p.querySelector('textarea').focus();
  $('note-list').querySelector(`.note[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest' });
}
function closeNote() { const p = $('note-pop'); if (p.hidden) return; p.hidden = true; if (p.firstChild) flushNote(p.firstChild.dataset.id); p.replaceChildren(); drawNotes(); }
addEventListener('pointerdown', e => { if (!$('note-pop').hidden && !e.target.closest('#note-pop,.page')) closeNote(); });
$('notes-one').onclick = $('notes-all').onclick = e => { allPapers = e.currentTarget.id === 'notes-all'; $('notes-all').setAttribute('aria-selected', allPapers); $('notes-one').setAttribute('aria-selected', !allPapers); drawNotes(); };
$('note-q').oninput = () => drawNotes();
$('note-new').onclick = guard(async () => { if (!cur) return; $('note-q').value = ''; const n = await addNote({ paper: cur.id, page: cur.pages.length ? pageNow(cur) : 1, type: 'free', color: 'yellow' }); const c = $('note-list').querySelector(`.note[data-id="${n.id}"]`); c?.scrollIntoView({ block: 'nearest' }); c?.querySelector('textarea').focus(); });
$('note-copy').onclick = guard(async () => {
  await flushAll(); const N = shownNotes(), out = []; for (const p of papers.values()) { const G = N.filter(n => n.paper === p.id).sort(byPlace); if (G.length) out.push(p.name, ...G.map(n => `${L`s. ${n.page}`}${n.text ? `: "${n.text}"` : ''}${n.note ? `\n${L('Not')}: ${n.note}` : ''}`), ''); }
  await navigator.clipboard.writeText(out.join('\n').trim()); $('note-copy').textContent = L('Kopyalandı'); setTimeout(() => $('note-copy').textContent = L('Kopyala'), 1500);
});

// ---------- Alan seçme (ekran alıntısı gibi) ----------
// Görüntü ekrandan değil PDF'in kendisinden, daha yüksek çözünürlükte alınır.
let snip = null;
const inBox = e => { const b = cur.box, r = b.getBoundingClientRect(); return [Math.max(r.left, Math.min(r.left + b.clientWidth, e.clientX)) - r.left + b.scrollLeft, Math.max(r.top, Math.min(r.top + b.clientHeight, e.clientY)) - r.top + b.scrollTop]; };
function snipMode(on) {
  if (on && !cur?.pages.length) return; snip = on ? { t: cur } : null; $('snip').hidden = !on; $('snip-box').hidden = true; $('snip-tip').hidden = false; $('snap').setAttribute('aria-pressed', on); if (on) { hidePop(); getSelection().removeAllRanges(); }
}
function drawSnip() {
  if (!snip?.from) return; const b = snip.t.box, [x, y] = inBox(snip.last), l = Math.min(x, snip.from[0]), t = Math.min(y, snip.from[1]); snip.area = { x: l, y: t, w: Math.abs(x - snip.from[0]), h: Math.abs(y - snip.from[1]) };
  Object.assign($('snip-box').style, { left: l - b.scrollLeft + 'px', top: t - b.scrollTop + 'px', width: snip.area.w + 'px', height: snip.area.h + 'px' });
}
$('snip').onpointerdown = e => {
  if (e.button || !snip) return; e.preventDefault(); $('snip').setPointerCapture(e.pointerId); snip.from = inBox(e); snip.last = e; $('snip-box').hidden = false; $('snip-tip').hidden = true; drawSnip();
  // Kenara gelince sayfa kendiliğinden kayar.
  const tick = () => { if (!snip?.from) return; const r = snip.t.box.getBoundingClientRect(), y = snip.last.clientY, d = y > r.bottom - 26 ? y - r.bottom + 26 : y < r.top + 26 ? y - r.top - 26 : 0; if (d) { snip.t.box.scrollTop += Math.max(-18, Math.min(18, d * .5)); drawSnip(); } requestAnimationFrame(tick); }; requestAnimationFrame(tick);
};
$('snip').onpointermove = e => { if (snip?.from) { snip.last = e; drawSnip(); } };
$('snip').onpointerup = guard(async e => {
  if (!snip?.from) return; snip.last = e; drawSnip(); const { t, area } = snip; if (area.w < 8 || area.h < 8) { snip.from = null; $('snip-box').hidden = true; $('snip-tip').hidden = false; return; }
  snipMode(false); const q = await cut(t, area); if (!q) return; quotes.push(q); showPane('chat', true); drawQuotes(); $('input').focus();
});
$('snip').onpointercancel = () => snipMode(false);
$('snip').addEventListener('wheel', e => { if (e.ctrlKey || e.metaKey || !snip) return; snip.t.box.scrollBy(e.deltaX, e.deltaY * (e.deltaMode ? 16 : 1)); drawSnip(); }, { passive: true });
$('snap').onclick = () => snipMode(!snip);
async function cut(t, a) {
  const parts = []; // seçim iki sayfaya taşabilir
  for (const d of t.pages) { const X = d.offsetLeft, Y = d.offsetTop, x1 = Math.max(a.x, X), y1 = Math.max(a.y, Y), x2 = Math.min(a.x + a.w, X + d.offsetWidth), y2 = Math.min(a.y + a.h, Y + d.offsetHeight); if (x2 - x1 > 3 && y2 - y1 > 3) parts.push({ d, x1, y1, x2, y2 }); }
  if (!parts.length) throw new Error(L('Seçtiğin alanda sayfa yok')); const L0 = Math.min(...parts.map(p => p.x1)), T0 = parts[0].y1, W = Math.max(...parts.map(p => p.x2)) - L0, H = parts.at(-1).y2 - T0, zoomed = parts[0].d._.s, k = Math.min(1568 / Math.max(W, H), 4 / zoomed);
  const out = el('canvas', { width: Math.max(1, Math.round(W * k)), height: Math.max(1, Math.round(H * k)) }), g = out.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, out.width, out.height);
  for (const { d, x1, y1, x2, y2 } of parts) {
    const o = d._, f = d.offsetWidth / o.v1.width * k, c = el('canvas', { width: Math.max(1, Math.round((x2 - x1) * k)), height: Math.max(1, Math.round((y2 - y1) * k)) });
    await o.p.render({ canvas: c, viewport: o.p.getViewport({ scale: f, offsetX: -(x1 - d.offsetLeft) * k, offsetY: -(y1 - d.offsetTop) * k }) }).promise; g.drawImage(c, Math.round((x1 - L0) * k), Math.round((y1 - T0) * k));
  }
  const s = Math.min(1, 520 / out.width, 300 / out.height), th = el('canvas', { width: Math.max(1, Math.round(out.width * s)), height: Math.max(1, Math.round(out.height * s)) }), tg = th.getContext('2d'); tg.imageSmoothingQuality = 'high'; tg.drawImage(out, 0, 0, th.width, th.height);
  return { id: t.id, page: parts[0].d._.n, text: '', data: out.toDataURL('image/jpeg', .92), thumb: th.toDataURL('image/jpeg', .8), rects: parts.map(({ d, x1, y1, x2, y2 }) => [d._.n, (x1 - d.offsetLeft) / d.offsetWidth, (y1 - d.offsetTop) / d.offsetHeight, (x2 - x1) / d.offsetWidth, (y2 - y1) / d.offsetHeight].map((v, i) => i ? +v.toFixed(4) : v)) };
}

// ---------- Bulma ----------
let findAll = false, findT, findTurn = 0;
const hitsIn = (pages, needle) => { const out = []; pages.forEach((p, i) => { const s = norm(p).s; for (let a = s.indexOf(needle), k = 0; a >= 0; a = s.indexOf(needle, a + needle.length)) out.push({ page: i + 1, k: k++, near: findAll && out.length < 60 ? [s.slice(Math.max(0, a - 50), a), s.slice(a, a + needle.length), s.slice(a + needle.length, a + needle.length + 70)] : null }); }); return out; };
function openFind() { if (!cur) return; $('find').hidden = false; const s = getSelection().toString().trim(); if (s && s.length < 80 && inLayer(getSelection().anchorNode)) $('find-q').value = tidy(s); $('find-q').focus(); $('find-q').select(); if ($('find-q').value) runFind(); }
function closeFind() { $('find').hidden = true; tabs.forEach(t => t.find = null); allMarks(); cur?.box.focus({ preventScroll: true }); }
const runFind = guard(async (keepPlace) => {
  const turn = ++findTurn, q = norm($('find-q').value.trim()).s.trim(); tabs.forEach(t => t.find = null); $('find-n').textContent = ''; $('find-list').hidden = !findAll || !q; if (!q || !cur) return allMarks();
  $('find-n').textContent = L('Aranıyor…'); const t = cur, P = await textsOf(t.id); if (turn !== findTurn) return;
  const hits = hitsIn(P, q), from = keepPlace ? pageNow(t) : 1; t.find = { q, hits, at: Math.max(0, hits.findIndex(h => h.page >= from)), hit: null }; t.find.hit = hits[t.find.at] || null; allMarks(); await showHit();
  if (!findAll) return; const list = $('find-list'); list.replaceChildren(el('p', { textContent: L('Aranıyor…') })); const rows = [];
  for (const x of [...tabs]) { let R; try { R = hitsIn(await textsOf(x.id), q); } catch { continue; } if (turn !== findTurn) return; for (const h of R.slice(0, 60)) rows.push(el('button', { type: 'button', data: raw, onclick: guard(async () => { const y = await activate(x.id); await load(y); tabs.forEach(z => z.find = null); y.find = { q, hits: R, at: R.indexOf(h), hit: h }; allMarks(); await showHit(); }) }, el('b', { textContent: nameOf(x.id) + ', ' + L`s. ${h.page}` }), '…' + h.near[0], el('mark', { textContent: h.near[1] }), h.near[2] + '…')); }
  list.replaceChildren(...(rows.length ? rows : [el('p', { textContent: L('Sonuç yok') })]));
});
async function showHit() { const f = cur?.find; if (!f) return; $('find-n').textContent = f.hits.length ? `${f.at + 1} / ${f.hits.length}` : L('Sonuç yok'); if (f.hit) await goPage(cur, f.hit.page, true); }
const step = guard(async n => { const f = cur?.find; if (!f) return runFind(true); if (!f.hits.length) return; const was = f.hit.page; f.at = (f.at + n + f.hits.length) % f.hits.length; f.hit = f.hits[f.at]; const d = cur.pages[was - 1]; if (d?.querySelector('.textLayer')) marks(d); await showHit(); });
$('open-find').onclick = openFind; $('find-close').onclick = closeFind; $('find-prev').onclick = () => step(-1); $('find').onsubmit = e => { e.preventDefault(); step(1); };
$('find-q').oninput = () => { clearTimeout(findT); findT = setTimeout(() => runFind(true), 250); }; $('find-q').onkeydown = e => { if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); step(-1); } };
$('find-all').onclick = () => { findAll = !findAll; $('find-all').setAttribute('aria-pressed', findAll); runFind(true); };

// ---------- Sekmeler ve liste ----------
const saveTabs = () => call('tabs', { open: tabs.map(t => t.id), active: cur?.id ?? null }).catch(e => toast(e.message));
const closeX = (title, f) => el('button', { type: 'button', className: 'x', textContent: '×', title: L(title), ariaLabel: L(title), onclick: e => { e.stopPropagation(); f(); } });
function drawTabs() {
  $('tabs').replaceChildren(...tabs.map(t => {
    const b = el('div', { className: 'tab' + (t === cur ? ' on' : ''), draggable: true, title: nameOf(t.id) + '\n' + (papers.get(t.id)?.path || ''), data: raw }, el('button', { type: 'button', role: 'tab', ariaSelected: String(t === cur), textContent: nameOf(t.id), onclick: guard(() => activate(t.id)), ondblclick: guard(() => rename(t.id)) }), closeX('Sekmeyi kapat', () => closeTab(t)));
    b.onauxclick = e => { if (e.button === 1) { e.preventDefault(); closeTab(t); } }; b.onmousedown = e => { if (e.button === 1) e.preventDefault(); };
    b.ondragstart = e => { dragged = t; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/x-tab', t.id); setTimeout(() => b.classList.add('drag')); }; b.ondragend = () => { dragged = null; drawTabs(); saveTabs(); };
    b.ondragover = e => { if (!dragged) return; e.preventDefault(); if (dragged === t) return; const r = b.getBoundingClientRect(), after = e.clientX > r.left + r.width / 2, rest = tabs.filter(x => x !== dragged), i = rest.indexOf(t) + (after ? 1 : 0); if (tabs.indexOf(dragged) !== i) { rest.splice(i, 0, dragged); tabs = rest; const node = $('tabs').querySelector('.drag'); if (node) after ? b.after(node) : b.before(node); } };
    return b;
  }));
  $('tabs').querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const none = !tabs.length; $('nothing').hidden = !none; $('tools').hidden = none; if (none) { $('find').hidden = true; back.hidden = true; }
  document.title = cur ? nameOf(cur.id) + ' - Ai Paper Viewer' : `${S?.research?.name || ''} - Ai Paper Viewer`; drawScope();
}
let dragged = null;
$('tabs').addEventListener('wheel', e => { if (!e.ctrlKey && e.deltaY && !e.deltaX) $('tabs').scrollLeft += e.deltaY; }, { passive: true });
async function activate(id) {
  let t = tabs.find(x => x.id === id); if (!t) { if (!papers.has(id)) throw new Error(L('Bu makale araştırmada yok')); t = makeTab(id); tabs.push(t); }
  if (cur !== t) {
    if (snip) snipMode(false);
    if (cur) { remember(cur); cur.box.hidden = true; } hidePop(); if (live) { quotes = quotes.filter(q => q !== live); live = null; drawQuotes(); }
    cur = t; t.box.hidden = false; back.hidden = !t.trail.length; if (t.pages.length) { t.pages.forEach(p => size(t, p)); restore(t); align(t); t.pages.forEach(p => p._.near && draw(p)); }
    drawTabs(); drawLib(); drawToc(); drawNotes(); showZoom(); showPage(); saveTabs(); if (!$('find').hidden) runFind(true);
  }
  load(t).catch(() => {}); return t;
}
function closeTab(t) {
  const i = tabs.indexOf(t); if (i < 0) return; if (snip) snipMode(false); if (t === cur) remember(t); t.closed = true; t.gen++; t.observer?.disconnect(); t.box.remove(); quotes = quotes.filter(q => q.id !== t.id); if (live?.id === t.id) live = null; hidePop(); off.delete(t.id);
  const pending = texts.get(t.id); Promise.resolve(pending).catch(() => {}).finally(() => closeDoc(t.doc)); tabs.splice(i, 1); drawQuotes();
  if (t === cur) { cur = null; const next = tabs[i] || tabs[i - 1]; if (next) return void activate(next.id); } drawTabs(); drawLib(); drawToc(); drawNotes(); showPage(); saveTabs();
}
async function rename(id) { const { choice, input } = await askBox(L('Sekmenin adı'), L('Yalnızca bu uygulamadaki ad değişir, PDF dosyasına dokunulmaz.'), [[L('Vazgeç'), ''], [L('Kaydet'), 'ok']], nameOf(id)); if (choice) { papers.set(id, await call('rename', { id, name: input })); drawTabs(); drawLib(); } }
function drawLib() {
  const top = $('tree').scrollTop;
  $('tree').replaceChildren(...(papers.size ? [...papers.values()].map(p => el('div', { className: 'paper' + (tabs.some(t => t.id === p.id) ? ' open' : '') + (cur?.id === p.id ? ' on' : '') + (p.exists ? '' : ' gone'), title: p.exists ? p.path : L('Dosya yerinde yok'), data: raw }, el('button', { type: 'button', onclick: guard(() => activate(p.id)) }, el('span', { textContent: p.name })), closeX('Araştırmadan çıkar', guard(async () => {
    const { choice } = await askBox(L('Araştırmadan çıkarılsın mı?'), p.name + '. ' + L('PDF silinmez, araştırma klasöründeki "Çıkarılanlar" klasörüne taşınır. Notların da notlar.json içinde kalır.'), [[L('Vazgeç'), ''], [L('Çıkar'), 'ok']]); if (!choice) return;
    const t = tabs.find(x => x.id === p.id); if (t) closeTab(t); texts.delete(p.id); take2(await call('remove', { id: p.id })); drawLib(); drawNotes();
  })))) : [el('p', { textContent: L('Henüz makale eklemedin.') })])); $('tree').scrollTop = top;
}
const take2 = s => { papers = new Map(s.papers.map(p => [p.id, p])); if (s.notes && !waitSave.size) { notes = s.notes; badNotes = s.notesError || ''; } };
let tocTurn = 0;
async function drawToc() {
  const turn = ++tocTurn, t = cur, out = $('toc'); if (!t?.doc) return out.replaceChildren(); t.outline ??= await t.doc.getOutline().catch(() => null) || []; if (turn !== tocTurn) return;
  const row = (x, depth) => { const b = el('button', { type: 'button', textContent: x.title, data: raw, onclick: guard(() => x.dest && jump(t, x.dest)) }); b.style.paddingLeft = 9 + depth * 14 + 'px'; return [b, ...(depth < 3 ? x.items.flatMap(y => row(y, depth + 1)) : [])]; };
  out.replaceChildren(...(t.outline.length ? t.outline.flatMap(x => row(x, 0)) : [el('p', { textContent: L("Bu PDF'te içindekiler listesi yok.") })]));
}
const seg = toc => { $('seg-lib').setAttribute('aria-selected', !toc); $('seg-toc').setAttribute('aria-selected', toc); $('tree').hidden = toc; $('toc').hidden = !toc; };
$('seg-lib').onclick = () => seg(false); $('seg-toc').onclick = () => seg(true);

// ---------- Makale açma ----------
async function openPaths(paths, from) {
  toast(L('Makaleler araştırma klasörüne kopyalanıyor…')); const r = await call('add', { paths, from }); $('toast').hidden = true; take2(r); for (const id of r.ids) if (!tabs.some(t => t.id === id)) tabs.push(makeTab(id)); drawLib(); drawTabs();
  if (r.ids.length) await activate(r.ids[0]); if (r.bad.length) toast(L`Açılamadı: ${r.bad.join(', ')}`);
}
const picked = new Set(); let at = null, folderFor = null; // folderFor: klasör seçiliyorsa sonucu alacak işlev
const fmt = f => new Date(f.time).toLocaleDateString(lang === 'en' ? 'en-GB' : 'tr-TR') + '  ' + (f.size / 1048576).toFixed(1).replace('.', lang === 'en' ? '.' : ',') + ' MB';
const paintPicked = () => { if (folderFor) { $('browser-open').disabled = !at?.path; $('browser-open').textContent = L('Bu klasörü seç'); return; } $('browser-open').disabled = !picked.size; $('browser-open').textContent = picked.size ? L`${picked.size} makaleyi ekle` : L('Ekle'); };
const browse = guard(async p => {
  const r = await call('browse', { path: p }); at = r; $('path').value = r.path; $('places').replaceChildren(...r.places.map(x => el('button', { type: 'button', className: 'ghost small', textContent: L(x.label), onclick: () => browse(x.path) })));
  const files = folderFor ? [] : r.files.map(f => { const c = el('input', { type: 'checkbox', checked: picked.has(f.path), onchange: () => { c.checked ? picked.add(f.path) : picked.delete(f.path); paintPicked(); } }), l = el('label', { title: f.name, ondblclick: () => { picked.add(f.path); $('browser-open').click(); } }, c, el('span', { textContent: f.name, data: raw }), el('small', { textContent: fmt(f), data: raw })); return l; });
  $('dirs').replaceChildren(...(r.parent ? [el('button', { type: 'button', textContent: L('↑ Üst klasör'), onclick: () => browse(r.parent) })] : []), ...(files.length ? files : [el('p', { textContent: folderFor ? L`Bu klasörde ${r.files.length} PDF var.` : L('Bu klasörde PDF yok.') })]), ...(r.dirs.length ? [el('hr')] : []), ...r.dirs.map(d => el('button', { type: 'button', className: 'dir', textContent: d.name + ' ›', data: raw, onclick: () => browse(d.path) }))); $('dirs').scrollTop = 0; $('pick-all').disabled = !files.length; paintPicked();
});
const showBrowser = (folder, start) => { folderFor = folder; picked.clear(); at = null; $('browser-title').textContent = folder ? L('Klasör seç') : L('Makale seç'); $('pick-all').hidden = !!folder; paintPicked(); $('browser').showModal(); browse(start || ''); };
const pick = () => { if (S?.research && !document.querySelector('dialog[open]')) showBrowser(null); };
$('path-form').onsubmit = e => { e.preventDefault(); browse($('path').value.trim().replace(/^"|"$/g, '')); }; $('browser-cancel').onclick = () => $('browser').close();
$('pick-all').onclick = () => { const all = at.files.every(f => picked.has(f.path)); at.files.forEach(f => all ? picked.delete(f.path) : picked.add(f.path)); $('dirs').querySelectorAll('input').forEach(c => c.checked = !all); paintPicked(); };
$('browser-open').onclick = guard(async () => { if (folderFor) { const f = folderFor, d = at?.path; if (!d) return; $('browser').close(); return void await f(d); } const p = [...picked]; if (!p.length) return; $('browser').close(); await openPaths(p, at.path); });
$('add').onclick = $('add2').onclick = pick;
const hasFiles = e => !!S?.research && [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); $('drop').hidden = false; }); addEventListener('dragleave', e => { if (!e.relatedTarget) $('drop').hidden = true; });
addEventListener('drop', guard(async e => {
  if (!hasFiles(e)) return; e.preventDefault(); $('drop').hidden = true; const files = [...e.dataTransfer.files].filter(f => /\.pdf$/i.test(f.name)); if (!files.length) throw new Error(L('Yalnızca PDF dosyaları açılır')); const paths = [];
  for (const f of files) { const r = await fetch('/api/upload?name=' + encodeURIComponent(f.name), { method: 'POST', headers: { 'x-apv': '1' }, body: f }), j = await r.json(); r.ok ? paths.push(j.path) : toast(L(j.error)); } if (paths.length) await openPaths(paths);
}));

// ---------- Claude ----------
const off = new Set(); // işareti kaldırılan sekmeler
const scopeIds = () => tabs.filter(t => !off.has(t.id)).map(t => t.id);
function drawScope() {
  const n = scopeIds().length; $('scope').textContent = n ? L`${n} makale` : L('Makale seçili değil'); $('scope').disabled = !tabs.length;
  $('scope-list').replaceChildren(el('p', { textContent: L('Claude soruna cevap verirken işaretli makaleleri okur.') }), el('div', { className: 'row' }, el('button', { type: 'button', className: 'ghost small', textContent: L('Hepsi'), onclick: () => { off.clear(); drawScope(); } }), el('button', { type: 'button', className: 'ghost small', textContent: L('Yalnızca bu sekme'), onclick: () => { tabs.forEach(t => t === cur ? off.delete(t.id) : off.add(t.id)); drawScope(); } })),
    ...tabs.map(t => el('label', {}, el('input', { type: 'checkbox', checked: !off.has(t.id), onchange: e => { e.target.checked ? off.delete(t.id) : off.add(t.id); $('scope').textContent = scopeIds().length ? L`${scopeIds().length} makale` : L('Makale seçili değil'); } }), el('span', { textContent: nameOf(t.id), data: raw })))); if (!tabs.length) $('scope-list').hidden = true;
}
// ---------- Kullanım ----------
const WIN = { five_hour: '5 saatlik limit', seven_day: 'Haftalık limit' };
const big = n => n < 1000 ? String(n) : (n / 1000).toFixed(n < 1e4 ? 1 : 0).replace('.', lang === 'en' ? '.' : ',') + (lang === 'en' ? 'k' : ' bin');
const spentText = t => L`${big(t.fresh + t.cached + t.out)} token` + (t.cached ? ' ' + L`(${big(t.cached)} önbellekten)` : '');
function when(sec) { const d = new Date(sec * 1000), loc = lang === 'en' ? 'en-GB' : 'tr-TR', time = d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' }); return d.toDateString() === new Date().toDateString() ? L`bugün ${time}` : d.toLocaleDateString(loc, { weekday: 'long', day: 'numeric', month: 'long' }) + ' ' + time; }
let looking = false, lookErr = '';
async function lookUsage() {
  if (looking || chatAbort || !('limits' in S) || S.settings.provider !== 'cli' || Date.now() - (S.limits?.at || 0) < 120000) return;
  looking = true; lookErr = ''; drawUsage(); try { Object.assign(S, await call('usage')); } catch (e) { lookErr = L(e.message); } looking = false; drawUsage();
}
function drawUsage() {
  const W = Object.entries(S.limits?.windows || {}).filter(([k]) => WIN[k]).map(([k, w]) => ({ k, ...w, over: w.resets && w.resets * 1000 < Date.now() })), live = W.filter(w => !w.over), left = live.length ? Math.round(100 - Math.max(...live.map(w => w.used)) * 100) : null, api = S.settings.provider === 'api';
  $('usage').textContent = left == null ? L('Kullanım') : L`%${left} kaldı`; $('usage').className = 'ghost small' + (left != null && left <= 20 ? ' low' : '');
  const last = S.messages.findLast(m => m.tokens)?.tokens, rows = W.map(w => { const u = Math.round(w.used * 100), bar = el('i'); bar.style.width = (w.over ? 100 : 100 - u) + '%'; return el('div', { className: 'use' + (!w.over && u >= 80 ? ' low' : '') }, el('div', {}, el('b', { textContent: L(WIN[w.k]) }), el('span', { textContent: w.over ? L('sıfırlandı') : L`%${100 - u} kaldı` })), el('div', { className: 'ubar' }, bar), el('small', { textContent: w.over ? L('Sonraki sorunda güncellenir.') : w.resets ? L`Sıfırlanma: ${when(w.resets)}` : '' })); });
  if (looking) rows.push(el('p', { textContent: L('Kullanım öğreniliyor…') })); else if (lookErr) rows.push(el('p', { textContent: lookErr }));
  else if (!('limits' in S)) rows.push(el('p', { textContent: L('Program eski haliyle çalışıyor. Siyah pencereleri kapatıp Ai Paper Viewer.bat dosyasını yeniden aç.') }));
  else if (!rows.length) rows.push(el('p', { textContent: api ? L('API anahtarı kullanıyorsun. Bunun plan limiti yok, harcadığın kadar ödersin.') : L("Claude'a bir soru sorunca planında ne kadar kaldığı burada görünür.") }));
  if (last) rows.push(el('small', { textContent: L`Son cevap: ${spentText(last)}` })); if (S.limits?.at && W.length) rows.push(el('small', { textContent: L`Son güncelleme: ${when(S.limits.at / 1000)}. Bu kutuyu açınca yenilenir.` })); $('usage-box').replaceChildren(...rows);
}
const openBox = (id, box, on) => { $(box).hidden = !on; $(id).setAttribute('aria-expanded', on); };
$('usage').onclick = () => { drawUsage(); openBox('scope', 'scope-list', false); openBox('usage', 'usage-box', $('usage-box').hidden); if (!$('usage-box').hidden) lookUsage(); };
$('scope').onclick = () => { openBox('usage', 'usage-box', false); const h = !$('scope-list').hidden; $('scope-list').hidden = h; $('scope').setAttribute('aria-expanded', !h); };
const TOOL = { Read: 'Okuyor', read_paper: 'Okuyor', Grep: 'Arıyor', search: 'Arıyor', Glob: 'Bakıyor' };
const label = (text) => { const one = new Set(cites(text).map(c => c.id)).size < 2; return (id, page) => (one ? '' : briefName(id) + ', ') + L`s. ${page}`; };
const paintAnswer = (box, text) => { box.innerHTML = md(text, label(text), id => papers.has(id)); };
$('messages').addEventListener('click', e => { const c = e.target.closest('.cite'); if (c) showCite(c.dataset.id, Number(c.dataset.page), c.dataset.text); });
const userBox = m => el('div', { className: 'msg user' }, ...(m.quotes || []).map(q => quoteBox(q)), ...(m.images || []).map(q => quoteBox(q)), el('div', { textContent: m.text }));
const copyBtn = text => el('button', { type: 'button', className: 'copy', textContent: L('Kopyala'), onclick: guard(async e => { await navigator.clipboard.writeText(text.replace(/\[\[(\w{8}):(\d+)(?:\|[^\]]*)?\]\]/g, (_, id, p) => `(${briefName(id)}, ${L`s. ${p}`})`)); const b = e.target; b.textContent = L('Kopyalandı'); setTimeout(() => b.textContent = L('Kopyala'), 1500); }) });
const foot = m => el('div', { className: 'foot' }, copyBtn(m.text), ...(m.tokens ? [el('span', { textContent: spentText(m.tokens), title: L('Bu soru için okunan ve yazılan toplam token. Önbellekten okunanlar çok daha az sayılır.') })] : []));
function drawChat() {
  drawUsage();
  const box = $('messages'); box.replaceChildren(); if (!S.messages.length) return box.append(el('p', { className: 'empty', textContent: L('Açık makalelerin hepsine birden soru sorabilirsin. Bir yeri fareyle seçersen soruya eklenir, cevaptaki sayfa numarasına tıklayınca o yer açılır.') }));
  for (const m of S.messages) if (m.role === 'user') box.append(userBox(m)); else { const d = el('div', { className: 'msg' }); paintAnswer(d, m.text); box.append(d); if (m.cut) box.append(el('div', { className: 'tools', textContent: L('Cevap yarıda kaldı') })); if (m.text) box.append(foot(m)); } box.scrollTop = box.scrollHeight;
}
// Cevap yazılırken aşağı kaydırma: kullanıcı yukarı çıktığı an bırakılır, kendisi en alta inince yeniden başlar.
let follow = true, dragging = false, lastTop = 0;
const toEnd = () => { if (follow && !dragging) { const b = $('messages'); b.scrollTop = b.scrollHeight; lastTop = b.scrollTop; } };
{ const b = $('messages'), left = () => b.scrollHeight - b.scrollTop - b.clientHeight;
  b.addEventListener('scroll', () => { const y = b.scrollTop; if (left() <= 2 || (y > lastTop && left() < 24)) follow = true; else if (y < lastTop) follow = false; lastTop = y; });
  b.addEventListener('wheel', e => { if (e.deltaY < 0 && !e.ctrlKey && b.scrollTop > 0) follow = false; }, { passive: true });
  b.addEventListener('pointerdown', e => { if (e.target === b && e.offsetX >= b.clientWidth) dragging = true; });
  for (const n of ['pointerup', 'pointercancel', 'blur']) addEventListener(n, () => { if (dragging) { dragging = false; follow = left() < 24; } }); }
async function ask(message) {
  if (chatAbort || !message.trim()) return; const ids = [...new Set([...scopeIds(), ...quotes.map(q => q.id)])]; if (!ids.length) return toast(L('Önce bir makale aç'));
  const box = $('messages'); box.querySelector('.empty')?.remove(); let frame = 0;
  const Q = quotes.filter(q => !q.data).map(({ id, page, text, rects }) => ({ id, page, text, rects })), I = quotes.filter(q => q.data).map(({ id, page, data, thumb, rects }) => ({ id, page, data, thumb, rects })), u = { role: 'user', text: message, quotes: Q, images: I.map(({ data, ...x }) => ({ ...x, text: '' })) }, t = cur, page = t?.pages.length ? pageNow(t) : 1;
  quotes = []; live = null; hidePop(); drawQuotes(); const ac = chatAbort = new AbortController(); $('send').textContent = L('Durdur'); const tools = el('div', { className: 'tools', textContent: L('Düşünüyor…') }), out = el('div', { className: 'msg' }); box.append(userBox(u), out, tools); follow = true; toEnd(); let text = '', cut = false, spent = null;
  const paint = () => { frame = 0; paintAnswer(out, text.replace(/\[\[?[^\]]*\]?$/, m => /^\[\[/.test(m) || m === '[' ? '' : m)); toEnd(); };
  try {
    const need = ids.filter(id => !papers.get(id)?.hasText); for (const [i, id] of need.entries()) { tools.textContent = L`Makaleler hazırlanıyor… ${i + 1 + '/' + need.length}`; texts.delete(id); await textsOf(id); ac.signal.throwIfAborted(); } tools.textContent = L('Düşünüyor…');
    const r = await fetch('/api/chat', { method: 'POST', signal: ac.signal, headers: { 'x-apv': '1', 'content-type': 'application/json' }, body: JSON.stringify({ message, scope: ids, active: t?.id, page, quotes: Q, images: I }) }); if (!r.ok) throw new Error(L((await r.json()).error));
    const rd = r.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = '';
    for (;;) {
      const { done, value } = await rd.read(); if (done) break; buf += value; const lines = buf.split('\n'); buf = lines.pop();
      for (const l of lines) {
        const o = JSON.parse(l);
        if (o.type === 'text') { text += o.text; frame ||= requestAnimationFrame(paint); tools.textContent = L('Yazıyor…'); }
        if (o.type === 'tool') { const id = (o.detail || '').match(/[0-9a-f]{8}(?=[\\/]|$)/)?.[0]; tools.textContent = L(TOOL[o.name] || 'Bakıyor') + (o.query ? ': ' + short(o.query, 50) : id && papers.has(id) ? ': ' + short(nameOf(id), 50) : '…'); }
        if (o.type === 'tokens') spent = o.tokens;
        if (o.type === 'limits') { S.limits = o.limits; drawUsage(); }
        if (o.type === 'notice') box.insertBefore(el('div', { className: 'tools', textContent: L(o.text) }), tools);
        if (o.type === 'error') { cut = true; box.insertBefore(el('div', { className: 'msg error', textContent: L(o.text) }), tools); }
        if (o.type !== 'text') toEnd();
      }
    }
  } catch (e) { cut = true; const stop = e.name === 'AbortError'; box.insertBefore(el('div', { className: stop ? 'tools' : 'msg error', textContent: stop ? L('Durduruldu') : L(e.message) }), tools); }
  finally {
    cancelAnimationFrame(frame); if (text.trim()) { paintAnswer(out, text); const done = { role: 'assistant', text, cut, ...(spent ? { tokens: spent } : {}) }; tools.before(foot(done)); S.messages.push(u, done); drawUsage(); } else out.remove(); if (cut && !text.trim() && !$('input').value) { $('input').value = message; }
    tools.remove(); toEnd(); chatAbort = null; $('send').textContent = L('Gönder');
  }
}
$('ask').onsubmit = e => { e.preventDefault(); if (chatAbort) return chatAbort.abort(); const v = $('input').value; if (v.trim()) { $('input').value = ''; ask(v); } };
$('input').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!chatAbort) $('ask').requestSubmit(); } };
$('new-chat').onclick = guard(async () => { if (chatAbort) return toast(L('Önce cevabı durdur')); if (S.messages.length) { const { choice } = await askBox(L('Sohbet silinsin mi?'), L('Yeni sohbet açınca bu konuşma silinir.'), [[L('Vazgeç'), ''], [L('Sil ve yeni aç'), 'ok']]); if (!choice) return; } await call('newChat'); S.messages = []; drawChat(); });

// ---------- Paneller ve ayarlar ----------
function showPane(id, on) {
  const p = $(id); p.hidden = !on; $('toggle-' + id).setAttribute('aria-pressed', on); const b = $('fold-' + id), [show, hide] = { lib: ['Makale listesini göster', 'Makale listesini gizle'], notes: ['Notları göster', 'Notları gizle'], chat: ["Claude'u göster", "Claude'u gizle"] }[id]; b.setAttribute('aria-expanded', on); b.title = L(on ? hide : show); b.setAttribute('aria-label', b.title); keep.set('panel:' + id, on ? '1' : '0');
}
for (const id of ['lib', 'notes', 'chat']) { $('toggle-' + id).onclick = $('fold-' + id).onclick = () => showPane(id, $(id).hidden); if (keep.get('panel:' + id) === '0') showPane(id, false); const w = Number(keep.get('en:' + id)); if (w > 100 && w < innerWidth * .6) $(id).style.width = w + 'px'; }
document.querySelectorAll('.bridge button').forEach(b => b.onpointerdown = e => e.stopPropagation());
document.querySelectorAll('.split').forEach(s => s.onpointerdown = e => { const p = $(s.dataset.pane); if (p.hidden) return; e.preventDefault(); s.setPointerCapture(e.pointerId); const x = e.clientX, w = p.offsetWidth, room = w + $('view-pane').offsetWidth - 240;
  s.onpointermove = m => p.style.width = Math.max({ lib: 120, notes: 170 }[p.id] || 240, Math.min(room, w + (s.dataset.side === 'left' ? m.clientX - x : x - m.clientX))) + 'px'; s.onpointerup = () => { s.onpointermove = null; keep.set('en:' + p.id, p.offsetWidth); }; });
const root = document.documentElement; let savedTheme = root.dataset.theme;
document.querySelectorAll('[name=theme]').forEach(r => r.onchange = () => root.dataset.theme = r.value);
$('open-settings').onclick = () => {
  document.querySelector(`[name=lang][value=${lang}]`).checked = true; savedTheme = root.dataset.theme; document.querySelector(`[name=theme][value=${savedTheme}]`).checked = true;
  const c = S.settings; document.querySelector(`[name=provider][value=${c.provider}]`).checked = true; $('cli-state').textContent = S.claudeCode ? L('Bulundu. Claude aboneliğini kullanır.') : L('Bu bilgisayarda bulunamadı. Kurup bir kez giriş yapman gerekir. Claude aboneliğini kullanır.');
  $('cli-model').value = c.cliModel; $('api-model').value = c.apiModel; $('api-key').value = ''; $('api-key').placeholder = c.hasKey ? L('Kayıtlı, değiştirmek için yenisini yaz') : 'sk-ant-…'; $('clear-key').hidden = !c.hasKey; $('rules').value = c.rules; $('settings').returnValue = ''; $('settings').showModal();
};
$('settings-cancel').onclick = () => $('settings').close();
$('clear-key').onclick = guard(async () => { Object.assign(S, await call('settings', { clearKey: true })); $('clear-key').hidden = true; $('api-key').placeholder = 'sk-ant-…'; });
$('settings').onclose = guard(async () => {
  if ($('settings').returnValue !== 'ok') { root.dataset.theme = savedTheme; return; } keep.set('tema', root.dataset.theme);
  setLang(document.querySelector('[name=lang]:checked').value); if (S.research) { drawTabs(); drawLib(); drawToc(); drawNotes(); if (!chatAbort) drawChat(); drawQuotes(); showZoom(); } else drawHome();
  Object.assign(S, await call('settings', { provider: document.querySelector('[name=provider]:checked').value, cliModel: $('cli-model').value, apiModel: $('api-model').value, apiKey: $('api-key').value, rules: $('rules').value })); $('api-key').value = ''; if (S.research) drawUsage();
});
addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]') || !S?.research) return; const k = e.key.toLowerCase(), c = e.ctrlKey || e.metaKey;
  if (c && !e.altKey && !e.shiftKey && k === 'f') { e.preventDefault(); openFind(); } else if (c && !e.altKey && !e.shiftKey && k === 'o') { e.preventDefault(); pick(); }
  else if (c && !e.altKey && ['+', '=', '-', '0'].includes(k) && cur) { e.preventDefault(); setZoom(k === '0' ? null : k === '-' ? 1 / 1.2 : 1.2); }
  else if (e.altKey && !c && /^Digit[1-9]$/.test(e.code)) { const t = tabs[+e.code.slice(5) - 1]; if (t) { e.preventDefault(); activate(t.id); } } else if (e.altKey && !c && k === 'w' && cur) { e.preventDefault(); closeTab(cur); }
  else if (e.altKey && !c && k === 's' && cur) { e.preventDefault(); snipMode(!snip); }
  else if (e.key === 'Escape') { if (snip) snipMode(false); else if (!$('pop').hidden || !$('note-pop').hidden) hidePop(); else if (!$('find').hidden) closeFind(); }
});
addEventListener('beforeunload', () => { if (cur) remember(cur); for (const id of waitSave.keys()) { const n = noteById(id); if (n) fetch('/api/noteSave', { method: 'POST', keepalive: true, headers: { 'x-apv': '1', 'content-type': 'application/json' }, body: JSON.stringify({ id, note: n.note }) }); } });

// ---------- Araştırmalarım ----------
const goto = async (name, body) => { await call(name, body); location.reload(); };
function drawHome() {
  const fmtDay = t => t ? new Date(t).toLocaleDateString(lang === 'en' ? 'en-GB' : 'tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  $('cards').replaceChildren(el('button', { type: 'button', className: 'card new', onclick: () => newBox() }, el('span', { className: 'plus', textContent: '+', ariaHidden: 'true' }), el('b', { textContent: L('Yeni araştırma') })), ...S.researches.map(r => el('div', { className: 'card' + (r.exists ? '' : ' gone'), title: r.path }, el('button', { type: 'button', disabled: !r.exists, onclick: guard(() => goto('enter', { path: r.path })) }, el('b', { textContent: r.name, data: raw }), el('span', { textContent: r.exists ? L`${r.papers} makale` + ' · ' + L`${r.notes} not` : L('Klasör yerinde yok') }), el('small', { textContent: r.exists ? fmtDay(r.last) : r.path, data: raw })), closeX('Listeden çıkar', guard(async () => {
    const { choice } = await askBox(L('Listeden çıkarılsın mı?'), r.name + '. ' + L('Klasör ve içindekiler silinmez. İstersen sonra "Var olan klasörü aç" ile geri eklersin.'), [[L('Vazgeç'), ''], [L('Listeden çıkar'), 'ok']]); if (choice) { Object.assign(S, await call('forget', { path: r.path })); drawHome(); } })))));
  const b = $('banner'); b.hidden = !S.old && !S.waiting; b.replaceChildren(...(S.waiting ? [el('span', { textContent: L`${S.waiting} PDF, açacağın araştırmaya eklenecek.` })] : S.old ? [el('span', { textContent: L`Daha önce açtığın ${S.old} makale duruyor. Yeni bir araştırmaya ekleyebilirsin.` }), el('button', { type: 'button', className: 'primary small', textContent: L('Araştırma oluştur'), onclick: () => newBox(true) }), el('button', { type: 'button', className: 'ghost small', textContent: L('Gerek yok'), onclick: guard(async () => { await call('dropOld'); S.old = 0; drawHome(); }) })] : []));
}
let withOld = false, where = ''; const clean = s => s.replace(/[\\/:*?"<>|]/g, '').replace(/[. ]+$/, '').trim(), sepOf = p => p.includes('\\') ? '\\' : '/';
const drawNew = () => { $('new-where').value = $('new-where').title = where; const n = clean($('new-name').value); $('new-path').textContent = n ? L`Oluşturulacak klasör: ${where.replace(/[\\/]$/, '') + sepOf(where) + n}` : ''; $('new-error').hidden = true; };
function newBox(old = false) { withOld = old; where = S.base; $('new-name').value = ''; drawNew(); $('new-box').showModal(); $('new-name').focus(); }
$('new-name').oninput = drawNew; $('new-cancel').onclick = () => $('new-box').close(); $('new-change').onclick = () => showBrowser(d => { where = d; drawNew(); }, where);
$('new-form').onsubmit = async e => { e.preventDefault(); try { await goto('create', { name: $('new-name').value, parent: where, old: withOld }); } catch (x) { $('new-error').textContent = x.message; $('new-error').hidden = false; } };
$('open-existing').onclick = () => showBrowser(d => goto('enter', { path: d }), S.base);
$('go-home').onclick = guard(async () => { if (chatAbort) throw new Error(L('Önce cevabı durdur')); if (cur) remember(cur); await flushAll(); await goto('leave'); });

// Pencereye dönünce klasöre dışarıdan eklenen PDF'ler ve dosyada değişen notlar alınır.
addEventListener('focus', guard(async () => {
  if (!S || chatAbort || document.querySelector('dialog[open]')) return; const r = await call('papers'); if ((r.research?.path || '') !== (S.research?.path || '')) return location.reload(); if (!r.research) { Object.assign(S, r); return drawHome(); }
  const was = JSON.stringify(notes); take2(r); const fresh = r.open.filter(id => !tabs.some(t => t.id === id)); fresh.forEach(id => tabs.push(makeTab(id))); if (fresh.length) await activate(fresh.at(-1)); else { drawTabs(); drawLib(); } if (JSON.stringify(notes) !== was) { drawNotes(); allMarks(); }
}));
(async () => {
  S = await call('state'); if (!S.research) { $('home').hidden = false; document.title = 'Ai Paper Viewer'; return drawHome(); }
  $('work').hidden = $('crumbs').hidden = $('panes').hidden = false; $('rname').textContent = S.research.name; $('rname').title = S.research.path; take2(S); tabs = S.open.map(makeTab); drawLib(); drawTabs(); drawNotes(); drawChat(); if (S.active) await activate(S.active);
})().catch(e => toast(e.message));
