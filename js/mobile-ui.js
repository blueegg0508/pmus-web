/**
 * mobile-ui.js — 시뮬레이터 모바일 재배치 레이어 (눈썹 · 입술 공용)
 * =========================================================================
 * 데스크톱용 3열 레이아웃을 폰에서 쓸 수 있게 다시 구성한다.
 *
 * 핵심 원칙: **컨트롤을 새로 만들지 않는다.**
 * 기존 DOM 요소를 appendChild 로 "이동"만 시키므로 id·이벤트 핸들러가
 * 그대로 살아 있고, brow-canvas.js / lip-canvas.js 의 조절 로직은
 * 한 줄도 건드리지 않는다.
 *
 * 눈썹과 입술은 컨트롤 구성만 다르고 껍데기(상단바 → 무대 → 바텀시트)는
 * 완전히 같다. 아래 KIND 로 갈라지는 부분만 다르게 두고 나머지는 공유한다.
 *
 * 이 스크립트는 캔버스 JS 가 모두 실행된 뒤(끝부분)에서 호출되어야 한다.
 * =========================================================================
 */

(function () {
    "use strict";

    // 폰, 그리고 손가락으로 쓰는 태블릿(아이패드를 가로로 눕힌 경우 포함).
    // 마우스로 쓰는 PC 는 예전 3열 화면 그대로 둔다.
    // 직원용(pmus.io/app — 판매 · 교육)은 PC 에서 열어도 태블릿 화면을 쓴다.
    // PC 창은 가로라 아래 layoutLand() 가 '왼쪽 사진 · 오른쪽 조절' 로 놓는다 (2026-10-15).
    var FORCE = false;
    try { FORCE = window.parent && window.parent !== window && window.parent.PMUS_EDITION === "staff"; } catch (e) { /* 다른 출처 */ }
    if (FORCE) document.documentElement.classList.add("mui-force");
    if (!FORCE && !window.matchMedia("(max-width: 820px), (pointer: coarse) and (max-width: 1400px)").matches) return;
    if (document.querySelector(".mui-shell")) return;               // 중복 실행 방지

    var KIND = document.getElementById("dragCanvas") ? "brow"
             : document.getElementById("lipCanvas") ? "lip"
             : null;
    if (!KIND) return;
    var isBrow = (KIND === "brow");

    /** 앱 셸이 알려준 편집 방식. 퀵이면 조절바 몇 개만 크게 보여준다. */
    var uiMode = (window.CFG && window.CFG.ui_mode === "manual") ? "manual" : "quick";

    var $ = function (id) { return document.getElementById(id); };

    // ── 0. 저장(다운로드) 가로채기 ──────────────────────────────────────
    // 안드로이드 WebView 에는 다운로드 매니저가 붙어 있지 않아 <a download> 을
    // 눌러도 조용히 아무 일도 일어나지 않는다. 캔버스 JS 는 결과 저장을 전부
    // link.click() 으로 하므로, 프로토타입을 한 번만 갈아끼우면 모든 저장
    // 경로(결과 저장 · 히스토리 카드 · 미리보기 창)를 한꺼번에 잡을 수 있다.
    // 잡은 데이터는 앱 셸로 넘겨 네이티브 플러그인이 사진첩에 넣는다.
    (function () {
        var origClick = HTMLAnchorElement.prototype.click;

        function asDataUrl(href) {
            if (href.slice(0, 5) === "data:") return Promise.resolve(href);
            return fetch(href).then(function (r) { return r.blob(); }).then(function (b) {
                return new Promise(function (ok, fail) {
                    var fr = new FileReader();
                    fr.onload = function () { ok(fr.result); };
                    fr.onerror = fail;
                    fr.readAsDataURL(b);
                });
            });
        }

        HTMLAnchorElement.prototype.click = function () {
            var self = this;
            var name = self.getAttribute("download");
            var href = self.href || "";
            if (!name || !/^(data:|blob:)/.test(href)) {
                return origClick.apply(self, arguments);   // 평범한 링크는 그대로
            }
            asDataUrl(href).then(function (dataUrl) {
                window.parent.postMessage(
                    { type: "mui:save", filename: name, dataUrl: dataUrl }, "*");
            })["catch"](function () {
                origClick.call(self);                      // 못 읽으면 원래 방식으로
            });
        };
    })();

    /** 요소를 감싸는 조절 행(.ctrl-row)을 찾는다. 없으면 요소 자신. */
    function rowOf(id) {
        var el = $(id);
        if (!el) return null;
        return el.closest(".ctrl-row") || el;
    }

    /** id 요소부터 위로 올라가 parentSel 의 직계 자식이 되는 조상을 찾는다. */
    function blockOf(id, parentSel) {
        var el = $(id);
        if (!el) return null;
        var parent = document.querySelector(parentSel);
        if (!parent) return el;
        while (el && el.parentElement && el.parentElement !== parent) {
            el = el.parentElement;
        }
        return el && el.parentElement === parent ? el : $(id);
    }

    /** 입술 쪽 아코디언 카드: 헤더는 CSS 로 감추고 본문만 펼쳐 둔다. */
    function openCard(id) {
        var card = $(id);
        if (card) card.classList.add("open");
        return card;
    }

    function move(target, node) {
        if (node && target && node !== target && !target.contains(node)) {
            target.appendChild(node);
        }
    }

    function el(tag, cls, html) {
        var n = document.createElement(tag);
        if (cls) n.className = cls;
        if (html != null) n.innerHTML = html;
        return n;
    }

    /** 버튼 문구를 한글로 바꾼다. text 가 null 이면 원본 문구를 그대로 둔다
     *  (캔버스 JS 가 눌릴 때마다 스스로 문구를 갱신하는 버튼들이 있다). */
    function pick(id, text) {
        var b = $(id);
        if (b && text != null) b.textContent = text;
        return b;
    }

    // ── 1. 껍데기 만들기 ────────────────────────────────────────────────
    var shell = el("div", "mui-shell");

    // 최상단 가로 전체 버튼 — 사진·디자인을 바꾸러 앱 셸로 돌아간다
    var btnSettings = el("button", "mui-settings",
        isBrow ? "사진 · 디자인 변경" : "사진 · 부위 변경");
    btnSettings.addEventListener("click", function () {
        try { window.parent.postMessage({ type: "mui:settings" }, "*"); } catch (e) {}
    });

    // 그 아래 줄: [시술 전 | 예상 디자인 | …] + 되돌리기·초기화
    var topbar = el("div", "mui-topbar");
    var seg = el("div", "mui-seg");
    var actions = el("div", "mui-actions");
    topbar.appendChild(seg); topbar.appendChild(actions);

    var chips = el("div", "mui-chips");

    var stage = el("div", "mui-stage");
    var hint = el("div", "mui-hint", isBrow
        ? "한 손가락: 눈썹 이동 · 두 손가락: 사진 이동/확대"
        : "한 손가락: 입술 이동 · 두 손가락: 사진 이동/확대");

    var sheet = el("div", "mui-sheet");
    sheet.setAttribute("data-snap", "half");
    var handle = el("div", "mui-handle");

    // 퀵 ↔ 메뉴얼. 편집 중에도 언제든 오갈 수 있어야 해서 시트 맨 위에 둔다.
    var modeBar = el("div", "mui-modebar");
    var mbQuick = el("button", null, "⚡ 퀵");
    var mbManual = el("button", null, "🎚️ 메뉴얼");
    // 즐겨찾기 — 메뉴얼의 조절바 가운데 ☆ 로 담은 것만 모아 본다 (2026-11-20 원장님)
    var mbFav = el("button", null, "⭐ 즐겨찾기");
    mbQuick.type = mbManual.type = mbFav.type = "button";
    modeBar.appendChild(mbQuick); modeBar.appendChild(mbManual); modeBar.appendChild(mbFav);

    var tabs = el("div", "mui-tabs");
    var panes = el("div", "mui-panes");
    // 퀵 패널도 .mui-panes 로 두어 조절바·± 버튼 모양 규칙을 그대로 물려받는다
    var quick = el("div", "mui-panes mui-quick");
    var favPane = el("div", "mui-panes mui-favpane");
    // 눈썹을 [왼쪽]/[오른쪽] 으로 골랐을 때 조절바가 그쪽만 바꾼다는 안내 (brow-canvas.js 가 bl:side 를 보낸다)
    var sideNote = el("div", "mui-sidenote");
    sideNote.hidden = true;
    window.addEventListener("bl:side", function (e) {
        var side = e.detail;
        if (side === "left" || side === "right") {
            sideNote.innerHTML = (side === "left" ? "👈 <b>왼쪽 눈썹만</b>" : "<b>오른쪽 눈썹만</b> 👉") +
                " 조절 중 · 두 눈썹을 같이 바꾸려면 <b>[함께]</b>";
            sideNote.className = "mui-sidenote is-" + side;
            sideNote.hidden = false;
        } else {
            sideNote.hidden = true;
        }
    });
    sheet.appendChild(handle); sheet.appendChild(modeBar); sheet.appendChild(sideNote);
    sheet.appendChild(tabs); sheet.appendChild(panes); sheet.appendChild(quick); sheet.appendChild(favPane);

    // ── 오른쪽 스크롤 막대 (2026-11-10) ─────────────────────────────────
    // 점선 레일을 스크롤 자리로 알아보지 못하고 조절바 위를 밀어 내리다 값이 틀어졌다.
    // 윈도우 스크롤 막대처럼 화살표 · 길 · 손잡이를 보여 주고 셋 다 쓸 수 있게 한다.
    // 2026-11-14 원장님: 예전 점선 레일로 되돌린다. 막대는 나중에 다시 쓸 수 있게 그대로 둔다 —
    // 아래 값을 "bar" 로 바꾸면 Build 160~163 의 스크롤 막대(화살표 · 길 · 손잡이)가 돌아온다.
    var SCROLL_STYLE = "rail";      // "rail" = 점선 레일 (예전) · "bar" = 스크롤 막대
    document.documentElement.classList.toggle("mui-rail", SCROLL_STYLE === "rail");
    var sbar = el("div", "mui-sbar");
    var sbUp = el("button", "mui-sbar-btn", '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3 9l4-4 4 4"/></svg>');
    var sbDown = el("button", "mui-sbar-btn", '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3 5l4 4 4-4"/></svg>');
    var sbTrack = el("div", "mui-sbar-track");
    var sbThumb = el("div", "mui-sbar-thumb");
    sbUp.type = sbDown.type = "button";
    sbUp.setAttribute("aria-label", "위로"); sbDown.setAttribute("aria-label", "아래로");
    sbTrack.appendChild(sbThumb);
    sbar.appendChild(sbUp); sbar.appendChild(sbTrack); sbar.appendChild(sbDown);
    sbar.hidden = true;
    sheet.appendChild(sbar);
    (function () {
        var raf = 0, thumbH = 0;
        function pane() { return sheet.classList.contains("is-quick") ? quick : sheet.classList.contains("is-fav") ? favPane : panes; }
        var seen = {};
        function put(node, prop, v) {
            var k = (node === sbar ? "b" : "t") + prop;
            if (seen[k] !== v) { seen[k] = v; node.style[prop] = v; }
        }
        function sync() {
            raf = 0;
            var p = pane();
            var over = p.scrollHeight - p.clientHeight;
            // 접어 둔 시트 · 넘치지 않는 내용 · 조절바가 없는 저장 탭에서는 감춘다
            // 메뉴얼은 탭 줄이 자리를 차지해 조절 칸이 낮다 (실제 폰에서 120px 남짓) — 160 은 130px 밑이면
            // 막대를 감춰서 메뉴얼에서 아예 안 보였다 (2026-11-11 현장). 낮은 칸에서는 화살표를 빼고 길 · 손잡이만.
            // 저장 탭에도 같은 막대를 둔다 — 161 까지는 거기만 브라우저 기본 막대가 보였다 (2026-11-11 현장)
            var show = SCROLL_STYLE === "bar" && p.offsetParent !== null && over > 4 && p.clientHeight > 84;
            if (sbar.hidden === show) sbar.hidden = !show;
            if (!show) return;
            var compact = p.clientHeight < 170;
            if (sbar.classList.contains("is-compact") !== compact) sbar.classList.toggle("is-compact", compact);
            // 같은 값은 다시 쓰지 않는다 — 쓰면 아래 MutationObserver 가 또 불러 끝없이 돈다
            put(sbar, "top", p.offsetTop + "px");
            put(sbar, "height", p.clientHeight + "px");
            var th = sbTrack.clientHeight;
            thumbH = Math.min(th, Math.max(Math.min(44, Math.round(th * 0.5)), Math.round(th * p.clientHeight / p.scrollHeight)));
            put(sbThumb, "height", thumbH + "px");
            put(sbThumb, "transform", "translateY(" + Math.round((th - thumbH) * (p.scrollTop / over)) + "px)");
            var up = p.scrollTop <= 0, dn = p.scrollTop >= over - 1;
            if (sbUp.disabled !== up) sbUp.disabled = up;
            if (sbDown.disabled !== dn) sbDown.disabled = dn;
        }
        function later() { if (!raf) raf = requestAnimationFrame(sync); }
        panes.addEventListener("scroll", later, { passive: true });
        favPane.addEventListener("scroll", later, { passive: true });
        quick.addEventListener("scroll", later, { passive: true });
        window.addEventListener("resize", later);
        sheet.addEventListener("transitionend", later);
        // 탭을 바꾸거나 접힌 칸을 펴면 내용 길이가 달라진다
        new MutationObserver(later).observe(sheet, {
            subtree: true, childList: true, attributes: true,
            attributeFilter: ["class", "style", "hidden", "data-snap", "open"],
        });
        if (window.ResizeObserver) new ResizeObserver(later).observe(sheet);

        // 손잡이 끌기
        var drag = null;
        sbThumb.addEventListener("pointerdown", function (e) {
            e.preventDefault(); e.stopPropagation();
            var p = pane();
            drag = { id: e.pointerId, y: e.clientY, top: p.scrollTop, p: p };
            try { sbThumb.setPointerCapture(e.pointerId); } catch (x) {}
            sbThumb.classList.add("is-drag");
        });
        sbThumb.addEventListener("pointermove", function (e) {
            if (!drag || e.pointerId !== drag.id) return;
            var room = sbTrack.clientHeight - thumbH;
            if (room <= 0) return;
            var over = drag.p.scrollHeight - drag.p.clientHeight;
            drag.p.scrollTop = drag.top + (e.clientY - drag.y) * over / room;
        });
        function endDrag(e) {
            if (!drag || (e && e.pointerId !== drag.id)) return;
            drag = null;
            sbThumb.classList.remove("is-drag");
        }
        sbThumb.addEventListener("pointerup", endDrag);
        sbThumb.addEventListener("pointercancel", endDrag);

        // 길을 누르면 그쪽으로 한 쪽씩
        sbTrack.addEventListener("pointerdown", function (e) {
            if (e.target === sbThumb) return;
            e.preventDefault(); e.stopPropagation();
            var p = pane();
            var r = sbThumb.getBoundingClientRect();
            p.scrollBy({ top: (e.clientY < r.top ? -1 : 1) * p.clientHeight * 0.85, behavior: "smooth" });
        });

        // 화살표 — 누르면 조금, 누르고 있으면 계속
        function hold(btn, dir) {
            var t1 = 0, t2 = 0;
            function stop() { clearTimeout(t1); clearInterval(t2); t1 = t2 = 0; }
            btn.addEventListener("pointerdown", function (e) {
                e.preventDefault(); e.stopPropagation();
                stop();
                var p = pane();
                p.scrollBy({ top: dir * 72, behavior: "smooth" });
                t1 = setTimeout(function () {
                    t2 = setInterval(function () { p.scrollTop += dir * 14; }, 16);
                }, 350);
            });
            ["pointerup", "pointercancel", "pointerleave"].forEach(function (n) { btn.addEventListener(n, stop); });
        }
        hold(sbUp, -1); hold(sbDown, 1);
        sbar.addEventListener("pointerdown", function (e) { e.stopPropagation(); });
        later();
    })();

    shell.appendChild(btnSettings);
    shell.appendChild(topbar);
    shell.appendChild(chips);
    shell.appendChild(stage);
    shell.appendChild(hint);
    shell.appendChild(sheet);
    document.body.appendChild(shell);
    document.documentElement.classList.add("mui-on");

    /* 넓은 화면(아이패드): [사진·디자인 변경] 을 맨 위 가로 전체 줄에서 빼어
     * 보기 전환 줄 왼쪽에 둔다. 맨 위 줄은 아이패드 상태표시줄(시간·배터리)에
     * 가려 누르기 어려웠다. 보기 전환은 가운데, 되돌리기·초기화는 오른쪽.
     * 상태표시줄 높이는 바깥 문서에서 잰다 — 이 iframe 안에서는 env() 가 0 이다.
     * 폰은 예전 배치 그대로 둔다. */
    function topInset() {
        try {
            var d = window.parent.document;
            var probe = d.createElement("div");
            probe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;top:0;left:0;padding-top:env(safe-area-inset-top);";
            d.body.appendChild(probe);
            var v = parseFloat(window.parent.getComputedStyle(probe).paddingTop) || 0;
            probe.remove();
            return Math.round(v);
        } catch (e) { return 0; }
    }
    function layoutWide() {
        var wide = window.innerWidth >= 600;
        var root = document.documentElement;
        if (wide) {
            if (btnSettings.parentNode !== topbar) topbar.insertBefore(btnSettings, seg);
            root.classList.add("mui-wide");
            // 아이패드 OS 는 상태표시줄 아래로 그보다 더 넓게 흐림 띠를 깐다.
            // 상태표시줄 높이만큼만 내리면 버튼이 그 띠에 걸려 흐릿하게 보였다 (2026-10-07).
            // 상태표시줄이 겹칠 때(홈 화면 웹앱)만 24px 더 내린다.
            // (44px 은 너무 내려왔다 — 2026-10-07 원장님 아이패드 화면으로 맞춤)
            var ins = topInset();
            root.style.setProperty("--top-inset", (ins ? ins + 24 : 0) + "px");
        } else {
            if (btnSettings.parentNode !== shell) shell.insertBefore(btnSettings, topbar);
            root.classList.remove("mui-wide");
            root.style.removeProperty("--top-inset");
        }
    }
    layoutWide();
    window.addEventListener("resize", layoutWide);

    /* 가로 화면(태블릿을 눕혔을 때): 왼쪽 사진, 오른쪽 퀵·메뉴얼 패널.
     * 시트를 아래에서 끌어올리는 대신 오른쪽에 붙박아 둔다. */
    // 폰도 눕히면 태블릿처럼 (2026-11-24 원장님: "핸드폰 가로모드도 태블릿과 같이 — 아이폰 · 안드로이드 모두")
    // 예전에는 900px 이상만 — 아이폰(844 · 852) · 갤럭시(780 안팎)를 눕히면 세로 화면 그대로 납작하게 나왔다.
    function isLand() { return window.innerWidth > window.innerHeight && window.innerWidth >= 560; }
    /** 눕힌 폰 — 높이가 낮아 위쪽 줄 · 글자를 줄인다 */
    function isLandPhone() { return isLand() && window.innerHeight <= 500; }
    function layoutLand() {
        document.documentElement.classList.toggle("mui-land", isLand());
        document.documentElement.classList.toggle("mui-land-phone", isLandPhone());
    }
    layoutLand();
    window.addEventListener("resize", layoutLand);

    /** 기법 A ↔ B 비교: 고정한 A ({canvas, tech}) · 지금 보기 · 보기 바꾸기 */
    var abA = null, viewNow = "after", abSetView = null;

    // ── 2. 사진 무대 + 보기 전환 ────────────────────────────────────────
    var canvas = isBrow ? $("dragCanvas") : $("lipCanvas");

    if (isBrow) {
        // 눈썹: 시술 전 사진 위에 결과 캔버스를 정확히 포개 둔다.
        // 사진이 상자 크기를 잡고 캔버스가 그 위를 덮는 구조라, '비교' 에서
        // 캔버스만 반쪽으로 잘라내면 좌우 분할이 그대로 만들어진다.
        var beforeImg = document.querySelector(".customer-photo");
        // '시술 전' 은 언제나 편집하지 않은 맨얼굴이어야 한다. 캔버스 배경은
        // 입술 작업이 얹힌 사진일 수 있어서 그걸 쓰면 비교가 되지 않는다.
        if (beforeImg && window.CFG && window.CFG.orig_b64) {
            beforeImg.src = window.CFG.orig_b64;
        }
        var shot = el("div", "mui-shot");
        move(shot, beforeImg);
        // '시술 전' 은 사진을 그대로 띄우지 않고 결과 캔버스와 똑같은 크기·
        // 확대·이동으로 다시 그린다. 두 손가락으로 사진을 키운 뒤 비교하면
        // 한쪽만 커져 보이던 문제(아이패드)를 막는다.
        var beforeCv = document.createElement("canvas");
        beforeCv.className = "mui-before";
        shot.appendChild(beforeCv);
        move(shot, canvas);
        stage.appendChild(shot);

        function drawBefore() {
            if (!canvas || !beforeImg) return;
            if (!shot.classList.contains("is-before") && !shot.classList.contains("is-compare")) return;
            if (!beforeImg.complete || !beforeImg.naturalWidth) return;
            var w = canvas.width, h = canvas.height;
            if (!w || !h) return;
            if (beforeCv.width !== w) beforeCv.width = w;
            if (beforeCv.height !== h) beforeCv.height = h;
            var v = (typeof window.__blView === "function") ? window.__blView() : { zoom: 100, panX: 0, panY: 0 };
            var z = v.zoom / 100;
            var bctx = beforeCv.getContext("2d");
            bctx.setTransform(1, 0, 0, 1, 0, 0);
            bctx.clearRect(0, 0, w, h);
            bctx.translate(w / 2 + v.panX, h / 2 + v.panY);
            bctx.scale(z, z);
            bctx.translate(-w / 2, -h / 2);
            // 기법 A ↔ B 비교면 왼쪽은 고정해 둔 A
            bctx.drawImage(shot.classList.contains("is-ab") && abA && abA.canvas ? abA.canvas : beforeImg, 0, 0, w, h);
        }
        window.__blAfterDraw = drawBefore;
        if (beforeImg) beforeImg.addEventListener("load", drawBefore);

        // 비교용 가운데 선. 좌우로 끌면 경계가 움직여 사진 전체를
        // 시술 전으로도, 예상 디자인으로도 볼 수 있다.
        var divider = el("div", "mui-split");
        shot.appendChild(divider);

        var splitRatio = 0.5;

        /** 선과 잘라내는 자리를 사진 상자에 맞춰 놓는다.
         *  사진은 무대 가운데에 놓이므로 무대 기준으로 재면 어긋난다. */
        function layoutSplit() {
            if (!shot.classList.contains("is-compare")) return;
            if (!canvas) return;
            var cr = canvas.getBoundingClientRect();
            var sr = shot.getBoundingClientRect();
            if (!cr.width || !cr.height) return;
            canvas.style.setProperty("--split", (splitRatio * 100) + "%");
            divider.style.left = (cr.left - sr.left + splitRatio * cr.width) + "px";
            // 사진이 무대보다 길면 아래가 시트에 가린다. 선과 손잡이는 보이는 부분에만 둔다
            // (손잡이를 보이는 높이의 아래쪽 20% 에 두므로).
            var top = Math.max(cr.top, sr.top), bottom = Math.min(cr.bottom, sr.bottom);
            if (bottom <= top) { top = cr.top; bottom = cr.bottom; }
            divider.style.top = (top - sr.top) + "px";
            divider.style.height = (bottom - top) + "px";
        }

        /** 손가락 위치를 사진 안에서의 비율로 바꾼다 */
        function ratioAt(clientX) {
            var cr = canvas.getBoundingClientRect();
            if (!cr.width) return splitRatio;
            return Math.min(1, Math.max(0, (clientX - cr.left) / cr.width));
        }

        var splitting = false;
        shot.addEventListener("pointerdown", function (e) {
            if (!shot.classList.contains("is-compare")) return;
            splitting = true;
            splitRatio = ratioAt(e.clientX);
            layoutSplit();
            try { shot.setPointerCapture(e.pointerId); } catch (err) {}
            e.preventDefault();
        });
        shot.addEventListener("pointermove", function (e) {
            if (!splitting) return;
            splitRatio = ratioAt(e.clientX);
            layoutSplit();
            e.preventDefault();
        });
        ["pointerup", "pointercancel"].forEach(function (t) {
            shot.addEventListener(t, function (e) {
                if (!splitting) return;
                splitting = false;
                try { shot.releasePointerCapture(e.pointerId); } catch (err) {}
            });
        });

        // 사진 크기가 바뀌면(시트 여닫기·화면 회전) 선 자리도 다시 잡는다
        if (typeof ResizeObserver === "function") {
            new ResizeObserver(layoutSplit).observe(shot);
        }
        window.addEventListener("resize", layoutSplit);

        var segBefore = el("button", null, "시술 전");
        var segAfter = el("button", "is-active", "예상 디자인");
        var segComp = el("button", null, "비교");
        var segAB = el("button", "mui-seg-ab", "A↔B");
        seg.appendChild(segBefore); seg.appendChild(segAfter); seg.appendChild(segComp); seg.appendChild(segAB);

        var hintDefault = hint.textContent;

        function setView(which) {
            [segBefore, segAfter, segComp, segAB].forEach(function (b) { b.classList.remove("is-active"); });
            shot.classList.remove("is-before", "is-compare", "is-ab");
            if (which === "before") { segBefore.classList.add("is-active"); shot.classList.add("is-before"); }
            else if (which === "compare") { segComp.classList.add("is-active"); shot.classList.add("is-compare"); }
            else if (which === "ab") { segAB.classList.add("is-active"); shot.classList.add("is-compare", "is-ab"); }
            else segAfter.classList.add("is-active");
            viewNow = which;
            drawBefore();
            updateTags();

            if (which === "ab") {
                showAbHint();
                requestAnimationFrame(layoutSplit);
            } else if (which === "compare") {
                hint.textContent = "가운데 선을 좌우로 끌어 비교하세요";
                hint.style.display = "";
                // 레이아웃이 잡힌 뒤에 재야 사진 크기가 제대로 나온다
                requestAnimationFrame(layoutSplit);
            } else {
                hint.textContent = hintDefault;
                hint.style.display = which === "before" ? "none" : "";
            }
        }
        segBefore.addEventListener("click", function () { setView("before"); });
        segAfter.addEventListener("click", function () { setView("after"); });
        segComp.addEventListener("click", function () { setView("compare"); });
        segAB.addEventListener("click", function () {
            if (!abA) { fixA(); return; }          // 처음 누르면 지금 것을 A 로 고정
            setView("ab");
        });
        abSetView = setView;
    } else {
        // 입술: 캔버스 하나가 before/after/split 을 직접 그린다.
        // 원본 뷰 버튼을 그대로 옮겨오므로 전환 로직은 건드릴 필요가 없다.
        move(stage, canvas);
        if (canvas) canvas.classList.add("is-shown");

        [["btnViewBefore", "시술 전"],
         ["btnViewAfter", "예상 디자인"],
         ["btnViewSplit", "비교"]].forEach(function (p) {
            move(seg, pick(p[0], p[1]));
        });

        // 시술 전 화면에서는 조작 안내를 감춘다.
        // (원본 핸들러가 먼저 등록돼 있어 active 는 이미 갱신된 뒤에 읽힌다)
        var syncHint = function () {
            var before = $("btnViewBefore");
            hint.style.display = (before && before.classList.contains("active")) ? "none" : "";
        };
        ["btnViewBefore", "btnViewAfter", "btnViewSplit"].forEach(function (id) {
            var b = $(id);
            if (b) b.addEventListener("click", syncHint);
        });
        syncHint();

        var segABl = el("button", "mui-seg-ab", "A↔B");
        segABl.type = "button";
        seg.appendChild(segABl);
        var lipHintDefault = hint.textContent;
        // 입술 캔버스가 보기 모드를 바꿀 때마다 알려 준다 (단추 상태 · 이름표 · 안내)
        window.__blViewChanged = function (mode) {
            viewNow = mode === "split" ? "compare" : mode;
            segABl.classList.toggle("active", mode === "ab");
            if (mode === "ab") showAbHint();
            else { hint.textContent = lipHintDefault; syncHint(); }
            updateTags();
        };
        segABl.addEventListener("click", function () {
            if (!abA) { fixA(); return; }
            if (typeof window.__blSetView === "function") window.__blSetView("ab");
        });
        abSetView = function (m) { if (typeof window.__blSetView === "function") window.__blSetView(m === "compare" ? "split" : m); };
    }

    // ── 2-1. 기법 A ↔ B 비교 (2026-10-30 원장님) ─────────────────────────
    // '시술 전 ↔ 후' 비교는 그대로 두고, 디자인 · 기법 둘을 한 얼굴에서 반반 비교한다.
    //   [A↔B] 를 처음 누르면 지금 디자인을 A 로 고정 → 디자인 · 색을 바꾼 뒤 다시 누르면 왼쪽 A, 오른쪽 지금(B).
    //   비교 화면 위에는 양쪽 기법 이름표가 붙는다 (시술 전 ↔ 후 비교에도).

    function techNow() {
        try { return typeof window.__blTech === "function" ? window.__blTech() : ""; } catch (e) { return ""; }
    }
    function fixA() {
        var c = null;
        try { c = typeof window.__blSnap === "function" ? window.__blSnap() : null; } catch (e) { c = null; }
        if (!c) { alert("지금 화면을 A 로 고정하지 못했습니다."); return; }
        abA = { canvas: c, tech: techNow() };
        if (typeof window.__blSetA === "function") window.__blSetA(c);
        flashHint("📌 지금 디자인(" + abA.tech + ")을 A 로 고정했습니다 — 디자인 · 색을 바꾼 뒤 [A↔B] 를 누르세요");
        updateTags();
    }
    var hintTimer = null;
    function flashHint(text) {
        var prev = hint.innerHTML, prevDisp = hint.style.display;
        hint.textContent = text;
        hint.style.display = "";
        hint.classList.add("is-flash");
        clearTimeout(hintTimer);
        hintTimer = setTimeout(function () {
            hint.classList.remove("is-flash");
            if (viewNow === "ab") showAbHint();
            else { hint.innerHTML = prev; hint.style.display = prevDisp; }
        }, 4200);
    }
    function showAbHint() {
        hint.style.display = "";
        hint.innerHTML = "";
        hint.appendChild(document.createTextNode("A ↔ B — 가운데 선을 끌어 비교 "));
        var re = el("button", "mui-abbtn", "📌 지금 것을 A로");
        re.type = "button";
        re.addEventListener("click", function (e) { e.stopPropagation(); fixA(); });
        var sv = el("button", "mui-abbtn", "💾 A·B 저장");
        sv.type = "button";
        sv.addEventListener("click", function (e) { e.stopPropagation(); saveAB(); });
        hint.appendChild(re); hint.appendChild(sv);
    }

    // 이름표 — 사진 위 왼쪽 · 오른쪽
    var tagL = el("div", "mui-vtag mui-vtag-l"), tagR = el("div", "mui-vtag mui-vtag-r");
    stage.appendChild(tagL); stage.appendChild(tagR);
    function updateTags() {
        var on = viewNow === "compare" || viewNow === "ab";
        tagL.classList.toggle("is-on", on); tagR.classList.toggle("is-on", on);
        if (!on || !canvas) return;
        if (viewNow === "ab" && abA) {
            tagL.textContent = "A · " + abA.tech;
            tagR.textContent = "B · " + techNow();
        } else {
            tagL.textContent = "시술 전";
            tagR.textContent = "예상 · " + techNow();
        }
        var cr = canvas.getBoundingClientRect(), sr = stage.getBoundingClientRect();
        if (!cr.width) return;
        var top = Math.max(cr.top, sr.top) - sr.top + 8;
        tagL.style.top = tagR.style.top = top + "px";
        tagL.style.left = (Math.max(cr.left, sr.left) - sr.left + 8) + "px";
        tagR.style.left = "auto";
        tagR.style.right = (sr.right - Math.min(cr.right, sr.right) + 8) + "px";
        var half = Math.max(80, cr.width / 2 - 16);
        tagL.style.maxWidth = tagR.style.maxWidth = half + "px";
    }
    window.addEventListener("resize", updateTags);
    setInterval(function () { if (viewNow === "compare" || viewNow === "ab") updateTags(); }, 700);

    // ── 2-2. 위치 잠금 (2026-12-04 원장님) ───────────────────────────────
    // 사진을 키우거나 옮기다 손가락이 눈썹 · 입술에 닿아 자리가 틀어지는 일이 잦았다.
    // 사진 오른쪽 위 [위치 잠금] — 기본은 잠금. 잠겨 있으면 한 손가락은 사진 이동, 두 손가락은 확대만.
    // 캔버스(brow-canvas.js · lip-canvas.js)는 window.__posLock 을 본다. 조절바로 옮기는 것은 언제나 된다.
    var LOCK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
    var OPEN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>';
    var lockBtn = el("button", "mui-poslock");
    lockBtn.type = "button";
    var lockIco = document.createElement("span"); lockIco.className = "mui-poslock-ico";
    var lockTxt = document.createElement("span");
    lockBtn.appendChild(lockIco); lockBtn.appendChild(lockTxt);
    stage.appendChild(lockBtn);
    var HINT_LOCK = isBrow ? "위치 잠금 중 · 한 손가락: 사진 이동 · 두 손가락: 확대" : "위치 잠금 중 · 한 손가락: 사진 이동 · 두 손가락: 확대";
    var HINT_MOVE = isBrow ? "한 손가락: 눈썹 이동 · 두 손가락: 사진 이동/확대" : "한 손가락: 입술 이동 · 두 손가락: 사진 이동/확대";
    function applyLock(on) {
        window.__posLock = on;
        lockBtn.classList.toggle("is-on", on);
        lockBtn.setAttribute("aria-pressed", on ? "true" : "false");
        lockIco.innerHTML = on ? LOCK_SVG : OPEN_SVG;
        lockTxt.textContent = on ? "위치 잠금" : "잠금 해제";
        var txt = on ? HINT_LOCK : HINT_MOVE;
        if (isBrow) hintDefault = txt; else lipHintDefault = txt;
        if (viewNow !== "compare" && viewNow !== "ab" && !hint.classList.contains("is-flash")) hint.textContent = txt;
    }
    lockBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        applyLock(!window.__posLock);
        flashHint(window.__posLock
            ? "위치를 잠갔어요. 사진을 키우거나 옮겨도 자리가 그대로예요"
            : (isBrow ? "잠금을 풀었어요. 한 손가락으로 눈썹을 옮길 수 있어요" : "잠금을 풀었어요. 한 손가락으로 입술을 옮길 수 있어요"));
    });
    var flashT = 0;
    function flashHint(msg) {
        clearTimeout(flashT);
        hint.textContent = msg;
        hint.classList.add("is-flash");
        flashT = setTimeout(function () {
            hint.classList.remove("is-flash");
            if (viewNow === "compare") hint.textContent = "가운데 선을 좌우로 끌어 비교하세요";
            else if (viewNow === "ab") showAbHint();
            else hint.textContent = window.__posLock ? HINT_LOCK : HINT_MOVE;
        }, 2600);
    }
    // 잠긴 채 눈썹 · 입술을 짚으면 단추를 흔들어 알려 준다 (2.5초에 한 번)
    var nudgeAt = 0;
    window.__posLockNudge = function () {
        var now = Date.now();
        if (now - nudgeAt < 2500) return;
        nudgeAt = now;
        lockBtn.classList.remove("is-nudge"); void lockBtn.offsetWidth; lockBtn.classList.add("is-nudge");
        flashHint(isBrow ? "위치가 잠겨 있어요 · 오른쪽 위 [위치 잠금]을 눌러 풀면 눈썹을 옮길 수 있어요"
                         : "위치가 잠겨 있어요 · 오른쪽 위 [위치 잠금]을 눌러 풀면 입술을 옮길 수 있어요");
    };
    /** 사진 오른쪽 위에 붙인다 (비교 화면이면 이름표 아래로) */
    function placeLock() {
        var top = 8, right = 8;
        var cr = canvas ? canvas.getBoundingClientRect() : null, sr = stage.getBoundingClientRect();
        if (cr && cr.width && sr.width) {
            top = Math.max(cr.top, sr.top) - sr.top + 8;
            right = sr.right - Math.min(cr.right, sr.right) + 8;
        }
        if (tagR.classList.contains("is-on")) top += (tagR.offsetHeight || 28) + 6;
        lockBtn.style.top = Math.round(top) + "px";
        lockBtn.style.right = Math.round(right) + "px";
    }
    applyLock(true);
    placeLock();
    window.addEventListener("resize", placeLock);
    if (typeof ResizeObserver === "function") new ResizeObserver(function () { requestAnimationFrame(placeLock); }).observe(stage);
    setInterval(placeLock, 700);

    /** A · B 를 나란히 한 장으로 저장 (위 이름표 · 사진 속 상호 · 아래 안내문) */
    function saveAB() {
        if (!abA) { alert("먼저 [A↔B] 를 눌러 지금 디자인을 A 로 고정한 뒤, 디자인을 바꿔 B 를 만들어 주세요."); return; }
        var B = null;
        try { B = window.__blSnap(); } catch (e) { B = null; }
        if (!B) { alert("지금 화면을 저장하지 못했습니다."); return; }
        var A = abA.canvas, w = A.width, h = A.height, gap = 24, head = 84;
        var foot = Math.max(56, Math.round(h * 0.075));
        var cv = document.createElement("canvas");
        cv.width = w * 2 + gap; cv.height = head + h + foot;
        var x = cv.getContext("2d");
        x.fillStyle = "#181614"; x.fillRect(0, 0, cv.width, cv.height);
        x.drawImage(A, 0, head, w, h);
        x.drawImage(B, w + gap, head, w, h);
        var fs = Math.max(18, Math.round(w * 0.036));
        x.font = "800 " + fs + "px Pretendard, 'Malgun Gothic', sans-serif";
        x.textBaseline = "middle"; x.textAlign = "center";
        [["A · " + abA.tech, w / 2], ["B · " + techNow(), w + gap + w / 2]].forEach(function (t) {
            x.fillStyle = "#F3D774";
            x.fillText(t[0], t[1], head / 2, w - 24);
        });
        var shop = (window.CFG && window.CFG.owner_shop) || "";
        if (shop) {
            var sf = Math.max(13, Math.round(w * 0.026));
            x.font = "700 " + sf + "px Pretendard, 'Malgun Gothic', sans-serif";
            x.textAlign = "right"; x.textBaseline = "bottom";
            x.shadowColor = "rgba(0,0,0,.55)"; x.shadowBlur = Math.max(2, sf * 0.25);
            x.fillStyle = "rgba(255,255,255,.82)";
            [w, w * 2 + gap].forEach(function (r) { x.fillText("© " + shop, r - sf * 0.8, head + h - sf * 0.6); });
            x.shadowBlur = 0;
        }
        x.fillStyle = "#D4AF37"; x.fillRect(0, head + h, cv.width, 2);
        var lf = Math.max(12, Math.min(22, Math.round(cv.width * 0.014)));
        x.font = "600 " + lf + "px Pretendard, 'Malgun Gothic', sans-serif";
        x.fillStyle = "#C8C4BE"; x.textAlign = "center"; x.textBaseline = "middle";
        x.fillText("⚠️ [" + (shop ? shop + " · " : "") + "시술 상담 안내] 본 이미지는 디자인 상담을 위한 가상 시뮬레이션이며 실제 시술 후 모양, 색상 및 결과와 차이가 있을 수 있습니다.",
                   cv.width / 2, head + h + foot / 2, cv.width - 24);
        var url = null;
        try { url = cv.toDataURL("image/jpeg", 0.92); } catch (e) { url = null; }
        cv.width = 0; cv.height = 0;
        if (!url) { alert("이 화면을 저장하지 못했습니다."); return; }
        try {
            window.parent.postMessage({ type: "mui:save", filename: (isBrow ? "brow" : "lip") + "_AB_" + stamp() + ".jpg", dataUrl: url }, "*");
        } catch (e) {}
    }

    // ── 3. 상단 액션바 ──────────────────────────────────────────────────
    (isBrow
        ? [["btnUndo", "되돌리기"], ["btnRedo", "다시실행"]]
        : [["btnUndoContour", "되돌리기"]]
    ).forEach(function (p) { move(actions, pick(p[0], p[1])); });

    // 입술 원본 화면에는 '다시실행' 버튼이 없다. 눈썹과 같은 자리에 만들어 준다.
    if (!isBrow) {
        var btnLipRedo = el("button", "mui-redo", "다시실행");
        btnLipRedo.type = "button";
        btnLipRedo.addEventListener("click", function () {
            if (typeof window.__blLipRedo === "function") window.__blLipRedo();
        });
        actions.appendChild(btnLipRedo);
    }

    // 전체 초기화 — 앱을 껐다 켜지 않고 처음 상태로 되돌린다.
    // 저장한 결과물이 쌓이면 그것만으로 메모리를 먹는데, 그걸 비우려고
    // 앱을 껐다 켜야 했다. 지우기 전에 한 번 물어본다.
    var btnWipe = el("button", "mui-wipe", "전체 초기화");
    btnWipe.type = "button";
    btnWipe.addEventListener("click", async function () {
        var ok = false;
        try {
            ok = await (window.pmusConfirm || window.confirm)([
                "모든 작업을 초기화하고 처음으로 돌아갈까요?",
                "",
                "저장한 결과물과 지금까지의 편집이 모두 지워집니다.",
                "등록해 둔 내 디자인과 라이선스는 그대로 남습니다."
            ].join(String.fromCharCode(10)));
        } catch (e) { ok = false; }
        if (!ok) return;
        try { window.parent.postMessage({ type: "mui:resetAll" }, "*"); } catch (e) {}
    });
    actions.appendChild(btnWipe);

    // ── 4. 칩 줄 (이동 대상 + 입술 표시 토글) ───────────────────────────
    // 조절값만 되돌리는 버튼은 여기로 내렸다. 위 자리는 전체 초기화가 쓴다.
    (isBrow
        ? [["btnBrowMoveBoth", "🔗 함께"], ["btnBrowMoveAuto", "✨ 자동"],
           ["btnBrowMoveLeft", "👈 왼쪽"], ["btnBrowMoveRight", "👉 오른쪽"],
           ["btnReset", "↺ 조절 초기화"]]
        // 뒤의 셋은 눌릴 때마다 스스로 문구를 바꾸므로 이름을 건드리지 않는다
        : [["btnMoveAuto", "✨ 자동"], ["btnMoveBoth", "🔗 함께"],
           ["btnToggleDesignLine", null], ["btnToggleFillTint", null], ["btnNeutralMap", null],
           ["btnCycleLineWidth", null], ["btnExtractLips", "🔄 재추출"],
           ["btnResetContour", "↺ 원본복원"]]
    ).forEach(function (p) { move(chips, pick(p[0], p[1])); });

    // 눈썹 한쪽만 찍은 사진 (2026-11-30) — 옮길 대상은 하나뿐이라 고르는 칩을 감추고,
    // 앞머리 · 꼬리 방향을 자동으로 잘못 봤을 때 뒤집는 칩을 둔다.
    if (isBrow && window.CFG && (window.CFG.single_side === "left" || window.CFG.single_side === "right")) {
        ["btnBrowMoveBoth", "btnBrowMoveAuto", "btnBrowMoveLeft", "btnBrowMoveRight"].forEach(function (id) {
            var b = document.getElementById(id); if (b) b.style.display = "none";
        });
        var btnFlip = el("button", "chip-btn", "↔ 앞머리 방향");
        btnFlip.type = "button";
        btnFlip.id = "btnBrowFlip";
        btnFlip.className = (document.getElementById("btnReset") || {}).className || "";
        btnFlip.addEventListener("click", function () {
            try { window.parent.postMessage({ type: "mui:flipBrow" }, "*"); } catch (e) {}
        });
        chips.insertBefore(btnFlip, chips.firstChild);
    }

    /**
     * 입술 탭 아이콘 (2026-11-20 원장님) — 입술 모양에서 고르는 쪽은 진한 실선, 다른 쪽은 점선.
     * 윗입술 탭은 윗입술이, 아랫입술 탭은 아랫입술이 진하다. 다른 선 아이콘과 같은 크기 · 굵기 계열.
     */
    function lipTabIcon(which) {
        var up = "M2 12c2.6-3.3 5-4.8 7-4.8 1.3 0 2.2.7 3 1.6.8-.9 1.7-1.6 3-1.6 2 0 4.4 1.5 7 4.8";
        var lo = "M2 12c2.6 3.6 6 5.6 10 5.6s7.4-2 10-5.6";
        var solid = 'fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"';
        var dash = 'fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-dasharray="1.2 2.4" opacity=".85"';
        return '<svg class="li li-solo mui-lipicon" viewBox="0 0 24 24" aria-hidden="true" style="margin:0">'
            + '<path d="' + up + '" ' + (which === "upper" ? solid : dash) + '/>'
            + '<path d="' + lo + '" ' + (which === "lower" ? solid : dash) + '/>'
            + '<path d="M2 12h20" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity=".7"/>'
            + '</svg>';
    }

    // ── 5. 탭 정의 & 컨트롤 이동 ────────────────────────────────────────
    var TABS = isBrow ? [
        {
            key: "shape", icon: "📐", label: "형태", title: "눈썹 크기 · 기장 · 꼬리",
            nodes: function () {
                // 원장님이 실제로 만지는 차례대로 (전체 크기 → 자리 → 모양 → 마무리)
                return ["rngScale",     // 전체 크기
                        "rngSpacing",   // 눈썹 간격 (좌우)
                        "rngVert",      // 위아래 위치
                        "rngWidth",     // 눈썹 기장
                        "rngHeight",    // 세로 두께
                        "rngRound",     // 꼬리 상단 두께
                        "rngRot",       // 꼬리 높이
                        "rngTail",      // 꼬리 내리기 (앞머리·산은 그대로)
                        "rngArch",      // 산 두께 (윗선만, 앞머리 · 아랫선 그대로)
                        "rngArchShape", // 산 모양 (둥글게 ↔ 각지게)
                        "rngHead",      // 앞머리 진하기
                        "rngDeep",      // 산~꼬리 진하기 (산부터 꼬리 끝으로 갈수록 진하게)
                        "rngOpacity",   // 눈썹 투명도
                        "rngNatBrow"    // 고객의 원래 눈썹 진하기 (진한 눈썹 흐리게)
                       ].map(rowOf);
            }
        },
        {
            key: "color", icon: "🎨", label: "색상", title: "눈썹 색상 선택",
            nodes: function () { return [document.querySelector(".color-preset-card")]; }
        },
        {
            key: "sides", icon: "⚖️", label: "좌우", title: "좌 · 우 개별 미세 조정",
            nodes: function () {
                var out = [rowOf("rngLRot"), rowOf("rngRRot"), $("rotNote")];
                var sync = $("btnSyncYLevel");
                if (sync) out.push(sync);
                return out;
            }
        },
        {
            key: "erase", icon: "🧽", label: "지우개", title: "잔흔 지우기 · 디자인 지우개",
            nodes: function () { return [$("eraseBlock")]; }
        },
        {
            key: "guide", icon: "📏", label: "가이드", title: "3등분 가이드선 & 비율",
            nodes: function () { return [blockOf("chkShow3Guides", "#tabContent1")]; }
        },
        {
            key: "photo", icon: "🖼️", label: "사진", title: "고객 사진 보정",
            nodes: function () {
                return ["rngBright", "rngContrast", "rngSaturate",
                        "rngImgZoom", "rngImgPanX", "rngImgPanY"].map(rowOf);
            }
        },
        {
            key: "save", icon: "💾", label: "저장", title: "결과물 저장 & 기록",
            nodes: function () {
                return [$("btnDownloadAfter"), $("btnDownloadComp"), abSaveBtn(),
                        document.querySelector(".history-section")];
            }
        }
    ] : [
        /* 예전에는 맨 앞에 '위치' 탭이 있었다. 거기 있던 조절바는 전부
         * 윗입술·아랫입술 카드에 이미 있는 것과 겹쳤다.
         *
         *   · 전체 상하(Y)·좌우(X) — '이동 대상' 에 따라 윗입술 값이 되었다가
         *     아랫입술 값이 되었다가 하는 대리 조절바였다. 같은 자리에서
         *     같은 손잡이가 다른 뜻을 갖는 셈이라, 지금 무엇을 옮기고 있는지
         *     알기 어려웠다. 각 카드의 '윗입술 위치 / 아랫입술 위치' 가
         *     같은 값을 직접 가리키므로 대리 조절바는 없앴다.
         *     (두 입술을 함께 옮기는 것은 '🔗 함께' 로 화면에서 끌면 된다)
         *   · 입술 전체 가로 길이감 — 윗·아랫 가로 길이감에 곱해지던 값이다.
         *     각 카드의 가로 길이감 범위를 그만큼 넓혀(40~200%) 흡수했다.
         *   · 입꼬리 뾰족 — 윗입술 카드와 아랫입술 카드에 같은 조절바가
         *     하나씩 있었다. 입꼬리는 위·아래가 만나는 한 점이라 값이 하나뿐이라,
         *     둘은 늘 같이 움직였다. 윗입술 쪽 하나만 남긴다.
         *   · 재추출 버튼은 칩 줄로, 검출 상태는 윗입술 맨 위로 옮겼다.
         *
         * 없앤 조절바들은 지우지 않고 원본 화면에 그대로 둔다. 그 화면은
         * html.mui-on 이 감추므로 보이지 않고, 캔버스 코드가 이름으로 찾아
         * 값을 읽고 쓰는 일은 그대로 이어진다. */
        {
            key: "upper", icon: lipTabIcon("upper"), label: "윗입술", title: "윗입술 정밀 디자인",
            nodes: function () { return [$("detectionBadge"), openCard("cardUpper")]; }
        },
        {
            key: "lower", icon: lipTabIcon("lower"), label: "아랫입술", title: "아랫입술 정밀 디자인",
            nodes: function () {
                // 윗입술 카드에 남긴 것과 같은 값이라 여기서는 감춘다
                var dupe = $("gridSharpLower");
                if (dupe) dupe.style.display = "none";
                return [openCard("cardLower")];
            }
        },
        {
            key: "color", icon: "🎨", label: "색상", title: "틴트 컬러 & 시술 기법",
            nodes: function () { return [openCard("cardColor")]; }
        },
        {
            // 퍼마블랜드 색소를 최대 3가지 겹쳐 본다 (2026-11-12 원장님 요청)
            key: "mix", icon: "💧", label: "조색", title: "색소 조색 — 퍼마블랜드 · 레이어드 최대 5색",
            nodes: function () { return $("cardPigment") ? [openCard("cardPigment")] : []; }
        },
        {
            key: "save", icon: "💾", label: "저장", title: "결과물 저장 & 기록",
            nodes: function () {
                return [$("btnDownloadAfter"), abSaveBtn(),
                        document.querySelector(".history-section")];
            }
        }
    ];

    function abSaveBtn() {
        var b = el("button", "btn-col-download btn-download-secondary mui-absave", "🅰️🅱️ 기법 A · B 비교 저장");
        b.type = "button";
        b.addEventListener("click", function () { saveAB(); });
        return b;
    }

    TABS.forEach(function (t, i) {
        var btn = el("button", i === 0 ? "is-active" : null,
                     "<i>" + t.icon + "</i>" + t.label);
        btn.setAttribute("data-tab", t.key);
        tabs.appendChild(btn);

        var pane = el("div", "mui-pane" + (i === 0 ? " is-active" : ""));
        pane.setAttribute("data-pane", t.key);
        pane.appendChild(el("div", "mui-pane-title", t.title));
        panes.appendChild(pane);

        if (t.key === "save") pane.appendChild(buildHistoryTools());
        t.nodes().forEach(function (n) { move(pane, n); });

        btn.addEventListener("click", function () {
            var already = btn.classList.contains("is-active");
            tabs.querySelectorAll("button").forEach(function (b) { b.classList.remove("is-active"); });
            panes.querySelectorAll(".mui-pane").forEach(function (p) { p.classList.remove("is-active"); });
            btn.classList.add("is-active");
            pane.classList.add("is-active");
            panes.scrollTop = 0;
            // 저장 탭에는 조절바가 없으니 오른쪽 스크롤 여백도 필요 없다
            panes.classList.toggle("no-gutter", t.key === "save");
            // 같은 탭을 다시 누르면 시트 높이를 토글
            if (already) {
                setSnap(sheet.getAttribute("data-snap") === "full" ? "half" : "full");
            } else if (sheet.getAttribute("data-snap") === "peek") {
                setSnap("half");
            }
        });
    });

    // ── 5-2. 조절바 ± 미세조정 ──────────────────────────────────────────
    // 손가락으로 끌면 한 눈금씩 맞추기가 어렵다. 숫자 양옆에 버튼을 붙여
    // 한 번 누를 때마다 한 눈금 움직이게 한다.

    /** 조절바를 한 눈금 움직인다.
     *  되돌리기 기록이 '잡았다 놓는' 순서에 걸려 있어서, 손으로 끈 것과
     *  똑같이 pointerdown → input → pointerup 을 차례로 흘려보낸다. */
    function nudge(input, dir) {
        if (isLocked(input)) return;                 // 잠근 조절바는 ± 로도 안 바뀐다
        let step = parseFloat(input.step);
        if (!step || isNaN(step)) step = 1;          // range 기본 눈금이 1 이다
        const min = input.min === "" ? -Infinity : parseFloat(input.min);
        const max = input.max === "" ? Infinity : parseFloat(input.max);
        const cur = parseFloat(input.value) || 0;
        const next = Math.min(max, Math.max(min, cur + dir * step));
        if (next === cur) return;

        try { input.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); } catch (e) {}
        input.value = next;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        try {
            input.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
            window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
        } catch (e) {}
    }

    function stepButton(input, dir) {
        const b = el("button", "mui-step-btn", dir < 0 ? "−" : "+");
        b.type = "button";
        b.setAttribute("aria-label", dir < 0 ? "한 눈금 줄이기" : "한 눈금 늘리기");
        b.addEventListener("click", function (e) {
            e.preventDefault();
            e.stopPropagation();      // 라벨 안이라 조절바로 번지지 않게
            nudge(input, dir);
        });
        return b;
    }

    // ── 조절바 잠금 (2026-11-02 원장님 요청) ────────────────────────────
    // 맞춰 둔 값을 두고 다른 조절을 하려고 시트를 위아래로 밀다 보면 손가락이
    // 조절바를 스쳐 값이 틀어진다. 자물쇠를 누르면 그 조절바는 손가락에 반응하지
    // 않는다 (그 자리에서 밀어도 시트 스크롤은 그대로). ± 버튼도 막는다.
    // 조절 초기화 · 되돌리기처럼 일부러 누르는 버튼은 그대로 값을 바꾼다.
    function isLocked(input) { return !!input && input.dataset.locked === "1"; }

    function setLocked(input, on) {
        input.dataset.locked = on ? "1" : "";
        const row = input.closest(".ctrl-row");
        if (row) row.classList.toggle("is-locked", on);
        const b = row && row.querySelector(".mui-lock");
        if (b) {
            b.textContent = on ? "🔒 잠김" : "🔓 잠금";
            b.setAttribute("aria-pressed", on ? "true" : "false");
            b.setAttribute("aria-label", on ? "조절바 잠금 풀기" : "조절바 잠그기");
        }
    }

    /** 조절바 하나에 자물쇠 버튼을 붙인다 — − 버튼 바로 왼쪽. 모든 줄이 오른쪽 끝에
     *  맞춰 세로로 가지런히 선다 (이름 옆에 두면 이름 길이마다 들쭉날쭉했다, 2026-11-02).
     *  ± 뒤에 두면 폰에서는 화면 밖으로 밀려나 보이지 않는다. */
    function attachLock(input) {
        const row = input.closest(".ctrl-row");
        const label = row && row.querySelector("label");
        if (!label || label.querySelector(".mui-lock")) return;
        const b = el("button", "mui-lock", "🔓");
        b.type = "button";
        b.addEventListener("click", function (e) {
            e.preventDefault();
            e.stopPropagation();      // 라벨 안이라 조절바로 번지지 않게
            setLocked(input, !isLocked(input));
        });
        const step = label.querySelector(".mui-step");
        if (step) step.insertBefore(b, step.firstChild); else label.appendChild(b);
        setLocked(input, isLocked(input));
    }

    /** 조절바 하나에 숫자 양옆 버튼을 붙인다. */
    function attachStepper(input) {
        const row = input.closest(".ctrl-row");
        const label = row && row.querySelector("label");
        if (!label || label.querySelector(".mui-step")) return;

        // 값 표시는 rng○○ ↔ val○○ 로 짝이 맞는다 (눈썹 26개·입술 43개 전부)
        const val = document.getElementById("val" + input.id.slice(3));
        if (!val || !label.contains(val)) return;

        const wrap = el("span", "mui-step");
        label.insertBefore(wrap, val);
        wrap.appendChild(stepButton(input, -1));
        wrap.appendChild(val);
        wrap.appendChild(stepButton(input, +1));
    }

    // ── 즐겨찾기 (2026-11-20 원장님) ─────────────────────────────────────
    // 메뉴얼의 조절바 이름 줄에 ☆ 를 붙인다. 누르면 그 조절바가 '즐겨찾기' 판에 담긴다.
    // 담은 차례대로 보이고, 이 기기에 부위별로(눈썹 · 입술) 저장된다.
    var FAV_KEY = "pmus.favRows." + KIND;
    var favIds = [];
    try { var fr0 = JSON.parse(localStorage.getItem(FAV_KEY) || "[]"); if (Array.isArray(fr0)) favIds = fr0.filter(function (x) { return typeof x === "string"; }); } catch (e) { favIds = []; }
    function favSave() { try { localStorage.setItem(FAV_KEY, JSON.stringify(favIds)); } catch (e) {} }
    function paintFavStar(input) {
        var row = input.closest(".ctrl-row");
        var b = row && row.querySelector(".mui-favstar");
        if (!b) return;
        var on = favIds.indexOf(input.id) >= 0;
        b.textContent = on ? "★" : "☆";
        b.classList.toggle("is-on", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
        b.setAttribute("aria-label", on ? "즐겨찾기에서 빼기" : "즐겨찾기에 담기");
    }
    function attachFavStar(input) {
        if (!input.id) return;
        var row = input.closest(".ctrl-row");
        var label = row && row.querySelector("label");
        if (!label || label.querySelector(".mui-favstar")) return;
        var b = el("button", "mui-favstar", "☆");
        b.type = "button";
        b.setAttribute("data-no-icon", "1");          // 선 아이콘으로 바꾸지 않는다 (☆ · ★ 그대로)
        b.addEventListener("click", function (e) {
            e.preventDefault();
            e.stopPropagation();
            var i = favIds.indexOf(input.id);
            if (i >= 0) favIds.splice(i, 1); else favIds.push(input.id);
            favSave();
            paintFavStar(input);
            if (uiMode === "fav") { favReturn(); favCollect(); }
        });
        var step = label.querySelector(".mui-step");
        if (step) step.insertBefore(b, step.firstChild); else label.appendChild(b);
        paintFavStar(input);
    }

    function attachSteppers() {
        panes.querySelectorAll('input[type="range"]').forEach(function (input) {
            attachStepper(input);
            attachLock(input);
            attachFavStar(input);
        });

        // 입술의 이동 라벨 두 줄은 캔버스 JS 가 라벨 전체를 다시 쓴다.
        // 그때마다 버튼이 날아가므로 지켜보다 다시 붙인다.
        [["lblMoveY", "rngMoveY"], ["lblMoveX", "rngMoveX"]].forEach(function (pair) {
            const label = $(pair[0]), input = $(pair[1]);
            if (!label || !input) return;
            new MutationObserver(function () {
                if (!label.querySelector(".mui-step")) attachStepper(input);
                if (!label.querySelector(".mui-lock")) attachLock(input);
            }).observe(label, { childList: true });
        });
    }

    // ── 5-1. 비교 보기 · 전체 저장 ──────────────────────────────────────
    // 상담할 때 고객에게 시술 전과 예상 디자인, 또는 서로 다른 디자인을
    // 나란히 놓고 보여줘야 한다. 히스토리 카드는 한 줄에 하나씩 나오고
    // 카드마다 버튼이 붙어 있어 비교용으로는 맞지 않다.
    // 그래서 사진만 2열로 크게 까는 별도 화면을 둔다.

    function history() { return window.__blHistory || null; }

    /** 지금 화면을 구워 돌려준다 (맨얼굴 위에 이번 작업만 얹은 한 장) */
    function bakeNow() {
        try {
            if (typeof window.__blCapture === "function") return window.__blCapture();
        } catch (err) {}
        return null;
    }

    /** 목록에서 알아볼 이름 — 눈썹은 디자인 이름, 입술은 색 이름 */
    function bakeLabel() {
        try {
            if (isBrow) return (window.CFG && window.CFG.safe_design_name) || "";
            var on = document.querySelector(".color-chip.active[data-color]");
            return on ? on.textContent.trim() : "";
        } catch (err) { return ""; }
    }

    function buildHistoryTools() {
        var wrap = el("div", "mui-histtools");

        var btnCompare = el("button", "mui-histbtn", "🖼️ 비교 보기");
        btnCompare.type = "button";
        btnCompare.addEventListener("click", openCompare);

        var btnAll = el("button", "mui-histbtn", "📥 전체 저장");
        btnAll.type = "button";
        btnAll.addEventListener("click", saveAll);

        wrap.appendChild(btnCompare);
        wrap.appendChild(btnAll);

        /* 고른 디자인을 고객 이력으로 남긴다.
         *
         * 갤러리 저장과 달리 이건 '누구의 무엇' 인지가 함께 남는다. 다음에
         * 그 고객이 오면 이 그림을 꺼내 시술 결과와 나란히 놓고 이야기한다.
         * 그래서 저장 탭에서 가장 큰 자리를 준다. */
        var btnCrm = el("button", "mui-histbtn mui-histbtn-wide", "👤 고객 이력으로 저장");
        btnCrm.type = "button";
        btnCrm.addEventListener("click", function () {
            try {
                window.parent.postMessage({
                    type: "mui:saveCustomer",
                    part: KIND,
                    dataUrl: bakeNow(),
                    label: bakeLabel(),
                }, "*");
            } catch (err) {}
        });
        wrap.appendChild(btnCrm);
        return wrap;
    }

    /** 비교 화면에 깔 타일: 맨 앞은 시술 전 원본, 그 뒤로 저장된 결과물 */
    /**
     * 비교 화면에 보이는 그대로를 한 장으로 저장한다.
     *
     * 고객에게 보여준 배치(한 줄에 두 장)를 그대로 남겨야 상담 뒤에도
     * 같은 그림으로 이야기할 수 있다. 낱장 저장으로는 이 배치가 남지 않는다.
     *
     * 저장한 그림에 붙어 있던 출력용 안내문구 배너는 화면에서와 똑같이 잘라낸다.
     */
    function saveCompareSheet(tiles, done) {
        if (!tiles || !tiles.length) { if (done) done(); return; }

        // 나중에 갤러리에서 확대해 볼 그림이라 한 장을 너무 작게 잡지 않는다.
        // 다만 저사양 기기에서 큰 캔버스는 그 자체로 메모리 부담이라,
        // 장수가 많으면 폭을 줄여 전체 넓이를 묶어 둔다.
        var TW = tiles.length > 8 ? 560 : (tiles.length > 4 ? 700 : 880);
        var GAP = 14, PAD = 18, LABEL = 34;

        var loaded = 0, imgs = new Array(tiles.length);
        tiles.forEach(function (t, i) {
            var im = new Image();
            im.onload = im.onerror = function () {
                imgs[i] = (im.naturalWidth > 0) ? im : null;
                if (++loaded === tiles.length) compose();
            };
            im.src = t.src;
        });

        /** 이 그림을 폭 TW 로 놓았을 때의 높이. 실제로 읽어온 크기를 쓴다. */
        function tileH(i) {
            var im = imgs[i];
            var t = tiles[i];
            var a = (im && im.naturalWidth) ? (im.naturalWidth / im.naturalHeight)
                                            : (t.aspect || 0.8);
            return Math.max(1, Math.round(TW / a));
        }

        function compose() {
            var cols = tiles.length > 1 ? 2 : 1;
            var rows = Math.ceil(tiles.length / cols);

            // 줄마다 가장 높은 그림에 맞춘다 (2분할 그림은 비율이 다르다)
            var rowH = [];
            for (var r = 0; r < rows; r++) {
                var hMax = 0;
                for (var c = 0; c < cols; c++) {
                    var idx0 = r * cols + c;
                    if (!tiles[idx0]) continue;
                    hMax = Math.max(hMax, tileH(idx0));
                }
                rowH.push(hMax + LABEL);
            }

            var W = PAD * 2 + cols * TW + (cols - 1) * GAP;
            var H = PAD * 2 + rowH.reduce(function (a, b) { return a + b; }, 0)
                    + (rows - 1) * GAP;

            var cv = document.createElement("canvas");
            cv.width = W; cv.height = H;
            var x = cv.getContext("2d");

            x.fillStyle = "#141019";
            x.fillRect(0, 0, W, H);

            var y = PAD;
            for (var r2 = 0; r2 < rows; r2++) {
                var cellH = rowH[r2] - LABEL;
                for (var c2 = 0; c2 < cols; c2++) {
                    var idx = r2 * cols + c2;
                    var tile = tiles[idx];
                    if (!tile) continue;
                    var im2 = imgs[idx];
                    var left = PAD + c2 * (TW + GAP);
                    var drawH = tileH(idx);
                    var top = y + Math.round((cellH - drawH) / 2);

                    x.fillStyle = "#1B1626";
                    x.fillRect(left, top, TW, drawH);

                    // 배너는 이미 떼어낸 그림이다. 통째로 그린다 — 잘라내지 않는다.
                    if (im2) x.drawImage(im2, left, top, TW, drawH);

                    x.fillStyle = "#CFC7E0";
                    x.font = "600 20px system-ui, sans-serif";
                    x.textAlign = "center";
                    x.textBaseline = "middle";
                    x.fillText(tile.label || "", left + TW / 2, y + cellH + LABEL / 2);
                }
                y += rowH[r2] + GAP;
            }

            var url;
            try {
                url = cv.toDataURL("image/jpeg", 0.92);
            } catch (e) {
                url = null;
            }
            cv.width = 0; cv.height = 0;          // 큰 캔버스 즉시 반납

            if (url) {
                var name = (isBrow ? "brow" : "lip") + "_compare_" + stamp() + ".jpg";
                try {
                    window.parent.postMessage(
                        { type: "mui:save", filename: name, dataUrl: url }, "*");
                } catch (e) {}
            } else {
                alert("이 화면을 저장하지 못했습니다.");
            }
            if (done) done();
        }
    }

    /** 파일 이름에 붙일 날짜·시각 */
    function stamp() {
        var d = new Date();
        var p = function (n) { return String(n).padStart(2, "0"); };
        return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "_" +
               p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
    }

    /**
     * 저장한 그림 아래에 붙은 출력용 안내문구 배너만 잘라낸 그림을 만든다.
     *
     * 상자에 맞춰 잘라내는(cover) 방식은 비율이 조금만 어긋나도 얼굴이
     * 잘려 나가 무엇인지 알아볼 수 없다. 배너만 미리 떼어낸 그림을 만들고
     * 화면에서는 원래 비율 그대로 보여준다.
     *
     * 비율을 모르는 옛 기록은 잘라낼 높이가 원본을 넘지 않게 묶어 두어
     * 최악의 경우에도 배너가 조금 남을 뿐 그림이 잘리지는 않는다.
     */
    function cleanTiles(tiles, done) {
        var left = tiles.length;
        if (!left) { done(); return; }

        tiles.forEach(function (t) {
            var im = new Image();
            im.onload = function () {
                try {
                    var sw = im.naturalWidth, sh = im.naturalHeight;
                    var want = t.aspect ? Math.round(sw / t.aspect) : sh;
                    var cut = Math.max(1, Math.min(sh, want));
                    if (cut < sh - 1) {
                        var c = document.createElement("canvas");
                        c.width = sw; c.height = cut;
                        c.getContext("2d").drawImage(im, 0, 0, sw, cut, 0, 0, sw, cut);
                        t.src = c.toDataURL("image/jpeg", 0.92);
                        c.width = 0; c.height = 0;
                    }
                    t.w = sw; t.h = cut;
                } catch (e) { /* 못 자르면 원래 그림 그대로 쓴다 */ }
                if (--left === 0) done();
            };
            im.onerror = function () { if (--left === 0) done(); };
            im.src = t.src;
        });
    }

    /** 한 화면에 늘어놓을 최대 칸 수. 많이 깔면 한 장이 작아져 알아보기 어렵다. */
    var MAX_COMPARE = 6;

    function compareTiles() {
        var h = history();
        var tiles = [];
        var photo = h && h.photo();
        var base = (window.CFG && window.CFG.img_w && window.CFG.img_h)
            ? window.CFG.img_w / window.CFG.img_h : 0.8;
        // '시술 전' 은 맨얼굴 원본이라 잘라낼 배너가 없다
        if (photo) tiles.push({ src: photo, label: "시술 전", aspect: base, item: null });
        (h ? h.items() : []).slice(0, MAX_COMPARE - 1).forEach(function (it) {
            tiles.push({
                src: it.thumbUrl || it.dataUrl,
                // 눈썹은 고른 디자인 이름, 입술은 고른 색 이름을 단다.
                // 고객에게 보여주는 화면이라 시각은 넣지 않는다.
                label: it.compareLabel || it.tagText || "결과",
                aspect: it.aspect || base,
                item: it
            });
        });
        return tiles;
    }

    var compare = null;      // 열려 있는 비교 화면

    function openCompare() {
        if (!history()) { alert("저장된 결과물이 없습니다."); return; }
        if (compare) { compare.remove(); compare = null; }

        var tiles = compareTiles();
        if (tiles.length < 2) {
            alert("비교하려면 결과물을 먼저 저장해 주세요. (저장 탭의 결과 저장 버튼)");
            return;
        }

        compare = el("div", "mui-compare");

        var bar = el("div", "mui-compare-bar");
        bar.appendChild(el("span", "mui-compare-title", "비교 보기"));
        var hint = el("span", "mui-compare-hint", "두 손가락 확대 · 두 번 눌러 원래대로");
        bar.appendChild(hint);
        var saveAll = el("button", "mui-compare-save", "⬇ 전체 이미지 저장");
        saveAll.type = "button";
        saveAll.addEventListener("click", function () {
            saveAll.disabled = true;
            saveCompareSheet(tiles, function () { saveAll.disabled = false; });
        });
        bar.appendChild(saveAll);

        var close = el("button", "mui-compare-close", "닫기");
        close.type = "button";
        close.addEventListener("click", closeCompare);
        bar.appendChild(close);

        var grid = el("div", "mui-compare-grid");
        // 배너를 뗀 뒤 화면을 채운다. 그 전까지는 빈 자리만 보인다(잠깐이다).
        cleanTiles(tiles, function () {
            tiles.forEach(function (t) {
                var cell = el("figure", "mui-compare-cell");
                var im = document.createElement("img");
                // 크기를 미리 알려준다. 이게 없으면 그림이 도착하기 전까지
                // 칸이 제 높이를 모르고, 그 사이 한 번 찌그러진 채로 그려진다.
                if (t.w && t.h) { im.width = t.w; im.height = t.h; }
                else if (t.aspect) { im.style.aspectRatio = String(t.aspect); }
                im.src = t.src;
                im.alt = "";
                // 가로폭을 채우고 세로는 그 비율만큼. 잘라내지 않는다.
                cell.appendChild(im);
                cell.appendChild(el("figcaption", null, t.label));
                // 목록의 한 장은 작다. 자세히 볼 때는 눌러서 화면 가득 띄운다.
                cell.addEventListener("click", function () { openLightbox(t); });
                grid.appendChild(cell);
            });
        });

        compare.appendChild(bar);
        compare.appendChild(grid);
        document.body.appendChild(compare);

        // 보는 동안 새 결과가 저장되면 화면도 따라 갱신한다
        history().onChange = function () { if (compare) { closeCompare(); openCompare(); } };
    }

    /**
     * 비교 화면의 사진 한 장에 손가락 확대·이동을 붙인다.
     *
     *   두 손가락 오므리기/벌리기 → 확대·축소 (1~6배)
     *   확대된 상태에서 한 손가락  → 사진 이동
     *   두 번 톡톡               → 원래 크기로
     *   한 번 톡                 → 그 사진만 한 줄 전체로 (원래 동작)
     *
     * 확대 전에는 touch-action:pan-y 라 세로로 밀면 목록이 스크롤되고,
     * 확대한 뒤에는 none 으로 바꿔 손가락 이동이 사진에 전달되게 한다.
     */
    function makeZoomable(cell, img, grid) {
        var scale = 1, tx = 0, ty = 0;
        var pinch = null;       // 두 손가락 시작 상태
        var pan = null;         // 한 손가락 이동 시작 상태
        var moved = false;
        var lastTap = 0;

        function dist(a, b) {
            return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        }
        function clampPan() {
            // 확대한 만큼만 움직이게 묶어 둔다 (사진이 밖으로 날아가지 않게)
            var r = img.getBoundingClientRect();
            var maxX = Math.max(0, (r.width * scale - r.width) / 2);
            var maxY = Math.max(0, (r.height * scale - r.height) / 2);
            tx = Math.max(-maxX, Math.min(maxX, tx));
            ty = Math.max(-maxY, Math.min(maxY, ty));
        }
        function apply() {
            clampPan();
            img.style.transform =
                "translate(" + tx + "px," + ty + "px) scale(" + scale + ")";
            var zoomed = scale > 1.01;
            cell.style.touchAction = zoomed ? "none" : "pan-y";
            cell.classList.toggle("is-zoomed", zoomed);
        }
        function reset() { scale = 1; tx = 0; ty = 0; apply(); }
        cell.__resetZoom = reset;

        cell.addEventListener("touchstart", function (e) {
            if (e.touches.length === 2) {
                pan = null;
                moved = true;
                pinch = {
                    d: dist(e.touches[0], e.touches[1]),
                    scale: scale,
                    tx: tx, ty: ty,
                    mx: (e.touches[0].clientX + e.touches[1].clientX) / 2,
                    my: (e.touches[0].clientY + e.touches[1].clientY) / 2
                };
                e.preventDefault();
            } else if (e.touches.length === 1) {
                moved = false;
                if (scale > 1.01) {
                    pan = { x: e.touches[0].clientX, y: e.touches[0].clientY, tx: tx, ty: ty };
                }
            }
        }, { passive: false });

        cell.addEventListener("touchmove", function (e) {
            if (pinch && e.touches.length === 2) {
                var d = dist(e.touches[0], e.touches[1]);
                if (pinch.d > 0) {
                    scale = Math.max(1, Math.min(6, pinch.scale * (d / pinch.d)));
                    // 손가락 가운데를 따라 사진도 같이 움직이게
                    var mx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
                    var my = (e.touches[0].clientY + e.touches[1].clientY) / 2;
                    tx = pinch.tx + (mx - pinch.mx);
                    ty = pinch.ty + (my - pinch.my);
                    apply();
                }
                e.preventDefault();
            } else if (pan && e.touches.length === 1) {
                var dx = e.touches[0].clientX - pan.x;
                var dy = e.touches[0].clientY - pan.y;
                if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
                tx = pan.tx + dx;
                ty = pan.ty + dy;
                apply();
                e.preventDefault();
            }
        }, { passive: false });

        cell.addEventListener("touchend", function (e) {
            if (e.touches.length === 0) {
                pinch = null;
                pan = null;
                if (scale < 1.02) reset();          // 거의 원래 크기면 딱 맞춰준다

                if (!moved) {
                    var now = Date.now();
                    if (now - lastTap < 300) {       // 두 번 톡톡 → 원래대로
                        reset();
                        lastTap = 0;
                    } else {
                        lastTap = now;
                        if (scale < 1.01) toggleWide();
                    }
                }
            }
        });

        // 마우스로도 확인할 수 있게 (개발·태블릿 겸용)
        cell.addEventListener("click", function () {
            if (moved || scale > 1.01) return;
            // 터치가 있는 기기에서는 위 touchend 가 이미 처리했다
            if (cell.__touched) { cell.__touched = false; return; }
            toggleWide();
        });
        cell.addEventListener("touchstart", function () { cell.__touched = true; }, { passive: true });

        function toggleWide() {
            var wide = cell.classList.contains("is-wide");
            grid.querySelectorAll(".is-wide").forEach(function (c) {
                c.classList.remove("is-wide");
                if (c.__resetZoom) c.__resetZoom();
            });
            if (!wide) cell.classList.add("is-wide");
        }

        img.addEventListener("dragstart", function (e) { e.preventDefault(); });
    }

    var lightbox = null;

    /** 사진 한 장을 화면 가득 띄운다. 잘리지 않게 통째로 넣고, 손가락으로 확대할 수 있다. */
    function openLightbox(tile) {
        closeLightbox();
        lightbox = el("div", "mui-lightbox");

        var body = el("div", "mui-lightbox-body");
        var im = document.createElement("img");
        im.src = tile.src;
        im.alt = "";
        body.appendChild(im);

        var bar = el("div", "mui-lightbox-bar");
        bar.appendChild(el("span", "mui-lightbox-title", tile.label || ""));
        var close = el("button", "mui-lightbox-close", "닫기");
        close.type = "button";
        close.addEventListener("click", closeLightbox);
        bar.appendChild(close);

        lightbox.appendChild(bar);
        lightbox.appendChild(body);
        document.body.appendChild(lightbox);

        // 두 손가락으로 더 크게 볼 수 있다 (두 번 톡톡 → 원래대로)
        makeZoomable(body, im, body);
    }

    function closeLightbox() {
        if (!lightbox) return;
        lightbox.remove();
        lightbox = null;
    }

    function closeCompare() {
        closeLightbox();
        if (!compare) return;
        compare.remove();
        compare = null;
        if (history()) history().onChange = null;
    }

    /** 저장된 결과물을 한꺼번에 사진첩에 넣는다. */
    async function saveAll() {
        var h = history();
        var items = h ? h.items() : [];
        if (items.length === 0) { alert("저장된 결과물이 없습니다."); return; }
        if (!(await (window.pmusConfirm || window.confirm)(items.length + "장을 모두 사진첩에 저장할까요?"))) return;

        // 한 장씩 순서대로 넘긴다. 앱 셸이 줄을 세워 하나씩 처리한다.
        items.forEach(function (it, i) {
            setTimeout(function () { h.download(it); }, i * 120);
        });
    }

    attachSteppers();

    // ── 5-3. 퀵 모드 ────────────────────────────────────────────────────
    // 고객을 앞에 두고 쓰는 화면. 세부 조절바를 전부 펼쳐 두면 고르는 데만
    // 시간이 걸려 상담이 늘어진다. 실제로 손이 가는 항목만 큼직하게 남긴다.
    //
    // 핵심은 '퀵으로 맞춘 값이 메뉴얼에서 그대로 이어져야' 한다는 점이다.
    // 그래서 새 조절바를 만들지 않고 **원래 조절바 노드를 그대로 옮겨 온다.**
    // (값·이벤트·되돌리기 기록이 전부 원본 노드에 붙어 있다)
    // 옮기기 전 자리를 적어 두었다가 메뉴얼로 돌아갈 때 제자리에 꽂는다.

    /** 빌려 온 노드의 원래 자리와 원래 라벨 */
    var borrowed = [];

    /**
     * @param node       옮겨 올 노드 (.ctrl-row 등)
     * @param quickLabel 퀵에서 쓸 이름. 없으면 원래 이름 그대로.
     */
    /** @param slot 퀵에서 이 행이 들어갈 자리. 없으면 기본 슬롯. */
    function borrow(node, quickLabel, slot) {
        if (!node || !node.parentNode) return;
        var lb = node.querySelector ? node.querySelector("label") : null;
        // 라벨은 "아이콘 이름 <span>값</span>" 꼴이라 첫 글자마디만 갈아 끼운다
        var first = lb && lb.firstChild && lb.firstChild.nodeType === 3 ? lb.firstChild : null;

        // 원래 자리에 표식을 하나 남겨 둔다. '앞뒤 형제'로 기억하면 이웃까지
        // 같이 빌려 갔을 때 돌려놓는 차례에 따라 순서가 뒤집힌다.
        // 표식은 그대로 두고 그 앞에 다시 꽂기만 하면 몇 번을 오가도 제자리다.
        var mark = document.createComment("mui-slot");
        node.parentNode.insertBefore(mark, node);

        borrowed.push({
            node: node, mark: mark, slot: slot || null,
            textNode: first, orig: first ? first.nodeValue : null,
            quick: quickLabel || null
        });
    }

    function giveBack() {
        borrowed.forEach(function (r) {
            if (r.textNode && r.orig != null) r.textNode.nodeValue = r.orig;
            if (r.mark && r.mark.parentNode) r.mark.parentNode.insertBefore(r.node, r.mark);
        });
    }

    /** 퀵 화면의 작은 제목 */
    function qhead(text) { return el("div", "mui-qhead", text); }

    // ── 대표 색상 칩 ────────────────────────────────────────────────────
    // 색상은 원본 컨트롤(눈썹=드롭다운, 입술=칩)을 대신 눌러 주기만 한다.
    // 노드를 옮기지 않으니 메뉴얼 쪽 화면이 그대로 남는다.
    function quickColors() {
        var list = [];
        var current = null;

        if (isBrow) {
            var sel = $("selectColorPreset");
            if (!sel) return null;
            // 퀵은 현장에서 실제로 고르는 네 가지만 둔다.
            // 리얼블랙 · 다크브라운 · 내추럴브라운 · 라이트브라운
            // (나머지는 메뉴얼 색상 탭에 그대로 있다)
            var QUICK_BROW = ["#000000", "#3D2B1F", "#5C4033", "#8B5A2B"];
            Array.prototype.forEach.call(sel.options, function (o) {
                if (o.value === "custom") return;
                if (QUICK_BROW.indexOf(String(o.value).toUpperCase()) < 0) return;
                list.push({
                    hex: o.value, name: o.textContent.trim(),
                    pick: function () {
                        sel.value = o.value;
                        sel.dispatchEvent(new Event("change", { bubbles: true }));
                    }
                });
            });
            current = function () { return sel.value; };
        } else {
            var chips = document.querySelectorAll(".color-chip[data-color]");
            if (!chips.length) return null;
            Array.prototype.forEach.call(chips, function (c) {
                list.push({
                    hex: c.getAttribute("data-color"), name: c.textContent.trim(),
                    tone: c.getAttribute("data-tone") || "",
                    pick: function () { c.click(); }
                });
            });
            current = function () {
                var on = document.querySelector(".color-chip.active[data-color]");
                return on ? on.getAttribute("data-color") : null;
            };
        }

        var wrap = el("div", "mui-qcolors" + (list.some(function (c) { return c.tone; }) ? " is-toned" : ""));
        var made = [];
        var lastTone = null;
        list.forEach(function (c) {
            // 입술: 쿨톤 · 웜톤 이름표를 줄 앞에 (2026-11-19)
            if (c.tone && c.tone !== lastTone) {
                lastTone = c.tone;
                wrap.appendChild(el("div", "mui-qtone", c.tone === "cool" ? "쿨톤" : "웜톤"));
            }
            var b = el("button", "mui-qcolor");
            b.type = "button";
            var dot = el("i");
            dot.style.background = c.hex;
            b.appendChild(dot);
            b.appendChild(el("em", null, c.name));
            b.addEventListener("click", function () {
                c.pick();
                made.forEach(function (o) { o.b.classList.remove("is-active"); });
                b.classList.add("is-active");
            });
            wrap.appendChild(b);
            made.push({ b: b, hex: c.hex });
        });

        wrap.sync = function () {
            var now = current && current();
            made.forEach(function (o) {
                o.b.classList.toggle("is-active",
                    !!now && String(o.hex).toLowerCase() === String(now).toLowerCase());
            });
        };
        return wrap;
    }

    // ── 입술 볼륨 (오버립) ──────────────────────────────────────────────
    // 윗입술은 상부 외곽을, 아랫입술은 하부 외곽을 밀어내면 도톰해진다.
    // 퀵에는 세 줄을 둔다 — 둘을 한 번에 미는 '도톰하게', 그리고 위·아래를
    // 따로 잡는 두 줄. 윗입술만 도톰하게 넣는 시술이 따로 있다.
    //
    // 셋 다 결국 같은 조절바를 움직이는 것이라, 하나를 만지면 나머지 숫자도
    // 따라 맞춘다. 그러지 않으면 한 화면에 서로 다른 숫자가 남는다.
    var overRows = [];
    var overDragging = null;          // 지금 손가락이 잡고 있는 줄

    function syncOverRows() {
        overRows.forEach(function (r) {
            // 잡고 있는 줄은 건드리지 않는다. 끌던 손잡이가 튄다.
            if (r !== overDragging && r.sync) r.sync();
        });
    }

    /**
     * 오버립 한 줄을 만든다.
     * @param text    퀵 화면에 보일 이름
     * @param targets 함께 움직일 원래 조절바 (하나 또는 둘)
     */
    function overRow(text, targets) {
        targets = targets.filter(Boolean);
        if (!targets.length) return null;
        var MAX = 5;        // 2026-11-17 원장님: 5px 넘으면 과장되어 장난스러워 보인다 → 최대 5px, 0.5 눈금
        var STEP = 0.5;

        var row = el("div", "ctrl-row");
        var label = el("label", null, text);
        var step = el("span", "mui-step");
        var val = el("span", null, "0px");
        var rng = document.createElement("input");
        rng.type = "range"; rng.min = "0"; rng.max = String(MAX); rng.step = String(STEP);

        /** phase: "down" 잡음 / "up" 놓음 / 없으면 값 반영 */
        function drive(v, phase) {
            targets.forEach(function (t) {
                if (phase === "down") {
                    try { t.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); } catch (e) {}
                    return;
                }
                if (phase === "up") {
                    try { t.dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); } catch (e) {}
                    return;
                }
                t.value = v;
                t.dispatchEvent(new Event("input", { bubbles: true }));
                t.dispatchEvent(new Event("change", { bubbles: true }));
            });
            if (phase === "up") {
                try { window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); } catch (e) {}
            }
        }

        function show(v) { val.textContent = String(v) + "px"; }

        function bump(dir) {
            var cur = parseFloat(rng.value) || 0;
            var next = Math.min(MAX, Math.max(0, cur + dir * STEP));
            if (next === cur) return;
            rng.value = next;
            show(next);
            drive(null, "down"); drive(next); drive(null, "up");
            syncOverRows();
        }

        var minus = el("button", "mui-step-btn", "\u2212");
        var plus = el("button", "mui-step-btn", "+");
        minus.type = plus.type = "button";
        minus.addEventListener("click", function (e) { e.preventDefault(); e.stopPropagation(); bump(-1); });
        plus.addEventListener("click", function (e) { e.preventDefault(); e.stopPropagation(); bump(+1); });

        step.appendChild(minus); step.appendChild(val); step.appendChild(plus);
        label.appendChild(step);
        row.appendChild(label); row.appendChild(rng);

        function release() {
            drive(null, "up");
            overDragging = null;
            syncOverRows();
        }

        rng.addEventListener("pointerdown", function () {
            overDragging = row;
            drive(null, "down");
        });
        rng.addEventListener("input", function () {
            show(rng.value); drive(rng.value); syncOverRows();
        });
        rng.addEventListener("pointerup", release);
        rng.addEventListener("pointercancel", release);

        // 메뉴얼에서 값을 만지고 돌아왔을 수 있으니 들어올 때마다 맞춘다.
        // 두 조절바를 함께 보는 줄은 큰 쪽을 보여 준다.
        row.sync = function () {
            var v = 0;
            targets.forEach(function (t) { v = Math.max(v, parseFloat(t.value) || 0); });
            rng.value = v; show(v);
        };
        row.sync();

        overRows.push(row);
        return row;
    }

    /** 퀵에 놓을 오버립 세 줄 */
    function fullnessRows() {
        var up = $("rngUpperTopOver"), lo = $("rngLowerBottomOver");
        if (!up || !lo) return [];

        var rows = [
            overRow("\uD83D\uDD3A 윗입술 볼륨 ", [up]),
            overRow("\uD83D\uDD3B 아랫입술 볼륨 ", [lo])
        ].filter(Boolean);

        // 되돌리기·원본복원처럼 캔버스 쪽에서 값을 되돌려 놓는 경우가 있다.
        // 원래 조절바의 숫자 표시가 바뀌는 것을 보고 따라 맞춘다.
        if (typeof MutationObserver === "function") {
            ["valUpperTopOver", "valLowerBottomOver"].forEach(function (id) {
                var mirror = $(id);
                if (!mirror) return;
                new MutationObserver(function () { syncOverRows(); })
                    .observe(mirror, { childList: true, characterData: true, subtree: true });
            });
        }
        return rows;
    }

    // ── 눈썹 디자인 넘겨 고르기 ────────────────────────────────────────
    // 퀵에서도 디자인을 바꿀 수 있어야 한다. 설정 화면까지 되돌아갔다 오면
    // 고객을 앞에 두고 흐름이 끊긴다. 좌우로 넘겨 고르면 그 자리에서 바뀐다.
    function quickDesigns() {
        var list = (window.CFG && window.CFG.designs) || [];
        if (!isBrow || !list.length) return null;

        var strip = el("div", "mui-qdesigns");
        var made = [];

        // 인덱스 파일철 모양 탭 — 고른 탭의 디자인만 보인다
        var tabsDef = (window.CFG && window.CFG.design_tabs) || [];
        var tabsBar = el("div", "mui-idx-tabs");
        var tabBtns = [];
        var empty = el("div", "mui-qdesigns-empty",
            "등록한 디자인이 없습니다. <b>[사진 · 디자인 변경]</b> → 3단계 <b>[내 디자인]</b> 탭에서 등록하세요.");
        var curTab = null;
        function showTab(id) {
            curTab = id;
            tabBtns.forEach(function (b) { b.classList.toggle("is-on", b.getAttribute("data-tab") === id); });
            var n = 0;
            made.forEach(function (b) {
                var on = b.getAttribute("data-tab") === id;
                b.style.display = on ? "" : "none";
                if (on) n++;
            });
            empty.style.display = n ? "none" : "";
            strip.style.display = n ? "" : "none";
        }
        tabsDef.forEach(function (t, i) {
            var b = el("button", "mui-idx-tab", t.label);
            b.type = "button";
            b.setAttribute("data-tab", t.id);
            b.style.setProperty("--i", i);
            b.addEventListener("click", function () { showTab(t.id); });
            tabsBar.appendChild(b);
            tabBtns.push(b);
        });

        list.forEach(function (d) {
            var b = el("button", "mui-qdesign");
            b.type = "button";
            b.setAttribute("data-key", d.key);
            b.setAttribute("data-tab", d.tab || "");
            var im = document.createElement("img");
            im.src = d.url;
            im.alt = "";
            b.appendChild(im);
            b.appendChild(el("em", null, d.short || d.label));
            b.addEventListener("click", function () {
                if (b.classList.contains("is-active")) return;
                made.forEach(function (o) { o.classList.remove("is-active"); });
                b.classList.add("is-active");
                try {
                    window.parent.postMessage({ type: "mui:pickDesign", key: d.key }, "*");
                } catch (e) {}
            });
            strip.appendChild(b);
            made.push(b);
        });

        strip.mark = function (key) {
            made.forEach(function (b) {
                b.classList.toggle("is-active", b.getAttribute("data-key") === key);
            });
            var on = strip.querySelector(".is-active");
            // 지금 고른 것이 화면 밖이면 끌어다 놓는다
            if (on && on.scrollIntoView) {
                try { on.scrollIntoView({ block: "nearest", inline: "center" }); } catch (e) {}
            }
        };
        strip.mark(window.CFG.design_key);
        // 지금 고른 디자인이 들어 있는 탭을 연다
        if (tabsDef.length) {
            var cur = list.filter(function (d) { return d.key === window.CFG.design_key; })[0];
            showTab(cur && cur.tab ? cur.tab : tabsDef[0].id);
            var box = el("div", "mui-idx");
            var panel = el("div", "mui-idx-panel");
            panel.appendChild(strip);
            panel.appendChild(empty);
            box.appendChild(tabsBar);
            box.appendChild(panel);
            box.mark = strip.mark;
            return box;
        }
        return strip;
    }

    // ── 퀵 화면 조립 ────────────────────────────────────────────────────
    var qColors = quickColors();
    var qStrip = quickDesigns();
    var qExtra = [];

    if (qStrip) {
        quick.appendChild(qhead("눈썹 디자인 · 탭을 고르고 좌우로 넘겨 고르기"));
        quick.appendChild(qStrip);
    }

    // 입술: 틴트 투명도 · 기존 입술 진하기를 맨 위에 (2026-11-20 원장님 — 가장 먼저 만지는 값)
    var qTopSlot = el("div", "mui-qslot");
    if (!isBrow) {
        quick.appendChild(qhead("틴트 투명도 · 기존 입술 진하기"));
        quick.appendChild(qTopSlot);
    }

    // 입술: 시술 기법 (내추럴 · 풀립 · 틴트립) — 대표 색상 바로 위 (2026-11-20 원장님)
    var qTech = null;
    if (!isBrow && document.querySelector(".tech-btn[data-tech]")) {
        quick.appendChild(qhead("시술 기법"));
        qTech = el("div", "mui-qtech");
        document.querySelectorAll(".tech-btn[data-tech]").forEach(function (src) {
            var b = el("button", null, src.textContent.trim());
            b.type = "button"; b.setAttribute("data-tech", src.getAttribute("data-tech"));
            b.addEventListener("click", function () { src.click(); qTech.sync(); });
            qTech.appendChild(b);
        });
        qTech.sync = function () {
            var on = document.querySelector(".tech-btn.active[data-tech]");
            var k = on ? on.getAttribute("data-tech") : "";
            qTech.querySelectorAll("button").forEach(function (b) { b.classList.toggle("is-on", b.getAttribute("data-tech") === k); });
        };
        qTech.sync();
        quick.appendChild(qTech);
        // 메뉴얼에서 바꿔도 따라간다
        document.querySelectorAll(".tech-btn[data-tech]").forEach(function (src) {
            src.addEventListener("click", function () { setTimeout(qTech.sync, 0); });
        });
    }

    quick.appendChild(qhead("대표 색상"));
    if (qColors) quick.appendChild(qColors);

    // 입술: 좌우 대칭 맞추기 — 메뉴얼에만 있던 것을 대표 색상 바로 밑에 (2026-10-21 원장님)
    if (!isBrow && $("btnQuickSymmetry")) {
        var qSym = el("button", "mui-qsym", "⚖️ 좌우 대칭 맞추기");
        qSym.type = "button";
        qSym.addEventListener("click", function () { $("btnQuickSymmetry").click(); });
        quick.appendChild(qSym);
    }

    // 색상 바로 아래 자리 — 색을 고르고 이어서 진하기를 맞추는 흐름이다
    // 눈썹: 좌/우 수평 높이 동일하게 맞춤 — 메뉴얼 '좌우' 에만 있던 것을 대표 색상과 투명도 사이에 (2026-10-22 원장님)
    if (isBrow && $("btnSyncYLevel")) {
        var qLevel = el("button", "mui-qsym", "⚖️ 좌/우 수평 높이 동일하게 맞춤");
        qLevel.type = "button";
        qLevel.addEventListener("click", function () { $("btnSyncYLevel").click(); });
        quick.appendChild(qLevel);
    }
    var qColorSlot = el("div", "mui-qslot");
    quick.appendChild(qColorSlot);
    // 입술 마무리 — 매트(0) ~ 글로스(100) 조절바를 색 바로 아래에 (2026-11-20)
    if (!isBrow && $("lipTintSpreadRow")) borrow($("lipTintSpreadRow"), null, qColorSlot);   // 틴트립 그라데이션 (틴트립일 때만 보임)
    if (!isBrow && $("lipFinishRow")) borrow($("lipFinishRow"), null, qColorSlot);
    // 빛 방향 — 매트 ↔ 글로스 바로 아래 (2026-11-20)
    if (!isBrow && $("lipLightRow")) borrow($("lipLightRow"), null, qColorSlot);

    quick.appendChild(qhead(isBrow ? "모양 빠른 조절" : "입술 볼륨"));

    // 빌려 온 행이 들어올 자리 (전환 버튼보다 위)
    var qSlot = el("div", "mui-qslot");
    quick.appendChild(qSlot);

    if (isBrow) {
        // 현장에서 실제로 만지는 네 가지. 나머지는 메뉴얼에 그대로 남는다.
        // 원래 눈썹이 진한 고객은 이것부터 낮춰야 디자인이 보인다 — 맨 위에 둔다.
        // 순서 (2026-10-11 원장님): 컬러 → 투명도 → 기존 눈썹 진하기 → 간격 → 길이 → 두께 → 각도 → 위아래
        // 색상 진하기(투명도)와 기존 눈썹 진하기는 고른 색 바로 아래에 붙인다.
        // 2026-12-02 김유미 원장님: 진하기 → 두께 · 위치 → 모양 흐름. 진하기 셋은 기존 눈썹 진하기 바로 다음에 모은다.
        borrow(rowOf("rngOpacity"), null, qColorSlot);
        borrow(rowOf("rngNatBrow"), "🔅 기존 눈썹 진하기 ", qColorSlot);
        borrow(rowOf("rngHead"), "🌱 앞머리 진하기 ", qColorSlot);
        borrow(rowOf("rngDeep"), "🖌️ 산·꼬리 진하기 ", qColorSlot);
        // 🩹 잔흔 지우기 — 진하기를 낮춰도 남는 자국을 바로 문질러 지우게 (2026-10-29 원장님)
        if ($("btnHealMode")) {
            var qHeal = el("button", "mui-qsym btn-heal-mode", "🩹 기존 눈썹 잔흔 지우기");
            qHeal.type = "button";
            qHeal.addEventListener("click", function () { $("btnHealMode").click(); });
            quick.insertBefore(qHeal, qColorSlot.nextSibling);   // 색 칸(투명도 · 기존 눈썹 진하기) 바로 다음
        }
        borrow(rowOf("rngSpacing"), "↔️ 눈썹 간격 ");
        borrow(rowOf("rngWidth"), "↔️ 길이 ");
        borrow(rowOf("rngHeight"), "↕️ 눈썹 두께 ");
        // 두께 · 위치 (2026-12-02): 눈썹 두께 다음에 위아래 위치 → 눈썹산 위치 → 눈썹산 두께 → 눈썹산 각진 정도.
        // 산 두께 · 각진 정도는 예전엔 남성 디자인에서만 보였는데 이제 모든 디자인에서 보인다.
        borrow(rowOf("rngVert"), "↕️ 위아래 위치 ");
        // 눈썹산 위치 — 골격에 따라 같은 디자인도 산이 달라 보인다. 눈동자 끝·눈꼬리 기준선을 보며 맞춘다.
        borrow(rowOf("rngPeak"), "⛰️ 눈썹산 위치 ");
        borrow(rowOf("rngArch"), "⛰️ 눈썹산 두께 ");
        borrow(rowOf("rngArchShape"), "🔺 눈썹산 각진 정도 ");
        borrow(rowOf("rngRot"), "↗️ 각도 ");
        borrow(rowOf("rngTail"), "↘️ 꼬리 내리기 ");
        // 고른 디자인 이름을 기억해 둔다 — 튜토리얼 · 저장 이름이 이것을 본다 (예전 남성 칸 코드에 같이 있던 것)
        window.addEventListener("message", function (ev) {
            var d = ev.data;
            if (d && d.type === "mui:brow" && d.key && window.CFG) window.CFG.design_key = d.key;
        });
    } else {
        fullnessRows().forEach(function (r) {
            qSlot.appendChild(r); qExtra.push(r);
        });
        // 입꼬리 오버립 — 윗입술·아랫입술 따로. 현장에서 자주 만지는 값이다.
        borrow(rowOf("rngCornerOverU"), "윗입술 입꼬리 오버립 ");
        borrow(rowOf("rngCornerOverL"), "아랫입술 입꼬리 오버립 ");
        // 틴트 투명도. 원래 조절바를 그대로 옮겨 와서 메뉴얼과 값이 이어진다.
        // (라벨을 바꾸지 않으므로 두 화면에서 같은 이름으로 보인다)
        borrow(rowOf("rngOpacity"), null, qTopSlot);
        // 기존 입술 진하기 — 틴트를 낮출 때 원래 입술색이 비치는 것을 덮는다 (2026-10-30 현장 피드백)
        borrow(rowOf("rngNatLip"), "🔅 기존 입술 진하기 ", qTopSlot);
        // 🩹 입술 경계 지우기 — 진하기를 낮춰도 남는 입술선을 문질러 지운다 (2026-10-30 원장님)
        if ($("btnLipHeal")) {
            var qLipHeal = el("button", "mui-qsym btn-lip-heal", "🩹 입술 경계 지우기");
            qLipHeal.type = "button";
            qLipHeal.addEventListener("click", function () { $("btnLipHeal").click(); });
            quick.insertBefore(qLipHeal, qTopSlot.nextSibling);   // 맨 위 칸(투명도 · 기존 입술 진하기) 바로 다음
        }
        // 💧 색소 조색 — 퀵에서는 메뉴얼의 [조색] 탭으로 바로 보낸다
        if ($("cardPigment")) {
            var qPig = el("button", "mui-qsym mui-qpig", "💧 색소 조색 (퍼마블랜드 · 최대 3색)");
            qPig.type = "button";
            qPig.addEventListener("click", function () {
                setUiMode("manual");
                var t = tabs.querySelector('[data-tab="mix"]');
                if (t) t.click();
            });
            quick.insertBefore(qPig, qSlot.nextSibling);
            window.addEventListener("bl:pig", function (e) {
                qPig.textContent = e.detail ? ("💧 조색 중 · " + e.detail) : "💧 색소 조색 (퍼마블랜드 · 최대 3색)";
            });
            // ⭐ 조색 즐겨찾기 — 퀵에서 한 번 눌러 바로 올린다 (2026-11-17 원장님 요청)
            var qFav = el("div", "mui-qfavs");
            qFav.hidden = true;
            quick.insertBefore(qFav, qPig.nextSibling);
            var drawFavs = function () {
                var list = typeof window.__blPigFavs === "function" ? window.__blPigFavs() : [];
                qFav.textContent = "";
                qFav.hidden = !list.length;
                list.forEach(function (f, i) {
                    var b = el("button", "mui-qfav" + (f.on ? " is-on" : ""));
                    b.type = "button";
                    var dot = el("i"); dot.style.background = f.css;
                    var nm = el("em"); nm.textContent = f.name;
                    b.appendChild(dot); b.appendChild(nm);
                    b.addEventListener("click", function () { window.__blPigApplyFav(i); });
                    qFav.appendChild(b);
                });
            };
            window.addEventListener("bl:pigfav", drawFavs);
            drawFavs();
        }
    }

    var qSwitch = el("button", "mui-qswitch", "🎚️ 메뉴얼로 전환해서 세부 조정");
    qSwitch.type = "button";
    qSwitch.addEventListener("click", function () { setUiMode("manual"); });
    quick.appendChild(qSwitch);

    function lendToQuick() {
        borrowed.forEach(function (r) {
            (r.slot || qSlot).appendChild(r.node);
            if (r.textNode && r.quick) r.textNode.nodeValue = r.quick;
        });
    }

    // ── 모드 전환 ───────────────────────────────────────────────────────
    var modeApplied = null;

    function syncQuick() {
        if (qColors && qColors.sync) qColors.sync();
        if (qTech && qTech.sync) qTech.sync();
        qExtra.forEach(function (n) { if (n.sync) n.sync(); });
    }

    /** @param silent 앱 셸이 시킨 전환이면 true (되돌려 알릴 필요가 없다) */
    /** 즐겨찾기 판: 담은 조절바를 메뉴얼 자리에서 잠깐 빌려 온다 (자리에는 표식을 남겨 그대로 돌려놓는다) */
    var favMarks = [];
    function favCollect() {
        favPane.textContent = "";
        favPane.appendChild(el("div", "mui-pane-title", "즐겨찾기 — 자주 쓰는 조절만"));
        var n = 0;
        favIds.forEach(function (id) {
            var input = document.getElementById(id);
            var row = input && input.closest(".ctrl-row");
            if (!row || !row.parentNode) return;
            var mark = document.createComment("mui-fav");
            row.parentNode.insertBefore(mark, row);
            favMarks.push({ row: row, mark: mark });
            favPane.appendChild(row);
            n++;
        });
        if (!n) {
            favPane.appendChild(el("div", "mui-favempty",
                "아직 담은 조절이 없습니다.<br><b>메뉴얼</b>에서 자주 쓰는 조절바 이름 줄의 <b>☆</b> 를 누르면 여기에 모입니다."));
        } else {
            favPane.appendChild(el("div", "mui-favhint", "☆ 를 다시 누르면 즐겨찾기에서 빠집니다. 더 담으려면 메뉴얼에서 ☆"));
        }
    }
    function favReturn() {
        favMarks.forEach(function (m) { if (m.mark.parentNode) { m.mark.parentNode.insertBefore(m.row, m.mark); m.mark.parentNode.removeChild(m.mark); } });
        favMarks = [];
    }

    function setUiMode(mode, silent) {
        mode = mode === "manual" ? "manual" : mode === "fav" ? "fav" : "quick";
        if (mode === modeApplied) { if (mode === "quick") syncQuick(); return; }
        if (modeApplied === "fav") favReturn();
        modeApplied = uiMode = mode;

        if (mode === "quick") { lendToQuick(); syncQuick(); }
        else giveBack();
        if (mode === "fav") favCollect();

        sheet.classList.toggle("is-quick", mode === "quick");
        sheet.classList.toggle("is-fav", mode === "fav");
        mbQuick.classList.toggle("is-active", mode === "quick");
        mbManual.classList.toggle("is-active", mode === "manual");
        mbFav.classList.toggle("is-active", mode === "fav");
        setSnap("half");
        favPane.scrollTop = 0;

        // 즐겨찾기는 편집 화면 안에서만 쓰는 보기라 앱 셸에는 알리지 않는다 (앱 셸은 퀵 · 메뉴얼만 안다)
        if (!silent && mode !== "fav") {
            try { window.parent.postMessage({ type: "mui:mode", mode: mode }, "*"); } catch (e) {}
        }
    }

    // 되돌리기·초기화를 누르면 색상도 함께 되돌아간다. 칩 표시를 다시 맞춘다.
    actions.addEventListener("click", function () { setTimeout(syncQuick, 0); });

    mbQuick.addEventListener("click", function () { setUiMode("quick"); });
    mbManual.addEventListener("click", function () { setUiMode("manual"); });
    mbFav.addEventListener("click", function () { setUiMode("fav"); });

    // 앱 셸(부위 선택 화면)의 퀵/메뉴얼 탭에서 바꿨을 때
    window.addEventListener("message", function (e) {
        var d = e.data;
        if (d && d.type === "mui:setMode") { setUiMode(d.mode, true); return; }
        // 앱 셸이 '지금 작업을 다른 부위로 넘길 그림' 을 달라고 한다
        if (d && d.type === "mui:capture") {
            var url = null;
            try {
                if (typeof window.__blCapture === "function") url = window.__blCapture();
            } catch (err) { url = null; }
            // 목록에서 알아볼 이름 — 눈썹은 디자인 이름, 입술은 색 이름
            var label = "";
            try {
                if (isBrow) {
                    label = (window.CFG && window.CFG.safe_design_name) || "";
                } else {
                    var on = document.querySelector(".color-chip.active[data-color]");
                    var pig = typeof window.__blPigLabel === "function" ? window.__blPigLabel() : "";
                    label = pig || (on ? on.textContent.trim() : "");
                }
            } catch (err) {}
            try {
                window.parent.postMessage(
                    { type: "mui:captured", part: KIND, dataUrl: url, label: label }, "*");
            } catch (err) {}
            return;
        }
        // 앱 셸이 새 디자인을 구워 보냈다 — 밑그림만 갈아 끼운다
        if (d && d.type === "mui:brow") {
            if (typeof window.__blSwapBrow === "function") {
                window.__blSwapBrow(d.l_b64, d.r_b64, d.name);
            }
            if (qStrip && d.key) qStrip.mark(d.key);
        }
    });

    // 색상을 메뉴얼 쪽에서 바꿔도 퀵 칩에 반영되어야 한다
    (function () {
        var sel = isBrow ? $("selectColorPreset") : null;
        if (sel) { sel.addEventListener("change", syncQuick); return; }
        document.querySelectorAll(".color-chip[data-color]").forEach(function (c) {
            c.addEventListener("click", function () { setTimeout(syncQuick, 0); });
        });
    })();

    // 퀵으로 처음 들어올 때 입술은 '결과'를 보여준다.
    // 시술선은 디자인을 잡을 때 필요한 안내선이라, 고객에게 보여주는
    // 화면에서는 걷어내고 색이 채워진 입술만 남긴다.
    // (한 번만 맞춰 준다 — 이후에 원장님이 켜고 끈 것을 되돌리지 않는다)
    if (!isBrow) {
        var line = $("btnToggleDesignLine");
        var fill = $("btnToggleFillTint");
        if (uiMode === "quick") {
            if (line && line.classList.contains("active")) line.click();
            if (fill && !fill.classList.contains("active")) fill.click();
        }
    }

    setUiMode(uiMode, true);


    // ── 6. 바텀시트 드래그 ──────────────────────────────────────────────
    var SNAPS = ["peek", "half", "full"];

    /** 시트가 실제로 가리는 높이만큼 무대 아래에 여백을 줘서, 사진이 '보이는
     *  영역'의 한가운데 오도록 한다. (사진 크기 자체는 건드리지 않는다) */
    function syncStagePadding() {
        // 가로 화면에서는 패널이 옆에 있으니 사진을 가리지 않는다
        if (document.documentElement.classList.contains("mui-land")) {
            stage.style.paddingBottom = "8px";
            return;
        }
        var top = sheet.getBoundingClientRect().top;
        var covered = Math.max(0, window.innerHeight - top);
        stage.style.paddingBottom = Math.max(8, Math.round(covered) + 8) + "px";
    }

    function setSnap(s) {
        sheet.setAttribute("data-snap", s);
        requestAnimationFrame(syncStagePadding);
    }

    // 시트 크기가 바뀔 때마다 여백을 다시 잡는다.
    //
    // 예전에는 transitionend 에만 기대고 있었다. 그런데 손으로 끄는 동안에는
    // transition 을 꺼두기 때문에(is-dragging) 그 이벤트가 아예 오지 않는다.
    // 시트를 활짝 폈다가 손으로 끌어내리면 여백이 '활짝 편 상태' 값으로 남아
    // 사진이 손톱만 하게 줄어든 채 돌아오지 않았다.
    // 크기 변화를 직접 지켜보면 어느 경로로 바뀌든 빠짐없이 따라간다.
    if (typeof ResizeObserver === "function") {
        new ResizeObserver(syncStagePadding).observe(sheet);
    }
    sheet.addEventListener("transitionend", syncStagePadding);
    window.addEventListener("resize", syncStagePadding);

    var dragStartY = null, dragStartSnap = null;

    function onDown(e) {
        dragStartY = (e.touches ? e.touches[0].clientY : e.clientY);
        dragStartSnap = sheet.getAttribute("data-snap");
        sheet.classList.add("is-dragging");
    }
    function onMove(e) {
        if (dragStartY == null) return;
        var y = (e.touches ? e.touches[0].clientY : e.clientY);
        var dy = y - dragStartY;
        var base = { peek: 2, half: 1, full: 0 }[dragStartSnap];
        var step = window.innerHeight * 0.18;
        var idx = base + (dy > step ? 1 : dy < -step ? -1 : 0);
        idx = Math.max(0, Math.min(2, idx));
        sheet.setAttribute("data-snap", SNAPS[2 - idx]);
        syncStagePadding();          // 끄는 도중에도 사진 자리를 따라가게
        e.preventDefault();
    }
    function onUp() {
        if (dragStartY == null) return;
        dragStartY = null;
        sheet.classList.remove("is-dragging");
        requestAnimationFrame(syncStagePadding);
    }

    handle.addEventListener("touchstart", onDown, { passive: true });
    handle.addEventListener("touchmove", onMove, { passive: false });
    handle.addEventListener("touchend", onUp);
    handle.addEventListener("mousedown", onDown);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    handle.addEventListener("click", function () {
        setSnap(sheet.getAttribute("data-snap") === "peek" ? "half" : "peek");
    });

    requestAnimationFrame(syncStagePadding);
    setTimeout(syncStagePadding, 350);

    // ── 7. 높이 보고 차단 ───────────────────────────────────────────────
    // 원본 notifyHeight() 는 문서 scrollHeight 를 부모에 보고해 iframe 을 늘린다.
    // 모바일 레이아웃은 시트 높이가 vh 기준이라, 늘어난 iframe → 커진 vh →
    // 더 큰 scrollHeight → 또 늘어남 …으로 되먹임이 걸린다(실제로 44,072px 까지 불어남).
    // 여기서는 한 화면에 고정하므로 그 메시지만 걸러낸다.
    var _post = window.parent.postMessage.bind(window.parent);
    window.parent.postMessage = function (msg) {
        if (msg && msg.type === "streamlit:setFrameHeight") return;
        return _post.apply(null, arguments);
    };

    /* ── 7.5 버튼 줄을 한 줄에 맞춘다 ─────────────────────────────────
     *
     * CSS 가 화면 폭에 따라 글자를 줄여 주지만, 그것만으로는 모자란다.
     * 버튼의 글자 수는 기기가 아니라 상황이 정하기 때문이다 — '다시실행'
     * 이 나타나거나 디자인 이름이 길면 같은 폭에서도 더 넓어진다.
     *
     * 그래서 실제로 재어 본다. 넘치면 --fit 을 한 단계씩 낮춰 다시 잰다.
     * 줄바꿈이나 잘림 대신 조금 작아지는 쪽을 고른 것이다. 상담 중에
     * 버튼이 안 보이는 것보다 작은 편이 낫다.
     */
    /** 자식들이 실제로 차지하는 폭. scrollWidth 는 못 쓴다 —
     *  넘쳐도 overflow 가 잘라 버리면 clientWidth 와 같은 값이 나온다. */
    function needWidth(row) {
        var cs = getComputedStyle(row);
        var gap = parseFloat(cs.columnGap) || parseFloat(cs.gap) || 0;
        var need = 0, n = 0;
        for (var i = 0; i < row.children.length; i++) {
            var k = row.children[i];
            var wpx = k.getBoundingClientRect().width;
            if (wpx <= 0) continue;                    // 숨겨진 버튼은 세지 않는다
            need += wpx;
            n++;
        }
        return need + gap * Math.max(0, n - 1);
    }

    /** 자식이 들어갈 수 있는 폭 (좌우 여백을 뺀 안쪽) */
    function availWidth(row) {
        var cs = getComputedStyle(row);
        return row.getBoundingClientRect().width
             - (parseFloat(cs.paddingLeft) || 0)
             - (parseFloat(cs.paddingRight) || 0);
    }

    /* 좁은 기기에서는 글자를 줄이기 **전에** 이름을 짧게 바꾼다.
     * 6~7px 로 쪼그라든 글자는 상담 중에 읽히지 않는다. 이름이 짧아지는
     * 편이 낫다 — 뜻은 남고 크기는 그대로다.
     *   0단계 원래 이름 · 1단계 말 줄이기 · 2단계 되돌리기/다시실행은 기호로 */
    var SHORT_LABELS = {
        "예상 디자인": ["디자인", "디자인"],
        "전체 초기화": ["초기화", "초기화"],
        "되돌리기":   ["되돌리기", "↶"],
        "다시실행":   ["다시실행", "↷"]
    };

    function tagLabels(row) {
        var bs = row.querySelectorAll("button");
        for (var i = 0; i < bs.length; i++) {
            var b = bs[i];
            if (b.hasAttribute("data-l0")) continue;
            if (b.children.length) continue;          // 아이콘이 든 버튼은 손대지 않는다
            var t = (b.textContent || "").trim();
            if (!t) continue;
            var sh = SHORT_LABELS[t];
            b.setAttribute("data-l0", t);
            b.setAttribute("data-l1", sh ? sh[0] : t);
            b.setAttribute("data-l2", sh ? sh[1] : t);
            // 기호만 남아도 길게 눌러 뜻을 알 수 있게
            if (sh && sh[1] !== t && !b.title) b.title = t;
        }
    }

    function setLabelLevel(row, lv) {
        var bs = row.querySelectorAll("button");
        for (var i = 0; i < bs.length; i++) {
            var b = bs[i];
            var want = b.getAttribute("data-l" + lv);
            if (want !== null && b.getAttribute("data-lv") !== String(lv)) { b.textContent = want; b.setAttribute("data-lv", String(lv)); }
        }
    }

    /**
     * @param floor    한 줄에 담으려고 줄여 볼 수 있는 한계
     * @param giveUp   그래도 못 담을 때 되돌릴 크기 (없으면 floor 에 둔다).
     *                 줄바꿈이 되는 줄에서는 바닥까지 줄여 봐야 읽기만 어려워진다.
     */
    function fitRow(row, floor, giveUp) {
        if (!row || !row.children.length) return;
        tagLabels(row);
        // 딱 맞게 줄이면 글꼴이 늦게 바뀌거나 소수점이 밀릴 때 다시 넘친다.
        // 2px 은 남겨 두고 맞춘다.
        row.style.setProperty("--fit", "1");
        for (var lv = 0; lv <= 2; lv++) {
            setLabelLevel(row, lv);
            if (needWidth(row) <= availWidth(row) - 2) return;
        }
        // 이름을 다 줄여도 모자라는 아주 좁은 기기에서만 글자를 줄인다
        for (var f = 0.96; f >= floor; f -= 0.03) {
            row.style.setProperty("--fit", String(Math.round(f * 100) / 100));
            if (needWidth(row) <= availWidth(row) - 2) return;
        }
        if (giveUp) row.style.setProperty("--fit", String(giveUp));
    }

    var fitJob = 0, fitWatch = null;
    function fitBars() {
        if (fitJob) cancelAnimationFrame(fitJob);
        fitJob = requestAnimationFrame(function () {
            fitJob = 0;
            // 이름을 바꾸면 관찰자가 우리를 다시 부른다. 재는 동안은 떼어 둔다.
            if (fitWatch) fitWatch.disconnect();
            fitRow(topbar, 0.82);
            // 칩 줄은 줄바꿈이 되므로, 조금 줄여 한 줄에 들어가면 그것으로 좋고
            // 안 되면 억지로 더 줄이지 않고 다음 줄로 넘긴다.
            fitRow(chips, 0.80, 0.92);
            if (fitWatch) watchBars();
        });
    }

    fitBars();
    // 웹폰트가 늦게 오면 글자 폭이 달라진다. 몇 번 더 재어 본다.
    [60, 200, 500, 1000].forEach(function (ms) { setTimeout(fitBars, ms); });
    window.addEventListener("resize", fitBars);
    window.addEventListener("orientationchange", function () { setTimeout(fitBars, 250); });

    // 퀵 ↔ 메뉴얼을 오가면 버튼이 드나든다. 그때마다 다시 잰다.
    function watchBars() {
        fitWatch.observe(topbar, { childList: true, subtree: true, characterData: true });
        fitWatch.observe(chips, { childList: true, subtree: true, characterData: true });
    }
    if (window.MutationObserver) {
        fitWatch = new MutationObserver(fitBars);
        watchBars();
    }

    // ── 8. 부모(앱 셸)에 준비 완료 알림 → iframe 높이 고정 ──────────────
    try {
        // 띄울 때 심어 준 번호를 그대로 돌려준다. 앱 셸이 이 번호로
        // '이미 내려간 화면이 뒤늦게 보낸 신호' 를 걸러낸다.
        _post({ type: "mui:ready", gen: (window.CFG && window.CFG.mount_gen) || 0 }, "*");
    } catch (e) { /* 무시 */ }
})();
