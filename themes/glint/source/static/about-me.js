/* ----
# 「关于我」卡片（scripts/about-me.js 的标签插件生成，样式在 glint.css「关于我」）
# - 进场：卡片组滚进视口时里面的条目依次浮现、热度条 / 进度条伸出（屏外的组先挂 .am-wait）
# - 实时刷新：在看的动画（Bangumi 接口，可跨域）与网易云两份榜单（/todo.json，CI 每天刷新）比页面里的新就换上
---- */
(function () {
    var groups = [].slice.call(document.querySelectorAll(".am-group"));
    if (!groups.length) return;

    var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

    /* ---------- 进场 ---------- */
    function reveal(group) {
        group.classList.remove("am-wait");
        group.classList.add("is-in");
    }
    if (!reduce && "IntersectionObserver" in window) {
        var io = new IntersectionObserver(function (entries) {
            entries.forEach(function (e) {
                if (!e.isIntersecting) return;
                io.unobserve(e.target);
                reveal(e.target);
            });
        }, { rootMargin: "0px 0px -8% 0px" });
        var vh = window.innerHeight;
        groups.forEach(function (g) {
            var r = g.getBoundingClientRect();
            if (r.top < vh && r.bottom > 0) {
                // 首屏内的：下一帧再挂 is-in，伸出的动画才看得见
                g.classList.add("am-wait");
                requestAnimationFrame(function () { requestAnimationFrame(function () { reveal(g); }); });
            } else {
                g.classList.add("am-wait");
                io.observe(g);
            }
        });
    } else {
        groups.forEach(reveal);
    }

    /* ---------- AVG 评分榜：点表头按该列排序 ---------- */
    // 同一列再点一次换方向；四维没填的始终排在最后；同分时按 Bangumi 评分、总评、原顺序
    // 换位用 FLIP：行先移到新位置，再从旧位置平移回来（只动 transform，与进场用的 translate 分开）
    [].forEach.call(document.querySelectorAll(".am-board"), function (board) {
        var body = board.querySelector(".am-board-body");
        var heads = [].slice.call(board.querySelectorAll("button[data-sort]"));
        var rows = [].filter.call(body.children, function (li) { return li.classList.contains("am-item"); });
        if (!body || rows.length < 2) return;
        rows.forEach(function (li, i) { li.setAttribute("data-order", i); });

        function val(li, key) {
            var v = li.getAttribute("data-" + key);
            return v == null ? null : parseFloat(v);
        }

        // 按作品名：中文按拼音，与英文 / 假名混排；数字按大小（第 2 季排在第 10 季前）
        var collator = window.Intl && Intl.Collator ? new Intl.Collator("zh-Hans-CN-u-co-pinyin", { numeric: true, sensitivity: "base" }) : null;
        function nameOf(li) {
            if (li._name == null) { var n = li.querySelector(".am-name"); li._name = n ? n.textContent.trim() : ""; }
            return li._name;
        }

        function sortBy(btn, key, dir) {
            var before = rows.map(function (li) { return li.getBoundingClientRect().top; });
            var order = rows.slice().sort(function (a, b) {
                if (key === "name") {
                    var c = collator ? collator.compare(nameOf(a), nameOf(b)) : (nameOf(a) < nameOf(b) ? -1 : nameOf(a) > nameOf(b) ? 1 : 0);
                    return (dir === "asc" ? c : -c) || (val(a, "order") - val(b, "order"));
                }
                var x = val(a, key), y = val(b, key);
                if ((x == null) !== (y == null)) return x == null ? 1 : -1;
                if (x != null && x !== y) return dir === "asc" ? x - y : y - x;
                return (val(b, "rate") - val(a, "rate")) ||
                    ((val(b, "total") || 0) - (val(a, "total") || 0)) ||
                    (val(a, "order") - val(b, "order"));
            });
            order.forEach(function (li, i) {
                body.appendChild(li);
                var rank = li.querySelector(".am-c-rank");
                if (rank) rank.textContent = i + 1;
            });
            board.setAttribute("data-sort", key);
            board.setAttribute("data-dir", dir);
            heads.forEach(function (h) {
                if (h === btn) h.setAttribute("aria-sort", dir === "asc" ? "ascending" : "descending");
                else h.removeAttribute("aria-sort");
            });
            if (reduce || !body.animate) return;
            var vh = window.innerHeight;
            rows.forEach(function (li, i) {
                var top = li.getBoundingClientRect().top;
                var dy = before[i] - top;
                if (Math.abs(dy) < 1) return;
                if ((top < -80 || top > vh + 80) && (before[i] < -80 || before[i] > vh + 80)) return;   // 新旧位置都在屏外的不动（长榜有两百多行）
                li.animate([{ transform: "translateY(" + dy + "px)" }, { transform: "none" }],
                    { duration: 560, easing: "cubic-bezier(.25, .8, .3, 1)" });
            });
        }

        heads.forEach(function (btn) {
            btn.addEventListener("click", function () {
                var key = btn.getAttribute("data-sort");
                // 分数第一次点从高到低；作品名第一次点从 A 到 Z；再点同一列换方向
                var first = key === "name" ? "asc" : "desc";
                var dir = board.getAttribute("data-sort") === key && board.getAttribute("data-dir") === first ? (first === "asc" ? "desc" : "asc") : first;
                sortBy(btn, key, dir);
            });
        });

        // 「不计调控分值」：总评换成 data-base（构建时算好的纯加权分），并按总评重排（原本按总评排着就沿用方向）
        var panel = board.closest(".am-panel");
        var toggle = panel && panel.querySelector('.am-toggle[data-toggle="no-adjust"]');
        if (toggle) {
            rows.forEach(function (li) {
                var t = li.getAttribute("data-total");
                if (t == null) return;
                li.setAttribute("data-full", t);
                li._fullText = li.querySelector(".am-c-total b").textContent;   // 恢复时用原文：四位小数再取两位会和构建时差 0.01
            });
            toggle.addEventListener("click", function () {
                var off = toggle.getAttribute("aria-pressed") !== "true";
                toggle.setAttribute("aria-pressed", off ? "true" : "false");
                panel.classList.toggle("is-no-adjust", off);
                rows.forEach(function (li) {
                    var v = li.getAttribute(off ? "data-base" : "data-full");
                    if (v == null) return;
                    li.setAttribute("data-total", v);
                    var cell = li.querySelector(".am-c-total");
                    var n = parseFloat(v);
                    cell.querySelector("b").textContent = off ? n.toFixed(2) : li._fullText;
                    cell.classList.toggle("is-high", n >= 9);
                    cell.classList.toggle("is-low", +n.toFixed(2) < 6);   // 按显示的两位小数判断，显示 6.00 的不算
                });
                var totalBtn = heads.filter(function (h) { return h.getAttribute("data-sort") === "total"; })[0];
                var dir = board.getAttribute("data-sort") === "total" ? board.getAttribute("data-dir") : "desc";
                if (totalBtn) sortBy(totalBtn, "total", dir);
            });
        }
    });

    /* ---------- 实时刷新 ---------- */
    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    }
    function extLink(href, className) {
        var a = el("a", className);
        a.href = href;
        a.target = "_blank";
        a.rel = "noopener";
        return a;
    }
    function remoteImg(src, w, h) {
        var img = el("img");
        img.src = src || "";
        img.alt = "";
        img.width = w;
        img.height = h;
        img.loading = "lazy";
        img.decoding = "async";
        img.referrerPolicy = "no-referrer";
        return img;
    }

    // 「更新于」换成相对说法（与首页 TO DO 一致）：今天 / 昨天 / x 天前，超过 60 天写日期
    function noteText(time) {
        var t = new Date(time);
        if (isNaN(t)) return "";
        function dayNo(d) { return Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 864e5); }
        var n = dayNo(new Date()) - dayNo(t);
        if (n < 0 || n > 60) {
            var pad = function (x) { return (x < 10 ? "0" : "") + x; };
            return "更新于 " + t.getFullYear() + "-" + pad(t.getMonth() + 1) + "-" + pad(t.getDate());
        }
        return "更新于 " + (n === 0 ? "今天" : n === 1 ? "昨天" : n + " 天前");
    }
    var timeNote = document.querySelector(".am-music .am-time");
    function setNote(time) {
        if (!timeNote) return;
        timeNote.setAttribute("data-time", time);
        timeNote.title = String(time).slice(0, 10);
        timeNote.textContent = noteText(time) || timeNote.textContent;
    }
    if (timeNote) setNote(timeNote.getAttribute("data-time"));

    // 换内容时整组重新走一遍进场
    function replay(group) {
        if (reduce) return;
        group.classList.remove("is-in");
        group.classList.add("am-wait");
        requestAnimationFrame(function () { requestAnimationFrame(function () { reveal(group); }); });
    }

    function renderDoing(list, items) {
        var frag = document.createDocumentFragment();
        items.forEach(function (c, i) {
            var subject = c.subject || {};
            var images = subject.images || {};
            var eps = subject.eps || 0, ep = c.ep_status || 0;
            var li = el("li", "am-item");
            li.style.setProperty("--i", i);
            var a = extLink("https://bgm.tv/subject/" + c.subject_id, "am-tile am-poster");
            var cover = el("span", "am-cover");
            cover.appendChild(remoteImg(images.common || images.medium || images.small, 200, 280));
            a.appendChild(cover);
            a.appendChild(el("span", "am-name", subject.name_cn || subject.name || ""));
            var meta = el("span", "am-meta");
            meta.appendChild(el("span", "am-ep", ep + " / " + (eps || "?")));
            a.appendChild(meta);
            var bar = el("span", "am-bar");
            bar.style.setProperty("--p", eps ? Math.min(1, ep / eps).toFixed(3) : 0);
            a.appendChild(bar);
            li.appendChild(a);
            frag.appendChild(li);
        });
        if (!items.length) frag.appendChild(el("li", "am-empty", "暂时没有在看的"));
        list.innerHTML = "";
        list.appendChild(frag);
        var count = list.parentNode.querySelector(".am-heading small");
        if (count) count.textContent = items.length ? items.length + " 部" : "";
    }

    function signature(list) {
        return [].map.call(list.querySelectorAll(".am-tile"), function (a) {
            var ep = a.querySelector(".am-ep");
            return a.href + "|" + (ep ? ep.textContent : "");
        }).join(",");
    }

    function loadBangumi() {
        var group = document.querySelector(".am-anime");
        var list = group && group.querySelector(".am-doing");
        var user = group && group.getAttribute("data-bgm-user");
        if (!list || !user || !window.fetch) return;
        fetch("https://api.bgm.tv/v0/users/" + encodeURIComponent(user) + "/collections?type=3&subject_type=2&limit=30").then(function (res) {
            if (!res.ok) throw new Error("HTTP " + res.status);
            return res.json();
        }).then(function (json) {
            var items = (json && json.data) || [];
            items.sort(function (a, b) { return Date.parse(b.updated_at) - Date.parse(a.updated_at); });
            var before = signature(list);
            var probe = el("ul");
            renderDoing(probe, items);
            if (signature(probe) === before) return;        // 没变就不动，免得重放进场
            renderDoing(list, items);
            if (group.classList.contains("is-in")) replay(group);
        }).catch(function () {});
    }

    function renderTracks(list, songs) {
        var top = Math.max.apply(null, songs.map(function (s) { return s.plays || 0; }).concat(0));
        var frag = document.createDocumentFragment();
        songs.forEach(function (s, i) {
            var heat = top > 0 ? (s.plays || 0) / top : (s.score || 0) / 100;
            var li = el("li", "am-item");
            li.style.setProperty("--i", i);
            var a = extLink(s.url, "am-tile am-row");
            var bar = el("span", "am-heat");
            bar.style.setProperty("--p", Math.max(0.04, Math.min(1, heat)).toFixed(3));
            bar.setAttribute("aria-hidden", "true");
            a.appendChild(bar);
            a.appendChild(el("span", "am-rank", String(i + 1)));
            var disc = el("span", "am-disc");
            if (s.cover) disc.appendChild(remoteImg(s.cover, 40, 40));
            a.appendChild(disc);
            var track = el("span", "am-track");
            track.appendChild(el("span", "am-name", s.name));
            track.appendChild(el("span", "am-meta", s.artists));
            a.appendChild(track);
            if (top > 0) {                                  // 相对热度只画条形，有真实播放次数才写数字
                var plays = el("span", "am-plays");
                plays.title = "播放次数";
                plays.appendChild(el("b", null, String(s.plays)));
                plays.appendChild(document.createTextNode("次"));
                a.appendChild(plays);
            }
            li.appendChild(a);
            frag.appendChild(li);
        });
        if (!songs.length) frag.appendChild(el("li", "am-empty", "暂无数据"));
        list.innerHTML = "";
        list.appendChild(frag);
    }

    function loadMusic() {
        var group = document.querySelector(".am-music");
        if (!group || !window.fetch) return;
        fetch("/todo.json", { cache: "no-cache" }).then(function (res) {
            if (!res.ok) throw new Error("HTTP " + res.status);
            return res.json();
        }).then(function (json) {
            var changed = false;
            [["week", json && json.netease], ["all", json && json.neteaseAll]].forEach(function (pair) {
                var data = pair[1];
                var list = group.querySelector('.am-col[data-kind="' + pair[0] + '"] .am-tracks');
                if (!list || !data || !Array.isArray(data.songs) || !data.fetchedAt) return;
                var have = Date.parse(list.getAttribute("data-time") || "") || 0;
                if (!(Date.parse(data.fetchedAt) > have)) return;
                renderTracks(list, data.songs);
                list.setAttribute("data-time", data.fetchedAt);
                if (pair[0] === "week") setNote(data.fetchedAt);
                changed = true;
            });
            if (changed && group.classList.contains("is-in")) replay(group);
        }).catch(function () {});
    }

    // 预渲染期间不请求（页面可能根本不会被打开），激活后空闲时再刷新
    function start() {
        var go = function () { loadBangumi(); loadMusic(); };
        if ("requestIdleCallback" in window) requestIdleCallback(go, { timeout: 3000 });
        else setTimeout(go, 1200);
    }
    if (document.prerendering) document.addEventListener("prerenderingchange", start, { once: true });
    else start();
})();
