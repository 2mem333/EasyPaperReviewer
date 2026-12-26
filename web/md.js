// Claude'un cevabını güvenli HTML'e çevirir: önce her şey kaçırılır, sonra bilinen biçimler eklenir.
const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const CITE = /\[\[([0-9a-f]{8}):\s*(\d+)(?:\s*\|([\s\S]*?))?\]\]/g;
export const cites = s => [...s.matchAll(CITE)].map(m => ({ id: m[1], page: +m[2], text: m[3] || '' }));
export function md(src, label, known) {
  const box = [], hold = h => '\u0001' + (box.push(h) - 1) + '\u0001';
  let s = src.replace(/[\u0001\r]/g, '').replace(CITE, (_, id, p, q) => known(id) ? hold(`<button type="button" class="cite" data-id="${id}" data-page="${+p}" data-text="${esc((q || '').trim().replace(/^["“”']+|["“”']+$/g, ''))}" title="${esc((q || '').trim())}">${esc(label(id, +p))}</button>`) : `(${label(id, +p)})`);
  s = esc(s).replace(/```\w*\n([\s\S]*?)(?:```|$)/g, (_, c) => '\n\n' + hold(`<pre>${c}</pre>`) + '\n\n').replace(/`([^`\n]+)`/g, (_, c) => hold(`<code>${c}</code>`));
  const inl = t => t.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?![*\w])/g, '$1<i>$2</i>');
  const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => inl(c.trim())), L = s.split('\n'), out = []; let para = [];
  const flush = () => { if (para.length) out.push(`<p>${inl(para.join('\n')).replace(/\n/g, '<br>')}</p>`); para = []; };
  const item = /^(\s*)([-*•]|\d+[.)])\s+(.*)$/;
  for (let i = 0; i < L.length; i++) {
    const l = L[i]; let m;
    if (!l.trim()) { flush(); continue; }
    if (/^\s*\u0001\d+\u0001\s*$/.test(l) && /^<pre>/.test(box[+l.match(/\d+/)[0]])) { flush(); out.push(l.trim()); continue; }
    if (m = l.match(/^(#{1,6})\s+(.+)$/)) { flush(); out.push(`<h${m[1].length < 3 ? 3 : 4}>${inl(m[2])}</h${m[1].length < 3 ? 3 : 4}>`); continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { flush(); out.push('<hr>'); continue; }
    if (/^\s*\|/.test(l) && /^\s*\|?[\s:|-]*-[\s:|-]*$/.test(L[i + 1] || '')) {
      flush(); const head = cells(l), rows = []; i += 2; while (i < L.length && /^\s*\|/.test(L[i])) rows.push(cells(L[i++])); i--;
      out.push(`<div class="tw"><table><thead><tr>${head.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${head.map((_, k) => `<td>${r[k] ?? ''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`); continue;
    }
    if (/^\s*&gt;\s?/.test(l)) { flush(); const q = []; while (i < L.length && /^\s*&gt;\s?/.test(L[i])) q.push(L[i++].replace(/^\s*&gt;\s?/, '')); i--; out.push(`<blockquote>${inl(q.join('\n')).replace(/\n/g, '<br>')}</blockquote>`); continue; }
    if (item.test(l)) {
      flush(); const stack = []; let h = '';
      for (; i < L.length; i++) {
        const x = L[i].match(item);
        if (!x) { if (L[i].trim() && /^\s{2,}/.test(L[i])) { h += '<br>' + inl(L[i].trim()); continue; } if (!L[i].trim() && item.test(L[i + 1] || '')) continue; break; }
        const d = x[1].length, tag = /\d/.test(x[2]) ? 'ol' : 'ul'; while (stack.length > 1 && d < stack.at(-1).d) h += `</li></${stack.pop().tag}>`;
        const top = stack.at(-1); if (!top || d > top.d + 1) { h += `<${tag}${tag === 'ol' ? ` start="${parseInt(x[2], 10)}"` : ''}><li>`; stack.push({ d, tag }); } else h += '</li><li>'; h += inl(x[3]);
      }
      while (stack.length) h += `</li></${stack.pop().tag}>`; i--; out.push(h); continue;
    }
    para.push(l);
  }
  flush(); return out.join('').replace(/\u0001(\d+)\u0001/g, (_, i) => box[i]);
}
