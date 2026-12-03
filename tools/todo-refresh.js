/* ----
# 单独刷新网易云周榜与历史榜（首页 TO DO、「关于我」）：node tools/todo-refresh.js <todo.json 路径>
# 供 .github/workflows/todo.yml 每天运行：抓两份榜单写进线上站点仓库的 todo.json，不重建、不动其他文件
#   - 设了 NETEASE_COOKIE（本人账号的 MUSIC_U）才有真实播放次数，见 tools/todo-fetch.js
#   - 网易云 ID 取自 themes/glint/_config.yml 的 todo.netease_uid
#   - 榜单与文件里的一样就不写（fetchedAt 不变，避免每天一个空提交）；变了才写入并更新 fetchedAt
#   - 抓取失败退出码 1，不改文件（线上继续显示旧榜）
---- */

'use strict';

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { fetchNeteaseWeek, fetchNeteaseAll, todoJson } = require('./todo-fetch');

const out = process.argv[2];
if (!out) {
  console.error('用法：node tools/todo-refresh.js <todo.json 路径>');
  process.exit(2);
}

const theme = yaml.load(fs.readFileSync(path.join(__dirname, '..', 'themes', 'glint', '_config.yml'), 'utf8')) || {};
const uid = theme.todo && theme.todo.netease_uid;
if (!uid || theme.todo.enable === false) {
  console.log('主题配置里没有启用网易云周榜，跳过');
  process.exit(0);
}

let old = null;
try { old = JSON.parse(fs.readFileSync(out, 'utf8')); } catch (e) { /* 没有或损坏：直接写新的 */ }

// 历史榜抓取失败不算失败：沿用文件里的旧榜
const allOld = old && old.neteaseAll;
Promise.all([
  fetchNeteaseWeek(String(uid)),
  fetchNeteaseAll(String(uid)).catch((err) => {
    console.warn('抓取历史榜失败，沿用旧的：' + err.message);
    return null;
  })
]).then(([songs, allSongs]) => {
  const same = (a, b) => !!a && JSON.stringify(a) === JSON.stringify(b);
  const weekSame = same(old && old.netease && old.netease.songs, songs);
  const allSame = !allSongs || same(allOld && allOld.songs, allSongs);
  if (weekSame && allSame) {
    console.log('榜单没有变化（' + songs.length + ' 首），不改文件');
    return;
  }
  const now = new Date().toISOString();
  const week = weekSame ? old.netease : { songs, fetchedAt: now };
  const all = allSongs && !allSame ? { songs: allSongs, fetchedAt: now } : allOld;
  fs.writeFileSync(out, todoJson(week, all), 'utf8');
  console.log('周榜：' + songs.map((s, i) => (i + 1) + '. ' + s.name).join('  '));
}, (err) => {
  console.error('抓取网易云周榜失败：' + err.message);
  process.exit(1);
});
