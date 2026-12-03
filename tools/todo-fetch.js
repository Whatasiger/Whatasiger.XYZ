/* ----
# 首页 TO DO 与「关于我」的数据抓取（网易云周榜 / 历史榜 + Bangumi 在看 / 在玩 / 看过的高分动画）
# 两处共用：scripts/todo-sidebar.js（hexo generate 时）与 tools/todo-refresh.js（CI 每天单独刷新周榜）
# 只用 Node 内置模块，不依赖 hexo
---- */

'use strict';

var https = require('https');

var USER_AGENT = 'whatasiger-blog/1.0 (https://github.com/Whatasiger)';
var REQUEST_TIMEOUT_MS = 8000;
var MAX_BODY_BYTES = 2 * 1024 * 1024;
var SONG_LIMIT = 10;
var BGM_LIMIT = 30;
var BGM_SUBJECT_TYPES = [2, 4]; // 2 动画 / 4 游戏
var BGM_PAGE = 100;               // v0 接口单页上限
var BGM_FAV_MIN_RATE = 9;         // 「关于我」只列打了 9、10 分的动画

function fetchJson(targetUrl, headers) {
  return new Promise(function (resolve, reject) {
    var req = https.get(targetUrl, {
      headers: Object.assign({ 'User-Agent': USER_AGENT, 'Accept': 'application/json' }, headers || {})
    }, function (res) {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        reject(new Error('HTTP ' + res.statusCode + ' for ' + targetUrl));
        return;
      }
      var chunks = [];
      var size = 0;
      res.on('data', function (chunk) {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          req.destroy(new Error('Response too large: ' + targetUrl));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', function () {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch (err) {
          reject(new Error('Invalid JSON from ' + targetUrl + ': ' + err.message));
        }
      });
    });
    req.setTimeout(REQUEST_TIMEOUT_MS, function () {
      req.destroy(new Error('Timeout: ' + targetUrl));
    });
    req.on('error', reject);
  });
}

function toHttps(url) {
  return typeof url === 'string' ? url.replace(/^http:\/\//i, 'https://') : '';
}

// 本机构建时也可写在仓库根目录的 .env（已在 .gitignore，源码发布会拒绝它）：NETEASE_COOKIE=MUSIC_U=...
function neteaseCookie() {
  if (process.env.NETEASE_COOKIE) return process.env.NETEASE_COOKIE.trim();
  try {
    var text = require('fs').readFileSync(require('path').join(__dirname, '..', '.env'), 'utf8');
    var m = text.match(/^\s*NETEASE_COOKIE\s*=\s*(.+?)\s*$/m);
    return m ? m[1].replace(/^(['"])(.*)\1$/, '$2') : '';
  } catch (e) {
    return '';
  }
}

// 听歌排行：type 1 本周 / 0 所有时间
// 未登录时接口只给相对热度 score（第一名为 100），playCount 一律为 0；
// 设了环境变量 NETEASE_COOKIE（本人账号的 MUSIC_U=...）才有真实播放次数，没有就只显示热度
async function fetchNeteaseRecord(uid, type) {
  var url = 'https://music.163.com/api/v1/play/record?uid=' + encodeURIComponent(uid) + '&type=' + type;
  var headers = { 'Referer': 'https://music.163.com/', 'User-Agent': 'Mozilla/5.0' };
  var cookie = neteaseCookie();
  if (cookie) headers.Cookie = /=/.test(cookie) ? cookie : 'MUSIC_U=' + cookie;
  var json = await fetchJson(url, headers);
  var list = json && (type === 1 ? json.weekData : json.allData);
  if (!json || json.code !== 200 || !Array.isArray(list)) {
    throw new Error('Unexpected NetEase response (code ' + (json && json.code) + ')');
  }
  return list.slice(0, SONG_LIMIT).map(function (item) {
    var song = item.song || {};
    var album = song.al || {};
    return {
      id: song.id,
      name: song.name || '',
      artists: (song.ar || []).map(function (a) { return a.name; }).filter(Boolean).join(' / '),
      cover: album.picUrl ? toHttps(album.picUrl) + '?param=80y80' : '',
      url: 'https://music.163.com/#/song?id=' + song.id,
      plays: item.playCount || 0,
      score: item.score || 0
    };
  });
}

function fetchNeteaseWeek(uid) { return fetchNeteaseRecord(uid, 1); }
function fetchNeteaseAll(uid) { return fetchNeteaseRecord(uid, 0); }

function simplifyBangumi(c) {
  var subject = c.subject || {};
  var images = subject.images || {};
  return {
    id: c.subject_id,
    name: subject.name_cn || subject.name || '',
    type: c.subject_type,
    cover: images.small || images.grid || '',
    poster: images.common || images.medium || images.small || '',
    epStatus: c.ep_status || 0,
    eps: subject.eps || 0,
    updatedAt: c.updated_at || '',
    url: 'https://bgm.tv/subject/' + c.subject_id
  };
}

async function fetchBangumiDoing(user) {
  var lists = await Promise.all(BGM_SUBJECT_TYPES.map(function (subjectType) {
    var url = 'https://api.bgm.tv/v0/users/' + encodeURIComponent(user) +
      '/collections?type=3&subject_type=' + subjectType + '&limit=' + BGM_LIMIT;
    return fetchJson(url).then(function (json) {
      return (json && Array.isArray(json.data)) ? json.data : [];
    });
  }));
  var all = [].concat.apply([], lists).map(simplifyBangumi);
  all.sort(function (a, b) { return Date.parse(b.updatedAt) - Date.parse(a.updatedAt); });
  return all;
}

// 看过的动画：items 是打了 9 分及以上的（按评分、再按最近标记排），total 是看过的总数，
// rated 是所有打了分的（动画评分榜用，只留中文名等几项，按评分排）
async function fetchBangumiFavorites(user) {
  var all = [];
  var total = 0;
  for (var offset = 0; offset < 2000; offset += BGM_PAGE) {
    var url = 'https://api.bgm.tv/v0/users/' + encodeURIComponent(user) +
      '/collections?type=2&subject_type=2&limit=' + BGM_PAGE + '&offset=' + offset;
    var json = await fetchJson(url);
    var data = (json && Array.isArray(json.data)) ? json.data : [];
    all = all.concat(data);
    total = (json && json.total) || all.length;
    if (data.length < BGM_PAGE || all.length >= total) break;
  }
  var items = all.filter(function (c) { return c.rate >= BGM_FAV_MIN_RATE; }).map(function (c) {
    var item = simplifyBangumi(c);
    var subject = c.subject || {};
    item.rate = c.rate;
    item.year = String(subject.date || '').slice(0, 4);
    return item;
  }).sort(function (a, b) {
    return (b.rate - a.rate) || (Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  });
  var rated = all.filter(function (c) { return c.rate > 0; }).map(function (c) {
    var subject = c.subject || {};
    return {
      id: c.subject_id,
      name: subject.name_cn || subject.name || '',
      rate: c.rate,
      updatedAt: c.updated_at || '',
      url: 'https://bgm.tv/subject/' + c.subject_id
    };
  }).sort(function (a, b) {
    return (b.rate - a.rate) || (Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  });
  return { items: items, total: total, rated: rated };
}

// 玩过的游戏里打了分的（「关于我」的 AVG 评分榜）：按评分、再按最近标记排
async function fetchBangumiGames(user) {
  var all = [];
  for (var offset = 0; offset < 1000; offset += BGM_PAGE) {
    var url = 'https://api.bgm.tv/v0/users/' + encodeURIComponent(user) +
      '/collections?type=2&subject_type=4&limit=' + BGM_PAGE + '&offset=' + offset;
    var json = await fetchJson(url);
    var data = (json && Array.isArray(json.data)) ? json.data : [];
    all = all.concat(data);
    if (data.length < BGM_PAGE || all.length >= ((json && json.total) || 0)) break;
  }
  return all.filter(function (c) { return c.rate > 0; }).map(function (c) {
    var item = simplifyBangumi(c);
    var subject = c.subject || {};
    item.rate = c.rate;
    item.year = String(subject.date || '').slice(0, 4);
    item.original = subject.name_cn && subject.name !== subject.name_cn ? subject.name : '';
    return item;
  }).sort(function (a, b) {
    return (b.rate - a.rate) || (Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  });
}

// 线上 /todo.json 的内容：周榜 + 历史榜（Bangumi 浏览器端会实时拉取，不需要）
function todoJson(netease, neteaseAll) {
  var out = { netease: { songs: netease.songs, fetchedAt: netease.fetchedAt } };
  if (neteaseAll && Array.isArray(neteaseAll.songs)) {
    out.neteaseAll = { songs: neteaseAll.songs, fetchedAt: neteaseAll.fetchedAt };
  }
  return JSON.stringify(out) + '\n';
}

module.exports = {
  fetchNeteaseWeek: fetchNeteaseWeek,
  fetchNeteaseAll: fetchNeteaseAll,
  fetchBangumiDoing: fetchBangumiDoing,
  fetchBangumiFavorites: fetchBangumiFavorites,
  fetchBangumiGames: fetchBangumiGames,
  todoJson: todoJson
};
