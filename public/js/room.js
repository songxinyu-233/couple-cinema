/* 放映厅：同步播放引擎 + 聊天 + 选片 */
(() => {
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const roomCode = (params.get('room') || '').toUpperCase();
  if (!roomCode) { location.href = '/'; return; }

  const video = $('video');
  const socket = io();

  let myName = CC.getName();
  let isLeader = false;       // 心跳发送方（先进房间的人）
  let partnerOnline = false;
  let hls = null;
  let currentMovie = null;
  let applying = 0;           // >0 表示正在应用对方的操作，抑制事件回声

  /* ---------- 小工具 ---------- */
  function toast(text) {
    const box = $('player-box');
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = text;
    box.appendChild(t);
    setTimeout(() => t.remove(), 2600);
  }
  function withApply(fn) {
    applying++;
    try { fn(); } finally { setTimeout(() => applying--, 700); }
  }
  function sysMsg(text) {
    const el = document.createElement('div');
    el.className = 'msg sys';
    el.textContent = text;
    $('chat-msgs').appendChild(el);
    $('chat-msgs').scrollTop = 1e9;
  }

  /* ---------- 加入房间 ---------- */
  function joinRoom() {
    socket.emit('room:join', { code: roomCode, name: myName }, (res) => {
      if (res.error) { alert(res.error); location.href = '/'; return; }
      isLeader = res.isFirst;
      $('room-code').textContent = res.code;
      Voice.init(socket, !res.isFirst);
      if (res.partner) setPartner(res.partner.name, true);
      if (res.movie) {
        loadMovie(res.movie, false);
        applyPlayback(res.playback);
      }
    });
  }

  if (myName) {
    joinRoom();
  } else {
    $('name-modal').style.display = 'flex';
    $('name-input').focus();
    const ok = () => {
      const n = $('name-input').value.trim();
      if (!n) return;
      myName = n; CC.setName(n);
      $('name-modal').style.display = 'none';
      joinRoom();
    };
    $('name-ok').onclick = ok;
    $('name-input').addEventListener('keydown', (e) => e.key === 'Enter' && ok());
  }

  socket.io.on('reconnect', () => myName && joinRoom());

  function setPartner(name, online) {
    partnerOnline = online;
    $('partner-dot').classList.toggle('on', online);
    $('partner-name').textContent = online ? `${name} 在线` : '等待 TA 加入…';
  }
  socket.on('room:partner-joined', ({ name }) => {
    setPartner(name, true);
    sysMsg(`${name} 进入了放映厅`);
    toast(`${name} 来了，开始一起看吧`);
  });
  socket.on('room:partner-left', () => {
    setPartner('', false);
    sysMsg('TA 暂时离开了');
    isLeader = true; // 只剩自己，接管心跳
  });

  /* ---------- 加载影片 ---------- */
  function loadMovie(movie, resetUI = true) {
    currentMovie = movie;
    if (hls) { hls.destroy(); hls = null; }
    $('no-movie').style.display = 'none';
    $('controls').style.display = 'block';
    $('movie-title').textContent = '正在观看：' + movie.title;
    document.title = movie.title + ' · 情侣影视';

    if (/\.m3u8($|\?)/i.test(movie.url) || movie.url.includes('m3u8')) {
      if (window.Hls && Hls.isSupported()) {
        hls = new Hls({ maxBufferLength: 30 });
        hls.loadSource(movie.url);
        hls.attachMedia(video);
      } else {
        video.src = movie.url; // Safari 原生支持 HLS
      }
    } else {
      video.src = movie.url;
    }
    // 换片后强制从 0 开始（若是中途加入，applyPlayback 会随后校正到正确进度）
    video.addEventListener(
      'loadedmetadata',
      () => withApply(() => { try { video.currentTime = 0; } catch {} }),
      { once: true }
    );
    if (resetUI) { $('progress-fill').style.width = '0%'; }
  }

  function applyPlayback(p) {
    if (!p) return;
    const apply = () => {
      withApply(() => {
        if (p.time > 0.5) video.currentTime = p.time;
        video.playbackRate = p.rate || 1;
        $('rate').value = String(p.rate || 1);
        if (!p.paused) {
          video.play().catch(() => { $('sync-overlay').style.display = 'flex'; });
        }
      });
    };
    if (video.readyState >= 1) apply();
    else video.addEventListener('loadedmetadata', apply, { once: true });
  }

  $('btn-sync-play').onclick = () => {
    $('sync-overlay').style.display = 'none';
    video.play().catch(() => {});
  };

  /* ---------- 播放同步：本地操作 → 广播 ---------- */
  video.addEventListener('play', () => {
    if (applying) return;
    socket.emit('player:control', { action: 'play', time: video.currentTime });
  });
  video.addEventListener('pause', () => {
    if (applying || video.ended) return;
    socket.emit('player:control', { action: 'pause', time: video.currentTime });
  });
  video.addEventListener('seeked', () => {
    if (applying) return;
    socket.emit('player:control', { action: 'seek', time: video.currentTime });
  });
  video.addEventListener('ratechange', () => {
    if (applying) return;
    socket.emit('player:control', { action: 'rate', rate: video.playbackRate, time: video.currentTime });
  });

  /* ---------- 播放同步：收到对方操作 ---------- */
  socket.on('player:control', (data) => {
    if (!currentMovie) return;
    withApply(() => {
      if (data.action === 'play') {
        if (typeof data.time === 'number' && Math.abs(video.currentTime - data.time) > 1) video.currentTime = data.time;
        video.play().catch(() => { $('sync-overlay').style.display = 'flex'; });
        toast('TA 按下了播放');
      } else if (data.action === 'pause') {
        video.pause();
        if (typeof data.time === 'number') video.currentTime = data.time;
        toast('TA 暂停了');
      } else if (data.action === 'seek') {
        video.currentTime = data.time;
        toast('TA 调整了进度 ' + CC.fmtTime(data.time));
      } else if (data.action === 'rate') {
        video.playbackRate = data.rate;
        $('rate').value = String(data.rate);
        toast('TA 把倍速调到 ' + data.rate + 'x');
      }
    });
  });

  // 心跳漂移校正：领队每 4 秒报告进度，另一方偏差 >1.8s 时校正
  setInterval(() => {
    if (isLeader && currentMovie && video.readyState >= 2) {
      socket.emit('player:heartbeat', { time: video.currentTime, paused: video.paused });
    }
  }, 4000);
  socket.on('player:heartbeat', (data) => {
    if (isLeader || !currentMovie || applying || video.seeking) return;
    if (!data.paused && !video.paused && Math.abs(video.currentTime - data.time) > 1.8) {
      withApply(() => { video.currentTime = data.time + 0.15; });
    }
  });

  /* ---------- 换片 ---------- */
  socket.on('room:movie-changed', (movie) => {
    loadMovie(movie);
    toast('现在播放《' + movie.title + '》');
    sysMsg('影片切换为《' + movie.title + '》');
  });
  function changeMovie(title, url) {
    socket.emit('room:change-movie', { title, url });
    closePicker();
  }

  /* ---------- 自定义播放器控件 ---------- */
  const btnPlay = $('btn-play');
  function refreshPlayBtn() { btnPlay.textContent = video.paused ? '▶' : '⏸'; }
  video.addEventListener('play', refreshPlayBtn);
  video.addEventListener('pause', refreshPlayBtn);
  btnPlay.onclick = () => (video.paused ? video.play().catch(() => {}) : video.pause());
  $('player-box').addEventListener('click', (e) => {
    if (e.target === video) (video.paused ? video.play().catch(() => {}) : video.pause());
  });

  video.addEventListener('timeupdate', () => {
    if (video.duration) {
      $('progress-fill').style.width = (video.currentTime / video.duration) * 100 + '%';
      $('cur-time').textContent = CC.fmtTime(video.currentTime);
      $('dur-time').textContent = CC.fmtTime(video.duration);
    }
  });
  $('progress').addEventListener('click', (e) => {
    if (!video.duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    video.currentTime = ((e.clientX - rect.left) / rect.width) * video.duration;
  });

  $('vol').oninput = (e) => { video.volume = +e.target.value; video.muted = false; refreshMuteBtn(); };
  const btnMute = $('btn-mute');
  function refreshMuteBtn() { btnMute.textContent = video.muted || video.volume === 0 ? '🔇' : '🔊'; }
  btnMute.onclick = () => { video.muted = !video.muted; refreshMuteBtn(); };

  $('rate').onchange = (e) => { video.playbackRate = +e.target.value; };
  $('btn-full').onclick = () => {
    const box = $('player-box');
    document.fullscreenElement ? document.exitFullscreen() : box.requestFullscreen();
  };

  // 快捷键：空格播放/暂停，左右方向键 ±10 秒
  document.addEventListener('keydown', (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
    if (!currentMovie) return;
    if (e.code === 'Space') { e.preventDefault(); btnPlay.onclick(); }
    if (e.code === 'ArrowRight') video.currentTime = Math.min(video.currentTime + 10, video.duration || 1e9);
    if (e.code === 'ArrowLeft') video.currentTime = Math.max(video.currentTime - 10, 0);
  });

  /* ---------- 邀请链接 ---------- */
  const inviteURL = location.origin + '/room.html?room=' + roomCode;
  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(`来和我一起看电影吧！\n${inviteURL}\n房间号：${roomCode}`);
      toast('邀请链接已复制，快发给 TA');
    } catch {
      prompt('复制下面的邀请链接发给 TA：', inviteURL);
    }
  };
  $('btn-copy').onclick = copyInvite;
  $('room-code').onclick = copyInvite;

  /* ---------- 聊天 ---------- */
  const chatMsgs = $('chat-msgs');
  socket.on('chat:message', (msg) => {
    const self = msg.from === socket.id;
    const el = document.createElement('div');
    el.className = 'msg' + (self ? ' self' : '');
    el.innerHTML = `<div class="who">${CC.esc(self ? '我' : msg.name)}</div><div class="bubble">${CC.esc(msg.text)}</div>`;
    chatMsgs.appendChild(el);
    chatMsgs.scrollTop = 1e9;
  });
  const sendChat = () => {
    const text = $('chat-input').value.trim();
    if (!text) return;
    socket.emit('chat:message', { text });
    $('chat-input').value = '';
  };
  $('btn-send').onclick = sendChat;
  $('chat-input').addEventListener('keydown', (e) => e.key === 'Enter' && sendChat());

  // 表情弹幕
  const emojis = ['❤️', '🥰', '😂', '😭', '😱', '👍', '🍿'];
  $('emoji-row').innerHTML = emojis.map((e) => `<button data-e="${e}">${e}</button>`).join('');
  $('emoji-row').onclick = (e) => {
    const btn = e.target.closest('button');
    if (btn) socket.emit('chat:emoji', btn.dataset.e);
  };
  socket.on('chat:emoji', ({ emoji }) => {
    const el = document.createElement('div');
    el.className = 'emoji-float';
    el.textContent = emoji;
    el.style.left = 10 + Math.random() * 80 + '%';
    $('player-box').appendChild(el);
    setTimeout(() => el.remove(), 2700);
  });

  /* ---------- 选片弹窗 ---------- */
  const pickModal = $('pick-modal');
  const openPicker = () => { pickModal.style.display = 'flex'; loadPickList(); };
  const closePicker = () => { pickModal.style.display = 'none'; };
  $('btn-change').onclick = openPicker;
  $('btn-pick-first').onclick = openPicker;
  $('pick-close').onclick = closePicker;
  pickModal.addEventListener('click', (e) => e.target === pickModal && closePicker());

  $('pick-tabs').onclick = (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    document.querySelectorAll('#pick-tabs button').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('[data-pane]').forEach((p) => (p.style.display = p.dataset.pane === btn.dataset.tab ? '' : 'none'));
  };

  let pickAll = [];
  async function loadPickList() {
    const res = await fetch('/api/movies');
    const data = await res.json();
    pickAll = [...data.movies, ...data.uploads];
    renderPickList();
  }
  function renderPickList() {
    const kw = $('pick-search').value.trim().toLowerCase();
    const list = pickAll.filter((m) => !kw || m.name.toLowerCase().includes(kw));
    $('pick-grid').innerHTML = list
      .map((m, i) => `<div class="pick-card" data-i="${i}">${CC.posterHTML(m)}<div class="t">${CC.esc(m.name)}</div></div>`)
      .join('');
    $('pick-grid')._list = list;
  }
  $('pick-search').oninput = renderPickList;
  $('pick-grid').onclick = (e) => {
    const card = e.target.closest('.pick-card');
    if (!card) return;
    const m = $('pick-grid')._list[+card.dataset.i];
    changeMovie(m.name, m.url);
  };

  // 本地上传
  const zone = $('upload-zone');
  const fileInput = $('file-input');
  zone.onclick = () => fileInput.click();
  zone.ondragover = (e) => { e.preventDefault(); zone.classList.add('drag'); };
  zone.ondragleave = () => zone.classList.remove('drag');
  zone.ondrop = (e) => {
    e.preventDefault();
    zone.classList.remove('drag');
    if (e.dataTransfer.files[0]) uploadFile(e.dataTransfer.files[0]);
  };
  fileInput.onchange = () => fileInput.files[0] && uploadFile(fileInput.files[0]);

  function uploadFile(file) {
    const bar = $('upload-bar'), fill = $('upload-fill');
    bar.style.display = 'block';
    const fd = new FormData();
    fd.append('video', file);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload');
    xhr.upload.onprogress = (e) => e.lengthComputable && (fill.style.width = (e.loaded / e.total) * 100 + '%');
    xhr.onload = () => {
      bar.style.display = 'none'; fill.style.width = '0%';
      if (xhr.status === 200) {
        const data = JSON.parse(xhr.responseText);
        changeMovie(data.name.replace(/\.[^.]+$/, ''), data.url);
      } else {
        let msg = '上传失败';
        try { msg = JSON.parse(xhr.responseText).error || msg; } catch {}
        alert(msg);
      }
    };
    xhr.onerror = () => { bar.style.display = 'none'; alert('上传失败，请重试'); };
    xhr.send(fd);
  }

  // 直链播放
  $('btn-link-play').onclick = () => {
    const url = $('link-url').value.trim();
    if (!/^https?:\/\//.test(url)) return alert('请输入 http(s) 开头的视频直链');
    changeMovie($('link-title').value.trim() || '自定义影片', url);
  };
})();
