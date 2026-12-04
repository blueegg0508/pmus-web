// 아코디언 토글 전역 함수
    function toggleAcc(id) {
        const el = document.getElementById(id);
        if (el) {
            el.classList.toggle('open');
        }
    }

    (function() {
        const lipData = CFG.lip_json;
        const canvas = document.getElementById('lipCanvas');
        const ctx = canvas.getContext('2d');
        canvas.width = CFG.img_w;
        canvas.height = CFG.img_h;

        // ⚡ 재사용 오프스크린 캔버스 버퍼 & 렌더링 스케줄러 상태 (TDZ 에러 완전 방지)
        let cachedAfterCanvas = null;
        let cachedTintCanvas = null;
        let cachedGlossCanvas = null;
        let renderRequested = false;

        function getBufferCanvas(name, w, h) {
            if (name === 'after') {
                if (!cachedAfterCanvas) cachedAfterCanvas = document.createElement('canvas');
                if (cachedAfterCanvas.width !== w || cachedAfterCanvas.height !== h) {
                    cachedAfterCanvas.width = w;
                    cachedAfterCanvas.height = h;
                }
                const cCtx = cachedAfterCanvas.getContext('2d');
                cCtx.clearRect(0, 0, w, h);
                return { canvas: cachedAfterCanvas, ctx: cCtx };
            } else if (name === 'tint') {
                if (!cachedTintCanvas) cachedTintCanvas = document.createElement('canvas');
                if (cachedTintCanvas.width !== w || cachedTintCanvas.height !== h) {
                    cachedTintCanvas.width = w;
                    cachedTintCanvas.height = h;
                }
                const cCtx = cachedTintCanvas.getContext('2d');
                cCtx.clearRect(0, 0, w, h);
                return { canvas: cachedTintCanvas, ctx: cCtx };
            } else if (name === 'gloss') {
                if (!cachedGlossCanvas) cachedGlossCanvas = document.createElement('canvas');
                if (cachedGlossCanvas.width !== w || cachedGlossCanvas.height !== h) {
                    cachedGlossCanvas.width = w;
                    cachedGlossCanvas.height = h;
                }
                const cCtx = cachedGlossCanvas.getContext('2d');
                cCtx.clearRect(0, 0, w, h);
                return { canvas: cachedGlossCanvas, ctx: cCtx };
            }
        }

        function requestRender() {
            if (!renderRequested) {
                renderRequested = true;
                requestAnimationFrame(() => {
                    renderRequested = false;
                    renderCanvas();
                });
            }
        }

        const bgImg = new Image();
        // 편집하지 않은 맨얼굴. '시술 전'·비교의 왼쪽은 언제나 이 그림이고,
        // 다른 부위로 넘겨줄 그림도 이 위에 굽는다.
        // bg_b64 는 눈썹 작업이 이미 얹힌 사진일 수 있다.
        let origImg = new Image();
        /** 그리는 동안 배경을 잠시 바꿔치기할 때 쓴다 (맨얼굴로 굽기) */
        let captureBg = null;

        // 👁️ 뷰 모드 ('after', 'before', 'split', 'ab' — 기법 A ↔ B 비교)
        let viewMode = 'after';
        /** 기법 A ↔ B 비교에서 왼쪽(A)에 깔 사본 (확대 · 이동 없이 그린 것) */
        let abSnapA = null;
        let splitRatio = 0.5;
        let isDraggingSplit = false;

        let isExtracted = true;

        // 원본 좌표 로드 & Left-to-Right 방향 일관성 보장
        function extractLtr(raw) {
            if (!raw || raw.length === 0) return [];
            let pts = JSON.parse(JSON.stringify(raw));
            if (pts[0][0] > pts[pts.length - 1][0]) {
                pts.reverse();
            }
            return pts;
        }

        let upperRawPts = extractLtr(lipData.upper_control_points || lipData.upper_outer || []);
        let lowerRawPts = extractLtr(lipData.lower_control_points || lipData.lower_outer || []);
        let upperInnerRawPts = extractLtr(lipData.upper_inner || []);
        let lowerInnerRawPts = extractLtr(lipData.lower_inner || []);

        // 내측 구순선(Stomion line) 안전 보정 (닫힌 입술에 맞게 중앙선 정렬)
        if (upperRawPts.length >= 2) {
            const pL = upperRawPts[0];
            const pR = upperRawPts[upperRawPts.length - 1];
            const midIdx = Math.floor(upperRawPts.length / 2);
            const uMid = upperRawPts[midIdx];
            const lMid = lowerRawPts[Math.floor(lowerRawPts.length / 2)] || uMid;
            const pMidY = (uMid[1] + lMid[1]) / 2;

            if (upperInnerRawPts.length < 3) {
                upperInnerRawPts = [
                    [pL[0], pL[1]],
                    [pL[0] * 0.72 + pR[0] * 0.28, pMidY],
                    [(pL[0] + pR[0]) / 2, pMidY],
                    [pL[0] * 0.28 + pR[0] * 0.72, pMidY],
                    [pR[0], pR[1]]
                ];
            }
            if (lowerInnerRawPts.length < 3) {
                lowerInnerRawPts = [
                    [pL[0], pL[1]],
                    [pL[0] * 0.72 + pR[0] * 0.28, pMidY],
                    [(pL[0] + pR[0]) / 2, pMidY],
                    [pL[0] * 0.28 + pR[0] * 0.72, pMidY],
                    [pR[0], pR[1]]
                ];
            }
        }
        
        let initialUpperPts = JSON.parse(JSON.stringify(upperRawPts));
        let initialLowerPts = JSON.parse(JSON.stringify(lowerRawPts));
        let initialUpperInnerPts = JSON.parse(JSON.stringify(upperInnerRawPts));
        let initialLowerInnerPts = JSON.parse(JSON.stringify(lowerInnerRawPts));

        // 보관 장수. 카드로 뿌릴 때 한 장이 풀려 수 MB 를 차지해서, 저사양
        // 기기를 생각해 여섯 장으로 줄였다. 썸네일도 720px 로 낮췄다.
        const MAX_HISTORY_ITEMS = 6;

        let undoStack = [];

        /** 되돌리기용 상태 한 장. (캔버스 드래그 · 조절바 모두 이걸 쓴다) */
        function snapshotState() {
            return {
                globalOffsetX, globalOffsetY, globalWidth,
                upperOffsetX, upperOffsetY, upperWidth,
                lowerOffsetX, lowerOffsetY, lowerWidth,
                upperTopOver, upperTopPeakVol, philtrumRound, philtrumDepth, philtrumWidth, upperHeight,
                upperBottomFullRound, upperBottomY, upperBottomCenterVol, upperBottomRound, upperBottomSideVol,
                lowerTopY, lowerTopCenterVol, lowerTopRound, lowerTopSideVol,
                lowerBottomOver, lowerBottomCenterVol, lowerBottomRound, lowerHeight,
                upperLeftCornerY, upperRightCornerY, lowerLeftCornerY, lowerRightCornerY,
                upperLeftVolume, upperRightVolume, lowerLeftVolume, lowerRightVolume,
                cornerSharpL, cornerSharpR,
                cornerOverU, cornerOverL,
                blurVal, density, gloss,
                lipHealMarks: lipHealMarks.slice()
            };
        }

        function pushUndo(state) {
            undoStack.push(state || snapshotState());
            if (undoStack.length > 20) undoStack.shift();
            // 새 작업이 생기면 '다시실행' 으로 돌아갈 곳이 없어진다
            if (typeof redoStack !== "undefined") redoStack.length = 0;
        }

        // 🎯 드래그 앤 드롭 상태
        let isDraggingLip = false;
        let selectedLip = null; // 🌟 입술 클릭 선택 상태 (외부 클릭 시 null로 초기화)
        // 🎯 이동 모드 및 오프셋 상태 (기본 'auto': 화면에서 클릭한 윗입술/아랫입술 즉시 자유 이동)
        let moveTarget = 'auto'; // 'auto' | 'both' | 'upper' | 'lower'
        let hoveredLip = null; // 'upper' | 'lower' | 'both' | null
        let globalOffsetX = 0;
        let globalOffsetY = 0;
        let globalWidth = 100;
        let upperOffsetX = 0;
        let upperOffsetY = 0;
        let upperWidth = 100;
        let lowerOffsetX = 0;
        let lowerOffsetY = 0;
        let lowerWidth = 100;
        let activeDragMode = 'both';

        // 🔍 사진 & 입술 동기화 줌/이동 상태
        let curImgZoom = 100;
        let curImgPanX = 0;
        let curImgPanY = 0;

        let startUpperX = 0;
        let startUpperY = 0;
        let startLowerX = 0;
        let startLowerY = 0;

        // 🎛️ 라인 및 렌더 옵션 상태 (기본 틴트 채움 = false)
        let showDesignLine = true;
        let showOrigLine = false;
        let fillTint = false;
        let lineWidth = 2;
        let designLineColor = '#FFD21F';
        let origLineColor = '#FFFFFF';

        // 🔗 연동 옵션
        let linkLR = true;
        let linkUpDown = false;

        // 👄 1. 윗입술 상부 경계 및 볼륨 상태
        let upperTopOver = 0;
        let upperTopPeakVol = 0;
        let philtrumRound = 0;
        let philtrumDepth = 0;
        let philtrumWidth = 0;
        let upperHeight = 100;

        // 👄 2. 윗입술 하부 경계 및 볼륨 상태
        let upperBottomFullRound = 0;
        let upperBottomY = 0;
        let upperBottomCenterVol = 0;
        let upperBottomRound = 0;
        let upperBottomSideVol = 0;

        // 👄 3. 아랫입술 상부 경계 및 볼륨 상태
        let lowerTopY = 0;
        let lowerTopCenterVol = 0;
        let lowerTopRound = 0;
        let lowerTopSideVol = 0;

        // 👄 4. 아랫입술 하부 경계 및 볼륨 상태
        let lowerBottomOver = 0;
        let lowerBottomCenterVol = 0;
        let lowerBottomRound = 0;
        let lowerHeight = 100;

        // ✨ 윗입술 & 아랫입술 입꼬리 상하 조절 및 좌우 볼륨 (윗/아래 독립 분리)
        let upperLeftCornerY = 0;
        let upperRightCornerY = 0;
        let lowerLeftCornerY = 0;
        let lowerRightCornerY = 0;
        // 입꼬리를 바깥으로 당겨 뾰족하게 만드는 정도 (0 = 원래대로)
        /* ── 입꼬리 오버립 ────────────────────────────────────────────────
         * 입술산에서 입꼬리로 이어지는 바깥쪽 구간을 자연스럽게 밀어낸다.
         * 윗입술은 위로, 아랫입술은 아래로 — 입꼬리가 들어올려진 듯 보인다.
         *
         * 입꼬리 그 점은 윗입술·아랫입술이 만나는 한 점이라 움직이지 않는다.
         * 한쪽만 올리면 두 곡선이 입꼬리에서 벌어져 입술선이 끊긴다.
         * 그래서 구간 한가운데가 가장 많이 밀리고 양 끝(입술산·입꼬리)에서
         * 0 이 되는 사인 곡선으로 민다.
         */
        let cornerOverU = 0;
        let cornerOverL = 0;
        /** 입꼬리에서 안쪽으로 이 만큼이 '바깥쪽 구간' 이다 (0~1 파라미터 기준) */
        const CORNER_OVER_REACH = 0.34;

        /**
         * 윗입술 오버립 세기 (2026-11-18 현장 의견: "입술산 각도 · 간격이 어색하다").
         * 예전에는 sin(tπ) — 한가운데(인중 골)가 가장 많이, 입술산은 그보다 덜 밀렸다.
         * 그러면 올릴수록 골이 메워져 입술산이 뭉툭해지고 둘 사이가 벌어져 보인다.
         * 입술산 ~ 입술산 구간은 똑같이 밀고(모양 그대로 평행 이동), 입꼬리로 갈수록 줄인다.
         */
        function overTopWeight(t) {
            const sn = Math.sin(t * Math.PI);
            // 입술산 ~ 입술산은 거의 같게(평행 이동), 어깨는 둥글게 — 평평하게만 밀면 윗선이 네모져 보인다
            return 0.5 * sn + 0.5 * Math.min(1, sn / Math.sin(0.34 * Math.PI));
        }

        /** 바깥쪽 구간에서의 밀어내는 세기 (0 = 안 밀림) */
        function cornerOverWeight(t) {
            const R = CORNER_OVER_REACH;
            if (t < R) return Math.sin(Math.PI * (t / R));
            if (t > 1 - R) return Math.sin(Math.PI * ((1 - t) / R));
            return 0;
        }

        let cornerSharpL = 0;
        let cornerSharpR = 0;
        let upperLeftVolume = 0;
        let upperRightVolume = 0;
        let lowerLeftVolume = 0;
        let lowerRightVolume = 0;

        // 🎨 컬러 & 기법 상태
        let currentColor = CFG.default_color;
        let currentTech = CFG.default_tech;
        // 틴트립 그라데이션 0 ~ 100 (2026-11-29 원장님): 낮을수록 입 다문 선 쪽에만 진하게, 높을수록 바깥 경계까지 번진다. 50 = 예전 모양
        let tintSpread = 50;
        function syncTintSpreadRow() {
            const row = document.getElementById('lipTintSpreadRow');
            if (row) row.style.display = currentTech === 'tint_lip' ? '' : 'none';
            const r = document.getElementById('rngTintSpread'), v = document.getElementById('valTintSpread');
            if (r) r.value = String(Math.round(tintSpread));
            if (v) v.textContent = String(Math.round(tintSpread));
        }
        /** 💧 색소 조색 — 겹쳐 올린 색소 (최대 3). 비어 있으면 currentColor 한 가지를 쓴다. [{name, hex, a(10~100)}] */
        let pigLayers = [];
        let density = 100;
        let opacity = 85;
        /** 🔅 기존 입술 진하기 (2026-10-30 현장 피드백) — 100 = 사진 그대로, 낮추면 원래 입술 자리를 피부톤으로 덮는다.
         *  틴트를 반투명으로 올리면 원래 입술색이 비쳐, 볼륨으로 넓힌 자리(피부 위)와 색이 달라 보였다. */
        let natLip = 100;
        let gloss = 0;
        /** 빛 방향 (도) — 0 = 정면 위에서, - 왼쪽에서, + 오른쪽에서. 광택이 빛 오는 쪽으로 옮겨 가고 그쪽이 더 밝다 */
        let glossAngle = 45;      // 빛이 오는 쪽 — 0° 위, 시계 방향 (90° 오른쪽 · 180° 아래 · 270° 왼쪽). 기본 45° 사선
        let blurVal = 3.5;



        function hexToRgb(hex) {
            const bigint = parseInt(hex.replace('#', ''), 16);
            return {
                r: (bigint >> 16) & 255,
                g: (bigint >> 8) & 255,
                b: bigint & 255
            };
        }

        // Catmull-Rom 열린 곡선 스플라인 생성 함수 (끝단 가상 탄젠트 보간으로 꺾임 방지)
        function computeOpenSpline(pts, numPts = 45) {
            if (!pts || pts.length < 2) return pts || [];
            const n = pts.length;
            if (n === 2) {
                const res = [];
                for (let s = 0; s <= numPts; s++) {
                    const t = s / numPts;
                    res.push([
                        pts[0][0] * (1 - t) + pts[1][0] * t,
                        pts[0][1] * (1 - t) + pts[1][1] * t
                    ]);
                }
                return res;
            }

            const pStart = [2 * pts[0][0] - pts[1][0], 2 * pts[0][1] - pts[1][1]];
            const pEnd = [2 * pts[n - 1][0] - pts[n - 2][0], 2 * pts[n - 1][1] - pts[n - 2][1]];
            const ext = [pStart, ...pts, pEnd];

            const res = [];
            function catmullRom(p0, p1, p2, p3, t) {
                const t2 = t * t;
                const t3 = t2 * t;
                const x = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
                const y = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
                return [x, y];
            }
            const segCount = ext.length - 3;
            const steps = Math.max(2, Math.floor(numPts / segCount));
            for (let i = 1; i <= segCount; i++) {
                const p0 = ext[i - 1];
                const p1 = ext[i];
                const p2 = ext[i + 1];
                const p3 = ext[i + 2];
                for (let s = 0; s < steps; s++) {
                    const t = s / steps;
                    res.push(catmullRom(p0, p1, p2, p3, t));
                }
            }
            res.push(pts[n - 1]);
            return res;
        }

        // 🌟 폐곡선 굴곡 스무딩 필터 (입꼬리 쐐기 각짐 제거 및 매끄러운 볼륨감 유지)
        function smoothClosedLoop(pts, passes = 2) {
            if (!pts || pts.length < 4) return pts || [];
            let curr = pts.map(p => [p[0], p[1]]);
            const n = curr.length;
            for (let p = 0; p < passes; p++) {
                const smoothed = [];
                for (let i = 0; i < n; i++) {
                    const pPrev = curr[(i - 1 + n) % n];
                    const pCurr = curr[i];
                    const pNext = curr[(i + 1) % n];
                    smoothed.push([
                        0.20 * pPrev[0] + 0.60 * pCurr[0] + 0.20 * pNext[0],
                        0.20 * pPrev[1] + 0.60 * pCurr[1] + 0.20 * pNext[1]
                    ]);
                }
                curr = smoothed;
            }
            return curr;
        }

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

        function isPointInPoly(pt, poly) {
            if (!poly || poly.length < 3) return false;
            let inside = false;
            for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
                const xi = poly[i][0], yi = poly[i][1];
                const xj = poly[j][0], yj = poly[j][1];
                const intersect = ((yi > pt.y) !== (yj > pt.y)) && (pt.x < (xj - xi) * (pt.y - yi) / (yj - yi) + xi);
                if (intersect) inside = !inside;
            }
            return inside;
        }

        function getBoxForPoly(pts, pad = 12) {
            if (!pts || pts.length === 0) return null;
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
            pts.forEach(p => {
                if (p[0] < minX) minX = p[0];
                if (p[0] > maxX) maxX = p[0];
                if (p[1] < minY) minY = p[1];
                if (p[1] > maxY) maxY = p[1];
            });
            return {
                x: minX - pad,
                y: minY - pad,
                w: (maxX - minX) + pad * 2,
                h: (maxY - minY) + pad * 2
            };
        }

        /**
         * 입꼬리를 바깥으로 당겨 뾰족하게 만든다.
         *
         * 두 가지를 같이 한다.
         *   1) 입꼬리 쪽 점들을 바깥으로 밀어 꼬리를 길게 뺀다
         *   2) 그 구간의 두께를 입꼬리 높이 쪽으로 눌러 끝이 가늘어지게 한다
         * 그냥 옆으로만 늘리면 끝이 뭉툭한 채로 길어지기만 해서 둘 다 필요하다.
         *
         * 윗/아랫 · 바깥/안쪽 네 곡선 모두 같은 값을 쓴다. 입꼬리는 한 점이라
         * 따로 놀면 곡선이 어긋난다.
         *
         * @param {number} t        0 = 왼쪽 입꼬리, 1 = 오른쪽 입꼬리
         * @param {number} anchorY  그 곡선이 입꼬리에서 갖는 높이 (두께를 모을 기준)
         */
        const CORNER_REACH = 0.22;      // 입꼬리에서 안쪽으로 영향이 미치는 범위

        function sharpenCorner(t, x, y, anchorY, h) {
            let amount, dir, w;
            if (t < CORNER_REACH && cornerSharpL !== 0) {
                amount = cornerSharpL; dir = -1; w = 1 - t / CORNER_REACH;
            } else if (t > 1 - CORNER_REACH && cornerSharpR !== 0) {
                amount = cornerSharpR; dir = 1; w = 1 - (1 - t) / CORNER_REACH;
            } else {
                return [x, y];
            }
            const wq = w * w;                       // 입꼬리 끝에 몰리도록
            // 0.45 배: 그냥 amount 만큼 밀면 최대치에서 입이 두 배 가까이
            // 길어져 수염처럼 보인다. 최대에서 입 너비의 절반쯤 늘어나게 맞췄다.
            x += dir * amount * 0.45 * wq * (h / 600);
            const taper = Math.max(-0.5, Math.min(0.7, amount / 60));
            y = anchorY + (y - anchorY) * (1 - taper * wq);
            return [x, y];
        }

        // 👄 1. 윗입술 상단 외곽 (상부 경계 및 볼륨) 변환
        function transformUpperOuter(pt, t) {
            const h = canvas.height;
            const u_cy = (lipData && lipData.upper_cy) ? lipData.upper_cy : (h * 0.65);
            const u_cx = (upperRawPts.length >= 2) ? (upperRawPts[0][0] + upperRawPts[upperRawPts.length - 1][0]) / 2 : (canvas.width * 0.5);
            const u_sy = upperHeight / 100.0;
            const u_sx = (upperWidth / 100.0) * (globalWidth / 100.0);

            let x = u_cx + (pt[0] - u_cx) * u_sx + globalOffsetX + upperOffsetX;
            let y = u_cy + (pt[1] - u_cy) * u_sy + globalOffsetY + upperOffsetY;

            // 인중 폭
            if (philtrumWidth !== 0) {
                const pDist = (t - 0.5);
                const pFactor = Math.sin(t * Math.PI) * Math.sign(pDist);
                x += philtrumWidth * pFactor * (h / 600);
            }

            const peakL = Math.exp(-Math.pow((t - 0.32) / 0.16, 2));
            const peakR = Math.exp(-Math.pow((t - 0.68) / 0.16, 2));
            const dipCenter = Math.exp(-Math.pow((t - 0.5) / 0.14, 2));

            // 인중 라운드 및 골 깊이 (부드러운 벨 곡선)
            if (philtrumRound !== 0) {
                y += (philtrumRound * 0.4) * (peakL + peakR - dipCenter * 0.8) * (h / 600);
            }
            if (philtrumDepth !== 0) {
                const dipWeight = Math.exp(-Math.pow((t - 0.5) / 0.16, 2));
                y += philtrumDepth * dipWeight * (h / 600);
            }
            // 상부 입술산 볼륨 (피크 강조)
            if (upperTopPeakVol !== 0) {
                y -= upperTopPeakVol * (peakL + peakR) * (h / 600);
            }
            // 상부 외곽 오버립 (전체 상단 부드러운 아치 확장)
            if (upperTopOver > 0) {
                y -= upperTopOver * overTopWeight(t) * (h / 600);
            }
            // 입꼬리 오버립 — 입술산에서 입꼬리로 가는 구간만 위로
            // (입꼬리 오버립은 getTransformedCurves 에서 곡선 전체를 보고 채운다 — fillCornerOver)
            // 윗입술 좌/우 비대칭 볼륨
            if (t < 0.5 && upperLeftVolume !== 0) {
                y -= upperLeftVolume * Math.sin(t * 2 * Math.PI) * (h / 600);
            } else if (t >= 0.5 && upperRightVolume !== 0) {
                y -= upperRightVolume * Math.sin((t - 0.5) * 2 * Math.PI) * (h / 600);
            }
            // 👄 윗입술 좌/우 입꼬리 위아래 조절 (각지지 않고 유연한 C-커브 롤오프)
            if (upperLeftCornerY !== 0 && t <= 0.45) {
                const w = 0.5 * (1 + Math.cos(Math.PI * (t / 0.45)));
                y -= upperLeftCornerY * w * (h / 600);
            }
            if (upperRightCornerY !== 0 && t >= 0.55) {
                const w = 0.5 * (1 + Math.cos(Math.PI * ((1 - t) / 0.45)));
                y -= upperRightCornerY * w * (h / 600);
            }
            // 입꼬리 뾰족하게 — 두께를 모을 기준은 이 곡선이 입꼬리에서 갖는 높이
            {
                const cr = (t < 0.5) ? upperRawPts[0] : upperRawPts[upperRawPts.length - 1];
                const cyAnchor = u_cy + (cr[1] - u_cy) * u_sy + globalOffsetY + upperOffsetY
                    - ((t < 0.5) ? upperLeftCornerY : upperRightCornerY) * (h / 600);
                const sp = sharpenCorner(t, x, y, cyAnchor, h);
                x = sp[0]; y = sp[1];
            }
            return [x, y];
        }

        // 👄 2. 윗입술 하단 내측선 (하부 경계 및 볼륨) 변환
        function transformUpperInner(pt, t) {
            const h = canvas.height;
            const u_cx = (upperRawPts.length >= 2) ? (upperRawPts[0][0] + upperRawPts[upperRawPts.length - 1][0]) / 2 : (canvas.width * 0.5);
            const u_sx = (upperWidth / 100.0) * (globalWidth / 100.0);

            let x = u_cx + (pt[0] - u_cx) * u_sx + globalOffsetX + upperOffsetX;
            let y = pt[1] + globalOffsetY + upperOffsetY;

            // 1) 🌟 윗입술 하단 전체 자연스러운 라운드 (부드러운 U자 / C-곡선 아치)
            if (upperBottomFullRound !== 0) {
                const w_full = Math.sin(t * Math.PI);
                y += upperBottomFullRound * w_full * (h / 600);
            }
            // 2) 하부 경계선 위치 (상하 이동)
            if (upperBottomY !== 0) {
                y += upperBottomY * Math.sin(t * Math.PI) * (h / 600);
            }
            // 3) 하부 구순결절 볼륨 (중앙 도톰하게 아래로 돌출되는 립 쿠션)
            if (upperBottomCenterVol !== 0) {
                const tuberculum = Math.exp(-Math.pow((t - 0.5) / 0.20, 2));
                y += upperBottomCenterVol * tuberculum * (h / 600);
            }
            // 4) 하부 안쪽 곡률
            if (upperBottomRound !== 0) {
                y += upperBottomRound * Math.sin(t * Math.PI) * (h / 600);
            }
            // 5) 하부 좌우 볼륨
            if (upperBottomSideVol !== 0) {
                if (t < 0.5) y += upperBottomSideVol * Math.sin(t * 2 * Math.PI) * (h / 600);
                else y += upperBottomSideVol * Math.sin((t - 0.5) * 2 * Math.PI) * (h / 600);
            }

            // 👄 윗입술 내측 입꼬리 부드러운 연동 리프팅 (각짐 방지 C-커브)
            if (upperLeftCornerY !== 0 && t <= 0.40) {
                const w = 0.5 * (1 + Math.cos(Math.PI * (t / 0.40)));
                y -= upperLeftCornerY * w * 0.85 * (h / 600);
            }
            if (upperRightCornerY !== 0 && t >= 0.60) {
                const w = 0.5 * (1 + Math.cos(Math.PI * ((1 - t) / 0.40)));
                y -= upperRightCornerY * w * 0.85 * (h / 600);
            }
            {
                const cr = (t < 0.5) ? upperInnerRawPts[0] : upperInnerRawPts[upperInnerRawPts.length - 1];
                const cyAnchor = (cr ? cr[1] : y) + globalOffsetY + upperOffsetY
                    - ((t < 0.5) ? upperLeftCornerY : upperRightCornerY) * 0.85 * (h / 600);
                const sp = sharpenCorner(t, x, y, cyAnchor, h);
                x = sp[0]; y = sp[1];
            }
            return [x, y];
        }

        // 👄 3. 아랫입술 상단 내측선 (상부 경계 및 볼륨) 변환
        function transformLowerInner(pt, t) {
            const h = canvas.height;
            const l_cx = (lowerRawPts.length >= 2) ? (lowerRawPts[0][0] + lowerRawPts[lowerRawPts.length - 1][0]) / 2 : (canvas.width * 0.5);
            const l_sx = (lowerWidth / 100.0) * (globalWidth / 100.0);

            let x = l_cx + (pt[0] - l_cx) * l_sx + globalOffsetX + lowerOffsetX;
            let y = pt[1] + globalOffsetY + lowerOffsetY;

            // 1) 상부 경계선 위치
            if (lowerTopY !== 0) {
                y += lowerTopY * Math.sin(t * Math.PI) * (h / 600);
            }
            // 2) 상부 안쪽 중앙 볼륨
            if (lowerTopCenterVol !== 0) {
                const centerDip = Math.exp(-Math.pow((t - 0.5) / 0.22, 2));
                y += lowerTopCenterVol * centerDip * (h / 600);
            }
            // 3) 상부 안쪽 곡률
            if (lowerTopRound !== 0) {
                y += lowerTopRound * Math.sin(t * Math.PI) * (h / 600);
            }
            // 4) 상부 좌우 볼륨
            if (lowerTopSideVol !== 0) {
                if (t < 0.5) y += lowerTopSideVol * Math.sin(t * 2 * Math.PI) * (h / 600);
                else y += lowerTopSideVol * Math.sin((t - 0.5) * 2 * Math.PI) * (h / 600);
            }

            // 👄 아랫입술 내측 입꼬리 부드러운 연동 리프팅 (각짐 방지 C-커브)
            if (lowerLeftCornerY !== 0 && t <= 0.40) {
                const w = 0.5 * (1 + Math.cos(Math.PI * (t / 0.40)));
                y -= lowerLeftCornerY * w * 0.85 * (h / 600);
            }
            if (lowerRightCornerY !== 0 && t >= 0.60) {
                const w = 0.5 * (1 + Math.cos(Math.PI * ((1 - t) / 0.40)));
                y -= lowerRightCornerY * w * 0.85 * (h / 600);
            }
            {
                const cr = (t < 0.5) ? lowerInnerRawPts[0] : lowerInnerRawPts[lowerInnerRawPts.length - 1];
                const cyAnchor = (cr ? cr[1] : y) + globalOffsetY + lowerOffsetY
                    - ((t < 0.5) ? lowerLeftCornerY : lowerRightCornerY) * 0.85 * (h / 600);
                const sp = sharpenCorner(t, x, y, cyAnchor, h);
                x = sp[0]; y = sp[1];
            }
            return [x, y];
        }

        // 👄 4. 아랫입술 하단 외곽 (하부 경계 및 볼륨) 변환
        function transformLowerOuter(pt, t) {
            const h = canvas.height;
            const l_cy = (lipData && lipData.lower_cy) ? lipData.lower_cy : (h * 0.70);
            const l_cx = (lowerRawPts.length >= 2) ? (lowerRawPts[0][0] + lowerRawPts[lowerRawPts.length - 1][0]) / 2 : (canvas.width * 0.5);
            const l_sy = lowerHeight / 100.0;
            const l_sx = (lowerWidth / 100.0) * (globalWidth / 100.0);

            let x = l_cx + (pt[0] - l_cx) * l_sx + globalOffsetX + lowerOffsetX;
            let y = l_cy + (pt[1] - l_cy) * l_sy + globalOffsetY + lowerOffsetY;

            // 1) 아랫입술 하부 중앙 볼륨 (중앙 도톰함)
            if (lowerBottomCenterVol !== 0) {
                y += lowerBottomCenterVol * Math.sin(t * Math.PI) * (h / 600);
            }
            // 2) 하단 라운드 (U자 / W자 라인 곡률)
            if (lowerBottomRound !== 0) {
                const w_round = Math.exp(-Math.pow((t - 0.5) / 0.30, 2));
                y += lowerBottomRound * w_round * (h / 600);
            }
            // 3) 하부 외곽 오버립 (아래로 확장)
            if (lowerBottomOver > 0) {
                y += lowerBottomOver * Math.sin(t * Math.PI) * (h / 600);
            }
            // 입꼬리 오버립 — 입꼬리로 가는 구간만 아래로
            // (입꼬리 오버립은 getTransformedCurves 에서 곡선 전체를 보고 채운다 — fillCornerOver)
            // 4) 아랫입술 좌/우 비대칭 볼륨
            if (t < 0.5 && lowerLeftVolume !== 0) {
                y += lowerLeftVolume * Math.sin(t * 2 * Math.PI) * (h / 600);
            } else if (t >= 0.5 && lowerRightVolume !== 0) {
                y += lowerRightVolume * Math.sin((t - 0.5) * 2 * Math.PI) * (h / 600);
            }
            // 👄 아랫입술 좌/우 입꼬리 위아래 조절 (각지지 않고 유연한 C-커브 롤오프)
            if (lowerLeftCornerY !== 0 && t <= 0.45) {
                const w = 0.5 * (1 + Math.cos(Math.PI * (t / 0.45)));
                y -= lowerLeftCornerY * w * (h / 600);
            }
            if (lowerRightCornerY !== 0 && t >= 0.55) {
                const w = 0.5 * (1 + Math.cos(Math.PI * ((1 - t) / 0.45)));
                y -= lowerRightCornerY * w * (h / 600);
            }
            {
                const cr = (t < 0.5) ? lowerRawPts[0] : lowerRawPts[lowerRawPts.length - 1];
                const cyAnchor = l_cy + (cr[1] - l_cy) * l_sy + globalOffsetY + lowerOffsetY
                    - ((t < 0.5) ? lowerLeftCornerY : lowerRightCornerY) * (h / 600);
                const sp = sharpenCorner(t, x, y, cyAnchor, h);
                x = sp[0]; y = sp[1];
            }
            return [x, y];
        }

        // ✨ 윗입술 / 아랫입술 완전 분리된 독립 폐곡선 산출 (자연스러운 볼륨감 및 C-커브 스무딩)
        /**
         * 입꼬리 오버립 (2026-11-18 현장 의견: "입술산 간격이 너무 멀다 · 입꼬리가 어색하다").
         * 예전에는 입술산과 입꼬리 한가운데를 사인 곡선으로 밀어 올렸다. 그 자리에 혹이 하나 더 생겨
         * 입술산이 양옆으로 벌어진 M 자처럼 보였다.
         * 이제는 입술산(아랫입술은 가장 아래 점)에서 입꼬리까지 볼록한 호를 그려 놓고,
         * 원래 선을 그 호 쪽으로 끌어간다. 호는 입술산보다 높아지지 않으므로 혹이 생기지 않고,
         * 입술산 자리 · 입꼬리 점은 그대로다. 조절바 값(px)만큼 밀어 올리고, 가장 도톰한 호에서 멈춘다.
         * @param dir -1 윗입술(위로) · +1 아랫입술(아래로)
         */
        function fillCornerOver(pts, amount, dir) {
            // 2026-11-19 다시 고침: '가장 도톰한 호' 를 입술산 높이로 막아 두었더니, 웃는 얼굴처럼 입술선이 거의 평평하면
            // 입꼬리와 입술산 높이 차이가 몇 px 뿐이라 20 을 올려도 거의 그대로였다.
            // 이제 입꼬리(0)에서 입술산(1)까지 부드럽게 올라가며 밀고, 입술산에서 가운데 골로 가면서 절반까지 줄인다.
            // 입술산이 가장 많이 밀리고 그 사이는 그보다 덜 밀리므로 혹이 생기지 않고, 골이 남아 입술산 모양도 산다.
            const n = pts.length;
            if (!(amount > 0) || n < 7) return pts;
            // 조절바 0 ~ 20. 예전 5 의 세기를 20 까지 고르게 나눠 쓰도록 0.42 를 곱한다 (20 ≒ 예전 8.4)
            const push = amount * 0.42 * (canvas.height / 600);
            const out = pts.map(function (q) { return [q[0], q[1]]; });
            const mid = Math.floor((n - 1) / 2);
            const side = function (from, to, step) {
                let pk = -1;
                for (let i = from; step > 0 ? i <= to : i >= to; i += step) {
                    const t = i / (n - 1), d = Math.min(t, 1 - t);
                    if (d < 0.12) continue;
                    if (pk < 0 || dir * pts[i][1] > dir * pts[pk][1]) pk = i;
                }
                if (pk < 0) pk = from + step * Math.round(Math.abs(to - from) * 0.6);
                const a = Math.abs(pk - from), b = Math.abs(to - pk) || 1;
                for (let i = from; step > 0 ? i <= to : i >= to; i += step) {
                    const d = Math.abs(i - from);
                    let wgt;
                    // 입꼬리와 입술산 사이만 둥글게 밀고, 입꼬리 점 · 입술산 · 가운데는 그대로 둔다 (2026-11-19 원장님:
                    // "전체가 아니라 양쪽 끝에만 살짝"). 174 처럼 입술산에서 가운데까지 밀면 볼륨 조절과 같아진다.
                    const u = d / (a || 1);
                    wgt = d <= a ? Math.pow(Math.sin(Math.PI * u), 1.3) : 0;
                    out[i][1] = pts[i][1] + dir * push * wgt;
                }
            };
            side(0, mid, 1);
            side(n - 1, n - 1 - mid, -1);
            if ((n - 1) % 2 === 0) out[mid][1] = (out[mid - 1][1] + out[mid + 1][1]) / 2;
            out[0][1] = pts[0][1]; out[n - 1][1] = pts[n - 1][1];   // 입꼬리 점은 그대로
            return out;
        }

        function getTransformedCurves() {
            const uo_t = upperRawPts.map((p, i) => transformUpperOuter(p, i / (upperRawPts.length - 1)));
            const ui_t = upperInnerRawPts.map((p, i) => transformUpperInner(p, i / (upperInnerRawPts.length - 1)));
            const lo_t = lowerRawPts.map((p, i) => transformLowerOuter(p, i / (lowerRawPts.length - 1)));
            const li_t = lowerInnerRawPts.map((p, i) => transformLowerInner(p, i / (lowerInnerRawPts.length - 1)));

            const smoothUpperOuter = fillCornerOver(computeOpenSpline(uo_t, 45), cornerOverU, -1);
            const smoothUpperInner = computeOpenSpline(ui_t, 35);
            const smoothLowerOuter = fillCornerOver(computeOpenSpline(lo_t, 45), cornerOverL, 1);
            const smoothLowerInner = computeOpenSpline(li_t, 35);

            // 1. 윗입술 독립 폐곡선 (스무딩 필터로 입꼬리 쐐기 각짐 제거 및 볼륨 유지)
            const rawUpperLoop = smoothUpperOuter.concat(smoothUpperInner.slice().reverse().slice(1, -1));
            const closedUpperLoop = smoothClosedLoop(rawUpperLoop, 2);
            
            // 2. 아랫입술 독립 폐곡선 (스무딩 필터로 부드럽고 도톰한 볼륨감 유지)
            const rawLowerLoop = smoothLowerInner.concat(smoothLowerOuter.slice().reverse().slice(1, -1));
            const closedLowerLoop = smoothClosedLoop(rawLowerLoop, 2);

            return {
                uo_t, ui_t, lo_t, li_t,
                smoothUpperOuter, smoothUpperInner, smoothLowerOuter, smoothLowerInner,
                closedUpperLoop, closedLowerLoop
            };
        }

        // ── 🔆 입술 중화 부위 미리 보기 (2026-11-29 원장님 · 1차) ─────────────────────────────
        // 원장님 정리(「입술 중화 정의」): 멜라닌 · 입술 고유 색조 · 혈관 비침으로 어둡거나 보랏빛 · 회색빛 · 갈색빛을 띠는
        // 입술을 색 보정 원리로 바로잡는 기법. 입술 전체를 한 색으로 덮는 것이 아니라, 부위별 색조와 침착 정도를 보고
        // 보정 강도를 다르게 준다. 사진만으로 멜라닌 농도를 잴 수는 없으니 '눈에 보이는 색조로 추정한 참고용 예상'이다.
        //
        // 맨얼굴 사진에서 원래 입술(조절 전 윤곽) 안의 색을 입 둘레 피부와 견주어
        //   어두움(명도) · 보랏빛 / 푸른빛 / 회색빛(색상 · 채도) · 붉은기 부족을 점수로 매기고,
        //   많이 필요한 곳은 진한 형광, 덜 필요한 곳은 옅고 채도 낮은 형광으로 그라데이션 칠한다.
        // 유형별 중화색 (원장님 정리 그대로): 보라 → 옐로우 · 옐로우 오렌지, 푸른빛 → 오렌지, 회색 → 웜 코랄 · 오렌지,
        //   갈색(멜라닌) → 레드 오렌지 · 웜 코랄
        let showNeutral = false;
        // 안내판은 손가락으로 끌어 옮길 수 있다 — 가린 곳(입꼬리 쪽)을 보려고 (2026-11-30 원장님)
        let legendOff = { x: 0, y: 0 }, legendRect = null, legendDrag = null;
        // 🔒 위치 잠금 (2026-12-04) — mobile-ui.js 의 사진 위 [위치 잠금] 이 window.__posLock 을 켠다 (기본 잠금).
        //   잠겨 있으면 한 손가락(마우스 왼쪽)은 입술 대신 사진을 옮긴다. 비교 선 · 안내판 · 붓은 그대로.
        let lockPan = null;
        const neutralCache = { key: '', layer: null, bx: 0, by: 0, info: null };
        const NEUTRAL_TYPES = {
            melanin: { name: '멜라닌 침착형', tone: '갈색 · 검은빛', fix: '레드 오렌지 · 웜 코랄', sw: ['#d9643a', '#e8806a'] },
            purple:  { name: '보라색 색조형', tone: '자주 · 보랏빛', fix: '옐로우 · 옐로우 오렌지', sw: ['#f0c44c', '#f2a640'] },
            blue:    { name: '청회색 색조형', tone: '푸른빛', fix: '오렌지', sw: ['#f39545', '#f39545'] },
            gray:    { name: '청회색 색조형', tone: '회색빛', fix: '웜 코랄 · 오렌지', sw: ['#ee8265', '#f39545'] },
        };
        const SRGB_LIN = new Float32Array(256);
        for (let i = 0; i < 256; i++) { const c = i / 255; SRGB_LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
        function labOf(r, g, b, out) {
            const R = SRGB_LIN[r], G = SRGB_LIN[g], B = SRGB_LIN[b];
            const fx0 = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
            const fy0 = R * 0.2126 + G * 0.7152 + B * 0.0722;
            const fz0 = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
            const f = (t) => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
            const fx = f(fx0), fy = f(fy0), fz = f(fz0);
            out[0] = 116 * fy - 16; out[1] = 500 * (fx - fy); out[2] = 200 * (fy - fz);
        }
        function medianOf(list) {
            if (!list.length) return 0;
            const a = Float32Array.from(list).sort();
            return a[a.length >> 1];
        }
        /** 가로 · 세로 상자 흐림 두 번 (부드러운 그라데이션) */
        function blurField(src, bw, bh, r) {
            const a = Float32Array.from(src);
            if (r < 1) return a;
            const t = new Float32Array(src.length), k = 2 * r + 1;
            for (let pass = 0; pass < 2; pass++) {
                for (let y = 0; y < bh; y++) {
                    const row = y * bw;
                    let acc = 0;
                    for (let x = -r; x <= r; x++) acc += a[row + Math.min(bw - 1, Math.max(0, x))];
                    for (let x = 0; x < bw; x++) {
                        t[row + x] = acc / k;
                        acc += a[row + Math.min(bw - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
                    }
                }
                for (let x = 0; x < bw; x++) {
                    let acc = 0;
                    for (let y = -r; y <= r; y++) acc += t[Math.min(bh - 1, Math.max(0, y)) * bw + x];
                    for (let y = 0; y < bh; y++) {
                        a[y * bw + x] = acc / k;
                        acc += t[Math.min(bh - 1, y + r + 1) * bw + x] - t[Math.max(0, y - r) * bw + x];
                    }
                }
            }
            return a;
        }
        /** 조절하기 전, 사진 그대로의 입술 윤곽 */
        function getNaturalCurves() {
            const uo = computeOpenSpline(upperRawPts, 45), ui = computeOpenSpline(upperInnerRawPts, 35);
            const lo = computeOpenSpline(lowerRawPts, 45), li = computeOpenSpline(lowerInnerRawPts, 35);
            const up = smoothClosedLoop(uo.concat(ui.slice().reverse().slice(1, -1)), 2);
            const lw = smoothClosedLoop(li.concat(lo.slice().reverse().slice(1, -1)), 2);
            return { uo, ui, lo, li, up, lw };
        }
        function buildNeutralMap(w, h) {
            const src = origImg.complete && origImg.naturalWidth > 0 ? origImg : bgImg;
            if (!src || !(src.complete || src.naturalWidth > 0)) return null;
            const n = getNaturalCurves();
            if (!n.up || n.up.length < 3 || !n.lw || n.lw.length < 3) return null;
            let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
            n.up.concat(n.lw).forEach((p) => { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); });
            const mw = x1 - x0, mh = y1 - y0;
            if (!(mw > 12 && mh > 4)) return null;
            const key = [w, h, (src.src || '').length, (src.src || '').slice(-40), Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1)].join('|');
            if (neutralCache.key === key) return neutralCache;

            const pad = Math.round(Math.max(mw * 0.22, mh * 0.5));
            const bx = Math.max(0, Math.floor(x0 - pad)), by = Math.max(0, Math.floor(y0 - pad));
            const bw = Math.min(w, Math.ceil(x1 + pad)) - bx, bh = Math.min(h, Math.ceil(y1 + pad)) - by;
            if (bw < 4 || bh < 4) return null;
            const mk = () => {
                const c = document.createElement('canvas'); c.width = bw; c.height = bh;
                const g = c.getContext('2d', { willReadFrequently: true }); g.translate(-bx, -by);
                return { c, g, data: () => g.getImageData(0, 0, bw, bh).data };
            };
            const loop = (g, pts) => { g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]); g.closePath(); };
            const line = (g, pts) => { g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]); };

            const ph = mk(); ph.g.drawImage(src, 0, 0, w, h); const P = ph.data();
            // 입술 칸: 빨강 = 윗입술, 초록 = 아랫입술
            const lm = mk();
            lm.g.fillStyle = 'rgb(255,0,0)'; loop(lm.g, n.up); lm.g.fill();
            lm.g.fillStyle = 'rgb(0,255,0)'; loop(lm.g, n.lw); lm.g.fill();
            const LM = lm.data();
            // 가장자리(라인) 띠 — 바깥 윤곽에서 안쪽으로
            const band = Math.max(2, mh * 0.13);
            const bm = mk(); bm.g.strokeStyle = '#fff'; bm.g.lineWidth = band * 2; bm.g.lineJoin = 'round'; bm.g.lineCap = 'round';
            line(bm.g, n.uo); bm.g.stroke(); line(bm.g, n.lo); bm.g.stroke();
            const BM = bm.data();
            const em = mk(); em.g.strokeStyle = '#fff'; em.g.lineWidth = Math.max(3, mh * 0.26); em.g.lineJoin = 'round'; em.g.lineCap = 'round';
            line(em.g, n.uo); em.g.stroke(); line(em.g, n.lo); em.g.stroke();
            const EM = em.data();
            const midY = (y0 + y1) / 2 - by;
            // 입 다문 선의 그늘 — 중화가 아니라 그늘이라 덜 센다
            const sm = mk(); sm.g.strokeStyle = '#fff'; sm.g.lineWidth = Math.max(2, mh * 0.09); sm.g.lineCap = 'round'; sm.g.lineJoin = 'round';
            if (n.ui.length > 1) { line(sm.g, n.ui); sm.g.stroke(); }
            if (n.li.length > 1) { line(sm.g, n.li); sm.g.stroke(); }
            const SM = sm.data();
            // 입 둘레 피부 고리 (입술에 딱 붙은 경계는 빼고)
            const rm = mk(); rm.g.strokeStyle = '#fff'; rm.g.lineCap = 'round'; rm.g.lineJoin = 'round';
            rm.g.lineWidth = Math.max(8, mh * 1.3); line(rm.g, n.uo); rm.g.stroke(); line(rm.g, n.lo); rm.g.stroke();
            rm.g.globalCompositeOperation = 'destination-out';
            rm.g.lineWidth = Math.max(4, mh * 0.55); line(rm.g, n.uo); rm.g.stroke(); line(rm.g, n.lo); rm.g.stroke();
            rm.g.fillStyle = '#000'; loop(rm.g, n.up); rm.g.fill(); loop(rm.g, n.lw); rm.g.fill();
            // 윗입술과 아랫입술 사이(치아 · 입안)도 피부가 아니다
            if (n.ui.length > 1 && n.li.length > 1) { rm.g.beginPath(); n.ui.forEach((p, i) => i ? rm.g.lineTo(p[0], p[1]) : rm.g.moveTo(p[0], p[1])); n.li.slice().reverse().forEach((p) => rm.g.lineTo(p[0], p[1])); rm.g.closePath(); rm.g.fill(); }
            const RM = rm.data();

            const lab = [0, 0, 0];
            const sL = [], sA = [], sB = [];
            for (let i = 0, N = bw * bh; i < N; i += 2) {
                if (RM[i * 4 + 3] < 200) continue;
                labOf(P[i * 4], P[i * 4 + 1], P[i * 4 + 2], lab);
                sL.push(lab[0]); sA.push(lab[1]); sB.push(lab[2]);
            }
            if (sL.length < 20) return null;
            const Ls = medianOf(sL), As = medianOf(sA);
            // 조명 보정 — 한쪽에서 빛이 들어 입술 한쪽이 통째로 밝거나 어두운 사진. 세로줄마다 입 둘레 피부 밝기를 재어
            // 그 차이만큼 입술 밝기를 맞춘다 (2026-11-30 원장님 사진: 왼쪽이 밝아 왼쪽 침착이 빠지던 것)
            const shade = new Float32Array(bw);
            {
                const colL = [];
                for (let x = 0; x < bw; x++) {
                    const v = [];
                    for (let y = 0; y < bh; y += 2) { const i = y * bw + x; if (RM[i * 4 + 3] >= 200) { labOf(P[i * 4], P[i * 4 + 1], P[i * 4 + 2], lab); v.push(lab[0]); } }
                    if (v.length >= 4) { v.sort((a, b) => a - b); colL.push(v[Math.floor(v.length * 0.7)]); } else colL.push(NaN);
                }
                const ok = colL.filter((v) => !isNaN(v));
                if (ok.length > bw * 0.4) {
                    const fill = medianOf(ok), k = Math.max(2, Math.round(bw / 16));
                    const c0 = colL.map((v) => isNaN(v) ? fill : v), sm = new Float32Array(bw);
                    for (let x = 0; x < bw; x++) { let a = 0, n = 0; for (let d = -k; d <= k; d++) { const xx = x + d; if (xx >= 0 && xx < bw) { a += c0[xx]; n++; } } sm[x] = a / n; }
                    let mean = 0; for (let x = 0; x < bw; x++) mean += sm[x]; mean /= bw;
                    for (let x = 0; x < bw; x++) shade[x] = sm[x] - mean;
                }
            }
            // 입술 안에서 가장 건강한 부분 — 붉은기 + 밝기가 높은 위 25% 의 가운데 값.
            // 윗입술만 어둡고 아랫입술은 분홍인 분처럼, 피부보다 '건강한 내 입술색' 과 견줘야 어두운 곳이 정확히 잡힌다.
            const lk = [];
            for (let i0 = 0, N0 = bw * bh; i0 < N0; i0 += 2) {
                const i = i0;
                if (LM[i * 4] < 128 && LM[i * 4 + 1] < 128) continue;
                labOf(P[i * 4], P[i * 4 + 1], P[i * 4 + 2], lab);
                if (lab[0] > Ls + 4) continue;                       // 빛 반사
                const Lq = lab[0] - shade[i0 % bw];
                lk.push([lab[1] + 0.35 * Lq, Lq, lab[1], lab[2]]);
            }
            lk.sort((p, q) => q[0] - p[0]);
            const top = lk.slice(0, Math.max(1, Math.round(lk.length * 0.25)));
            const Lr = medianOf(top.map((v) => v[1])), Ar = medianOf(top.map((v) => v[2])), Br = medianOf(top.map((v) => v[3]));

            const N = bw * bh;
            // 세로줄마다 윗입술 · 아랫입술이 차지하는 범위 — 바깥선에서 얼마나 떨어졌나(위치) 를 재려고
            const uT = new Int32Array(bw).fill(-1), uB = new Int32Array(bw).fill(-1), dT = new Int32Array(bw).fill(-1), dB = new Int32Array(bw).fill(-1);
            for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
                const o = (y * bw + x) * 4;
                if (LM[o] > 127) { if (uT[x] < 0) uT[x] = y; uB[x] = y; }
                if (LM[o + 1] > 127) { if (dT[x] < 0) dT[x] = y; dB[x] = y; }
            }
            // 윗입술 바깥쪽의 침착 정도 (사진 전체가 침착된 입술인지 — 아니면 위치만으로 칠하지 않는다)
            let pigSum = 0, pigN = 0;
            for (let y = 0; y < bh; y += 2) for (let x = 0; x < bw; x += 2) {
                const o = (y * bw + x) * 4;
                if (LM[o] <= 127 || uB[x] - uT[x] < 2 || (y - uT[x]) / (uB[x] - uT[x]) > 0.7) continue;
                labOf(P[o], P[o + 1], P[o + 2], lab);
                if (lab[0] > Ls + 4) continue;
                pigSum += (Lr - (lab[0] - shade[x])) + (Ar - lab[1]); pigN++;
            }
            const pigLevel = pigN ? pigSum / pigN : 0;
            const imgGate = Math.min(1, Math.max(0, (pigLevel - 10) / 6));
            const score = new Float32Array(N), inLip = new Float32Array(N);
            const kind = new Uint8Array(N);       // 0 없음 · 1 멜라닌 · 2 보라 · 3 푸른 · 4 회색
            const rim = new Uint8Array(N);        // 입술 라인 바로 바깥의 어두운 띠 (입술선 침착)
            for (let i = 0; i < N; i++) {
                const up = LM[i * 4] > 127, lo = LM[i * 4 + 1] > 127;
                const fxo = (i % bw + bx - x0) / mw;
                // 입술 외곽선 안쪽만 본다 (2026-11-30 원장님: 외곽선을 정확히 따고 그 안쪽의 어두운 곳) —
                // 예전에는 바깥 띠(입술선 침착)도 봤는데, 아랫입술 밑 그늘이 중화 부위로 칠해지던 것
                const outer = false && EM[i * 4 + 3] > 100 && fxo > 0.12 && fxo < 0.88;
                if (!up && !lo && !outer) continue;
                labOf(P[i * 4], P[i * 4 + 1], P[i * 4 + 2], lab);
                if (outer && lab[0] > Ls - 14) continue;               // 바깥 띠는 피부보다 확실히 어두울 때만 입술로 본다
                inLip[i] = 1; if (outer) rim[i] = 1;
                if (lab[0] > Ls + 4) continue;                              // 반짝이는 빛 반사
                const L = lab[0] - shade[i % bw], A = lab[1], Bv = lab[2];
                const C = Math.hypot(A, Bv), hue = Math.atan2(Bv, A) * 180 / Math.PI;
                const dark = Math.min(1, Math.max(0, (Ls - L - 14) / 22));    // 피부보다 얼마나 어두운가
                const purple = C > 6 ? Math.min(1, Math.max(0, (4 - hue) / 20)) * (hue > -70 ? 1 : 0) : 0;
                const blue = C > 4 && (hue <= -70 || hue > 150) ? Math.min(1, C / 10) : 0;
                const gray = Math.min(1, Math.max(0, (13 - C) / 9));
                const dull = Math.min(1, Math.max(0, (As + 9 - A) / 14));   // 붉은기가 모자람
                // 옅고 밝은 입술은 채도가 낮아도 중화 대상이 아니다 — 회색빛 · 붉은기 부족은 실제로 어두울 때만 센다
                const dk = Math.min(1, dark * 3);
                const cool = Math.max(purple, blue, gray * 0.85 * dk);
                let s = 0.55 * dark + 0.3 * cool + 0.15 * dull * dk;
                if (dark < 0.05 && cool < 0.3) s *= 0.35;
                // 내 입술의 건강한 색보다 얼마나 어둡고 붉은기가 빠졌나 (윗입술만 갈색인 경우 등)
                // 실측 (2026-11-29): 갈색으로 침착된 윗입술은 건강한 아랫입술보다 밝기 −19 · 붉은기 −9,
                // 건강한 입술의 윗입술은 −8 · −4, 그늘은 −12 · 0. 그래서 밝기가 11 넘게 낮을 때부터 세고, 붉은기까지 빠져야 크게 센다.
                // 2026-11-30 실측 (원장님이 표시한 부위): 회갈색 윗입술 = 건강한 입술보다 밝기 −9 · 붉은기 −5 · 노란기 +7,
                // 아랫입술 양옆 = −11 · −6 · +0 / −12 · −5 · +6. 반면 그늘은 −12 · 0 · 0, 건강한 윗입술은 −8 · −4.
                // 밝기만으로는 그늘과 구분이 안 되어 붉은기가 빠지고 노랗게(갈색) 된 정도를 함께 센다.
                // 어둡기만 하고 색이 그대로면(그늘 · 원래 조금 어두운 윗입술) 넣지 않는다 — 붉은기가 빠졌거나 노랗게(갈색) 변해야
                // 2026-11-30 원장님이 사진 3장에 직접 표시한 중화 부위로 맞춘 식 (로지스틱 회귀):
                // 표시한 곳은 ① 내 건강한 입술색보다 어둡고 ② 윗입술 · 바깥선 쪽 ③ 아랫입술은 양옆 · 바깥 쪽이었다.
                // 노랗게(주황) 밝은 윗입술 가운데 · 치아 옆 안쪽은 표시하지 않으셨다 — 그래서 노란기는 빼는 쪽으로 센다.
                const x = i % bw, y = (i / bw) | 0;
                let edge = 0.5, isUp = up ? 1 : 0;
                if (up && uB[x] > uT[x]) edge = (y - uT[x]) / (uB[x] - uT[x]);
                else if (lo && dB[x] > dT[x]) edge = (dB[x] - y) / (dB[x] - dT[x]);
                const side = Math.min(1, Math.abs(fxo - 0.5) * 2);
                const dL = Lr - L, dA = Ar - A, dBv = Bv - Br;
                const z = 0.082 * dL - 0.114 * dBv - 0.258 * Math.max(0, dBv) + 2.716 * isUp - 2.628 * edge + 0.063 * side
                    - 1.705 * isUp * edge + 1.383 * (1 - isUp) * side - 0.543 * (1 - isUp) * edge - 0.392;
                const pr = 1 / (1 + Math.exp(-z));
                // 실제로 어두워졌거나 붉은기가 빠진 곳만, 그리고 침착된 입술인 사진에서만
                // 아랫입술: 원장님이 표시한 침착은 회색 · 푸른빛(노란기 ≤ 0)이고, 표시하지 않은 아랫입술 바깥 그늘은 노르스름했다(+1 ~ +4)
                const warm = isUp ? 1 : Math.min(1, Math.max(0, (2.5 - dBv) / 3));
                const gate = Math.min(1, Math.max(0, (dL + dA - 6) / 6)) * imgGate * warm;
                const sM = Math.min(1, Math.max(0, (pr * gate - 0.3) / 0.4));
                // 위치와 상관없이 아주 진하게 침착된 곳(점 · 진한 갈색)은 넣는다
                const sDeep = Math.min(1, Math.max(0, (dL + 0.8 * Math.max(0, dA) - 22) / 10));
                s = Math.max(sM, sDeep);
                if (L < Lr - 40) s *= 0.25;                                 // 입 다문 틈 · 깊은 그늘
                if (SM[i * 4 + 3] > 100) s *= 0.4;
                score[i] = Math.min(1, s);
                if (s > 0.15) {
                    kind[i] = blue >= Math.max(purple, gray * 0.85) && blue > 0.3 ? 3
                        : purple >= gray * 0.85 && purple > 0.3 ? 2
                        : gray > 0.45 && dark < 0.6 ? 4 : 1;
                }
            }
            const r = Math.max(1, Math.round(mw * 0.012));
            const sb = blurField(score, bw, bh, r);
            const mb = blurField(inLip, bw, bh, Math.max(1, Math.round(r * 0.8)));

            // 칠할 층 · 부위별 셈
            const layer = document.createElement('canvas'); layer.width = bw; layer.height = bh;
            const lg = layer.getContext('2d');
            const out = lg.createImageData(bw, bh), O = out.data;
            const neon = [196, 255, 0], pale = [236, 246, 206];
            const zone = { corner: [0, 0], upLine: [0, 0], upIn: [0, 0], loLine: [0, 0], loIn: [0, 0] };
            const zk = {}; Object.keys(zone).forEach((k) => { zk[k] = [0, 0, 0, 0, 0]; });
            const kinds = [0, 0, 0, 0, 0];
            let sum = 0, cnt = 0, cov = 0;
            const cx0 = x0 + mw * 0.16 - bx, cx1 = x1 - mw * 0.16 - bx;
            for (let i = 0; i < N; i++) {
                const m = mb[i];
                if (m < 0.02) continue;
                let s = (sb[i] - 0.15) / 0.85;
                if (s < 0) s = 0;
                // 입꼬리 끝 그늘은 중화 대상이 아니다 (2026-11-29 원장님) — 양 끝 3% 는 0, 13% 까지 서서히
                const ef = Math.min((i % bw + bx - x0) / mw, (x1 - (i % bw + bx)) / mw);
                s *= ef <= 0.025 ? 0 : ef >= 0.08 ? 1 : (ef - 0.025) / 0.055;
                if (inLip[i]) {
                    cnt++; sum += s; if (s > 0.15) cov++;
                    kinds[kind[i]] += s;
                    const x = i % bw, up = rim[i] ? Math.floor(i / bw) < midY : LM[i * 4] > 127;
                    const z = (x < cx0 || x > cx1) ? 'corner' : (rim[i] || BM[i * 4 + 3] > 100) ? (up ? 'upLine' : 'loLine') : (up ? 'upIn' : 'loIn');
                    zone[z][0] += s; zone[z][1]++; zk[z][kind[i]] += s;
                }
                if (s <= 0.04) continue;
                const t = Math.pow(s, 0.8);
                O[i * 4] = pale[0] + (neon[0] - pale[0]) * t;
                O[i * 4 + 1] = pale[1] + (neon[1] - pale[1]) * t;
                O[i * 4 + 2] = pale[2] + (neon[2] - pale[2]) * t;
                const fade = Math.min(1, (s - 0.04) / 0.16);         // 아주 옅은 곳은 부드럽게 사라지게
                O[i * 4 + 3] = 255 * Math.min(1, m) * fade * (0.18 + 0.66 * t);
            }
            lg.putImageData(out, 0, 0);
            // 색소 중첩용 가림판 — 중화가 필요한 만큼 불투명 (입술 안쪽만)
            const mask = document.createElement('canvas'); mask.width = bw; mask.height = bh;
            {
                const mg = mask.getContext('2d'), md = mg.createImageData(bw, bh), MD = md.data;
                for (let i = 0; i < N; i++) {
                    const m = mb[i]; if (m < 0.02) continue;
                    let s = (sb[i] - 0.15) / 0.85; if (s <= 0) continue;
                    const ef = Math.min((i % bw + bx - x0) / mw, (x1 - (i % bw + bx)) / mw);
                    s *= ef <= 0.025 ? 0 : ef >= 0.08 ? 1 : (ef - 0.025) / 0.055;
                    MD[i * 4] = MD[i * 4 + 1] = MD[i * 4 + 2] = 255;
                    MD[i * 4 + 3] = 255 * Math.min(1, m) * Math.min(1, s * 1.8);
                }
                mg.putImageData(md, 0, 0);
            }

            // 윗입술 · 아랫입술 중 한쪽만 진한 경우(윗입술만 갈색 등)도 필요도가 낮게 나오지 않게 — 진한 쪽 평균도 본다
            const avgOf = (ks) => { let a = 0, n = 0; ks.forEach((k) => { a += zone[k][0]; n += zone[k][1]; }); return n ? a / n : 0; };
            const mean = Math.max(cnt ? sum / cnt : 0, 0.75 * Math.max(avgOf(['upLine', 'upIn']), avgOf(['loLine', 'loIn'])));
            const coverage = cnt ? cov / cnt : 0;
            const level = mean >= 0.3 || coverage >= 0.55 ? '높음' : mean >= 0.15 || coverage >= 0.3 ? '보통' : mean >= 0.05 ? '낮음' : '거의 없음';
            const ZN = { corner: '입꼬리', upLine: '윗입술 라인', upIn: '윗입술 안쪽', loLine: '아랫입술 라인', loIn: '아랫입술 안쪽' };
            const zs = Object.keys(zone).map((k) => ({ k, v: zone[k][1] ? zone[k][0] / zone[k][1] : 0 })).sort((a, b) => b.v - a.v);
            const KEY0 = { 1: 'melanin', 2: 'purple', 3: 'blue', 4: 'gray' };
            const zones = zs.filter((z) => z.v >= 0.12).map((z) => {
                const kk = [1, 2, 3, 4].sort((a, b) => zk[z.k][b] - zk[z.k][a])[0];
                return { name: ZN[z.k], much: z.v >= 0.28, t: zk[z.k][kk] > 0 ? NEUTRAL_TYPES[KEY0[kk]] : null };
            }).filter((z) => z.t);
            const strong = zones.filter((z) => z.much).map((z) => z.name), mild = zones.filter((z) => !z.much).map((z) => z.name);
            // 유형 — 점수를 가장 많이 차지한 색조. 둘째가 30% 넘으면 복합, 라인이 안쪽보다 훨씬 진하면 부분 침착
            const order = [1, 2, 3, 4].map((k) => ({ k, v: kinds[k] })).sort((a, b) => b.v - a.v);
            const tot = order.reduce((t, o) => t + o.v, 0);
            const KEY = { 1: 'melanin', 2: 'purple', 3: 'blue', 4: 'gray' };
            let typeKey = tot > 0 ? KEY[order[0].k] : '';
            const lineAvg = (zone.upLine[0] + zone.loLine[0] + zone.corner[0]) / Math.max(1, zone.upLine[1] + zone.loLine[1] + zone.corner[1]);
            const inAvg = (zone.upIn[0] + zone.loIn[0]) / Math.max(1, zone.upIn[1] + zone.loIn[1]);
            const info = {
                level, mean, coverage, strong, mild, zones,
                type: typeKey ? NEUTRAL_TYPES[typeKey] : null,
                mixed: tot > 0 && order[1].v / tot >= 0.3 ? NEUTRAL_TYPES[KEY[order[1].k]] : null,
                partial: lineAvg > 0.1 && lineAvg > inAvg * 1.6,
            };
            Object.assign(neutralCache, { key, layer, mask, bx, by, info });
            return neutralCache;
        }
        /** 사진 좌표(확대 · 이동이 걸린 판)에 형광 층을 얹는다 */
        function drawNeutralLayer(tctx, w, h) {
            const m = buildNeutralMap(w, h);
            if (!m || !m.layer) return null;
            tctx.save();
            tctx.globalCompositeOperation = 'source-over';
            tctx.drawImage(m.layer, m.bx, m.by);
            tctx.restore();
            return m.info;
        }
        /** 오른쪽 위 안내판 — 화면 좌표 (확대해도 그대로) */
        function drawNeutralLegend(tctx, w, h, info) {
            const u = Math.max(12, Math.round(Math.min(w, h) * 0.024));
            const lines = [];
            if (!info) {
                lines.push(['입술 윤곽을 찾지 못해 중화 부위를 볼 수 없습니다', '']);
            } else {
                lines.push(['중화 필요도', info.level]);
                if (info.type) lines.push(['유형', info.partial ? info.type.name + ' · 부분 침착형' : info.mixed && info.mixed.name !== info.type.name ? '복합 색조형' : info.type.name]);
                if (info.type) lines.push(['보이는 색조', info.mixed && info.mixed.tone !== info.type.tone ? info.type.tone + ' · ' + info.mixed.tone : info.type.tone]);
                // 부위별 추천 중화색 (원장님 「입술 중화 정의」: 보라 → 옐로우 · 옐로우 오렌지, 푸른빛 → 오렌지,
                // 회색 → 웜 코랄 · 오렌지, 갈색 → 레드 오렌지 · 웜 코랄) — 많이 필요한 곳부터 네 곳까지
                (info.zones || []).slice(0, 4).forEach((z) => {
                    lines.push([z.name + (z.much ? ' (많이)' : ' (조금)'), z.t.tone + ' → ' + z.t.fix, z.t.sw, z.much]);
                });
                if (!(info.zones || []).length && info.type && info.level !== '거의 없음') lines.push(['추천 중화색', info.type.fix, info.type.sw]);
            }
            tctx.save();
            tctx.font = '700 ' + u + 'px "Pretendard", "Noto Sans KR", sans-serif';
            const labW = Math.max.apply(null, lines.map((l) => l[1] ? tctx.measureText(l[0]).width : 0));
            tctx.font = '600 ' + u + 'px "Pretendard", "Noto Sans KR", sans-serif';
            const valW = Math.max.apply(null, lines.map((l) => tctx.measureText(l[1] || l[0]).width + (l[2] ? u * 2 : 0)));
            const padX = u * 0.8, gap = u * 0.7, lh = u * 1.5;
            const barH = u * 0.55, noteU = Math.round(u * 0.78);
            tctx.font = '600 ' + noteU + 'px "Pretendard", "Noto Sans KR", sans-serif';
            const noteW = info ? tctx.measureText('사진 색으로 추정한 참고용 예상입니다').width : 0;
            const boxW = Math.min(w - u, Math.max(noteW + padX * 2, padX * 2 + (labW ? labW + gap : 0) + valW + u * 1.8));
            const boxH = padX * 2 + lh * lines.length + (info ? lh * 0.4 + barH + u * 0.25 + noteU * 2.5 : 0);
            // 오른쪽 위 — 비교(반반)에서도 결과 쪽에 보이게. 끌어 옮긴 만큼 비키고, 화면 밖으로는 안 나간다
            const x = Math.min(w - boxW, Math.max(0, w - boxW - u * 0.6 + legendOff.x));
            const y = Math.min(h - boxH, Math.max(0, u * 0.6 + legendOff.y));
            legendRect = { x, y, w: boxW, h: boxH, x0: w - boxW - u * 0.6, y0: u * 0.6 };
            tctx.fillStyle = 'rgba(18, 16, 20, 0.78)';
            tctx.beginPath();
            if (tctx.roundRect) tctx.roundRect(x, y, boxW, boxH, u * 0.6); else tctx.rect(x, y, boxW, boxH);
            tctx.fill();
            // 끌 수 있다는 표시 — 위 가운데 짧은 막대
            tctx.fillStyle = 'rgba(243, 236, 230, 0.45)';
            tctx.beginPath();
            const gw = u * 2.2, gh = Math.max(2, u * 0.18), gx = x + (boxW - gw) / 2, gy = y + Math.max(3, padX * 0.35);
            if (tctx.roundRect) tctx.roundRect(gx, gy, gw, gh, gh / 2); else tctx.rect(gx, gy, gw, gh);
            tctx.fill();
            tctx.textBaseline = 'middle';
            lines.forEach((l, i) => {
                const ty = y + padX + lh * i + lh / 2;
                if (!l[1]) { tctx.fillStyle = '#f3ece6'; tctx.font = '600 ' + u + 'px "Pretendard", "Noto Sans KR", sans-serif'; tctx.fillText(l[0], x + padX, ty); return; }
                tctx.fillStyle = '#a89a92'; tctx.font = '700 ' + u + 'px "Pretendard", "Noto Sans KR", sans-serif';
                tctx.fillText(l[0], x + padX, ty);
                tctx.fillStyle = i === 0 ? (info.level === '높음' ? '#c4ff00' : info.level === '보통' ? '#e2f58a' : '#f3ece6') : l[3] ? '#e2f58a' : '#f3ece6';
                tctx.font = '600 ' + u + 'px "Pretendard", "Noto Sans KR", sans-serif';
                tctx.fillText(l[1], x + padX + labW + gap, ty);
                if (l[2]) {
                    const sx = x + padX + labW + gap + tctx.measureText(l[1]).width + u * 0.5;
                    l[2].forEach((c, k) => { tctx.fillStyle = c; tctx.beginPath(); tctx.arc(sx + k * u * 0.9 + u * 0.35, ty, u * 0.35, 0, Math.PI * 2); tctx.fill(); });
                }
            });
            if (info) {
                const by2 = y + padX + lh * lines.length + lh * 0.4;
                const bx2 = x + padX, bw2 = boxW - padX * 2;
                const gr = tctx.createLinearGradient(bx2, 0, bx2 + bw2, 0);
                gr.addColorStop(0, 'rgba(236, 246, 206, 0.35)'); gr.addColorStop(1, 'rgba(196, 255, 0, 1)');
                tctx.fillStyle = gr; tctx.fillRect(bx2, by2, bw2, barH);
                tctx.font = '600 ' + noteU + 'px "Pretendard", "Noto Sans KR", sans-serif';
                tctx.fillStyle = '#a89a92';
                tctx.textBaseline = 'top';
                tctx.fillText('조금', bx2, by2 + barH + u * 0.25);
                tctx.textAlign = 'right'; tctx.fillText('많이', bx2 + bw2, by2 + barH + u * 0.25);
                tctx.textAlign = 'left';
                tctx.fillText('사진 색으로 추정한 참고용 예상입니다', bx2, by2 + barH + u * 0.25 + noteU * 1.35);
            }
            tctx.restore();
        }

        // 🌟 첨부 사진 기반 탕후루 유리알 볼륨 광택 (입술 형태 기반 3D 곡률 추론 렌더러)
        function renderIntelligentLipGloss(hCtx, w, h, curves, glossVal) {
            if (!glossVal || glossVal <= 0) return;
            const gFactor = glossVal / 100.0;
            
            const smoothUpperOuter = curves.smoothUpperOuter;
            const smoothUpperInner = curves.smoothUpperInner;
            const smoothLowerOuter = curves.smoothLowerOuter;
            const smoothLowerInner = curves.smoothLowerInner;
            if (!smoothUpperOuter || !smoothLowerOuter) return;

            // 1. 💋 윗입술 (Upper Lip) 능선 유리알 반사광 & 큐피트 봉우리 글린트
            const uLen = Math.min(smoothUpperOuter.length, smoothUpperInner.length);
            if (uLen >= 6) {
                // 1-1. 윗입술 소프트 볼륨 광채 베이스
                hCtx.save();
                hCtx.beginPath();
                let first = true;
                for (let i = 0; i < uLen; i++) {
                    const t = i / (uLen - 1);
                    if (t < 0.15 || t > 0.85) continue;
                    const pO = smoothUpperOuter[i];
                    const pI = smoothUpperInner[i];
                    const x = pO[0] * 0.62 + pI[0] * 0.38;
                    const y = pO[1] * 0.62 + pI[1] * 0.38;
                    if (first) { hCtx.moveTo(x, y); first = false; }
                    else { hCtx.lineTo(x, y); }
                }
                hCtx.strokeStyle = `rgba(255, 255, 255, ${0.42 * gFactor})`;
                hCtx.lineWidth = Math.max(3, w * 0.013);
                hCtx.lineCap = 'round';
                hCtx.lineJoin = 'round';
                hCtx.shadowColor = 'rgba(255, 255, 255, 0.8)';
                hCtx.shadowBlur = Math.max(4, w * 0.012);
                hCtx.stroke();
                hCtx.restore();

                // 1-2. 윗입술 선명한 유리알 엣지 스펙큘러 (M자 큐피트 능선)
                hCtx.save();
                hCtx.beginPath();
                first = true;
                for (let i = 0; i < uLen; i++) {
                    const t = i / (uLen - 1);
                    if (t < 0.20 || t > 0.80) continue;
                    const pO = smoothUpperOuter[i];
                    const pI = smoothUpperInner[i];
                    const x = pO[0] * 0.68 + pI[0] * 0.32;
                    const y = pO[1] * 0.68 + pI[1] * 0.32;
                    if (first) { hCtx.moveTo(x, y); first = false; }
                    else { hCtx.lineTo(x, y); }
                }
                hCtx.strokeStyle = `rgba(255, 255, 255, ${0.85 * gFactor})`;
                hCtx.lineWidth = Math.max(1.5, w * 0.005);
                hCtx.lineCap = 'round';
                hCtx.lineJoin = 'round';
                hCtx.shadowColor = 'rgba(255, 255, 255, 0.95)';
                hCtx.shadowBlur = Math.max(2, w * 0.004);
                hCtx.stroke();
                hCtx.restore();

                // 1-3. 큐피트 봉우리 고광택 포인트 글린트 (좌/우 피크)
                const qLeftIdx = Math.floor(uLen * 0.36);
                const qRightIdx = Math.floor(uLen * 0.64);
                [qLeftIdx, qRightIdx].forEach(idx => {
                    if (idx >= 0 && idx < uLen) {
                        const pO = smoothUpperOuter[idx];
                        const pI = smoothUpperInner[idx];
                        const qx = pO[0] * 0.70 + pI[0] * 0.30;
                        const qy = pO[1] * 0.70 + pI[1] * 0.30;
                        const rad = Math.max(2.5, w * 0.007);
                        hCtx.save();
                        const gRad = hCtx.createRadialGradient(qx, qy, 0, qx, qy, rad * 2.2);
                        gRad.addColorStop(0, `rgba(255, 255, 255, ${0.96 * gFactor})`);
                        gRad.addColorStop(0.45, `rgba(255, 255, 255, ${0.52 * gFactor})`);
                        gRad.addColorStop(1, 'rgba(255, 255, 255, 0)');
                        hCtx.fillStyle = gRad;
                        hCtx.beginPath();
                        hCtx.arc(qx, qy, rad * 2.2, 0, Math.PI * 2);
                        hCtx.fill();
                        hCtx.restore();
                    }
                });
            }

            // 2. 🌓 아랫입술 (Lower Lip) 탕후루 크레센트 링 & 3D 볼륨 앰플 광채
            const lLen = Math.min(smoothLowerOuter.length, smoothLowerInner.length);
            if (lLen >= 6) {
                // 2-1. 아랫입술 중심 3D 볼륨 앰플 소프트 블룸
                const midIdx = Math.floor(lLen * 0.5);
                const lMidO = smoothLowerOuter[midIdx];
                const lMidI = smoothLowerInner[midIdx];
                const lCenterX = (lMidO[0] + lMidI[0]) / 2.0;
                const lCenterY = lMidI[1] * 0.40 + lMidO[1] * 0.60;
                const lLipW = Math.abs(smoothLowerOuter[lLen - 1][0] - smoothLowerOuter[0][0]);
                const lLipH = Math.abs(lMidO[1] - lMidI[1]);

                hCtx.save();
                const bloomGrad = hCtx.createRadialGradient(
                    lCenterX, lCenterY, Math.max(2, lLipH * 0.1),
                    lCenterX, lCenterY, Math.max(10, lLipW * 0.30)
                );
                bloomGrad.addColorStop(0, `rgba(255, 255, 255, ${0.58 * gFactor})`);
                bloomGrad.addColorStop(0.45, `rgba(255, 255, 255, ${0.28 * gFactor})`);
                bloomGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
                hCtx.fillStyle = bloomGrad;
                hCtx.beginPath();
                hCtx.ellipse(lCenterX, lCenterY, lLipW * 0.28, Math.max(6, lLipH * 0.42), 0, 0, Math.PI * 2);
                hCtx.fill();
                hCtx.restore();

                // 2-2. 탕후루 크레센트 링
                const ringTopPts = [];
                const ringBotPts = [];
                for (let i = 0; i < lLen; i++) {
                    const t = i / (lLen - 1);
                    if (t < 0.18 || t > 0.82) continue;
                    const pO = smoothLowerOuter[i];
                    const pI = smoothLowerInner[i];
                    
                    const topX = pI[0] * 0.60 + pO[0] * 0.40;
                    const topY = pI[1] * 0.60 + pO[1] * 0.40;
                    const botX = pI[0] * 0.35 + pO[0] * 0.65;
                    const botY = pI[1] * 0.35 + pO[1] * 0.65;
                    
                    ringTopPts.push([topX, topY]);
                    ringBotPts.push([botX, botY]);
                }

                if (ringTopPts.length > 2 && ringBotPts.length > 2) {
                    hCtx.save();
                    hCtx.beginPath();
                    hCtx.moveTo(ringTopPts[0][0], ringTopPts[0][1]);
                    for (let i = 1; i < ringTopPts.length; i++) {
                        hCtx.lineTo(ringTopPts[i][0], ringTopPts[i][1]);
                    }
                    for (let i = ringBotPts.length - 1; i >= 0; i--) {
                        hCtx.lineTo(ringBotPts[i][0], ringBotPts[i][1]);
                    }
                    hCtx.closePath();

                    const ringGrad = hCtx.createLinearGradient(
                        ringTopPts[0][0], ringTopPts[0][1],
                        ringTopPts[ringTopPts.length - 1][0], ringTopPts[ringTopPts.length - 1][1]
                    );
                    ringGrad.addColorStop(0, `rgba(255, 255, 255, ${0.25 * gFactor})`);
                    ringGrad.addColorStop(0.3, `rgba(255, 255, 255, ${0.80 * gFactor})`);
                    ringGrad.addColorStop(0.5, `rgba(255, 255, 255, ${0.94 * gFactor})`);
                    ringGrad.addColorStop(0.7, `rgba(255, 255, 255, ${0.80 * gFactor})`);
                    ringGrad.addColorStop(1, `rgba(255, 255, 255, ${0.25 * gFactor})`);

                    hCtx.fillStyle = ringGrad;
                    hCtx.shadowColor = 'rgba(255, 255, 255, 0.95)';
                    hCtx.shadowBlur = Math.max(3, w * 0.008);
                    hCtx.fill();

                    hCtx.beginPath();
                    hCtx.moveTo(ringBotPts[0][0], ringBotPts[0][1]);
                    for (let i = 1; i < ringBotPts.length; i++) {
                        hCtx.lineTo(ringBotPts[i][0], ringBotPts[i][1]);
                    }
                    hCtx.strokeStyle = `rgba(255, 255, 255, ${0.98 * gFactor})`;
                    hCtx.lineWidth = Math.max(1.8, w * 0.006);
                    hCtx.lineCap = 'round';
                    hCtx.stroke();
                    hCtx.restore();
                }

                // 2-3. 아랫입술 상단 내측 구순선 수분광 엣지
                hCtx.save();
                hCtx.beginPath();
                let firstInner = true;
                for (let i = 0; i < lLen; i++) {
                    const t = i / (lLen - 1);
                    if (t < 0.28 || t > 0.72) continue;
                    const pO = smoothLowerOuter[i];
                    const pI = smoothLowerInner[i];
                    const x = pI[0] * 0.88 + pO[0] * 0.12;
                    const y = pI[1] * 0.88 + pO[1] * 0.12;
                    if (firstInner) { hCtx.moveTo(x, y); firstInner = false; }
                    else { hCtx.lineTo(x, y); }
                }
                hCtx.strokeStyle = `rgba(255, 255, 255, ${0.75 * gFactor})`;
                hCtx.lineWidth = Math.max(1.2, w * 0.004);
                hCtx.lineCap = 'round';
                hCtx.shadowColor = 'rgba(255, 255, 255, 0.7)';
                hCtx.shadowBlur = 2;
                hCtx.stroke();
                hCtx.restore();

                // 2-4. 아랫입술 최고 피크 미세 하이라이트 글린트
                const p1Idx = Math.floor(lLen * 0.38);
                const p2Idx = Math.floor(lLen * 0.62);
                [p1Idx, p2Idx].forEach(idx => {
                    if (idx >= 0 && idx < lLen) {
                        const pO = smoothLowerOuter[idx];
                        const pI = smoothLowerInner[idx];
                        const px = pI[0] * 0.45 + pO[0] * 0.55;
                        const py = pI[1] * 0.45 + pO[1] * 0.55;
                        const rad = Math.max(2.5, w * 0.007);
                        hCtx.save();
                        const gRad = hCtx.createRadialGradient(px, py, 0, px, py, rad * 2.2);
                        gRad.addColorStop(0, `rgba(255, 255, 255, ${0.98 * gFactor})`);
                        gRad.addColorStop(0.45, `rgba(255, 255, 255, ${0.52 * gFactor})`);
                        gRad.addColorStop(1, 'rgba(255, 255, 255, 0)');
                        hCtx.fillStyle = gRad;
                        hCtx.beginPath();
                        hCtx.arc(px, py, rad * 2.2, 0, Math.PI * 2);
                        hCtx.fill();
                        hCtx.restore();
                    }
                });
            }
        }



        /** 화면 원색을 '피부에 자리 잡은 색' 으로 — 채도를 조금 빼고 아주 밝은 값은 눌러 형광기를 없앤다 */
        function settleColor(c) {
            const lum = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
            const k = lum > 190 ? 1.15 : 0.86;          // 채도 86% — 흰 바탕 색소(아주 밝은 색)는 오히려 살려야 분홍이 남는다
            let r = lum + (c.r - lum) * k, g = lum + (c.g - lum) * k, b = lum + (c.b - lum) * k;
            const top = Math.max(r, g, b);
            if (top > 232) { const f = 232 / top; r *= f; g *= f; b *= f; }
            return { r: Math.round(r), g: Math.round(g), b: Math.round(b) };
        }

        // ── 매트 / 글로스 (2026-11-19 파트너 의견: "같은 결과를 글로스 타입 · 매트 타입으로 보여 줄 수 있으면") ──
        const wetBufs = {};
        function wetBuffer(name, w, h) {
            let c = wetBufs[name];
            if (!c) c = wetBufs[name] = document.createElement('canvas');
            if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
            return { canvas: c, ctx: c.getContext('2d') };
        }
        function tracePath(g, pts, ox, oy) {
            g.beginPath();
            if (!pts || pts.length < 3) return;
            g.moveTo(pts[0][0] - ox, pts[0][1] - oy);
            for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0] - ox, pts[i][1] - oy);
            g.closePath();
        }
        function boundsOf(pts) {
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            (pts || []).forEach(function (q) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; });
            return { x0: x0, y0: y0, x1: x1, y1: y1, w: x1 - x0, h: y1 - y0 };
        }
        function lipBounds(curves) {
            const u = boundsOf(curves.closedUpperLoop), l = boundsOf(curves.closedLowerLoop);
            const x0 = Math.min(u.x0, l.x0), y0 = Math.min(u.y0, l.y0), x1 = Math.max(u.x1, l.x1), y1 = Math.max(u.y1, l.y1);
            return { x0: x0, y0: y0, x1: x1, y1: y1, w: x1 - x0, h: y1 - y0, u: u, l: l };
        }
        /**
         * 젖은 광택. 실제 글로스는 입술이 볼록한 자리에서, 잔주름 · 요철 하나하나가 빛을 받는 면마다
         * 하얗게 잘게 끊어진 반사가 맺힌다 (2026-11-20 참고 사진). 그래서
         *   ① 반사가 많이 맺힐 자리(아랫입술 가운데 · 윗입술 양 봉우리 아래)를 빛 덩어리로 정하고
         *   ② 사진 속 입술에서 잔주름(요철)을 뽑아, 빛 방향을 향한 면만 또렷한 반사로 얹고
         *   ③ 그 자리 둘레에 은은한 물기를 깐다.
         */
        function renderWetGloss(ctx, w, h, curves, glossVal) {
            const k = Math.min(1, glossVal / 100) * 1.15;
            const b = lipBounds(curves);
            if (!(b.w > 8 && b.h > 6)) return;
            const pad = 6;
            const rx = Math.max(0, Math.floor(b.x0 - pad)), ry = Math.max(0, Math.floor(b.y0 - pad));
            const rw = Math.min(w - rx, Math.ceil(b.w + pad * 2)), rh = Math.min(h - ry, Math.ceil(b.h + pad * 2));
            if (rw < 4 || rh < 4) return;
            // ② 입술 결
            const tex = wetBuffer('tex', rw, rh);
            tex.ctx.clearRect(0, 0, rw, rh);
            tex.ctx.filter = 'grayscale(1) contrast(3.4) brightness(1.5)';
            // 판에 걸린 배율 · 이동을 거슬러 사진 좌표의 그 자리를 읽는다
            const m = ctx.getTransform ? ctx.getTransform() : { a: 1, d: 1, e: 0, f: 0 };
            tex.ctx.drawImage(ctx.canvas, m.a * rx + m.e, m.d * ry + m.f, m.a * rw, m.d * rh, 0, 0, rw, rh);
            tex.ctx.filter = 'none';
            // ① 빛 덩어리 (검은 바탕 위)
            const hl = wetBuffer('hl', rw, rh);
            const g = hl.ctx;
            g.globalCompositeOperation = 'source-over';
            g.fillStyle = '#000';
            g.fillRect(0, 0, rw, rh);
            const blob = function (cx, cy, ax, ay, a) {
                if (!(ax > 1 && ay > 1)) return;
                g.save();
                g.translate(cx - rx, cy - ry);
                g.scale(ax, ay);
                const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1);
                gr.addColorStop(0, 'rgba(255,255,255,' + a + ')');
                gr.addColorStop(0.55, 'rgba(255,255,255,' + (a * 0.45).toFixed(3) + ')');
                gr.addColorStop(1, 'rgba(255,255,255,0)');
                g.fillStyle = gr;
                g.beginPath(); g.arc(0, 0, 1, 0, Math.PI * 2); g.fill();
                g.restore();
            };
            const cx = (b.x0 + b.x1) / 2;
            // 빛 방향: 빛이 오는 쪽으로 빛 덩어리가 옮겨 가고, 그쪽 것은 밝게 · 반대쪽은 어둡게
            const sx = Math.sin(glossAngle * Math.PI / 180);          // 왼쪽 -1 ~ 오른쪽 1
            const sy = (1 - Math.cos(glossAngle * Math.PI / 180)) / 2;  // 위 0 ~ 아래 1
            const lx = sx * b.l.w * 0.20, ux = sx * b.u.w * 0.16;
            const ly = sy * b.l.h * 0.22, uy = sy * b.u.h * 0.20;
            const near = function (side) { return Math.max(0.15, Math.min(1.25, 1 + 0.6 * side * sx)); };   // side: -1 왼쪽 · +1 오른쪽
            // 아랫입술: 가운데 볼록한 곳에 크게, 양옆에 작게
            blob(cx + lx, b.l.y0 + b.l.h * 0.44 + ly, b.l.w * 0.30, b.l.h * 0.34, 1);
            blob(cx - b.l.w * 0.24 + lx * 0.6, b.l.y0 + b.l.h * 0.42 + ly, b.l.w * 0.13, b.l.h * 0.24, 0.55 * near(-1));
            blob(cx + b.l.w * 0.24 + lx * 0.6, b.l.y0 + b.l.h * 0.42 + ly, b.l.w * 0.13, b.l.h * 0.24, 0.55 * near(1));
            // 윗입술: 양 봉우리 아래
            blob(cx - b.u.w * 0.16 + ux, b.u.y0 + b.u.h * 0.56 + uy, b.u.w * 0.15, b.u.h * 0.30, Math.min(1, 0.7 * near(-1)));
            blob(cx + b.u.w * 0.16 + ux, b.u.y0 + b.u.h * 0.56 + uy, b.u.w * 0.15, b.u.h * 0.30, Math.min(1, 0.7 * near(1)));
            // ── 입술 요철 따라 맺히는 빛 (2026-11-20 원장님 참고 사진) ──────────────────────
            // 실제 글로스 입술은 '빛 덩어리' 가 아니라, 입술의 잔주름 · 요철 하나하나가 빛을 받는 면에서
            // 하얗게 잘게 끊어진 반사가 맺힌다. 그래서 사진 속 입술에서 잔주름(요철)을 뽑아 내고,
            // 그 요철 가운데 '빛이 오는 쪽을 향한 면' 만 골라 또렷한 반사로 얹는다.
            // 빛 덩어리(zone)는 반사가 많이 맺힐 자리를 정하는 데만 쓴다.
            const zoneData = g.getImageData(0, 0, rw, rh).data;
            // 입술 안쪽
            const clip = wetBuffer('clip', rw, rh);
            clip.ctx.clearRect(0, 0, rw, rh);
            clip.ctx.fillStyle = '#fff';
            [curves.closedUpperLoop, curves.closedLowerLoop].forEach(function (lp) { tracePath(clip.ctx, lp, rx, ry); clip.ctx.fill(); });
            const clipData = clip.ctx.getImageData(0, 0, rw, rh).data;
            // 입술 경계 · 입 다문 선 바로 곁은 빼고 (그 선을 따라 흰 줄이 생겼다) — 안쪽으로 조금 깎은 판
            const inner = wetBuffer('clipinner', rw, rh);
            inner.ctx.clearRect(0, 0, rw, rh);
            inner.ctx.filter = 'blur(' + Math.max(1, b.h * 0.035).toFixed(1) + 'px)';
            inner.ctx.drawImage(clip.canvas, 0, 0);
            inner.ctx.filter = 'none';
            const innerData = inner.ctx.getImageData(0, 0, rw, rh).data;
            // 사진 속 입술의 밝기 (사진 좌표로 — 확대 배율은 위에서 거슬러 읽었다)
            const raw = wetBuffer('raw', rw, rh);
            raw.ctx.clearRect(0, 0, rw, rh);
            raw.ctx.drawImage(ctx.canvas, m.a * rx + m.e, m.d * ry + m.f, m.a * rw, m.d * rh, 0, 0, rw, rh);
            const rd = raw.ctx.getImageData(0, 0, rw, rh).data;
            const N = rw * rh;
            const L = new Float32Array(N), B = new Float32Array(N), T = new Float32Array(N);
            for (let q = 0, o = 0; q < N; q++, o += 4) L[q] = 0.299 * rd[o] + 0.587 * rd[o + 1] + 0.114 * rd[o + 2];
            // 큰 음영(입술의 둥근 모양)을 빼고 잔주름만 남긴다 — 상자 흐림 두 번 = 부드러운 흐림
            const rad = Math.max(1, Math.round(b.h * 0.025));
            const boxBlur = function (src, dst, r) {
                for (let y = 0; y < rh; y++) {           // 가로
                    let acc = 0; const row = y * rw;
                    for (let x = -r; x <= r; x++) acc += src[row + Math.min(rw - 1, Math.max(0, x))];
                    for (let x = 0; x < rw; x++) {
                        T[row + x] = acc / (2 * r + 1);
                        acc += src[row + Math.min(rw - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
                    }
                }
                for (let x = 0; x < rw; x++) {           // 세로
                    let acc = 0;
                    for (let y = -r; y <= r; y++) acc += T[Math.min(rh - 1, Math.max(0, y)) * rw + x];
                    for (let y = 0; y < rh; y++) {
                        dst[y * rw + x] = acc / (2 * r + 1);
                        acc += T[Math.min(rh - 1, y + r + 1) * rw + x] - T[Math.max(0, y - r) * rw + x];
                    }
                }
            };
            boxBlur(L, B, rad); boxBlur(B, B, rad);
            const HP = new Float32Array(N);
            let sum = 0, sum2 = 0, cnt = 0;
            for (let q = 0; q < N; q++) {
                HP[q] = L[q] - B[q];
                if (clipData[q * 4 + 3] > 128) { sum += HP[q]; sum2 += HP[q] * HP[q]; cnt++; }
            }
            const sd = cnt ? Math.max(1.5, Math.sqrt(Math.max(0, sum2 / cnt - (sum / cnt) * (sum / cnt)))) : 4;
            // 빛이 오는 쪽 (0° 위 · 90° 오른쪽 · 180° 아래 · 270° 왼쪽)
            // (2026-11-21) 정수 칸 이웃 대신 기울기 · 빛 방향 내적 — 각도를 돌려도 주름 무늬는 그대로, 반사만 연속으로 옮겨 간다
            const ang = glossAngle * Math.PI / 180;
            const step = Math.max(1, b.h * 0.012);
            const ox = Math.sin(ang) * step, oy = -Math.cos(ang) * step;
            const sstep = function (e0, e1, v) { const t = Math.max(0, Math.min(1, (v - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
            const gl = wetBuffer('glint', rw, rh);
            const out = gl.ctx.createImageData(rw, rh), od = out.data;
            for (let y = 1; y < rh - 1; y++) {
                for (let x = 1; x < rw - 1; x++) {
                    const q = y * rw + x;
                    const cl = clipData[q * 4 + 3] / 255;
                    if (cl <= 0) continue;
                    const zone = zoneData[q * 4] / 255;                 // 반사가 많이 맺힐 자리 (0 ~ 1)
                    const gx = (HP[q + 1] - HP[q - 1]) * 0.5, gy = (HP[q + rw] - HP[q - rw]) * 0.5;
                    const face = -(gx * ox + gy * oy) / sd;               // 빛 쪽을 향한 경사
                    const ridge = HP[q] / sd;                             // 도드라진 결
                    let v = Math.max(sstep(0.55, 1.6, face), 0.85 * sstep(0.9, 2.2, ridge));
                    // 반사는 빛 덩어리 자리에 몰리고, 그 밖에서는 아주 드물게만
                    v *= Math.min(1, 0.12 + zone * 1.5);
                    v *= cl * sstep(0.62, 0.92, innerData[q * 4 + 3] / 255);
                    if (v <= 0.02) continue;
                    const o = q * 4;
                    od[o] = 255; od[o + 1] = 255; od[o + 2] = 255; od[o + 3] = Math.round(Math.min(1, v) * 255);
                }
            }
            gl.ctx.putImageData(out, 0, 0);
            // 반사 가장자리만 살짝 부드럽게 (사진 좌표 판에서)
            const gls = wetBuffer('glintsoft', rw, rh);
            gls.ctx.clearRect(0, 0, rw, rh);
            gls.ctx.filter = 'blur(' + Math.max(0.5, b.h * 0.004).toFixed(2) + 'px)';
            gls.ctx.drawImage(gl.canvas, 0, 0);
            gls.ctx.filter = 'none';
            // 은은한 물기 — 빛 덩어리를 입술 안쪽으로 오려 넓게 흐린 것
            g.globalCompositeOperation = 'destination-in';
            g.filter = 'blur(1.5px)';
            g.drawImage(clip.canvas, 0, 0);
            g.filter = 'none';
            g.globalCompositeOperation = 'source-over';
            const soft = wetBuffer('hlsoft', rw, rh);
            soft.ctx.clearRect(0, 0, rw, rh);
            soft.ctx.filter = 'blur(' + Math.max(1, b.h * 0.05).toFixed(1) + 'px)';
            soft.ctx.drawImage(hl.canvas, 0, 0);
            soft.ctx.filter = 'none';
            ctx.save();
            ctx.filter = 'none';
            // 촉촉해 보이게 색을 살짝 깊고 맑게
            ctx.globalCompositeOperation = 'soft-light';
            ctx.globalAlpha = 0.22 * k;
            ctx.drawImage(soft.canvas, rx, ry);
            ctx.globalCompositeOperation = 'screen';
            ctx.globalAlpha = 0.28 * k;
            ctx.drawImage(soft.canvas, rx, ry);
            // 요철 따라 맺힌 반사
            ctx.globalCompositeOperation = 'source-over';
            ctx.globalAlpha = Math.min(1, 0.95 * k);
            ctx.drawImage(gls.canvas, rx, ry);
            ctx.restore();
        }
        /**
         * 입술 요철 명암 (2026-11-20 원장님 — "매트립도 빛 반사는 적지만 요철에 따라 색 명암이 달라진다").
         * 색을 올리면 입술 결이 흐려져 판판한 색면처럼 보였다. 사진 속 입술에서 잔주름 · 요철을 뽑아,
         * 빛 쪽을 향한 면은 살짝 밝게 · 반대쪽과 주름 골은 살짝 어둡게 다시 새긴다 (반사광 없이 명암만).
         * 매트일수록 또렷하게, 글로스로 갈수록 조금 줄인다 (글로스는 반사가 그 몫을 한다).
         * 모두 사진 좌표 판에서 계산하므로 확대해도 같다.
         */
        function renderLipRelief(ctx, w, h, curves) {
            const b = lipBounds(curves);
            if (!(b.w > 8 && b.h > 6)) return;
            const pad = 4;
            const rx = Math.max(0, Math.floor(b.x0 - pad)), ry = Math.max(0, Math.floor(b.y0 - pad));
            const rw = Math.min(w - rx, Math.ceil(b.w + pad * 2)), rh = Math.min(h - ry, Math.ceil(b.h + pad * 2));
            if (rw < 4 || rh < 4) return;
            const m = ctx.getTransform ? ctx.getTransform() : { a: 1, d: 1, e: 0, f: 0 };
            const raw = wetBuffer('rraw', rw, rh);
            raw.ctx.clearRect(0, 0, rw, rh);
            raw.ctx.drawImage(ctx.canvas, m.a * rx + m.e, m.d * ry + m.f, m.a * rw, m.d * rh, 0, 0, rw, rh);
            const rd = raw.ctx.getImageData(0, 0, rw, rh).data;
            const clip = wetBuffer('rclip', rw, rh);
            clip.ctx.clearRect(0, 0, rw, rh);
            clip.ctx.fillStyle = '#fff';
            [curves.closedUpperLoop, curves.closedLowerLoop].forEach(function (lp) { tracePath(clip.ctx, lp, rx, ry); clip.ctx.fill(); });
            // 경계 쪽으로 갈수록 스르르 줄인다
            const inner = wetBuffer('rinner', rw, rh);
            inner.ctx.clearRect(0, 0, rw, rh);
            inner.ctx.filter = 'blur(' + Math.max(1, b.h * 0.03).toFixed(1) + 'px)';
            inner.ctx.drawImage(clip.canvas, 0, 0);
            inner.ctx.filter = 'none';
            const cd = inner.ctx.getImageData(0, 0, rw, rh).data;
            const N = rw * rh;
            const L = new Float32Array(N), B = new Float32Array(N), T = new Float32Array(N);
            for (let q = 0, o = 0; q < N; q++, o += 4) L[q] = 0.299 * rd[o] + 0.587 * rd[o + 1] + 0.114 * rd[o + 2];
            const rad = Math.max(1, Math.round(b.h * 0.03));
            const blur = function (src, dst, r) {
                for (let y = 0; y < rh; y++) {
                    let acc = 0; const row = y * rw;
                    for (let x = -r; x <= r; x++) acc += src[row + Math.min(rw - 1, Math.max(0, x))];
                    for (let x = 0; x < rw; x++) { T[row + x] = acc / (2 * r + 1); acc += src[row + Math.min(rw - 1, x + r + 1)] - src[row + Math.max(0, x - r)]; }
                }
                for (let x = 0; x < rw; x++) {
                    let acc = 0;
                    for (let y = -r; y <= r; y++) acc += T[Math.min(rh - 1, Math.max(0, y)) * rw + x];
                    for (let y = 0; y < rh; y++) { dst[y * rw + x] = acc / (2 * r + 1); acc += T[Math.min(rh - 1, y + r + 1) * rw + x] - T[Math.max(0, y - r) * rw + x]; }
                }
            };
            blur(L, B, rad); blur(B, B, rad);
            let sum = 0, sum2 = 0, cnt = 0;
            for (let q = 0; q < N; q++) {
                const v = L[q] - B[q]; L[q] = v;                      // L 을 잔주름(고주파)으로 다시 쓴다
                if (cd[q * 4 + 3] > 200) { sum += v; sum2 += v * v; cnt++; }
            }
            const sd = cnt ? Math.max(1.5, Math.sqrt(Math.max(0, sum2 / cnt - (sum / cnt) * (sum / cnt)))) : 4;
            const ang = glossAngle * Math.PI / 180;
            const st = Math.max(1, b.h * 0.012);
            const ox = Math.sin(ang) * st, oy = -Math.cos(ang) * st;
            const strength = 1 - 0.45 * Math.min(1, gloss / 100);      // 매트 1 · 글로스 0.55
            const out = wetBuffer('rshade', rw, rh);
            const img = out.ctx.createImageData(rw, rh), od = img.data;
            for (let y = 0; y < rh; y++) {
                for (let x = 0; x < rw; x++) {
                    const q = y * rw + x, a = cd[q * 4 + 3] / 255;
                    const o = q * 4;
                    if (a <= 0.01) continue;
                    const xl = x > 0 ? q - 1 : q, xr = x < rw - 1 ? q + 1 : q;
                    const yu = y > 0 ? q - rw : q, yd = y < rh - 1 ? q + rw : q;
                    const gx = (L[xr] - L[xl]) / Math.max(1, xr - xl), gy = (L[yd] - L[yu]) / Math.max(1, (yd - yu) / rw);
                    const face = -(gx * ox + gy * oy) / sd;                  // 빛 쪽을 향하면 + (기울기 · 빛 방향 내적)
                    const fine = L[q] / sd;                                  // 결 자체 (골은 -)
                    let v = 22 * Math.max(-2.2, Math.min(2.2, face)) + 14 * Math.max(-2.5, Math.min(2.5, fine));
                    v *= strength;
                    const g = Math.max(0, Math.min(255, 128 + v));
                    od[o] = od[o + 1] = od[o + 2] = g; od[o + 3] = Math.round(a * 255);
                }
            }
            out.ctx.putImageData(img, 0, 0);
            ctx.save();
            ctx.filter = 'none';
            ctx.globalCompositeOperation = 'soft-light';      // 128 은 그대로, 밝으면 밝게 · 어두우면 어둡게 (색은 지킨다)
            ctx.globalAlpha = 1;
            ctx.drawImage(out.canvas, rx, ry);
            ctx.restore();
        }

        /**
         * 틴트립 진하기 판 (사진 좌표). 윗입술 · 아랫입술 각각 세로줄마다 '맞닿는 선 → 바깥 경계' 를 0 → 1 로,
         * 가로로는 입술 가운데 → 입꼬리를 0 → 1 로 재어, 둘을 합한 거리만큼 부드럽게 옅어진다.
         * 그래서 진하기의 중심은 맞닿는 선의 정 가운데 하나이고, 등고선이 입술 모양을 따라 퍼진다.
         */
        function tintGradMask(curves, w, h) {
            const b = lipBounds(curves);
            if (!(b.w > 8 && b.h > 6)) return null;
            const pad = 3;
            const rx = Math.max(0, Math.floor(b.x0 - pad)), ry = Math.max(0, Math.floor(b.y0 - pad));
            const rw = Math.min(w - rx, Math.ceil(b.w + pad * 2)), rh = Math.min(h - ry, Math.ceil(b.h + pad * 2));
            if (rw < 4 || rh < 4) return null;
            const read = function (name, lp) {
                const c = wetBuffer(name, rw, rh);
                c.ctx.clearRect(0, 0, rw, rh);
                c.ctx.fillStyle = '#fff';
                if (lp && lp.length > 2) { tracePath(c.ctx, lp, rx, ry); c.ctx.fill(); }
                return c.ctx.getImageData(0, 0, rw, rh).data;
            };
            const U = read('tgu', curves.closedUpperLoop), Lo = read('tgl', curves.closedLowerLoop);
            const cx = (b.x0 + b.x1) / 2 - rx, half = Math.max(4, b.w / 2);
            const edge = 0.45 + (tintSpread / 100) * 1.2;      // 진하기가 사라지는 거리 — 50 이면 1.05 (예전과 같음)
            const sstep = function (e0, e1, v) { const t = Math.max(0, Math.min(1, (v - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
            const out = wetBuffer('tgrad', rw, rh);
            const img = out.ctx.createImageData(rw, rh), od = img.data;
            for (let x = 0; x < rw; x++) {
                // 이 세로줄에서 윗입술 · 아랫입술이 차지하는 범위
                let u0 = -1, u1 = -1, l0 = -1, l1 = -1;
                for (let y = 0; y < rh; y++) {
                    const o = (y * rw + x) * 4 + 3;
                    if (U[o] > 100) { if (u0 < 0) u0 = y; u1 = y; }
                    if (Lo[o] > 100) { if (l0 < 0) l0 = y; l1 = y; }
                }
                const th = Math.min(1, Math.abs(x + 0.5 - cx) / half);       // 가운데 0 → 입꼬리 1
                const fill = function (y0, y1, fromBottom) {
                    if (y0 < 0) return;
                    const span = Math.max(1, y1 - y0);
                    for (let y = y0; y <= y1; y++) {
                        const tv = fromBottom ? (y1 - y) / span : (y - y0) / span;   // 맞닿는 선 0 → 바깥 경계 1
                        const d = Math.sqrt(tv * tv * 0.9 + th * th * 0.75);
                        const a = 1 - sstep(0.0, edge, d);
                        const o = (y * rw + x) * 4;
                        od[o] = od[o + 1] = od[o + 2] = 255;
                        od[o + 3] = Math.max(od[o + 3], Math.round(a * 255));
                    }
                };
                fill(u0, u1, true);    // 윗입술: 아래쪽(맞닿는 선)이 0
                fill(l0, l1, false);   // 아랫입술: 위쪽(맞닿는 선)이 0
            }
            out.ctx.putImageData(img, 0, 0);
            // 세로줄 계단이 보이지 않게 살짝만 흐린다 (사진 좌표 판에서)
            const sm = wetBuffer('tgrads', rw, rh);
            sm.ctx.clearRect(0, 0, rw, rh);
            sm.ctx.filter = 'blur(' + Math.max(1, b.h * 0.04).toFixed(1) + 'px)';
            sm.ctx.drawImage(out.canvas, 0, 0);
            sm.ctx.filter = 'none';
            return { canvas: sm.canvas, x: rx, y: ry };
        }

        /** 마무리 단추(매트 · 글로스)를 지금 값에 맞춘다 */
        function syncFinish() {
            const r = document.getElementById('rngGloss'), v = document.getElementById('valGloss');
            if (r) r.value = String(Math.round(gloss));
            if (v) v.textContent = String(Math.round(gloss));
        }
        // 색마다 고른 매트 · 글로스 비율을 기억한다 — 그 색을 다시 고르면 그 비율로 (2026-11-20)
        const GLOSS_KEY = 'pmus.glossByColor';
        let glossByColor = {};
        try { const g = JSON.parse(localStorage.getItem(GLOSS_KEY) || '{}'); if (g && typeof g === 'object') glossByColor = g; } catch (e) { glossByColor = {}; }
        function glossKey() { return pigLayers.length ? 'pig:' + pigLabel() : String(currentColor || '').toLowerCase(); }
        function rememberGloss() {
            glossByColor[glossKey()] = gloss;
            try { localStorage.setItem(GLOSS_KEY, JSON.stringify(glossByColor)); } catch (e) { /* 이번에만 쓴다 */ }
        }
        /** 색이 바뀌었을 때 — 그 색에 기억해 둔 비율이 있으면 그것으로 */
        function recallGloss() {
            const g = glossByColor[glossKey()];
            if (typeof g !== 'number' || g === gloss) return;
            gloss = Math.max(0, Math.min(100, g));
            syncFinish();
        }

        // 🎨 윗입술/아랫입술 독립 틴트 시뮬레이션 렌더링
        function renderTintSimulation(targetCtx, w, h, curves) {
            if (!fillTint) return;
            const closedUpper = curves.closedUpperLoop;
            const closedLower = curves.closedLowerLoop;

            const { canvas: offCanvas, ctx: offCtx } = getBufferCanvas('tint', w, h);

            const alpha = (opacity / 100.0) * (density / 100.0);
            // 색소 조색: 고른 차례대로(아래 → 위) 같은 자리에 겹쳐 칠한다. 색소가 없으면 기본 색 한 가지.
            const tintLayers = pigLayers.length
                ? pigOrdered(true).map(function (l) { return { rgb: hexToRgb(l.hex), a: l.a / 100, role: pigRoleOf(l) }; })
                : [{ rgb: hexToRgb(currentColor), a: 1, role: 'all' }];
            if (!tintLayers.length) return;
            // 중화 부위를 켜 둔 채 틴트 채움을 누르면 — 중화 부위 자리의 색이 하나도 없을 때는 고른 색을 모두 중화 부위에만 입힌다
            // (2026-11-30 원장님: 중화 부위 + 틴트 채움인데 입술 전체가 채워지던 것). 중화 부위를 끄면 다시 자리대로(입술 전체).
            if (showNeutral && !tintLayers.some(function (L) { return L.role === 'zone'; })) tintLayers.forEach(function (L) { L.role = 'zone'; });
            // 중화 부위에만 입힐 때는 기법의 그라데이션(틴트립: 맞닿는 선이 진하고 바깥이 옅음)을 걸지 않는다 — 바깥쪽 중화 부위가 지워지던 것
            const zoneOnly = tintLayers.every(function (L) { return L.role === 'zone'; });
            // 중화 부위를 켜고 색소를 2가지 이상 겹치면 (2026-11-30 원장님): 아래에 깐 색(중화색)은 중화 부위에만,
            // 맨 위 색(목표색)은 입술 전체에 — 중화 부위에서만 색이 겹쳐 병치혼합으로 보인다. 중화 부위를 끄면 모두 입술 전체.
            // 자리별 가림판: 중화 부위 = 중화 지도(중화가 필요한 만큼 진하게), 안쪽 = 맞닿는 선 가운데가 가장 진한 판
            const nm = tintLayers.some(function (L) { return L.role === 'zone'; }) ? buildNeutralMap(w, h) : null;
            const gmIn = tintLayers.some(function (L) { return L.role === 'inner'; }) ? tintGradMask(curves, w, h) : null;
            const innerMask = gmIn ? (function () {
                const c = wetBuffer('tintinner', gmIn.canvas.width, gmIn.canvas.height);
                c.ctx.clearRect(0, 0, c.canvas.width, c.canvas.height); c.ctx.drawImage(gmIn.canvas, 0, 0);
                return { canvas: c.canvas, x: gmIn.x, y: gmIn.y };
            })() : null;
            // 중화 부위 색만 따로 모아 둔다 — 마지막에 그 자리를 톤업(밝히기)하는 데 쓴다
            const zoneAcc = nm && nm.mask ? wetBuffer('tintzoneacc', w, h) : null;
            if (zoneAcc) zoneAcc.ctx.clearRect(0, 0, w, h);
            const layerTarget = (k) => {
                const role = tintLayers[k].role;
                const m = role === 'zone' ? (nm && nm.mask ? { canvas: nm.mask, x: nm.bx, y: nm.by } : 'none')
                    : role === 'inner' ? (innerMask || 'none') : null;
                if (!m) return offCtx;
                const t = wetBuffer('tintzone', w, h);
                t.ctx.save(); t.ctx.globalCompositeOperation = 'source-over'; t.ctx.globalAlpha = 1;
                t.ctx.clearRect(0, 0, w, h);
                if (m !== 'none') t.ctx.drawImage(m.canvas, m.x, m.y);
                t.ctx.globalCompositeOperation = 'source-in';
                return t.ctx;
            };
            tintLayers.forEach(function (L, k) {
            L.rgb = settleColor(L.rgb);
            const outCtx = offCtx;
            const offCtx2 = layerTarget(k);
            (function (offCtx) {
            offCtx.fillStyle = `rgba(${L.rgb.r}, ${L.rgb.g}, ${L.rgb.b}, ${Math.min(1, alpha * L.a)})`;

            // 윗입술 · 아랫입술을 한 번에 칠한다 — 중화 부위 가림판(source-in) 위에 두 번 나눠 칠하면
            // 두 번째 칠이 첫 번째(윗입술)를 지워 중화 부위에 색이 거의 안 올라가던 것 (2026-11-30)
            offCtx.beginPath();
            [closedUpper, closedLower].forEach(function (lp) {
                if (!lp || lp.length <= 2) return;
                offCtx.moveTo(lp[0][0], lp[0][1]);
                for (let i = 1; i < lp.length; i++) offCtx.lineTo(lp[i][0], lp[i][1]);
                offCtx.closePath();
            });
            offCtx.fill();
            })(offCtx2);
            if (offCtx2 !== outCtx) {
                offCtx2.restore(); outCtx.drawImage(offCtx2.canvas, 0, 0);
                if (zoneAcc && L.role === 'zone') zoneAcc.ctx.drawImage(offCtx2.canvas, 0, 0);
            }
            });

            // 주름 질감 보존 블렌딩
            targetCtx.save();
            targetCtx.filter = 'none';
            if (blurVal > 0) {
                // 경계 흐림은 사진 좌표 판(offCanvas)에 건다 — 그리는 판에 걸면 확대할수록 경계가 또렷해졌다
                const bl = wetBuffer('tintblur', w, h);
                bl.ctx.clearRect(0, 0, w, h);
                bl.ctx.filter = `blur(${blurVal}px)`;
                bl.ctx.drawImage(offCanvas, 0, 0);
                bl.ctx.filter = 'none';
                offCtx.save();
                offCtx.globalCompositeOperation = 'copy';
                offCtx.drawImage(bl.canvas, 0, 0);
                offCtx.restore();
            }
            // 색 올리기 (2026-11-18 현장 의견: "어떤 색을 골라도 형광톤처럼 뜬다").
            // 예전에는 고른 색을 입술 위에 거의 불투명하게 덮어 칠했다. 화면의 원색이 그대로 올라와
            // 입술 결 · 음영이 사라지고, 살빛보다 밝고 쨍한 '칠한 색' 이 되어 형광펜처럼 보였다.
            // 실제 착색은 피부 속 색소가 비쳐 보이는 것이라 ① 입술의 밝고 어두움(결 · 음영)은 그대로 남고
            // ② 색은 살빛과 섞여 조금 가라앉으며 ③ 올릴수록 살짝 어두워진다. 그 차례로 얹는다.
            //   color    : 색상 · 채도만 색소 쪽으로 (밝기는 사진의 입술 것)
            //   multiply : 색소가 빛을 먹는 만큼 조금 깊게
            //   덮기     : 아주 옅게 — 어두운 입술에 밝은 색을 올렸을 때 밝아지는 몫
            const soft = (currentTech === 'natural' || currentTech === 'tint_lip');
            // 아주 밝은 색(크림드핑크 · 코튼캔디처럼 흰 바탕에 분홍이 살짝 든 색소)은 '색만' 입히면
            // 채도가 낮아 입술이 회색 · 보랏빛으로 죽는다 (2026-11-20 현장). 실제로는 흰 바탕 색소라
            // 입술을 밝게 덮으며 분홍이 비친다 — 밝을수록 '색만 입히기' · 곱하기를 줄이고 덮기를 늘린다.
            let pale = 0;
            tintLayers.forEach(function (L) {
                const lum = (0.299 * L.rgb.r + 0.587 * L.rgb.g + 0.114 * L.rgb.b) / 255;
                pale = Math.max(pale, Math.max(0, Math.min(1, (lum - 0.62) / 0.24)) * Math.min(1, L.a * 1.4));
            });
            const layTint = function (mul) {
                targetCtx.globalCompositeOperation = "color";
                if (targetCtx.globalCompositeOperation === "color") {
                    targetCtx.globalAlpha = (soft ? 0.82 : 0.92) * mul * (1 - 0.8 * pale);
                    targetCtx.drawImage(offCanvas, 0, 0);
                    targetCtx.globalCompositeOperation = "multiply";
                    targetCtx.globalAlpha = (soft ? 0.52 : 0.64) * mul * (1 - 0.95 * pale);
                    targetCtx.drawImage(offCanvas, 0, 0);
                    targetCtx.globalCompositeOperation = "source-over";
                    targetCtx.globalAlpha = Math.min(1, (pigLayers.length ? 0.22 : (soft ? 0.10 : 0.18)) + 0.55 * pale) * mul;
                    targetCtx.drawImage(offCanvas, 0, 0);
                } else {
                    // 'color' 섞기를 모르는 오래된 브라우저 — 곱하기 + 옅은 덮기로 대신한다
                    targetCtx.globalCompositeOperation = "multiply";
                    targetCtx.globalAlpha = 0.7 * mul;
                    targetCtx.drawImage(offCanvas, 0, 0);
                    targetCtx.globalCompositeOperation = "source-over";
                    targetCtx.globalAlpha = 0.3 * mul;
                    targetCtx.drawImage(offCanvas, 0, 0);
                }
            };
            // 맑은 발색 (2026-11-19 파트너 의견: "쨍한 크레파스 느낌이 아니라 맑은 컬러를 선호한다").
            // 입술 전체를 같은 진하기로 칠하면 색종이를 오려 붙인 것처럼 보인다. 요즘 시술 결과는
            // 입 다문 선 쪽이 가장 진하고 바깥 경계로 갈수록 스르르 옅어진다 (스머지 · 그라데이션).
            // 그래서 옅게 한 번 고르게 깔고, 가장자리를 흐린 것을 그 위에 한 번 더 올린다.
            // 풀립 · 벨벳은 경계까지 꽉 채우는 기법이라 예전처럼 고르게 올린다.
            // 틴트립 (2026-11-20 원장님): 윗입술 · 아랫입술이 맞닿는 선이 가장 진하고 바깥 경계로 갈수록 연해진다.
            // 입 다문 선을 굵게 그어 크게 흐린 판을 만들어, 그 판만큼만 색을 진하게 올린다.
            // (2026-11-21 원장님) 예전에는 입 다문 선을 굵게 그어 흐린 띠로 진하기를 정해, 띠 가장자리에
            // 진하고 옅은 경계가 줄처럼 보였다. 이제는 두 입술이 맞닿는 선의 '정 가운데' 를 가장 진하게 두고,
            // 입술 모양을 따라 — 세로로는 맞닿는 선 → 바깥 경계, 가로로는 가운데 → 입꼬리 — 고르게 옅어진다.
            if (currentTech === 'tint_lip' && !zoneOnly) {
                layTint(0.02 + 0.16 * (tintSpread / 100));          // 바깥 경계에 깔리는 옅은 바탕 — 번지게 할수록 조금 더
                const gm = tintGradMask(curves, w, h);
                if (gm) {
                    offCtx.save();
                    offCtx.globalCompositeOperation = 'destination-in';
                    offCtx.drawImage(gm.canvas, gm.x, gm.y);
                    offCtx.restore();
                    offCtx.save();          // 판 밖(입술 밖)은 비운다
                    offCtx.globalCompositeOperation = 'destination-out';
                    offCtx.fillStyle = '#000';
                    offCtx.fillRect(0, 0, w, gm.y); offCtx.fillRect(0, gm.y + gm.canvas.height, w, h);
                    offCtx.fillRect(0, gm.y, gm.x, gm.canvas.height); offCtx.fillRect(gm.x + gm.canvas.width, gm.y, w, gm.canvas.height);
                    offCtx.restore();
                }
                layTint(1.1);
                layTint(0.45);
            } else if (currentTech !== 'full_lip' && !zoneOnly) {
                const grad = false;
                layTint(grad ? 0.2 : 0.36);
                const bb = lipBounds(curves);
                const mk = wetBuffer('mask', w, h);
                mk.ctx.clearRect(0, 0, w, h);
                mk.ctx.fillStyle = '#fff';
                [closedUpper, closedLower].forEach(function (lp) { tracePath(mk.ctx, lp, 0, 0); mk.ctx.fill(); });
                offCtx.save();
                offCtx.globalCompositeOperation = 'destination-in';
                offCtx.filter = 'blur(' + Math.max(2, bb.h * (grad ? 0.17 : 0.12)).toFixed(1) + 'px)';
                offCtx.drawImage(mk.canvas, 0, 0);
                offCtx.restore();
                layTint(grad ? 0.92 : 0.64);
            } else {
                layTint(1);
            }
            // 중화 톤업 — 중화색은 어둡게 침착된 곳의 칙칙함을 지워 위 색이 맑게 올라오게 한다.
            // 겹친 색만으로는 그 자리가 여전히 어두워 차이가 안 보여, 중화 부위만 중화색으로 부드럽게 밝힌다 (병치혼합 효과)
            if (zoneAcc) {
                targetCtx.globalCompositeOperation = 'soft-light';
                targetCtx.globalAlpha = 0.9;
                targetCtx.drawImage(zoneAcc.canvas, 0, 0);
                targetCtx.globalCompositeOperation = 'screen';
                targetCtx.globalAlpha = 0.2;
                targetCtx.drawImage(zoneAcc.canvas, 0, 0);
                targetCtx.globalCompositeOperation = 'source-over';
            }
            targetCtx.globalAlpha = 1;
            targetCtx.restore();

            // 3. 탕후루 광택
            try { renderLipRelief(targetCtx, w, h, curves); } catch (e) { /* 명암을 못 새겨도 색은 그대로 */ }
            if (gloss > 0) renderWetGloss(targetCtx, w, h, curves, gloss);
        }

        // 캔버스 렌더링
        // ── 실제 입술을 부풀리는 워프 ──────────────────────────────────
        // 오버립으로 곡선만 밀어내면 '색칠한 모양'만 커진다. 사진 속 입술은
        // 그대로 있으니 스티커를 붙인 것처럼 겉돈다.
        //
        // 그래서 사진의 입술 픽셀 자체를 곡선이 움직인 만큼 같이 밀어낸다.
        // 입술 경계에서는 곡선과 똑같이 움직이고, 거기서 멀어질수록 덜 따라와
        // 주변 살결이 자연스럽게 늘어난다. 반경 밖은 손대지 않는다.
        //
        // 곡선과 사진이 같은 변위를 쓰기 때문에 색이 채워질 자리와 실제로
        // 부푼 자리가 어긋나지 않는다.
        //
        // 퀵에서만 켠다. 메뉴얼은 입술을 옮기고 늘리는 조절이 많아,
        // 그 움직임까지 사진에 먹이면 얼굴이 뭉개진다.
        const USE_LIP_WARP = !!(window.CFG && window.CFG.ui_mode === "quick");

        let warpCache = { key: "", canvas: null, x: 0, y: 0 };

        /**
         * 오버립이 곡선을 얼마나 밀었는지 되짚어 [지금자리x, 지금자리y, dx, dy] 목록을 만든다.
         * 윗입술은 y -= over·sin(tπ)·(h/600), 아랫입술은 y += 같은 값이다.
         */
        function overlipControls(curves, h) {
            const out = [];
            // 곡선이 워낙 부드러워 한 점 걸러 써도 결과가 같다.
            // 조절점이 절반이면 변위장을 만드는 시간도 절반이다.
            const add = (pts, sign, amount) => {
                if (!pts) return;
                const n = pts.length;
                for (let i = 0; i < n; i += 2) {
                    const t = n > 1 ? i / (n - 1) : 0;
                    const d = amount ? amount * (sign < 0 ? overTopWeight(t) : Math.sin(t * Math.PI)) * (h / 600) : 0;
                    out.push([pts[i][0], pts[i][1], 0, sign * d]);
                }
                if (n > 1 && (n - 1) % 2 !== 0) {          // 끝점(입꼬리)은 꼭 넣는다
                    out.push([pts[n - 1][0], pts[n - 1][1], 0, 0]);
                }
            };
            // 바깥 경계는 오버립만큼 밀려난다 (입꼬리는 sin 이 0 이라 저절로 제자리)
            add(curves.uo_t, -1, upperTopOver);
            add(curves.lo_t, +1, lowerBottomOver);
            // 입 다문 선은 못박는다. 이게 없으면 입술이 늘어나지 않고 통째로
            // 밀려 내려가, 결이 뭉개지고 광택 자리도 같이 끌려간다.
            add(curves.ui_t, 0, 0);
            add(curves.li_t, 0, 0);
            return out;
        }

        /**
         * 조절점들이 만드는 변위장으로 사진의 입 주변만 다시 그린다.
         * 픽셀마다 조절점을 전부 훑으면 느려서, 4px 격자에서만 변위를 구하고
         * 그 사이는 이어서 쓴다. 눈에 보이는 차이는 없고 20배쯤 빠르다.
         */
        function buildWarpPatch(w, h, pairs) {
            let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9, maxD = 0;
            for (let i = 0; i < pairs.length; i++) {
                const p = pairs[i];
                if (p[0] < minX) minX = p[0];
                if (p[0] > maxX) maxX = p[0];
                if (p[1] < minY) minY = p[1];
                if (p[1] > maxY) maxY = p[1];
                const d = Math.abs(p[3]);
                if (d > maxD) maxD = d;
            }
            if (maxX < minX || maxD < 0.5) return null;

            // 영향 반경 — 밀려난 거리의 두 배 남짓. 이 밖은 손대지 않는다.
            // 너무 넓게 잡으면 코와 턱까지 따라 움직인다.
            const R = Math.max(maxD * 2.2, 14);

            const x0 = Math.max(0, Math.floor(minX - R));
            const y0 = Math.max(0, Math.floor(minY - R));
            const x1 = Math.min(w, Math.ceil(maxX + R));
            const y1 = Math.min(h, Math.ceil(maxY + R));
            const rw = x1 - x0, rh = y1 - y0;
            if (rw < 4 || rh < 4) return null;

            const src = document.createElement("canvas");
            src.width = rw; src.height = rh;
            const sctx = src.getContext("2d", { willReadFrequently: true });
            sctx.drawImage(captureBg || bgImg, x0, y0, rw, rh, 0, 0, rw, rh);
            const sd = sctx.getImageData(0, 0, rw, rh);
            const S = sd.data;

            // ── 4px 격자에서 변위 구하기 ──
            const STEP = 6;
            const gw = Math.ceil(rw / STEP) + 1;
            const gh = Math.ceil(rh / STEP) + 1;
            const gdx = new Float32Array(gw * gh);
            const gdy = new Float32Array(gw * gh);

            for (let gy = 0; gy < gh; gy++) {
                const py = y0 + gy * STEP;
                for (let gx = 0; gx < gw; gx++) {
                    const px = x0 + gx * STEP;
                    let nx = 0, ny = 0, den = 0, near = R;
                    for (let i = 0; i < pairs.length; i++) {
                        const p = pairs[i];
                        const ax = px - p[0], ay = py - p[1];
                        // 대부분의 조절점은 멀리 있다. 네모로 먼저 걸러야
                        // 제곱근을 백만 번 계산하지 않는다.
                        if (ax >= R || ax <= -R || ay >= R || ay <= -R) continue;
                        const dd = Math.sqrt(ax * ax + ay * ay);
                        if (dd >= R) continue;
                        if (dd < near) near = dd;
                        const u = 1 - dd / R;
                        const wgt = (u * u) / (dd + 2);     // 가까운 점의 말을 더 듣는다
                        nx += wgt * p[2]; ny += wgt * p[3]; den += wgt;
                    }
                    const gi = gy * gw + gx;
                    if (den <= 0) { gdx[gi] = 0; gdy[gi] = 0; continue; }
                    // 가장 가까운 조절점에서 멀어질수록 약해진다 (반경에서 정확히 0)
                    const k = 1 - near / R;
                    const s = k * k * (3 - 2 * k);
                    gdx[gi] = (nx / den) * s;
                    gdy[gi] = (ny / den) * s;
                }
            }

            // ── 픽셀마다 되짚어 읽기 ──
            const out = document.createElement("canvas");
            out.width = rw; out.height = rh;
            const octx = out.getContext("2d");
            const od = octx.createImageData(rw, rh);
            const O = od.data;

            for (let y = 0; y < rh; y++) {
                const fy = y / STEP, iy = fy | 0, ay = fy - iy;
                const r0 = iy * gw, r1 = (iy + 1 < gh ? iy + 1 : iy) * gw;
                for (let x = 0; x < rw; x++) {
                    const fx = x / STEP, ix = fx | 0, ax = fx - ix;
                    const jx = ix + 1 < gw ? ix + 1 : ix;

                    const dx = (gdx[r0 + ix] * (1 - ax) + gdx[r0 + jx] * ax) * (1 - ay)
                             + (gdx[r1 + ix] * (1 - ax) + gdx[r1 + jx] * ax) * ay;
                    const dy = (gdy[r0 + ix] * (1 - ax) + gdy[r0 + jx] * ax) * (1 - ay)
                             + (gdy[r1 + ix] * (1 - ax) + gdy[r1 + jx] * ax) * ay;

                    let sx = x - dx, sy = y - dy;
                    if (sx < 0) sx = 0; else if (sx > rw - 1.001) sx = rw - 1.001;
                    if (sy < 0) sy = 0; else if (sy > rh - 1.001) sy = rh - 1.001;

                    const bx = sx | 0, by = sy | 0;
                    const tx = sx - bx, ty = sy - by;
                    const i00 = (by * rw + bx) * 4;
                    const i10 = i00 + 4;
                    const i01 = i00 + rw * 4;
                    const i11 = i01 + 4;
                    const o = (y * rw + x) * 4;
                    for (let c = 0; c < 3; c++) {
                        O[o + c] =
                            (S[i00 + c] * (1 - tx) + S[i10 + c] * tx) * (1 - ty) +
                            (S[i01 + c] * (1 - tx) + S[i11 + c] * tx) * ty;
                    }
                    O[o + 3] = 255;
                }
            }
            octx.putImageData(od, 0, 0);

            src.width = 0; src.height = 0;          // 저사양 기기에서 바로 반납
            return { canvas: out, x: x0, y: y0 };
        }

        /** 지금 값으로 만든 워프 조각. 값이 그대로면 다시 만들지 않는다. */
        function getWarpPatch(w, h, curves) {
            if (!USE_LIP_WARP) return null;
            if (!(upperTopOver > 0 || lowerBottomOver > 0)) return null;
            if (!bgImg || !(bgImg.complete || bgImg.naturalWidth > 0)) return null;

            const uo = curves.uo_t, lo = curves.lo_t;
            const sig = (pts) => {
                if (!pts || !pts.length) return "0";
                const a = pts[0], b = pts[pts.length - 1], m = pts[pts.length >> 1];
                return [a[0], a[1], m[0], m[1], b[0], b[1]].map(Math.round).join(",");
            };
            const key = Math.round(upperTopOver) + "|" + Math.round(lowerBottomOver)
                      + "|" + sig(uo) + "|" + sig(lo) + "|" + w + "x" + h;
            if (warpCache.key === key && warpCache.canvas) return warpCache;

            let patch = null;
            try {
                patch = buildWarpPatch(w, h, overlipControls(curves, h));
            } catch (e) {
                console.warn("입술 워프 건너뜀", e);
            }
            if (warpCache.canvas && warpCache.canvas !== (patch && patch.canvas)) {
                warpCache.canvas.width = 0; warpCache.canvas.height = 0;
            }
            warpCache = patch ? { key: key, canvas: patch.canvas, x: patch.x, y: patch.y }
                              : { key: key, canvas: null, x: 0, y: 0 };
            return warpCache.canvas ? warpCache : null;
        }

        /**
         * 원래 입술 자리를 둘레 피부로 메운 조각 (투명도 = 메운 정도).
         * 덮는 자리 = 인식한 원래 입술 ∪ 지금 디자인 입술(볼륨으로 넓힌 자리) — 입 다문 선(안쪽 입술선)은 남긴다.
         * 피부색은 바깥 피부에서 끌어오고(밀고-당기기), 입술 주름 · 결은 비율로 남겨 매끈한 스티커처럼 보이지 않게 한다.
         */
        /** 한 장(0~1) 상자 평균 */
        function boxBlur1(src2, bw, bh, r) {
            const N = bw * bh, t = new Float32Array(N), o = new Float32Array(N);
            for (let y = 0; y < bh; y++) { let a = 0; for (let x = -r; x <= r; x++) a += src2[y * bw + Math.max(0, Math.min(bw - 1, x))];
                for (let x = 0; x < bw; x++) { t[y * bw + x] = a / (2 * r + 1); a += src2[y * bw + Math.min(bw - 1, x + r + 1)] - src2[y * bw + Math.max(0, x - r)]; } }
            for (let x = 0; x < bw; x++) { let a = 0; for (let y = -r; y <= r; y++) a += t[Math.max(0, Math.min(bh - 1, y)) * bw + x];
                for (let y = 0; y < bh; y++) { o[y * bw + x] = a / (2 * r + 1); a += t[Math.min(bh - 1, y + r + 1) * bw + x] - t[Math.max(0, y - r) * bw + x]; } }
            return o;
        }
        /** RGBA 사진의 색 세 칸 상자 평균 → Float32 (N*3) */
        function boxBlur3(D, bw, bh, r) {
            const N = bw * bh, out = new Float32Array(N * 3), ch = new Float32Array(N);
            for (let c = 0; c < 3; c++) {
                for (let i = 0; i < N; i++) ch[i] = D[i * 4 + c];
                const b2 = boxBlur1(ch, bw, bh, r);
                for (let i = 0; i < N; i++) out[i * 3 + c] = b2[i];
            }
            return out;
        }
        /** 덮지 않은 피부의 잔결 세기 (부드러운 밝기와의 차이 표준편차) — 메운 자리에 같은 세기의 결을 다시 얹는다 */
        function skinGrain(D, Dl, A, N) {
            let ss = 0, n = 0;
            for (let i = 0; i < N; i += 2) {
                if (A[i] > 0.001) continue;
                const d = (0.299 * D[i * 4] + 0.587 * D[i * 4 + 1] + 0.114 * D[i * 4 + 2]) - (0.299 * Dl[i * 3] + 0.587 * Dl[i * 3 + 1] + 0.114 * Dl[i * 3 + 2]);
                ss += d * d; n++;
            }
            return n ? Math.min(7, Math.sqrt(ss / n)) : 2;
        }
        function grainNoise(seed0) {
            let seed = seed0 || 98765;
            return function () { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; };
        }
        /** 밀고-당기기 채움: A 가 thr 보다 작은(덮지 않는) 픽셀만 재료로 안쪽을 채운 색 (N*4) */
        function pushPullFill(D, A, bw, bh, thr) {
            const N = bw * bh, lv = [];
            let cw = bw, ch = bh;
            const C0 = new Float32Array(N * 4);
            for (let i = 0; i < N; i++) {
                const k = A[i] > thr ? 0 : 1;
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
            { const T = lv[lv.length - 1];
              for (let i = 0; i < T.w * T.h; i++) { const wt = T.c[i * 4 + 3]; if (wt > 0) for (let k = 0; k < 3; k++) T.c[i * 4 + k] /= wt; T.c[i * 4 + 3] = 1; } }
            for (let L = lv.length - 2; L >= 0; L--) {
                const F = lv[L], U = lv[L + 1];
                for (let y = 0; y < F.h; y++) for (let x = 0; x < F.w; x++) {
                    const i = (y * F.w + x) * 4, wt = F.c[i + 3];
                    const own = wt > 0 ? 1 / wt : 0, t = Math.min(1, wt);
                    const ux = Math.max(0, Math.min(U.w - 1, (x + 0.5) / 2 - 0.5)), uy = Math.max(0, Math.min(U.h - 1, (y + 0.5) / 2 - 0.5));
                    const xa = Math.floor(ux), ya = Math.floor(uy), xb = Math.min(U.w - 1, xa + 1), yb = Math.min(U.h - 1, ya + 1);
                    const fx = ux - xa, fy = uy - ya;
                    const o00 = (ya * U.w + xa) * 4, o10 = (ya * U.w + xb) * 4, o01 = (yb * U.w + xa) * 4, o11 = (yb * U.w + xb) * 4;
                    for (let k = 0; k < 3; k++) {
                        const upv = (U.c[o00 + k] * (1 - fx) + U.c[o10 + k] * fx) * (1 - fy) + (U.c[o01 + k] * (1 - fx) + U.c[o11 + k] * fx) * fy;
                        F.c[i + k] = F.c[i + k] * own * t + upv * (1 - t);
                    }
                    F.c[i + 3] = 1;
                }
            }
            return lv[0].c;
        }

        /* ── 🩹 입술 경계 지우기 붓 (2026-10-30 원장님) ──────────────────
         * 기존 입술 진하기를 낮춰도 남는 입술선 · 그늘을 손가락으로 문질러 피부로 메운다.
         * [x, y, r] 는 사진 픽셀 자리. 사진 층(photoLayer)에서만 고치고 '시술 전' 은 그대로. */
        let lipHealMarks = [];
        let lipHealMode = false, lipHealSize = 3, isLipHealing = false, lipHealCursor = null;
        const LIP_HEAL_R = [0, 0.025, 0.04, 0.06, 0.09, 0.13];     // 원래 입술 폭 대비
        function lipWidthPx() {
            const pts = (upperRawPts || []).concat(lowerRawPts || []);
            if (pts.length < 2) return canvas.width * 0.25;
            let a = Infinity, b = -Infinity;
            pts.forEach(function (q) { if (q[0] < a) a = q[0]; if (q[0] > b) b = q[0]; });
            return Math.max(40, b - a);
        }
        function lipHealAt(pos) {
            const r = (LIP_HEAL_R[lipHealSize] || 0.06) * lipWidthPx();
            const last = lipHealMarks[lipHealMarks.length - 1];
            if (!last || Math.hypot(last[0] - pos.x, last[1] - pos.y) > r / 3) {
                lipHealMarks.push([Math.round(pos.x * 10) / 10, Math.round(pos.y * 10) / 10, Math.round(r * 10) / 10]);
            }
            lipHealCursor = { x: pos.x, y: pos.y, r: r };
            requestRender();
        }
        /** 붓 자국을 사진 층 g(사진 좌표) 위에서 피부로 메운다 */
        function applyLipHeal(g, W, H, marks) {
            let x0 = W, y0 = H, x1 = 0, y1 = 0;
            marks.forEach(function (m) { x0 = Math.min(x0, m[0] - m[2]); y0 = Math.min(y0, m[1] - m[2]); x1 = Math.max(x1, m[0] + m[2]); y1 = Math.max(y1, m[1] + m[2]); });
            const mg = 14;
            x0 = Math.max(0, Math.floor(x0 - mg)); y0 = Math.max(0, Math.floor(y0 - mg));
            x1 = Math.min(W, Math.ceil(x1 + mg)); y1 = Math.min(H, Math.ceil(y1 + mg));
            const bw = x1 - x0, bh = y1 - y0;
            if (bw < 2 || bh < 2) return;
            const im = g.getImageData(x0, y0, bw, bh), D = im.data, N = bw * bh;
            const A = new Float32Array(N);
            let rs = 0;
            marks.forEach(function (m) {
                rs += m[2];
                const cx = m[0] - x0, cy = m[1] - y0, r = m[2];
                for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(bh - 1, Math.ceil(cy + r)); y++)
                    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(bw - 1, Math.ceil(cx + r)); x++) {
                        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
                        if (d >= r) continue;
                        const a = d < r * 0.6 ? 1 : (r - d) / (r * 0.4);
                        if (a > A[y * bw + x]) A[y * bw + x] = a;
                    }
            });
            const Fc = pushPullFill(D, A, bw, bh, 0.001);
            const Dl = boxBlur3(D, bw, bh, Math.max(2, Math.round(rs / marks.length * 0.35)));
            const gr = skinGrain(D, Dl, A, N), rnd = grainNoise(x0 * 7 + y0);
            for (let i = 0; i < N; i++) {
                const a = A[i];
                if (a <= 0) continue;
                const nz = gr * rnd() * 1.4;
                const lD = 0.299 * D[i * 4] + 0.587 * D[i * 4 + 1] + 0.114 * D[i * 4 + 2];
                const lL = 0.299 * Dl[i * 3] + 0.587 * Dl[i * 3 + 1] + 0.114 * Dl[i * 3 + 2];
                const det = Math.max(0.85, Math.min(1.15, lD / Math.max(1, lL)));
                for (let c = 0; c < 3; c++) {
                    const v = Fc[i * 4 + c] * (1 + (det - 1) * 0.35) + nz;
                    D[i * 4 + c] = Math.max(0, Math.min(255, D[i * 4 + c] * (1 - a) + v * a));
                }
            }
            g.putImageData(im, x0, y0);
        }
        /** 사진 층: 사진 + 부풀린 조각 + 기존 입술 진하기 + 경계 지우기 (사진 좌표, 값이 그대로면 다시 만들지 않는다) */
        let photoLayerCache = { key: '', canvas: null };
        function photoLayer(w, h, src, patch, curves) {
            let piece = null;
            if (natLip < 100) { try { piece = natLipPiece(w, h, curves, patch, src); } catch (e) { piece = null; } }
            const lm = lipHealMarks[lipHealMarks.length - 1];
            const key = [w, h, src && (src.src || '').length, patch ? warpCache.key : '', natLip, piece ? natLipCache.key : '',
                         lipHealMarks.length, lm ? lm.join(',') : ''].join('|');
            if (photoLayerCache.key === key && photoLayerCache.canvas) return photoLayerCache.canvas;
            const c = photoLayerCache.canvas || document.createElement('canvas');
            if (c.width !== w) c.width = w;
            if (c.height !== h) c.height = h;
            const g = c.getContext('2d', { willReadFrequently: true });
            g.clearRect(0, 0, w, h);
            if (src) g.drawImage(src, 0, 0, w, h);
            if (patch && patch.canvas) g.drawImage(patch.canvas, patch.x, patch.y);
            if (piece) { g.globalAlpha = 1 - natLip / 100; g.drawImage(piece.canvas, piece.x, piece.y); g.globalAlpha = 1; }
            if (lipHealMarks.length) { try { applyLipHeal(g, w, h, lipHealMarks); } catch (e) { console.warn('입술 경계 지우기 실패', e); } }
            photoLayerCache = { key: key, canvas: c };
            return c;
        }

        let natLipCache = { key: '', piece: null };
        function natLipPiece(w, h, curves, patch, src) {
            const up = curves.closedUpperLoop || [], lo = curves.closedLowerLoop || [];
            const outer = (upperRawPts || []).concat((lowerRawPts || []).slice().reverse());
            const all = outer.concat(up, lo);
            if (all.length < 6) return null;
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            all.forEach(function (q) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; });
            const lw = Math.max(20, x1 - x0), pad = Math.round(lw * 0.18);
            x0 = Math.max(0, Math.floor(x0 - pad)); y0 = Math.max(0, Math.floor(y0 - pad));
            x1 = Math.min(w, Math.ceil(x1 + pad)); y1 = Math.min(h, Math.ceil(y1 + pad));
            const bw = x1 - x0, bh = y1 - y0;
            if (bw < 8 || bh < 8) return null;
            const sig = (pts) => pts.length ? [pts[0], pts[pts.length >> 1], pts[pts.length - 1]].map(q => Math.round(q[0]) + ',' + Math.round(q[1])).join(';') : '';
            const key = [x0, y0, bw, bh, sig(up), sig(lo), patch ? warpCache.key : '', src && (src.src || '').length].join('|');
            if (natLipCache.key === key) return natLipCache.piece;

            // 1) 바탕: 지금 그리는 사진(+부풀린 조각) 그대로
            const pc = document.createElement('canvas'); pc.width = bw; pc.height = bh;
            const px = pc.getContext('2d', { willReadFrequently: true });
            px.translate(-x0, -y0);
            if (src) px.drawImage(src, 0, 0, w, h);
            if (patch && patch.canvas) px.drawImage(patch.canvas, patch.x, patch.y);
            px.setTransform(1, 0, 0, 1, 0, 0);
            const im = px.getImageData(0, 0, bw, bh), D = im.data, N = bw * bh;

            // 2) 덮을 자리 (원래 입술 ∪ 디자인 입술, 테두리 조금 넓혀서) — 안쪽 입술선은 뺀다
            const mc = document.createElement('canvas'); mc.width = bw; mc.height = bh;
            const mx = mc.getContext('2d', { willReadFrequently: true });
            mx.translate(-x0, -y0);
            mx.fillStyle = '#fff'; mx.strokeStyle = '#fff'; mx.lineJoin = 'round';
            mx.lineWidth = Math.max(3, lw * 0.07);
            [outer, up, lo].forEach(function (poly) {
                if (poly.length < 3) return;
                mx.beginPath(); mx.moveTo(poly[0][0], poly[0][1]);
                for (let i = 1; i < poly.length; i++) mx.lineTo(poly[i][0], poly[i][1]);
                mx.closePath(); mx.fill(); mx.stroke();
            });
            const ui = upperInnerRawPts || [], li = lowerInnerRawPts || [];
            if (ui.length > 2 && li.length > 2) {
                mx.globalCompositeOperation = 'destination-out';
                const inner = ui.concat(li.slice().reverse());
                mx.beginPath(); mx.moveTo(inner[0][0], inner[0][1]);
                for (let i = 1; i < inner.length; i++) mx.lineTo(inner[i][0], inner[i][1]);
                mx.closePath(); mx.fill();
                mx.globalCompositeOperation = 'source-over';
            }
            const md = mx.getImageData(0, 0, bw, bh).data;
            // 가장자리를 부드럽게 (상자 평균 두 번)
            let A = new Float32Array(N);
            for (let i = 0; i < N; i++) A[i] = md[i * 4 + 3] / 255;
            const fr = Math.max(1, Math.round(lw * 0.02));
            A = boxBlur1(boxBlur1(A, bw, bh, fr), bw, bh, fr);

            // 3) 바깥 피부에서 안쪽으로 채운다 (밀고-당기기)
            const Fc = pushPullFill(D, A, bw, bh, 0.02);
            // 4) 덮는 판 안쪽 깊이 (가장자리 0 → 안쪽 1). 경계 근처는 결을 남기지 않고 완전히 피부로 —
            //    남겨 두면 원래 입술선 · 그늘이 '결' 로 남아 경계가 비쳤다 (2026-10-30 원장님 사진).
            const er = Math.max(2, Math.round(lw * 0.045));
            const deep = boxBlur1(boxBlur1(A, bw, bh, er), bw, bh, er);
            const Dl = boxBlur3(D, bw, bh, Math.max(2, Math.round((y1 - y0) * 0.08)));
            const out = px.createImageData(bw, bh), O = out.data;
            // 메운 자리가 매끈해 보이지 않게 둘레 피부와 같은 세기의 고운 결을 얹는다
            const gr = skinGrain(D, Dl, A, N), rnd = grainNoise(x0 * 7 + y0);
            for (let i = 0; i < N; i++) {
                const a = A[i];
                if (a <= 0.002) continue;
                const nz = gr * rnd() * 1.6;
                // 입술 주름은 밝기 비율로만 조금 남긴다 (반짝이는 광택 · 진한 선은 눌러서)
                const lD = 0.299 * D[i * 4] + 0.587 * D[i * 4 + 1] + 0.114 * D[i * 4 + 2];
                const lL = 0.299 * Dl[i * 3] + 0.587 * Dl[i * 3 + 1] + 0.114 * Dl[i * 3 + 2];
                const det = Math.max(0.9, Math.min(1.08, lD / Math.max(1, lL)));   // 광택(밝은 쪽)은 더 눌러 둔다
                const inner = Math.max(0, Math.min(1, (deep[i] - 0.8) / 0.2));
                const k = 0.35 * inner;
                for (let c = 0; c < 3; c++) O[i * 4 + c] = Math.max(0, Math.min(255, Fc[i * 4 + c] * (1 + (det - 1) * k) + nz * (1 - k)));
                O[i * 4 + 3] = Math.round(Math.min(1, a) * 255);
            }
            px.putImageData(out, 0, 0);
            natLipCache = { key: key, piece: { canvas: pc, x: x0, y: y0 } };
            return natLipCache.piece;
        }

        function renderCanvas() {
            const w = canvas.width || CFG.img_w;
            const h = canvas.height || CFG.img_h;
            ctx.clearRect(0, 0, w, h);

            const zoomF = curImgZoom / 100.0;

            /** @param useOrig 맨얼굴을 그린다 ('시술 전' 과 비교의 왼쪽) */
            function drawPhoto(targetCtx, patch, useOrig, curvesForFade) {
                try {
                    const src = useOrig
                        ? (origImg.complete && origImg.naturalWidth > 0 ? origImg : bgImg)
                        : (captureBg || bgImg);
                    // 기존 입술 진하기 · 경계 지우기가 걸려 있으면 사진 층 한 장으로 (사진 좌표에서 미리 고쳐 둔 것)
                    if (!useOrig && curvesForFade && (natLip < 100 || lipHealMarks.length) && src && (src.complete || src.naturalWidth > 0)) {
                        targetCtx.drawImage(photoLayer(w, h, src, patch, curvesForFade), 0, 0, w, h);
                        return;
                    }
                    if (src && (src.complete || src.naturalWidth > 0)) {
                        targetCtx.drawImage(src, 0, 0, w, h);
                    }
                    // 입 주변만 부풀린 조각을 덮는다. 나머지는 원본 그대로다.
                    if (patch && patch.canvas) {
                        targetCtx.drawImage(patch.canvas, patch.x, patch.y);
                    }
                } catch(e) {
                    console.warn("drawPhoto error:", e);
                }
            }

            if (viewMode === 'before') {
                ctx.save();
                ctx.translate(w / 2.0 + curImgPanX, h / 2.0 + curImgPanY);
                ctx.scale(zoomF, zoomF);
                ctx.translate(-w / 2.0, -h / 2.0);
                drawPhoto(ctx, null, true);       // 시술 전 = 맨얼굴
                const nInfoB = showNeutral ? drawNeutralLayer(ctx, w, h) : null;
                ctx.restore();
                if (showNeutral) drawNeutralLegend(ctx, w, h, nInfoB);
                return;
            }

            const { canvas: afterCanvas, ctx: aCtx } = getBufferCanvas('after', w, h);

            aCtx.save();
            aCtx.translate(w / 2.0 + curImgPanX, h / 2.0 + curImgPanY);
            aCtx.scale(zoomF, zoomF);
            aCtx.translate(-w / 2.0, -h / 2.0);

            // 곡선을 먼저 구한다. 사진을 얼마나 부풀릴지가 곡선의 변위에서 나온다.
            const curves = getTransformedCurves();
            drawPhoto(aCtx, getWarpPatch(w, h, curves), false, curves);
            const {
                closedUpperLoop, closedLowerLoop
            } = curves;

            const upperBbox = getBoxForPoly(closedUpperLoop, 10);
            const lowerBbox = getBoxForPoly(closedLowerLoop, 10);
            const totalBbox = getBoxForPoly((closedUpperLoop || []).concat(closedLowerLoop || []), 14);

            // 1. 윗입술 & 아랫입술 틴트 채움 및 지능적 탕후루 유리알 광택 렌더링
            // 색 입히기가 터져도 사진과 시술선은 계속 그린다.
            // 어떤 기기에서 입술색만 안 올라온 적이 있는데, 그때 무엇이
            // 터졌는지 알 길이 없었다. 이제는 남긴다.
            let nInfo = null;
            if (showNeutral && fillTint) {
                // 중화 부위 + 색소 중첩: 형광 대신 실제 중첩 결과를 (안내판은 그대로)
                try { renderTintSimulation(aCtx, w, h, curves); } catch (e) { console.warn("입술 색 입히기 실패", e); }
                const m0 = buildNeutralMap(w, h); nInfo = m0 ? m0.info : null;
            } else if (showNeutral) {
                drawPhoto(aCtx, null, true);              // 중화 부위는 맨얼굴(원래 입술) 위에
                nInfo = drawNeutralLayer(aCtx, w, h);
            } else try {
                renderTintSimulation(aCtx, w, h, curves);
            } catch (e) {
                console.warn("입술 색 입히기 실패", e);
                if (window.__blReport) {
                    window.__blReport("입술", "색 입히기 실패: " + ((e && e.message) || e));
                }
            }

            // 2. 🟡 시술 디자인선 (윗입술 + 아랫입술 개별 골드 선)
            if (showDesignLine && !showNeutral) {
                aCtx.save();
                aCtx.strokeStyle = designLineColor;
                aCtx.lineWidth = lineWidth;
                aCtx.lineJoin = 'round';
                aCtx.lineCap = 'round';
                aCtx.shadowColor = 'rgba(0, 0, 0, 0.6)';
                aCtx.shadowBlur = 4;

                // 윗입술 외곽 및 내측선
                if (closedUpperLoop && closedUpperLoop.length > 2) {
                    aCtx.beginPath();
                    aCtx.moveTo(closedUpperLoop[0][0], closedUpperLoop[0][1]);
                    for (let i = 1; i < closedUpperLoop.length; i++) aCtx.lineTo(closedUpperLoop[i][0], closedUpperLoop[i][1]);
                    aCtx.closePath();
                    aCtx.stroke();
                }

                // 아랫입술 외곽 및 내측선
                if (closedLowerLoop && closedLowerLoop.length > 2) {
                    aCtx.beginPath();
                    aCtx.moveTo(closedLowerLoop[0][0], closedLowerLoop[0][1]);
                    for (let i = 1; i < closedLowerLoop.length; i++) aCtx.lineTo(closedLowerLoop[i][0], closedLowerLoop[i][1]);
                    aCtx.closePath();
                    aCtx.stroke();
                }
                aCtx.restore();
            }

            // 3. 🔲 드래그 앤 드롭 안내 박스
            const targetLip = isDraggingLip ? activeDragMode : (hoveredLip || selectedLip);
            let curBox = null;
            let curLabel = "";
            let curStroke = "rgba(201, 154, 114, 0.9)";

            if (targetLip === 'upper') {
                curBox = upperBbox;
                curLabel = "윗입술 이동 (드래그)";
                curStroke = "#C99A72";
            } else if (targetLip === 'lower') {
                curBox = lowerBbox;
                curLabel = "아랫입술 이동 (드래그)";
                curStroke = "#C99A72";
            } else if (targetLip === 'both') {
                curBox = totalBbox;
                curLabel = "전체 입술 함께 이동";
                curStroke = "#C99A72";
            }

            if (curBox && (hoveredLip || isDraggingLip || selectedLip)) {
                aCtx.save();
                aCtx.strokeStyle = curStroke;
                aCtx.lineWidth = 3;
                aCtx.setLineDash([8, 6]);
                aCtx.strokeRect(curBox.x, curBox.y, curBox.w, curBox.h);

                const badgeW = 284;
                const badgeH = 42;
                const badgeX = Math.round(curBox.x + curBox.w / 2 - (badgeW / 2));
                const badgeY = Math.round(curBox.y - badgeH - 8);

                aCtx.fillStyle = "rgba(20, 16, 13, 0.95)";
                aCtx.fillRect(badgeX, badgeY, badgeW, badgeH);
                aCtx.strokeStyle = "#D4AF37";
                aCtx.lineWidth = 2;
                aCtx.setLineDash([]);
                aCtx.strokeRect(badgeX, badgeY, badgeW, badgeH);

                aCtx.fillStyle = "#FFE066";
                aCtx.font = "bold 22px 'Pretendard', sans-serif";
                aCtx.textAlign = "center";
                aCtx.textBaseline = "middle";
                aCtx.fillText(curLabel, badgeX + badgeW / 2, badgeY + (badgeH / 2));
                aCtx.restore();
            }

            aCtx.restore();
            if (showNeutral) drawNeutralLegend(aCtx, w, h, nInfo);

            // 4. 뷰 모드 합성 (After vs Split)
            if (viewMode === 'after') {
                ctx.drawImage(afterCanvas, 0, 0);
                drawLipHealCursor();
            } else if (viewMode === 'split' || viewMode === 'ab') {
                const splitX = Math.round(w * splitRatio);
                
                // 좌측: Before
                ctx.save();
                ctx.beginPath();
                ctx.rect(0, 0, splitX, h);
                ctx.clip();
                ctx.save();
                ctx.translate(w / 2.0 + curImgPanX, h / 2.0 + curImgPanY);
                ctx.scale(zoomF, zoomF);
                ctx.translate(-w / 2.0, -h / 2.0);
                if (viewMode === 'ab' && abSnapA) ctx.drawImage(abSnapA, 0, 0, w, h);   // A ↔ B: 왼쪽 = 고정한 A
                else drawPhoto(ctx, null, true);       // 비교 왼쪽 = 맨얼굴
                ctx.restore();
                ctx.restore();

                // 우측: After
                ctx.save();
                ctx.beginPath();
                ctx.rect(splitX, 0, w - splitX, h);
                ctx.clip();
                ctx.drawImage(afterCanvas, 0, 0);
                ctx.restore();

                // 중앙 구분선
                ctx.save();
                ctx.beginPath();
                ctx.moveTo(splitX, 0);
                ctx.lineTo(splitX, h);
                // 굵기·손잡이 크기는 '화면에서 보이는 크기' 로 정한다. 캔버스는 사진 원래 해상도라
                // 캔버스 픽셀로 정하면 화면에서 두세 배 두껍게 보였다 (2026-10-07 원장님: 너무 두껍다).
                const px = canvasPxPerCss();
                ctx.strokeStyle = '#D4AF37';
                ctx.lineWidth = 1.5 * px;
                ctx.shadowColor = 'rgba(0,0,0,0.7)';
                ctx.shadowBlur = 4 * px;
                ctx.stroke();

                // 🌟 스플릿 바 원형 핸들 (radius = 38px)
                // 눈썹 비교와 같이 '보이는 사진' 의 아래쪽 20% 자리에 둔다.
                // 가운데에 두면 입술을 가려 설명할 때 거슬렸다 (2026-10-07).
                const hy = splitHandleY(h);
                ctx.beginPath();
                ctx.arc(splitX, hy, 13 * px, 0, Math.PI * 2);   // 지름 26px
                ctx.fillStyle = '#D4AF37';
                ctx.fill();
                ctx.strokeStyle = '#111111';
                ctx.lineWidth = 1.5 * px;
                ctx.stroke();

                // 화살표는 글자(↔) 대신 선으로 그린다 — 글자는 기기 글꼴마다 가운데가 틀어진다
                ctx.shadowBlur = 0;
                ctx.strokeStyle = '#111111';
                ctx.lineWidth = 1.8 * px;
                ctx.lineCap = 'round';
                ctx.lineJoin = 'round';
                const a = 6.5 * px, k = 3.5 * px;
                ctx.beginPath();
                ctx.moveTo(splitX - a, hy); ctx.lineTo(splitX + a, hy);
                ctx.moveTo(splitX - a + k, hy - k); ctx.lineTo(splitX - a, hy); ctx.lineTo(splitX - a + k, hy + k);
                ctx.moveTo(splitX + a - k, hy - k); ctx.lineTo(splitX + a, hy); ctx.lineTo(splitX + a - k, hy + k);
                ctx.stroke();
                ctx.restore();
            }
        }

        /** 문지르는 동안 붓 크기 동그라미 (사진 좌표 → 화면) */
        function drawLipHealCursor() {
            if (!isLipHealing || !lipHealCursor) return;
            const z = curImgZoom / 100, w = canvas.width, h = canvas.height;
            const sx = (lipHealCursor.x - w / 2) * z + w / 2 + curImgPanX, sy = (lipHealCursor.y - h / 2) * z + h / 2 + curImgPanY;
            const px = canvasPxPerCss();
            ctx.save();
            ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 1.5 * px; ctx.setLineDash([4 * px, 3 * px]);
            ctx.beginPath(); ctx.arc(sx, sy, lipHealCursor.r * z, 0, Math.PI * 2); ctx.stroke();
            ctx.restore();
        }
        function updateLipHealUi() {
            document.querySelectorAll('.btn-lip-heal').forEach(function (b) {
                b.classList.toggle('is-on', lipHealMode);
                b.textContent = lipHealMode ? '🩹 경계 지우기 켜짐 (누르면 끄기)' : '🩹 입술 경계 지우기';
            });
            const c = document.getElementById('btnLipHealClear');
            if (c) c.disabled = !lipHealMarks.length;
            canvas.classList.toggle('erase-on', lipHealMode);
        }

        /** 화면 1px 이 캔버스 몇 px 인지 (캔버스는 사진 해상도, 화면엔 줄여 보인다) */
        function canvasPxPerCss() {
            try {
                const w = canvas.getBoundingClientRect().width;
                if (w > 0) return canvas.width / w;
            } catch (e) {}
            return 1;
        }

        /** 비교 손잡이 높이 (캔버스 좌표). 사진이 화면보다 길어 아래가 시트에 가리면
         *  보이는 부분만 놓고 그 아래쪽 20% 에 둔다. */
        function splitHandleY(h) {
            try {
                const cr = canvas.getBoundingClientRect();
                const stage = canvas.closest('.mui-stage');
                if (stage && cr.height > 0) {
                    const sr = stage.getBoundingClientRect();
                    const pad = parseFloat(getComputedStyle(stage).paddingBottom) || 0;
                    const top = Math.max(cr.top, sr.top);
                    const bot = Math.min(cr.bottom, sr.bottom - pad);
                    if (bot > top) return ((top + (bot - top) * 0.8) - cr.top) / cr.height * h;
                }
            } catch (e) {}
            return h * 0.8;
        }
        // 시트를 여닫거나 화면을 돌리면 보이는 높이가 바뀐다 — 비교 중이면 손잡이를 다시 그린다
        (function () {
            const again = () => { if (viewMode === 'split' || viewMode === 'ab') requestRender(); };
            window.addEventListener('resize', again);
            if (typeof ResizeObserver === 'function') {
                setTimeout(() => {
                    const stage = canvas.closest('.mui-stage');
                    if (stage) new ResizeObserver(again).observe(stage);
                    const sheet = document.querySelector('.mui-sheet');
                    if (sheet) new ResizeObserver(again).observe(sheet);
                }, 0);
            }
        })();

        function getCanvasRawPos(clientX, clientY) {
            const rect = canvas.getBoundingClientRect();
            return {
                x: (clientX - rect.left) * (canvas.width / (rect.width || 1)),
                y: (clientY - rect.top) * (canvas.height / (rect.height || 1))
            };
        }

        function getCanvasPos(clientX, clientY) {
            const raw = getCanvasRawPos(clientX, clientY);
            const zoomF = curImgZoom / 100.0;
            return {
                x: (raw.x - canvas.width / 2.0 - curImgPanX) / zoomF + canvas.width / 2.0,
                y: (raw.y - canvas.height / 2.0 - curImgPanY) / zoomF + canvas.height / 2.0
            };
        }

        // 🎯 점과 폴리곤 사이의 거리 계산
        function pointToPolyDistance(pt, poly) {
            if (!poly || poly.length === 0) return Infinity;
            if (isPointInPoly(pt, poly)) return 0;
            let minDist = Infinity;
            for (let i = 0; i < poly.length; i++) {
                const p = poly[i];
                const d = Math.hypot(p[0] - pt.x, p[1] - pt.y);
                if (d < minDist) minDist = d;
            }
            return minDist;
        }

        // 🎯 클릭/호버 위치에서 대상 입술(윗입술 vs 아랫입술) 자동 감지
        function getLipHitTarget(pos, closedUpperLoop, closedLowerLoop) {
            const inUpperPoly = isPointInPoly(pos, closedUpperLoop);
            const inLowerPoly = isPointInPoly(pos, closedLowerLoop);

            const upperBbox = getBoxForPoly(closedUpperLoop, 8);
            const lowerBbox = getBoxForPoly(closedLowerLoop, 8);

            if (inUpperPoly && !inLowerPoly) return 'upper';
            if (inLowerPoly && !inUpperPoly) return 'lower';

            if (inUpperPoly && inLowerPoly) {
                const upperMidY = upperBbox ? (upperBbox.y + upperBbox.h * 0.5) : 0;
                const lowerMidY = lowerBbox ? (lowerBbox.y + lowerBbox.h * 0.5) : 0;
                return Math.abs(pos.y - upperMidY) <= Math.abs(pos.y - lowerMidY) ? 'upper' : 'lower';
            }

            const distUpper = pointToPolyDistance(pos, closedUpperLoop);
            const distLower = pointToPolyDistance(pos, closedLowerLoop);

            if (distUpper <= 28 && distUpper < distLower) return 'upper';
            if (distLower <= 28 && distLower < distUpper) return 'lower';

            const inUpperBox = upperBbox && pos.x >= upperBbox.x && pos.x <= upperBbox.x + upperBbox.w && pos.y >= upperBbox.y && pos.y <= upperBbox.y + upperBbox.h;
            const inLowerBox = lowerBbox && pos.x >= lowerBbox.x && pos.x <= lowerBbox.x + lowerBbox.w && pos.y >= lowerBbox.y && pos.y <= lowerBbox.y + lowerBbox.h;

            if (inUpperBox && !inLowerBox) return 'upper';
            if (inLowerBox && !inUpperBox) return 'lower';

            if (upperBbox && lowerBbox) {
                const upperMidY = upperBbox.y + upperBbox.h * 0.5;
                const lowerMidY = lowerBbox.y + lowerBbox.h * 0.5;
                if (pos.y >= upperBbox.y - 12 && pos.y <= lowerBbox.y + lowerBbox.h + 12 &&
                    pos.x >= Math.min(upperBbox.x, lowerBbox.x) - 15 && pos.x <= Math.max(upperBbox.x + upperBbox.w, lowerBbox.x + lowerBbox.w) + 15) {
                    return Math.abs(pos.y - upperMidY) <= Math.abs(pos.y - lowerMidY) ? 'upper' : 'lower';
                }
            }

            return null;
        }

        // 🎯 캔버스 마우스 & 터치 드래그 앤 드롭 인터랙션
        function handleStart(clientX, clientY) {
            const raw = getCanvasRawPos(clientX, clientY);
            const pos = getCanvasPos(clientX, clientY);

            // 0. 중화 부위 안내판 끌기
            if (showNeutral && legendRect && raw.x >= legendRect.x && raw.x <= legendRect.x + legendRect.w && raw.y >= legendRect.y && raw.y <= legendRect.y + legendRect.h) {
                // 지금 그려진 자리에서부터 (화면 끝에 막혀 있던 만큼은 버린다)
                legendDrag = { sx: raw.x, sy: raw.y, ox: legendRect.x - legendRect.x0, oy: legendRect.y - legendRect.y0 };
                return;
            }

            // 1. 스플릿 바 드래그 (정확한 캔버스 화면 픽셀 기준)
            if ((viewMode === 'split' || viewMode === 'ab')) {
                const splitX = canvas.width * splitRatio;
                if (Math.abs(raw.x - splitX) <= 45) {
                    isDraggingSplit = true;
                    return;
                }
            }

            if (lipHealMode) {
                pushUndo();
                isLipHealing = true;
                lipHealAt(pos);
                return;
            }

            const { closedUpperLoop, closedLowerLoop } = getTransformedCurves();

            // 2. ✨ 화면에서 클릭한 입술 객체 감지
            let detected = getLipHitTarget(pos, closedUpperLoop, closedLowerLoop);

            if (window.__posLock === true) {
                isDraggingLip = false;
                lockPan = { sx: clientX, sy: clientY, px: curImgPanX, py: curImgPanY };
                if (detected && typeof window.__posLockNudge === 'function') { try { window.__posLockNudge(); } catch (err) { /* 없어도 된다 */ } }
                return;
            }

            if (detected) {
                let target = detected;
                if (moveTarget === 'upper') target = 'upper';
                else if (moveTarget === 'lower') target = 'lower';
                else if (moveTarget === 'both') target = 'both';

                isDraggingLip = true;
                selectedLip = target;
                hoveredLip = target;
                activeDragMode = target;
                startDragX = pos.x;
                startDragY = pos.y;
                startGlobalX = globalOffsetX;
                startGlobalY = globalOffsetY;
                startUpperX = upperOffsetX;
                startUpperY = upperOffsetY;
                startLowerX = lowerOffsetX;
                startLowerY = lowerOffsetY;
                canvas.style.cursor = 'move';
                requestRender();
                return;
            } else {
                // 3. 🌟 입술 외 다른 부분(배경, 볼, 이마 등) 클릭 시: 이동 경계선 즉시 해제 및 사라짐
                isDraggingLip = false;
                selectedLip = null;
                hoveredLip = null;
                activeDragMode = null;
                canvas.style.cursor = ((viewMode === 'split' || viewMode === 'ab') && Math.abs(raw.x - canvas.width * splitRatio) <= 45) ? 'ew-resize' : 'default';
                requestRender();
                return;
            }
        }

        function handleMove(clientX, clientY) {
            const raw = getCanvasRawPos(clientX, clientY);
            const pos = getCanvasPos(clientX, clientY);

            if (isLipHealing) { lipHealAt(pos); return; }
            if (lockPan) {
                const rect = canvas.getBoundingClientRect();
                const k = rect.width ? canvas.width / rect.width : 1;
                const z = curImgZoom / 100;
                const limX = Math.max(400, Math.round(canvas.width * (z - 1) / 2));
                const limY = Math.max(400, Math.round(canvas.height * (z - 1) / 2));
                curImgPanX = Math.min(limX, Math.max(-limX, Math.round(lockPan.px + (clientX - lockPan.sx) * k)));
                curImgPanY = Math.min(limY, Math.max(-limY, Math.round(lockPan.py + (clientY - lockPan.sy) * k)));
                requestRender();
                return;
            }
            if (legendDrag) {
                legendOff = { x: legendDrag.ox + raw.x - legendDrag.sx, y: legendDrag.oy + raw.y - legendDrag.sy };
                requestRender();
                return;
            }
            // 1. 스플릿 바 드래그 (정확한 캔버스 화면 픽셀 기준)
            if (isDraggingSplit) {
                splitRatio = Math.max(0.02, Math.min(0.98, raw.x / canvas.width));
                requestRender();
                return;
            }

            // 2. 전체 / 윗입술 / 아랫입술 드래그 앤 드롭 이동
            if (isDraggingLip) {
                const deltaX = pos.x - startDragX;
                const deltaY = pos.y - startDragY;

                if (activeDragMode === 'upper') {
                    upperOffsetX = Math.round(startUpperX + deltaX);
                    upperOffsetY = Math.round(startUpperY + deltaY);
                } else if (activeDragMode === 'lower') {
                    lowerOffsetX = Math.round(startLowerX + deltaX);
                    lowerOffsetY = Math.round(startLowerY + deltaY);
                } else if (activeDragMode === 'both') {
                    globalOffsetX = Math.round(startGlobalX + deltaX);
                    globalOffsetY = Math.round(startGlobalY + deltaY);
                }

                syncSliders();
                requestRender();
                return;
            }

            // 3. 호버 상태 감지
            const prevHovered = hoveredLip;
            const { closedUpperLoop, closedLowerLoop } = getTransformedCurves();

            let detected = getLipHitTarget(pos, closedUpperLoop, closedLowerLoop);
            if (detected) {
                let hit = detected;
                if (moveTarget === 'upper') hit = 'upper';
                else if (moveTarget === 'lower') hit = 'lower';
                else if (moveTarget === 'both') hit = 'both';
                hoveredLip = hit;
                canvas.style.cursor = 'move';
            } else {
                hoveredLip = null;
                if ((viewMode === 'split' || viewMode === 'ab') && Math.abs(raw.x - canvas.width * splitRatio) <= 45) {
                    canvas.style.cursor = 'ew-resize';
                } else {
                    canvas.style.cursor = 'default';
                }
            }

            if (prevHovered !== hoveredLip) {
                requestRender();
            }
        }

        function handleEnd() {
            legendDrag = null;
            lockPan = null;
            if (isLipHealing) { isLipHealing = false; lipHealCursor = null; updateLipHealUi(); }
            if (isDraggingLip) {
                pushUndo();
            }
            isDraggingSplit = false;
            isDraggingLip = false;
            isPanningPhoto = false;
            requestRender();
        }

        canvas.addEventListener('mouseleave', () => {
            if (!isDraggingLip) {
                hoveredLip = null;
                requestRender();
            }
        });

        // 🔍 PC 마우스 휠 스크롤 줌인 / 줌아웃 기능
        canvas.addEventListener('wheel', function(e) {
            e.preventDefault();
            const step = (e.deltaY < 0) ? 6 : -6;
            curImgZoom = Math.min(300, Math.max(50, Math.round(curImgZoom + step)));
            requestRender();
        }, { passive: false });

        // 📱 모바일/태블릿 멀티 터치 핀치 줌인 / 줌아웃
        let isPinching = false;
        let initialPinchDist = 0;
        let initialPinchZoom = 100;
        let initialPinchMidX = 0;
        let initialPinchMidY = 0;
        let initialPanX = 0;
        let initialPanY = 0;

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

        let isPanningPhoto = false;
        let startPanMouseX = 0;
        let startPanMouseY = 0;
        let startPanX = 0;
        let startPanY = 0;

        canvas.addEventListener('contextmenu', function(e) {
            e.preventDefault();
        });

        canvas.addEventListener('mousedown', function(e) {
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
                handleStart(e.clientX, e.clientY);
            }
        });

        window.addEventListener('mousemove', function(e) {
            if (isPanningPhoto) {
                const dx = e.clientX - startPanMouseX;
                const dy = e.clientY - startPanMouseY;
                curImgPanX = Math.min(400, Math.max(-400, Math.round(startPanX + dx)));
                curImgPanY = Math.min(400, Math.max(-400, Math.round(startPanY + dy)));
                requestRender();
                return;
            }
            handleMove(e.clientX, e.clientY);
        });

        window.addEventListener('mouseup', function(e) {
            if (isPanningPhoto) {
                isPanningPhoto = false;
                canvas.style.cursor = 'default';
            }
            handleEnd();
        });

        // 🔄 사진 확대·이동을 원래대로
        function resetPhotoView() {
            curImgZoom = 100;
            curImgPanX = 0;
            curImgPanY = 0;
            syncSliders();
            requestRender();
            showToast('🔍 사진을 원래 크기로 되돌렸습니다.');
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
                } else {
                    lastTap = now; lastX = t.clientX; lastY = t.clientY;
                }
            }, { passive: true });
        })();

        canvas.addEventListener('touchstart', e => {
            if (e.touches.length === 1) {
                isPinching = false;
                handleStart(e.touches[0].clientX, e.touches[0].clientY);
                e.preventDefault();
            } else if (e.touches.length === 2) {
                isDraggingLip = false;
                isDraggingSplit = false;
                lockPan = null;
                isPinching = true;
                initialPinchDist = getTouchDist(e.touches[0], e.touches[1]);
                initialPinchZoom = curImgZoom;
                const mid = getTouchMid(e.touches[0], e.touches[1]);
                initialPinchMidX = mid.x;
                initialPinchMidY = mid.y;
                initialPanX = curImgPanX;
                initialPanY = curImgPanY;
                e.preventDefault();
            }
        }, {passive: false});

        window.addEventListener('touchmove', e => {
            if (isPinching && e.touches.length === 2) {
                if (e.cancelable) e.preventDefault();
                const currentDist = getTouchDist(e.touches[0], e.touches[1]);
                if (initialPinchDist > 0) {
                    const factor = currentDist / initialPinchDist;
                    curImgZoom = Math.min(300, Math.max(50, Math.round(initialPinchZoom * factor)));

                    const mid = getTouchMid(e.touches[0], e.touches[1]);
                    const deltaX = mid.x - initialPinchMidX;
                    const deltaY = mid.y - initialPinchMidY;
                    curImgPanX = Math.min(200, Math.max(-200, Math.round(initialPanX + deltaX)));
                    curImgPanY = Math.min(200, Math.max(-200, Math.round(initialPanY + deltaY)));

                    requestRender();
                }
            } else if ((isDraggingLip || isDraggingSplit || legendDrag || lockPan) && e.touches.length === 1) {
                handleMove(e.touches[0].clientX, e.touches[0].clientY);
                e.preventDefault();
            }
        }, {passive: false});

        window.addEventListener('touchend', e => {
            if (e.touches.length === 0) {
                isPinching = false;
                handleEnd();
            } else if (e.touches.length === 1) {
                isPinching = false;
                handleStart(e.touches[0].clientX, e.touches[0].clientY);
            }
        });

        // 👁️ 뷰 모드 버튼
        function setViewMode(mode) {
            viewMode = mode;
            if (window.__blViewChanged) { try { window.__blViewChanged(mode); } catch (e) {} }
            document.getElementById('btnViewBefore').classList.toggle('active', mode === 'before');
            document.getElementById('btnViewAfter').classList.toggle('active', mode === 'after');
            document.getElementById('btnViewSplit').classList.toggle('active', mode === 'split');
            requestRender();
        }
        document.getElementById('btnViewBefore').addEventListener('click', () => setViewMode('before'));
        document.getElementById('btnViewAfter').addEventListener('click', () => setViewMode('after'));
        document.getElementById('btnViewSplit').addEventListener('click', () => setViewMode('split'));
        window.__blSetView = setViewMode;
        window.__blSetA = function (c) { abSnapA = c; requestRender(); };
        /** 기법 A ↔ B 비교용: 지금 입술을 확대 · 이동 · 선택 상자 없이 그린 사본 */
        window.__blSnap = function () {
            const pz = curImgZoom, px = curImgPanX, py = curImgPanY, pv = viewMode,
                  ph = hoveredLip, ps = selectedLip, pk = warpCache.key;
            try {
                curImgZoom = 100; curImgPanX = 0; curImgPanY = 0; viewMode = 'after';
                hoveredLip = null; selectedLip = null; warpCache.key = '';
                renderCanvas();
                const c = document.createElement('canvas');
                c.width = canvas.width; c.height = canvas.height;
                c.getContext('2d').drawImage(canvas, 0, 0);
                return c;
            } catch (e) {
                return null;
            } finally {
                curImgZoom = pz; curImgPanX = px; curImgPanY = py; viewMode = pv;
                hoveredLip = ph; selectedLip = ps; warpCache.key = '';
                renderCanvas();
            }
        };
        /** 지금 기법 이름 — 기법 · 색 */
        window.__blTech = function () {
            const t = document.querySelector('.tech-btn.active');
            const c = document.querySelector('.color-chip.active[data-color]');
            if (pigLayers.length) return pigLabel();
            return [t ? t.textContent.trim() : '', c ? c.textContent.trim() : ''].filter(Boolean).join(' · ') || '입술 디자인';
        };

        // ✨ 입술 가이드 재추출 & 원위치 리셋 버튼
        const btnExtract = document.getElementById('btnExtractLips');
        if (btnExtract) {
            btnExtract.addEventListener('click', function() {
                isExtracted = true;
                this.classList.add('extracted');
                this.innerHTML = '<span>🔄 입술 가이드 재추출 / 원위치</span>';
                const badge = document.getElementById('detectionBadge');
                if (badge) badge.style.display = 'flex';
                const tb = document.getElementById('contourToolbar');
                if (tb) tb.style.display = 'flex';
                const ab = document.getElementById('contourActionsBar');
                if (ab) ab.style.display = 'flex';
                
                // 🎯 전체 위치 및 조절 파라미터를 초기 원본 실측 위치로 완벽 원위치 리셋
                applyPreset('default');
                syncSliders();
                renderCanvas();
                showToast('🔄 입술 가이드가 고객 입술 본래 위치로 원위치되었습니다');
            });
        }

        function checkAutoExtract() {
            if (!isExtracted) {
                isExtracted = true;
                if (btnExtract) {
                    btnExtract.classList.add('extracted');
                    btnExtract.innerHTML = '<span>🔄 입술 가이드 재추출 / 원위치</span>';
                }
                document.getElementById('detectionBadge').style.display = 'flex';
                document.getElementById('contourToolbar').style.display = 'flex';
                document.getElementById('contourActionsBar').style.display = 'flex';
            }
        }

        // 🎯 이동 모드 버튼 핸들러
        function setMoveTarget(target) {
            moveTarget = target;
            document.querySelectorAll('.move-target-btn').forEach(b => {
                b.classList.toggle('active', b.getAttribute('data-target') === target);
            });
            syncSliders();
            renderCanvas();
            if (target === 'auto') showToast('✨ 자동 감지 모드 (화면에서 클릭한 입술 바로 이동)');
            else if (target === 'upper') showToast('💋 윗입술 단독 이동 모드');
            else if (target === 'lower') showToast('🌓 아랫입술 단독 이동 모드');
            else if (target === 'both') showToast('🔗 전체 입술 함께 이동 모드');
        }

        const btnMoveAuto = document.getElementById('btnMoveAuto');
        if (btnMoveAuto) btnMoveAuto.addEventListener('click', () => setMoveTarget('auto'));
        const btnMoveUpper = document.getElementById('btnMoveUpper');
        if (btnMoveUpper) btnMoveUpper.addEventListener('click', () => setMoveTarget('upper'));
        const btnMoveLower = document.getElementById('btnMoveLower');
        if (btnMoveLower) btnMoveLower.addEventListener('click', () => setMoveTarget('lower'));
        const btnMoveBoth = document.getElementById('btnMoveBoth');
        if (btnMoveBoth) btnMoveBoth.addEventListener('click', () => setMoveTarget('both'));

        // ⚡ 기본 실측 / 대칭 리셋 핸들러
        function applyPreset(type) {
            if (type === 'default') {
                globalOffsetX = 0; globalOffsetY = 0; globalWidth = 100;
                upperOffsetX = 0; upperOffsetY = 0; upperWidth = 100;
                lowerOffsetX = 0; lowerOffsetY = 0; lowerWidth = 100;

                upperTopOver = 0; upperTopPeakVol = 0; philtrumRound = 0; philtrumDepth = 0; philtrumWidth = 0; upperHeight = 100;
                upperBottomFullRound = 0; upperBottomY = 0; upperBottomCenterVol = 0; upperBottomRound = 0; upperBottomSideVol = 0;
                lowerTopY = 0; lowerTopCenterVol = 0; lowerTopRound = 0; lowerTopSideVol = 0;
                lowerBottomOver = 0; lowerBottomCenterVol = 0; lowerBottomRound = 0; lowerHeight = 100;
                upperLeftCornerY = 0; upperRightCornerY = 0; lowerLeftCornerY = 0; lowerRightCornerY = 0;
                cornerSharpL = 0; cornerSharpR = 0;
                cornerOverU = 0; cornerOverL = 0;
                upperLeftVolume = 0; upperRightVolume = 0; lowerLeftVolume = 0; lowerRightVolume = 0;
                blurVal = 3.5;
                showToast('🌿 기본 실측 위치 및 형태로 리셋되었습니다.');
            } else if (type === 'symmetry') {
                const avgUpperCorner = (upperLeftCornerY + upperRightCornerY) / 2;
                upperLeftCornerY = avgUpperCorner;
                upperRightCornerY = avgUpperCorner;
                const avgLowerCorner = (lowerLeftCornerY + lowerRightCornerY) / 2;
                lowerLeftCornerY = avgLowerCorner;
                lowerRightCornerY = avgLowerCorner;

                const avgUpperVol = (upperLeftVolume + upperRightVolume) / 2;
                upperLeftVolume = avgUpperVol;
                upperRightVolume = avgUpperVol;

                const avgLowerVol = (lowerLeftVolume + lowerRightVolume) / 2;
                lowerLeftVolume = avgLowerVol;
                lowerRightVolume = avgLowerVol;
                showToast('⚖️ 윗입술 & 아랫입술 입꼬리 및 좌우 볼륨 대칭이 맞춰졌습니다.');
            }
            syncSliders();
            checkAutoExtract();
            renderCanvas();
        }

        function syncSliders() {
            const currentSelected = (moveTarget === 'upper' || (moveTarget === 'auto' && activeDragMode === 'upper')) ? 'upper' :
                                    ((moveTarget === 'lower' || (moveTarget === 'auto' && activeDragMode === 'lower')) ? 'lower' :
                                    (moveTarget === 'both' ? 'both' : 'upper'));

            if (currentSelected === 'upper') {
                document.getElementById('lblMoveY').innerHTML = '📍 윗입술 상하 (Y) <span id="valMoveY">' + Math.round(upperOffsetY) + 'px</span>';
                document.getElementById('lblMoveX').innerHTML = '📍 윗입술 좌우 (X) <span id="valMoveX">' + Math.round(upperOffsetX) + 'px</span>';
                document.getElementById('rngMoveY').value = upperOffsetY;
                document.getElementById('rngMoveX').value = upperOffsetX;
            } else if (currentSelected === 'lower') {
                document.getElementById('lblMoveY').innerHTML = '📍 아랫입술 상하 (Y) <span id="valMoveY">' + Math.round(lowerOffsetY) + 'px</span>';
                document.getElementById('lblMoveX').innerHTML = '📍 아랫입술 좌우 (X) <span id="valMoveX">' + Math.round(lowerOffsetX) + 'px</span>';
                document.getElementById('rngMoveY').value = lowerOffsetY;
                document.getElementById('rngMoveX').value = lowerOffsetX;
            } else {
                document.getElementById('lblMoveY').innerHTML = '📍 전체 상하 (Y) <span id="valMoveY">' + Math.round(globalOffsetY) + 'px</span>';
                document.getElementById('lblMoveX').innerHTML = '📍 전체 좌우 (X) <span id="valMoveX">' + Math.round(globalOffsetX) + 'px</span>';
                document.getElementById('rngMoveY').value = globalOffsetY;
                document.getElementById('rngMoveX').value = globalOffsetX;
            }

            document.getElementById('rngGlobalWidth').value = globalWidth;
            document.getElementById('valGlobalWidth').textContent = Math.round(globalWidth) + '%';

            document.getElementById('rngUpperY').value = upperOffsetY;
            document.getElementById('valUpperY').textContent = fmtPx(upperOffsetY) + 'px';
            document.getElementById('rngUpperX').value = upperOffsetX;
            document.getElementById('valUpperX').textContent = fmtPx(upperOffsetX) + 'px';
            document.getElementById('rngUpperWidth').value = upperWidth;
            document.getElementById('valUpperWidth').textContent = Math.round(upperWidth) + '%';

            document.getElementById('rngLowerY').value = lowerOffsetY;
            document.getElementById('valLowerY').textContent = fmtPx(lowerOffsetY) + 'px';
            document.getElementById('rngLowerX').value = lowerOffsetX;
            document.getElementById('valLowerX').textContent = fmtPx(lowerOffsetX) + 'px';
            document.getElementById('rngLowerWidth').value = lowerWidth;
            document.getElementById('valLowerWidth').textContent = Math.round(lowerWidth) + '%';

            // 1. 윗입술 상부
            document.getElementById('rngUpperTopOver').value = upperTopOver;
            document.getElementById('valUpperTopOver').textContent = fmtPx(upperTopOver) + 'px';
            document.getElementById('rngCornerOverU').value = cornerOverU;
            document.getElementById('valCornerOverU').textContent = fmtPx(cornerOverU) + 'px';
            document.getElementById('rngCornerOverL').value = cornerOverL;
            document.getElementById('valCornerOverL').textContent = fmtPx(cornerOverL) + 'px';
            document.getElementById('rngUpperTopPeakVol').value = upperTopPeakVol;
            document.getElementById('valUpperTopPeakVol').textContent = fmtPx(upperTopPeakVol) + 'px';
            document.getElementById('rngPhiltrumRound').value = philtrumRound;
            document.getElementById('valPhiltrumRound').textContent = fmtPx(philtrumRound) + 'px';
            document.getElementById('rngPhiltrumDepth').value = philtrumDepth;
            document.getElementById('valPhiltrumDepth').textContent = fmtPx(philtrumDepth) + 'px';
            document.getElementById('rngPhiltrumWidth').value = philtrumWidth;
            document.getElementById('valPhiltrumWidth').textContent = fmtPx(philtrumWidth) + 'px';
            document.getElementById('rngUpperHeight').value = upperHeight;
            document.getElementById('valUpperHeight').textContent = Math.round(upperHeight) + '%';

            // 2. 윗입술 하부
            document.getElementById('rngUpperBottomFullRound').value = upperBottomFullRound;
            document.getElementById('valUpperBottomFullRound').textContent = fmtPx(upperBottomFullRound) + 'px';
            document.getElementById('rngUpperBottomY').value = upperBottomY;
            document.getElementById('valUpperBottomY').textContent = fmtPx(upperBottomY) + 'px';
            document.getElementById('rngUpperBottomCenterVol').value = upperBottomCenterVol;
            document.getElementById('valUpperBottomCenterVol').textContent = fmtPx(upperBottomCenterVol) + 'px';
            document.getElementById('rngUpperBottomRound').value = upperBottomRound;
            document.getElementById('valUpperBottomRound').textContent = fmtPx(upperBottomRound) + 'px';
            document.getElementById('rngUpperBottomSideVol').value = upperBottomSideVol;
            document.getElementById('valUpperBottomSideVol').textContent = fmtPx(upperBottomSideVol) + 'px';

            // 3. 아랫입술 상부
            document.getElementById('rngLowerTopY').value = lowerTopY;
            document.getElementById('valLowerTopY').textContent = fmtPx(lowerTopY) + 'px';
            document.getElementById('rngLowerTopCenterVol').value = lowerTopCenterVol;
            document.getElementById('valLowerTopCenterVol').textContent = fmtPx(lowerTopCenterVol) + 'px';
            document.getElementById('rngLowerTopRound').value = lowerTopRound;
            document.getElementById('valLowerTopRound').textContent = fmtPx(lowerTopRound) + 'px';
            document.getElementById('rngLowerTopSideVol').value = lowerTopSideVol;
            document.getElementById('valLowerTopSideVol').textContent = fmtPx(lowerTopSideVol) + 'px';

            // 4. 아랫입술 하부
            document.getElementById('rngLowerBottomOver').value = lowerBottomOver;
            document.getElementById('valLowerBottomOver').textContent = fmtPx(lowerBottomOver) + 'px';
            document.getElementById('rngLowerBottomCenterVol').value = lowerBottomCenterVol;
            document.getElementById('valLowerBottomCenterVol').textContent = fmtPx(lowerBottomCenterVol) + 'px';
            document.getElementById('rngLowerBottomRound').value = lowerBottomRound;
            document.getElementById('valLowerBottomRound').textContent = fmtPx(lowerBottomRound) + 'px';
            document.getElementById('rngLowerHeight').value = lowerHeight;
            document.getElementById('valLowerHeight').textContent = Math.round(lowerHeight) + '%';

            // 윗입술 입꼬리 상하 조절
            document.getElementById('rngUpperLeftCorner').value = upperLeftCornerY;
            document.getElementById('valUpperLeftCorner').textContent = fmtPx(upperLeftCornerY) + 'px';
            document.getElementById('rngUpperRightCorner').value = upperRightCornerY;
            document.getElementById('valUpperRightCorner').textContent = fmtPx(upperRightCornerY) + 'px';
            syncSharpSliders();

            // 아랫입술 입꼬리 상하 조절
            document.getElementById('rngLowerLeftCorner').value = lowerLeftCornerY;
            document.getElementById('valLowerLeftCorner').textContent = fmtPx(lowerLeftCornerY) + 'px';
            document.getElementById('rngLowerRightCorner').value = lowerRightCornerY;
            document.getElementById('valLowerRightCorner').textContent = fmtPx(lowerRightCornerY) + 'px';

            // 윗입술 좌우 볼륨
            document.getElementById('rngUpperLeftVol').value = upperLeftVolume;
            document.getElementById('valUpperLeftVol').textContent = fmtPx(upperLeftVolume) + 'px';
            document.getElementById('rngUpperRightVol').value = upperRightVolume;
            document.getElementById('valUpperRightVol').textContent = fmtPx(upperRightVolume) + 'px';

            // 아랫입술 좌우 볼륨
            document.getElementById('rngLowerLeftVol').value = lowerLeftVolume;
            document.getElementById('valLowerLeftVol').textContent = fmtPx(lowerLeftVolume) + 'px';
            document.getElementById('rngLowerRightVol').value = lowerRightVolume;
            document.getElementById('valLowerRightVol').textContent = fmtPx(lowerRightVolume) + 'px';

            // 🎨 틴트 컬러 & 블러
            const elBlur = document.getElementById('rngBlur');
            if (elBlur) {
                elBlur.value = blurVal;
                document.getElementById('valBlur').textContent = blurVal + 'px';
            }
            const elDensity = document.getElementById('rngDensity');
            if (elDensity) {
                elDensity.value = density;
                document.getElementById('valDensity').textContent = Math.round(density) + '%';
            }
            const elOpacity = document.getElementById('rngOpacity');
            if (elOpacity) {
                elOpacity.value = opacity;
                document.getElementById('valOpacity').textContent = Math.round(opacity) + '%';
            }
        }

        // 슬라이더 바인딩 헬퍼
        /** px 값 표시 — 0.5 눈금이라 소수 한 자리까지 (2026-11-17: 변형 조절바 최대 5px) */
        function fmtPx(v) { v = Math.round((+v || 0) * 10) / 10; return Number.isInteger(v) ? String(v) : v.toFixed(1); }

        function bind(id, valId, suffix, callback) {
            const el = document.getElementById(id);
            const valEl = document.getElementById(valId);
            if (!el || !valEl) return;
            el.addEventListener('input', function() {
                const v = parseFloat(this.value);
                valEl.textContent = (suffix === 'px' ? (id === 'rngBlur' ? v : fmtPx(v)) : Math.round(v)) + suffix;
                callback(v);
                checkAutoExtract();
                requestRender();
            });
        }

        document.getElementById('rngMoveY').addEventListener('input', function() {
            const v = parseFloat(this.value);
            const currentSelected = (moveTarget === 'upper' || (moveTarget === 'auto' && activeDragMode === 'upper')) ? 'upper' :
                                    ((moveTarget === 'lower' || (moveTarget === 'auto' && activeDragMode === 'lower')) ? 'lower' :
                                    (moveTarget === 'both' ? 'both' : 'upper'));
            if (currentSelected === 'upper') upperOffsetY = v;
            else if (currentSelected === 'lower') lowerOffsetY = v;
            else globalOffsetY = v;
            syncSliders();
            checkAutoExtract();
            requestRender();
        });
        document.getElementById('rngMoveX').addEventListener('input', function() {
            const v = parseFloat(this.value);
            const currentSelected = (moveTarget === 'upper' || (moveTarget === 'auto' && activeDragMode === 'upper')) ? 'upper' :
                                    ((moveTarget === 'lower' || (moveTarget === 'auto' && activeDragMode === 'lower')) ? 'lower' :
                                    (moveTarget === 'both' ? 'both' : 'upper'));
            if (currentSelected === 'upper') upperOffsetX = v;
            else if (currentSelected === 'lower') lowerOffsetX = v;
            else globalOffsetX = v;
            syncSliders();
            checkAutoExtract();
            requestRender();
        });

        bind('rngGlobalWidth', 'valGlobalWidth', '%', v => globalWidth = v);

        bind('rngUpperY', 'valUpperY', 'px', v => { upperOffsetY = v; syncSliders(); });
        bind('rngUpperX', 'valUpperX', 'px', v => { upperOffsetX = v; syncSliders(); });
        bind('rngUpperWidth', 'valUpperWidth', '%', v => upperWidth = v);

        bind('rngLowerY', 'valLowerY', 'px', v => { lowerOffsetY = v; syncSliders(); });
        bind('rngLowerX', 'valLowerX', 'px', v => { lowerOffsetX = v; syncSliders(); });
        bind('rngLowerWidth', 'valLowerWidth', '%', v => lowerWidth = v);

        // 1. 윗입술 상부 바인딩
        bind('rngUpperTopOver', 'valUpperTopOver', 'px', v => upperTopOver = v);
        bind('rngCornerOverU', 'valCornerOverU', 'px', v => cornerOverU = v);
        bind('rngCornerOverL', 'valCornerOverL', 'px', v => cornerOverL = v);
        bind('rngUpperTopPeakVol', 'valUpperTopPeakVol', 'px', v => upperTopPeakVol = v);
        bind('rngPhiltrumRound', 'valPhiltrumRound', 'px', v => philtrumRound = v);
        bind('rngPhiltrumDepth', 'valPhiltrumDepth', 'px', v => philtrumDepth = v);
        bind('rngPhiltrumWidth', 'valPhiltrumWidth', 'px', v => philtrumWidth = v);
        bind('rngUpperHeight', 'valUpperHeight', '%', v => upperHeight = v);

        // 2. 윗입술 하부 바인딩
        bind('rngUpperBottomFullRound', 'valUpperBottomFullRound', 'px', v => upperBottomFullRound = v);
        bind('rngUpperBottomY', 'valUpperBottomY', 'px', v => upperBottomY = v);
        bind('rngUpperBottomCenterVol', 'valUpperBottomCenterVol', 'px', v => upperBottomCenterVol = v);
        bind('rngUpperBottomRound', 'valUpperBottomRound', 'px', v => upperBottomRound = v);
        bind('rngUpperBottomSideVol', 'valUpperBottomSideVol', 'px', v => upperBottomSideVol = v);

        // 3. 아랫입술 상부 바인딩
        bind('rngLowerTopY', 'valLowerTopY', 'px', v => lowerTopY = v);
        bind('rngLowerTopCenterVol', 'valLowerTopCenterVol', 'px', v => lowerTopCenterVol = v);
        bind('rngLowerTopRound', 'valLowerTopRound', 'px', v => lowerTopRound = v);
        bind('rngLowerTopSideVol', 'valLowerTopSideVol', 'px', v => lowerTopSideVol = v);

        // 4. 아랫입술 하부 바인딩
        bind('rngLowerBottomOver', 'valLowerBottomOver', 'px', v => lowerBottomOver = v);
        bind('rngLowerBottomCenterVol', 'valLowerBottomCenterVol', 'px', v => lowerBottomCenterVol = v);
        bind('rngLowerBottomRound', 'valLowerBottomRound', 'px', v => lowerBottomRound = v);
        bind('rngLowerHeight', 'valLowerHeight', '%', v => lowerHeight = v);

        // 🔗 연동 체크박스 상호 동기화 및 이벤트 바인딩
        function syncAndBindCheckbox(id1, id2, onValChange) {
            const el1 = document.getElementById(id1);
            const el2 = document.getElementById(id2);
            if (el1) {
                el1.addEventListener('change', function() {
                    if (el2) el2.checked = this.checked;
                    onValChange(this.checked);
                });
            }
            if (el2) {
                el2.addEventListener('change', function() {
                    if (el1) el1.checked = this.checked;
                    onValChange(this.checked);
                });
            }
        }
        syncAndBindCheckbox('chkLinkLR', 'chkLinkLR_Lower', v => linkLR = v);
        syncAndBindCheckbox('chkLinkUpDown', 'chkLinkUpDown_Lower', v => linkUpDown = v);

        // 💋 윗입술 입꼬리 상하 조절 바인딩
        bind('rngUpperLeftCorner', 'valUpperLeftCorner', 'px', v => {
            upperLeftCornerY = v;
            if (linkLR) upperRightCornerY = v;
            if (linkUpDown) {
                lowerLeftCornerY = v;
                if (linkLR) lowerRightCornerY = v;
            }
            syncSliders();
        });
        bind('rngUpperRightCorner', 'valUpperRightCorner', 'px', v => {
            upperRightCornerY = v;
            if (linkLR) upperLeftCornerY = v;
            if (linkUpDown) {
                lowerRightCornerY = v;
                if (linkLR) lowerLeftCornerY = v;
            }
            syncSliders();
        });

        // 🌓 아랫입술 입꼬리 상하 조절 바인딩
        bind('rngLowerLeftCorner', 'valLowerLeftCorner', 'px', v => {
            lowerLeftCornerY = v;
            if (linkLR) lowerRightCornerY = v;
            if (linkUpDown) {
                upperLeftCornerY = v;
                if (linkLR) upperRightCornerY = v;
            }
            syncSliders();
        });
        bind('rngLowerRightCorner', 'valLowerRightCorner', 'px', v => {
            lowerRightCornerY = v;
            if (linkLR) lowerLeftCornerY = v;
            if (linkUpDown) {
                upperRightCornerY = v;
                if (linkLR) upperLeftCornerY = v;
            }
            syncSliders();
        });

        // ◀️▶️ 윗입술 좌우 볼륨 바인딩
        bind('rngUpperLeftVol', 'valUpperLeftVol', 'px', v => {
            upperLeftVolume = v;
            if (linkLR) upperRightVolume = v;
            if (linkUpDown) {
                lowerLeftVolume = v;
                if (linkLR) lowerRightVolume = v;
            }
            syncSliders();
        });
        bind('rngUpperRightVol', 'valUpperRightVol', 'px', v => {
            upperRightVolume = v;
            if (linkLR) upperLeftVolume = v;
            if (linkUpDown) {
                lowerRightVolume = v;
                if (linkLR) lowerLeftVolume = v;
            }
            syncSliders();
        });

        // ◀️▶️ 아랫입술 좌우 볼륨 바인딩
        bind('rngLowerLeftVol', 'valLowerLeftVol', 'px', v => {
            lowerLeftVolume = v;
            if (linkLR) lowerRightVolume = v;
            if (linkUpDown) {
                upperLeftVolume = v;
                if (linkLR) upperRightVolume = v;
            }
            syncSliders();
        });
        bind('rngLowerRightVol', 'valLowerRightVol', 'px', v => {
            lowerRightVolume = v;
            if (linkLR) lowerLeftVolume = v;
            if (linkUpDown) {
                upperRightVolume = v;
                if (linkLR) upperLeftVolume = v;
            }
            syncSliders();
        });

        const btnSymUpper = document.getElementById('btnQuickSymmetry');
        if (btnSymUpper) btnSymUpper.addEventListener('click', () => applyPreset('symmetry'));
        const btnSymLower = document.getElementById('btnQuickSymmetry_Lower');
        if (btnSymLower) btnSymLower.addEventListener('click', () => applyPreset('symmetry'));

        // 🎛️ 라인 & 렌더 옵션 3분할 세그먼트 버튼 바인딩
        const btnToggleDesignLine = document.getElementById('btnToggleDesignLine');
        if (btnToggleDesignLine) {
            btnToggleDesignLine.addEventListener('click', function() {
                showDesignLine = !showDesignLine;
                this.classList.toggle('active', showDesignLine);
                this.innerHTML = showDesignLine ? '🟡 시술선 (ON)' : '⚪ 시술선 (OFF)';
                requestRender();
            });
        }

        // 🔆 중화 부위 보기 (2026-11-29 원장님 · 1차)
        const btnNeutralMap = document.getElementById('btnNeutralMap');
        if (btnNeutralMap) {
            btnNeutralMap.addEventListener('click', function() {
                showNeutral = !showNeutral;
                this.classList.toggle('active', showNeutral);
                this.innerHTML = showNeutral ? '🔆 중화 부위 (ON)' : '🔆 중화 부위';
                requestRender();
            });
        }

        const btnToggleFillTint = document.getElementById('btnToggleFillTint');
        if (btnToggleFillTint) {
            btnToggleFillTint.addEventListener('click', function() {
                fillTint = !fillTint;
                this.classList.toggle('active', fillTint);
                this.classList.toggle('tint-active', fillTint);
                this.innerHTML = fillTint ? '💄 틴트 채움 (ON)' : '💄 틴트 채움 (OFF)';
                requestRender();
            });
        }

        const btnCycleLineWidth = document.getElementById('btnCycleLineWidth');
        if (btnCycleLineWidth) {
            btnCycleLineWidth.addEventListener('click', function() {
                lineWidth = (lineWidth % 5) + 1;
                this.innerHTML = '📏 선 굵기: ' + lineWidth + 'px';
                requestRender();
            });
        }

        // 컬러 & 기법
        document.querySelectorAll('.tech-btn').forEach(btn => {
            btn.addEventListener('click', function() {
                document.querySelectorAll('.tech-btn').forEach(b => b.classList.remove('active'));
                this.classList.add('active');
                currentTech = this.getAttribute('data-tech');
                if (currentTech === 'full_lip') blurVal = 0.5;
                else if (currentTech === 'tint_lip') blurVal = 4.5;
                else blurVal = 3.5;
                syncTintSpreadRow();
                syncSliders();
                requestRender();
            });
        });
        // 빛 방향 조절바
        (function () {
            const r = document.getElementById('rngLight'), v = document.getElementById('valLight');
            if (!r) return;
            const dial = document.getElementById('lipLightDial'), sun = document.getElementById('lipLightSun');
            const show = function () {
                if (v) v.textContent = Math.round(glossAngle) + '°';
                if (sun) sun.setAttribute('transform', 'rotate(' + glossAngle + ' 24 24)');
            };
            r.addEventListener('input', function () {
                let a = parseFloat(this.value);
                if (!isFinite(a)) a = 45;
                if (a < 0) { a += 360; this.value = String(a); }       // 예전 저장값(-60 ~ 60)도 그대로 읽는다
                glossAngle = a % 360;
                show();
                requestRender();
            });
            // 다이얼을 손가락으로 돌려도 된다 — 입술 가운데를 중심으로 빛이 오는 쪽을 가리킨다
            if (dial) {
                const turn = function (e) {
                    const bb = dial.getBoundingClientRect();
                    const p = e.touches ? e.touches[0] : e;
                    const dx = p.clientX - (bb.left + bb.width / 2), dy = p.clientY - (bb.top + bb.height / 2);
                    if (dx * dx + dy * dy < 4) return;
                    let a = Math.round(Math.atan2(dx, -dy) * 180 / Math.PI / 5) * 5;
                    if (a < 0) a += 360;
                    r.value = String(a);
                    r.dispatchEvent(new Event('input', { bubbles: true }));
                };
                let on = false;
                dial.addEventListener('pointerdown', function (e) { on = true; try { dial.setPointerCapture(e.pointerId); } catch (x) { /* 없어도 된다 */ } turn(e); e.preventDefault(); });
                dial.addEventListener('pointermove', function (e) { if (on) turn(e); });
                dial.addEventListener('pointerup', function () { on = false; });
                dial.addEventListener('pointercancel', function () { on = false; });
            }
            show();
        })();
        // 틴트립 그라데이션 조절바
        (function () {
            const r = document.getElementById('rngTintSpread'), v = document.getElementById('valTintSpread');
            if (!r) return;
            r.addEventListener('input', function () {
                tintSpread = Math.max(0, Math.min(100, parseFloat(this.value) || 0));
                if (v) v.textContent = String(Math.round(tintSpread));
                if (!fillTint) { const t = document.getElementById('btnToggleFillTint'); if (t) t.click(); }
                requestRender();
            });
            syncTintSpreadRow();
        })();
        // 마무리: 매트(0) ~ 글로스(100) 조절바 — 색 · 모양은 그대로 두고 광택만 바꾼다
        (function () {
            const r = document.getElementById('rngGloss'), v = document.getElementById('valGloss');
            if (!r) return;
            r.addEventListener('input', function () {
                gloss = parseFloat(this.value) || 0;
                if (v) v.textContent = String(Math.round(gloss));
                // 광택을 보려면 색이 채워져 있어야 한다
                if (gloss > 0 && !fillTint) { const t = document.getElementById('btnToggleFillTint'); if (t) t.click(); }
                rememberGloss();
                requestRender();
            });
            syncFinish();
        })();
        document.querySelectorAll('.color-chip').forEach(chip => {
            chip.addEventListener('click', function() {
                document.querySelectorAll('.color-chip').forEach(c => c.classList.remove('active'));
                this.classList.add('active');
                currentColor = this.getAttribute('data-color');
                document.getElementById('customColorPicker').value = currentColor;
                pigClear();
                recallGloss();
                requestRender();
            });
        });
        document.getElementById('customColorPicker').addEventListener('input', function() {
            currentColor = this.value;
            pigClear();
            requestRender();
        });

        // ── 💧 색소 조색 — 퍼마블랜드 (2026-11-12 원장님 요청) ─────────────────────
        // 어두운 입술을 원하는 색으로 만들려면 중화색 · 목표색을 겹쳐 올린다 (병치혼합).
        // 색소를 최대 5가지까지 자리(중화 부위 · 입술 전체 · 안쪽)를 정해 겹쳐 그 결과를 미리 본다.
        // 색값은 판매처 제품 사진의 색을 눈으로 맞춘 것 — 참고용이다 (화면에도 그렇게 적는다).
        const PIGMENTS = {
            pb: [["필로우톡", "#B01840"], ["더스키 크림슨", "#9E1E28"], ["라즈베리", "#D21E5A"], ["러쉬핑크", "#E8287A"],
                 ["레이디버그", "#F0203F"], ["바주카", "#F0508C"], ["배드걸", "#E0607A"], ["블러쉬드", "#D85040"],
                 ["오렌지크러쉬", "#F0301A"], ["크림드핑크", "#F8CBC8"], ["파이어리 푸크시아", "#C81E96"], ["패션레드", "#E01818"],
                 ["할리우드 펀치", "#8E1030"], ["헨파티", "#F04860"], ["애플리콧", "#F08A2A"]],
            luxe: [["레드애플", "#D80F0F"], ["체리레드", "#D00A14"], ["로즈로얄", "#C8505A"], ["로즈우드", "#C03C50"],
                   ["빈티지 마룬", "#701824"], ["부두아", "#8E1030"], ["크렌베리", "#8A0A0A"], ["빅토리안 로즈", "#B04A5E"],
                   ["카디날", "#E8102A"], ["블로썸", "#C83C3C"], ["코튼 캔디", "#F8C0C0"], ["비비드코랄", "#F02E48"],
                   ["오렌지 필", "#EE3A0A"], ["베리", "#7E1E48"], ["아멜리아 로즈", "#B84A5A"], ["헨나", "#B86450"],
                   ["파머그래닛", "#A8083C"], ["헤이즈", "#4A2E1E"], ["라라", "#C8143A"], ["말로", "#D04E60"],
                   ["포피", "#C80808"], ["조이", "#C40A0E"], ["글램", "#D43A82"], ["진", "#E84848"]],
            mod: [["코튼 캔디", "#F8C0C0"], ["모드1", "#FCF650"], ["모드2", "#F49478"], ["모드3", "#F2A0B4"],
                  ["베이스1", "#FFE000"], ["베이스2", "#FF8200"], ["베이스3", "#EE3A1E"], ["베이스4", "#C81432"]],
        };
        // 레이어드 5색 (2026-11-30 원장님 · 김유미 원장님 의견): 중화 부위에만 병치혼합(3가지까지), 입술 전체, 안쪽만 진하게.
        // 각 색은 체크로 넣고 뺄 수 있다 — 중화가 하나 · 둘 들어갈 때를 바꿔 보며, 여러 색이 들어가 톤업이 된다는 것을
        // 손님께 보여 드리려고 (교육용으로도). 그리는 차례는 늘 중화 → 전체 → 안쪽.
        const PIG_MAX = 5;
        const PIG_ROLES = [['zone', '중화 부위', 3], ['all', '입술 전체', 1], ['inner', '안쪽 진하게', 1]];
        const PIG_ROLE_ORDER = { zone: 0, all: 1, inner: 2 };
        function pigRoleOf(l) { return PIG_ROLE_ORDER[l.role] != null ? l.role : 'all'; }
        function pigRoleCount(r, skip) { return pigLayers.filter(function (l) { return l !== skip && pigRoleOf(l) === r; }).length; }
        /** 새로 고른 색의 자리 — 입술 전체가 비었으면 거기(한 가지만 쓸 때 예전처럼), 다음은 중화 부위, 그다음 안쪽 */
        function pigDefaultRole() {
            if (!pigRoleCount('all')) return 'all';
            if (pigRoleCount('zone') < 3) return 'zone';
            if (!pigRoleCount('inner')) return 'inner';
            return null;
        }
        /** 칠하는 차례 (중화 → 전체 → 안쪽, 같은 자리끼리는 고른 차례). onlyOn: 체크된 것만 */
        function pigOrdered(onlyOn) {
            return pigLayers.map(function (l, i) { return { l: l, i: i }; })
                .filter(function (o) { return !onlyOn || o.l.on !== false; })
                .sort(function (a, b) { return PIG_ROLE_ORDER[pigRoleOf(a.l)] - PIG_ROLE_ORDER[pigRoleOf(b.l)] || a.i - b.i; })
                .map(function (o) { return o.l; });
        }
        let pigGroup = 'pb';
        function pigLabel() { return pigOrdered(true).map(function (l) { return l.name; }).join(' + '); }
        window.__blPigLabel = pigLabel;
        /** 겹친 결과색 (바탕 없이 색소끼리만 겹쳤을 때) */
        function pigMixCss(layers) {
            let r = 0, g = 0, b = 0, a = 0;
            (layers || pigOrdered(true)).forEach(function (l) {
                const c = hexToRgb(l.hex), la = l.a / 100;
                r = c.r * la + r * (1 - la); g = c.g * la + g * (1 - la); b = c.b * la + b * (1 - la);
                a = la + a * (1 - la);
            });
            if (a <= 0) return '';
            return 'rgb(' + Math.round(r / a) + ',' + Math.round(g / a) + ',' + Math.round(b / a) + ')';
        }
        function pigRender() {
            const list = document.getElementById('pigLayerList');
            const grid = document.getElementById('pigGrid');
            if (!list || !grid) return;
            list.textContent = '';
            pigOrdered(false).forEach(function (l, i) {
                const row = document.createElement('div');
                row.className = 'ctrl-row pig-layer' + (l.on === false ? ' is-off' : '');
                const lab = document.createElement('label');
                // 체크 — 빼지 않고 잠깐 끄고 켜며 비교 (중화 하나 · 둘)
                const chk = document.createElement('input'); chk.type = 'checkbox'; chk.className = 'pig-on'; chk.checked = l.on !== false;
                chk.setAttribute('aria-label', l.name + ' 넣기');
                chk.addEventListener('change', function () { l.on = this.checked; pigRender(); if (typeof recallGloss === 'function') recallGloss(); requestRender(); });
                const dot = document.createElement('i'); dot.className = 'pig-dot'; dot.style.background = l.hex;
                const nm = document.createElement('b'); nm.textContent = (i + 1) + '. ' + l.name;
                const val = document.createElement('span'); val.textContent = l.a + '%';
                const del = document.createElement('button'); del.type = 'button'; del.className = 'pig-del';
                del.setAttribute('aria-label', l.name + ' 빼기'); del.textContent = '빼기';
                del.addEventListener('click', function () { const k = pigLayers.indexOf(l); if (k >= 0) pigLayers.splice(k, 1); pigChanged(); });
                lab.appendChild(chk); lab.appendChild(dot); lab.appendChild(nm); lab.appendChild(val); lab.appendChild(del);
                // 이 색이 들어가는 자리
                const roles = document.createElement('div'); roles.className = 'pig-roles';
                PIG_ROLES.forEach(function (R) {
                    const rb = document.createElement('button'); rb.type = 'button';
                    rb.className = 'pig-role' + (pigRoleOf(l) === R[0] ? ' is-on' : '');
                    rb.textContent = R[1];
                    rb.addEventListener('click', function () {
                        const mine = pigRoleOf(l);
                        if (mine === R[0]) return;
                        if (pigRoleCount(R[0], l) >= R[2]) {
                            // 한 자리뿐인 곳(입술 전체 · 안쪽)은 그 자리에 있던 색과 바꾼다
                            const other = R[2] === 1 ? pigLayers.find(function (o) { return o !== l && pigRoleOf(o) === R[0]; }) : null;
                            if (!other) {
                                const note = document.getElementById('pigNote');
                                if (note) { note.textContent = '중화 부위에는 3가지까지 넣을 수 있습니다.'; note.classList.add('is-warn'); }
                                return;
                            }
                            other.role = mine;
                        }
                        l.role = R[0];
                        pigChanged();
                    });
                    roles.appendChild(rb);
                });
                const rng = document.createElement('input');
                rng.type = 'range'; rng.min = '10'; rng.max = '100'; rng.step = '5'; rng.value = String(l.a);
                rng.setAttribute('aria-label', l.name + ' 진하기');
                rng.addEventListener('input', function () {
                    l.a = parseFloat(this.value); val.textContent = l.a + '%';
                    pigResult(); requestRender();
                });
                row.appendChild(lab); row.appendChild(roles); row.appendChild(rng);
                list.appendChild(row);
            });
            if (!pigLayers.length) {
                const empty = document.createElement('div');
                empty.className = 'pig-empty';
                empty.textContent = '아래에서 색소를 눌러 주세요';
                list.appendChild(empty);
            }
            if (typeof pigFavRender === 'function') {
                pigFavRender();
                try { window.dispatchEvent(new CustomEvent('bl:pigfav')); } catch (e) {}
            }
            grid.textContent = '';
            (PIGMENTS[pigGroup] || []).forEach(function (p) {
                const at = pigLayers.findIndex(function (l) { return l.name === p[0] && l.hex === p[1]; });
                const b = document.createElement('button');
                b.type = 'button'; b.className = 'pig-chip' + (at >= 0 ? ' is-on' : '');
                const dot = document.createElement('i'); dot.style.background = p[1];
                if (at >= 0) dot.textContent = String(pigOrdered(false).indexOf(pigLayers[at]) + 1);
                const nm = document.createElement('em'); nm.textContent = p[0];
                b.appendChild(dot); b.appendChild(nm);
                b.addEventListener('click', function () {
                    const note = document.getElementById('pigNote');
                    if (at >= 0) pigLayers.splice(at, 1);
                    else if (pigLayers.length >= PIG_MAX || !pigDefaultRole()) {
                        if (note) { note.textContent = '최대 5가지까지 겹칠 수 있습니다 (중화 부위 3 · 입술 전체 1 · 안쪽 1). 하나를 빼고 다시 골라 주세요.'; note.classList.add('is-warn'); }
                        return;
                    } else { const role = pigDefaultRole(); pigLayers.push({ name: p[0], hex: p[1], a: role === 'all' ? 100 : 60, role: role, on: true }); }
                    if (note) { note.textContent = '화면 색은 제품 사진을 바탕으로 맞춘 참고용입니다. 실제 발색은 피부 바탕색과 기법에 따라 달라집니다.'; note.classList.remove('is-warn'); }
                    pigChanged();
                });
                grid.appendChild(b);
            });
            pigResult();
        }
        function pigResult() {
            const dot = document.getElementById('pigResultDot'), txt = document.getElementById('pigResultTxt');
            const clr = document.getElementById('btnPigClear');
            if (dot) dot.style.background = pigMixCss() || 'transparent';
            if (txt) txt.textContent = pigLayers.length ? ('겹친 결과 · ' + pigOrdered(true).length + '가지') : '고른 색소 없음';
            if (clr) clr.disabled = !pigLayers.length;
            const fs = document.getElementById('btnPigFavSave');
            if (fs) fs.disabled = !pigLayers.length;
        }

        // ── ⭐ 조색 즐겨찾기 (2026-11-17 원장님 요청) ──────────────────────────────
        // 자주 쓰는 조합(색소 · 차례 · 진하기)을 기기에 담아 두고 한 번 눌러 바로 올린다.
        // 편집 화면을 닫아도, 앱을 껐다 켜도 남는다 (이 기기 안에만).
        const PIG_FAV_KEY = 'pmus.pigFavs';
        const PIG_FAV_MAX = 30;
        let pigFavs = [];
        try {
            const raw = JSON.parse(localStorage.getItem(PIG_FAV_KEY) || '[]');
            if (Array.isArray(raw)) pigFavs = raw.filter(function (f) { return f && Array.isArray(f.layers) && f.layers.length; });
        } catch (e) { pigFavs = []; }
        function pigFavSig(layers) { return layers.map(function (l) { return l.name + '|' + l.hex + '|' + l.a + '|' + pigRoleOf(l) + '|' + (l.on === false ? 0 : 1); }).join(','); }
        function pigFavStore() {
            try { localStorage.setItem(PIG_FAV_KEY, JSON.stringify(pigFavs)); } catch (e) { /* 저장 못 하는 기기 — 이번에만 쓴다 */ }
            pigFavRender();
            try { window.dispatchEvent(new CustomEvent('bl:pigfav')); } catch (e) {}
        }
        function pigFavApply(i) {
            const f = pigFavs[i];
            if (!f) return;
            pigLayers.length = 0;
            f.layers.slice(0, PIG_MAX).forEach(function (l) { pigLayers.push({ name: l.name, hex: l.hex, a: l.a, role: PIG_ROLE_ORDER[l.role] != null ? l.role : 'all', on: l.on !== false }); });
            pigChanged();
        }
        function pigFavRender() {
            const list = document.getElementById('pigFavList'), cnt = document.getElementById('pigFavCount');
            if (!list) return;
            list.textContent = '';
            if (cnt) cnt.textContent = pigFavs.length ? (pigFavs.length + '개') : '';
            if (!pigFavs.length) {
                const empty = document.createElement('div');
                empty.className = 'pig-empty';
                empty.textContent = '색소를 겹친 뒤 「즐겨찾기에 담기」 를 누르면 여기에 모입니다';
                list.appendChild(empty);
                return;
            }
            const now = pigFavSig(pigLayers);
            pigFavs.forEach(function (f, i) {
                const row = document.createElement('div');
                row.className = 'pig-favrow' + (pigFavSig(f.layers) === now ? ' is-on' : '');
                const use = document.createElement('button');
                use.type = 'button'; use.className = 'pig-favuse';
                const dot = document.createElement('i'); dot.style.background = pigMixCss(f.layers);
                const tx = document.createElement('span');
                const nm = document.createElement('b'); nm.textContent = f.name;
                const sub = document.createElement('em');
                sub.textContent = f.layers.map(function (l) { return l.name + ' ' + l.a + '%'; }).join(' · ');
                tx.appendChild(nm); tx.appendChild(sub);
                use.appendChild(dot); use.appendChild(tx);
                use.addEventListener('click', function () { pigFavApply(i); });
                const del = document.createElement('button');
                del.type = 'button'; del.className = 'pig-del'; del.textContent = '삭제';
                del.setAttribute('aria-label', f.name + ' 즐겨찾기 삭제');
                del.addEventListener('click', function () { pigFavs.splice(i, 1); pigFavStore(); });
                row.appendChild(use); row.appendChild(del);
                list.appendChild(row);
            });
        }
        /** 퀵 화면이 즐겨찾기 줄을 그릴 때 쓴다 */
        window.__blPigFavs = function () {
            const now = pigFavSig(pigLayers);
            return pigFavs.map(function (f) { return { name: f.name, css: pigMixCss(f.layers), on: pigFavSig(f.layers) === now }; });
        };
        window.__blPigApplyFav = pigFavApply;
        (function () {
            const btn = document.getElementById('btnPigFavSave'), inp = document.getElementById('pigFavName');
            if (btn) btn.addEventListener('click', function () {
                const note = document.getElementById('pigNote');
                const say = function (t, warn) { if (note) { note.textContent = t; note.classList.toggle('is-warn', !!warn); } };
                if (!pigLayers.length) return;
                const sig = pigFavSig(pigLayers);
                if (pigFavs.some(function (f) { return pigFavSig(f.layers) === sig; })) { say('이미 즐겨찾기에 있는 조합입니다.', true); return; }
                if (pigFavs.length >= PIG_FAV_MAX) { say('즐겨찾기는 ' + PIG_FAV_MAX + '개까지 담을 수 있습니다. 안 쓰는 것을 삭제해 주세요.', true); return; }
                const name = ((inp && inp.value) || '').trim().slice(0, 20) || pigLabel();
                pigFavs.unshift({ name: name, layers: pigLayers.map(function (l) { return { name: l.name, hex: l.hex, a: l.a, role: pigRoleOf(l), on: l.on !== false }; }) });
                if (inp) inp.value = '';
                say('즐겨찾기에 담았습니다 — 위 「즐겨찾기 조합」 에서 한 번 눌러 바로 쓸 수 있습니다.');
                pigFavStore();
            });
        })();
        function pigChanged() {
            if (pigLayers.length) {
                // 색소를 쓰는 동안에는 기본 색상표의 선택 표시를 지운다 (둘 중 하나만 적용되므로)
                document.querySelectorAll('.color-chip').forEach(function (c) { c.classList.remove('active'); });
                // 색이 보이도록 틴트 채움을 켠다
                if (!fillTint) { const t = document.getElementById('btnToggleFillTint'); if (t) t.click(); }
            }
            pigRender();
            if (typeof recallGloss === 'function') recallGloss();
            requestRender();
            try { window.dispatchEvent(new CustomEvent('bl:pig', { detail: pigLabel() })); } catch (e) {}
        }
        /** 기본 색상표 · 직접 고른 색으로 돌아갈 때 겹친 색소를 비운다 */
        function pigClear() {
            if (!pigLayers.length) return;
            pigLayers.length = 0;
            pigRender();
            try { window.dispatchEvent(new CustomEvent('bl:pig', { detail: '' })); } catch (e) {}
        }
        (function () {
            const tabs = document.getElementById('pigTabs');
            if (tabs) tabs.querySelectorAll('button[data-pig]').forEach(function (b) {
                b.addEventListener('click', function () {
                    tabs.querySelectorAll('button').forEach(function (x) { x.classList.remove('active'); });
                    b.classList.add('active');
                    pigGroup = b.getAttribute('data-pig');
                    pigRender();
                });
            });
            const clr = document.getElementById('btnPigClear');
            if (clr) clr.addEventListener('click', function () { pigLayers.length = 0; pigChanged(); });
            pigRender();
        })();

        bind('rngDensity', 'valDensity', '%', v => density = v);
        bind('rngOpacity', 'valOpacity', '%', v => opacity = v);
        bind('rngNatLip', 'valNatLip', '%', v => natLip = v);
        (function () {
            const hb = document.getElementById('btnLipHeal');
            if (hb) hb.addEventListener('click', function () {
                lipHealMode = !lipHealMode;
                if (lipHealMode) { selectedLip = null; hoveredLip = null; }
                updateLipHealUi();
                showToast(lipHealMode ? '🩹 경계 지우기 켜짐 — 남은 입술선 · 그늘을 문지르면 피부로 메워집니다' : '✋ 경계 지우기 꺼짐 — 다시 입술을 끌어 옮길 수 있습니다');
                requestRender();
            });
            const rs = document.getElementById('rngLipHeal');
            if (rs) rs.addEventListener('input', function () {
                lipHealSize = parseFloat(this.value);
                const v = document.getElementById('valLipHeal');
                if (v) v.textContent = ['', '아주 작게', '작게', '보통', '크게', '아주 크게'][lipHealSize] || lipHealSize;
            });
            const cb = document.getElementById('btnLipHealClear');
            if (cb) cb.addEventListener('click', function () {
                if (!lipHealMarks.length) return;
                pushUndo();
                lipHealMarks = [];
                updateLipHealUi();
                requestRender();
                showToast('↺ 경계 지운 곳을 모두 원래대로 되돌렸습니다.');
            });
            updateLipHealUi();
        })();
        bind('rngBlur', 'valBlur', 'px', v => blurVal = v);

        // JSON 및 복원 액션
        /** 되돌리기·다시실행이 공통으로 쓰는 '한 장 되돌려 놓기' */
        function applyLipState(prev) {
            globalOffsetX = prev.globalOffsetX;
            globalOffsetY = prev.globalOffsetY;
            globalWidth = prev.globalWidth || 100;
            upperOffsetX = prev.upperOffsetX || 0;
            upperOffsetY = prev.upperOffsetY || 0;
            upperWidth = prev.upperWidth || 100;
            lowerOffsetX = prev.lowerOffsetX || 0;
            lowerOffsetY = prev.lowerOffsetY || 0;
            lowerWidth = prev.lowerWidth || 100;

            upperTopOver = prev.upperTopOver || 0;
            upperTopPeakVol = prev.upperTopPeakVol || 0;
            philtrumRound = prev.philtrumRound || 0;
            philtrumDepth = prev.philtrumDepth || 0;
            philtrumWidth = prev.philtrumWidth || 0;
            upperHeight = prev.upperHeight || 100;

            upperBottomFullRound = prev.upperBottomFullRound || 0;
            upperBottomY = prev.upperBottomY || 0;
            upperBottomCenterVol = prev.upperBottomCenterVol || 0;
            upperBottomRound = prev.upperBottomRound || 0;
            upperBottomSideVol = prev.upperBottomSideVol || 0;

            lowerTopY = prev.lowerTopY || 0;
            lowerTopCenterVol = prev.lowerTopCenterVol || 0;
            lowerTopRound = prev.lowerTopRound || 0;
            lowerTopSideVol = prev.lowerTopSideVol || 0;

            lowerBottomOver = prev.lowerBottomOver || 0;
            lowerBottomCenterVol = prev.lowerBottomCenterVol || 0;
            lowerBottomRound = prev.lowerBottomRound || 0;
            lowerHeight = prev.lowerHeight || 100;

            upperLeftCornerY = prev.upperLeftCornerY || 0;
            upperRightCornerY = prev.upperRightCornerY || 0;
            lowerLeftCornerY = prev.lowerLeftCornerY || 0;
            lowerRightCornerY = prev.lowerRightCornerY || 0;
            upperLeftVolume = prev.upperLeftVolume !== undefined ? prev.upperLeftVolume : (prev.leftVolume || 0);
            upperRightVolume = prev.upperRightVolume !== undefined ? prev.upperRightVolume : (prev.rightVolume || 0);
            lowerLeftVolume = prev.lowerLeftVolume !== undefined ? prev.lowerLeftVolume : (prev.leftVolume || 0);
            lowerRightVolume = prev.lowerRightVolume !== undefined ? prev.lowerRightVolume : (prev.rightVolume || 0);
            cornerSharpL = prev.cornerSharpL || 0;
            cornerSharpR = prev.cornerSharpR || 0;
            cornerOverU = prev.cornerOverU || 0;
            cornerOverL = prev.cornerOverL || 0;
            blurVal = prev.blurVal !== undefined ? prev.blurVal : 3.5;
            density = prev.density !== undefined ? prev.density : 100;
            gloss = prev.gloss !== undefined ? prev.gloss : 0;
            syncFinish();
            if (prev.lipHealMarks) lipHealMarks = prev.lipHealMarks.slice();

            syncSliders();
            requestRender();
        }

        // 다시실행용. 되돌린 것을 다시 앞으로 돌린다.
        // 새 작업이 생기면(pushUndo) 여기 쌓인 것은 의미가 없어져 비운다.
        let redoStack = [];

        function lipUndo() {
            if (undoStack.length === 0) {
                showToast('⚠️ 실행 취소할 내역이 없습니다.');
                return;
            }
            redoStack.push(snapshotState());
            applyLipState(undoStack.pop());
            showToast('↩️ 이전 위치 및 디자인으로 되돌렸습니다.');
        }

        function lipRedo() {
            if (redoStack.length === 0) {
                showToast('⚠️ 다시 실행할 내역이 없습니다.');
                return;
            }
            undoStack.push(snapshotState());
            applyLipState(redoStack.pop());
            showToast('↪️ 되돌리기 전으로 다시 실행했습니다.');
        }

        document.getElementById('btnUndoContour').addEventListener('click', lipUndo);

        // 모바일 레이어가 '다시실행' 버튼을 만들어 이걸 부른다.
        // 입술 원본 화면에는 그 버튼이 없어 여기서 문을 열어 준다.
        window.__blLipRedo = lipRedo;

        // 작업 이어하기 (2026-11-16) — 앱 본체가 조절값을 기기에 적어 두었다가, 앱이 다시 뜨면 돌려준다.
        // 되돌리기용 snapshotState 에는 색 · 기법 · 투명도가 없어 여기서 더한다.
        window.__blGetState = function () {
            const st = snapshotState();
            st.x = {
                color: currentColor, tech: currentTech, opacity: opacity, natLip: natLip,
                fillTint: fillTint, showDesignLine: showDesignLine, light: glossAngle, tintSpread: tintSpread,
                pig: pigLayers.map(function (l) { return { name: l.name, hex: l.hex, a: l.a, role: pigRoleOf(l), on: l.on !== false }; }),
            };
            return st;
        };
        window.__blSetState = function (st) {
            if (!st || typeof st.globalOffsetX !== 'number') return;
            applyLipState(st);
            const x = st.x || {};
            const setRange = function (id, v) {
                const el = document.getElementById(id);
                if (!el || typeof v !== 'number') return;
                el.value = String(v);
                el.dispatchEvent(new Event('input', { bubbles: true }));
            };
            setRange('rngOpacity', x.opacity);
            setRange('rngNatLip', x.natLip);
            setRange('rngLight', x.light);
            if (x.tech) {
                if (!document.querySelector('.tech-btn[data-tech="' + x.tech + '"]')) x.tech = 'natural';
                currentTech = x.tech;
                document.querySelectorAll('.tech-btn').forEach(function (b) {
                    b.classList.toggle('active', b.getAttribute('data-tech') === x.tech);
                });
            }
            if (typeof x.tintSpread === 'number') tintSpread = x.tintSpread;
            syncTintSpreadRow();
            if (x.color) {
                currentColor = x.color;
                const pk = document.getElementById('customColorPicker');
                if (pk) pk.value = x.color;
                document.querySelectorAll('.color-chip').forEach(function (c) {
                    c.classList.toggle('active', (c.getAttribute('data-color') || '').toLowerCase() === String(x.color).toLowerCase());
                });
            }
            const flip = function (id, now, want) {
                if (typeof want !== 'boolean' || now === want) return;
                const b = document.getElementById(id);
                if (b) b.click();
            };
            flip('btnToggleFillTint', fillTint, x.fillTint);
            flip('btnToggleDesignLine', showDesignLine, x.showDesignLine);
            pigLayers.length = 0;
            (Array.isArray(x.pig) ? x.pig : []).slice(0, PIG_MAX).forEach(function (l) {
                if (l && l.hex) pigLayers.push({ name: String(l.name || ''), hex: String(l.hex), a: Math.max(10, Math.min(100, +l.a || 100)), role: PIG_ROLE_ORDER[l.role] != null ? l.role : 'all', on: l.on !== false });
            });
            if (pigLayers.length) pigChanged(); else pigRender();
            syncSliders();
            requestRender();
        };

        // ── 입꼬리 뾰족하게 ────────────────────────────────────────────────
        // 입꼬리는 윗입술·아랫입술이 만나는 한 점이라 값이 하나여야 한다.
        // 그래서 두 카드에 같은 조절바를 두고 서로 값을 맞춰 준다.
        // var 로 두는 이유: syncSliders() 가 이 줄보다 먼저 불릴 수 있다.
        // const 였다면 아직 값이 없는 구간(TDZ)에서 참조해 오류가 난다.
        var SHARP_PAIRS = [
            { ids: ['rngSharpL', 'rngSharpL2'], vals: ['valSharpL', 'valSharpL2'], get: () => cornerSharpL,
              set: (v) => { cornerSharpL = v; } },
            { ids: ['rngSharpR', 'rngSharpR2'], vals: ['valSharpR', 'valSharpR2'], get: () => cornerSharpR,
              set: (v) => { cornerSharpR = v; } }
        ];

        function syncSharpSliders() {
            if (!SHARP_PAIRS) return;      // 아직 만들어지기 전에 불린 경우
            SHARP_PAIRS.forEach((pair) => {
                const v = pair.get();
                pair.ids.forEach((id) => {
                    const el = document.getElementById(id);
                    if (el) el.value = v;
                });
                pair.vals.forEach((id) => {
                    const el = document.getElementById(id);
                    if (el) el.textContent = fmtPx(v) + 'px';
                });
            });
        }

        SHARP_PAIRS.forEach((pair) => {
            pair.ids.forEach((id) => {
                const el = document.getElementById(id);
                if (!el) return;
                el.oninput = function () {
                    pair.set(parseFloat(this.value));
                    syncSharpSliders();
                    requestRender();
                };
            });
        });
        syncSharpSliders();

        document.getElementById('btnResetContour').addEventListener('click', () => applyPreset('default'));

        // ── 조절바 조작도 되돌리기에 남긴다 ──────────────────────────────
        // 원래는 캔버스를 손으로 끌었을 때만 기록해서, 조절바로 바꾼 값은
        // 되돌리기를 눌러도 "실행 취소할 내역이 없습니다" 만 떴다.
        // 잡기 시작할 때 상태를 떠 두고, 놓을 때 값이 달라졌으면 그때 남긴다.
        (function bindSliderUndo() {
            let beforeDrag = null;

            function onDown() {
                if (!beforeDrag) beforeDrag = snapshotState();
            }
            function onUp() {
                if (!beforeDrag) return;
                const prev = beforeDrag;
                beforeDrag = null;
                if (JSON.stringify(prev) !== JSON.stringify(snapshotState())) pushUndo(prev);
            }

            document.querySelectorAll('.control-panel input[type="range"]').forEach(function (el) {
                el.addEventListener('pointerdown', onDown);
                el.addEventListener('touchstart', onDown, { passive: true });
                el.addEventListener('keydown', onDown);      // 키보드 미세 조정
            });
            window.addEventListener('pointerup', onUp);
            window.addEventListener('touchend', onUp);
            window.addEventListener('keyup', onUp);
        })();

        const elBtnDownloadJson = document.getElementById('btnDownloadJson');
        if (elBtnDownloadJson) elBtnDownloadJson.addEventListener('click', function() {
            const { closedUpperLoop, closedLowerLoop } = getTransformedCurves();
            const data = {
                version: "2.5",
                image: { filename: "customer_001.jpg", width: canvas.width, height: canvas.height },
                lip_design: {
                    global_offset_x: globalOffsetX, global_offset_y: globalOffsetY,
                    global_width: globalWidth,
                    color_simulation: {
                        color: currentColor,
                        technique: currentTech,
                        density: density,
                        gloss: gloss,
                        edge_blur: blurVal
                    },
                    upper_lip: {
                        offset_x: upperOffsetX, offset_y: upperOffsetY,
                        width: upperWidth,
                        top_border: {
                            over_lip: upperTopOver, peak_volume: upperTopPeakVol,
                            philtrum_roundness: philtrumRound, philtrum_depth: philtrumDepth, philtrum_width: philtrumWidth,
                            height_scale: upperHeight
                        },
                        bottom_border: {
                            full_roundness: upperBottomFullRound,
                            y_shift: upperBottomY, tuberculum_volume: upperBottomCenterVol,
                            roundness: upperBottomRound, side_volume: upperBottomSideVol
                        },
                        corners: {
                            left_corner: upperLeftCornerY, right_corner: upperRightCornerY
                        },
                        volume_balance: {
                            left: upperLeftVolume, right: upperRightVolume
                        },
                        points: closedUpperLoop
                    },
                    lower_lip: {
                        offset_x: lowerOffsetX, offset_y: lowerOffsetY,
                        width: lowerWidth,
                        top_border: {
                            y_shift: lowerTopY, center_volume: lowerTopCenterVol,
                            roundness: lowerTopRound, side_volume: lowerTopSideVol
                        },
                        bottom_border: {
                            over_lip: lowerBottomOver, center_volume: lowerBottomCenterVol,
                            roundness: lowerBottomRound, height_scale: lowerHeight
                        },
                        corners: {
                            left_corner: lowerLeftCornerY, right_corner: lowerRightCornerY
                        },
                        volume_balance: {
                            left: lowerLeftVolume, right: lowerRightVolume
                        },
                        points: closedLowerLoop
                    },
                    asymmetry: {
                        upper_left_corner: upperLeftCornerY, upper_right_corner: upperRightCornerY,
                        lower_left_corner: lowerLeftCornerY, lower_right_corner: lowerRightCornerY,
                        upper_left_volume: upperLeftVolume, upper_right_volume: upperRightVolume,
                        lower_left_volume: lowerLeftVolume, lower_right_volume: lowerRightVolume
                    }
                },
                upper_contour: closedUpperLoop,
                lower_contour: closedLowerLoop
            };
            const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = `lip_design_v2_5_${Date.now()}.json`;
            link.click();
            showToast('📥 윗/아랫입술 볼륨 독립 v2.5 JSON 다운로드 완료');
        });

        const elBtnCopyJson = document.getElementById('btnCopyJson');
        if (elBtnCopyJson) elBtnCopyJson.addEventListener('click', function() {
            const { closedUpperLoop, closedLowerLoop } = getTransformedCurves();
            const data = {
                version: "2.5",
                lip_design: {
                    global_offset_x: globalOffsetX, global_offset_y: globalOffsetY,
                    global_width: globalWidth,
                    color_simulation: {
                        color: currentColor,
                        technique: currentTech,
                        density: density,
                        gloss: gloss,
                        edge_blur: blurVal
                    },
                    upper_lip: {
                        offset_x: upperOffsetX, offset_y: upperOffsetY,
                        width: upperWidth,
                        top_border: {
                            over_lip: upperTopOver, peak_volume: upperTopPeakVol,
                            philtrum_roundness: philtrumRound, philtrum_depth: philtrumDepth, philtrum_width: philtrumWidth,
                            height_scale: upperHeight
                        },
                        bottom_border: {
                            full_roundness: upperBottomFullRound,
                            y_shift: upperBottomY, tuberculum_volume: upperBottomCenterVol,
                            roundness: upperBottomRound, side_volume: upperBottomSideVol
                        },
                        corners: {
                            left_corner: upperLeftCornerY, right_corner: upperRightCornerY
                        },
                        volume_balance: {
                            left: upperLeftVolume, right: upperRightVolume
                        },
                        points: closedUpperLoop
                    },
                    lower_lip: {
                        offset_x: lowerOffsetX, offset_y: lowerOffsetY,
                        width: lowerWidth,
                        top_border: {
                            y_shift: lowerTopY, center_volume: lowerTopCenterVol,
                            roundness: lowerTopRound, side_volume: lowerTopSideVol
                        },
                        bottom_border: {
                            over_lip: lowerBottomOver, center_volume: lowerBottomCenterVol,
                            roundness: lowerBottomRound, height_scale: lowerHeight
                        },
                        corners: {
                            left_corner: lowerLeftCornerY, right_corner: lowerRightCornerY
                        },
                        volume_balance: {
                            left: lowerLeftVolume, right: lowerRightVolume
                        },
                        points: closedLowerLoop
                    },
                    asymmetry: {
                        upper_left_corner: upperLeftCornerY, upper_right_corner: upperRightCornerY,
                        lower_left_corner: lowerLeftCornerY, lower_right_corner: lowerRightCornerY,
                        upper_left_volume: upperLeftVolume, upper_right_volume: upperRightVolume,
                        lower_left_volume: lowerLeftVolume, lower_right_volume: lowerRightVolume
                    }
                },
                upper_contour: closedUpperLoop,
                lower_contour: closedLowerLoop
            };
            navigator.clipboard.writeText(JSON.stringify(data, null, 2)).then(() => {
                showToast('📋 윗/아랫입술 볼륨 독립 v2.5 JSON 복사 완료');
            });
        });

        // ====================================================================
        // 📜 12개 이상 무제한 누적 보관 글로벌 캐시 & 스토리지 엔진 (Lip Studio)
        // ====================================================================
        const STORAGE_KEY = 'lip_preview_studio_history_v3';

        function getGlobalMemoryCache() {
            try {
                if (window.parent && !window.parent.__lipHistoryGlobalCache) {
                    window.parent.__lipHistoryGlobalCache = [];
                }
                if (window.parent && Array.isArray(window.parent.__lipHistoryGlobalCache)) {
                    return window.parent.__lipHistoryGlobalCache;
                }
            } catch(e) {}
            if (!window.__lipHistoryGlobalCache) {
                window.__lipHistoryGlobalCache = [];
            }
            return window.__lipHistoryGlobalCache;
        }

        function syncGlobalMemoryCache(items) {
            try {
                if (window.parent) {
                    window.parent.__lipHistoryGlobalCache = items;
                }
            } catch(e) {}
            window.__lipHistoryGlobalCache = items;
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
                    upperOver: item.upperOver,
                    lowerOver: item.lowerOver,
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
                        upperOver: item.upperOver,
                        lowerOver: item.lowerOver,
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

        function getDownloadFilename(prefix) {
            const now = new Date();
            const pad = function(n) { return String(n).padStart(2, '0'); };
            const dStr = now.getFullYear() + pad(now.getMonth()+1) + pad(now.getDate()) + '_' + 
                         pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds());
            return prefix + '_' + dStr + '.png';
        }

        function createOptimizedThumbnail(sourceCanvas, maxDim) {
            try {
                const tCanvas = document.createElement('canvas');
                const sw = sourceCanvas.width;
                const sh = sourceCanvas.height;
                const scale = Math.min(1.0, (maxDim || 900) / Math.max(sw, sh));
                tCanvas.width = Math.round(sw * scale);
                tCanvas.height = Math.round(sh * scale);
                const tCtx = tCanvas.getContext('2d');
                tCtx.drawImage(sourceCanvas, 0, 0, tCanvas.width, tCanvas.height);
                return tCanvas.toDataURL('image/jpeg', 0.85);
            } catch(e) {
                return null;
            }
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

        function renderWatermark(ctx, width, startY, height) {
            const shopTag = (window.CFG && CFG.owner_shop) ? CFG.owner_shop + ' · ' : '';
            const line1 = '[' + shopTag + '시술 상담 안내] 본 이미지는 디자인 상담을 위한 가상 시뮬레이션이며';
            const line2 = '실제 시술 후 모양, 색상 및 결과와 차이가 있을 수 있습니다.';

            ctx.fillStyle = '#181614';
            ctx.fillRect(0, startY, width, height);

            ctx.fillStyle = '#D4AF37';
            ctx.fillRect(0, startY, width, 2);

            let fontSize = Math.max(12, Math.min(22, Math.round(width * 0.028)));
            ctx.font = '600 ' + fontSize + 'px Pretendard, "Malgun Gothic", sans-serif';

            while ((ctx.measureText(line1).width > (width - 24) || ctx.measureText(line2).width > (width - 24)) && fontSize > 9) {
                fontSize--;
                ctx.font = '600 ' + fontSize + 'px Pretendard, "Malgun Gothic", sans-serif';
            }

            ctx.fillStyle = '#E8D8C8';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';

            const centerY = startY + (height / 2);
            const lineGap = fontSize * 1.35;
            ctx.fillText(line1, width / 2, centerY - (lineGap * 0.48));
            ctx.fillText(line2, width / 2, centerY + (lineGap * 0.52));
        }

        function notifyHeight() {
            try {
                const h = document.documentElement.scrollHeight || document.body.scrollHeight;
                window.parent.postMessage({ type: 'streamlit:setFrameHeight', height: h + 40 }, '*');
                if (window.frameElement) {
                    window.frameElement.style.height = (h + 40) + 'px';
                }
            } catch(e) {}
        }

        window.addEventListener('resize', notifyHeight);
        setTimeout(notifyHeight, 200);
        setTimeout(notifyHeight, 600);
        setTimeout(notifyHeight, 1200);

        function addHistoryItem(highResDataUrl, fileName, thumbDataUrl) {
            const now = new Date();
            const pad = function(n) { return String(n).padStart(2, '0'); };
            const timeStr = pad(now.getHours()) + ':' + pad(now.getMinutes()) + ':' + pad(now.getSeconds());
            
            const TECH_MAP = {
                'natural': '내추럴',
                'full_lip': '풀립',
                'tint_lip': '틴트립',
                'contour': '입술라인 윤곽교정'
            };
            const techName = TECH_MAP[currentTech] || currentTech || '맞춤 립 디자인';

            // 비교 화면의 이름표는 '고른 색 이름' 으로 단다. 상담할 때 원장님과
            // 고객이 서로 가리키는 말이 색 이름이기 때문이다.
            // 색상표에 없는 직접 고른 색이면 색값을 그대로 쓴다.
            let colorLabel = pigLabel() || currentColor;
            if (!pigLayers.length) try {
                const chips = document.querySelectorAll('.color-chip[data-color]');
                for (let i = 0; i < chips.length; i++) {
                    const c = chips[i].getAttribute('data-color') || '';
                    if (c.toLowerCase() === String(currentColor).toLowerCase()) {
                        colorLabel = chips[i].textContent.trim();
                        break;
                    }
                }
            } catch (e) { /* 이름을 못 찾으면 색값을 쓴다 */ }

            const item = {
                id: 'lip_hist_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
                type: 'lip_preview',
                tagText: techName,
                designName: `${techName} (${currentColor})`,
                color: currentColor,
                upperOver: upperTopOver,
                lowerOver: lowerBottomOver,
                dataUrl: highResDataUrl,
                thumbUrl: thumbDataUrl || highResDataUrl,
                filename: fileName || getDownloadFilename('lip_preview'),
                timeStr: timeStr,
                compareLabel: colorLabel,
                // 안내문구 배너를 뺀 '그림만' 의 가로/세로 비 (비교 보기에서 잘라낸다)
                aspect: canvas.width / Math.max(1, canvas.height)
            };

            historyItems.unshift(item);
            if (historyItems.length > MAX_HISTORY_ITEMS) {
                historyItems.pop();
            }

            saveHistoryToStorage();
            renderHistoryCards();
            if (window.__blHistory && window.__blHistory.onChange) window.__blHistory.onChange();
            showToast('📸 상담 히스토리에 2열 카드로 보관되었습니다.');
        }

        /* 모바일 레이어(mobile-ui.js)가 '비교 보기'와 '전체 저장'에 쓰도록
           히스토리를 넘겨준다. 히스토리 자체는 여기서만 관리한다. */
        window.__blHistory = {
            items: function () { return historyItems.slice(); },
            download: function (item) { downloadHistoryItem(item); },
            // 비교의 '시술 전' 은 언제나 처음 불러온 맨얼굴이다.
            // bg_b64 는 눈썹 작업이 얹힌 사진일 수 있다.
            photo: function () { return CFG.orig_b64 || CFG.bg_b64; },
            onChange: null            // 항목이 바뀌면 모바일 레이어가 받는다
        };

        function downloadHistoryItem(item) {
            if (!item) return;
            const src = item.dataUrl || item.thumbUrl;
            if (!src) return;
            const fileName = item.filename || getDownloadFilename('lip_preview');
            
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

        function renderHistoryCards() {
            const historyList = document.getElementById('historyList');
            const historyCount = document.getElementById('historyCount');
            if (!historyList || !historyCount) return;

            historyCount.innerText = historyItems.length + '개 저장됨';

            if (historyItems.length === 0) {
                historyList.innerHTML = `
                    <div class="history-empty" id="historyEmpty">
                        <span>✨ [립 결과 다운로드] 버튼을 누르면 이곳에 1행 2열 큰 카드 형태로 최대 16개 이상 결과물이 자동 누적 보관됩니다. (클릭 시 확대 및 재다운로드 가능)</span>
                    </div>
                `;
                notifyHeight();
                return;
            }

            historyList.innerHTML = '';
            historyItems.forEach((item, idx) => {
                const card = document.createElement('div');
                card.className = 'history-card';

                // 1. 세로로 꽉 차는 큰 썸네일 래퍼 (검은 음영 제로)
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

                // 2. 카드 정보 바 (선택된 디자인 이름 & 컬러 & 오버립 수치)
                const infoDiv = document.createElement('div');
                infoDiv.className = 'history-card-info';
                infoDiv.innerHTML = `
                    <span class="history-card-tag" style="background:${item.color || '#E25B6F'}22; border-color:${item.color || '#E25B6F'}; color:#FFF;">💋 ${item.designName || item.tagText}</span>
                    <span class="history-card-time">🕒 ${item.timeStr} <strong style="color:#D4AF37; margin-left:4px;">#${historyItems.length - idx}</strong></span>
                `;
                card.appendChild(infoDiv);

                // 3. 카드 하단 액션 버튼 (팝업 확대 / 다운로드)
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

        function openHistoryModal(item, triggerElem) {
            currentModalItem = item;
            const modal = document.getElementById('historyModal');
            const modalImg = document.getElementById('modalImg');
            const modalTitle = document.getElementById('modalTitle');
            const modalContent = modal ? modal.querySelector('.history-modal-content') : null;
            if (!modal || !modalImg || !modalTitle) return;

            modalImg.src = item.dataUrl || item.thumbUrl;
            modalTitle.innerHTML = '💋 ' + (item.designName || item.tagText) + 
                                   ' <span style="font-size:0.85rem; color:#A89F91; font-weight:normal; margin-left:8px;">(🕒 ' + item.timeStr + ' / 오버립: 상+' + (item.upperOver||0) + 'px | 하+' + (item.lowerOver||0) + 'px)</span>';
            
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

        document.getElementById('btnCloseModal').onclick = closeHistoryModal;
        document.getElementById('btnModalClose').onclick = closeHistoryModal;
        document.getElementById('modalOverlay').onclick = closeHistoryModal;
        window.addEventListener('keydown', function(e) {
            if (e.key === 'Escape') closeHistoryModal();
        });

        document.getElementById('btnModalDownload').onclick = function() {
            if (currentModalItem) {
                downloadHistoryItem(currentModalItem);
            }
        };

        const btnLipModalOpenTab = document.getElementById('btnModalOpenTab');
        if (btnLipModalOpenTab) {
            btnLipModalOpenTab.onclick = function() {
                if (currentModalItem && (currentModalItem.dataUrl || currentModalItem.thumbUrl)) {
                    const w = window.open('', '_blank');
                    if (w) {
                        const imgSrc = currentModalItem.dataUrl || currentModalItem.thumbUrl;
                        w.document.write('<!DOCTYPE html><html><head><title>Lip Preview Studio - ' + (currentModalItem.tagText || '결과물') + '</title><style>body{margin:0;background:#111;display:flex;justify-content:center;align-items:center;min-height:100vh;}img{max-width:100%;height:auto;box-shadow:0 0 30px rgba(0,0,0,0.8);}</style></head><body><img src="' + imgSrc + '"></body></html>');
                        w.document.close();
                    } else {
                        window.open(currentModalItem.dataUrl || currentModalItem.thumbUrl, '_blank');
                    }
                }
            };
        }

        document.getElementById('btnClearHistory').onclick = async function() {
            if (historyItems.length === 0) return;
            if (await (window.pmusConfirm || window.confirm)('저장된 립 디자인 히스토리 내역을 모두 비우시겠습니까?')) {
                historyItems.length = 0;
                syncGlobalMemoryCache([]);
                try {
                    sessionStorage.removeItem(STORAGE_KEY);
                } catch(e) {}
                renderHistoryCards();
            }
        };



        // 💾 다운로드 & 히스토리 저장 액션
        function exportAndSaveLip(isDownloadOnly = false) {
            const exportCanvas = document.createElement('canvas');
            const w = canvas.width;
            const h = canvas.height;
            const footerH = Math.max(56, Math.round(h * 0.075));
            exportCanvas.width = w;
            exportCanvas.height = h + footerH;
            const eCtx = exportCanvas.getContext('2d');

            eCtx.fillStyle = '#181614';
            eCtx.fillRect(0, 0, w, h + footerH);
            eCtx.drawImage(canvas, 0, 0, w, h);
            stampShop(eCtx, w, h);
            renderWatermark(eCtx, w, h, footerH);

            const fileName = getDownloadFilename('lip_preview');
            const highResDataUrl = exportCanvas.toDataURL('image/png', 1.0);
            const thumbDataUrl = createOptimizedThumbnail(exportCanvas, 720);
                // 히스토리에는 JPEG 으로 담는다. PNG 원본은 한 장에 2.5MB 라
                // 여러 장 쌓이면 그것만으로 수십 MB 다. 내려받는 파일은 PNG 그대로다.
            const histDataUrl = exportCanvas.toDataURL('image/jpeg', 0.92);
            const histFileName = fileName.split('.png').join('.jpg');

            if (isDownloadOnly) {
                const link = document.createElement('a');
                link.download = fileName;
                link.href = highResDataUrl;
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
            }

            addHistoryItem(histDataUrl, histFileName, thumbDataUrl);
            exportCanvas.width = 0; exportCanvas.height = 0;   // 큰 캔버스 즉시 반납
        }

        const btnDownloadAfter = document.getElementById('btnDownloadAfter');
        if (btnDownloadAfter) {
            btnDownloadAfter.onclick = function() {
                exportAndSaveLip(true);
            };
        }

        function notifyHeight() {
            try {
                const h = document.documentElement.scrollHeight || document.body.scrollHeight;
                window.parent.postMessage({ type: 'streamlit:setFrameHeight', height: h + 40 }, '*');
                if (window.frameElement) {
                    window.frameElement.style.height = (h + 40) + 'px';
                }
            } catch(e) {}
        }
        window.addEventListener('resize', notifyHeight);

        let isLipInitialized = false;
        function initLipCanvas() {
            if (bgImg.naturalWidth && bgImg.naturalHeight) {
                canvas.width = bgImg.naturalWidth;
                canvas.height = bgImg.naturalHeight;
            } else if (!canvas.width || canvas.width < 10) {
                canvas.width = CFG.img_w;
                canvas.height = CFG.img_h;
            }
            if (!isLipInitialized) {
                isLipInitialized = true;
                syncSliders();
            }
            renderCanvas();
            renderHistoryCards();
            notifyHeight();
        }

        function loadHistory() {
            renderHistoryCards();
        }

        // ── 다문 입인데 안쪽 선이 벌어져 잡힌 경우 (2026-11-29 원장님) ─────────────────────
        // 얼굴 인식이 입 다문 사진에서도 윗입술 · 아랫입술 안쪽 선을 조금 떨어뜨려 잡을 때가 있다. 그러면 두 선 사이 띠가
        // '입안' 으로 남아 틴트가 칠해지지 않고, 입술 가운데가 비어 보인다. 사진에서 그 틈의 색을 보아
        // 입술 살과 같으면(치아처럼 밝지도, 입안처럼 어둡지도 않으면) 다문 입으로 보고 두 안쪽 선을 가운데에서 맞붙인다.
        function closeLipGapIfClosed(img) {
            try {
                if (upperInnerRawPts.length < 2 || lowerInnerRawPts.length < 2 || upperRawPts.length < 2 || lowerRawPts.length < 2) return false;
                const w = canvas.width || CFG.img_w, h = canvas.height || CFG.img_h;
                const ui = computeOpenSpline(upperInnerRawPts, 35), li = computeOpenSpline(lowerInnerRawPts, 35);
                const uo = computeOpenSpline(upperRawPts, 45), lo = computeOpenSpline(lowerRawPts, 45);
                if (ui.length !== li.length || ui.length < 3) return false;
                let maxGap = 0;
                for (let i = 0; i < ui.length; i++) maxGap = Math.max(maxGap, li[i][1] - ui[i][1]);
                if (maxGap < 2) return false;                                   // 이미 붙어 있다
                let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
                uo.concat(lo).forEach((p) => { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); });
                const bx = Math.max(0, Math.floor(x0) - 2), by = Math.max(0, Math.floor(y0) - 2);
                const bw = Math.min(w, Math.ceil(x1) + 2) - bx, bh = Math.min(h, Math.ceil(y1) + 2) - by;
                if (bw < 8 || bh < 4) return false;
                const mk = () => { const c = document.createElement('canvas'); c.width = bw; c.height = bh; const g = c.getContext('2d', { willReadFrequently: true }); g.translate(-bx, -by); return g; };
                const poly = (g, pts) => { g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]); g.closePath(); g.fill(); };
                const pg = mk(); pg.drawImage(img, 0, 0, w, h);
                const P = pg.getImageData(0, 0, bw, bh).data;
                const lg = mk(); lg.fillStyle = '#fff';
                poly(lg, uo.concat(ui.slice().reverse())); poly(lg, li.concat(lo.slice().reverse()));
                const LM = lg.getImageData(0, 0, bw, bh).data;
                const gg = mk(); gg.fillStyle = '#fff'; poly(gg, ui.concat(li.slice().reverse()));
                const GM = gg.getImageData(0, 0, bw, bh).data;
                const lab = [0, 0, 0], lL = [], lA = [], lB = [];
                for (let i = 0, N = bw * bh; i < N; i++) {
                    if (LM[i * 4 + 3] < 200 || GM[i * 4 + 3] > 20) continue;
                    labOf(P[i * 4], P[i * 4 + 1], P[i * 4 + 2], lab); lL.push(lab[0]); lA.push(lab[1]); lB.push(lab[2]);
                }
                if (lL.length < 30) return false;
                const Lm = medianOf(lL), Am = medianOf(lA), Bm = medianOf(lB);
                let tot = 0, like = 0, teethN = 0;
                for (let i = 0, N = bw * bh; i < N; i++) {
                    if (GM[i * 4 + 3] < 200) continue;
                    tot++;
                    labOf(P[i * 4], P[i * 4 + 1], P[i * 4 + 2], lab);
                    const teeth = lab[0] > Lm + 18 && Math.hypot(lab[1], lab[2]) < 16;
                    if (teeth) teethN++;
                    const inside = lab[0] < Lm - 26;
                    if (!teeth && !inside && Math.hypot(lab[1] - Am, lab[2] - Bm) < 20) like++;
                }
                window.__lipGap = { closed: false, gap: Math.round(maxGap), like: tot ? Math.round(like / tot * 100) : -1 };
                if (tot < 12 || like / tot < 0.6 || teethN / tot > 0.12) return false;   // 치아 · 입안이 보이는 벌린 입 (치아가 조금이라도 보이면)
                const mid = ui.map((p, i) => [(p[0] + li[i][0]) / 2, (p[1] + li[i][1]) / 2]);
                const pick = [];
                for (let k = 0; k <= 8; k++) pick.push(mid[Math.round(k * (mid.length - 1) / 8)].slice());
                upperInnerRawPts.length = 0; pick.forEach((p) => upperInnerRawPts.push(p.slice()));
                lowerInnerRawPts.length = 0; pick.forEach((p) => lowerInnerRawPts.push(p.slice()));
                initialUpperInnerPts = JSON.parse(JSON.stringify(upperInnerRawPts));
                initialLowerInnerPts = JSON.parse(JSON.stringify(lowerInnerRawPts));
                window.__lipGap = { closed: true, gap: Math.round(maxGap), like: Math.round(like / tot * 100) };
                return true;
            } catch (e) { console.warn('closeLipGapIfClosed', e); return false; }
        }

        bgImg.onload = function() {
            closeLipGapIfClosed(bgImg);
            initLipCanvas();
            renderCanvas();
            requestRender();
        };
        bgImg.onerror = function(e) {
            console.error("Failed to load customer image into Lip Studio", e);
        };
        bgImg.src = CFG.bg_b64;
        // 이어 그릴 밑그림이 없으면 맨얼굴과 배경이 같은 사진이다.
        // 그때 두 번 풀어 두면 사진 한 장 분량(수 MB)을 괜히 더 쓴다.
        // (bgImg.onload 는 캔버스 크기를 잡는 일까지 하므로 덮어쓰면 안 된다)
        if (CFG.orig_b64 && CFG.orig_b64 !== CFG.bg_b64) {
            // 맨얼굴이 늦게 도착하면 '시술 전' 이 잠깐 배경으로 그려진다.
            // 도착하는 즉시 캐시를 비우고 다시 그려 그 틈을 없앤다.
            origImg.onload = function () {
                warpCache.key = "";
                requestRender();
            };
            origImg.src = CFG.orig_b64;
        } else {
            origImg = bgImg;
        }

        // ── 다른 부위로 넘겨줄 그림 굽기 ──────────────────────────────
        // 맨얼굴 위에 '지금 이 입술만' 얹은 한 장을 만든다. 눈썹을 편집할 때
        // 이 그림이 배경이 되어 두 시술이 한 화면에 같이 보인다.
        //
        // 사진 확대·이동은 잠시 되돌린다. 그것까지 구워 넣으면 눈썹 쪽 좌표와
        // 어긋나 두 작업이 서로 다른 자리에 놓인다.
        window.__blCapture = function () {
            const pz = curImgZoom, px = curImgPanX, py = curImgPanY;
            const pv = viewMode, pb = captureBg, pk = warpCache.key;
            try {
                if (origImg.complete && (origImg.naturalWidth || origImg.width) > 0) {
                    captureBg = origImg;
                }
                curImgZoom = 100; curImgPanX = 0; curImgPanY = 0;
                viewMode = 'after';
                warpCache.key = '';          // 배경이 바뀌었으니 부풀린 조각도 다시
                renderCanvas();
                // toDataURL 은 실패해도 예외 없이 "data:," 를 주는 기기가 있다.
                // 그대로 넘기면 2차 편집이 백지로 시작한다.
                const url = canvas.toDataURL('image/jpeg', 0.92);
                return (url && url.length > 128) ? url : null;
            } catch (e) {
                console.warn('입술 굽기 실패', e);
                return null;
            } finally {
                captureBg = pb; curImgZoom = pz; curImgPanX = px; curImgPanY = py;
                viewMode = pv; warpCache.key = '';
                renderCanvas();
            }
        };

        if (bgImg.complete && (bgImg.naturalWidth || bgImg.width) > 0) {
            initLipCanvas();
        }

        // 페이지 로드 시 즉시 초기화 실행
        initLipCanvas();
        setTimeout(initLipCanvas, 30);
        setTimeout(initLipCanvas, 120);
        setTimeout(initLipCanvas, 350);
        setTimeout(initLipCanvas, 800);
        setTimeout(notifyHeight, 200);
        setTimeout(notifyHeight, 800);
    })();
