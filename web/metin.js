// Metin karşılaştırma: satır sonu, tire, büyük/küçük harf ve Türkçe harf farklarını yok sayar.
const ACC = new Set('\u00b8\u02d8\u02d9\u00a8\u02c6\u00b4');
export function norm(t) {
  let s = ''; const at = [];
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (ACC.has(c)) { while (/\s/.test(t[i + 1] || '')) i++; continue; }
    if (c === '\u00ad') continue;
    if (c === '-' || c === '\u2010') { const m = /^[-\u2010]\s*\n\s*(?=\p{Ll})/u.exec(t.slice(i, i + 12)); if (m) { i += m[0].length - 1; continue; } }
    if (/\s/.test(c)) { if (s && !s.endsWith(' ')) { s += ' '; at.push(i); } continue; }
    const f = c.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/ı/g, 'i').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2014]/g, '-');
    for (const x of f) { s += x; for (let j = 0; j < x.length; j++) at.push(i); }
  }
  return { s, at };
}
export function loose({ s, at }) { let o = ''; const a = []; for (let i = 0; i < s.length; i++) if (/[\p{L}\p{N}]/u.test(s[i])) { o += s[i]; a.push(at[i]); } return { s: o, at: a }; }
export function layerText(layer) {
  const w = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT), where = []; let t = '';
  while (w.nextNode()) { const n = w.currentNode; if (n.nodeType === 3) { for (let i = 0; i < n.length; i++) where.push([n, i]); t += n.data; } else if (n.localName === 'br') { where.push(null); t += '\n'; } }
  return { t, where };
}
// Aranan metnin sayfadaki her geçişi için tarayıcı aralıkları.
export function rangesFor({ t, where }, needle, isLoose) {
  const n = isLoose ? loose(norm(t)) : norm(t), q = isLoose ? loose(norm(needle)).s : needle, out = []; if (!q) return out;
  for (let a = n.s.indexOf(q); a >= 0; a = n.s.indexOf(q, a + q.length)) {
    const from = n.at[a], to = n.at[a + q.length - 1], rs = []; let r = null, node = null;
    for (let i = from; i <= to; i++) { const w = where[i]; if (!w) continue; if (w[0] !== node) { node = w[0]; r = document.createRange(); r.setStart(node, w[1]); rs.push(r); } r.setEnd(node, w[1] + 1); }
    out.push(rs); if (isLoose) break;
  }
  return out;
}
