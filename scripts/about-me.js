/* ----
# About Me Widgets
# By: Whatasiger
# 「关于我」页（source/about-me/index.md）的四块卡片，写在正文里的标签插件：
#   {% about_anime %}    在看的动画（进度）+ 看过里打了 9、10 分的        数据：todo-cache.json（scripts/todo-sidebar.js 构建时抓取）
#   {% about_galgame %}  AVG 评分榜：Bangumi「玩过」里打了分的游戏 + 自评四维 / 加权总评  数据：todo-cache.json + source/_data/galgame.yml
#   {% about_anime_rank %} 动画评分榜（在单独的文章里）：Bangumi 看过且打了分的动画 + 自评三维 + 喜好调控  数据：todo-cache.json + source/_data/anime-scores.yml
#   {% about_music %}    网易云本周 Top 10 / 历史 Top 10（播放次数或相对热度）  同上
#   {% about_writing %}  「小说」「随笔」两个入口，对应归档里的标签          构建时统计（见下方 after_render:html）
#   {% about_books %}    欣赏的书目：审美性 / 知识性阅读，链接豆瓣条目        数据：source/_data/books.yml
# - 样式在 glint.css「关于我」，进场 / 实时刷新在 static/about-me.js（page.ejs 见到 .am-panel 才引入）
# - Origin（themes/origin 冻结、没有这些样式）只输出朴素的链接列表
---- */

'use strict';

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { parseScoreTable } = require('../tools/score-table');

const BGM_USER_FALLBACK = 'whatasiger';

// 各块的生成函数。正文里的标签插件只留占位 <div class="am-slot">，页面套模板时（after_render:html）才换成卡片：
// - 渲染正文时别的文章可能还没渲染完（写作卡片要的字数 page.length 由 hexo-symbols-count-time 在渲染后写入）
// - 正文渲染结果有缓存（hexo server / 不带 force 的 generate），改 galgame.yml、books.yml 或抓到新数据时正文没变，
//   放在正文里就会一直是旧的；套模板这一步每次都会重跑
const WIDGETS = {};

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function isOrigin() {
  return hexo.config.theme === 'origin';
}

function themeTodo() {
  return (hexo.theme.config && hexo.theme.config.todo) || {};
}

function todoData() {
  const helper = hexo.extend.helper.get('get_todo_data');
  return helper ? helper.call(hexo) : { songs: [], bangumi: [], bangumiFav: [], songsAll: [] };
}

function urlFor(p) {
  return hexo.extend.helper.get('url_for').call(hexo, p);
}

// 与 post.ejs / archive.ejs 同一口径：满一万写「x.x 万字」，不足一万取整到百
function words(n) {
  return n >= 10000 ? (Math.round(n / 1000) / 10) + ' 万字' : (n >= 1000 ? Math.round(n / 100) * 100 : n) + ' 字';
}

function ext(href, inner, cls) {
  return '<a' + (cls ? ' class="' + cls + '"' : '') + ' href="' + esc(href) + '" target="_blank" rel="noopener">' + inner + '</a>';
}

// 卡片头：图标徽章 + 标题 + 副标题 + 右侧外链
function head(icon, title, sub, more) {
  return '<div class="am-head">' +
    '<span class="am-badge"><i class="fa ' + icon + '" aria-hidden="true"></i></span>' +
    '<span class="am-heading"><b>' + esc(title) + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</span>' +
    (more ? ext(more.href, '<span>' + esc(more.text) + '</span><i class="fa fa-angle-right" aria-hidden="true"></i>', 'am-more') : '') +
    '</div>';
}

// 外链图片：Bangumi / 网易云的图床都拒绝带站外 Referer 的请求
function remoteImg(src, w, h) {
  if (!src) return '';
  return '<img src="' + esc(src) + '" alt="" width="' + w + '" height="' + h + '" loading="lazy" decoding="async" referrerpolicy="no-referrer">';
}

function originList(items) {
  return '<ul>' + items.map(function (it) {
    return '<li>' + ext(it.href, esc(it.text)) + (it.note ? '（' + esc(it.note) + '）' : '') + '</li>';
  }).join('') + '</ul>';
}

/* ---------- 动画 ---------- */

function animePoster(item, i, meta) {
  return '<li class="am-item" style="--i: ' + i + '">' +
    ext(item.url,
      '<span class="am-cover">' + remoteImg(item.poster || item.cover, 200, 280) + meta.badge + '</span>' +
      '<span class="am-name">' + esc(item.name) + '</span>' +
      meta.foot,
      'am-tile am-poster') +
    '</li>';
}

WIDGETS.anime = function () {
  const cfg = themeTodo();
  const user = cfg.bangumi_user || BGM_USER_FALLBACK;
  const data = todoData();
  const doing = data.bangumi.filter(function (it) { return it.type === 2; });
  const fav = data.bangumiFav || [];
  const collectUrl = 'https://bgm.tv/anime/list/' + encodeURIComponent(user) + '/collect';

  if (isOrigin()) {
    return '<p><b>在看</b></p>' + originList(doing.map(function (it) {
      return { href: it.url, text: it.name, note: it.epStatus + ' / ' + (it.eps || '?') };
    })) + '<p><b>心中的神作们</b></p>' + originList(fav.map(function (it) {
      return { href: it.url, text: it.name, note: it.rate + ' 分' };
    })) + '<p>' + ext(collectUrl, '所有我看过的动画') + '</p>';
  }

  const doingHtml = doing.map(function (it, i) {
    const p = it.eps ? Math.min(1, (it.epStatus || 0) / it.eps) : 0;
    return animePoster(it, i, {
      badge: '',
      foot: '<span class="am-meta"><span class="am-ep">' + (it.epStatus || 0) + ' / ' + (it.eps || '?') + '</span></span>' +
        '<span class="am-bar" style="--p: ' + p.toFixed(3) + '"></span>'
    });
  }).join('');

  const favHtml = fav.map(function (it, i) {
    return animePoster(it, i, {
      badge: '<span class="am-rate' + (it.rate >= 10 ? ' is-ten' : '') + '"><i class="fa fa-star" aria-hidden="true"></i>' + it.rate + '</span>',
      foot: it.year ? '<span class="am-meta">' + esc(it.year) + '</span>' : ''
    });
  }).join('');

  return '<div class="am-group am-anime" data-bgm-user="' + esc(user) + '">' +
    '<section class="am-panel">' +
      head('fa-play-circle', '在看', doing.length ? doing.length + ' 部' : '', { href: 'https://bgm.tv/anime/list/' + encodeURIComponent(user) + '/do', text: 'Bangumi' }) +
      '<ul class="am-posters am-doing">' + (doingHtml || '<li class="am-empty">暂时没有在看的</li>') + '</ul>' +
    '</section>' +
    '<section class="am-panel">' +
      head('fa-heart', '心中的神作们', '看过的里打了 9 分以上的', { href: collectUrl, text: data.bangumiWatched ? '看过 ' + data.bangumiWatched + ' 部' : '看过的全部' }) +
      '<ul class="am-posters am-fav">' + (favHtml || '<li class="am-empty">暂无数据</li>') + '</ul>' +
    '</section>' +
    animeRankLink() +
    '</div>';
};

// 「动画」块底部通往《动画评分榜》的醒目入口：哪篇文章正文里放了 {% about_anime_rank %} 就链到哪篇；露出总评前三
function animeRankLink() {
  const post = hexo.locals.get('posts').toArray().find(function (p) {
    return String(p.content || p._content || '').indexOf('anime_rank') !== -1;
  });
  if (!post) return '';
  const items = scoreItems({ conf: animeConf(), items: todoData().bangumiRated || [], dims: ANIME_DIMS, adjust: true }).items;
  const ranked = items.filter(function (g) { return g.total != null; })
    .sort(function (a, b) { return b.total - a.total; });
  const top = ranked.slice(0, 3).map(function (g, i) {
    return '<li><span class="am-rankcta-no">' + (i + 1) + '</span><span class="am-rankcta-name">' + esc(g.name) + '</span><b>' + g.total.toFixed(1) + '</b></li>';
  }).join('');
  return '<a class="am-tile am-entry am-rankcta" href="' + esc(urlFor(post.path)) + '">' +
    '<span class="am-rankcta-glow" aria-hidden="true"></span>' +
    '<span class="am-rankcta-main">' +
      '<span class="am-entry-en">ANIME RANKING</span>' +
      '<span class="am-entry-name">' + esc(post.title) + '</span>' +
      '<span class="am-entry-stat"><b>' + ranked.length + '</b> 部已评<span class="am-dot"></span>剧本 · 影像 · 听觉 · 喜好调控</span>' +
    '</span>' +
    (top ? '<ol class="am-rankcta-top">' + top + '</ol>' : '') +
    '<span class="am-entry-go" aria-hidden="true"><i class="fa fa-arrow-right"></i></span>' +
    '</a>';
}

/* ---------- 评分榜（AVG 在「关于我」，动画在单独的文章里） ---------- */

// 维度：列的顺序即显示顺序；权重默认值，各自 yml 的 weights 可覆盖
const GAL_DIMS = [
  { key: 'text', label: '文本', weight: 0.75 },
  { key: 'visual', label: '视觉', weight: 0.10 },
  { key: 'audio', label: '听觉', weight: 0.05 },
  { key: 'gameplay', label: '游戏性', weight: 0.10 }
];
const ANIME_DIMS = [
  { key: 'story', label: '剧本', weight: 0.50 },
  { key: 'visual', label: '影像', weight: 0.32 },
  { key: 'audio', label: '听觉', weight: 0.18 }
];

function loadYaml(name) {
  const file = path.join(hexo.source_dir, '_data', name);
  try {
    return yaml.load(fs.readFileSync(file, 'utf8')) || {};
  } catch (err) {
    hexo.log.warn('[about-me] ' + name + ': ' + err.message);
    return {};
  }
}

// 动画评分：权重与排除在 anime-scores.yml，分数在 动画评分表.md 的表格里（tools/score-table.js 解析）
function animeConf() {
  const conf = loadYaml('anime-scores.yml');
  try {
    conf.scores = parseScoreTable(fs.readFileSync(path.join(hexo.source_dir, '_data', '动画评分表.md'), 'utf8'));
  } catch (err) {
    hexo.log.warn('[about-me] 动画评分表.md: ' + err.message);
    conf.scores = {};
  }
  return conf;
}

function num(v, lo, hi) {
  const n = parseFloat(v);
  return isFinite(n) ? Math.max(lo == null ? 0 : lo, Math.min(hi == null ? 10 : hi, n)) : null;
}

// 评分写到一位小数，整数也补 .0（列里对齐）
function fmt1(n) { return n == null ? '—' : n.toFixed(1); }
// 调控分带正负号（负号用真正的减号，与加号等宽）
function fmtAdj(n) { return n == null || n === 0 ? '—' : (n > 0 ? '+' : '−') + Math.abs(n).toFixed(1); }

// opts：conf（yml 内容）、items（Bangumi 条目）、dims、adjust（有无喜好调控列）、compact（不要封面与副标题，一行更矮）、dimsX10（各维显示成百分制整数）、
//       cls / icon / title / aria / listUrl / listText / originText
function renderBoard(opts) {
  const scored = scoreItems(opts);
  const dims = scored.dims;
  // 默认按总评从高到低（待评的排最后；同分按 Bangumi 评分、原顺序），与 static/about-me.js 点表头的排序口径一致
  const items = scored.items.map(function (g, i) { return { g: g, i: i }; }).sort(function (a, b) {
    const x = a.g.total, y = b.g.total;
    if ((x == null) !== (y == null)) return x == null ? 1 : -1;
    if (x != null && x !== y) return y - x;
    return (b.g.rate - a.g.rate) || (a.i - b.i);
  }).map(function (o) { return o.g; });
  return renderBoardHtml(opts, dims, items);
}

// 算总评（榜单与「动画」块底部入口共用，口径一致）：返回换算后的维度与带 vals / adj / total 的条目
function scoreItems(opts) {
  const conf = opts.conf || {};
  // 填分的满分（yml 的 scale；动画按百分制填）：读进来先换算成十分制，榜上一律按十分制显示
  const scale = Number(conf.scale) > 0 ? Number(conf.scale) : 10;
  const k = 10 / scale;
  const conv = function (v, lo) { const n = num(v, lo, scale); return n == null ? null : Math.round(n * k * 1000) / 1000; };
  const scores = conf.scores || {};
  const w = conf.weights || {};
  const dims = opts.dims.map(function (d) {
    const x = parseFloat(w[d.key]);
    return Object.assign({}, d, { weight: isFinite(x) ? x : d.weight });
  });
  const skip = (conf.exclude || []).map(String);

  const items = opts.items.filter(function (g) {
    return skip.indexOf(String(g.id)) === -1;
  }).map(function (g) {
    const sc = scores[g.id] || scores[String(g.id)] || {};
    const vals = {};
    let full = true;
    dims.forEach(function (d) { vals[d.key] = conv(sc[d.key], 0); if (vals[d.key] == null) full = false; });
    const adj = opts.adjust ? conv(sc.adjust, -scale) : null;
    const base = full ? dims.reduce(function (t, d) { return t + vals[d.key] * d.weight; }, 0) : null;
    const total = base != null && adj ? base + adj : base;   // 喜好调控分直接加在加权分上（可为负）
    return Object.assign({}, g, { vals: vals, adj: adj, base: base, total: total });
  });
  return { dims: dims, items: items };
}

function renderBoardHtml(opts, dims, items) {
  if (isOrigin()) {
    return originList(items.map(function (g) {
      return { href: g.url, text: g.name, note: 'Bangumi ' + g.rate + (g.total != null ? '，总评 ' + g.total.toFixed(2) : '') };
    })) + (opts.originText ? '<p>' + ext(opts.listUrl, opts.originText) + '</p>' : '');
  }

  const pct = function (x) { return Math.round(x * 100) + '%'; };
  const formula = dims.slice().sort(function (a, b) { return b.weight - a.weight; })
    .map(function (d) { return d.label + ' ' + pct(d.weight); }).join(' + ');
  const rated = items.filter(function (g) { return g.total != null; }).length;

  const sortBtn = function (key, label, sub) {
    return '<button type="button" class="am-c am-c-' + key + '" role="columnheader" data-sort="' + key + '"' +
      (key === 'total' ? ' aria-sort="descending"' : '') + '>' +
      '<span>' + label + '</span>' + (sub ? '<small>' + sub + '</small>' : '') + '<i class="fa fa-angle-down" aria-hidden="true"></i></button>';
  };

  const rows = items.map(function (g, i) {
    const data = ' data-rate="' + g.rate + '"' + dims.map(function (d) {
      return g.vals[d.key] == null ? '' : ' data-' + d.key + '="' + g.vals[d.key] + '"';
    }).join('') +
      (opts.adjust && g.adj != null ? ' data-adjust="' + g.adj + '"' : '') +
      (g.total == null ? '' : ' data-total="' + g.total.toFixed(4) + '"') +
      (opts.adjust && g.base != null ? ' data-base="' + g.base.toFixed(4) + '"' : '');   // 不计调控时的总评（static/about-me.js 切换用）
    const sub = opts.compact ? '' : [g.original, g.year].filter(Boolean).join(' · ');
    // 长榜（compact）每行都省着写：窄屏的列名改由 CSS 的 ::before 给（glint.css「动画评分榜」），不包 .am-track
    const tag = function (label) { return opts.compact ? '' : '<small class="am-c-tag">' + label + '</small>'; };
    return '<li class="am-item" role="row" style="--i: ' + i + '"' + data + '>' +
      ext(g.url,
        '<span class="am-c am-c-rank" role="cell">' + (i + 1) + '</span>' +
        '<span class="am-c am-c-name" role="cell">' +
          (opts.compact ? '' : '<span class="am-thumb">' + remoteImg(g.cover, 48, 64) + '</span>') +
          (opts.compact
            ? '<span class="am-name">' + esc(g.name) + '</span>'
            : '<span class="am-track"><span class="am-name">' + esc(g.name) + '</span>' + (sub ? '<span class="am-meta">' + esc(sub) + '</span>' : '') + '</span>') +
        '</span>' +
        '<span class="am-c-nums">' +
          '<span class="am-c am-c-rate" role="cell">' + tag('Bgm') + '<b>' + g.rate + '</b></span>' +
          dims.map(function (d) {
            const v = g.vals[d.key];
            return '<span class="am-c am-c-' + d.key + (v == null ? ' is-empty"' : '" style="--v: ' + (v / 10).toFixed(3) + '"') + ' role="cell">' +
              tag(d.label) + '<b>' + (opts.dimsX10 ? (v == null ? '—' : String(Math.round(v * 10))) : fmt1(v)) + '</b><i class="am-gauge"></i></span>';
          }).join('') +
          (opts.adjust
            ? '<span class="am-c am-c-adjust' + (!g.adj ? ' is-empty' : g.adj > 0 ? ' is-up' : ' is-down') + '" role="cell">' + tag('调控') + '<b>' + fmtAdj(g.adj) + '</b></span>'
            : '') +
        '</span>' +
        '<span class="am-c am-c-total' + (g.total == null ? ' is-empty' : g.total >= 9 ? ' is-high' : +g.total.toFixed(2) < 6 ? ' is-low' : '') + '" role="cell">' +
          (g.total == null ? '<b>待评</b>' : '<b>' + g.total.toFixed(2) + '</b>') +
        '</span>',
        'am-tile am-grow') +
      '</li>';
  }).join('');

  return '<div class="am-group ' + opts.cls + '">' +
    '<section class="am-panel">' +
      head(opts.icon, opts.title, '总评 = ' + esc(formula) + (opts.adjust ? '<span class="am-f-adj"> + 喜好调控</span>' : '') + (opts.compact ? '<span class="am-sep">·</span>已评 ' + rated + ' / ' + items.length : ''),
        { href: opts.listUrl, text: opts.listText.replace('{n}', items.length) }) +
      (opts.adjust
        ? '<div class="am-board-tools"><button type="button" class="am-toggle" aria-pressed="false" data-toggle="no-adjust">' +
            '<span class="am-toggle-track" aria-hidden="true"><span class="am-toggle-knob"></span></span>不计调控分值</button></div>'
        : '') +
      '<div class="am-board' + (opts.compact ? ' is-compact' : '') + (opts.adjust ? ' has-adjust' : '') + '" role="table" aria-label="' + esc(opts.aria) + '" data-sort="total" data-dir="desc">' +
        '<div class="am-board-head" role="row">' +
          '<span class="am-c am-c-rank" role="columnheader">#</span>' +
          sortBtn('name', '作品', '') +
          '<span class="am-c-nums">' +
            sortBtn('rate', 'Bangumi', '') +
            dims.map(function (d) { return sortBtn(d.key, d.label, pct(d.weight)); }).join('') +
            (opts.adjust ? sortBtn('adjust', '调控', '加减') : '') +
          '</span>' +
          sortBtn('total', '总评', '') +
        '</div>' +
        '<ol class="am-board-body" role="rowgroup">' + (rows || '<li class="am-empty">暂无数据</li>') + '</ol>' +
      '</div>' +
    '</section>' +
    '</div>';
}

WIDGETS.galgame = function () {
  const user = themeTodo().bangumi_user || BGM_USER_FALLBACK;
  return renderBoard({
    conf: loadYaml('galgame.yml'),
    items: todoData().bangumiGames || [],
    dims: GAL_DIMS,
    cls: 'am-galgame',
    icon: 'fa-gamepad',
    title: '评分榜',
    aria: 'AVG 评分榜',
    listUrl: 'https://bgm.tv/game/list/' + encodeURIComponent(user) + '/collect?orderby=rate',
    listText: '玩过 {n} 部',
    originText: '所有我玩过的 AVG'
  });
};

// 动画评分榜（文章《动画评分榜》里的 {% about_anime_rank %}）：看过且打了分的全部动画，不要封面、只写中文名
WIDGETS.anime_rank = function () {
  const user = themeTodo().bangumi_user || BGM_USER_FALLBACK;
  return renderBoard({
    conf: animeConf(),
    items: todoData().bangumiRated || [],
    dims: ANIME_DIMS,
    adjust: true,
    compact: true,
    dimsX10: true,                 // 三维按百分制显示整数（数据本来就按百分制填），满屏小数点太累眼
    cls: 'am-animerank',
    icon: 'fa-television',
    title: '动画评分榜',
    aria: '动画评分榜',
    listUrl: 'https://bgm.tv/anime/list/' + encodeURIComponent(user) + '/collect?orderby=rate',
    listText: '打过分的 {n} 部',
    originText: '所有我看过的动画'
  });
};

/* ---------- 音乐 ---------- */

function tracks(songs) {
  if (!songs.length) return '<li class="am-empty">暂无数据</li>';
  const top = Math.max.apply(null, songs.map(function (s) { return s.plays || 0; }));
  return songs.map(function (s, i) {
    // 有真实播放次数（配了 NETEASE_COOKIE）条形按次数并写「N 次」；否则按接口给的相对热度（第一名 100），只画条形不写数字
    const heat = top > 0 ? (s.plays || 0) / top : (s.score || 0) / 100;
    const count = top > 0 ? '<span class="am-plays" title="播放次数"><b>' + s.plays + '</b>次</span>' : '';
    return '<li class="am-item" style="--i: ' + i + '">' +
      ext(s.url,
        '<span class="am-heat" style="--p: ' + Math.max(0.04, Math.min(1, heat)).toFixed(3) + '" aria-hidden="true"></span>' +
        '<span class="am-rank">' + (i + 1) + '</span>' +
        '<span class="am-disc">' + remoteImg(s.cover, 40, 40) + '</span>' +
        '<span class="am-track"><span class="am-name">' + esc(s.name) + '</span><span class="am-meta">' + esc(s.artists) + '</span></span>' +
        count,
        'am-tile am-row') +
      '</li>';
  }).join('');
}

WIDGETS.music = function () {
  const cfg = themeTodo();
  const uid = String(cfg.netease_uid || '');
  const data = todoData();
  const home = 'https://music.163.com/#/user/home?id=' + encodeURIComponent(uid);
  const rank = 'https://music.163.com/#/user/songs/rank?id=' + encodeURIComponent(uid);

  if (isOrigin()) {
    const line = function (s) { return { href: s.url, text: s.name + ' - ' + s.artists, note: s.plays ? s.plays + ' 次' : '' }; };
    return '<p><b>本周 Top 10</b></p>' + originList(data.songs.map(line)) +
      '<p><b>历史 Top 10</b></p>' + originList(data.songsAll.map(line)) +
      '<p>' + ext(home, '我的网易云音乐主页') + '</p>';
  }

  const col = function (title, icon, songs, time, kind) {
    return '<div class="am-col" data-kind="' + kind + '">' +
      '<p class="am-subhead"><i class="fa ' + icon + '" aria-hidden="true"></i>' + title + '</p>' +
      '<ol class="am-tracks" data-time="' + esc(time) + '">' + tracks(songs) + '</ol>' +
      '</div>';
  };

  return '<div class="am-group am-music">' +
    '<section class="am-panel">' +
      head('fa-headphones', '听歌排行', '网易云音乐', { href: home, text: '主页' }) +
      '<div class="am-cols">' +
        col('本周 Top 10', 'fa-calendar-o', data.songs, data.songsFetchedAt, 'week') +
        col('历史 Top 10', 'fa-history', data.songsAll, data.songsAllFetchedAt, 'all') +
      '</div>' +
      (data.songsFetchedAt ? '<p class="am-note">' + ext(rank, '完整排行', 'am-link') + '<span class="am-time" data-time="' + esc(data.songsFetchedAt) + '">更新于 ' + esc(data.songsFetchedAt.slice(0, 10)) + '</span></p>' : '') +
    '</section>' +
    '</div>';
};

/* ---------- 写作 ---------- */

const WRITING_DEFAULT = [
  { tag: '小说', icon: 'fa-bookmark', en: 'FICTION' },
  { tag: '随笔', icon: 'fa-pencil', en: 'ESSAY' }
];

function writingCards() {
  const Tag = hexo.model('Tag');
  return WRITING_DEFAULT.map(function (w, i) {
    const tag = Tag.findOne({ name: w.tag });
    const posts = tag ? tag.posts.sort('date', -1).toArray() : [];
    const total = posts.reduce(function (n, p) { return n + (p.length || 0); }, 0);
    const latest = posts[0];
    const href = tag ? urlFor(tag.path) : urlFor('tags/' + w.tag + '/');
    if (isOrigin()) return { href: href, text: w.tag, note: posts.length + ' 篇' };

    let bg = '';
    if (latest && latest.cover) {
      const cc = hexo.extend.helper.get('card_cover').call({ url_for: urlFor }, latest.cover);
      bg = '<span class="am-entry-bg" style="background-image: url(\'' + esc(cc.thumb) + '\')" aria-hidden="true"></span>';
    }
    return '<a class="am-tile am-entry" href="' + esc(href) + '" style="--i: ' + i + '">' +
      bg +
      '<span class="am-entry-top">' +
        '<span class="am-badge"><i class="fa ' + w.icon + '" aria-hidden="true"></i></span>' +
        '<span class="am-entry-en">' + w.en + '</span>' +
      '</span>' +
      '<span class="am-entry-name">' + esc(w.tag) + '</span>' +
      '<span class="am-entry-stat"><b>' + posts.length + '</b> 篇<span class="am-dot"></span>' + words(total) + '</span>' +
      (latest ? '<span class="am-entry-latest">最新 · ' + esc(/^[『《「]/.test(latest.title) ? latest.title : '《' + latest.title + '》') + '</span>' : '') +
      '<span class="am-entry-go" aria-hidden="true"><i class="fa fa-arrow-right"></i></span>' +
      '</a>';
  });
}

WIDGETS.writing = function () {
  const cards = writingCards();
  return isOrigin() ? originList(cards) : '<div class="am-group am-writing">' + cards.join('') + '</div>';
};

/* ---------- 阅读 ---------- */

function loadBooks() {
  const file = path.join(hexo.source_dir, '_data', 'books.yml');
  try {
    return yaml.load(fs.readFileSync(file, 'utf8')) || {};
  } catch (err) {
    hexo.log.warn('[about-me] books.yml: ' + err.message);
    return {};
  }
}

function bookCover(id) {
  const rel = 'images/webp/books/' + id + '.webp';
  if (!fs.existsSync(path.join(hexo.source_dir, rel))) return '';
  // 卡片在套模板时才插入，scripts/lazy-images.js 管不到；占位比例由 .am-book 的 aspect-ratio 给
  return '<img src="' + esc(urlFor('/' + rel)) + '" alt="" loading="lazy" decoding="async">';
}

WIDGETS.books = function () {
  const data = loadBooks();
  const groups = ['aesthetic', 'knowledge'].map(function (k) { return data[k]; }).filter(function (g) { return g && g.books && g.books.length; });
  const link = function (b) { return 'https://book.douban.com/subject/' + b.id + '/'; };

  if (isOrigin()) {
    return groups.map(function (g) {
      return '<p><b>' + esc(g.label) + '</b></p>' + originList(g.books.map(function (b) {
        return { href: link(b), text: '《' + b.title + '》' + b.author, note: '豆瓣 ' + b.rating };
      }));
    }).join('');
  }

  let n = 0;
  const shelves = groups.map(function (g) {
    return '<p class="am-subhead"><i class="fa ' + (g === data.knowledge ? 'fa-lightbulb-o' : 'fa-paint-brush') + '" aria-hidden="true"></i>' + esc(g.label) + '</p>' +
      '<ul class="am-shelf">' + g.books.map(function (b, i) {
        const r = Number(b.rating) || 0;
        return '<li class="am-item" style="--i: ' + (n++) + '">' +
          ext(link(b),
            '<span class="am-book">' + bookCover(b.id) + '<span class="am-spine" aria-hidden="true"></span>' +
              (b.favorite ? '<span class="am-fav-mark" title="最喜欢"><i class="fa fa-heart" aria-hidden="true"></i></span>' : '') +
            '</span>' +
            '<span class="am-name">' + esc(b.title) + '</span>' +
            '<span class="am-meta">' + esc(b.author) + '</span>' +
            '<span class="am-douban"><span class="am-stars" style="--r: ' + (r / 10).toFixed(3) + '" aria-hidden="true"></span><b>' + r.toFixed(1) + '</b></span>',
            'am-tile am-bookcard') +
          '</li>';
      }).join('') + '</ul>';
  }).join('');

  return '<div class="am-group am-books">' +
    '<section class="am-panel">' +
      head('fa-book', '欣赏的书目', '条目来自豆瓣读书') +
      shelves +
    '</section>' +
    '</div>';
};

/* ---------- 标签与替换 ---------- */

Object.keys(WIDGETS).forEach(function (key) {
  hexo.extend.tag.register('about_' + key, function () {
    return '<div class="am-slot" data-am-slot="' + key + '"></div>';
  });
});

hexo.extend.filter.register('after_render:html', function (str) {
  if (typeof str !== 'string' || str.indexOf('data-am-slot') === -1) return str;
  return str.replace(/<div class="am-slot" data-am-slot="(\w+)"><\/div>/g, function (m, key) {
    try {
      return WIDGETS[key] ? WIDGETS[key]() : m;
    } catch (err) {
      hexo.log.warn('[about-me] ' + key + ': ' + err.message);
      return '';
    }
  });
});
