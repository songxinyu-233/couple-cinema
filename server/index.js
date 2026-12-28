/**
 * 情侣影视 - 服务端
 * Express 提供页面/影库/上传，Socket.IO 负责房间内播放同步、聊天与 WebRTC 语音信令
 */
const path = require('path');
const fs = require('fs');
const http = require('http');
const express = require('express');
const multer = require('multer');
const { Server } = require('socket.io');
const { nanoid, customAlphabet } = require('nanoid');

const PORT = process.env.PORT || 3198;
const ROOT = path.join(__dirname, '..');
const UPLOAD_DIR = path.join(ROOT, 'uploads');
const DATA_FILE = path.join(ROOT, 'data', 'movies.json');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e6 });

app.use(express.json());
app.use(express.static(path.join(ROOT, 'public')));
app.use('/uploads', express.static(UPLOAD_DIR, { acceptRanges: true }));
app.get('/vendor/hls.min.js', (req, res) =>
  res.sendFile(path.join(ROOT, 'node_modules', 'hls.js', 'dist', 'hls.min.js'))
);

/* ---------------- 影库 ---------------- */

function loadMovies() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch (e) {
    return { categories: [], movies: [] };
  }
}

// 影库列表：在线资源 + 本地上传的影片
app.get('/api/movies', (req, res) => {
  const db = loadMovies();
  const uploads = fs
    .readdirSync(UPLOAD_DIR)
    .filter((f) => /\.(mp4|webm|mkv|mov|m4v|ogg)$/i.test(f))
    .map((f) => {
      const stat = fs.statSync(path.join(UPLOAD_DIR, f));
      return {
        id: 'local-' + f,
        name: f.replace(/^\d+_/, '').replace(/\.[^.]+$/, ''),
        category: '本地上传',
        url: '/uploads/' + encodeURIComponent(f),
        size: stat.size,
        source: 'local',
      };
    });
  const categories = [...new Set(db.movies.map((m) => m.category).filter(Boolean))];
  res.json({ categories, movies: db.movies, uploads });
});

/* ---------------- 本地上传 ---------------- */

const storage = multer.diskStorage({
  destination: UPLOAD_DIR,
  filename: (req, file, cb) => {
    // 保留原名（修正中文编码），加时间戳前缀防重名
    const original = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const safe = original.replace(/[\\/:*?"<>|]/g, '_');
    cb(null, Date.now() + '_' + safe);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 * 1024 }, // 8GB
  fileFilter: (req, file, cb) => {
    const ok = /\.(mp4|webm|mkv|mov|m4v|ogg)$/i.test(file.originalname);
    cb(ok ? null : new Error('仅支持视频文件 (mp4/webm/mkv/mov/m4v/ogg)'), ok);
  },
});

app.post('/api/upload', (req, res) => {
  upload.single('video')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: '没有收到文件' });
    res.json({
      url: '/uploads/' + encodeURIComponent(req.file.filename),
      name: req.file.filename.replace(/^\d+_/, ''),
    });
  });
});

/* ---------------- 房间 ---------------- */

const makeRoomCode = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 6);
const rooms = new Map(); // code -> room

function createRoom(movie) {
  const code = makeRoomCode();
  rooms.set(code, {
    code,
    users: new Map(), // socketId -> { name }
    movie: movie || null, // { title, url }
    playback: { paused: true, time: 0, rate: 1, updatedAt: Date.now() },
    createdAt: Date.now(),
  });
  return rooms.get(code);
}

// 若正在播放，按流逝时间推算当前进度
function currentPlayback(room) {
  const p = room.playback;
  const time = p.paused ? p.time : p.time + ((Date.now() - p.updatedAt) / 1000) * p.rate;
  return { paused: p.paused, time, rate: p.rate };
}

app.post('/api/rooms', (req, res) => {
  const { title, url } = req.body || {};
  const room = createRoom(url ? { title: title || '未命名影片', url } : null);
  res.json({ code: room.code });
});

app.get('/api/rooms/:code', (req, res) => {
  const room = rooms.get((req.params.code || '').toUpperCase());
  if (!room) return res.status(404).json({ error: '房间不存在' });
  res.json({ code: room.code, users: room.users.size });
});

io.on('connection', (socket) => {
  let joined = null; // 房间 code

  socket.on('room:join', ({ code, name }, ack) => {
    code = (code || '').toUpperCase();
    const room = rooms.get(code);
    if (!room) return ack && ack({ error: '房间不存在，请确认房间号' });
    if (room.users.size >= 2 && !room.users.has(socket.id))
      return ack && ack({ error: '这个放映厅已经坐满两个人啦' });

    socket.join(code);
    joined = code;
    room.users.set(socket.id, { name: name || '神秘人' });

    const partner = [...room.users.entries()].find(([id]) => id !== socket.id);
    ack &&
      ack({
        code,
        movie: room.movie,
        playback: currentPlayback(room),
        partner: partner ? { id: partner[0], name: partner[1].name } : null,
        isFirst: room.users.size === 1,
      });
    socket.to(code).emit('room:partner-joined', { id: socket.id, name: name || '神秘人' });
  });

  // 播放控制同步：play / pause / seek / rate
  socket.on('player:control', (data) => {
    const room = rooms.get(joined);
    if (!room) return;
    const p = room.playback;
    if (data.action === 'play') p.paused = false;
    if (data.action === 'pause') p.paused = true;
    if (typeof data.time === 'number') p.time = data.time;
    if (typeof data.rate === 'number') p.rate = data.rate;
    p.updatedAt = Date.now();
    socket.to(joined).emit('player:control', { ...data, from: socket.id });
  });

  // 心跳：用于对端漂移校正，同时刷新服务端进度
  socket.on('player:heartbeat', (data) => {
    const room = rooms.get(joined);
    if (!room) return;
    room.playback.time = data.time;
    room.playback.paused = data.paused;
    room.playback.updatedAt = Date.now();
    socket.to(joined).emit('player:heartbeat', data);
  });

  // 换片
  socket.on('room:change-movie', (movie) => {
    const room = rooms.get(joined);
    if (!room) return;
    room.movie = { title: movie.title, url: movie.url };
    room.playback = { paused: true, time: 0, rate: 1, updatedAt: Date.now() };
    io.to(joined).emit('room:movie-changed', room.movie);
  });

  // 文字聊天 & 表情弹幕
  socket.on('chat:message', (msg) => {
    const room = rooms.get(joined);
    if (!room) return;
    const user = room.users.get(socket.id);
    io.to(joined).emit('chat:message', {
      name: (user && user.name) || '神秘人',
      text: String(msg.text || '').slice(0, 500),
      self: undefined,
      from: socket.id,
      at: Date.now(),
    });
  });
  socket.on('chat:emoji', (emoji) => {
    if (!joined) return;
    io.to(joined).emit('chat:emoji', { emoji: String(emoji).slice(0, 8), from: socket.id });
  });

  // WebRTC 语音信令中转
  socket.on('rtc:signal', (data) => {
    if (joined) socket.to(joined).emit('rtc:signal', { ...data, from: socket.id });
  });

  socket.on('disconnect', () => {
    const room = rooms.get(joined);
    if (!room) return;
    room.users.delete(socket.id);
    socket.to(joined).emit('room:partner-left', { id: socket.id });
    if (room.users.size === 0) {
      // 房间空置 10 分钟后回收
      setTimeout(() => {
        const r = rooms.get(joined);
        if (r && r.users.size === 0) rooms.delete(joined);
      }, 10 * 60 * 1000);
    }
  });
});

server.listen(PORT, () => {
  console.log(`💕 情侣影视已启动: http://localhost:${PORT}`);
});
