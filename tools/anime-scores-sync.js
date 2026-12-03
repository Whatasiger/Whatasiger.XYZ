/* ----
# 动画评分表同步：node tools/anime-scores-sync.js
# 评分写在 source/_data/动画评分表.md 的 Markdown 表格里（scripts/about-me.js 读它生成《动画评分榜》）
#   - 表里没有的「Bangumi 看过且打了分」的动画追加到表尾（数据取自 source/_data/todo-cache.json，先构建一次让它是新的）
#   - 已有的行一个字都不动；文件不存在就新建，并从 anime-scores.yml 旧的 scores 里搬已填的分
#   - 只追加、不删除：Bangumi 上取消评分的作品留在表里也无妨（榜上只显示仍打着分的）
---- */

'use strict';

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { parseScoreTable } = require('./score-table');

const root = path.join(__dirname, '..');
const MD = path.join(root, 'source', '_data', '动画评分表.md');
const YML = path.join(root, 'source', '_data', 'anime-scores.yml');
const CACHE = path.join(root, 'source', '_data', 'todo-cache.json');

const HEAD = [
  '# 动画评分表',
  '',
  '《动画评分榜》（/posts/15/）的分数都填在下面这张表里，改完保存、刷新页面即可。',
  '',
  '- **剧本 / 影像 / 听觉**：百分制 0–100，可写小数；榜上换算成十分制显示（85 → 8.5）；三项填齐才算总评，没填齐的在榜上显示「待评」',
  '- **调控**：喜好调控分，同样按百分制写，换算后直接加在总评上（+5 → 总评 +0.5），可为负，不填当 0',
  '- 总评 = 剧本 × 50% + 影像 × 32% + 听觉 × 18% + 调控（比例与满分在 anime-scores.yml 里改）',
  '- 「条目」是 Bangumi 条目号，不要改；「作品」「Bangumi」两列只是方便对照，改了也不影响显示（榜上用 Bangumi 的名字与评分）',
  '- 列的顺序可以调换，靠表头的文字认列',
  '- Bangumi 上新打了分的动画：构建一次后运行 `node tools/anime-scores-sync.js`，会追加到表尾',
  '',
  '| 条目 | 作品 | Bangumi | 剧本 | 影像 | 听觉 | 调控 |',
  '| ---: | --- | :---: | :---: | :---: | :---: | :---: |'
];

function cell(v) {
  return v == null || v === '' ? ' ' : String(v);
}

function row(id, name, rate, sc) {
  sc = sc || {};
  // 作品名里的竖线会被当成分隔符，换成全角
  return '| ' + id + ' | ' + String(name || '').replace(/\|/g, '｜').replace(/\s+/g, ' ') + ' | ' + rate + ' | ' +
    [sc.story, sc.visual, sc.audio, sc.adjust].map(cell).join(' | ') + ' |';
}

let cache;
try {
  cache = JSON.parse(fs.readFileSync(CACHE, 'utf8'));
} catch (e) {
  console.error('读不到 ' + path.relative(root, CACHE) + '，先构建一次（npm run build 或 hexo generate）');
  process.exit(1);
}
const rated = (cache.bangumiRated && cache.bangumiRated.items) || [];
if (!rated.length) {
  console.error('缓存里没有打了分的动画（bangumiRated），先构建一次');
  process.exit(1);
}

const exists = fs.existsSync(MD);
let text = exists ? fs.readFileSync(MD, 'utf8') : '';
const nl = /\r\n/.test(text) || !exists ? '\r\n' : '\n';
const have = exists ? parseScoreTable(text) : {};

// 旧的 yml scores：第一次生成表时搬过来
let old = {};
if (!exists) {
  try { old = (yaml.load(fs.readFileSync(YML, 'utf8')) || {}).scores || {}; } catch (e) { /* 没有就算了 */ }
}

// anime-scores.yml 的 exclude 里的作品不进表（从表里删掉的也不会被加回来）
let skip = [];
try { skip = ((yaml.load(fs.readFileSync(YML, 'utf8')) || {}).exclude || []).map(String); } catch (e) { /* 没有就算了 */ }
const missing = rated.filter(function (g) { return !have[String(g.id)] && skip.indexOf(String(g.id)) === -1; });
if (exists && !missing.length) {
  console.log('表里已经齐了（' + Object.keys(have).length + ' 行），不改文件');
  process.exit(0);
}

const lines = missing.map(function (g) { return row(g.id, g.name, g.rate, old[g.id] || old[String(g.id)]); });
if (!exists) {
  text = HEAD.concat(lines).join(nl) + nl;
} else {
  text = text.replace(/\s*$/, '') + nl + lines.join(nl) + nl;
}
fs.writeFileSync(MD, text, 'utf8');
console.log((exists ? '追加了 ' : '新建了表，共 ') + lines.length + ' 行' +
  (exists ? '：' + missing.map(function (g) { return g.name; }).join('、') : ''));
