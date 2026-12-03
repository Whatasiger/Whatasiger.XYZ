/* 动画评分编辑器（tools/score-editor/server.js 提供数据与保存）
   - 榜单结构与站上的《动画评分榜》相同（同一套 .am-* 类名），数字格换成输入框
   - 改一格：合法就实时更新总评 / 细条，停手 0.5 秒（或回车、离开格子）写回 动画评分表.md
   - 回车 / ↓ 跳到下一行同一列，↑ 上一行，Esc 撤回到上次保存的值
   - 点表头排序（作品名按拼音；同一列再点换方向）；改分不会自动重排，免得正在改的行跳走 */
(function () {
    var app = document.getElementById("app");
    var FIELDS = ["story", "visual", "audio"];
    var LABEL = { story: "剧本", visual: "影像", audio: "听觉" };
    var SCALE = 10;          // 填分的满分（anime-scores.yml 的 scale）：格子里按这个分制写，总评换算成十分制
    var RANGE = {};          // 按 SCALE 设：三维 0–满分，调控 ±满分
    var EASE = "cubic-bezier(.25, .8, .3, 1)";
    // 按作品名：中文按拼音，与英文 / 假名混排；数字按大小（第 2 季排在第 10 季前）
    var collator = new Intl.Collator("zh-Hans-CN-u-co-pinyin", { numeric: true, sensitivity: "base" });
    var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    var state = { items: [], scores: {}, weights: {}, sort: "total", dir: "desc", filter: "all", q: "" };
    var rows = [];          // { item, li, inputs, cells }
    var body, board, statusEl, countEl;

    function el(tag, cls, text) {
        var n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text != null) n.textContent = text;
        return n;
    }

    function pct(x) { return Math.round(x * 100) + "%"; }
    function fmt1(n) { return n == null ? "" : String(n); }

    function parse(text, field) {
        var t = String(text).trim().replace(/[−–]/g, "-").replace(/^\+/, "");
        if (!t) return { ok: true, value: null };
        if (!/^-?\d+(\.\d+)?$/.test(t)) return { ok: false };
        var n = parseFloat(t);
        if (n < RANGE[field][0] || n > RANGE[field][1]) return { ok: false };
        return { ok: true, value: n };
    }

    function total(sc) {
        var w = state.weights;
        if (FIELDS.some(function (f) { return sc[f] == null; })) return null;
        return (sc.story * w.story + sc.visual * w.visual + sc.audio * w.audio + (sc.adjust || 0)) * 10 / SCALE;
    }

    function scoreOf(id) {
        return state.scores[id] || (state.scores[id] = { story: null, visual: null, audio: null, adjust: null });
    }

    /* ---------- 保存 ---------- */
    var queue = Promise.resolve();
    var pending = 0;
    function setStatus(kind, text) {
        statusEl.className = "se-status is-" + kind;
        statusEl.innerHTML = "";
        statusEl.appendChild(el("i", "se-dot"));
        statusEl.appendChild(document.createTextNode(text));
    }
    function save(id, field, value) {
        pending++;
        setStatus("busy", "保存中…");
        queue = queue.then(function () {
            return fetch("/api/score", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id: id, field: field, value: value })
            }).then(function (r) { return r.json(); }).then(function (res) {
                if (!res.ok) throw new Error(res.error || "保存失败");
                pending--;
                if (!pending) {
                    var d = new Date();
                    var p = function (x) { return (x < 10 ? "0" : "") + x; };
                    setStatus("ok", "已保存 " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds()));
                }
            });
        }).catch(function (err) {
            pending = Math.max(0, pending - 1);
            setStatus("err", "保存失败：" + err.message);
        });
    }

    /* ---------- 一行的显示 ---------- */
    function paint(r) {
        var sc = scoreOf(r.item.id);
        FIELDS.forEach(function (f) {
            var c = r.cells[f];
            c.classList.toggle("is-empty", sc[f] == null);
            c.style.setProperty("--v", sc[f] == null ? 0 : (sc[f] / SCALE).toFixed(3));
        });
        var a = r.cells.adjust;
        a.className = "am-c am-c-adjust" + (!sc.adjust ? " is-empty" : sc.adjust > 0 ? " is-up" : " is-down");
        var t = total(sc);
        r.totalCell.className = "am-c am-c-total" + (t == null ? " is-empty" : t >= 9 ? " is-high" : +t.toFixed(2) < 6 ? " is-low" : "");
        r.totalB.textContent = t == null ? "待评" : t.toFixed(2);
        r.total = t;
    }

    function updateCount() {
        var done = rows.filter(function (r) { return r.total != null; }).length;
        countEl.textContent = "已评 " + done + " / " + rows.length;
    }

    function buildRow(item) {
        var sc = scoreOf(item.id);
        var li = el("li", "am-item se-row");
        li.setAttribute("role", "row");
        var tile = el("div", "am-tile am-grow");
        var r = { item: item, li: li, inputs: {}, cells: {} };

        r.rank = el("span", "am-c am-c-rank");
        tile.appendChild(r.rank);
        var name = el("span", "am-c am-c-name");
        var a = el("a", "am-name se-name", item.name);
        a.href = item.url;
        a.target = "_blank";
        a.rel = "noopener";
        a.tabIndex = -1;
        name.appendChild(a);
        tile.appendChild(name);

        var nums = el("span", "am-c-nums");
        var rate = el("span", "am-c am-c-rate");
        rate.appendChild(el("b", null, String(item.rate)));
        nums.appendChild(rate);
        FIELDS.concat("adjust").forEach(function (f) {
            var c = el("span", "am-c am-c-" + f);
            var input = el("input", "se-in");
            input.type = "text";
            input.inputMode = "decimal";
            input.autocomplete = "off";
            input.placeholder = "—";
            input.value = fmt1(sc[f]);
            input.setAttribute("aria-label", item.name + " " + (LABEL[f] || "调控"));
            input.dataset.f = f;
            input._saved = input.value;
            // 表里原有的超范围数字（如按百分制写了 90）：标红；算总评时与站上一样夹到范围内
            if (sc[f] != null && (sc[f] < RANGE[f][0] || sc[f] > RANGE[f][1])) {
                input.classList.add("is-bad");
                input.title = "超出范围（" + RANGE[f][0] + "–" + RANGE[f][1] + "），站上按 " + Math.max(RANGE[f][0], Math.min(RANGE[f][1], sc[f])) + " 计";
                sc[f] = Math.max(RANGE[f][0], Math.min(RANGE[f][1], sc[f]));
            }
            c.appendChild(input);
            if (f !== "adjust") c.appendChild(el("i", "am-gauge"));
            nums.appendChild(c);
            r.inputs[f] = input;
            r.cells[f] = c;
            bindInput(r, input, f);
        });
        tile.appendChild(nums);

        r.totalCell = el("span", "am-c am-c-total");
        r.totalB = el("b");
        r.totalCell.appendChild(r.totalB);
        tile.appendChild(r.totalCell);
        li.appendChild(tile);
        paint(r);
        return r;
    }

    function bindInput(r, input, f) {
        var timer = 0;
        function commit() {
            clearTimeout(timer);
            var p = parse(input.value, f);
            if (!p.ok) return;
            var shown = p.value == null ? "" : String(p.value);
            if (shown === input._saved) return;
            input._saved = shown;
            save(r.item.id, f, p.value);
        }
        input.addEventListener("focus", function () { input.select(); });
        input.addEventListener("input", function () {
            var p = parse(input.value, f);
            input.classList.toggle("is-bad", !p.ok);
            if (!p.ok) return;
            scoreOf(r.item.id)[f] = p.value;
            paint(r);
            updateCount();
            clearTimeout(timer);
            timer = setTimeout(commit, 500);
        });
        input.addEventListener("blur", function () {
            commit();
            if (input.classList.contains("is-bad")) return;
            var p = parse(input.value, f);
            if (p.ok) input.value = p.value == null ? "" : String(p.value);   // 「+0.50」之类整理成「0.5」
        });
        input.addEventListener("keydown", function (e) {
            if (e.key === "Escape") {
                input.value = input._saved;
                input.classList.remove("is-bad");
                var p = parse(input.value, f);
                scoreOf(r.item.id)[f] = p.value;
                paint(r);
                updateCount();
                clearTimeout(timer);
                return;
            }
            var step = e.key === "Enter" || e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
            if (e.key === "Enter" && e.shiftKey) step = -1;
            if (!step) return;
            e.preventDefault();
            commit();
            var vis = visibleRows();
            var i = vis.indexOf(r) + step;
            if (vis[i]) vis[i].inputs[f].focus();
        });
    }

    /* ---------- 排序、筛选 ---------- */
    function keyOf(r, key) {
        if (key === "rate") return r.item.rate;
        if (key === "total") return r.total;
        var v = scoreOf(r.item.id)[key];
        return v == null ? null : v;
    }

    function visibleRows() {
        return rows.filter(function (r) { return !r.li.classList.contains("is-hidden"); });
    }

    function renumber() {
        visibleRows().forEach(function (r, i) { r.rank.textContent = i + 1; });
        var none = !visibleRows().length;
        app.querySelector(".se-empty").hidden = !none;
    }

    function applySort(animate) {
        var before = animate ? rows.map(function (r) { return r.li.getBoundingClientRect().top; }) : null;
        var key = state.sort, dir = state.dir;
        var order = rows.map(function (r, i) { return { r: r, i: i }; });
        order.sort(function (a, b) {
            if (key === "name") {
                var c = collator.compare(a.r.item.name, b.r.item.name);
                return (dir === "asc" ? c : -c) || (a.r.item._order - b.r.item._order);
            }
            var x = keyOf(a.r, key), y = keyOf(b.r, key);
            if ((x == null) !== (y == null)) return x == null ? 1 : -1;
            if (x != null && x !== y) return dir === "asc" ? x - y : y - x;
            return (b.r.item.rate - a.r.item.rate) || ((b.r.total || 0) - (a.r.total || 0)) || (a.r.item._order - b.r.item._order);
        });
        var oldRows = rows.slice();
        rows = order.map(function (o) { return o.r; });
        rows.forEach(function (r) { body.appendChild(r.li); });
        board.setAttribute("data-sort", key);
        board.setAttribute("data-dir", dir);
        [].forEach.call(board.querySelectorAll("button[data-sort]"), function (b) {
            if (b.getAttribute("data-sort") === key) b.setAttribute("aria-sort", dir === "asc" ? "ascending" : "descending");
            else b.removeAttribute("aria-sort");
        });
        renumber();
        if (!before || reduce) return;
        var vh = window.innerHeight;
        oldRows.forEach(function (r, i) {
            if (r.li.classList.contains("is-hidden")) return;
            var top = r.li.getBoundingClientRect().top, dy = before[i] - top;
            if (Math.abs(dy) < 1) return;
            if ((top < -80 || top > vh + 80) && (before[i] < -80 || before[i] > vh + 80)) return;
            r.li.animate([{ transform: "translateY(" + dy + "px)" }, { transform: "none" }], { duration: 560, easing: EASE });
        });
    }

    function applyFilter() {
        var q = state.q.trim().toLowerCase();
        rows.forEach(function (r) {
            var hit = !q || r.item.name.toLowerCase().indexOf(q) !== -1 || String(r.item.id) === q;
            if (state.filter === "todo") hit = hit && r.total == null;
            if (state.filter === "done") hit = hit && r.total != null;
            r.li.classList.toggle("is-hidden", !hit);
        });
        renumber();
    }

    /* ---------- 搭界面 ---------- */
    function sortBtn(key, label, sub) {
        var b = el("button", "am-c am-c-" + key);
        b.type = "button";
        b.setAttribute("role", "columnheader");
        b.setAttribute("data-sort", key);
        b.appendChild(el("span", null, label));
        if (sub) b.appendChild(el("small", null, sub));
        b.appendChild(el("i", "fa fa-angle-down"));
        b.addEventListener("click", function () {
            // 分数第一次点从高到低；作品名第一次点从 A 到 Z；再点同一列换方向
            var first = key === "name" ? "asc" : "desc";
            state.dir = state.sort === key && state.dir === first ? (first === "asc" ? "desc" : "asc") : first;
            state.sort = key;
            applySort(true);
        });
        return b;
    }

    function build(d) {
        state.items = d.items;
        state.scores = d.scores || {};
        state.weights = d.weights;
        SCALE = d.scale || 10;
        RANGE = { story: [0, SCALE], visual: [0, SCALE], audio: [0, SCALE], adjust: [-SCALE, SCALE] };
        d.items.forEach(function (g, i) { g._order = i; });
        if (d.background) document.body.style.setProperty("--page-bg-image", "url('" + d.background + "')");

        app.innerHTML = "";
        var group = el("div", "am-group am-animerank is-in");
        var panel = el("section", "am-panel");

        var head = el("div", "am-head");
        var badge = el("span", "am-badge");
        badge.appendChild(el("i", "fa fa-pencil"));
        head.appendChild(badge);
        var heading = el("span", "am-heading");
        heading.appendChild(el("b", null, "动画评分编辑器"));
        var w = d.weights;
        var small = el("small", null, "总评 = 剧本 " + pct(w.story) + " + 影像 " + pct(w.visual) + " + 听觉 " + pct(w.audio) + " + 喜好调控" + (SCALE !== 10 ? "（按 " + SCALE + " 分制填，总评换算成十分制）" : "") + " · ");
        countEl = el("span");
        small.appendChild(countEl);
        heading.appendChild(small);
        head.appendChild(heading);
        statusEl = el("span", "se-status is-ok");
        head.appendChild(statusEl);
        setStatus("ok", "改动自动保存到 动画评分表.md");
        var themeBtn = el("button", "se-theme");
        themeBtn.type = "button";
        themeBtn.title = "切换日夜";
        themeBtn.appendChild(el("i", "fa fa-adjust"));
        themeBtn.addEventListener("click", function () {
            var light = document.body.classList.toggle("dark-theme") === false;
            try { localStorage.setItem("score-editor-theme", light ? "light" : "dark"); } catch (e) {}
        });
        head.appendChild(themeBtn);
        panel.appendChild(head);

        var tools = el("div", "se-tools");
        var search = el("label", "se-search");
        var q = el("input", "se-q");
        q.type = "search";
        q.placeholder = "搜作品名 / 条目号";
        q.addEventListener("input", function () { state.q = q.value; applyFilter(); });
        search.appendChild(q);
        tools.appendChild(search);
        var seg = el("div", "se-seg");
        [["all", "全部"], ["todo", "待评"], ["done", "已评"]].forEach(function (o) {
            var b = el("button", o[0] === "all" ? "is-on" : "", o[1]);
            b.type = "button";
            b.addEventListener("click", function () {
                [].forEach.call(seg.children, function (x) { x.classList.toggle("is-on", x === b); });
                state.filter = o[0];
                applyFilter();
            });
            seg.appendChild(b);
        });
        tools.appendChild(seg);
        tools.appendChild(el("span", "se-hint", "回车 / ↑↓ 换行 · Esc 撤回"));
        panel.appendChild(tools);

        board = el("div", "am-board is-compact has-adjust");
        board.setAttribute("role", "table");
        var bh = el("div", "am-board-head");
        bh.appendChild(el("span", "am-c am-c-rank", "#"));
        bh.appendChild(sortBtn("name", "作品", ""));
        var hn = el("span", "am-c-nums");
        hn.appendChild(sortBtn("rate", "Bangumi", ""));
        FIELDS.forEach(function (f) { hn.appendChild(sortBtn(f, LABEL[f], pct(w[f]))); });
        hn.appendChild(sortBtn("adjust", "调控", "加减"));
        bh.appendChild(hn);
        bh.appendChild(sortBtn("total", "总评", ""));
        board.appendChild(bh);
        body = el("ol", "am-board-body");
        board.appendChild(body);
        panel.appendChild(board);
        var empty = el("p", "se-empty", "没有符合的作品");
        empty.hidden = true;
        panel.appendChild(empty);

        group.appendChild(panel);
        app.appendChild(group);

        rows = d.items.map(buildRow);
        applySort(false);
        updateCount();
        if (!d.items.length) {
            empty.hidden = false;
            empty.textContent = "缓存里还没有作品：先构建一次站点（npm run build），再刷新这里";
        }
    }

    fetch("/api/data", { cache: "no-store" }).then(function (r) { return r.json(); }).then(build).catch(function (err) {
        app.innerHTML = "";
        app.appendChild(el("p", "se-loading", "读取失败：" + err.message));
    });

    // 还有没写完的改动时，关页面前提醒
    window.addEventListener("beforeunload", function (e) {
        if (pending) { e.preventDefault(); e.returnValue = ""; }
    });
})();
