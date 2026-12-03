/* ----
# 动画评分编辑器（只在本机用，不进站点）：npm run scores 或双击 tools/score-editor/评分编辑器.cmd（自动打开 http://127.0.0.1:4100/）
# - 界面与《动画评分榜》同一套样式（直接用主题的 glint.css），点表头排序、格子里直接改分
# - 改一格就写回 source/_data/动画评分表.md 的那一格（tools/score-table.js），其余文字原样不动；
#   开着 hexo server 时页面会跟着刷新
# - 作品列表取自 source/_data/todo-cache.json 的 bangumiRated（构建时从 Bangumi 抓），权重 / 排除取自 anime-scores.yml
# - 只监听 127.0.0.1；只接受「条目号 + 四个字段之一 + 数字或空」的写入
---- */

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { parseScoreTable, updateScoreTable } = require('../score-table');

const ROOT = path.join(__dirname, '..', '..');
const DATA = path.join(ROOT, 'source', '_data');
const MD = path.join(DATA, '动画评分表.md');
const YML = path.join(DATA, 'anime-scores.yml');
const CACHE = path.join(DATA, 'todo-cache.json');
const STATIC = path.join(ROOT, 'themes', 'glint', 'source', 'static');
const IMAGES = path.join(ROOT, 'source', 'images');
const PORT = Number(process.env.PORT) || 4100;

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

function readYaml(file) {
  try { return yaml.load(fs.readFileSync(file, 'utf8')) || {}; } catch (e) { return {}; }
}

function theme() {
  return readYaml(path.join(ROOT, 'themes', 'glint', '_config.yml'));
}

function data() {
  const conf = readYaml(YML);
  const skip = (conf.exclude || []).map(String);
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch (e) { /* 没构建过 */ }
  let scores = {};
  try { scores = parseScoreTable(fs.readFileSync(MD, 'utf8')); } catch (e) { /* 还没有表 */ }
  const items = ((cache.bangumiRated && cache.bangumiRated.items) || []).filter(function (g) {
    return skip.indexOf(String(g.id)) === -1;
  });
  const t = theme();
  return {
    items: items,
    scores: scores,
    weights: Object.assign({ story: 0.5, visual: 0.32, audio: 0.18 }, conf.weights || {}),
    scale: scaleOf(conf),
    user: (t.todo && t.todo.bangumi_user) || '',
    background: t.background || '',
    fetchedAt: (cache.bangumiRated && cache.bangumiRated.fetchedAt) || ''
  };
}

// 填分的满分（anime-scores.yml 的 scale，百分制填就是 100）；榜上换算成十分制
function scaleOf(conf) {
  return Number(conf.scale) > 0 ? Number(conf.scale) : 10;
}

function fields() {
  const s = scaleOf(readYaml(YML));
  return { story: [0, s], visual: [0, s], audio: [0, s], adjust: [-s, s] };
}

function send(res, code, body, type) {
  res.writeHead(code, { 'Content-Type': type || 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

// 静态文件：只在给定目录里找，不许跳出去
function serveFile(res, base, rel) {
  const file = path.normalize(path.join(base, rel));
  if (file.indexOf(base) !== 0 || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, 'not found', 'text/plain');
  send(res, 200, fs.readFileSync(file), TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream');
}

function save(body) {
  const id = String(body.id || '');
  const field = String(body.field || '');
  const FIELDS = fields();
  if (!/^\d+$/.test(id) || !FIELDS[field]) throw new Error('参数不对');
  let value = body.value;
  if (value === '' || value == null) value = null;
  else {
    value = Number(value);
    if (!isFinite(value) || value < FIELDS[field][0] || value > FIELDS[field][1]) throw new Error('超出范围');
    value = Math.round(value * 100) / 100;
  }
  const item = data().items.find(function (g) { return String(g.id) === id; }) || {};
  const text = fs.readFileSync(MD, 'utf8');                       // 每次现读：你在编辑器里手改过文件也不会被盖掉
  const next = updateScoreTable(text, id, field, value, { name: item.name, rate: item.rate });
  if (next !== text) fs.writeFileSync(MD, next, 'utf8');
  return { ok: true, value: value };
}

const server = http.createServer(function (req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  const p = decodeURIComponent(url.pathname);
  try {
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) return serveFile(res, __dirname, 'index.html');
    if (req.method === 'GET' && p === '/editor.js') return serveFile(res, __dirname, 'editor.js');
    if (req.method === 'GET' && p === '/editor.css') return serveFile(res, __dirname, 'editor.css');
    if (req.method === 'GET' && p.indexOf('/static/') === 0) return serveFile(res, STATIC, p.slice(8));
    if (req.method === 'GET' && p.indexOf('/images/') === 0) return serveFile(res, IMAGES, p.slice(8));
    if (req.method === 'GET' && p === '/api/data') return send(res, 200, data());
    if (req.method === 'POST' && p === '/api/score') {
      let raw = '';
      req.on('data', function (c) { raw += c; if (raw.length > 4096) req.destroy(); });
      req.on('end', function () {
        try { send(res, 200, save(JSON.parse(raw || '{}'))); }
        catch (err) { send(res, 400, { ok: false, error: err.message }); }
      });
      return;
    }
    send(res, 404, 'not found', 'text/plain');
  } catch (err) {
    send(res, 500, { ok: false, error: err.message });
  }
});

if (!fs.existsSync(MD)) {
  console.error('还没有 ' + path.relative(ROOT, MD) + '：先运行 node tools/anime-scores-sync.js');
  process.exit(1);
}
const URL_ = 'http://127.0.0.1:' + PORT + '/';
// 默认顺手打开浏览器；--no-open 不开
function openBrowser() {
  if (process.argv.includes('--no-open')) return;
  const cmd = process.platform === 'win32' ? 'start "" "' + URL_ + '"'
    : (process.platform === 'darwin' ? 'open ' : 'xdg-open ') + URL_;
  require('child_process').exec(cmd, function () {});
}
// 已经开着一个（端口被占）就只打开页面，不报错退出
server.on('error', function (err) {
  if (err.code !== 'EADDRINUSE') throw err;
  console.log('编辑器已在运行：' + URL_);
  openBrowser();
  setTimeout(function () { process.exit(0); }, 300);
});
server.listen(PORT, '127.0.0.1', function () {
  console.log('动画评分编辑器：' + URL_ + '   （改动直接写进 ' + path.relative(ROOT, MD) + '，关掉本窗口或 Ctrl+C 退出）');
  openBrowser();
});
