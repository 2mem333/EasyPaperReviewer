// Ai Paper Viewer: makaleleri sekmelerde okuyup Claude'a soru sorduğun yerel uygulama.
// Dış paket kullanmaz; sadece Node.js yeterli. Yalnızca 127.0.0.1 dinler.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const store = require('./lib/store');
const papers = require('./lib/papers');
const notes = require('./lib/notes');
const claude = require('./lib/claude');

const PORT = Number(process.env.APV_PORT) || 4318;
const WEB = path.join(__dirname, 'web');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.wasm': 'application/wasm', '.pdf': 'application/pdf' };

function readBody(req) {
  return new Promise((resolve, reject) => {
    const parts = []; let size = 0;
    req.on('data', c => { size += c.length; if (size > 60e6) { reject(new Error('İstek çok büyük')); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { resolve(parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {}); } catch { reject(new Error('Geçersiz istek')); } });
    req.on('error', reject);
  });
}

function publicSettings() {
  const c = store.config();
  return { provider: c.provider, apiModel: c.apiModel, cliModel: c.cliModel, rules: c.rules, hasKey: !!(c.apiKey || process.env.ANTHROPIC_API_KEY) };
}
const settingsState = () => ({ settings: publicSettings(), claudeCode: !!claude.findCli(), limits: claude.limits() });

// Notlar okunamazsa makaleler yine açılsın, hata ayrıca gösterilsin.
const allNotes = () => { try { return { notes: notes.list() }; } catch (e) { return { notes: [], notesError: e.message }; } };
const full = () => { const s = papers.state(); return s.research ? { ...s, ...allNotes() } : s; };
const enter = f => b => { if (claude.busy()) throw new Error('Önce cevabı durdur'); f(b); claude.load(); try { notes.backup(); } catch {} };

const api = {
  state: () => ({ ...full(), ...settingsState(), messages: claude.messages() }),
  papers: () => full(),
  create: enter(b => papers.create(b)),
  enter: enter(b => papers.openResearch(b)),
  leave: enter(() => papers.close()),
  forget: b => papers.forget(b),
  dropOld: () => papers.dropOld(),
  give: b => papers.give(b.paths),
  noteAdd: b => notes.add(b),
  noteSave: b => notes.update(b),
  noteRemove: b => notes.remove(b),
  browse: b => papers.browse(b.path),
  add: b => { papers.pickedFrom(b.from); return papers.add(b.paths); },
  tabs: b => papers.tabs(b),
  rename: b => papers.rename(b),
  remove: b => papers.remove(b),
  text: b => papers.putText(b),
  newChat: () => claude.reset(),
  settings: b => {
    const c = store.config(), was = c.provider;
    if (b.provider === 'cli' || b.provider === 'api') c.provider = b.provider;
    for (const k of ['apiModel', 'cliModel']) if (typeof b[k] === 'string' && /^[\w.\-]*$/.test(b[k])) c[k] = b[k];
    if (typeof b.rules === 'string') c.rules = b.rules.slice(0, 8000);
    if (typeof b.apiKey === 'string' && b.apiKey.trim()) c.apiKey = b.apiKey.trim();
    if (b.clearKey) delete c.apiKey;
    store.save(); if (was !== c.provider) claude.switched();
    return settingsState();
  },
  usage: async () => { await claude.probe(); return { limits: claude.limits() }; },
};

const server = http.createServer(async (req, res) => {
  const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
  try {
    // Başka sitelerin bu sunucuya erişmesini engelle (DNS rebinding ve CSRF).
    if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host)) return json(403, { error: 'Yasak' });
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith('/api/')) {
      if (req.headers['x-apv'] !== '1') return json(403, { error: 'Yasak' });
      const name = url.pathname.slice(5);
      if (name === 'pdf') {
        const f = papers.file(url.searchParams.get('id'));
        if (!fs.existsSync(f)) return json(404, { error: 'PDF dosyası yerinde yok' });
        res.writeHead(200, { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store' });
        return fs.createReadStream(f).on('error', () => res.destroy()).pipe(res);
      }
      if (req.method !== 'POST') return json(405, { error: 'Yöntem desteklenmiyor' });
      if (name === 'upload') return json(200, await papers.dropped(url.searchParams.get('name'), req));
      const body = await readBody(req);
      if (name === 'chat') {
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
        const ac = new AbortController();
        res.on('close', () => ac.abort());
        const send = o => { if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(o) + '\n'); };
        try { await claude.chat(body, send, ac.signal); } catch (e) { if (!ac.signal.aborted) send({ type: 'error', text: e.message }); }
        return res.end();
      }
      if (!Object.hasOwn(api, name)) return json(404, { error: 'Bilinmeyen istek' });
      return json(200, (await api[name](body)) ?? { ok: true });
    }
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    const f = path.resolve(WEB, rel);
    if (!f.startsWith(WEB + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return json(404, { error: 'Bulunamadı' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self' blob: data:" });
    fs.createReadStream(f).pipe(res);
  } catch (e) {
    if (res.headersSent) res.end(); else json(e.status || 400, { error: e.message, code: e.code });
  }
});

function openBrowser() {
  if (process.env.APV_NO_OPEN) return;
  const url = `http://localhost:${PORT}`;
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', windowsHide: true }).on('error', () => {});
}

// Simgenin üstüne bırakılan ya da "Birlikte aç" ile gelen PDF'ler.
const given = process.argv.slice(2).filter(a => /\.pdf$/i.test(a)).map(a => path.resolve(a));
server.on('error', async e => {
  if (e.code !== 'EADDRINUSE') { console.error(e.message); process.exit(1); }
  console.log('Ai Paper Viewer zaten açık, tarayıcıda gösteriliyor. / Already open, showing it in the browser.');
  if (given.length) await fetch(`http://127.0.0.1:${PORT}/api/give`, { method: 'POST', headers: { 'x-apv': '1' }, body: JSON.stringify({ paths: given }) }).catch(() => {});
  openBrowser(); setTimeout(() => process.exit(0), 800);
});
server.listen(PORT, '127.0.0.1', () => {
  if (given.length) try { papers.give(given); } catch (e) { console.error(e.message); }
  console.log(`\n  Ai Paper Viewer çalışıyor: http://localhost:${PORT}\n  Kapatmak için bu pencereyi kapat. / Close this window to quit.\n`); openBrowser();
});
