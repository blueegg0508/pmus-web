(function() {
        const canvas = document.getElementById('dragCanvas');
        const ctx = canvas.getContext('2d');

        const rawLImg = new Image();
        const rawRImg = new Image();
        const bgImg = new Image();
        // 편집하지 않은 맨얼굴. '시술 전' 비교와, 다른 부위로 넘겨줄 그림을
        // 만들 때 쓴다. bg_b64 는 입술 작업이 이미 얹힌 사진일 수 있다.
        let origImg = new Image();
        /** 그리는 동안 배경을 잠시 바꿔치기할 때 쓴다 (맨얼굴로 굽기) */
        let captureBg = null;

        function onAnyImageLoaded() {
            invalidateBgFilter();
            if (bgImg.naturalWidth && bgImg.naturalHeight) {
                if (canvas.width !== bgImg.naturalWidth || canvas.height !== bgImg.naturalHeight) {
                    canvas.width = bgImg.naturalWidth;
                    canvas.height = bgImg.naturalHeight;
                }
            }
            updateFilteredBg();
            updateGuideRatios();
            requestDraw();
        }

        /**
         * 가이드선 슬라이더를 현재 값에 맞춘다.
         *
         * 원래 setupControls() 안에 있어서 바깥 스코프인 applyStateSnapshot()
         * 에서는 보이지 않았다. 되돌리기/다시실행을 누르면 여기서
         * ReferenceError 가 나 바로 다음 줄의 draw() 까지 가지 못했고,
         * 그래서 슬라이더 값만 되돌아가고 사진은 그대로였다.
         * (초기화 버튼은 setupControls() 안에 있어 정상 동작했다)
         */
        /* 저장 파일 이름. downloadHistoryItem() 이 바깥 스코프라 여기 둔다.
           (setupControls() 안에 있으면 히스토리 카드 저장에서 보이지 않는다) */
        /* 안내 문구. downloadHistoryItem() 이 바깥 스코프에서 부르는데
           setupControls() 안에 있어 ReferenceError 가 났다. 그 예외를
           빈 catch 가 삼키면서 두 번째 저장 경로까지 실행돼, 히스토리
           카드에서 저장할 때마다 같은 사진이 두 장씩 들어갔다. */
        function showToast(msg) {
            let toast = document.getElementById('appToast');
            if (!toast) {
                toast = document.createElement('div');
                toast.id = 'appToast';
                toast.className = 'toast-msg';
                document.body.appendChild(toast);
            }
            toast.textContent = msg;
            toast.classList.add('show');
            setTimeout(() => toast.classList.remove('show'), 2200);
        }

        function getDownloadFilename(prefix) {
            const now = new Date();
            const pad = function(n) { return String(n).padStart(2, '0'); };
            const dStr = now.getFullYear() + pad(now.getMonth()+1) + pad(now.getDate()) + '_' + 
                         pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds());
            return prefix + '_' + dStr + '.png';
        }

        function syncGuideSliders() {
            const elL1 = document.getElementById('rngGuideL1');
            const elL2 = document.getElementById('rngGuideL2');
            const elL3 = document.getElementById('rngGuideL3');
            const elR1 = document.getElementById('rngGuideR1');
            const elR2 = document.getElementById('rngGuideR2');
            const elR3 = document.getElementById('rngGuideR3');
            const elH1 = document.getElementById('rngGuideH1');
            const elH2 = document.getElementById('rngGuideH2');
            const elH3 = document.getElementById('rngGuideH3');
            const elLW = document.getElementById('rngGuideLineWidth');
            const elLO = document.getElementById('rngGuideLineOpacity');

            if (elL1) { elL1.value = guideL1; document.getElementById('valGuideL1').innerText = (guideL1 > 0 ? '+' : '') + Math.round(guideL1) + '%'; }
            if (elL2) { elL2.value = guideL2; document.getElementById('valGuideL2').innerText = (guideL2 > 0 ? '+' : '') + Math.round(guideL2) + '%'; }
            if (elL3) { elL3.value = guideL3; document.getElementById('valGuideL3').innerText = (guideL3 > 0 ? '+' : '') + Math.round(guideL3) + '%'; }
            if (elR1) { elR1.value = guideR1; document.getElementById('valGuideR1').innerText = (guideR1 > 0 ? '+' : '') + Math.round(guideR1) + '%'; }
            if (elR2) { elR2.value = guideR2; document.getElementById('valGuideR2').innerText = (guideR2 > 0 ? '+' : '') + Math.round(guideR2) + '%'; }
            if (elR3) { elR3.value = guideR3; document.getElementById('valGuideR3').innerText = (guideR3 > 0 ? '+' : '') + Math.round(guideR3) + '%'; }
            if (elH1) { elH1.value = guideH1; document.getElementById('valGuideH1').innerText = (guideH1 > 0 ? '+' : '') + Math.round(guideH1) + '%'; }
            if (elH2) { elH2.value = guideH2; document.getElementById('valGuideH2').innerText = (guideH2 > 0 ? '+' : '') + Math.round(guideH2) + '%'; }
            if (elH3) { elH3.value = guideH3; document.getElementById('valGuideH3').innerText = (guideH3 > 0 ? '+' : '') + Math.round(guideH3) + '%'; }
            if (elLW) { elLW.value = guideLineWidth; document.getElementById('valGuideLineWidth').innerText = guideLineWidth.toFixed(1) + 'px'; }
            if (elLO) { elLO.value = guideLineOpacity; document.getElementById('valGuideLineOpacity').innerText = Math.round(guideLineOpacity) + '%'; }
        }

        function updateGuideRatios() {
            const gL = browGeom('left'), gR = browGeom('right');
            const targetW = gL.w;
            const targetH = (gL.h + gR.h) / 2.0;

            // 좌측 세로선
            const lDist1 = Math.abs(guideL2 - guideL1) * (targetW / 100.0);
            const lDist2 = Math.abs(guideL3 - guideL2) * (targetW / 100.0);
            const lTotal = lDist1 + lDist2;
            if (lTotal > 0) {
                const lPct1 = (lDist1 / lTotal) * 100;
                const lPct2 = (lDist2 / lTotal) * 100;
                const lRatio = (lDist1 > 0 && lDist2 > 0) ? (lDist2 / lDist1).toFixed(2) : '1.00';
                const elBadgeL = document.getElementById('badgeRatioLeft');
                const elInfoL = document.getElementById('infoDistLeft');
                if (elBadgeL) elBadgeL.textContent = `비율 ${Math.round(lPct1)}% : ${Math.round(lPct2)}% (1:${lRatio})`;
                if (elInfoL) elInfoL.textContent = `구간1: ${Math.round(lDist1)}px (${lPct1.toFixed(1)}%) | 구간2: ${Math.round(lDist2)}px (${Math.round(lPct2)}%)`;
            }

            // 우측 세로선
            const rDist1 = Math.abs(guideR2 - guideR1) * (gR.w / 100.0);
            const rDist2 = Math.abs(guideR3 - guideR2) * (gR.w / 100.0);
            const rTotal = rDist1 + rDist2;
            if (rTotal > 0) {
                const rPct1 = (rDist1 / rTotal) * 100;
                const rPct2 = (rDist2 / rTotal) * 100;
                const rRatio = (rDist1 > 0 && rDist2 > 0) ? (rDist2 / rDist1).toFixed(2) : '1.00';
                const elBadgeR = document.getElementById('badgeRatioRight');
                const elInfoR = document.getElementById('infoDistRight');
                if (elBadgeR) elBadgeR.textContent = `비율 ${Math.round(rPct1)}% : ${Math.round(rPct2)}% (1:${rRatio})`;
                if (elInfoR) elInfoR.textContent = `구간1: ${Math.round(rDist1)}px (${Math.round(rPct1)}%) | 구간2: ${Math.round(rDist2)}px (${Math.round(rPct2)}%)`;
            }

            // 가로선 (높이 구간)
            const hDist1 = Math.abs(guideH2 - guideH1) * (targetH / 100.0);
            const hDist2 = Math.abs(guideH3 - guideH2) * (targetH / 100.0);
            const hTotal = hDist1 + hDist2;
            if (hTotal > 0) {
                const hPct1 = (hDist1 / hTotal) * 100;
                const hPct2 = (hDist2 / hTotal) * 100;
                const hRatio = (hDist1 > 0 && hDist2 > 0) ? (hDist2 / hDist1).toFixed(2) : '1.00';
                const elBadgeH = document.getElementById('badgeRatioH');
                const elInfoH = document.getElementById('infoDistH');
                if (elBadgeH) elBadgeH.textContent = `비율 ${Math.round(hPct1)}% : ${Math.round(hPct2)}% (1:${hRatio})`;
                if (elInfoH) elInfoH.textContent = `상단: ${Math.round(hDist1)}px (${Math.round(hPct1)}%) | 하단: ${Math.round(hDist2)}px (${Math.round(hPct2)}%)`;
            }
        }
        // ⬆ [모바일 이식 수정] 원본에서는 setupControls() 내부에 정의돼 있어
        //   형제 함수 onAnyImageLoaded() 가 호출할 때 ReferenceError 가 났고,
        //   그 여파로 바로 다음의 requestDraw() 까지 실행되지 않았습니다.
        //   의존성이 전부 IIFE 최상위 변수라 이 위치로 올려 해결했습니다.


        bgImg.onload = onAnyImageLoaded;
        rawLImg.onload = onAnyImageLoaded;
        rawRImg.onload = onAnyImageLoaded;

        bgImg.src = CFG.bg_b64;
        // 이어 그릴 밑그림이 없으면 맨얼굴과 배경이 같은 사진이다.
        // 그때 두 번 풀어 두면 사진 한 장 분량(수 MB)을 괜히 더 쓴다.
        if (CFG.orig_b64 && CFG.orig_b64 !== CFG.bg_b64) {
            origImg.onload = onAnyImageLoaded;
            origImg.src = CFG.orig_b64;
        } else {
            origImg = bgImg;
        }

        // ── 다른 부위로 넘겨줄 그림 굽기 ──────────────────────────────
        // 맨얼굴 위에 '지금 이 눈썹만' 얹은 한 장을 만든다. 입술을 편집할 때
        // 이 그림이 배경이 되어 두 시술이 한 화면에 같이 보인다.
        //
        // 사진 확대·이동은 잠시 되돌린다. 그것까지 구워 넣으면 입술 쪽 좌표와
        // 어긋나 두 작업이 서로 다른 자리에 놓인다.
        window.__blCapture = function () {
            const pz = curImgZoom, px = curImgPanX, py = curImgPanY, pb = captureBg;
            try {
                if (origImg.complete && (origImg.naturalWidth || origImg.width) > 0) {
                    captureBg = origImg;
                }
                curImgZoom = 100; curImgPanX = 0; curImgPanY = 0;
                bgFilterDirty = true;
                draw();
                // toDataURL 은 실패해도 예외 없이 "data:," 를 주는 기기가 있다.
                // 그대로 넘기면 2차 편집이 백지로 시작한다.
                const url = canvas.toDataURL('image/jpeg', 0.92);
                return (url && url.length > 128) ? url : null;
            } catch (e) {
                console.warn('눈썹 굽기 실패', e);
                return null;
            } finally {
                captureBg = pb; curImgZoom = pz; curImgPanX = px; curImgPanY = py;
                bgFilterDirty = true;
                draw();
            }
        };
        /**
         * 기법 A ↔ B 비교 (2026-10-30 원장님): 지금 디자인을 확대 · 이동 없이 그린 사본.
         * 가이드선 · 드래그 상자 · 지우개 동그라미는 빼고, 지금 보이는 배경(흐리기 · 잔흔 지우기 포함) 그대로.
         */
        window.__blSnap = function () {
            const pz = curImgZoom, px = curImgPanX, py = curImgPanY, pd = isDragging, pg = peakGuideUntil,
                  pe = isErasing, s3 = show3Guides, sh = showHGuides;
            try {
                curImgZoom = 100; curImgPanX = 0; curImgPanY = 0;
                isDragging = false; peakGuideUntil = 0; isErasing = false; show3Guides = false; showHGuides = false;
                draw();
                const c = document.createElement('canvas');
                c.width = canvas.width; c.height = canvas.height;
                c.getContext('2d').drawImage(canvas, 0, 0);
                return c;
            } catch (e) {
                return null;
            } finally {
                curImgZoom = pz; curImgPanX = px; curImgPanY = py; isDragging = pd; peakGuideUntil = pg;
                isErasing = pe; show3Guides = s3; showHGuides = sh;
                draw();
            }
        };
        /** 지금 기법 이름 — 디자인 · 색 (비교 화면 위 이름표) */
        window.__blTech = function () {
            const sel = document.getElementById('selectColorPreset');
            let cn = '';
            if (sel && sel.selectedIndex >= 0 && sel.value !== 'custom') cn = sel.options[sel.selectedIndex].text;
            return (CFG.safe_design_name || '눈썹 디자인') + (cn ? ' · ' + cn : '');
        };

        // new Image() 는 문서에 붙어 있지 않아 실패해도 창까지 안 올라온다.
        // 그대로 두면 눈썹만 안 보이고 아무 흔적이 없다. 직접 알린다.
        rawLImg.onerror = function () {
            if (window.__blReport) window.__blReport("그림", "왼쪽 눈썹 그림을 못 읽었습니다");
        };
        rawRImg.onerror = function () {
            if (window.__blReport) window.__blReport("그림", "오른쪽 눈썹 그림을 못 읽었습니다");
        };
        rawLImg.src = CFG.l_b64;
        rawRImg.src = CFG.r_b64;

        // ── 편집 중 디자인 갈아 끼우기 ────────────────────────────────
        // 퀵에서 다른 눈썹을 고르면 앱 셸이 지금 설정 그대로 새 디자인을
        // 구워서 보낸다. 여기서는 밑그림만 바꿔 끼운다.
        // 자리·크기·기울기·색은 전부 이 아래 변수들이 들고 있으므로
        // 다시 그리기만 하면 지금까지 맞춘 값이 그대로 이어진다.
        window.__blSwapBrow = function (lSrc, rSrc, name) {
            if (!lSrc || !rSrc) return;
            // 색·꼬리두께를 미리 구워 둔 판은 이전 디자인 것이라 버린다
            for (const k in tintCache) delete tintCache[k];
            if (name) CFG.safe_design_name = name;
            rawLImg.onload = onAnyImageLoaded;
            rawRImg.onload = onAnyImageLoaded;
            rawLImg.src = lSrc;
            rawRImg.src = rSrc;
        };

        // 초기 위치
        const initLX = CFG.left_center_x;
        const initLY = CFG.left_center_y;
        const initRX = CFG.right_center_x;
        const initRY = CFG.right_center_y;

        let leftPos = { x: initLX, y: initLY };
        let rightPos = { x: initRX, y: initRY };

        let isDragging = false;
        let startX, startY;
        let browMoveTarget = 'both'; // 'both' | 'auto' | 'left' | 'right'
        let activeBrowDrag = 'both'; // 'both' | 'left' | 'right'
        /** 눈썹 한쪽만 찍은 사진이면 그쪽 하나만 그리고 옮긴다 (2026-11-30) */
        const ONE = (CFG.single_side === 'left' || CFG.single_side === 'right') ? CFG.single_side : null;

        function determineActiveBrowDrag(pos) {
            if (ONE) return ONE;
            if (browMoveTarget === 'both') return 'both';
            if (browMoveTarget === 'left') return 'left';
            if (browMoveTarget === 'right') return 'right';
            if (browMoveTarget === 'auto') {
                const lx = browGeom('left').x;
                const rx = browGeom('right').x;
                const distL = Math.hypot(pos.x - lx, pos.y - leftPos.y);
                const distR = Math.hypot(pos.x - rx, pos.y - rightPos.y);
                return (distL <= distR) ? 'left' : 'right';
            }
            return 'both';
        }

        // 조절 파라미터 상태
        let curScale = 100;
        let curWidth = 100;
        let curHeight = 100;
        let curRot = 0;
        let curSpacing = 0;
        /** 눈썹을 위아래로 옮긴 양. 값 자체가 아니라 '지금까지 옮긴 만큼' 이라,
         *  손으로 끌어 옮겨도 이 값과 어긋나지 않는다. */
        let curVert = 0;
        let curOpacity = 85;
        /** 고객의 원래 눈썹 진하기. 100 = 사진 그대로, 0 = 눈썹 자리를 피부로 덮음.
         *  원래 눈썹이 진하면 디자인 눈썹이 묻혀 상담이 어려워 흐리게 한다. */
        let curNatBrow = 100;
        let curLRot = 0;
        let curRRot = 0;
        let curRound = 0;
        /** 🌱 앞머리 진하기 (2026-10-27 현장 피드백) — 100 = 디자인 그대로, 낮추면 앞머리가 그라데이션처럼 흐려진다 */
        let curHead = 100;
        /** 🖌️ 산~꼬리 진하기 (2026-11-02 원장님) — 0 = 디자인 그대로, 올리면 눈썹산부터 꼬리 끝으로 갈수록
         *  그라데이션으로 진해진다 (시술 때 산 뒤를 더 채워 넣는 느낌) */
        let curDeep = 0;
        /** ↘️ 꼬리 내리기 — 앞머리·산은 그대로 두고 산~꼬리만 아래(+) / 위(-) 로 휜다. 눈썹 폭의 % */
        let curTail = 0;
        /** ⛰️ 산 두께 (-50~100) · 🔺 산 모양 (-100 둥글게 ~ 100 각지게) — 아랫선은 그대로, 윗선만 (2026-11-25) */
        let curArch = 0;
        let curArchShape = 0;
        /** 🧽 디자인 지우개 — 눈썹마다 지운 자리 [u, v, r] (눈썹 상자 기준 비율, 가운데가 0) */
        let eraseMarks = { left: [], right: [] };
        let eraseMode = false;
        let eraseSize = 3;          // 1~5
        let isErasing = false;
        let eraseCursor = null;     // 지우는 동안 손가락 자리에 동그라미
        /** 🩹 잔흔 지우기 (2026-10-29) — 사진(고객 원래 눈썹)의 남은 자국을 붓으로 문질러 주변 피부로 메운다.
         *  [x, y, r] 는 사진 픽셀 자리. '시술 전' 화면은 원본 그대로다. */
        let healMarks = [];
        let healMode = false;
        let healSize = 3;

        // 왼쪽·오른쪽 눈썹 따로 맞추기 — 타고난 비대칭 얼굴은 같은 값이면 오히려 어색하다.
        // 아래는 '함께' 값에 더하는 차이다. [왼쪽]/[오른쪽] 을 고른 채 조절바를 움직이면
        // 그쪽 차이만 바뀌고, [함께] 로 움직이면 두 눈썹이 그 차이를 지닌 채 같이 바뀐다.
        function zeroSide() { return { scale: 0, width: 0, height: 0, rot: 0, spacing: 0, vert: 0, opacity: 0, round: 0, peak: 0, head: 0, tail: 0, deep: 0, arch: 0, archShape: 0 }; }

        // ⛰️ 눈썹산 위치 — 눈썹 폭의 % 만큼 산을 앞(-) / 뒤(+) 로 옮긴다. 앞머리·꼬리 끝은 그대로.
        let curPeak = 0;
        let peakGuideUntil = 0;           // 조절바를 만진 뒤 잠깐 기준선(눈동자 끝·눈꼬리)을 보여 준다
        const peakInfoCache = new Map();  // 디자인 그림별 산 자리
        /** 디자인 그림에서 눈썹산(윗선이 가장 높은 곳)의 가로 위치와 그 높이 (0~1) */
        function peakInfo(img) {
            const key = img.src || img;
            if (peakInfoCache.has(key)) return peakInfoCache.get(key);
            let info = { x: 0.5, top: 0.2 };
            try {
                const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
                const c = document.createElement('canvas'); c.width = w; c.height = h;
                const g = c.getContext('2d'); g.drawImage(img, 0, 0);
                const d = g.getImageData(0, 0, w, h).data;
                let maxA = 0;
                for (let i = 3; i < d.length; i += 4) if (d[i] > maxA) maxA = d[i];
                const thr = maxA * 0.35;
                let x0 = -1, x1 = -1;
                const top = new Array(w).fill(h);
                for (let x = 0; x < w; x++) {
                    for (let y = 0; y < h; y++) {
                        if (d[(y * w + x) * 4 + 3] > thr) { top[x] = y; if (x0 < 0) x0 = x; x1 = x; break; }
                    }
                }
                if (x0 >= 0) {
                    // 윗선을 고르게 편 뒤 가운데 쪽(양 끝 15% 제외)에서 가장 높은 곳
                    const k = Math.max(2, Math.round((x1 - x0) * 0.04));
                    let best = -1, bestY = h;
                    for (let x = Math.round(x0 + (x1 - x0) * 0.15); x <= x1 - (x1 - x0) * 0.15; x++) {
                        let s = 0, n = 0;
                        for (let j = -k; j <= k; j++) { const t = top[x + j]; if (t < h) { s += t; n++; } }
                        const y = n ? s / n : h;
                        if (y < bestY) { bestY = y; best = x; }
                    }
                    if (best >= 0) info = { x: best / w, top: bestY / h, x0: x0 / w, x1: x1 / w };
                }
            } catch (e) {}
            peakInfoCache.set(key, info);
            return info;
        }
        const shapeCache = new Map();
        /**
         * 앞머리 진하기 · 꼬리 내리기 (2026-10-27 현장 피드백).
         *  · 앞머리 진하기: 앞머리 끝에서 눈썹 폭의 45% 까지 진하기를 부드럽게 낮춘다 (산 · 꼬리는 그대로).
         *  · 꼬리 내리기: 산에서 꼬리 끝으로 갈수록 세로로 더 많이 옮긴다 (앞머리 · 산은 제자리).
         * 꼬리가 상자 밖으로 나가지 않게 위아래 여백(_pad)을 붙여 돌려준다.
         */
        function shapeExtra(src, rawImg, g, tailLeft, key) {
            if (g.head >= 100 && !g.tail && !(g.deep > 0)) return src;
            const ck = key + '|' + g.peak + '|' + g.head + '|' + g.tail + '|' + g.deep;
            if (shapeCache.has(ck)) return shapeCache.get(ck);
            const info = peakInfo(rawImg);
            const w = src.width, h = src.height;
            const x0 = (info.x0 || 0) * w, x1 = (info.x1 || 1) * w, span = Math.max(1, x1 - x0);
            const p = clampN(info.x + (tailLeft ? -1 : 1) * g.peak / 100 * span / w, 0.05, 0.95) * w;
            const dMax = g.tail / 100 * span * 0.5;
            const pad = g.tail ? Math.ceil(Math.abs(dMax)) + 2 : 0;
            let out;
            if (g.tail) {
                // 세로줄마다 내릴 양만큼 원본을 위에서 읽어 온다 (픽셀 직접 — 겹침 · 줄무늬 없음)
                const dyAt = new Float32Array(w);
                for (let x = 0; x < w; x++) {
                    const cx = x + 0.5;
                    let t = tailLeft ? (p - cx) / Math.max(1, p - x0) : (cx - p) / Math.max(1, x1 - p);
                    dyAt[x] = dMax * Math.pow(clampN(t, 0, 1.2), 1.6);
                }
                out = warpPixels(src, w, h + pad * 2, (xd, yd) => [xd, yd - pad - dyAt[Math.min(w - 1, Math.floor(xd))]]);
            } else {
                out = document.createElement('canvas'); out.width = w; out.height = h + pad * 2;
                out.getContext('2d').drawImage(src, 0, pad);
            }
            const o = out.getContext('2d');
            if (g.head < 100) {
                // 앞머리 끝(꼬리 반대쪽)에서 안쪽으로 진하기를 올린다
                const lo = g.head / 100;
                const hx = tailLeft ? x1 : x0, ex = tailLeft ? x1 - span * 0.45 : x0 + span * 0.45;
                const gr = o.createLinearGradient(hx, 0, ex, 0);
                for (let k = 0; k <= 6; k++) {
                    const t = k / 6, sm = t * t * (3 - 2 * t);
                    gr.addColorStop(t, 'rgba(0,0,0,' + (lo + (1 - lo) * sm).toFixed(3) + ')');
                }
                o.globalCompositeOperation = 'destination-in';
                o.fillStyle = gr;
                o.fillRect(0, 0, w, h + pad * 2);
                o.globalCompositeOperation = 'source-over';
            }
            if (g.deep > 0) {
                // 눈썹산에서 꼬리 끝으로 갈수록 같은 그림을 '곱하기' 로 한 겹 더 얹는다 —
                // 털이 있는 자리만 진해지고(빈 피부는 그대로), 결 · 모양은 바뀌지 않는다.
                // 50 까지 한 겹, 그 위로는 두 겹째가 더해진다.
                const ex = tailLeft ? x0 : x1, run = ex - p;
                const layer = document.createElement('canvas'); layer.width = w; layer.height = h + pad * 2;
                const lg = layer.getContext('2d');
                const passes = [Math.min(1, g.deep / 50), Math.max(0, (g.deep - 50) / 50)];
                passes.forEach(function (s) {
                    if (s <= 0) return;
                    lg.globalCompositeOperation = 'copy';
                    lg.drawImage(out, 0, 0);
                    lg.globalCompositeOperation = 'destination-in';
                    const gr = lg.createLinearGradient(p, 0, p + run * 0.75, 0);   // 산에서 시작, 꼬리 쪽 3/4 지점부터 끝까지 가장 진하게
                    for (let k = 0; k <= 6; k++) {
                        const t = k / 6, sm = t * t * (3 - 2 * t);
                        gr.addColorStop(t, 'rgba(0,0,0,' + (s * sm).toFixed(3) + ')');
                    }
                    lg.fillStyle = gr;
                    lg.fillRect(0, 0, w, h + pad * 2);
                    o.globalCompositeOperation = 'multiply';
                    o.drawImage(layer, 0, 0);
                    o.globalCompositeOperation = 'source-over';
                });
                layer.width = 0; layer.height = 0;
            }
            out._pad = pad;
            if (shapeCache.size > 16) shapeCache.clear();
            shapeCache.set(ck, out);
            return out;
        }
        /**
         * ⛰️ 산 두께 · 🔺 산 모양 (2026-11-25 브로우리스트 김유미 원장님 — 주로 남성 눈썹)
         *   "남자는 산 부분 두께가 두꺼워져야 할 때가 있고, 여자는 산이 더 얇아져야 할 때도 있다.
         *    아래로는 넓어지면 안 되고, 앞쪽도 두꺼워지면 안 된다. 눈썹산도 둥글고 뾰족하고."
         * 그래서 세로줄마다 아랫선은 제자리에 두고 윗선만 움직인다.
         *   · 산 두께 (arch, -50~100): 산을 가운데로 윗선을 올린다(+) / 내린다(-).
         *     앞머리 쪽은 산에서 60% 만 가도 0 이 된다 — 앞머리는 그대로.
         *   · 산 모양 (archShape, -100~100): + 각지게 — 산 꼭짓점 높이는 그대로 두고 어깨를 눌러 꺾인 각을,
         *     - 둥글게 — 어깨를 채워 둥근 아치를 만든다. (둥근 곡선 ↔ 삼각형 곡선의 차이만큼 옮긴다)
         * 위로 늘어난 만큼 위아래 여백(_pad)을 붙여 돌려준다 (drawBrowImg 가 여백을 알고 그린다).
         */
        const archCache = new Map();
        function archWarp(src, g, tailLeft, key) {
            const A = g.arch || 0, S = g.archShape || 0;
            if (!A && !S) return src;
            const ck = key + '|' + g.peak + '|' + g.head + '|' + g.tail + '|' + g.deep + '|' + A + '|' + S;
            if (archCache.has(ck)) return archCache.get(ck);
            const w = src.width, H0 = src.height, pad0 = src._pad || 0;
            let d;
            try {
                const c = document.createElement('canvas'); c.width = w; c.height = H0;
                const cx = c.getContext('2d', { willReadFrequently: true });
                cx.drawImage(src, 0, 0);
                d = cx.getImageData(0, 0, w, H0).data;
            } catch (e) { return src; }
            let maxA = 0;
            for (let i = 3; i < d.length; i += 4) if (d[i] > maxA) maxA = d[i];
            const thr = maxA * 0.3;
            const top = new Float32Array(w).fill(-1), bot = new Float32Array(w).fill(-1);
            let x0 = -1, x1 = -1;
            for (let x = 0; x < w; x++) {
                for (let y = 0; y < H0; y++) if (d[(y * w + x) * 4 + 3] > thr) { top[x] = y; break; }
                if (top[x] < 0) continue;
                for (let y = H0 - 1; y >= 0; y--) if (d[(y * w + x) * 4 + 3] > thr) { bot[x] = y + 1; break; }
                if (x0 < 0) x0 = x; x1 = x;
            }
            if (x0 < 0 || x1 - x0 < 8) return src;
            const span = x1 - x0;
            // 털 사이 빈 세로줄 — 양옆 값으로 메운다 (빈 줄만 안 움직이면 그 자리가 세로로 끊겨 보인다)
            [top, bot].forEach(function (arr) {
                let last = -1;
                for (let x = x0; x <= x1; x++) {
                    if (arr[x] >= 0) {
                        if (last >= 0 && x - last > 1) for (let j = last + 1; j < x; j++) arr[j] = arr[last] + (arr[x] - arr[last]) * (j - last) / (x - last);
                        last = x;
                    }
                }
            });
            // 털 결 때문에 들쭉날쭉한 윗선 · 아랫선을 고르게 편다
            // 세로줄마다 들쭉날쭉하면 그 자리에서 털이 끊겨 보인다 — 폭의 10% 창으로 두 번 고른다
            const k = Math.max(3, Math.round(span * 0.1));
            const sm = (arr) => {
                const o = new Float32Array(w).fill(-1);
                for (let x = x0; x <= x1; x++) {
                    let s = 0, n = 0;
                    for (let j = -k; j <= k; j++) { const v = arr[x + j]; if (v >= 0 && x + j >= x0 && x + j <= x1) { s += v; n++; } }
                    o[x] = n ? s / n : -1;
                }
                return o;
            };
            const T = sm(sm(top)), B = sm(sm(bot));
            // 산 = 가운데쪽(양 끝 15% 제외)에서 윗선이 가장 높은 곳 (산 위치 조절을 한 뒤의 그림에서 다시 찾는다)
            let p = Math.round((x0 + x1) / 2), best = Infinity;
            for (let x = Math.round(x0 + span * 0.15); x <= x1 - span * 0.15; x++) if (T[x] >= 0 && T[x] < best) { best = T[x]; p = x; }
            const tp = Math.max(4, B[p] - T[p]);
            const headEnd = tailLeft ? x1 : x0, tailEnd = tailLeft ? x0 : x1;
            const rHead = Math.max(4, Math.abs(headEnd - p)), rTail = Math.max(4, Math.abs(tailEnd - p));
            const ss = (a, b, t) => { const u = clampN((t - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
            // 산 모양의 기준 — 산 양옆 어깨 두 점(앞머리 쪽 55%, 꼬리 쪽 70% 지점)과 산 꼭짓점을 지나는
            //   각지게: 두 직선이 산에서 꺾인다 (1 - v)      둥글게: 꼭대기가 평평한 둥근 지붕 (1 - v²)
            // 원래 윗선에서 이 모양 쪽으로 |S|% 만큼 옮긴다. 어깨 두 점과 꼭짓점 높이는 그대로다.
            const rh = Math.max(4, rHead * 0.55), rt = Math.max(4, rTail * 0.7);
            const xa = tailLeft ? Math.min(w - 1, Math.round(p + rh)) : Math.max(0, Math.round(p - rh));   // 앞머리 쪽 어깨
            const xb = tailLeft ? Math.max(0, Math.round(p - rt)) : Math.min(w - 1, Math.round(p + rt));   // 꼬리 쪽 어깨
            const Ta = T[xa] >= 0 ? T[xa] : T[p], Tb = T[xb] >= 0 ? T[xb] : T[p];
            const newTop = new Float32Array(w);
            let lift = 0;
            // 산 두께 (2026-11-26 원장님 "산봉우리처럼 서지 말고, 미간에서 시작한 눈썹이 대각선으로 능선처럼 이어지게"):
            //   앞머리 쪽은 앞머리 끝 0 → 산 100% 로 '곧게' 늘린다 (윗선이 미간에서 산까지 비스듬한 직선 능선).
            //   꼬리 쪽은 산에서 꼬리 끝으로 부드럽게 줄인다. 산에서 꺾이는 자리는 폭의 6% 로 한 번 더 고르게 편다.
            // 산 모양의 꺾이는 자리 (2026-11-27 원장님): 윗선이 가장 높은 곳(p)은 남성 일자 눈썹에서 가운데 ~ 앞머리 쪽에 잡혀
            //   각이 미간 쪽으로 쏠린다. 각지게는 눈매 끝 위 — 앞머리에서 눈썹 길이의 68% (산 위치 조절만큼 옮김) 에서 꺾는다.
            //   각지게를 올린 만큼 두께 능선의 꼭대기도 그 자리로 옮겨, 미간 → 눈매 끝 위까지 긴 대각선 능선이 된다.
            const dirT = tailLeft ? -1 : 1;
            const pS = Math.round(clampN(headEnd + dirT * span * clampN(0.68 + (g.peak || 0) / 100, 0.5, 0.85), x0, x1));
            const rhS = Math.max(4, Math.abs(headEnd - pS) * 0.55), rTailS = Math.max(4, Math.abs(tailEnd - pS));
            const pA = S > 0 ? Math.round(p + (pS - p) * Math.min(1, S / 50)) : p;
            const rHeadA = Math.max(4, Math.abs(headEnd - pA)), rTailA = Math.max(4, Math.abs(tailEnd - pA));
            const dA = new Float32Array(w);
            for (let x = 0; x < w; x++) {
                if (T[x] < 0 || B[x] < 0) continue;
                const headSide = tailLeft ? x > pA : x < pA;
                const u = Math.abs(x - pA) / (headSide ? rHeadA : rTailA);
                // 앞머리 쪽 (2026-12-02 김유미 원장님 "앞머리까지 같이 두꺼워진다"): 앞머리에서 산까지의 35% (앞머리 부분)는
                //   그대로 두고, 거기서부터 산까지 윗선의 경사만 곧게 올린다.
                const wA = headSide ? clampN((0.65 - u) / 0.65, 0, 1) : 1 - ss(0, 0.95, u);
                // 2026-11-26: 예전 70 이 새 100 (최대) — 더 두꺼우면 부자연스럽다. 얇게(-) 쪽은 그대로
                dA[x] = (A / 100) * tp * (A > 0 ? 0.42 : 0.6) * wA;
            }
            if (A) {
                const kk = Math.max(2, Math.round(span * 0.06));
                const hold = dA.map((v) => v === 0);                    // 앞머리 그대로인 줄 — 고를 때 번져 들어가지 않게
                for (let pass = 0; pass < 2; pass++) {
                    const c = dA.slice();
                    for (let x = x0; x <= x1; x++) {
                        let sum = 0, n = 0;
                        for (let j = -kk; j <= kk; j++) { const xx = x + j; if (xx >= x0 && xx <= x1) { sum += c[xx]; n++; } }
                        dA[x] = n ? sum / n : c[x];
                    }
                }
                // 앞머리 쪽 그대로인 줄은 0 으로 되돌린다 (꼬리 쪽은 원래 0 으로 줄어드는 곳이라 그대로 둔다)
                for (let x = 0; x < w; x++) if (hold[x] && (tailLeft ? x > pA : x < pA)) dA[x] = 0;
            }
            const T2 = new Float32Array(w);
            for (let x = 0; x < w; x++) T2[x] = T[x] >= 0 ? T[x] - dA[x] : -1;
            // 모양의 중심: 각지게는 눈매 끝 위(pS), 둥글게는 원래 산(p) — 둥글게까지 pS 로 잡으면 두께 봉우리(p)와
            //   어긋나 그 사이 윗선이 오목하게 파인다 (2026-11-27 원장님 "둥글게 100 에서 오목하게 파들어간다")
            const pc = S > 0 ? pS : p;
            const rhc = S > 0 ? rhS : Math.max(4, rHead * 0.55), rTc = S > 0 ? rTailS : rTail;
            const xac = Math.round(clampN(pc - dirT * rhc, x0, x1));
            const Ta2 = T2[xac] >= 0 ? T2[xac] : T2[pc];
            const xEnd = tailLeft ? x0 + Math.round(span * 0.03) : x1 - Math.round(span * 0.03);
            const TbEnd = T2[xEnd] >= 0 ? T2[xEnd] : T2[p];
            for (let x = 0; x < w; x++) {
                if (T[x] < 0 || B[x] < 0) { newTop[x] = NaN; continue; }   // 위로 올린 윗선은 0 보다 작을 수 있어 -1 을 표시로 못 쓴다
                const headSide = tailLeft ? x > p : x < p;
                let nt = T[x] - dA[x];                                      // 위로 = y 가 줄어든다
                if (S) {
                    // 산 모양 (2026-11-26 다시): 봉우리를 위로 세우지 않는다. 산 높이는 그대로 두고
                    //   각지게(+) — 산에서 꼬리 끝까지 윗선을 곧은 내리막으로, 꼬리 끝은 조금 더 낮춰 경사가 가팔라지며 뾰족해진다.
                    //               앞머리 쪽은 절반만 곧게 (미간 → 산 능선).
                    //   둥글게(-) — 산 양쪽 어깨를 채워 둥근 아치 (꼭대기가 평평하게 이어진다).
                    //   둥글게는 '채우기만' 한다 — 윗선을 아래로 끌어내리지 않아 어디서도 오목하게 파이지 않는다.
                    const k = Math.abs(S) / 100, P0 = T2[pc] >= 0 ? T2[pc] : T2[p];
                    let dlt = 0;
                    if (tailLeft ? x > pc : x < pc) {
                        const v = Math.abs(x - pc) / rhc;
                        if (v < 1) {
                            const tgt = S > 0 ? P0 + (Ta2 - P0) * v : P0 + (Ta2 - P0) * v * v;
                            dlt = k * (S > 0 ? 0.5 : 0.8) * (tgt - nt);
                        }
                    } else {
                        const v = clampN(Math.abs(x - pc) / rTc, 0, 1);
                        const tgt = S > 0 ? P0 + (TbEnd + tp * 0.22 - P0) * v      // 곧은 내리막 + 꼬리 끝 살짝 낮게 = 가파른 경사
                                          : P0 + (TbEnd - P0) * v * v;              // 둥근 아치
                        dlt = k * (tgt - nt);
                    }
                    nt += S < 0 ? Math.min(0, dlt) : dlt;
                }
                const th = B[x] - T[x];
                nt = Math.min(nt, B[x] - Math.max(2, th * 0.3));        // 너무 얇아지지 않게 (아랫선은 그대로)
                newTop[x] = nt;
                if (T[x] - nt > lift) lift = T[x] - nt;
            }
            const P = Math.ceil(lift) + 2;
            const out = warpPixels(src, w, H0 + P * 2, (xd, yd) => {
                const xi = Math.min(w - 1, Math.max(0, Math.floor(xd)));
                const y = yd - P;
                const nt = newTop[xi];
                if (nt !== nt) return [xd, y];          // NaN = 눈썹이 없는 세로줄
                const b = B[xi];
                if (y >= b) return [xd, y];
                // 아랫선(b)을 고정점으로, 윗선 T 를 새 윗선 nt 로 늘이거나 줄인다
                const f = (b - T[xi]) / Math.max(1, b - nt);
                return [xd, b - (b - y) * f];
            });
            out._pad = pad0 + P;
            if (archCache.size > 16) archCache.clear();
            archCache.set(ck, out);
            return out;
        }
        /** 지운 자리를 뺀 그림 (지운 게 없으면 그대로) */
        function applyErase(src, marks, rawH) {
            if (!marks || !marks.length) return src;
            const pad = src._pad || 0, W = src.width, H = src.height - pad * 2;
            const out = document.createElement('canvas'); out.width = src.width; out.height = src.height;
            const o = out.getContext('2d');
            o.drawImage(src, 0, 0);
            o.globalCompositeOperation = 'destination-out';
            marks.forEach(function (m) {
                const cx = (m[0] + 0.5) * W, cy = pad + (m[1] + 0.5) * H, r = Math.max(1, m[2] * W);
                const gr = o.createRadialGradient(cx, cy, r * 0.45, cx, cy, r);
                gr.addColorStop(0, 'rgba(0,0,0,1)');
                gr.addColorStop(1, 'rgba(0,0,0,0)');
                o.fillStyle = gr;
                o.beginPath(); o.arc(cx, cy, r, 0, Math.PI * 2); o.fill();
            });
            out._pad = pad;
            return out;
        }
        /**
         * 눈썹 그림을 화면에 그려질 크기로 직접 바꾼다 (2026-10-29 아이패드 세로 줄무늬).
         * 아이패드(iPadOS 26) 브라우저는 투명한 그림을 늘리거나 줄여 그리면 세로 1자 줄무늬를 만든다.
         * 그래서 브라우저에 크기 바꾸기를 맡기지 않고, 그려질 픽셀 크기 그대로 미리 만들어 1:1 로 그린다.
         * (줄이기: 면적 평균 / 키우기: 선형. 투명도를 곱해 섞어 가장자리에 검은 테가 없다)
         */
        const fitCache = new WeakMap();
        function fitBrow(img, W, H) {
            const sw = img.naturalWidth || img.width, sh = img.naturalHeight || img.height;
            W = Math.max(1, Math.round(W)); H = Math.max(1, Math.round(H));
            if (!sw || !sh || (W === sw && H === sh) || W > 4096 || H > 4096) return img;
            let per = fitCache.get(img);
            if (per && per.k === W + 'x' + H) return per.c;
            try {
                const sc = document.createElement('canvas'); sc.width = sw; sc.height = sh;
                const sx = sc.getContext('2d', { willReadFrequently: true });
                sx.drawImage(img, 0, 0);
                const sd = sx.getImageData(0, 0, sw, sh).data;
                const plan = (n, m) => {
                    const out = [], k = n / m;
                    for (let i = 0; i < m; i++) {
                        if (m > n) {
                            const x = Math.max(0, Math.min(n - 1, (i + 0.5) * k - 0.5)), j = Math.floor(x), f = x - j;
                            out.push(j + 1 < n && f > 1e-6 ? [j, 1 - f, j + 1, f] : [j, 1]);
                        } else {
                            const a = i * k, b = Math.min(n, (i + 1) * k), parts = [];
                            for (let j = Math.floor(a); j < Math.ceil(b); j++) {
                                const wt = Math.min(b, j + 1) - Math.max(a, j);
                                if (wt > 1e-6) parts.push(j, wt / (b - a));
                            }
                            out.push(parts);
                        }
                    }
                    return out;
                };
                const px = plan(sw, W), py = plan(sh, H);
                const mid = new Float32Array(W * sh * 4);
                for (let y = 0; y < sh; y++) for (let x = 0; x < W; x++) {
                    const p = px[x]; let r = 0, g2 = 0, b = 0, al = 0;
                    for (let t = 0; t < p.length; t += 2) {
                        const i = (y * sw + p[t]) * 4, a = sd[i + 3] * p[t + 1];
                        r += sd[i] * a; g2 += sd[i + 1] * a; b += sd[i + 2] * a; al += a;
                    }
                    const o = (y * W + x) * 4; mid[o] = r; mid[o + 1] = g2; mid[o + 2] = b; mid[o + 3] = al;
                }
                const oc = (per && per.c) || document.createElement('canvas');
                oc.width = W; oc.height = H;
                const ox = oc.getContext('2d');
                const out = ox.createImageData(W, H), d = out.data;
                for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
                    const p = py[y]; let r = 0, g2 = 0, b = 0, al = 0;
                    for (let t = 0; t < p.length; t += 2) {
                        const i = (p[t] * W + x) * 4, wt = p[t + 1];
                        r += mid[i] * wt; g2 += mid[i + 1] * wt; b += mid[i + 2] * wt; al += mid[i + 3] * wt;
                    }
                    const o = (y * W + x) * 4;
                    if (al > 0) { d[o] = r / al; d[o + 1] = g2 / al; d[o + 2] = b / al; }
                    d[o + 3] = al;
                }
                ox.putImageData(out, 0, 0);
                fitCache.set(img, { k: W + 'x' + H, c: oc });
                return oc;
            } catch (e) {
                return img;   // 픽셀을 못 읽는 기기 — 예전처럼 브라우저가 그린다
            }
        }
        /** 눈썹 하나를 (여백 포함해) 그린다 — 화면 픽셀 크기 그대로 미리 맞춘 그림을 1:1 로 */
        function drawBrowImg(c2, img, g) {
            const ph = img._pad ? g.h * img._pad / (img.height - img._pad * 2) : 0;
            const z = curImgZoom / 100.0;
            const fit = fitBrow(img, g.w * z, (g.h + ph * 2) * z);
            c2.drawImage(fit, -g.w / 2.0, -g.h / 2.0 - ph, g.w, g.h + ph * 2);
        }
        const peakWarpCache = new Map();
        /** 늘 커지는 함수 f(x) (0~w) 의 거꾸로: 그려질 자리 xd → 원본 자리 x */
        function invertMonotone(f, w) {
            const N = Math.max(64, Math.ceil(w * 4)), xs = new Float32Array(N + 1), ys = new Float32Array(N + 1);
            for (let i = 0; i <= N; i++) { xs[i] = w * i / N; ys[i] = f(xs[i]); }
            return function (xd) {
                if (xd <= ys[0]) return xs[0] - (ys[0] - xd);
                if (xd >= ys[N]) return xs[N] + (xd - ys[N]);
                let lo = 0, hi = N;
                while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ys[m] <= xd) lo = m; else hi = m; }
                const t = (xd - ys[lo]) / Math.max(1e-6, ys[hi] - ys[lo]);
                return xs[lo] + (xs[hi] - xs[lo]) * t;
            };
        }
        /**
         * 픽셀을 직접 옮겨 그린다 — 그려질 칸(가운데 xd+0.5, yd+0.5)마다 map 이 알려 준 원본 자리를
         * 투명도를 곱한 값으로 선형 보간해 읽는다. 조각을 겹쳐 그리지 않으니 줄 · 격자무늬가 생기지 않고,
         * 브라우저의 늘이기도 쓰지 않는다 (아이패드 줄무늬 원인).
         */
        function warpPixels(src, W, H, map) {
            const sw = src.width, sh = src.height;
            const sc = document.createElement('canvas'); sc.width = sw; sc.height = sh;
            const sx = sc.getContext('2d', { willReadFrequently: true });
            sx.drawImage(src, 0, 0);
            const sd = sx.getImageData(0, 0, sw, sh).data;
            const out = document.createElement('canvas'); out.width = W; out.height = H;
            const ox = out.getContext('2d');
            const im = ox.createImageData(W, H), d = im.data;
            for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
                const q = map(x + 0.5, y + 0.5);
                const fx = q[0] - 0.5, fy = q[1] - 0.5;
                const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
                let r = 0, g2 = 0, b = 0, a = 0;
                for (let k = 0; k < 4; k++) {
                    const xx = x0 + (k & 1), yy = y0 + (k >> 1);
                    if (xx < 0 || yy < 0 || xx >= sw || yy >= sh) continue;
                    const wt = ((k & 1) ? tx : 1 - tx) * ((k >> 1) ? ty : 1 - ty);
                    if (wt <= 0) continue;
                    const i = (yy * sw + xx) * 4, al = sd[i + 3] * wt;
                    r += sd[i] * al; g2 += sd[i + 1] * al; b += sd[i + 2] * al; a += al;
                }
                const o = (y * W + x) * 4;
                if (a > 0) { d[o] = r / a; d[o + 1] = g2 / a; d[o + 2] = b / a; d[o + 3] = a; }
            }
            ox.putImageData(im, 0, 0);
            return out;
        }
        /**
         * 눈썹산을 옮긴 그림. 가로 방향으로만 늘이고 줄인다 — 산에서 가장 많이,
         * 앞머리·꼬리 쪽으로 갈수록 덜 움직여 양 끝은 제자리다.
         * @param shiftPct 눈썹 폭의 % (+ 는 꼬리 쪽)
         * @param tailLeft 그림에서 꼬리가 왼쪽이면 true
         */
        function peakWarp(src, rawImg, shiftPct, tailLeft, key) {
            if (!shiftPct) return src;
            const ck = key + '|' + shiftPct;
            if (peakWarpCache.has(ck)) return peakWarpCache.get(ck);
            const info = peakInfo(rawImg);
            const w = src.width, h = src.height;
            const p = info.x * w;
            const d = (tailLeft ? -1 : 1) * shiftPct / 100 * w * ((info.x1 || 1) - (info.x0 || 0));
            const f = (x) => x + (x <= p ? d * Math.sin(Math.PI / 2 * (x / p))
                                         : d * Math.sin(Math.PI / 2 * ((w - x) / (w - p))));
            // 예전에는 48 조각으로 잘라 반 픽셀씩 겹쳐 그렸다 → 겹친 자리가 진해져 세로 줄 · 격자무늬 (2026-10-29).
            // 이제 그려질 칸마다 원본의 어느 자리인지 거꾸로 찾아 픽셀을 직접 읽는다 (겹침 없음).
            const inv = invertMonotone(f, w);
            const out = warpPixels(src, w, h, (xd, yd) => [inv(xd), yd]);
            if (peakWarpCache.size > 12) peakWarpCache.clear();
            peakWarpCache.set(ck, out);
            return out;
        }

        let sideAdj = { left: zeroSide(), right: zeroSide() };
        /** 조절바가 지금 어느 쪽만 움직이나 — 'left' | 'right' | null(함께·자동) */
        function sliderSide() {
            return (browMoveTarget === 'left' || browMoveTarget === 'right') ? browMoveTarget : null;
        }
        const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
        /** 한쪽 눈썹의 실제 크기·자리·각도 (캔버스 좌표) */
        function browGeom(side) {
            const a = sideAdj[side];
            const baseW = (rawLImg.naturalWidth || rawLImg.width || 500);
            const baseH = (rawLImg.naturalHeight || rawLImg.height || 140);
            const sc = (curScale + a.scale) / 100.0;
            const isL = side === 'left';
            const w = baseW * sc * ((curWidth + a.width) / 100.0);
            const rot = isL ? (curRot + a.rot + curLRot) : (-(curRot + a.rot) + curRRot);
            // 기장은 꼬리 쪽으로만 늘고 준다 — 앞머리 자리(간격)는 그대로 (2026-11-06 현장).
            // 예전에는 가운데를 두고 양쪽으로 늘어 기장만 바꿨는데 앞머리 사이 간격까지 바뀌었다.
            // 왼쪽 그림은 꼬리가 왼쪽, 오른쪽 그림은 꼬리가 오른쪽 → 늘어난 만큼의 절반을 꼬리 쪽으로 민다.
            const grow = (w - baseW * sc) / 2 * (isL ? -1 : 1);
            const rr = rot * Math.PI / 180;
            return {
                w: w,
                h: baseH * sc * ((curHeight + a.height) / 100.0),
                alpha: clampN(curOpacity + a.opacity, 0, 100) / 100.0,
                round: clampN(curRound + a.round, 0, 100),
                peak: clampN(curPeak + a.peak, -30, 30),
                head: clampN(curHead + (a.head || 0), 0, 100),
                deep: clampN(curDeep + (a.deep || 0), 0, 100),
                tail: clampN(curTail + (a.tail || 0), -20, 40),
                arch: clampN(curArch + (a.arch || 0), 0, 100),
                archShape: clampN(curArchShape + (a.archShape || 0), -100, 100),
                x: (isL ? leftPos.x - ((curSpacing + a.spacing) / 2.0) : rightPos.x + ((curSpacing + a.spacing) / 2.0)) + grow * Math.cos(rr),
                y: (isL ? leftPos.y : rightPos.y) + grow * Math.sin(rr),
                rot: rot,
            };
        }

        // 📐 눈썹 가이드선 상태 (세로선 + 가로선, 모두 흰색 실선) - 초기 비활성화, 체크 시에만 표시
        let show3Guides = false;  // 세로 3등분선 표시 여부 (선택 시에만 표시)
        let showHGuides = false;  // 가로 3등분선 표시 여부 (선택 시에만 표시)
        let liveMirror = false;
        let guideL1 = -48; // % from eyebrow center (Tail)
        let guideL2 = 12;  // % from eyebrow center (Peak/Arch)
        let guideL3 = 48;  // % from eyebrow center (Head)
        let guideR1 = -48; // % from eyebrow center (Head)
        let guideR2 = -12; // % from eyebrow center (Peak/Arch)
        let guideR3 = 48;  // % from eyebrow center (Tail)

        let guideH1 = -48; // % from eyebrow center (Top line)
        let guideH2 = 0;   // % from eyebrow center (Center line)
        let guideH3 = 48;  // % from eyebrow center (Bottom line)

        let guideLineWidth = 1.0;   // 가이드선 굵기 (px)
        let guideLineOpacity = 80;  // 가이드선 투명도 (%)

        let activeGuideDrag = null; // 'L1'|'L2'|'L3'|'R1'|'R2'|'R3'|'H1'|'H2'|'H3'|null

        // 고객 사진 편집 파라미터 (밝기, 대비, 채도, 확대, 이동)
        let curBright = 100;
        let curContrast = 100;
        let curSaturate = 100;
        let curImgZoom = 100;
        let curImgPanX = 0;
        let curImgPanY = 0;

        // 🚀 고성능 GPU 가속 오프스크린 배경 캐시 (120fps 부드러운 드래그)
        let filteredBgCanvas = null;
        let bgFilterDirty = true;

        function updateFilteredBg() {
            if (!bgImg.complete || !(bgImg.naturalWidth || bgImg.width)) {
                bgFilterDirty = true;
                return;
            }
            if (!filteredBgCanvas) {
                filteredBgCanvas = document.createElement('canvas');
            }
            const w = bgImg.naturalWidth || bgImg.width || canvas.width || CFG.img_w;
            const h = bgImg.naturalHeight || bgImg.height || canvas.height || CFG.img_h;
            if (filteredBgCanvas.width !== w || filteredBgCanvas.height !== h) {
                filteredBgCanvas.width = w;
                filteredBgCanvas.height = h;
            }
            const bCtx = filteredBgCanvas.getContext('2d');
            bCtx.clearRect(0, 0, w, h);
            bCtx.save();
            bCtx.filter = "brightness(" + curBright + "%) contrast(" + curContrast + "%) saturate(" + curSaturate + "%)";
            const src = captureBg || bgImg;
            bCtx.drawImage(src, 0, 0, w, h);
            // 원래 눈썹 흐리게: 미리 만든 '피부 조각'을 진하기만큼 비쳐 보이게 덮는다.
            // 같은 필터 아래에서 그려야 밝기·대비를 바꿔도 조각이 튀지 않는다.
            if (curNatBrow < 100) {
                const pieces = natBrowPieces(src, w);
                if (pieces.length) {
                    bCtx.globalAlpha = 1 - curNatBrow / 100;
                    pieces.forEach(function (p) { bCtx.drawImage(p.canvas, p.x, p.y); });
                    bCtx.globalAlpha = 1;
                }
            }
            bCtx.restore();
            if (healMarks.length) {
                try { healRegion(bCtx, w, h, healMarks); } catch (e) { console.warn('잔흔 지우기 실패', e); }
            }
            bgFilterDirty = false;
        }

        /**
         * 🩹 잔흔 지우기 — 포토샵 스팟 복구 브러시처럼.
         * 문지른 자리를 바깥 피부에서 안쪽으로 채워 넣고(밀고-당기기 채움),
         * 둘레 피부의 잔결만큼 고운 결을 다시 얹어 매끈한 '스티커' 처럼 보이지 않게 한다.
         * 붓 가장자리는 부드럽게 섞는다.
         */
        function healRegion(g, W, H, marks) {
            let x0 = W, y0 = H, x1 = 0, y1 = 0;
            marks.forEach(function (m) {
                x0 = Math.min(x0, m[0] - m[2]); y0 = Math.min(y0, m[1] - m[2]);
                x1 = Math.max(x1, m[0] + m[2]); y1 = Math.max(y1, m[1] + m[2]);
            });
            const mg = 12;
            x0 = Math.max(0, Math.floor(x0 - mg)); y0 = Math.max(0, Math.floor(y0 - mg));
            x1 = Math.min(W, Math.ceil(x1 + mg)); y1 = Math.min(H, Math.ceil(y1 + mg));
            const bw = x1 - x0, bh = y1 - y0;
            if (bw < 2 || bh < 2) return;
            const im = g.getImageData(x0, y0, bw, bh), D = im.data, N = bw * bh;
            // 붓 자국 (0~1, 가운데 60% 는 완전히, 바깥으로 갈수록 옅게)
            const A = new Float32Array(N);
            marks.forEach(function (m) {
                const cx = m[0] - x0, cy = m[1] - y0, r = m[2];
                const ya = Math.max(0, Math.floor(cy - r)), yb = Math.min(bh - 1, Math.ceil(cy + r));
                const xa = Math.max(0, Math.floor(cx - r)), xb = Math.min(bw - 1, Math.ceil(cx + r));
                for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
                    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
                    if (d >= r) continue;
                    const a = d < r * 0.6 ? 1 : (r - d) / (r * 0.4);
                    const i = y * bw + x;
                    if (a > A[i]) A[i] = a;
                }
            });
            // 밀고-당기기 채움: 붓이 안 닿은 피부만 재료로 (색 × 비중을 더해 내려가며 모은다)
            const lv = [];
            let cw = bw, ch = bh;
            const C0 = new Float32Array(N * 4);
            for (let i = 0; i < N; i++) {
                const k = A[i] > 0.001 ? 0 : 1;
                C0[i * 4] = D[i * 4] * k; C0[i * 4 + 1] = D[i * 4 + 1] * k; C0[i * 4 + 2] = D[i * 4 + 2] * k; C0[i * 4 + 3] = k;
            }
            lv.push({ c: C0, w: cw, h: ch });
            while (cw > 1 || ch > 1) {
                const nw = Math.max(1, Math.ceil(cw / 2)), nh = Math.max(1, Math.ceil(ch / 2));
                const P = lv[lv.length - 1].c, Q = new Float32Array(nw * nh * 4);
                for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
                    const i = (y * cw + x) * 4, o = ((y >> 1) * nw + (x >> 1)) * 4;
                    Q[o] += P[i]; Q[o + 1] += P[i + 1]; Q[o + 2] += P[i + 2]; Q[o + 3] += P[i + 3];
                }
                lv.push({ c: Q, w: nw, h: nh });
                cw = nw; ch = nh;
            }
            // 가장 거친 단계는 평균 색으로
            {
                const T = lv[lv.length - 1];
                for (let i = 0; i < T.w * T.h; i++) {
                    const wt = T.c[i * 4 + 3];
                    if (wt > 0) { for (let k = 0; k < 3; k++) T.c[i * 4 + k] /= wt; }
                    T.c[i * 4 + 3] = 1;
                }
            }
            // 거친 단계에서 고운 단계로: 재료가 모자란 칸일수록 위(거친) 단계 색을 많이 쓴다
            for (let L = lv.length - 2; L >= 0; L--) {
                const F = lv[L], U = lv[L + 1];
                for (let y = 0; y < F.h; y++) for (let x = 0; x < F.w; x++) {
                    const i = (y * F.w + x) * 4, wt = F.c[i + 3];
                    const own = wt > 0 ? 1 / wt : 0, t = Math.min(1, wt);
                    // 위 단계에서 이 칸 가운데 자리를 선형으로 읽는다 (그대로 읽으면 네모 덩어리가 보인다)
                    const ux = Math.max(0, Math.min(U.w - 1, (x + 0.5) / 2 - 0.5)), uy = Math.max(0, Math.min(U.h - 1, (y + 0.5) / 2 - 0.5));
                    const xa = Math.floor(ux), ya = Math.floor(uy), xb = Math.min(U.w - 1, xa + 1), yb = Math.min(U.h - 1, ya + 1);
                    const fx = ux - xa, fy = uy - ya;
                    const o00 = (ya * U.w + xa) * 4, o10 = (ya * U.w + xb) * 4, o01 = (yb * U.w + xa) * 4, o11 = (yb * U.w + xb) * 4;
                    for (let k = 0; k < 3; k++) {
                        const up = (U.c[o00 + k] * (1 - fx) + U.c[o10 + k] * fx) * (1 - fy) + (U.c[o01 + k] * (1 - fx) + U.c[o11 + k] * fx) * fy;
                        F.c[i + k] = F.c[i + k] * own * t + up * (1 - t);
                    }
                    F.c[i + 3] = 1;
                }
            }
            const Fc = lv[0].c;
            // 둘레 피부의 잔결 세기 (3×3 평균과의 차이)
            let ss = 0, sn = 0;
            for (let y = 1; y < bh - 1; y++) for (let x = 1; x < bw - 1; x++) {
                const i = y * bw + x;
                if (A[i] > 0) continue;
                let m = 0;
                for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) m += D[(i + dy * bw + dx) * 4 + 1];
                const dv = D[i * 4 + 1] - m / 9; ss += dv * dv; sn++;
            }
            const grain = sn ? Math.min(6, Math.sqrt(ss / sn)) : 0;
            let seed = 1234567;
            const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; };
            /*
             * 자국만 골라 지운다 (2026-10-29 원장님: "눈썹 언저리 밝기를 자동으로 추적해 자연스럽게").
             * 문지른 자리를 통째로 칠하지 않는다. 바깥 피부에서 끌어온 '여기 피부는 이 밝기여야 한다'(Fc)
             * 와 지금 사진의 부드러운 밝기(Dl)를 견주어,
             *   · 피부보다 어두운 그늘(잔흔) → 그만큼만 밝힌다. 모공 · 잔결은 그대로 (비율로 곱한다)
             *   · 둘레보다 확 어두운 가는 털 → 그 자리만 피부색으로 바꾼다
             *   · 이미 피부 밝기인 곳 → 건드리지 않는다
             * 이마 쪽은 밝고 눈두덩 쪽은 어두운 얼굴 명암은 바깥 피부에서 그대로 이어진다.
             */
            let rs = 0;
            marks.forEach(function (m) { rs += m[2]; });
            const rb = Math.max(2, Math.round(rs / marks.length * 0.35));
            const Dl = new Float32Array(N * 3), tmp = new Float32Array(N * 3);
            for (let y = 0; y < bh; y++) {           // 가로 상자 평균
                for (let k = 0; k < 3; k++) {
                    let acc = 0;
                    for (let x = -rb; x <= rb; x++) acc += D[(y * bw + Math.max(0, Math.min(bw - 1, x))) * 4 + k];
                    for (let x = 0; x < bw; x++) {
                        tmp[(y * bw + x) * 3 + k] = acc / (2 * rb + 1);
                        acc += D[(y * bw + Math.min(bw - 1, x + rb + 1)) * 4 + k] - D[(y * bw + Math.max(0, x - rb)) * 4 + k];
                    }
                }
            }
            for (let x = 0; x < bw; x++) {           // 세로 상자 평균
                for (let k = 0; k < 3; k++) {
                    let acc = 0;
                    for (let y = -rb; y <= rb; y++) acc += tmp[(Math.max(0, Math.min(bh - 1, y)) * bw + x) * 3 + k];
                    for (let y = 0; y < bh; y++) {
                        Dl[(y * bw + x) * 3 + k] = acc / (2 * rb + 1);
                        acc += tmp[(Math.min(bh - 1, y + rb + 1) * bw + x) * 3 + k] - tmp[(Math.max(0, y - rb) * bw + x) * 3 + k];
                    }
                }
            }
            const lum = (r, g2, b) => 0.299 * r + 0.587 * g2 + 0.114 * b;
            const sm = (e0, e1, v) => { const t = Math.max(0, Math.min(1, (v - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
            for (let i = 0; i < N; i++) {
                const a = A[i];
                if (a <= 0) continue;
                const o = i * 4, q = i * 3;
                const fL = lum(Fc[o], Fc[o + 1], Fc[o + 2]);
                const dL = lum(Dl[q], Dl[q + 1], Dl[q + 2]);
                const pL = lum(D[o], D[o + 1], D[o + 2]);
                // 1) 그늘: 피부여야 할 밝기보다 어두운 만큼만 비율로 밝힌다 (밝은 곳은 그대로)
                const shade = sm(0.01, 0.06, (fL - dL) / Math.max(1, fL));
                // 2) 가는 털: 둘레 평균보다 확 어두운 픽셀
                const hair = sm(0.05, 0.16, (dL - pL) / Math.max(1, dL));
                const nz = grain * rnd() * 1.4;
                for (let k = 0; k < 3; k++) {
                    const v = D[o + k];
                    const ratio = Math.max(1, Math.min(1.8, Fc[o + k] / Math.max(1, Dl[q + k])));
                    let t = v * (1 + (ratio - 1) * shade);                   // 결은 살리고 밝기만
                    t = t * (1 - hair) + (Fc[o + k] + nz) * hair;            // 털 자리는 피부로
                    D[o + k] = Math.max(0, Math.min(255, v * (1 - a) + t * a));
                }
            }
            g.putImageData(im, x0, y0);
        }

        // 사진마다 한 번만 만든다 (맨얼굴·이어 그린 밑그림 각각). 조절바를 끌 때는
        // 투명도만 바뀌므로 다시 계산하지 않는다.
        const natBrowCache = new Map();
        function natBrowPieces(src, w) {
            const nb = CFG.nat_brows;
            if (!nb || !window.BrowErase) return [];
            let pieces = natBrowCache.get(src);
            if (!pieces) {
                pieces = window.BrowErase.build(src, nb, nb.w ? w / nb.w : 1);
                natBrowCache.set(src, pieces);
            }
            return pieces;
        }

        function invalidateBgFilter() {
            bgFilterDirty = true;
        }

        // ⚡ requestAnimationFrame 렌더링 스케줄러 (버벅거림 완전 제거)
        let drawRequested = false;
        function requestDraw() {
            if (!drawRequested) {
                drawRequested = true;
                requestAnimationFrame(() => {
                    drawRequested = false;
                    draw();
                });
            }
        }

        // ↩️ 실행 취소(Ctrl+Z) / ↪️ 다시 실행(Ctrl+Y) 초고속 즉시 반응 히스토리 엔진
        const undoStack = [];
        const redoStack = [];
        const MAX_HISTORY = 50;
        let isApplyingHistory = false;
        let interactionInitialState = null;
        let sliderHistoryTimer = null;

        /** 모바일 화면에 '왼쪽만 조절 중' 같은 안내를 띄우게 알린다 */
        function notifySide() {
            try { window.dispatchEvent(new CustomEvent('bl:side', { detail: sliderSide() })); } catch (e) {}
        }

        function captureStateSnapshot() {
            return {
                leftPos: { x: leftPos.x, y: leftPos.y },
                rightPos: { x: rightPos.x, y: rightPos.y },
                curScale: curScale,
                curWidth: curWidth,
                curHeight: curHeight,
                curRot: curRot,
                curSpacing: curSpacing,
                curVert: curVert,
                curOpacity: curOpacity,
                curNatBrow: curNatBrow,
                curRound: curRound,
                curLRot: curLRot,
                curRRot: curRRot,
                curPeak: curPeak,
                curHead: curHead,
                curDeep: curDeep,
                curTail: curTail,
                curArch: curArch,
                curArchShape: curArchShape,
                // 붓질은 같은 배열에 점을 더해 가므로 꼭 복사해 둔다 (아니면 '이전 상태' 도 같이 바뀌어 되돌리기가 안 된다)
                eraseMarks: { left: eraseMarks.left.slice(), right: eraseMarks.right.slice() },
                healMarks: healMarks.slice(),
                sideAdj: JSON.parse(JSON.stringify(sideAdj)),
                curHex: curHex,
                curBright: curBright,
                curContrast: curContrast,
                curSaturate: curSaturate,
                curImgZoom: curImgZoom,
                curImgPanX: curImgPanX,
                curImgPanY: curImgPanY,
                show3Guides: show3Guides,
                showHGuides: showHGuides,
                liveMirror: liveMirror,
                guideL1: guideL1,
                guideL2: guideL2,
                guideL3: guideL3,
                guideR1: guideR1,
                guideR2: guideR2,
                guideR3: guideR3,
                guideH1: guideH1,
                guideH2: guideH2,
                guideH3: guideH3,
                guideLineWidth: guideLineWidth,
                guideLineOpacity: guideLineOpacity,
                browMoveTarget: browMoveTarget
            };
        }

        function isStateDifferent(s1, s2) {
            if (!s1 || !s2) return true;
            return JSON.stringify(s1) !== JSON.stringify(s2);
        }

        function recordHistory(priorState) {
            if (isApplyingHistory) return;
            const stateToSave = priorState || captureStateSnapshot();
            undoStack.push(JSON.parse(JSON.stringify(stateToSave)));
            if (undoStack.length > MAX_HISTORY) undoStack.shift();
            redoStack.length = 0; // 새 작업 발생 시 Redo 스택 초기화
            updateUndoRedoButtons();
        }

        function flushPendingInteraction() {
            if (sliderHistoryTimer) {
                clearTimeout(sliderHistoryTimer);
                sliderHistoryTimer = null;
            }
            if (interactionInitialState) {
                const cur = captureStateSnapshot();
                if (isStateDifferent(interactionInitialState, cur)) {
                    recordHistory(interactionInitialState);
                }
                interactionInitialState = null;
            }
        }

        function onSliderInputStart() {
            if (isApplyingHistory) return;
            if (!interactionInitialState) {
                interactionInitialState = captureStateSnapshot();
            }
            if (sliderHistoryTimer) clearTimeout(sliderHistoryTimer);
            sliderHistoryTimer = setTimeout(() => {
                flushPendingInteraction();
            }, 500);
        }

        function applyStateSnapshot(st) {
            if (!st) return;
            isApplyingHistory = true;
            try {
                leftPos = { x: st.leftPos.x, y: st.leftPos.y };
                rightPos = { x: st.rightPos.x, y: st.rightPos.y };
                curVert = st.curVert || 0;
                curScale = st.curScale;
                curWidth = st.curWidth;
                curHeight = st.curHeight;
                curRot = st.curRot;
                curSpacing = st.curSpacing;
                curOpacity = st.curOpacity;
                curNatBrow = (st.curNatBrow !== undefined) ? st.curNatBrow : 100;
                curRound = st.curRound;
                curLRot = st.curLRot;
                curRRot = st.curRRot;
                curPeak = st.curPeak || 0;
                curHead = (st.curHead !== undefined) ? st.curHead : 100;
                curDeep = st.curDeep || 0;
                curTail = st.curTail || 0;
                curArch = st.curArch || 0;
                curArchShape = st.curArchShape || 0;
                eraseMarks = st.eraseMarks ? JSON.parse(JSON.stringify(st.eraseMarks)) : { left: [], right: [] };
                healMarks = st.healMarks ? JSON.parse(JSON.stringify(st.healMarks)) : [];
                sideAdj = st.sideAdj ? JSON.parse(JSON.stringify(st.sideAdj)) : { left: zeroSide(), right: zeroSide() };
                curHex = st.curHex;
                curBright = st.curBright;
                curContrast = st.curContrast;
                curSaturate = st.curSaturate;
                curImgZoom = st.curImgZoom;
                curImgPanX = st.curImgPanX;
                curImgPanY = st.curImgPanY;
                show3Guides = st.show3Guides;
                showHGuides = st.showHGuides;
                liveMirror = st.liveMirror;
                guideL1 = st.guideL1;
                guideL2 = st.guideL2;
                guideL3 = st.guideL3;
                guideR1 = st.guideR1;
                guideR2 = st.guideR2;
                guideR3 = st.guideR3;
                guideH1 = st.guideH1;
                guideH2 = st.guideH2;
                guideH3 = st.guideH3;
                guideLineWidth = (st.guideLineWidth !== undefined) ? st.guideLineWidth : 1.0;
                guideLineOpacity = (st.guideLineOpacity !== undefined) ? st.guideLineOpacity : 80;
                browMoveTarget = st.browMoveTarget || 'both';

                syncAllControlsFromState();
                invalidateBgFilter();
                syncGuideSliders();
                updateGuideRatios();
                draw(); // 즉각적인 100% 동기 반영
            } finally {
                isApplyingHistory = false;
                updateUndoRedoButtons();
            }
        }

        // 작업 이어하기 (2026-11-16) — 앱 본체가 조절값을 기기에 적어 두었다가, 앱이 다시 뜨면 돌려준다
        window.__blGetState = function () { return captureStateSnapshot(); };
        window.__blSetState = function (st) { if (st && st.leftPos && st.rightPos) applyStateSnapshot(st); };

        function undoAction() {
            flushPendingInteraction();
            if (undoStack.length === 0) return;
            const curState = captureStateSnapshot();
            redoStack.push(JSON.parse(JSON.stringify(curState)));
            const prevState = undoStack.pop();
            applyStateSnapshot(prevState);
        }

        function redoAction() {
            flushPendingInteraction();
            if (redoStack.length === 0) return;
            const curState = captureStateSnapshot();
            undoStack.push(JSON.parse(JSON.stringify(curState)));
            const nextState = redoStack.pop();
            applyStateSnapshot(nextState);
        }

        function updateUndoRedoButtons() {
            const btnU = document.getElementById('btnUndo');
            const btnR = document.getElementById('btnRedo');
            if (btnU) btnU.disabled = (undoStack.length === 0 && !interactionInitialState);
            if (btnR) btnR.disabled = (redoStack.length === 0);
        }

        function updateEraseUi() {
            const b = document.getElementById('btnEraseMode');
            if (b) {
                b.classList.toggle('is-on', eraseMode);
                b.textContent = eraseMode ? '🧽 지우개 켜짐 (누르면 끄기)' : '🧽 디자인 지우개 켜기';
            }
            const c = document.getElementById('btnEraseClear');
            if (c) c.disabled = !(eraseMarks.left.length || eraseMarks.right.length);
            document.querySelectorAll('.btn-heal-mode').forEach(function (hb) {
                hb.classList.toggle('is-on', healMode);
                hb.textContent = healMode ? '🩹 잔흔 지우기 켜짐 (누르면 끄기)' : '🩹 기존 눈썹 잔흔 지우기';
            });
            const hc = document.getElementById('btnHealClear');
            if (hc) hc.disabled = !healMarks.length;
            canvas.classList.toggle('erase-on', eraseMode || healMode);
        }

        /** 잔흔 지우기: 화면 자리(캔버스 좌표) → 사진 픽셀 자리에 붓 자국을 더한다 */
        const HEAL_R = [0, 0.006, 0.010, 0.015, 0.022, 0.032];
        function healAt(x, y) {
            const w = bgImg.naturalWidth || bgImg.width || canvas.width;
            const k = w / canvas.width;
            const r = (HEAL_R[healSize] || 0.015) * w;
            const px = x * k, py = y * k;
            const last = healMarks[healMarks.length - 1];
            if (!last || Math.hypot(last[0] - px, last[1] - py) > r / 3) {
                healMarks.push([Math.round(px * 10) / 10, Math.round(py * 10) / 10, Math.round(r * 10) / 10]);
                invalidateBgFilter();
            }
            eraseCursor = { x: x, y: y, r: r / k };
            requestDraw();
        }
        function brushAt(x, y) { if (healMode) healAt(x, y); else eraseAt(x, y); }

        /** 지우개: 화면 자리(사진 좌표) → 그 눈썹 상자 안 비율 자리에 지운 점을 더한다 */
        function eraseAt(x, y) {
            const sides = (browMoveTarget === 'left' || browMoveTarget === 'right') ? [browMoveTarget] : ['left', 'right'];
            let best = null, bd = Infinity;
            sides.forEach(function (sd) {
                const g = browGeom(sd);
                const dx = x - g.x, dy = y - g.y, a = -g.rot * Math.PI / 180;
                const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
                const u = lx / g.w, v = ly / g.h;
                const d = Math.hypot(u, v * g.h / g.w);
                if (Math.abs(u) < 0.6 && Math.abs(v) < 1.2 && d < bd) { bd = d; best = { sd: sd, u: u, v: v, g: g }; }
            });
            const R = [0, 0.05, 0.08, 0.12, 0.18, 0.26][eraseSize] || 0.12;   // 눈썹 높이 대비
            if (best) {
                const r = R * best.g.h / best.g.w;
                const arr = eraseMarks[best.sd];
                const last = arr[arr.length - 1];
                // 너무 촘촘하면 건너뛴다 (반지름의 1/3 보다 가까우면)
                if (!last || Math.hypot(last[0] - best.u, (last[1] - best.v) * best.g.h / best.g.w) > r / 3) {
                    arr.push([+best.u.toFixed(4), +best.v.toFixed(4), +r.toFixed(4)]);
                }
            }
            const gg = browGeom('left');
            eraseCursor = { x: x, y: y, r: R * gg.h };
            requestDraw();
        }

        function syncAllControlsFromState() {
            const setVal = (id, val, suffix) => {
                const el = document.getElementById(id);
                if (el) el.value = val;
                const vEl = document.getElementById('val' + id.replace('rng', ''));
                if (vEl) vEl.innerText = val + (suffix || '');
            };

            // [왼쪽]/[오른쪽] 을 골랐으면 그쪽 눈썹의 실제 값을 보여 준다
            const sd = sliderSide();
            const sv = (base, key) => sd ? base + sideAdj[sd][key] : base;
            setVal('rngScale', sv(curScale, 'scale'), '%');
            setVal('rngWidth', sv(curWidth, 'width'), '%');
            setVal('rngHeight', sv(curHeight, 'height'), '%');
            setVal('rngRot', sv(curRot, 'rot'), '°');
            setVal('rngSpacing', sv(curSpacing, 'spacing'), 'px');
            setVal('rngVert', sv(curVert, 'vert'), 'px');
            setVal('rngOpacity', sv(curOpacity, 'opacity'), '%');
            setVal('rngNatBrow', curNatBrow, '%');
            setVal('rngRound', sv(curRound, 'round'), '%');
            setVal('rngHead', sd ? curHead + (sideAdj[sd].head || 0) : curHead, '%');
            setVal('rngDeep', sd ? curDeep + (sideAdj[sd].deep || 0) : curDeep, '%');
            setVal('rngTail', sd ? curTail + (sideAdj[sd].tail || 0) : curTail, '%');
            setVal('rngArch', sd ? curArch + (sideAdj[sd].arch || 0) : curArch, '%');
            {
                const sv2 = sd ? curArchShape + (sideAdj[sd].archShape || 0) : curArchShape;
                const el = document.getElementById('rngArchShape'); if (el) el.value = sv2;
                const vEl = document.getElementById('valArchShape'); if (vEl) vEl.innerText = archShapeLabel(sv2);
            }
            updateEraseUi();
            {
                const pv = sv(curPeak, 'peak');
                const el = document.getElementById('rngPeak'); if (el) el.value = pv;
                const vEl = document.getElementById('valPeak'); if (vEl) vEl.innerText = peakLabel(pv);
            }
            setVal('rngLRot', curLRot, '°');
            setVal('rngRRot', curRRot, '°');
            setVal('rngBright', curBright, '%');
            setVal('rngContrast', curContrast, '%');
            setVal('rngSaturate', curSaturate, '%');
            setVal('rngImgZoom', curImgZoom, '%');
            setVal('rngImgPanX', curImgPanX, 'px');
            setVal('rngImgPanY', curImgPanY, 'px');
            setVal('rngGuideLineWidth', guideLineWidth.toFixed(1), 'px');
            setVal('rngGuideLineOpacity', Math.round(guideLineOpacity), '%');

            const chkG = document.getElementById('chkShow3Guides');
            if (chkG) chkG.checked = show3Guides;
            const chkHG = document.getElementById('chkShowHGuides');
            if (chkHG) chkHG.checked = showHGuides;
            const chkLM = document.getElementById('chkLiveMirror');
            if (chkLM) chkLM.checked = liveMirror;

            const inputColorPicker = document.getElementById('inputColorPicker');
            const selectColorPreset = document.getElementById('selectColorPreset');
            if (inputColorPicker) inputColorPicker.value = curHex;
            if (selectColorPreset) {
                if (["#000000", "#262626", "#3D2B1F", "#5C4033", "#4E4B46", "#8B5A2B"].includes(curHex.toUpperCase())) {
                    selectColorPreset.value = curHex.toUpperCase();
                } else {
                    selectColorPreset.value = "custom";
                }
            }
            updateColorDisplay();

            document.querySelectorAll('.brow-move-target-btn').forEach(b => {
                b.classList.toggle('active', b.getAttribute('data-target') === browMoveTarget);
            });
            notifySide();
        }

        // 색상 상태 및 틴팅 캐시
        let curHex = CFG.cur_hex;
        const tintCache = {};

        function parseHex(hex) {
            if (!hex || typeof hex !== 'string' || !hex.startsWith('#') || hex.length < 7) {
                return { r: 0, g: 0, b: 0 };
            }
            const r = parseInt(hex.slice(1, 3), 16);
            const g = parseInt(hex.slice(3, 5), 16);
            const b = parseInt(hex.slice(5, 7), 16);
            return {
                r: isNaN(r) ? 0 : r,
                g: isNaN(g) ? 0 : g,
                b: isNaN(b) ? 0 : b
            };
        }

        function updateColorDisplay() {
            const colorChip = document.getElementById('colorChip');
            const colorHexText = document.getElementById('colorHexText');
            const colorRgbText = document.getElementById('colorRgbText');
            if (colorChip) colorChip.style.backgroundColor = curHex;
            if (colorHexText) colorHexText.innerText = curHex;
            const rgb = parseHex(curHex);
            if (colorRgbText) colorRgbText.innerText = "RGB(" + rgb.r + ", " + rgb.g + ", " + rgb.b + ")";
        }

        function getTintedEyebrow(img, hexColor) {
            if (!img || !img.width || !img.height) return img;
            if (!hexColor || hexColor.toUpperCase() === CFG.cur_hex.toUpperCase()) return img;
            const key = hexColor + '_' + (img === rawLImg ? 'L' : 'R');
            if (tintCache[key]) return tintCache[key];

            try {
                const rgb = parseHex(hexColor);
                const tCanvas = document.createElement('canvas');
                tCanvas.width = img.width;
                tCanvas.height = img.height;
                const tCtx = tCanvas.getContext('2d', { willReadFrequently: true });
                tCtx.drawImage(img, 0, 0);

                const imgData = tCtx.getImageData(0, 0, tCanvas.width, tCanvas.height);
                const data = imgData.data;

                for (let i = 0; i < data.length; i += 4) {
                    const a = data[i + 3];
                    if (a === 0) continue;
                    const luma = (0.299 * data[i] + 0.587 * data[i+1] + 0.114 * data[i+2]) / 255.0;
                    data[i] = Math.min(255, Math.max(0, Math.round(rgb.r * (1.0 - 0.4 * luma))));
                    data[i+1] = Math.min(255, Math.max(0, Math.round(rgb.g * (1.0 - 0.4 * luma))));
                    data[i+2] = Math.min(255, Math.max(0, Math.round(rgb.b * (1.0 - 0.4 * luma))));
                }
                tCtx.putImageData(imgData, 0, 0);
                tintCache[key] = tCanvas;
                return tCanvas;
            } catch(e) {
                return img;
            }
        }

        // 🌙 화살표 시작점(산 아래)과 끝점(꼬리 꼭짓점) 사이를 자연스럽게 이어주는 에르미트(Hermite) 스무스 브릿지 알고리즘
        function getProcessedEyebrow(img, hexColor, roundVal) {
            if (!img || !img.width || !img.height) return img;
            const isLeft = (img === rawLImg);
            const roundKey = hexColor + '_HBRG_' + roundVal + '_' + (isLeft ? 'L' : 'R');
            if (tintCache[roundKey]) return tintCache[roundKey];

            const baseTint = getTintedEyebrow(img, hexColor);
            if (!roundVal || roundVal <= 0) {
                tintCache[roundKey] = baseTint;
                return baseTint;
            }

            try {
                const w = baseTint.width;
                const h = baseTint.height;
                const rgb = parseHex(hexColor);

                const rCanvas = document.createElement('canvas');
                rCanvas.width = w;
                rCanvas.height = h;
                const rCtx = rCanvas.getContext('2d', { willReadFrequently: true });
                rCtx.drawImage(baseTint, 0, 0);

                const imgData = rCtx.getImageData(0, 0, w, h);
                const data = imgData.data;

                // 1. 눈썹의 가로 경계(xMin ~ xMax) 및 각 열별 상단 경계선(yTop) 추출
                let xMin = w, xMax = 0;
                const yTop = new Array(w).fill(-1);
                const bodyAlpha = new Array(w).fill(210);

                for (let x = 0; x < w; x++) {
                    let aSum = 0, aCount = 0;
                    for (let y = 0; y < h; y++) {
                        const idx = (y * w + x) * 4;
                        const a = data[idx + 3];
                        if (a > 25) {
                            if (x < xMin) xMin = x;
                            if (x > xMax) xMax = x;
                            if (yTop[x] === -1) yTop[x] = y;
                            aSum += a;
                            aCount++;
                        }
                    }
                    if (aCount > 0) {
                        bodyAlpha[x] = Math.round(aSum / aCount);
                    }
                }

                if (xMin >= xMax) {
                    tintCache[roundKey] = baseTint;
                    return baseTint;
                }

                const totalLen = xMax - xMin;

                /* 눈썹산(윗선이 가장 높은 자리)을 찾는다.
                 *
                 * 꼬리 두께는 '꼬리가 날렵하냐 둥그냐' 를 보여주는 메뉴다.
                 * 그런데 부푸는 자리가 산을 넘어서면 산의 위치 자체가 옮겨져
                 * 같은 디자인이 다른 디자인이 되어 버린다. 그래서 산을
                 * 기준선으로 삼는다 — 여기까지만 채우고, 넘지 않는다. */
                let yArch = h, xArch = -1;
                for (let x = xMin; x <= xMax; x++) {
                    if (yTop[x] !== -1 && yTop[x] < yArch) { yArch = yTop[x]; xArch = x; }
                }

                // 2. 볼륨이 생길 구간: 꼬리 끝 ~ 눈썹산
                let xStart, xEnd;

                if (isLeft) {
                    xEnd = xMin;                       // 꼬리 끝
                    xStart = xArch;                    // 눈썹산
                } else {
                    xEnd = xMax;
                    xStart = xArch;
                }
                /* 산이 꼬리에 너무 붙어 있거나 반대쪽으로 치우친 디자인도 있다.
                 * 그럴 때는 예전처럼 꼬리에서 40% 지점을 쓴다. */
                const spanLen = Math.abs(xStart - xEnd);
                const wrongSide = isLeft ? (xStart <= xEnd) : (xStart >= xEnd);
                if (xArch === -1 || wrongSide
                    || spanLen < totalLen * 0.2 || spanLen > totalLen * 0.65) {
                    const bridgeRatio = 0.40;
                    xStart = isLeft
                        ? Math.min(w - 1, Math.round(xMin + bridgeRatio * totalLen))
                        : Math.max(0, Math.round(xMax - bridgeRatio * totalLen));
                }

                const yStart = yTop[xStart];
                const yEnd = yTop[xEnd];
                const dx = Math.abs(xEnd - xStart);

                if (dx <= 0 || yStart === -1 || yEnd === -1) {
                    tintCache[roundKey] = baseTint;
                    return baseTint;
                }

                // 시작점(산에서 내려오는 기울기)과 끝점(꼬리 기울기)의 연속 접선 미분값
                let mStart, mEnd;
                if (isLeft) {
                    const sampleX = Math.min(w - 1, xStart + 6);
                    mStart = (yTop[xStart] - (yTop[sampleX] !== -1 ? yTop[sampleX] : yStart)) / 6.0;
                    const sampleEnd = Math.min(w - 1, xEnd + 6);
                    mEnd = ((yTop[sampleEnd] !== -1 ? yTop[sampleEnd] : yEnd) - yTop[xEnd]) / -6.0;
                } else {
                    const sampleX = Math.max(0, xStart - 6);
                    mStart = (yTop[xStart] - (yTop[sampleX] !== -1 ? yTop[sampleX] : yStart)) / 6.0;
                    const sampleEnd = Math.max(0, xEnd - 6);
                    mEnd = ((yTop[sampleEnd] !== -1 ? yTop[sampleEnd] : yEnd) - yTop[xEnd]) / -6.0;
                }

                const pct = roundVal / 100.0;
                const minX = Math.min(xStart, xEnd);
                const maxX = Math.max(xStart, xEnd);

                /* 꼬리가 산 높이까지 차오르면 윗선이 평평해져서, 산이 어디인지
                 * 알 수 없게 된다. 산은 끝까지 뚜렷한 한 점으로 남아야 한다.
                 * 이 구간에서 가장 많이 내려간 깊이의 15% 만큼은 늘 비워 둔다. */
                let maxAvail = 0;
                for (let x = minX; x <= maxX; x++) {
                    if (yTop[x] === -1) continue;
                    const a = yTop[x] - yArch;
                    if (a > maxAvail) maxAvail = a;
                }
                const archGuard = yArch + Math.max(2, maxAvail * 0.15);

                // 3. 시작점과 끝점을 자연스러운 3차 에르미트 스플라인 브릿지로 매끄럽게 연결
                for (let x = minX; x <= maxX; x++) {
                    if (yTop[x] === -1) continue;

                    // xStart(t=0)부터 xEnd(t=1)까지의 정규화 진행률 t
                    const t = isLeft ? ((xStart - x) / dx) : ((x - xStart) / dx);
                    const clampedT = Math.max(0, Math.min(1, t));

                    // 에르미트 기저 함수
                    const h00 = 2 * clampedT * clampedT * clampedT - 3 * clampedT * clampedT + 1;
                    const h10 = clampedT * clampedT * clampedT - 2 * clampedT * clampedT + clampedT;
                    const h01 = -2 * clampedT * clampedT * clampedT + 3 * clampedT * clampedT;
                    const h11 = clampedT * clampedT * clampedT - clampedT * clampedT;

                    const yBridge = (h00 * yStart) + (h10 * dx * mStart * 0.7) + (h01 * yEnd) + (h11 * dx * mEnd * 0.7);

                    /* 볼륨의 크기를 '이 자리에서 눈썹산까지 남은 높이' 로 잰다.
                     *
                     * 예전에는 캔버스 높이의 16% 까지 sin 곡선으로 들어올렸다.
                     * 그 봉우리가 꼬리 한가운데에 생기면서 산보다 높아졌고,
                     * 결과적으로 산의 자리가 옮겨져 디자인이 통째로 달라졌다.
                     *
                     * 남은 높이로 재면 두 가지가 저절로 해결된다.
                     *   · 산에 가까워질수록 남은 높이가 0 → 볼륨도 0 이라
                     *     새 봉우리 없이 산으로 매끄럽게 이어진다
                     *   · 꼬리 쪽은 남은 높이가 크므로 그만큼 도톰해진다
                     *     — 꼬리 끝에서 산까지 고르게 볼륨이 붙는다 */
                    const avail = Math.max(0, yTop[x] - yArch);

                    // 꼬리 끝은 뾰족하게 남긴다. 끝까지 채우면 뭉툭해진다.
                    const TIP = 0.88;
                    let taper = 1.0;
                    if (clampedT > TIP) {
                        const u = (1.0 - clampedT) / (1.0 - TIP);
                        taper = u * u * (3 - 2 * u);
                    }

                    const FILL = 0.70;              // 최대치에서 산까지 70% 를 채운다
                    const camber = pct * FILL * avail * taper;

                    const baseBridgeY = (1.0 - pct) * yTop[x] + pct * Math.min(yTop[x], yBridge);
                    let yTarget = Math.min(yTop[x], baseBridgeY - camber);
                    // 마지막 방어선 — 산보다 높아지지도, 산에 닿지도 않는다
                    if (yTarget < archGuard) yTarget = archGuard;
                    if (yTarget > yTop[x]) yTarget = yTop[x];

                    const origTop = yTop[x];
                    const targetAlpha = bodyAlpha[x] || 210;

                    for (let y = Math.max(0, Math.floor(yTarget - 2)); y <= origTop; y++) {
                        const idx = (y * w + x) * 4;

                        if (y < yTarget - 1.5) {
                            data[idx + 3] = 0;
                        } else if (y < yTarget + 1.5) {
                            const edgeFactor = (y - (yTarget - 1.5)) / 3.0;
                            data[idx] = rgb.r;
                            data[idx + 1] = rgb.g;
                            data[idx + 2] = rgb.b;
                            data[idx + 3] = Math.max(data[idx + 3], Math.round(targetAlpha * edgeFactor * 0.9));
                        } else {
                            data[idx] = rgb.r;
                            data[idx + 1] = rgb.g;
                            data[idx + 2] = rgb.b;
                            data[idx + 3] = Math.max(data[idx + 3], Math.round(targetAlpha * 0.92));
                        }
                    }
                }

                rCtx.putImageData(imgData, 0, 0);
                tintCache[roundKey] = rCanvas;
                return rCanvas;
            } catch(e) {
                return baseTint;
            }
        }

        function initCanvas() {
            if (bgImg.naturalWidth && bgImg.naturalHeight) {
                canvas.width = bgImg.naturalWidth;
                canvas.height = bgImg.naturalHeight;
            } else if (!canvas.width || canvas.width < 10) {
                canvas.width = CFG.img_w;
                canvas.height = CFG.img_h;
            }
            updateFilteredBg();
            setupControls();
            syncAllControlsFromState();
            updateGuideRatios();
            renderHistoryCards();
            draw();
            notifyHeight();
        }

        function notifyHeight() {
            try {
                const h = document.documentElement.scrollHeight || document.body.scrollHeight;
                window.parent.postMessage({ type: 'streamlit:setFrameHeight', height: h + 20 }, '*');
                if (window.frameElement) {
                    window.frameElement.style.height = (h + 20) + 'px';
                }
            } catch(e) {}
        }

        window.addEventListener('resize', notifyHeight);
        setTimeout(notifyHeight, 200);
        setTimeout(notifyHeight, 800);

        function draw() {
            try {
                if (canvas.width === 0 || canvas.height === 0) {
                    canvas.width = bgImg.naturalWidth || bgImg.width || CFG.img_w;
                    canvas.height = bgImg.naturalHeight || bgImg.height || CFG.img_h;
                }
                ctx.clearRect(0, 0, canvas.width, canvas.height);

                ctx.save();
                const zoomF = curImgZoom / 100.0;
                ctx.translate(canvas.width / 2.0 + curImgPanX, canvas.height / 2.0 + curImgPanY);
                ctx.scale(zoomF, zoomF);
                ctx.translate(-canvas.width / 2.0, -canvas.height / 2.0);

                // 1. 고객 얼굴 배경 (캐시된 초고속 오프스크린 캔버스 렌더링 또는 bgImg 직접 렌더링)
                if (bgFilterDirty || !filteredBgCanvas) {
                    updateFilteredBg();
                }
                if (filteredBgCanvas && !bgFilterDirty) {
                    ctx.drawImage(filteredBgCanvas, 0, 0, canvas.width, canvas.height);
                } else {
                    const src = captureBg || bgImg;
                    if (src.complete && (src.naturalWidth || src.width) > 0) {
                        ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
                    }
                }

                // 실시간 눈썹 변형 계산 (사진 줌과 완벽 1:1 동기화) — 왼쪽·오른쪽 따로
                const gL = browGeom('left'), gR = browGeom('right');
                const targetW = gL.w;                  // 왼쪽 기준 (오른쪽은 gR 을 쓴다)
                const targetH = (gL.h + gR.h) / 2.0;   // 가로 가이드처럼 두 눈썹에 걸친 것

                // 2. 실시간 눈썹 렌더링
                const isLReady = rawLImg.complete && (rawLImg.naturalWidth || rawLImg.width) > 0;
                const isRReady = rawRImg.complete && (rawRImg.naturalWidth || rawRImg.width) > 0;

                if (isLReady && isRReady) {
                    // 왼쪽 그림은 꼬리가 왼쪽, 오른쪽 그림은 꼬리가 오른쪽
                    const kL = 'L' + curHex + gL.round + (rawLImg.src || '').length, kR = 'R' + curHex + gR.round + (rawRImg.src || '').length;
                    const drawLImg = applyErase(archWarp(shapeExtra(peakWarp(getProcessedEyebrow(rawLImg, curHex, gL.round), rawLImg, gL.peak, true, kL), rawLImg, gL, true, kL), gL, true, kL), eraseMarks.left);
                    const drawRImg = applyErase(archWarp(shapeExtra(peakWarp(getProcessedEyebrow(rawRImg, curHex, gR.round), rawRImg, gR.peak, false, kR), rawRImg, gR, false, kR), gR, false, kR), eraseMarks.right);

                    // 왼쪽 눈썹
                    if (ONE !== 'right') {
                    ctx.save();
                    ctx.translate(gL.x, gL.y);
                    ctx.rotate(gL.rot * Math.PI / 180.0);
                    ctx.globalAlpha = gL.alpha;
                    drawBrowImg(ctx, drawLImg, gL);
                    ctx.restore();
                    }

                    // 오른쪽 눈썹
                    if (ONE !== 'left') {
                    ctx.save();
                    ctx.translate(gR.x, gR.y);
                    ctx.rotate(gR.rot * Math.PI / 180.0);
                    ctx.globalAlpha = gR.alpha;
                    drawBrowImg(ctx, drawRImg, gR);
                    ctx.restore();
                    }

                    // 지우는 중: 손가락 자리에 지우개 크기 동그라미
                    if (isErasing && eraseCursor) {
                        ctx.save();
                        ctx.strokeStyle = 'rgba(255,255,255,.9)';
                        ctx.lineWidth = Math.max(1, 1.5 / zoomF);
                        ctx.setLineDash([4 / zoomF, 3 / zoomF]);
                        ctx.beginPath(); ctx.arc(eraseCursor.x, eraseCursor.y, eraseCursor.r, 0, Math.PI * 2); ctx.stroke();
                        ctx.restore();
                    }

                    if (Date.now() < peakGuideUntil) drawPeakGuides(gL, gR, zoomF);
                }

                // 4. 마우스 드래그 중 정렬 가이드 라인 및 대상 눈썹 박스
                if (isDragging) {
                    ctx.strokeStyle = '#D4AF37';
                    ctx.setLineDash([6, 6]);
                    ctx.lineWidth = Math.max(1, 2 / zoomF);
                    
                    const lx = browGeom('left').x;
                    const rx = browGeom('right').x;

                    if (activeBrowDrag === 'left' || activeBrowDrag === 'both') {
                        ctx.strokeRect(lx - gL.w/2 - 4, gL.y - gL.h/2 - 4, gL.w + 8, gL.h + 8);
                    }
                    if (activeBrowDrag === 'right' || activeBrowDrag === 'both') {
                        ctx.strokeRect(rx - gR.w/2 - 4, gR.y - gR.h/2 - 4, gR.w + 8, gR.h + 8);
                    }
                    
                    if (activeBrowDrag === 'both') {
                        ctx.beginPath();
                        ctx.moveTo(lx, leftPos.y);
                        ctx.lineTo(rx, rightPos.y);
                        ctx.stroke();
                    }
                }

                // 5. 📐 눈썹 가이드선 그리기 (선 굵기 & 투명도 사용자 조절 적용)
                const lxCenter = browGeom('left').x;
                const rxCenter = browGeom('right').x;
                const yFaceCenter = (leftPos.y + rightPos.y) / 2.0;

                const guideStrokeW = Math.max(0.4, guideLineWidth / zoomF);
                const guideAlpha = guideLineOpacity / 100.0;
                const handleR = Math.max(2, (2.8 * Math.min(1.8, Math.max(0.8, guideLineWidth))) / zoomF);

                // 좌측 3선 X 좌표
                const l1_X = lxCenter + (targetW * guideL1 / 100.0);
                const l2_X = lxCenter + (targetW * guideL2 / 100.0);
                const l3_X = lxCenter + (targetW * guideL3 / 100.0);

                // 우측 3선 X 좌표
                const r1_X = rxCenter + (gR.w * guideR1 / 100.0);
                const r2_X = rxCenter + (gR.w * guideR2 / 100.0);
                const r3_X = rxCenter + (gR.w * guideR3 / 100.0);

                if (show3Guides) {
                    function renderBrow3Lines(x1, x2, x3, yCenter, isLeft) {
                        const sideH = isLeft ? gL.h : gR.h;
                        const topY = yCenter - sideH * 0.95;
                        const botY = yCenter + sideH * 0.95;
                        const dimY = topY - 32;
                        const badgeY = dimY - 54;

                        const lines = [
                            { x: x1, name: isLeft ? '①꼬리' : '①앞머리' },
                            { x: x2, name: '②산' },
                            { x: x3, name: isLeft ? '③앞머리' : '③꼬리' }
                        ];

                        lines.forEach(l => {
                            ctx.save();
                            ctx.globalAlpha = guideAlpha;
                            // 흰색 실선
                            ctx.beginPath();
                            ctx.strokeStyle = '#FFFFFF';
                            ctx.lineWidth = guideStrokeW;
                            ctx.setLineDash([]);
                            ctx.moveTo(l.x, topY);
                            ctx.lineTo(l.x, botY);
                            ctx.stroke();

                            // 상/하단 원형 핸들
                            ctx.fillStyle = '#FFFFFF';
                            ctx.beginPath();
                            ctx.arc(l.x, topY, handleR, 0, Math.PI * 2);
                            ctx.arc(l.x, botY, handleR, 0, Math.PI * 2);
                            ctx.fill();

                            // 상단 캡션 라벨 (2배 확대)
                            ctx.font = 'bold ' + Math.max(18, Math.round(22 / zoomF)) + 'px Pretendard, sans-serif';
                            ctx.textAlign = 'center';
                            ctx.fillStyle = '#FFFFFF';
                            ctx.fillText(l.name, l.x, topY - 8);
                            ctx.restore();
                        });

                        // 구간 폭 계산
                        const minX = Math.min(x1, x2, x3);
                        const maxX = Math.max(x1, x2, x3);
                        const midX = (x1 + x2 + x3) - minX - maxX;

                        const dist1 = Math.abs(midX - minX);
                        const dist2 = Math.abs(maxX - midX);
                        const totalDist = dist1 + dist2;

                        if (totalDist > 0) {
                            const ratio1 = (dist1 / totalDist) * 100;
                            const ratio2 = (dist2 / totalDist) * 100;
                            const ratioStr = (dist1 > 0 && dist2 > 0) ? (dist2 / dist1).toFixed(2) : '1.00';

                            // 1) 구간 1 치수선 (흰색)
                            drawDimensionLine(minX, midX, dimY, `${Math.round(dist1)}px (${ratio1.toFixed(0)}%)`, '#FFFFFF');
                            // 2) 구간 2 치수선 (흰색)
                            drawDimensionLine(midX, maxX, dimY, `${Math.round(dist2)}px (${ratio2.toFixed(0)}%)`, '#FFFFFF');

                            // 3) 상단 비율 배지 (흰색 테두리 & 2배 텍스트)
                            ctx.save();
                            ctx.globalAlpha = Math.min(1.0, guideAlpha + 0.15);
                            const summaryText = `${ratio1.toFixed(0)}% : ${ratio2.toFixed(0)}% (1:${ratioStr})`;
                            ctx.font = 'bold ' + Math.max(20, Math.round(23 / zoomF)) + 'px Pretendard, sans-serif';
                            const textW = ctx.measureText(summaryText).width;
                            const badgeX = (minX + maxX) / 2.0;

                            ctx.fillStyle = 'rgba(20, 20, 20, 0.90)';
                            ctx.strokeStyle = '#FFFFFF';
                            ctx.lineWidth = Math.max(1.5, guideStrokeW);
                            const padX = 14, bh = Math.max(30, 36 / zoomF);
                            ctx.beginPath();
                            ctx.roundRect(badgeX - textW/2 - padX, badgeY - bh/2, textW + padX*2, bh, 6);
                            ctx.fill();
                            ctx.stroke();

                            ctx.fillStyle = '#FFFFFF';
                            ctx.textAlign = 'center';
                            ctx.textBaseline = 'middle';
                            ctx.fillText(summaryText, badgeX, badgeY);
                            ctx.restore();
                        }
                    }

                    renderBrow3Lines(l1_X, l2_X, l3_X, leftPos.y, true);
                    renderBrow3Lines(r1_X, r2_X, r3_X, rightPos.y, false);
                }

                // 6. 📏 눈썹 3등분 가로선 가이드 (흰색 실선 & 높이 비율 표시, 미러링 없음)
                if (showHGuides) {
                    const h1_Y = yFaceCenter + (targetH * guideH1 / 100.0);
                    const h2_Y = yFaceCenter + (targetH * guideH2 / 100.0);
                    const h3_Y = yFaceCenter + (targetH * guideH3 / 100.0);

                    const allXs = [l1_X, l2_X, l3_X, r1_X, r2_X, r3_X, lxCenter - gL.w/2, rxCenter + gR.w/2];
                    const minSpanX = Math.min(...allXs) - 20;
                    const maxSpanX = Math.max(...allXs) + 20;

                    const hLines = [
                        { y: h1_Y, name: '①상단' },
                        { y: h2_Y, name: '②중심' },
                        { y: h3_Y, name: '③하단' }
                    ];

                    hLines.forEach(hl => {
                        ctx.save();
                        ctx.globalAlpha = guideAlpha;
                        // 흰색 실선
                        ctx.beginPath();
                        ctx.strokeStyle = '#FFFFFF';
                        ctx.lineWidth = guideStrokeW;
                        ctx.setLineDash([]);
                        ctx.moveTo(minSpanX, hl.y);
                        ctx.lineTo(maxSpanX, hl.y);
                        ctx.stroke();

                        // 좌/우 끝 원형 핸들
                        ctx.fillStyle = '#FFFFFF';
                        ctx.beginPath();
                        ctx.arc(minSpanX, hl.y, handleR, 0, Math.PI * 2);
                        ctx.arc(maxSpanX, hl.y, handleR, 0, Math.PI * 2);
                        ctx.fill();

                        // 좌측 캡션 라벨 (2배 확대)
                        ctx.font = 'bold ' + Math.max(18, Math.round(22 / zoomF)) + 'px Pretendard, sans-serif';
                        ctx.textAlign = 'right';
                        ctx.textBaseline = 'middle';
                        ctx.fillStyle = '#FFFFFF';
                        ctx.fillText(hl.name, minSpanX - 10, hl.y);
                        ctx.restore();
                    });

                    // 세로 구간 높이 계산
                    const minY = Math.min(h1_Y, h2_Y, h3_Y);
                    const maxY = Math.max(h1_Y, h2_Y, h3_Y);
                    const midY = (h1_Y + h2_Y + h3_Y) - minY - maxY;

                    const hDist1 = Math.abs(midY - minY);
                    const hDist2 = Math.abs(maxY - midY);
                    const hTotalDist = hDist1 + hDist2;

                    if (hTotalDist > 0) {
                        const hRatio1 = (hDist1 / hTotalDist) * 100;
                        const hRatio2 = (hDist2 / hTotalDist) * 100;
                        const hRatioStr = (hDist1 > 0 && hDist2 > 0) ? (hDist2 / hDist1).toFixed(2) : '1.00';
                        const dimX = maxSpanX + 24;
                        const badgeX = dimX + 60;
                        const badgeY = (minY + maxY) / 2.0;

                        // 세로 구간 치수선 그리기
                        drawVerticalDimensionLine(minY, midY, dimX, `${Math.round(hDist1)}px (${hRatio1.toFixed(0)}%)`, '#FFFFFF');
                        drawVerticalDimensionLine(midY, maxY, dimX, `${Math.round(hDist2)}px (${hRatio2.toFixed(0)}%)`, '#FFFFFF');

                        // 우측 높이 비율 요약 배지 (2배 확대)
                        ctx.save();
                        ctx.globalAlpha = Math.min(1.0, guideAlpha + 0.15);
                        const hSummaryText = `높이 ${hRatio1.toFixed(0)}% : ${hRatio2.toFixed(0)}% (1:${hRatioStr})`;
                        ctx.font = 'bold ' + Math.max(20, Math.round(23 / zoomF)) + 'px Pretendard, sans-serif';
                        const textW = ctx.measureText(hSummaryText).width;

                        ctx.fillStyle = 'rgba(20, 20, 20, 0.90)';
                        ctx.strokeStyle = '#FFFFFF';
                        ctx.lineWidth = Math.max(1.5, guideStrokeW);
                        const padX = 14, bh = Math.max(30, 36 / zoomF);
                        ctx.beginPath();
                        ctx.roundRect(badgeX - padX, badgeY - bh/2, textW + padX*2, bh, 6);
                        ctx.fill();
                        ctx.stroke();

                        ctx.fillStyle = '#FFFFFF';
                        ctx.textAlign = 'left';
                        ctx.textBaseline = 'middle';
                        ctx.fillText(hSummaryText, badgeX, badgeY);
                        ctx.restore();
                    }
                }

                function drawDimensionLine(xStart, xEnd, y, text, color) {
                    if (Math.abs(xEnd - xStart) < 8) return;
                    ctx.save();
                    ctx.globalAlpha = guideAlpha;
                    ctx.strokeStyle = color;
                    ctx.fillStyle = color;
                    ctx.lineWidth = guideStrokeW;
                    ctx.setLineDash([]);

                    ctx.beginPath();
                    ctx.moveTo(xStart + 2, y);
                    ctx.lineTo(xEnd - 2, y);
                    ctx.stroke();

                    const arrowSize = Math.max(4.5, 6.5 / zoomF);
                    ctx.beginPath();
                    ctx.moveTo(xStart + 2, y);
                    ctx.lineTo(xStart + 2 + arrowSize, y - arrowSize * 0.7);
                    ctx.lineTo(xStart + 2 + arrowSize, y + arrowSize * 0.7);
                    ctx.fill();

                    ctx.beginPath();
                    ctx.moveTo(xEnd - 2, y);
                    ctx.lineTo(xEnd - 2 - arrowSize, y - arrowSize * 0.7);
                    ctx.lineTo(xEnd - 2 - arrowSize, y + arrowSize * 0.7);
                    ctx.fill();

                    // 치수 텍스트 2배 확대
                    ctx.font = 'bold ' + Math.max(18, Math.round(21 / zoomF)) + 'px Pretendard, sans-serif';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'bottom';
                    ctx.fillText(text, (xStart + xEnd) / 2.0, y - 5);
                    ctx.restore();
                }

                function drawVerticalDimensionLine(yStart, yEnd, x, text, color) {
                    if (Math.abs(yEnd - yStart) < 8) return;
                    ctx.save();
                    ctx.globalAlpha = guideAlpha;
                    ctx.strokeStyle = color;
                    ctx.fillStyle = color;
                    ctx.lineWidth = guideStrokeW;
                    ctx.setLineDash([]);

                    ctx.beginPath();
                    ctx.moveTo(x, yStart + 2);
                    ctx.lineTo(x, yEnd - 2);
                    ctx.stroke();

                    const arrowSize = Math.max(4.5, 6.5 / zoomF);
                    ctx.beginPath();
                    ctx.moveTo(x, yStart + 2);
                    ctx.lineTo(x - arrowSize * 0.7, yStart + 2 + arrowSize);
                    ctx.lineTo(x + arrowSize * 0.7, yStart + 2 + arrowSize);
                    ctx.fill();

                    ctx.beginPath();
                    ctx.moveTo(x, yEnd - 2);
                    ctx.lineTo(x - arrowSize * 0.7, yEnd - 2 - arrowSize);
                    ctx.lineTo(x + arrowSize * 0.7, yEnd - 2 - arrowSize);
                    ctx.fill();

                    // 세로 치수 텍스트 2배 확대
                    ctx.font = 'bold ' + Math.max(18, Math.round(21 / zoomF)) + 'px Pretendard, sans-serif';
                    ctx.textAlign = 'left';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(text, x + 10, (yStart + yEnd) / 2.0);
                    ctx.restore();
                }

                ctx.restore();
            } catch(e) {
                console.error("Draw error:", e);
            }
            // 비교 화면의 '시술 전' 사진도 같은 확대·이동으로 다시 그리게 알린다
            if (typeof window.__blAfterDraw === 'function') {
                try { window.__blAfterDraw(); } catch (e) {}
            }
        }

        // 지금 사진 확대·이동 상태. 비교 화면이 '시술 전' 을 같은 배율로 맞추는 데 쓴다.
        window.__blView = function () {
            return { zoom: curImgZoom, panX: curImgPanX, panY: curImgPanY };
        };

        /** 🔺 산 모양 값 글자 — 0 기본 · - 둥글게 · + 각지게 */
        function archShapeLabel(v) { v = Math.round(v); return !v ? '기본' : v < 0 ? '둥글게 ' + (-v) : '각지게 ' + v; }
        function peakLabel(v) {
            v = Math.round(v);
            return v === 0 ? '기본' : (v < 0 ? '앞으로 ' + (-v) + '%' : '뒤로 ' + v + '%');
        }

        /** 눈동자 끝·눈꼬리 기준선과 지금 눈썹산 자리 */
        function drawPeakGuides(gL, gR, zoomF) {
            const R = CFG.peak_refs;
            const k = R && R.w ? canvas.width / R.w : 1;
            const lw = Math.max(1, 1.6 / zoomF);
            const fs = Math.max(13, Math.round(17 / zoomF));
            const one = (g, ref, rawImg, tailLeft) => {
                const yTop = g.y - g.h * 1.25, yBot = g.y + g.h * 1.9;
                ctx.save();
                ctx.setLineDash([6 / zoomF, 5 / zoomF]);
                ctx.lineWidth = lw;
                ctx.font = 'bold ' + fs + 'px Pretendard, sans-serif';
                ctx.textAlign = 'center';
                const lines = [];
                // 두 선이 가까워 이름표가 겹치지 않게: 눈동자 끝은 아래, 눈꼬리는 위
                if (ref && ref.pupil) lines.push({ x: ref.pupil.x * k, c: '#7FD3FF', t: '눈동자 끝', below: true });
                if (ref && ref.corner) lines.push({ x: ref.corner.x * k, c: '#FFB37A', t: '눈꼬리', below: false });
                lines.forEach((L) => {
                    ctx.strokeStyle = L.c;
                    ctx.beginPath(); ctx.moveTo(L.x, yTop); ctx.lineTo(L.x, yBot); ctx.stroke();
                    ctx.fillStyle = 'rgba(15,12,20,.78)';
                    const tw = ctx.measureText(L.t).width + 10;
                    const by = L.below ? yBot + 2 : yTop - fs - 10;
                    ctx.fillRect(L.x - tw / 2, by, tw, fs + 8);
                    ctx.fillStyle = L.c;
                    ctx.fillText(L.t, L.x, by + fs + 2);
                });
                ctx.restore();
                // 지금 눈썹산 자리 (금색 점)
                const info = peakInfo(rawImg);
                const span = (info.x1 || 1) - (info.x0 || 0);
                let px = info.x + (tailLeft ? -1 : 1) * g.peak / 100 * span;
                const lx = (px - 0.5) * g.w, ly = (info.top - 0.5) * g.h;
                ctx.save();
                ctx.translate(g.x, g.y);
                ctx.rotate(g.rot * Math.PI / 180);
                ctx.fillStyle = '#FFD24A';
                ctx.strokeStyle = '#1A1422';
                ctx.lineWidth = Math.max(1, 2 / zoomF);
                ctx.beginPath(); ctx.arc(lx, ly - 4 / zoomF, Math.max(4, 6 / zoomF), 0, Math.PI * 2);
                ctx.fill(); ctx.stroke();
                ctx.restore();
            };
            if (ONE !== 'right') one(gL, R && R.left, rawLImg, true);
            if (ONE !== 'left') one(gR, R && R.right, rawRImg, false);
        }

        function setupControls() {
            const rngScale = document.getElementById('rngScale');
            const rngWidth = document.getElementById('rngWidth');
            const rngHeight = document.getElementById('rngHeight');
            const rngRot = document.getElementById('rngRot');
            const rngSpacing = document.getElementById('rngSpacing');
            const rngVert = document.getElementById('rngVert');
            const rngOpacity = document.getElementById('rngOpacity');
            const rngNatBrow = document.getElementById('rngNatBrow');
            const rngRound = document.getElementById('rngRound');
            const rngLRot = document.getElementById('rngLRot');
            const rngRRot = document.getElementById('rngRRot');

            const rngBright = document.getElementById('rngBright');
            const rngContrast = document.getElementById('rngContrast');
            const rngSaturate = document.getElementById('rngSaturate');
            const rngImgZoom = document.getElementById('rngImgZoom');
            const rngImgPanX = document.getElementById('rngImgPanX');
            const rngImgPanY = document.getElementById('rngImgPanY');

            const selectColorPreset = document.getElementById('selectColorPreset');
            const inputColorPicker = document.getElementById('inputColorPicker');
            const colorChip = document.getElementById('colorChip');
            const colorHexText = document.getElementById('colorHexText');
            const colorRgbText = document.getElementById('colorRgbText');

            // ↩️ 실행 취소 & 다시 실행 버튼 바인딩 (즉각 반응)
            const btnUndo = document.getElementById('btnUndo');
            const btnRedo = document.getElementById('btnRedo');
            if (btnUndo) {
                btnUndo.onclick = function(e) {
                    e.preventDefault();
                    undoAction();
                };
            }
            if (btnRedo) {
                btnRedo.onclick = function(e) {
                    e.preventDefault();
                    redoAction();
                };
            }
            updateUndoRedoButtons();

            // ⌨️ 단축키 바인딩 (Ctrl+Z: 실행취소, Ctrl+Y / Ctrl+Shift+Z: 다시실행)
            window.addEventListener('keydown', function(e) {
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
                    if (e.shiftKey) {
                        redoAction();
                    } else {
                        undoAction();
                    }
                    e.preventDefault();
                } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
                    redoAction();
                    e.preventDefault();
                }
            });

            // 🎚️ 모든 슬라이더 공통 히스토리 연동
            function bindSliderHistory(sliderEl) {
                if (!sliderEl) return;
                sliderEl.addEventListener('pointerdown', onSliderInputStart);
                sliderEl.addEventListener('touchstart', onSliderInputStart);
                sliderEl.addEventListener('change', flushPendingInteraction);
            }

            const allSliders = [
                rngScale, rngWidth, rngHeight, rngRot, rngSpacing, rngVert, rngOpacity, rngNatBrow, rngRound, rngLRot, rngRRot,
                rngBright, rngContrast, rngSaturate, rngImgZoom, rngImgPanX, rngImgPanY,
                document.getElementById('rngGuideLineWidth'), document.getElementById('rngGuideLineOpacity'),
                document.getElementById('rngGuideL1'), document.getElementById('rngGuideL2'), document.getElementById('rngGuideL3'),
                document.getElementById('rngGuideR1'), document.getElementById('rngGuideR2'), document.getElementById('rngGuideR3'),
                document.getElementById('rngGuideH1'), document.getElementById('rngGuideH2'), document.getElementById('rngGuideH3')
            ];
            allSliders.forEach(bindSliderHistory);

            if (selectColorPreset) {
                if (["#000000", "#262626", "#3D2B1F", "#5C4033", "#4E4B46", "#8B5A2B"].includes(curHex.toUpperCase())) {
                    selectColorPreset.value = curHex.toUpperCase();
                } else {
                    selectColorPreset.value = "custom";
                }
                selectColorPreset.onchange = function() {
                    if (this.value !== 'custom') {
                        recordHistory();
                        curHex = this.value;
                        if (inputColorPicker) inputColorPicker.value = curHex;
                        updateColorDisplay();
                        requestDraw();
                    }
                };
            }

            if (inputColorPicker) {
                inputColorPicker.oninput = function() {
                    onSliderInputStart();
                    curHex = this.value.toUpperCase();
                    if (selectColorPreset) selectColorPreset.value = 'custom';
                    updateColorDisplay();
                    requestDraw();
                };
                inputColorPicker.addEventListener('change', flushPendingInteraction);
            }
            updateColorDisplay();

            // 탭 전환
            const tabBtn1 = document.getElementById('tabBtn1');
            const tabBtn2 = document.getElementById('tabBtn2');
            const tabContent1 = document.getElementById('tabContent1');
            const tabContent2 = document.getElementById('tabContent2');

            tabBtn1.onclick = function() {
                tabBtn1.classList.add('active');
                tabBtn2.classList.remove('active');
                tabContent1.style.display = 'block';
                tabContent2.style.display = 'none';
                notifyHeight();
            };

            tabBtn2.onclick = function() {
                tabBtn2.classList.add('active');
                tabBtn1.classList.remove('active');
                tabContent2.style.display = 'block';
                tabContent1.style.display = 'none';
                notifyHeight();
            };

            rngScale.oninput = function() {
                onSliderInputStart();
                const v = parseFloat(this.value);
                const side = sliderSide();
                if (side) sideAdj[side].scale = v - curScale;
                else curScale = v;
                document.getElementById('valScale').innerText = v + '%';
                updateGuideRatios();
                requestDraw();
            };

            rngWidth.oninput = function() {
                onSliderInputStart();
                const v = parseFloat(this.value);
                const side = sliderSide();
                if (side) sideAdj[side].width = v - curWidth;
                else curWidth = v;
                document.getElementById('valWidth').innerText = v + '%';
                updateGuideRatios();
                requestDraw();
            };

            rngHeight.oninput = function() {
                onSliderInputStart();
                const v = parseFloat(this.value);
                const side = sliderSide();
                if (side) sideAdj[side].height = v - curHeight;
                else curHeight = v;
                document.getElementById('valHeight').innerText = v + '%';
                updateGuideRatios();
                requestDraw();
            };

            rngRot.oninput = function() {
                onSliderInputStart();
                const v = parseFloat(this.value);
                const side = sliderSide();
                if (side) sideAdj[side].rot = v - curRot;
                else curRot = v;
                document.getElementById('valRot').innerText = v + '°';
                requestDraw();
            };

            rngSpacing.oninput = function() {
                onSliderInputStart();
                const v = parseFloat(this.value);
                const side = sliderSide();
                if (side) sideAdj[side].spacing = v - curSpacing;
                else curSpacing = v;
                document.getElementById('valSpacing').innerText = v + 'px';
                requestDraw();
            };

            // 위아래 위치 — 옮긴 '차이' 만큼 두 눈썹을 같이 움직인다.
            // 절대 위치로 두면 손으로 끌어 옮겼을 때 조절바와 어긋난다.
            const rngPeak = document.getElementById('rngPeak');
            if (rngPeak) {
                rngPeak.oninput = function() {
                    onSliderInputStart();
                    const v = parseFloat(this.value);
                    const side = sliderSide();
                    if (side) sideAdj[side].peak = v - curPeak;
                    else curPeak = v;
                    document.getElementById('valPeak').innerText = peakLabel(v);
                    peakGuideUntil = Date.now() + 3000;
                    setTimeout(requestDraw, 3050);
                    requestDraw();
                };
            }

            if (rngVert) {
                rngVert.oninput = function() {
                    onSliderInputStart();
                    const v = parseFloat(this.value);
                    const side = sliderSide();
                    if (side) {
                        // 고른 쪽만 위아래로
                        const d = v - (curVert + sideAdj[side].vert);
                        sideAdj[side].vert += d;
                        if (side === 'left') leftPos.y += d; else rightPos.y += d;
                    } else {
                        const d = v - curVert;
                        curVert = v;
                        leftPos.y += d;
                        rightPos.y += d;
                    }
                    document.getElementById('valVert').innerText = Math.round(v) + 'px';
                    requestDraw();
                };
            }

            rngOpacity.oninput = function() {
                onSliderInputStart();
                const v = parseFloat(this.value);
                const side = sliderSide();
                if (side) sideAdj[side].opacity = v - curOpacity;
                else curOpacity = v;
                document.getElementById('valOpacity').innerText = v + '%';
                requestDraw();
            };

            if (rngNatBrow) {
                if (!CFG.nat_brows || !window.BrowErase) {
                    // 얼굴 인식이 눈썹을 못 잰 사진 — 덮을 자리를 모른다
                    rngNatBrow.disabled = true;
                    const v = document.getElementById('valNatBrow');
                    if (v) v.innerText = '눈썹 인식 안 됨';
                }
                rngNatBrow.oninput = function() {
                    onSliderInputStart();
                    curNatBrow = parseFloat(this.value);
                    document.getElementById('valNatBrow').innerText = curNatBrow + '%';
                    invalidateBgFilter();
                    requestDraw();
                };
            }

            rngRound.oninput = function() {
                onSliderInputStart();
                const v = parseFloat(this.value);
                const side = sliderSide();
                if (side) sideAdj[side].round = v - curRound;
                else curRound = v;
                document.getElementById('valRound').innerText = v + '%';
                requestDraw();
            };

            // 🌱 앞머리 진하기 · ↘️ 꼬리 내리기 — [왼쪽]/[오른쪽] 을 고르면 그쪽만
            [['rngHead', 'head', '%'], ['rngTail', 'tail', '%'], ['rngDeep', 'deep', '%'], ['rngArch', 'arch', '%'], ['rngArchShape', 'archShape', '']].forEach(function (d) {
                const el = document.getElementById(d[0]);
                if (!el) return;
                bindSliderHistory(el);
                el.oninput = function () {
                    onSliderInputStart();
                    const v = parseFloat(this.value);
                    const side = sliderSide();
                    if (d[1] === 'head') { if (side) sideAdj[side].head = v - curHead; else curHead = v; }
                    else if (d[1] === 'deep') { if (side) sideAdj[side].deep = v - curDeep; else curDeep = v; }
                    else if (d[1] === 'arch') { if (side) sideAdj[side].arch = v - curArch; else curArch = v; }
                    else if (d[1] === 'archShape') { if (side) sideAdj[side].archShape = v - curArchShape; else curArchShape = v; }
                    else { if (side) sideAdj[side].tail = v - curTail; else curTail = v; }
                    document.getElementById('val' + d[0].replace('rng', '')).innerText = d[1] === 'archShape' ? archShapeLabel(v) : v + d[2];
                    requestDraw();
                };
            });

            // 🧽 디자인 지우개
            const btnHeal = document.getElementById('btnHealMode');
            if (btnHeal) btnHeal.onclick = function () {
                healMode = !healMode;
                if (healMode) eraseMode = false;
                updateEraseUi();
                showToast(healMode ? '🩹 잔흔 지우기 켜짐 — 남은 자국을 문지르면 주변 피부로 메워집니다' : '✋ 잔흔 지우기 꺼짐');
            };
            const rngHeal = document.getElementById('rngHealSize');
            if (rngHeal) rngHeal.oninput = function () {
                healSize = parseFloat(this.value);
                document.getElementById('valHealSize').innerText = ['', '아주 작게', '작게', '보통', '크게', '아주 크게'][healSize] || healSize;
            };
            const btnHealClear = document.getElementById('btnHealClear');
            if (btnHealClear) btnHealClear.onclick = function () {
                if (!healMarks.length) return;
                recordHistory();
                healMarks = [];
                invalidateBgFilter();
                updateEraseUi();
                requestDraw();
                showToast('↺ 잔흔 지운 곳을 모두 원래대로 되돌렸습니다.');
            };
            const btnErase = document.getElementById('btnEraseMode');
            if (btnErase) btnErase.onclick = function () {
                eraseMode = !eraseMode;
                if (eraseMode) healMode = false;
                updateEraseUi();
                showToast(eraseMode ? '🧽 지우개 켜짐 — 디자인을 문지르면 지워집니다 (두 손가락은 확대)' : '✋ 지우개 꺼짐 — 다시 눈썹을 끌어 옮길 수 있습니다');
            };
            const rngErase = document.getElementById('rngEraseSize');
            if (rngErase) rngErase.oninput = function () {
                eraseSize = parseFloat(this.value);
                document.getElementById('valEraseSize').innerText = ['', '아주 작게', '작게', '보통', '크게', '아주 크게'][eraseSize] || eraseSize;
            };
            const btnEraseClear = document.getElementById('btnEraseClear');
            if (btnEraseClear) btnEraseClear.onclick = function () {
                if (!eraseMarks.left.length && !eraseMarks.right.length) return;
                recordHistory();
                eraseMarks = { left: [], right: [] };
                updateEraseUi();
                requestDraw();
                showToast('↺ 지운 부분을 모두 되살렸습니다.');
            };

            rngLRot.oninput = function() {
                onSliderInputStart();
                curLRot = parseFloat(this.value);
                document.getElementById('valLRot').innerText = curLRot + '°';
                requestDraw();
            };

            rngRRot.oninput = function() {
                onSliderInputStart();
                curRRot = parseFloat(this.value);
                document.getElementById('valRRot').innerText = curRRot + '°';
                requestDraw();
            };

            // 이미지 편집 이벤트 (필터 변경 시 오프스크린 배경 갱신)
            rngBright.oninput = function() {
                onSliderInputStart();
                curBright = parseFloat(this.value);
                document.getElementById('valBright').innerText = curBright + '%';
                invalidateBgFilter();
                requestDraw();
            };

            rngContrast.oninput = function() {
                onSliderInputStart();
                curContrast = parseFloat(this.value);
                document.getElementById('valContrast').innerText = curContrast + '%';
                invalidateBgFilter();
                requestDraw();
            };

            rngSaturate.oninput = function() {
                onSliderInputStart();
                curSaturate = parseFloat(this.value);
                document.getElementById('valSaturate').innerText = curSaturate + '%';
                invalidateBgFilter();
                requestDraw();
            };

            rngImgZoom.oninput = function() {
                onSliderInputStart();
                curImgZoom = parseFloat(this.value);
                document.getElementById('valImgZoom').innerText = curImgZoom + '%';
                requestDraw();
            };

            rngImgPanX.oninput = function() {
                onSliderInputStart();
                curImgPanX = parseFloat(this.value);
                document.getElementById('valImgPanX').innerText = curImgPanX + 'px';
                requestDraw();
            };

            rngImgPanY.oninput = function() {
                onSliderInputStart();
                curImgPanY = parseFloat(this.value);
                document.getElementById('valImgPanY').innerText = curImgPanY + 'px';
                requestDraw();
            };

            document.getElementById('btnReset').onclick = function() {
                recordHistory();
                leftPos = { x: initLX, y: initLY };
                rightPos = { x: initRX, y: initRY };
                curScale = 100; curWidth = 100; curHeight = 100;
                curRot = 0; curSpacing = 0; curVert = 0; curOpacity = 85; curNatBrow = 100;
                curRound = 0; curLRot = 0; curRRot = 0; curPeak = 0;
                curHead = 100; curDeep = 0; curTail = 0; curArch = 0; curArchShape = 0; eraseMarks = { left: [], right: [] }; healMarks = [];
                sideAdj = { left: zeroSide(), right: zeroSide() };

                curBright = 100; curContrast = 100; curSaturate = 100;
                curImgZoom = 100; curImgPanX = 0; curImgPanY = 0;

                curHex = CFG.cur_hex;
                browMoveTarget = 'both';
                guideL1 = -48; guideL2 = 12; guideL3 = 48;
                guideR1 = -48; guideR2 = -12; guideR3 = 48;
                guideH1 = -48; guideH2 = 0; guideH3 = 48;
                guideLineWidth = 1.0;
                guideLineOpacity = 80;
                show3Guides = false;
                showHGuides = false;
                liveMirror = false;

                syncAllControlsFromState();
                invalidateBgFilter();
                syncGuideSliders();
                updateGuideRatios();
                draw();
            };

            function setBrowMoveTarget(target) {
                if (browMoveTarget !== target) {
                    recordHistory();
                    browMoveTarget = target;
                    document.querySelectorAll('.brow-move-target-btn').forEach(b => {
                        b.classList.toggle('active', b.getAttribute('data-target') === target);
                    });
                    syncAllControlsFromState();
                    notifySide();
                    requestDraw();
                }
            }

            const btnBrowMoveBoth = document.getElementById('btnBrowMoveBoth');
            if (btnBrowMoveBoth) btnBrowMoveBoth.addEventListener('click', () => setBrowMoveTarget('both'));
            const btnBrowMoveAuto = document.getElementById('btnBrowMoveAuto');
            if (btnBrowMoveAuto) btnBrowMoveAuto.addEventListener('click', () => setBrowMoveTarget('auto'));
            const btnBrowMoveLeft = document.getElementById('btnBrowMoveLeft');
            if (btnBrowMoveLeft) btnBrowMoveLeft.addEventListener('click', () => setBrowMoveTarget('left'));
            const btnBrowMoveRight = document.getElementById('btnBrowMoveRight');
            if (btnBrowMoveRight) btnBrowMoveRight.addEventListener('click', () => setBrowMoveTarget('right'));

            const btnSyncYLevel = document.getElementById('btnSyncYLevel');
            if (btnSyncYLevel) {
                btnSyncYLevel.addEventListener('click', function() {
                    recordHistory();
                    const avgY = (leftPos.y + rightPos.y) / 2.0;
                    leftPos.y = avgY;
                    rightPos.y = avgY;
                    requestDraw();
                });
            }

            // 📐 3등분선 가이드 컨트롤 & 미러링 바인딩
            const chkShow3Guides = document.getElementById('chkShow3Guides');
            if (chkShow3Guides) {
                chkShow3Guides.onchange = function() {
                    recordHistory();
                    show3Guides = this.checked;
                    requestDraw();
                };
            }

            const chkShowHGuides = document.getElementById('chkShowHGuides');
            if (chkShowHGuides) {
                chkShowHGuides.onchange = function() {
                    recordHistory();
                    showHGuides = this.checked;
                    requestDraw();
                };
            }

            const chkLiveMirror = document.getElementById('chkLiveMirror');
            if (chkLiveMirror) {
                chkLiveMirror.onchange = function() {
                    recordHistory();
                    liveMirror = this.checked;
                };
            }

            // 🎚️ 선 굵기 & 투명도 바인딩
            const elGuideLineWidth = document.getElementById('rngGuideLineWidth');
            if (elGuideLineWidth) {
                elGuideLineWidth.oninput = function() {
                    onSliderInputStart();
                    guideLineWidth = parseFloat(this.value);
                    document.getElementById('valGuideLineWidth').innerText = guideLineWidth.toFixed(1) + 'px';
                    requestDraw();
                };
            }

            const elGuideLineOpacity = document.getElementById('rngGuideLineOpacity');
            if (elGuideLineOpacity) {
                elGuideLineOpacity.oninput = function() {
                    onSliderInputStart();
                    guideLineOpacity = parseFloat(this.value);
                    document.getElementById('valGuideLineOpacity').innerText = Math.round(guideLineOpacity) + '%';
                    requestDraw();
                };
            }



            // 좌측 세로선 슬라이더
            const elGuideL1 = document.getElementById('rngGuideL1');
            if (elGuideL1) elGuideL1.oninput = function() {
                onSliderInputStart();
                guideL1 = parseFloat(this.value);
                if (liveMirror) guideR3 = -guideL1;
                syncGuideSliders();
                updateGuideRatios();
                requestDraw();
            };
            const elGuideL2 = document.getElementById('rngGuideL2');
            if (elGuideL2) elGuideL2.oninput = function() {
                onSliderInputStart();
                guideL2 = parseFloat(this.value);
                if (liveMirror) guideR2 = -guideL2;
                syncGuideSliders();
                updateGuideRatios();
                requestDraw();
            };
            const elGuideL3 = document.getElementById('rngGuideL3');
            if (elGuideL3) elGuideL3.oninput = function() {
                onSliderInputStart();
                guideL3 = parseFloat(this.value);
                if (liveMirror) guideR1 = -guideL3;
                syncGuideSliders();
                updateGuideRatios();
                requestDraw();
            };

            // 우측 세로선 슬라이더 (자유 조절)
            const elGuideR1 = document.getElementById('rngGuideR1');
            if (elGuideR1) elGuideR1.oninput = function() {
                onSliderInputStart();
                guideR1 = parseFloat(this.value);
                if (liveMirror) guideL3 = -guideR1;
                syncGuideSliders();
                updateGuideRatios();
                requestDraw();
            };
            const elGuideR2 = document.getElementById('rngGuideR2');
            if (elGuideR2) elGuideR2.oninput = function() {
                onSliderInputStart();
                guideR2 = parseFloat(this.value);
                if (liveMirror) guideL2 = -guideR2;
                syncGuideSliders();
                updateGuideRatios();
                requestDraw();
            };
            const elGuideR3 = document.getElementById('rngGuideR3');
            if (elGuideR3) elGuideR3.oninput = function() {
                onSliderInputStart();
                guideR3 = parseFloat(this.value);
                if (liveMirror) guideL1 = -guideR3;
                syncGuideSliders();
                updateGuideRatios();
                requestDraw();
            };

            // 가로선 슬라이더 (미러링 없음)
            const elGuideH1 = document.getElementById('rngGuideH1');
            if (elGuideH1) elGuideH1.oninput = function() {
                onSliderInputStart();
                guideH1 = parseFloat(this.value);
                syncGuideSliders();
                updateGuideRatios();
                requestDraw();
            };
            const elGuideH2 = document.getElementById('rngGuideH2');
            if (elGuideH2) elGuideH2.oninput = function() {
                onSliderInputStart();
                guideH2 = parseFloat(this.value);
                syncGuideSliders();
                updateGuideRatios();
                requestDraw();
            };
            const elGuideH3 = document.getElementById('rngGuideH3');
            if (elGuideH3) elGuideH3.oninput = function() {
                onSliderInputStart();
                guideH3 = parseFloat(this.value);
                syncGuideSliders();
                updateGuideRatios();
                requestDraw();
            };

            // 🪞 세로선 미러링 버튼 클릭
            const btnMirror = document.getElementById('btnMirrorLeftToRight');
            if (btnMirror) {
                btnMirror.onclick = function() {
                    recordHistory();
                    guideR1 = -guideL3;
                    guideR2 = -guideL2;
                    guideR3 = -guideL1;
                    syncGuideSliders();
                    updateGuideRatios();
                    draw();
                };
            }

            // 🔄 세로선 가이드 초기화 버튼 클릭
            const btnResetGuides = document.getElementById('btnResetGuides');
            if (btnResetGuides) {
                btnResetGuides.onclick = function() {
                    recordHistory();
                    guideL1 = -48; guideL2 = 12; guideL3 = 48;
                    guideR1 = -48; guideR2 = -12; guideR3 = 48;
                    syncGuideSliders();
                    updateGuideRatios();
                    draw();
                };
            }

            // 🔄 가로선 가이드 초기화 버튼 클릭
            const btnResetHGuides = document.getElementById('btnResetHGuides');
            if (btnResetHGuides) {
                btnResetHGuides.onclick = function() {
                    recordHistory();
                    guideH1 = -48; guideH2 = 0; guideH3 = 48;
                    syncGuideSliders();
                    updateGuideRatios();
                    draw();
                };
            }





            /**
             * 사진 오른쪽 아래에 이 앱을 산 상호를 찍는다 (2026-10-30).
             * 할인받은 묶음 키를 다른 매장이 빌려 쓰면 그 매장 고객 사진에 남의 가게 이름이 찍힌다.
             * 정상 구매자에게는 상담 사진이 곧 매장 홍보가 된다. 안내 띠를 잘라 내도 남도록 사진 안에 둔다.
             */
            function stampShop(c2, w, h) {
                const shop = (window.CFG && CFG.owner_shop) || '';
                if (!shop) return;
                const t = '© ' + shop;
                let fs = Math.max(13, Math.round(w * 0.026));
                c2.save();
                c2.font = '700 ' + fs + 'px Pretendard, "Malgun Gothic", sans-serif';
                while (c2.measureText(t).width > w * 0.6 && fs > 10) { fs--; c2.font = '700 ' + fs + 'px Pretendard, "Malgun Gothic", sans-serif'; }
                c2.textAlign = 'right';
                c2.textBaseline = 'bottom';
                const x = w - Math.round(fs * 0.8), y = h - Math.round(fs * 0.6);
                c2.shadowColor = 'rgba(0,0,0,.55)';
                c2.shadowBlur = Math.max(2, fs * 0.25);
                c2.fillStyle = 'rgba(255,255,255,.82)';
                c2.fillText(t, x, y);
                c2.restore();
            }

            /** 사진 왼쪽 위 이름표 */
            function drawTag(c2, text, x0, y0, w) {
                const fs = Math.max(14, Math.round(w * 0.03));
                c2.save();
                c2.font = '800 ' + fs + 'px Pretendard, "Malgun Gothic", sans-serif';
                const tw = Math.min(w - fs * 2, c2.measureText(text).width + fs * 1.4), th = fs * 1.9;
                const x = x0 + fs * 0.7, y = y0 + fs * 0.7;
                c2.fillStyle = 'rgba(20,16,26,.82)';
                c2.beginPath();
                if (c2.roundRect) c2.roundRect(x, y, tw, th, th / 2); else c2.rect(x, y, tw, th);
                c2.fill();
                c2.fillStyle = '#F3D774';
                c2.textAlign = 'left'; c2.textBaseline = 'middle';
                c2.fillText(text, x + fs * 0.7, y + th / 2, tw - fs * 1.4);
                c2.restore();
            }

            function renderWatermark(ctx, width, startY, height) {
                const shopTag = (window.CFG && CFG.owner_shop) ? CFG.owner_shop + ' · ' : '';
                const line1 = '[' + shopTag + '시술 상담 안내] 본 이미지는 디자인 상담을 위한 가상 시뮬레이션이며';
                const line2 = '실제 시술 후 모양, 색상 및 결과와 차이가 있을 수 있습니다.';

                // 배너 배경 및 상단 골드 라인
                ctx.fillStyle = '#181614';
                ctx.fillRect(0, startY, width, height);

                ctx.fillStyle = '#D4AF37';
                ctx.fillRect(0, startY, width, 2);

                // 반응형 폰트 크기 계산 (화면 폭에 맞춰 짤리지 않게 자동 축소)
                let fontSize = Math.max(12, Math.min(22, Math.round(width * 0.028)));
                ctx.font = '600 ' + fontSize + 'px Pretendard, "Malgun Gothic", sans-serif';
                while ((ctx.measureText(line1).width > (width - 24) || ctx.measureText(line2).width > (width - 24)) && fontSize > 9) {
                    fontSize--;
                    ctx.font = '600 ' + fontSize + 'px Pretendard, "Malgun Gothic", sans-serif';
                }
                ctx.fillStyle = '#C8C4BE';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';

                const lineHeight = Math.round(fontSize * 1.35);
                const centerY = startY + (height / 2);
                ctx.fillText(line1, width / 2, centerY - (lineHeight / 2));
                ctx.fillText(line2, width / 2, centerY + (lineHeight / 2));
            }

            function createOptimizedThumbnail(srcCanvas, maxDim = 1000) {
                const sw = srcCanvas.width;
                const sh = srcCanvas.height;
                let tw = sw;
                let th = sh;
                if (sw > maxDim || sh > maxDim) {
                    if (sw > sh) {
                        tw = maxDim;
                        th = Math.round((sh * maxDim) / sw);
                    } else {
                        th = maxDim;
                        tw = Math.round((sw * maxDim) / sh);
                    }
                }
                const tc = document.createElement('canvas');
                tc.width = tw;
                tc.height = th;
                const tCtx = tc.getContext('2d');
                tCtx.drawImage(srcCanvas, 0, 0, tw, th);
                return tc.toDataURL('image/jpeg', 0.85);
            }

            // 💾 1. 변형된 예상 디자인 고화질 PNG 다운로드 & 하단 히스토리 자동 보관
            document.getElementById('btnDownloadAfter').onclick = function() {
                const wasDragging = isDragging;
                isDragging = false;
                draw();

                const exportCanvas = document.createElement('canvas');
                const w = canvas.width;
                const h = canvas.height;
                const footerH = Math.max(56, Math.round(h * 0.075));
                exportCanvas.width = w;
                exportCanvas.height = h + footerH;
                const expCtx = exportCanvas.getContext('2d');

                // 1) 배경 단색 채움 후 렌더링된 메인 디자인 캔버스 100% 꽉 채워 복사 (우측 여백줄 완전 방지)
                expCtx.fillStyle = '#181614';
                expCtx.fillRect(0, 0, w, h + footerH);
                expCtx.drawImage(canvas, 0, 0, w, h);
                stampShop(expCtx, w, h);

                // 2) 하단 2줄 법적 안내문 워터마크 배너
                renderWatermark(expCtx, w, h, footerH);

                const fileName = getDownloadFilename('eyebrow_preview_after');
                const highResDataUrl = exportCanvas.toDataURL('image/png', 1.0);
                const thumbDataUrl = createOptimizedThumbnail(exportCanvas, 720);
                // 히스토리에는 JPEG 으로 담는다. PNG 원본은 한 장에 2.5MB 라
                // 여러 장 쌓이면 그것만으로 수십 MB 다. 내려받는 파일은 PNG 그대로다.
                const histDataUrl = exportCanvas.toDataURL('image/jpeg', 0.92);
                const histFileName = fileName.split('.png').join('.jpg');

                const link = document.createElement('a');
                link.download = fileName;
                link.href = highResDataUrl;
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);

                // 3. 자동으로 하단 히스토리에 보관 (12개 이상 무제한 누적)
                addHistoryItem('after', '✨ 예상 디자인', histDataUrl, histFileName, thumbDataUrl, w / h);
                exportCanvas.width = 0; exportCanvas.height = 0;   // 큰 캔버스 즉시 반납

                if (wasDragging) {
                    isDragging = true;
                    requestDraw();
                }
            };

            document.getElementById('btnDownloadComp').onclick = function() {
                const wasDragging = isDragging;
                isDragging = false;
                draw();

                const compCanvas = document.createElement('canvas');
                const w = canvas.width || bgImg.naturalWidth || bgImg.width;
                const h = canvas.height || bgImg.naturalHeight || bgImg.height;
                const footerH = Math.max(56, Math.round(h * 0.075));
                compCanvas.width = w * 2 + 24;
                compCanvas.height = h + 80 + footerH;
                const cCtx = compCanvas.getContext('2d');

                // 배경
                cCtx.fillStyle = '#181818';
                cCtx.fillRect(0, 0, compCanvas.width, compCanvas.height);

                // 상단 타이틀
                cCtx.fillStyle = '#D4AF37';
                cCtx.font = 'bold ' + Math.max(20, Math.round(w * 0.045)) + 'px Pretendard, "Malgun Gothic", sans-serif';
                cCtx.textAlign = 'center';
                cCtx.textBaseline = 'middle';
                cCtx.fillText('✨ Brow Preview Studio — 시술 상담 Before / After 비교', compCanvas.width / 2, 40);

                // 좌측: 시술 전 원본
                cCtx.drawImage(bgImg, 0, 75, w, h);
                
                // 우측: 실시간 변형된 캔버스
                cCtx.drawImage(canvas, w + 24, 75, w, h);
                cCtx.save(); cCtx.translate(w + 24, 75); stampShop(cCtx, w, h); cCtx.restore();
                // 위에 기법 이름표 (2026-10-30)
                drawTag(cCtx, '시술 전', 0, 75, w);
                drawTag(cCtx, '예상 디자인 · ' + window.__blTech(), w + 24, 75, w);

                // 하단 2줄 워터마크 안내 배너
                renderWatermark(cCtx, compCanvas.width, h + 80, footerH);

                const fileName = getDownloadFilename('eyebrow_before_after');
                const highResDataUrl = compCanvas.toDataURL('image/png', 1.0);
                const thumbDataUrl = createOptimizedThumbnail(compCanvas, 720);
                // 히스토리에는 JPEG 으로 담는다. PNG 원본은 한 장에 2.5MB 라
                // 여러 장 쌓이면 그것만으로 수십 MB 다. 내려받는 파일은 PNG 그대로다.
                const histDataUrl = compCanvas.toDataURL('image/jpeg', 0.92);
                const histFileName = fileName.split('.png').join('.jpg');

                const link = document.createElement('a');
                link.download = fileName;
                link.href = highResDataUrl;
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);

                // 3. 자동으로 하단 히스토리에 보관 (12개 이상 무제한 누적)
                // 2분할 그림은 가로 두 장 + 위 머리글 80px 이 붙어 비율이 다르다
                addHistoryItem('comp', '🖼️ 2분할 비교', histDataUrl, histFileName, thumbDataUrl,
                               compCanvas.width / (h + 80));
                compCanvas.width = 0; compCanvas.height = 0;

                if (wasDragging) {
                    isDragging = true;
                    requestDraw();
                }
            };
        }

        // ====================================================================
        // 🗂️ 상담 디자인 생성 히스토리 & 팝업 모달 & 2열 종합 비교표 엔진
        // ====================================================================
        const STORAGE_KEY = 'brow_preview_studio_history_v2';
        // 보관 장수. 카드로 뿌릴 때 한 장이 풀려 수 MB 를 차지해서, 저사양
        // 기기를 생각해 여섯 장으로 줄였다. 썸네일도 720px 로 낮췄다.
        // 16장 × PNG 2.5MB(=40MB) 로 들고 있던 것이 메모리 부족의 주된 원인이었다.
        const MAX_HISTORY_ITEMS = 6;

        function syncGlobalMemoryCache(items) {
            try {
                if (window.top && window.top !== window) {
                    window.top.__BROW_STUDIO_HISTORY_CACHE__ = items;
                }
            } catch(e) {}
            window.__BROW_STUDIO_HISTORY_CACHE__ = items;
        }

        function getGlobalMemoryCache() {
            try {
                if (window.top && window.top !== window && window.top.__BROW_STUDIO_HISTORY_CACHE__) {
                    return window.top.__BROW_STUDIO_HISTORY_CACHE__;
                }
            } catch(e) {}
            return window.__BROW_STUDIO_HISTORY_CACHE__ || null;
        }

        function loadHistoryFromStorage() {
            const mem = getGlobalMemoryCache();
            if (mem && mem.length > 0) return mem;

            try {
                const raw = sessionStorage.getItem(STORAGE_KEY);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (Array.isArray(parsed) && parsed.length > 0) {
                        syncGlobalMemoryCache(parsed);
                        return parsed;
                    }
                }
            } catch(e) {}
            return [];
        }

        function saveHistoryToStorage() {
            syncGlobalMemoryCache(historyItems);

            try {
                const lightItems = historyItems.slice(0, MAX_HISTORY_ITEMS).map(item => ({
                    id: item.id,
                    type: item.type,
                    tagText: item.tagText,
                    designName: item.designName,
                    thumbUrl: item.thumbUrl || item.dataUrl,
                    dataUrl: item.dataUrl,
                    color: item.color,
                    filename: item.filename,
                    timeStr: item.timeStr
                }));
                sessionStorage.setItem(STORAGE_KEY, JSON.stringify(lightItems));
            } catch(e) {
                try {
                    const ultraLight = historyItems.slice(0, MAX_HISTORY_ITEMS).map(item => ({
                        id: item.id,
                        type: item.type,
                        tagText: item.tagText,
                        designName: item.designName,
                        dataUrl: item.thumbUrl || item.dataUrl,
                        color: item.color,
                        filename: item.filename,
                        timeStr: item.timeStr
                    }));
                    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(ultraLight));
                } catch(err) {
                    console.warn('Storage quota reached; keeping items in global memory cache.');
                }
            }
        }

        const historyItems = loadHistoryFromStorage();
        let currentModalItem = null;

        /** @param aspect 안내문구 배너를 뺀 '그림만' 의 가로/세로 비.
         *               비교 보기에서 배너를 잘라낼 때 쓴다. */
        function addHistoryItem(type, tagText, highResDataUrl, fileName, thumbDataUrl, aspect) {
            const now = new Date();
            const pad = function(n) { return String(n).padStart(2, '0'); };
            const timeStr = pad(now.getHours()) + ':' + pad(now.getMinutes()) + ':' + pad(now.getSeconds());
            
            const currentDesignName = CFG.safe_design_name;
            const labelText = tagText || (type === 'comp' ? '🖼️ 2분할 비교' : '✨ 예상 디자인');

            const item = {
                id: 'brow_hist_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
                type: type || 'after',
                tagText: labelText,
                designName: `${currentDesignName} (${curHex})`,
                color: curHex,
                dataUrl: highResDataUrl,
                thumbUrl: thumbDataUrl || highResDataUrl,
                filename: fileName || getDownloadFilename('eyebrow_preview'),
                timeStr: timeStr,
                // 비교 화면의 이름표는 '고른 디자인 이름' 으로 단다.
                // 상담할 때 원장님과 고객이 서로 가리키는 말이 디자인 이름이다.
                compareLabel: currentDesignName + (type === 'comp' ? ' · 2분할' : ''),
                aspect: aspect || (canvas.width / Math.max(1, canvas.height))
            };

            historyItems.unshift(item);
            if (historyItems.length > MAX_HISTORY_ITEMS) {
                historyItems.pop();
            }

            saveHistoryToStorage();
            renderHistoryCards();
            if (window.__blHistory && window.__blHistory.onChange) window.__blHistory.onChange();
        }

        function renderHistoryCards() {
            const historyList = document.getElementById('historyList');
            const historyCount = document.getElementById('historyCount');
            if (!historyList || !historyCount) return;

            historyCount.innerText = historyItems.length + '개 저장됨';

            if (historyItems.length === 0) {
                historyList.innerHTML = `
                    <div class="history-empty" id="historyEmpty">
                        <span>✨ [Before/After 2분할 비교 저장] 또는 [변형된 예상 디자인 고화질 저장] 버튼을 누르면 이곳에 1행 2열 큰 카드 형태로 결과물이 자동 보관됩니다. (클릭 시 확대 및 재다운로드 가능)</span>
                    </div>
                `;
                notifyHeight();
                return;
            }

            historyList.innerHTML = '';
            historyItems.forEach((item, idx) => {
                const card = document.createElement('div');
                card.className = 'history-card';

                // 1. 세로로 꽉 차는 큰 썸네일 래퍼
                const thumbWrap = document.createElement('div');
                thumbWrap.className = 'history-card-thumb-wrap';
                thumbWrap.innerHTML = `
                    <img src="${item.thumbUrl || item.dataUrl}" class="history-card-thumb" loading="lazy" decoding="async" alt="${item.designName || item.tagText}">
                    <div class="history-card-overlay-btn">🔍 클릭하여 고화질 원본 크게 보기</div>
                `;
                thumbWrap.onclick = function(e) {
                    openHistoryModal(item, this);
                };
                card.appendChild(thumbWrap);

                // 2. 카드 정보 바
                const infoDiv = document.createElement('div');
                infoDiv.className = 'history-card-info';
                const tagClass = item.type === 'comp' ? 'tag-comp' : 'tag-after';
                infoDiv.innerHTML = `
                    <span class="history-card-tag ${tagClass}">${item.tagText || '✨ 눈썹 디자인'}</span>
                    <span class="history-card-time">🕒 ${item.timeStr} <strong style="color:#D4AF37; margin-left:4px;">#${historyItems.length - idx}</strong></span>
                `;
                card.appendChild(infoDiv);

                // 3. 카드 하단 액션 버튼
                const actionsDiv = document.createElement('div');
                actionsDiv.className = 'history-card-actions';

                const btnView = document.createElement('button');
                btnView.type = 'button';
                btnView.className = 'btn-card-action btn-card-view';
                btnView.innerHTML = '🔍 크게 보기';
                btnView.onclick = function(e) {
                    e.stopPropagation();
                    openHistoryModal(item, this);
                };

                const btnDownload = document.createElement('button');
                btnDownload.type = 'button';
                btnDownload.className = 'btn-card-action btn-card-download';
                btnDownload.innerHTML = '📥 다운로드';
                btnDownload.onclick = function(e) {
                    e.stopPropagation();
                    downloadHistoryItem(item);
                };

                actionsDiv.appendChild(btnView);
                actionsDiv.appendChild(btnDownload);
                card.appendChild(actionsDiv);

                historyList.appendChild(card);
            });

            notifyHeight();
        }

        /* 모바일 레이어(mobile-ui.js)가 '비교 보기'와 '전체 저장'에 쓰도록
           히스토리를 넘겨준다. 히스토리 자체는 여기서만 관리한다. */
        window.__blHistory = {
            items: function () { return historyItems.slice(); },
            download: function (item) { downloadHistoryItem(item); },
            // 비교의 '시술 전' 은 언제나 처음 불러온 맨얼굴이다.
            // bg_b64 는 입술 작업이 얹힌 사진일 수 있다.
            photo: function () { return CFG.orig_b64 || CFG.bg_b64; },
            onChange: null            // 항목이 바뀌면 모바일 레이어가 받는다
        };

        function downloadHistoryItem(item) {
            if (!item) return;
            const src = item.dataUrl || item.thumbUrl;
            if (!src) return;
            const fileName = item.filename || getDownloadFilename('eyebrow_preview');
            
            // 1. Try Blob download
            try {
                const parts = src.split(',');
                if (parts.length === 2) {
                    const mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/png';
                    const bstr = atob(parts[1]);
                    let n = bstr.length;
                    const u8arr = new Uint8Array(n);
                    while (n--) {
                        u8arr[n] = bstr.charCodeAt(n);
                    }
                    const blob = new Blob([u8arr], { type: mime });
                    const blobUrl = URL.createObjectURL(blob);
                    const link = document.createElement('a');
                    link.style.display = 'none';
                    link.href = blobUrl;
                    link.download = fileName;
                    document.body.appendChild(link);
                    link.click();
                    setTimeout(() => {
                        try {
                            document.body.removeChild(link);
                            URL.revokeObjectURL(blobUrl);
                        } catch(e) {}
                    }, 2500);
                    showToast('✅ 이미지가 다운로드되었습니다');
                    return;
                }
            } catch(e) {}

            // 2. Direct data URL link download
            try {
                const link = document.createElement('a');
                link.download = fileName;
                link.href = src;
                document.body.appendChild(link);
                link.click();
                setTimeout(() => {
                    try { document.body.removeChild(link); } catch(e) {}
                }, 1000);
                showToast('✅ 이미지가 다운로드되었습니다');
            } catch(err) {
                window.open(src, '_blank');
            }
        }

        function openHistoryModal(item, triggerElem) {
            currentModalItem = item;
            const modal = document.getElementById('historyModal');
            const modalImg = document.getElementById('modalImg');
            const modalTitle = document.getElementById('modalTitle');
            const modalContent = modal ? modal.querySelector('.history-modal-content') : null;
            if (!modal || !modalImg || !modalTitle) return;

            modalImg.src = item.dataUrl || item.thumbUrl;
            modalTitle.innerHTML = '✨ ' + (item.designName || item.tagText) + 
                                   ' <span style="font-size:0.85rem; color:#A89F91; font-weight:normal; margin-left:8px;">(🕒 ' + item.timeStr + ' / 색상: ' + (item.color || curHex) + ')</span>';
            
            let targetTop = 0;
            if (triggerElem) {
                const rect = triggerElem.getBoundingClientRect();
                targetTop = (window.pageYOffset || document.documentElement.scrollTop || 0) + rect.top - 80;
            } else {
                targetTop = window.pageYOffset || document.documentElement.scrollTop || 0;
            }
            targetTop = Math.max(20, targetTop);

            const fullHeight = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight, 2500);
            modal.style.height = fullHeight + 'px';
            modal.style.display = 'flex';
            modal.classList.add('active');

            if (modalContent) {
                modalContent.style.marginTop = targetTop + 'px';
                setTimeout(() => {
                    modalContent.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }, 20);
            }
        }

        function closeHistoryModal() {
            const modal = document.getElementById('historyModal');
            if (modal) {
                modal.style.display = 'none';
                modal.classList.remove('active');
            }
            currentModalItem = null;
        }

        const btnCloseModal = document.getElementById('btnCloseModal');
        if (btnCloseModal) btnCloseModal.onclick = closeHistoryModal;
        const btnModalCloseSecondary = document.getElementById('btnModalCloseSecondary');
        if (btnModalCloseSecondary) btnModalCloseSecondary.onclick = closeHistoryModal;
        const modalOverlay = document.getElementById('modalOverlay');
        if (modalOverlay) modalOverlay.onclick = closeHistoryModal;
        window.addEventListener('keydown', function(e) {
            if (e.key === 'Escape') closeHistoryModal();
        });

        const btnModalDownload = document.getElementById('btnModalDownload');
        if (btnModalDownload) {
            btnModalDownload.onclick = function() {
                if (currentModalItem) {
                    downloadHistoryItem(currentModalItem);
                }
            };
        }

        const btnModalOpenTab = document.getElementById('btnModalOpenTab');
        if (btnModalOpenTab) {
            btnModalOpenTab.onclick = function() {
                if (currentModalItem && (currentModalItem.dataUrl || currentModalItem.thumbUrl)) {
                    const w = window.open('', '_blank');
                    if (w) {
                        const imgSrc = currentModalItem.dataUrl || currentModalItem.thumbUrl;
                        w.document.write('<!DOCTYPE html><html><head><title>Brow Preview Studio - ' + (currentModalItem.tagText || '결과물') + '</title><style>body{margin:0;background:#111;display:flex;justify-content:center;align-items:center;min-height:100vh;}img{max-width:100%;height:auto;box-shadow:0 0 30px rgba(0,0,0,0.8);}</style></head><body><img src="' + imgSrc + '"></body></html>');
                        w.document.close();
                    } else {
                        window.open(currentModalItem.dataUrl || currentModalItem.thumbUrl, '_blank');
                    }
                }
            };
        }

        const btnClearHistory = document.getElementById('btnClearHistory');
        if (btnClearHistory) {
            btnClearHistory.onclick = async function() {
                if (historyItems.length === 0) return;
                if (await (window.pmusConfirm || window.confirm)('저장된 눈썹 디자인 상담 히스토리 내역을 모두 비우시겠습니까?')) {
                    historyItems.length = 0;
                    syncGlobalMemoryCache([]);
                    try {
                        sessionStorage.removeItem(STORAGE_KEY);
                    } catch(e) {}
                    renderHistoryCards();
                }
            };
        }



        function getMousePos(e) {
            const rect = canvas.getBoundingClientRect();
            const rawX = (e.clientX - rect.left) * (canvas.width / rect.width);
            const rawY = (e.clientY - rect.top) * (canvas.height / rect.height);
            const zoomF = curImgZoom / 100.0;
            return {
                x: (rawX - canvas.width / 2.0 - curImgPanX) / zoomF + canvas.width / 2.0,
                y: (rawY - canvas.height / 2.0 - curImgPanY) / zoomF + canvas.height / 2.0
            };
        }

        let isPanningPhoto = false;
        let startPanMouseX = 0;
        let startPanMouseY = 0;
        let startPanX = 0;
        let startPanY = 0;

        function findHoveredGuideLine(pos) {
            const gL = browGeom('left'), gR = browGeom('right');
            const targetW = gL.w;
            const targetH = (gL.h + gR.h) / 2.0;

            const lxCenter = browGeom('left').x;
            const rxCenter = browGeom('right').x;
            const yFaceCenter = (leftPos.y + rightPos.y) / 2.0;

            const tol = Math.max(10, 14 / (curImgZoom / 100.0));

            // 1. 세로선 감지
            if (show3Guides) {
                if (Math.abs(pos.y - leftPos.y) <= targetH * 1.5) {
                    const l1_X = lxCenter + (targetW * guideL1 / 100.0);
                    const l2_X = lxCenter + (targetW * guideL2 / 100.0);
                    const l3_X = lxCenter + (targetW * guideL3 / 100.0);
                    if (Math.abs(pos.x - l1_X) <= tol) return 'L1';
                    if (Math.abs(pos.x - l2_X) <= tol) return 'L2';
                    if (Math.abs(pos.x - l3_X) <= tol) return 'L3';
                }

                if (Math.abs(pos.y - rightPos.y) <= targetH * 1.5) {
                    const r1_X = rxCenter + (gR.w * guideR1 / 100.0);
                    const r2_X = rxCenter + (gR.w * guideR2 / 100.0);
                    const r3_X = rxCenter + (gR.w * guideR3 / 100.0);
                    if (Math.abs(pos.x - r1_X) <= tol) return 'R1';
                    if (Math.abs(pos.x - r2_X) <= tol) return 'R2';
                    if (Math.abs(pos.x - r3_X) <= tol) return 'R3';
                }
            }

            // 2. 가로선 감지
            if (showHGuides) {
                const h1_Y = yFaceCenter + (targetH * guideH1 / 100.0);
                const h2_Y = yFaceCenter + (targetH * guideH2 / 100.0);
                const h3_Y = yFaceCenter + (targetH * guideH3 / 100.0);

                const minX = lxCenter - targetW * 0.7;
                const maxX = rxCenter + targetW * 0.7;

                if (pos.x >= minX && pos.x <= maxX) {
                    if (Math.abs(pos.y - h1_Y) <= tol) return 'H1';
                    if (Math.abs(pos.y - h2_Y) <= tol) return 'H2';
                    if (Math.abs(pos.y - h3_Y) <= tol) return 'H3';
                }
            }

            return null;
        }

        canvas.addEventListener('contextmenu', function(e) {
            e.preventDefault();
        });

        canvas.addEventListener('mousedown', function(e) {
            interactionInitialState = captureStateSnapshot();

            if (e.button === 2) {
                // 🖱️ 우클릭 드래그: 사진 자유 이동 (Pan)
                e.preventDefault();
                isPanningPhoto = true;
                startPanMouseX = e.clientX;
                startPanMouseY = e.clientY;
                startPanX = curImgPanX;
                startPanY = curImgPanY;
                canvas.style.cursor = 'grab';
                return;
            } else if (e.button === 0) {
                const pos = getMousePos(e);
                const hLine = findHoveredGuideLine(pos);
                if (hLine) {
                    activeGuideDrag = hLine;
                    isDragging = false;
                    startX = pos.x;
                    startY = pos.y;
                    requestDraw();
                    return;
                }

                if (eraseMode || healMode) {
                    isErasing = true;
                    brushAt(pos.x, pos.y);
                    return;
                }
                // 🔒 잠겨 있으면 왼쪽 끌기도 사진 이동
                if (posLocked()) {
                    isPanningPhoto = true;
                    startPanMouseX = e.clientX;
                    startPanMouseY = e.clientY;
                    startPanX = curImgPanX;
                    startPanY = curImgPanY;
                    canvas.style.cursor = 'grab';
                    nudgeIfOnBrow(e.clientX, e.clientY);
                    return;
                }
                // 🖱️ 좌클릭: 눈썹 위치 이동
                activeBrowDrag = determineActiveBrowDrag(pos);
                isDragging = true;
                startX = pos.x;
                startY = pos.y;
                requestDraw();
            }
        });

        canvas.addEventListener('mousemove', function(e) {
            if (!isDragging && !activeGuideDrag && !isPanningPhoto) {
                const pos = getMousePos(e);
                const hLine = findHoveredGuideLine(pos);
                if (hLine) {
                    canvas.style.cursor = (hLine.startsWith('H')) ? 'ns-resize' : 'ew-resize';
                } else {
                    canvas.style.cursor = 'grab';
                }
            }
        });

        window.addEventListener('mousemove', function(e) {
            if (isErasing) {
                const pos = getMousePos(e);
                brushAt(pos.x, pos.y);
                return;
            }
            if (isPanningPhoto) {
                const dx = e.clientX - startPanMouseX;
                const dy = e.clientY - startPanMouseY;
                curImgPanX = Math.min(400, Math.max(-400, Math.round(startPanX + dx)));
                curImgPanY = Math.min(400, Math.max(-400, Math.round(startPanY + dy)));

                const rngPanX = document.getElementById('rngImgPanX');
                const rngPanY = document.getElementById('rngImgPanY');
                const valPanX = document.getElementById('valImgPanX');
                const valPanY = document.getElementById('valImgPanY');
                if (rngPanX) rngPanX.value = curImgPanX;
                if (rngPanY) rngPanY.value = curImgPanY;
                if (valPanX) valPanX.innerText = curImgPanX + 'px';
                if (valPanY) valPanY.innerText = curImgPanY + 'px';

                requestDraw();
                return;
            }

            if (activeGuideDrag) {
                const pos = getMousePos(e);
                const scaleFactor = (curScale / 100.0);
                const wFactor = (curWidth / 100.0);
                const hFactor = (curHeight / 100.0);
                const targetW = rawLImg.width * scaleFactor * wFactor;
                const targetH = rawLImg.height * scaleFactor * hFactor;
                const lxCenter = browGeom('left').x;
                const rxCenter = browGeom('right').x;
                const yFaceCenter = (leftPos.y + rightPos.y) / 2.0;

                if (activeGuideDrag === 'L1') {
                    guideL1 = Math.min(0, Math.max(-70, ((pos.x - lxCenter) / targetW) * 100));
                    if (liveMirror) guideR3 = -guideL1;
                } else if (activeGuideDrag === 'L2') {
                    guideL2 = Math.min(40, Math.max(-40, ((pos.x - lxCenter) / targetW) * 100));
                    if (liveMirror) guideR2 = -guideL2;
                } else if (activeGuideDrag === 'L3') {
                    guideL3 = Math.min(70, Math.max(0, ((pos.x - lxCenter) / targetW) * 100));
                    if (liveMirror) guideR1 = -guideL3;
                } else if (activeGuideDrag === 'R1') {
                    guideR1 = Math.min(0, Math.max(-70, ((pos.x - rxCenter) / targetW) * 100));
                    if (liveMirror) guideL3 = -guideR1;
                } else if (activeGuideDrag === 'R2') {
                    guideR2 = Math.min(40, Math.max(-40, ((pos.x - rxCenter) / targetW) * 100));
                    if (liveMirror) guideL2 = -guideR2;
                } else if (activeGuideDrag === 'R3') {
                    guideR3 = Math.min(70, Math.max(0, ((pos.x - rxCenter) / targetW) * 100));
                    if (liveMirror) guideL1 = -guideR3;
                } else if (activeGuideDrag === 'H1') {
                    guideH1 = Math.min(0, Math.max(-80, ((pos.y - yFaceCenter) / targetH) * 100));
                } else if (activeGuideDrag === 'H2') {
                    guideH2 = Math.min(40, Math.max(-40, ((pos.y - yFaceCenter) / targetH) * 100));
                } else if (activeGuideDrag === 'H3') {
                    guideH3 = Math.min(80, Math.max(0, ((pos.y - yFaceCenter) / targetH) * 100));
                }
                syncGuideSliders();
                updateGuideRatios();
                requestDraw();
                return;
            }

            if (!isDragging) return;
            const pos = getMousePos(e);
            const dx = pos.x - startX;
            const dy = pos.y - startY;

            if (activeBrowDrag === 'both') {
                leftPos.x += dx;
                leftPos.y += dy;
                rightPos.x += dx;
                rightPos.y += dy;
            } else if (activeBrowDrag === 'left') {
                leftPos.x += dx;
                leftPos.y += dy;
            } else if (activeBrowDrag === 'right') {
                rightPos.x += dx;
                rightPos.y += dy;
            }

            startX = pos.x;
            startY = pos.y;
            requestDraw();
        });

        window.addEventListener('mouseup', function(e) {
            if (isErasing) { isErasing = false; eraseCursor = null; updateEraseUi(); requestDraw(); }
            if (interactionInitialState) {
                if (isStateDifferent(interactionInitialState, captureStateSnapshot())) {
                    recordHistory(interactionInitialState);
                }
                interactionInitialState = null;
            }

            if (isPanningPhoto) {
                isPanningPhoto = false;
                canvas.style.cursor = 'default';
            }
            if (activeGuideDrag) {
                activeGuideDrag = null;
                requestDraw();
            }
            if (isDragging) {
                isDragging = false;
                requestDraw();
            }
        });

        // 🔄 더블클릭 시 원본 이미지 비율(100%) 및 위치로 즉시 복원
        /** 사진 확대·이동을 원래대로 (더블클릭과 두 번 톡톡이 함께 쓴다) */
        function resetPhotoView() {
            recordHistory();
            curImgZoom = 100;
            curImgPanX = 0;
            curImgPanY = 0;

            const rngZoom = document.getElementById('rngImgZoom');
            const valZoom = document.getElementById('valImgZoom');
            const rngPanX = document.getElementById('rngImgPanX');
            const rngPanY = document.getElementById('rngImgPanY');
            const valPanX = document.getElementById('valImgPanX');
            const valPanY = document.getElementById('valImgPanY');
            if (rngZoom) rngZoom.value = 100;
            if (valZoom) valZoom.innerText = '100%';
            if (rngPanX) rngPanX.value = 0;
            if (rngPanY) rngPanY.value = 0;
            if (valPanX) valPanX.innerText = '0px';
            if (valPanY) valPanY.innerText = '0px';

            requestDraw();
        }

        canvas.addEventListener('dblclick', function(e) {
            e.preventDefault();
            resetPhotoView();
        });

        // 폰에서는 dblclick 이 오지 않는다. touchstart 에서 기본 동작을 막기
        // 때문에 브라우저가 마우스 흉내 이벤트를 만들지 않는다.
        // 그래서 '두 번 톡톡' 을 직접 센다.
        (function bindDoubleTap() {
            let lastTap = 0, lastX = 0, lastY = 0;
            canvas.addEventListener('touchend', function(e) {
                if (e.touches.length !== 0 || e.changedTouches.length !== 1) return;
                const t = e.changedTouches[0];
                const now = Date.now();
                const near = Math.abs(t.clientX - lastX) < 30 && Math.abs(t.clientY - lastY) < 30;
                if (now - lastTap < 300 && near) {
                    lastTap = 0;
                    resetPhotoView();
                    showToast('🔍 사진을 원래 크기로 되돌렸습니다.');
                } else {
                    lastTap = now; lastX = t.clientX; lastY = t.clientY;
                }
            }, { passive: true });
        })();

        // 🔍 PC 마우스 휠 스크롤 줌인 / 줌아웃 기능
        canvas.addEventListener('wheel', function(e) {
            e.preventDefault();
            const step = (e.deltaY < 0) ? 6 : -6;
            const newZoom = Math.min(300, Math.max(50, Math.round(curImgZoom + step)));
            if (newZoom !== curImgZoom) {
                curImgZoom = newZoom;
                const rngZoom = document.getElementById('rngImgZoom');
                const valZoom = document.getElementById('valImgZoom');
                if (rngZoom) rngZoom.value = curImgZoom;
                if (valZoom) valZoom.innerText = curImgZoom + '%';
                requestDraw();
            }
        }, { passive: false });

        // 📱 모바일/태블릿 터치 & 핀치 줌인/줌아웃 기능
        let isPinching = false;
        let initialPinchDist = 0;
        let initialPinchZoom = 100;
        let initialPinchMidX = 0;
        let initialPinchMidY = 0;
        let initialPanX = 0;
        let initialPanY = 0;

        // 🔄 두 손가락 비틀기 → 눈썹 회전 (2026-10-27 현장 피드백: 조절바로 각도 맞추기가 오래 걸림)
        // 처음 움직임이 '비틀기' 쪽이면 회전으로, '벌리기' 쪽이면 지금처럼 사진 확대로 정한다.
        let pinchMode = null;          // null | 'zoom' | 'rotate'
        let initialPinchAngle = 0;
        let rotateTarget = 'both';
        let rotStart = { L: 0, R: 0 };
        function getTouchAngle(t1, t2) { return Math.atan2(t2.clientY - t1.clientY, t2.clientX - t1.clientX) * 180 / Math.PI; }
        function toImgPt(t) {
            const rect = canvas.getBoundingClientRect();
            const rawX = (t.clientX - rect.left) * (canvas.width / rect.width);
            const rawY = (t.clientY - rect.top) * (canvas.height / rect.height);
            const zoomF = curImgZoom / 100.0;
            return { x: (rawX - canvas.width / 2.0 - curImgPanX) / zoomF + canvas.width / 2.0,
                     y: (rawY - canvas.height / 2.0 - curImgPanY) / zoomF + canvas.height / 2.0 };
        }
        const wrap180 = (a) => { while (a > 180) a -= 360; while (a < -180) a += 360; return a; };

        // 🔒 위치 잠금 (2026-12-04 원장님: 사진을 키우다 손가락이 눈썹에 닿아 자리가 틀어진다)
        //   mobile-ui.js 의 사진 위 [위치 잠금] 단추가 window.__posLock 을 켜고 끈다 (기본 잠금).
        //   잠겨 있으면 한 손가락은 사진 이동, 두 손가락은 확대만(비틀기 회전 없음). 눈썹 자리는 조절바로만 바뀐다.
        //   지우개 · 결 메우기 붓과 안내선 끌기는 잠금과 상관없이 그대로 쓴다.
        function posLocked() { return window.__posLock === true; }
        let lockPan = null;
        function setPhotoPan(x, y) {
            const z = curImgZoom / 100;
            const limX = Math.max(400, Math.round(canvas.width * (z - 1) / 2));
            const limY = Math.max(400, Math.round(canvas.height * (z - 1) / 2));
            curImgPanX = Math.min(limX, Math.max(-limX, Math.round(x)));
            curImgPanY = Math.min(limY, Math.max(-limY, Math.round(y)));
            const rngPanX = document.getElementById('rngImgPanX');
            const rngPanY = document.getElementById('rngImgPanY');
            const valPanX = document.getElementById('valImgPanX');
            const valPanY = document.getElementById('valImgPanY');
            if (rngPanX) rngPanX.value = curImgPanX;
            if (rngPanY) rngPanY.value = curImgPanY;
            if (valPanX) valPanX.innerText = curImgPanX + 'px';
            if (valPanY) valPanY.innerText = curImgPanY + 'px';
            requestDraw();
        }
        function startLockPan(cx, cy) { lockPan = { sx: cx, sy: cy, px: curImgPanX, py: curImgPanY }; }
        function moveLockPan(cx, cy) {
            if (!lockPan) return;
            // 손가락이 움직인 만큼 사진도 같이 움직이게 화면 픽셀 → 캔버스 픽셀
            const rect = canvas.getBoundingClientRect();
            const k = rect.width ? canvas.width / rect.width : 1;
            setPhotoPan(lockPan.px + (cx - lockPan.sx) * k, lockPan.py + (cy - lockPan.sy) * k);
        }
        /** 잠긴 채 눈썹을 짚으면 잠금 단추를 살짝 흔들어 알려 준다 */
        function nudgeIfOnBrow(cx, cy) {
            if (typeof window.__posLockNudge !== 'function') return;
            const q = toImgPt({ clientX: cx, clientY: cy });
            const lx = browGeom('left').x, rx = browGeom('right').x;
            const d = Math.min(Math.hypot(q.x - lx, q.y - leftPos.y), Math.hypot(q.x - rx, q.y - rightPos.y));
            if (d < canvas.width * 0.14) { try { window.__posLockNudge(); } catch (err) { /* 없어도 된다 */ } }
        }

        function getTouchDist(t1, t2) {
            const dx = t1.clientX - t2.clientX;
            const dy = t1.clientY - t2.clientY;
            return Math.sqrt(dx * dx + dy * dy);
        }

        function getTouchMid(t1, t2) {
            return {
                x: (t1.clientX + t2.clientX) / 2,
                y: (t1.clientY + t2.clientY) / 2
            };
        }

        canvas.addEventListener('touchstart', function(e) {
            if (!interactionInitialState) interactionInitialState = captureStateSnapshot();

            if (e.touches.length === 1 && (eraseMode || healMode)) {
                isPinching = false;
                isDragging = false;
                isErasing = true;
                const q = toImgPt(e.touches[0]);
                brushAt(q.x, q.y);
                if (e.cancelable) e.preventDefault();
            } else if (e.touches.length === 1 && posLocked()) {
                isPinching = false;
                isDragging = false;
                startLockPan(e.touches[0].clientX, e.touches[0].clientY);
                nudgeIfOnBrow(e.touches[0].clientX, e.touches[0].clientY);
                if (e.cancelable) e.preventDefault();
            } else if (e.touches.length === 1) {
                isPinching = false;
                const touch = e.touches[0];
                const rect = canvas.getBoundingClientRect();
                const rawX = (touch.clientX - rect.left) * (canvas.width / rect.width);
                const rawY = (touch.clientY - rect.top) * (canvas.height / rect.height);
                const zoomF = curImgZoom / 100.0;
                startX = (rawX - canvas.width / 2.0 - curImgPanX) / zoomF + canvas.width / 2.0;
                startY = (rawY - canvas.height / 2.0 - curImgPanY) / zoomF + canvas.height / 2.0;
                activeBrowDrag = determineActiveBrowDrag({ x: startX, y: startY });
                isDragging = true;
                requestDraw();
            } else if (e.touches.length === 2) {
                isDragging = false;
                if (isErasing) { isErasing = false; eraseCursor = null; }
                isPinching = true;
                lockPan = null;
                pinchMode = posLocked() ? 'zoom' : null;   // 잠겨 있으면 비틀기 회전 없이 확대만
                initialPinchAngle = getTouchAngle(e.touches[0], e.touches[1]);
                {
                    const a = toImgPt(e.touches[0]), b = toImgPt(e.touches[1]);
                    rotateTarget = (browMoveTarget === 'left' || browMoveTarget === 'right') ? browMoveTarget
                        : (browMoveTarget === 'auto' ? determineActiveBrowDrag({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }) : 'both');
                    if (rotateTarget === 'auto') rotateTarget = 'both';
                }
                rotStart = { L: curLRot, R: curRRot };
                initialPinchDist = getTouchDist(e.touches[0], e.touches[1]);
                initialPinchZoom = curImgZoom;
                const mid = getTouchMid(e.touches[0], e.touches[1]);
                initialPinchMidX = mid.x;
                initialPinchMidY = mid.y;
                initialPanX = curImgPanX;
                initialPanY = curImgPanY;
            }
        }, { passive: false });

        canvas.addEventListener('touchmove', function(e) {
            if (lockPan && e.touches.length === 1) {
                if (e.cancelable) e.preventDefault();
                moveLockPan(e.touches[0].clientX, e.touches[0].clientY);
                return;
            }
            if (isErasing && e.touches.length === 1) {
                if (e.cancelable) e.preventDefault();
                const q = toImgPt(e.touches[0]);
                brushAt(q.x, q.y);
                return;
            }
            if (isPinching && e.touches.length === 2) {
                if (e.cancelable) e.preventDefault();
                const currentDist = getTouchDist(e.touches[0], e.touches[1]);
                const dAng = wrap180(getTouchAngle(e.touches[0], e.touches[1]) - initialPinchAngle);
                if (!pinchMode && initialPinchDist > 0) {
                    const sc = Math.abs(currentDist / initialPinchDist - 1);
                    if (Math.abs(dAng) > 12 && sc < 0.15) pinchMode = 'rotate';
                    else if (sc > 0.12) pinchMode = 'zoom';
                }
                if (pinchMode === 'rotate') {
                    // 손가락을 돌린 만큼 그대로 (360도 어느 쪽이든). [함께] 는 두 눈썹을 거울처럼.
                    const d = Math.round(dAng * 2) / 2;
                    if (rotateTarget === 'left') curLRot = wrap180(rotStart.L + d);
                    else if (rotateTarget === 'right') curRRot = wrap180(rotStart.R + d);
                    else { curLRot = wrap180(rotStart.L + d); curRRot = wrap180(rotStart.R - d); }
                    const vl = document.getElementById('valLRot'), vr = document.getElementById('valRRot');
                    const rl = document.getElementById('rngLRot'), rr = document.getElementById('rngRRot');
                    if (rl) rl.value = curLRot; if (vl) vl.innerText = curLRot + '°';
                    if (rr) rr.value = curRRot; if (vr) vr.innerText = curRRot + '°';
                    requestDraw();
                    return;
                }
                if (pinchMode === 'zoom' && initialPinchDist > 0) {
                    const factor = currentDist / initialPinchDist;
                    curImgZoom = Math.min(300, Math.max(50, Math.round(initialPinchZoom * factor)));
                    
                    const rngZoom = document.getElementById('rngImgZoom');
                    const valZoom = document.getElementById('valImgZoom');
                    if (rngZoom) rngZoom.value = curImgZoom;
                    if (valZoom) valZoom.innerText = curImgZoom + '%';

                    // 2손가락 이동 시 사진 위치(Pan)도 부드럽게 연동
                    const mid = getTouchMid(e.touches[0], e.touches[1]);
                    const deltaX = mid.x - initialPinchMidX;
                    const deltaY = mid.y - initialPinchMidY;
                    curImgPanX = Math.min(200, Math.max(-200, Math.round(initialPanX + deltaX)));
                    curImgPanY = Math.min(200, Math.max(-200, Math.round(initialPanY + deltaY)));
                    
                    const rngPanX = document.getElementById('rngImgPanX');
                    const rngPanY = document.getElementById('rngImgPanY');
                    const valPanX = document.getElementById('valImgPanX');
                    const valPanY = document.getElementById('valImgPanY');
                    if (rngPanX) rngPanX.value = curImgPanX;
                    if (rngPanY) rngPanY.value = curImgPanY;
                    if (valPanX) valPanX.innerText = curImgPanX + 'px';
                    if (valPanY) valPanY.innerText = curImgPanY + 'px';

                    requestDraw();
                }
            } else if (isDragging && e.touches.length === 1) {
                if (e.cancelable) e.preventDefault();
                const touch = e.touches[0];
                const rect = canvas.getBoundingClientRect();
                const rawX = (touch.clientX - rect.left) * (canvas.width / rect.width);
                const rawY = (touch.clientY - rect.top) * (canvas.height / rect.height);
                const zoomF = curImgZoom / 100.0;
                const mx = (rawX - canvas.width / 2.0 - curImgPanX) / zoomF + canvas.width / 2.0;
                const my = (rawY - canvas.height / 2.0 - curImgPanY) / zoomF + canvas.height / 2.0;
                
                const dx = mx - startX;
                const dy = my - startY;

                if (activeBrowDrag === 'both') {
                    leftPos.x += dx;
                    leftPos.y += dy;
                    rightPos.x += dx;
                    rightPos.y += dy;
                } else if (activeBrowDrag === 'left') {
                    leftPos.x += dx;
                    leftPos.y += dy;
                } else if (activeBrowDrag === 'right') {
                    rightPos.x += dx;
                    rightPos.y += dy;
                }

                startX = mx;
                startY = my;
                requestDraw();
            }
        }, { passive: false });

        canvas.addEventListener('touchend', function(e) {
            if (interactionInitialState) {
                if (isStateDifferent(interactionInitialState, captureStateSnapshot())) {
                    recordHistory(interactionInitialState);
                }
                interactionInitialState = null;
            }

            if (isErasing && e.touches.length === 0) {
                isErasing = false; eraseCursor = null; updateEraseUi();
            }
            if (e.touches.length === 0) {
                isDragging = false;
                isPinching = false;
                pinchMode = null;
                lockPan = null;
                requestDraw();
            } else if (e.touches.length === 1) {
                isPinching = false;
                pinchMode = null;
                if (eraseMode || healMode) return;   // 지우개 중엔 남은 한 손가락으로 눈썹을 옮기지 않는다
                // 확대하다 한 손가락을 먼저 떼면 남은 손가락이 눈썹을 끌고 가던 것 — 잠겨 있으면 사진 이동으로
                if (posLocked()) { isDragging = false; startLockPan(e.touches[0].clientX, e.touches[0].clientY); return; }
                const touch = e.touches[0];
                const rect = canvas.getBoundingClientRect();
                const rawX = (touch.clientX - rect.left) * (canvas.width / rect.width);
                const rawY = (touch.clientY - rect.top) * (canvas.height / rect.height);
                const zoomF = curImgZoom / 100.0;
                startX = (rawX - canvas.width / 2.0 - curImgPanX) / zoomF + canvas.width / 2.0;
                startY = (rawY - canvas.height / 2.0 - curImgPanY) / zoomF + canvas.height / 2.0;
                isDragging = true;
            }
        });

        // 즉각 시작 및 다단계 강제 렌더링 스케줄링 (0초 즉각 렌더링 보장)
        initCanvas();
        onAnyImageLoaded();
        [15, 40, 90, 180, 350, 700, 1200].forEach(ms => setTimeout(onAnyImageLoaded, ms));

    })();
