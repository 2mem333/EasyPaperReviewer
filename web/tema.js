// Sayfa çizilmeden önce çalışır; koyu temada açılışta beyaz parlama olmaz.
(() => { let t = 'light'; try { t = localStorage.getItem('tema') || t; } catch {} document.documentElement.dataset.theme = t === 'dark' ? 'dark' : 'light'; })();
