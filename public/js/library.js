/* 影库页 */
(async () => {
  const grid = document.getElementById('grid');
  const catsEl = document.getElementById('cats');
  const searchEl = document.getElementById('search');
  const emptyEl = document.getElementById('empty');

  const res = await fetch('/api/movies');
  const data = await res.json();
  const all = [...data.movies, ...data.uploads];
  const cats = ['全部', ...data.categories];
  if (data.uploads.length) cats.push('本地上传');

  let activeCat = '全部';
  let keyword = '';

  catsEl.innerHTML = cats
    .map((c) => `<button class="chip ${c === '全部' ? 'active' : ''}" data-cat="${CC.esc(c)}">${CC.esc(c)}</button>`)
    .join('');
  catsEl.onclick = (e) => {
    const btn = e.target.closest('.chip');
    if (!btn) return;
    activeCat = btn.dataset.cat;
    catsEl.querySelectorAll('.chip').forEach((b) => b.classList.toggle('active', b === btn));
    render();
  };
  searchEl.oninput = () => { keyword = searchEl.value.trim(); render(); };

  function render() {
    const list = all.filter(
      (m) =>
        (activeCat === '全部' || m.category === activeCat) &&
        (!keyword || m.name.toLowerCase().includes(keyword.toLowerCase()))
    );
    emptyEl.style.display = list.length ? 'none' : 'block';
    grid.innerHTML = list
      .map(
        (m, i) => `
      <div class="movie-card" data-i="${i}">
        ${CC.posterHTML(m)}
        <div class="info">
          <div class="t">${CC.esc(m.name)}</div>
          <div class="m">${CC.esc(m.category || '')}${m.year ? ' · ' + CC.esc(m.year) : ''}${m.remarks ? ' · ' + CC.esc(m.remarks) : ''}</div>
        </div>
        <div class="watch">
          <div class="d">${CC.esc(m.desc || '')}</div>
          <button class="btn small">💞 一起看这部</button>
        </div>
      </div>`
      )
      .join('');
    grid._list = list;
  }

  grid.onclick = async (e) => {
    const card = e.target.closest('.movie-card');
    if (!card) return;
    const m = grid._list[+card.dataset.i];
    let name = CC.getName();
    if (!name) {
      name = (prompt('怎么称呼你？') || '').trim();
      if (!name) return;
      CC.setName(name);
    }
    const res = await fetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: m.name, url: m.url }),
    });
    const { code } = await res.json();
    location.href = '/room.html?room=' + code;
  };

  render();
})();
