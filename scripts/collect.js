/**
 * 影库采集脚本
 * 对接通用的 MacCMS10 (苹果CMS) 视频资源 JSON API，把影片批量采集进 data/movies.json。
 *
 * 用法:
 *   npm run collect -- --api https://资源站域名/api.php/provide/vod --pages 15
 *
 * 参数:
 *   --api    资源站 API 地址（必填）。请使用你有权使用的正版/授权资源接口。
 *   --pages  采集页数，默认 10（每页通常 20-25 部，10 页约 200+ 部）
 *   --type   只采集指定分类 id（可选）
 *   --clear  清空现有在线影库后重新采集
 */
const fs = require('fs');
const path = require('path');

const DATA_FILE = path.join(__dirname, '..', 'data', 'movies.json');

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  if (i === -1) return fallback;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}

const API = arg('api');
const PAGES = parseInt(arg('pages', '10'), 10);
const TYPE = arg('type');
const CLEAR = !!arg('clear', false);

if (!API) {
  console.log('用法: npm run collect -- --api <资源站API地址> [--pages 15] [--type 分类id] [--clear]');
  console.log('示例: npm run collect -- --api https://example.com/api.php/provide/vod --pages 15');
  process.exit(1);
}

// 粗分类：把资源站五花八门的分类名归并成几个大类
function normalizeCategory(typeName = '') {
  const rules = [
    [/爱情|情感|浪漫/, '爱情'],
    [/喜剧|搞笑/, '喜剧'],
    [/动画|动漫/, '动画'],
    [/科幻|奇幻|魔幻/, '科幻奇幻'],
    [/恐怖|惊悚|悬疑|犯罪/, '悬疑惊悚'],
    [/动作|战争|武侠|冒险/, '动作冒险'],
    [/剧情|伦理|家庭|文艺/, '剧情'],
    [/纪录|记录/, '纪录片'],
    [/连续剧|电视剧|国产|港台|日韩|欧美剧/, '剧集'],
    [/综艺/, '综艺'],
  ];
  for (const [re, cat] of rules) if (re.test(typeName)) return cat;
  return typeName || '其他';
}

// 从 vod_play_url 中解析出可直接播放的 m3u8/mp4 地址
// 格式通常是: 播放源1$$$播放源2 / 每个源: 第01集$url#第02集$url
function parsePlayUrl(playUrl = '') {
  const sources = playUrl.split('$$$');
  for (const source of sources) {
    const episodes = source
      .split('#')
      .map((ep) => {
        const [label, url] = ep.split('$');
        return { label: label || '正片', url: (url || '').trim() };
      })
      .filter((ep) => /^https?:\/\/.+\.(m3u8|mp4)/i.test(ep.url));
    if (episodes.length) return episodes;
  }
  return [];
}

function stripHtml(s = '') {
  return s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

async function fetchPage(page) {
  const url = `${API}?ac=videolist&pg=${page}${TYPE ? `&t=${TYPE}` : ''}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

(async () => {
  let db;
  try {
    db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch {
    db = { movies: [] };
  }
  if (CLEAR) db.movies = db.movies.filter((m) => String(m.id).startsWith('demo-'));

  const seen = new Set(db.movies.map((m) => m.name + '|' + (m.year || '')));
  let added = 0;

  for (let p = 1; p <= PAGES; p++) {
    process.stdout.write(`采集第 ${p}/${PAGES} 页 ... `);
    let data;
    try {
      data = await fetchPage(p);
    } catch (e) {
      console.log(`失败: ${e.message}`);
      continue;
    }
    const list = data.list || data.data || [];
    let pageAdded = 0;
    for (const vod of list) {
      const episodes = parsePlayUrl(vod.vod_play_url);
      if (!episodes.length) continue;
      const key = vod.vod_name + '|' + (vod.vod_year || '');
      if (seen.has(key)) continue;
      seen.add(key);
      db.movies.push({
        id: 'vod-' + (vod.vod_id || Math.random().toString(36).slice(2)),
        name: vod.vod_name,
        category: normalizeCategory(vod.type_name),
        year: String(vod.vod_year || ''),
        area: vod.vod_area || '',
        pic: vod.vod_pic || '',
        remarks: vod.vod_remarks || '',
        desc: stripHtml(vod.vod_content),
        url: episodes[0].url,
        episodes: episodes.length > 1 ? episodes : undefined,
      });
      pageAdded++;
      added++;
    }
    console.log(`+${pageAdded} 部`);
    if (!list.length) break;
    await new Promise((r) => setTimeout(r, 600)); // 限速，别给资源站太大压力
  }

  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2), 'utf8');
  const cats = [...new Set(db.movies.map((m) => m.category))];
  console.log(`\n完成！本次新增 ${added} 部，影库共 ${db.movies.length} 部。`);
  console.log(`分类: ${cats.join('、')}`);
})();
