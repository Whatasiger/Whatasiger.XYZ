/* ----
# 评分表解析：从 Markdown 表格里读出 { 条目号: { story, visual, audio, adjust } }
# 两处共用：scripts/about-me.js（生成《动画评分榜》）与 tools/anime-scores-sync.js（追加新行）
# - 靠表头文字认列（「条目」「剧本」「影像」「听觉」「调控」），列的顺序随意；表格以外的文字都忽略
# - 空格、「—」「-」算没填；调控可写 +0.5 / -0.5 / −0.5（全角减号也认）
---- */

'use strict';

const COLUMNS = {
  id: ['条目', 'id', 'ID'],
  story: ['剧本'],
  visual: ['影像'],
  audio: ['听觉'],
  adjust: ['调控', '喜好调控']
};

function splitRow(line) {
  let s = line.trim();
  if (s[0] === '|') s = s.slice(1);
  if (s[s.length - 1] === '|') s = s.slice(0, -1);
  return s.split('|').map(function (c) { return c.trim(); });
}

function numOf(text) {
  const t = String(text || '').replace(/[−–—]/g, function (c) { return c === '—' ? '' : '-'; }).replace(/^\+/, '').trim();
  if (!t || t === '-') return null;
  const n = parseFloat(t);
  return isFinite(n) ? n : null;
}

function parseScoreTable(text) {
  const out = {};
  let map = null;
  String(text || '').split(/\r?\n/).forEach(function (line) {
    if (!/^\s*\|/.test(line)) { map = null; return; }          // 表格以外：下一张表重新认表头
    const cells = splitRow(line);
    if (cells.every(function (c) { return /^:?-{2,}:?$/.test(c) || c === ''; })) return;   // 分隔行
    if (!map) {
      map = {};
      cells.forEach(function (c, i) {
        Object.keys(COLUMNS).forEach(function (k) { if (COLUMNS[k].indexOf(c) !== -1) map[k] = i; });
      });
      if (map.id == null) map = null;
      return;
    }
    const id = (cells[map.id] || '').replace(/\D/g, '');
    if (!id) return;
    const sc = {};
    ['story', 'visual', 'audio', 'adjust'].forEach(function (k) {
      if (map[k] != null) sc[k] = numOf(cells[map[k]]);
    });
    out[id] = sc;
  });
  return out;
}

// 改表里某一行的某一格（tools/score-editor 保存时用），其余文字原样保留；没有这一行就追加到表尾
// field 为 story / visual / audio / adjust；value 为数字或 null（清空）；extra = { name, rate } 追加新行时填对照列
function updateScoreTable(text, id, field, value, extra) {
  const nl = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = String(text).split(/\r?\n/);
  const show = value == null ? ' ' : String(value);
  let map = null, headLine = -1, lastRow = -1, done = false;
  for (let i = 0; i < lines.length && !done; i++) {
    const line = lines[i];
    if (!/^\s*\|/.test(line)) { if (map) break; continue; }
    const cells = splitRow(line);
    if (cells.every(function (c) { return /^:?-{2,}:?$/.test(c) || c === ''; })) { lastRow = i; continue; }
    if (!map) {
      map = {};
      cells.forEach(function (c, j) {
        Object.keys(COLUMNS).forEach(function (k) { if (COLUMNS[k].indexOf(c) !== -1) map[k] = j; });
      });
      if (map.id == null) { map = null; continue; }
      map._names = cells;
      headLine = i;
      lastRow = i;
      continue;
    }
    lastRow = i;
    if ((cells[map.id] || '').replace(/\D/g, '') !== String(id)) continue;
    if (map[field] == null) throw new Error('表头里没有「' + COLUMNS[field][0] + '」列');
    cells[map[field]] = show;
    lines[i] = '| ' + cells.map(function (c) { return c || ' '; }).join(' | ') + ' |';   // 空格写回一个空格，与原来的空格子一样宽
    done = true;
  }
  if (!map) throw new Error('没找到带「条目」列的表格');
  if (!done) {
    const cells = map._names.map(function (name, j) {
      if (j === map.id) return String(id);
      if (j === map[field]) return show;
      if (name === '作品' && extra && extra.name) return String(extra.name).replace(/\|/g, '｜');
      if (name === 'Bangumi' && extra && extra.rate != null) return String(extra.rate);
      return ' ';
    });
    lines.splice(lastRow + 1, 0, '| ' + cells.join(' | ') + ' |');
  }
  return lines.join(nl);
}

module.exports = { parseScoreTable, updateScoreTable };
