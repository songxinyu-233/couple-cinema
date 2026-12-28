/* 公共工具 */
window.CC = {
  getName: () => localStorage.getItem('cc_name') || '',
  setName: (n) => localStorage.setItem('cc_name', n),

  // 根据片名生成渐变占位海报（没有海报图时用）
  posterHTML(movie) {
    const grads = [
      ['#5d7bd5', '#8b64c9'], ['#d56a8f', '#e8926d'], ['#4aa3a8', '#5d7bd5'],
      ['#7a8ca3', '#57606f'], ['#b0688b', '#6d5a8f'], ['#64a86b', '#4aa3a8'],
    ];
    let h = 0;
    for (const ch of movie.name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const [c1, c2] = grads[h % grads.length];
    if (movie.pic) {
      return `<div class="poster"><img src="${movie.pic}" loading="lazy" alt=""
        onerror="this.parentNode.innerHTML=CC._ph('${CC.esc(movie.name)}','${c1}','${c2}')"></div>`;
    }
    return `<div class="poster" style="background:linear-gradient(150deg,${c1},${c2})">${CC._phInner(movie.name)}</div>`;
  },
  _phInner(name) {
    return `<div class="ph"><div class="big">${CC.esc(name.trim()[0] || '🎬')}</div><div class="nm">${CC.esc(name)}</div></div>`;
  },
  _ph(name, c1, c2) {
    return `<div class="ph" style="background:linear-gradient(150deg,${c1},${c2});position:absolute;inset:0">
      <div class="big">${name[0] || ''}</div><div class="nm">${name}</div></div>`;
  },
  esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  },
  fmtTime(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
    const mm = String(m).padStart(2, '0'), ss = String(s).padStart(2, '0');
    return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  },
};
