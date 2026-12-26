'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const DIR = process.env.APV_HOME || (process.platform === 'win32'
  ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'AiPaperViewer')
  : path.join(os.homedir(), '.ai-paper-viewer'));
const FILE = path.join(DIR, 'ayarlar.json');
let cfg;
exports.DIR = DIR;
// Sayı dizilerini tek satırda tutar ki dosya elle de okunabilsin.
const pretty = o => JSON.stringify(o, null, 1).replace(/\[\s*(-?[\d.e-]+(?:,\s*-?[\d.e-]+)*)\s*\]/g, (_, n) => `[${n.replace(/\s+/g, '')}]`);
exports.writeJson = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', pretty(o), { mode: 0o600 }); fs.renameSync(f + '.tmp', f); };
exports.readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };
exports.config = () => cfg ||= { provider: 'cli', apiModel: 'claude-sonnet-5-6', cliModel: '', rules: '', researches: [], parent: '', lastDir: '', ...exports.readJson(FILE) };
exports.save = () => exports.writeJson(FILE, exports.config());
// Programı PATH'te ve verilen ek klasörlerde arar.
exports.which = (name, extra = []) => {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd'] : [''];
  for (const d of [...extra, ...(process.env.PATH || process.env.Path || '').split(path.delimiter)]) for (const e of exts) {
    if (!d) continue;
    const f = path.join(d.replace(/^"|"$/g, ''), name + e);
    try { if (fs.statSync(f).isFile()) return f; } catch {}
  }
  return null;
};
