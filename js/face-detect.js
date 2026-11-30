/**
 * face-detect.js
 * =========================================================================
 * app.py 의 파이썬 얼굴/입술 인식 로직을 브라우저용으로 1:1 포팅한 모듈.
 *
 *   Python                          →  JavaScript
 *   ---------------------------------------------------------------
 *   mediapipe.solutions.face_mesh   →  @mediapipe/tasks-vision FaceLandmarker
 *   detect_face_landmarks()         →  detectEyeCenters()
 *   detect_lip_landmarks()          →  detectLipLandmarks()
 *   smooth_closed_contour()         →  smoothClosedContour()
 *   smooth_landmark_curve()         →  smoothLandmarkCurve()
 *
 * 랜드마크 인덱스는 FaceMesh 478점 표준으로 데스크톱판과 완전히 동일합니다.
 * 모델·WASM 모두 로컬 번들이라 인터넷 없이 동작합니다.
 * =========================================================================
 */

import { FaceLandmarker, FilesetResolver, ImageSegmenter } from "../vendor/vision_bundle.mjs";

// ── 랜드마크 인덱스 (app.py 와 동일) ──────────────────────────────────────
const LEFT_EYE_PTS  = [33, 133, 159, 145];
const RIGHT_EYE_PTS = [362, 263, 386, 374];

// 눈썹 (위·아래 줄을 합쳐 한 쪽당 10점). 화면 기준 왼쪽/오른쪽이다.
const BROW_L_IDX = [70, 63, 105, 66, 107, 46, 53, 52, 65, 55];
const BROW_R_IDX = [300, 293, 334, 296, 336, 276, 283, 282, 295, 285];
// 눈썹 앞머리 기준 — 앞눈꼬리(눈 안쪽 끝). 화면 기준 왼쪽/오른쪽.
// 처음엔 콧등 옆면(193/417)으로 했다가 원장님이 "보통 앞눈꼬리에서 시작한다"고 해서 바꿨다.
const HEAD_ANCHOR_L = 133;
const HEAD_ANCHOR_R = 362;

const UPPER_OUTER_IDX = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291];
const LOWER_OUTER_IDX = [291, 375, 321, 405, 314, 17, 84, 181, 91, 146, 61];
const UPPER_INNER_IDX = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308];
const LOWER_INNER_IDX = [308, 324, 318, 402, 317, 14, 87, 178, 88, 95, 78];

let _landmarker = null;
let _loadingPromise = null;
let _delegate = null;        // 실제로 쓰이고 있는 가속 방식 ("GPU" | "CPU")
let _engineError = null;     // 엔진을 아예 못 세운 경우의 사유

/** 지금 인식 엔진이 어떤 상태인지. (기기별 문제를 확인할 때 쓴다) */
export function engineStatus() {
    return { ready: !!_landmarker, delegate: _delegate, error: _engineError };
}

async function createLandmarker(delegate) {
    const fileset = await FilesetResolver.forVisionTasks("./vendor/wasm");
    return FaceLandmarker.createFromOptions(fileset, {
        baseOptions: {
            modelAssetPath: "./models/face_landmarker.task",
            delegate: delegate,
        },
        runningMode: "IMAGE",
        numFaces: 1,
        outputFaceBlendshapes: false,
        outputFacialTransformationMatrixes: false,
    });
}

/**
 * FaceLandmarker 를 1회만 로드하고 재사용합니다.
 *
 * GPU 가속은 기기·드라이버를 많이 탄다. 같은 안드로이드라도 어떤 폰은
 * GPU 경로가 통째로 실패해서 얼굴이 하나도 안 잡힌다. 그래서 GPU 가
 * 안 되면 CPU(XNNPACK)로 한 번 더 세운다. CPU 는 조금 느릴 뿐
 * 거의 모든 기기에서 동작한다.
 */
export async function initFaceLandmarker(onProgress) {
    if (_landmarker) return _landmarker;
    if (_loadingPromise) return _loadingPromise;

    _loadingPromise = (async () => {
        if (onProgress) onProgress("얼굴 인식 엔진 로딩 중...");
        if (_cpuRemembered()) {
            // 지난번에 'GPU 는 못 찾고 CPU 는 찾은' 기기 — 처음부터 CPU
            _landmarker = await createLandmarker("CPU");
            _delegate = "CPU";
        } else {
            try {
                _landmarker = await createLandmarker("GPU");
                _delegate = "GPU";
            } catch (gpuErr) {
                console.warn("GPU 가속 실패 — CPU 로 다시 시도합니다.", gpuErr);
                if (onProgress) onProgress("얼굴 인식 엔진 준비 중 (CPU)...");
                _landmarker = await createLandmarker("CPU");
                _delegate = "CPU";
            }
        }
        _engineError = null;
        if (onProgress) onProgress("준비 완료");
        return _landmarker;
    })();

    try {
        return await _loadingPromise;
    } catch (e) {
        _loadingPromise = null;
        _engineError = e && e.message ? e.message : String(e);
        throw e;
    }
}

let _cpuRetried = false;

// ── GPU 가 '오류 없이' 얼굴을 하나도 못 찾는 기기 (2026-11-06 현장, 안드로이드 10 · 8GB) ──
// 엔진은 GPU 로 잘 섰다고 하고, 인식도 터지지 않는데 결과가 늘 '얼굴 없음' 이었다.
// 촬영 안내 0/90, 사진 인식도 실패 → 눈썹 자리를 못 재 '기존 눈썹 진하기' 가 듣지 않았다.
// 그래서 GPU 로 한 번도 얼굴을 못 찾은 채 '없음' 이 나오면, **같은 그림**을 CPU 로 한 번 더 본다.
//
// Build 158 은 못 찾으면 바로 CPU 로 갈아타고, 그 뒤 얼굴을 찾으면 기기를 'CPU' 로 기억했다.
// 그러면 멀쩡한 폰도 카메라를 켜고 3초쯤 얼굴을 안 비추거나 얼굴 없는 사진을 한 장 넣은 것만으로
// 영영 느린 CPU 로 굳는다 (2026-11-10 다시 살펴보다 찾음). 얼굴이 없어서 못 찾은 것과 GPU 가
// 고장이라 못 찾은 것을 가르려면 같은 그림으로 견줘야 한다:
//   · CPU 는 찾았다 → GPU 가 못 보는 기기. CPU 로 바꾸고 기억한다.
//   · CPU 도 못 찾았다 → 그냥 얼굴이 없는 그림. GPU 를 그대로 둔다.
// CPU 엔진을 세우는 데 1초쯤 걸리므로 한 번 켠 동안 몇 번만 해 본다.
const CPU_KEY = "pmus.faceEngine";
// 158 이 잘못 굳혀 놓았을 수 있는 옛 기억은 지운다 — 정말 GPU 가 안 되는 기기는 첫 사진에서 다시 기억된다
try { localStorage.removeItem("pmus.faceDelegate"); } catch (e) { /* 저장소를 못 쓰는 창 */ }
let _gpuEverFound = false;   // 이번에 GPU 로 얼굴을 한 번이라도 찾았나 (찾았으면 GPU 는 멀쩡하다)
let _probesLeft = 4;         // CPU 로 견줘 볼 수 있는 남은 횟수
let _probing = false;
let _poseMiss = 0;           // 촬영 안내에서 연달아 못 찾은 수
let _nextPoseProbe = 30;     // 이만큼 연달아 못 찾으면 견줘 본다 (약 3초 · 그다음은 점점 드물게)

function _cpuRemembered() {
    try { return localStorage.getItem(CPU_KEY) === "CPU"; } catch (e) { return false; }
}
function _rememberCpu() {
    try { localStorage.setItem(CPU_KEY, "CPU"); } catch (e) { /* 저장 못 해도 이번엔 된다 */ }
}
/** 얼굴을 찾았을 때 부른다 */
function _noteFound() {
    _poseMiss = 0;
    _nextPoseProbe = 30;
    if (_delegate === "GPU") _gpuEverFound = true;
}
/**
 * GPU 가 방금 못 찾은 그림을 CPU 로 다시 본다. run 은 '지금 엔진으로 그 그림을 보는' 함수.
 * CPU 가 찾으면 그 결과를 돌려주고 엔진을 CPU 로 굳힌다. 못 찾으면 GPU 로 되돌리고 null.
 */
async function _probeOnCpu(run) {
    if (_delegate !== "GPU" || _gpuEverFound || _probing || _probesLeft <= 0) return null;
    _probesLeft--;
    _probing = true;
    const gpu = _landmarker;
    let cpu = null, got = null;
    try {
        cpu = await createLandmarker("CPU");
        _landmarker = cpu;
        _delegate = "CPU";
        got = await run();
    } catch (e) {
        console.warn("얼굴 인식: CPU 로 견줘 보지 못함", e);
    }
    _probing = false;
    if (got) {
        try { if (gpu && gpu.close) gpu.close(); } catch (x) {}
        _rememberCpu();
        _engineError = "GPU 가 못 찾은 얼굴을 CPU 가 찾음 → CPU 로 바꿈 (이 기기는 기억함)";
        console.warn("얼굴 인식:", _engineError);
        return got;
    }
    try { if (cpu && cpu.close) cpu.close(); } catch (x) {}
    _landmarker = gpu;
    _delegate = "GPU";
    return null;
}

/**
 * 내부 공용: 이미지에서 478개 랜드마크를 뽑습니다.
 *
 * 얼굴이 없어도, 엔진이 이 기기에서 안 돌아가도 **예외를 던지지 않고**
 * null 을 돌려준다. 부르는 쪽은 그때 기본 모양으로 넘어가면 된다.
 * 예전에는 여기서 던진 예외가 그대로 올라가 시뮬레이터가 아예 안 열렸다.
 */
/**
 * 인식 결과가 말이 되는 좌표인지 본다.
 *
 * 갤럭시 S25 엣지에서 인식은 '성공' 하는데 좌표가 0~1 이 아니라 x≈219,
 * y≈-54 로 나왔다. 그 값으로 눈썹 자리를 잡으니 사진 밖 23만 픽셀
 * 지점에 그려져서, 오류 한 줄 없이 눈썹만 안 보였다. 입술도 같은 이유로
 * 색이 화면 밖에 칠해지고 있었다.
 *
 * 정규화 좌표는 얼굴이 화면 밖으로 조금 나가도 -0.5~1.5 안에 있다.
 * 그 밖이면 얼굴을 못 찾은 것보다 나쁘다 — 못 찾으면 기본 자리로
 * 넘어가기라도 하는데, 이상한 값은 그대로 믿고 쓰기 때문이다.
 */
function _looksSane(marks) {
    if (!marks || marks.length < 100) return false;
    // 478 점을 다 보면 느리다. 고르게 흩어진 스물 몇 점이면 충분하다.
    const step = Math.max(1, Math.floor(marks.length / 24));
    for (let i = 0; i < marks.length; i += step) {
        const m = marks[i];
        if (!m || !isFinite(m.x) || !isFinite(m.y)) return false;
        if (m.x < -0.5 || m.x > 1.5 || m.y < -0.5 || m.y > 1.5) return false;
    }
    return true;
}

/** 이상한 좌표를 진단 화면에 남길 수 있게 한 줄로 요약한다. */
function _describe(marks) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < marks.length; i += 17) {
        const m = marks[i];
        if (!m) continue;
        if (m.x < x0) x0 = m.x;
        if (m.x > x1) x1 = m.x;
        if (m.y < y0) y0 = m.y;
        if (m.y > y1) y1 = m.y;
    }
    const r = (v) => (isFinite(v) ? Math.round(v * 100) / 100 : "?");
    return "x " + r(x0) + "~" + r(x1) + " · y " + r(y0) + "~" + r(y1) + " (0~1 이어야 함)";
}

/** 세워 둔 엔진을 내리고 CPU 로 다시 세운다. */
async function _rebuildOnCpu() {
    if (_landmarker && _landmarker.close) { try { _landmarker.close(); } catch (x) {} }
    _landmarker = null;
    _loadingPromise = null;
    _landmarker = await createLandmarker("CPU");
    _delegate = "CPU";
}

/** 넣어 준 그림 한 장으로 한 번만 본다. 못 찾으면 null. */
async function _detectOnce(imgEl) {
    // 빈 문자열이면 '얼굴이 없었다', 채워져 있으면 '엔진이 이상하다'.
    // 뒤쪽만 CPU 로 다시 본다.
    let trouble = "";
    try {
        const lm = await initFaceLandmarker();
        const res = lm.detect(imgEl);
        if (!res || !res.faceLandmarks || res.faceLandmarks.length === 0) return null;
        const marks = res.faceLandmarks[0];
        if (_looksSane(marks)) { _noteFound(); return marks; }
        trouble = "좌표가 이상함 — " + _describe(marks);
        console.warn("얼굴 인식", trouble);
    } catch (e) {
        console.warn("얼굴 인식 실패", e);
        trouble = (e && e.message) ? e.message : String(e);
    }

    // GPU 로 세운 엔진이 정작 인식할 때 터지거나, 터지지는 않고 엉뚱한
    // 좌표를 돌려주는 기기가 있다. 딱 한 번 CPU 로 다시 세워 본다.
    if (!_cpuRetried && _delegate !== "CPU") {
        _cpuRetried = true;
        _engineError = "GPU: " + trouble + " → CPU 로 다시 세움";
        try {
            await _rebuildOnCpu();
            const res = _landmarker.detect(imgEl);
            if (!res || !res.faceLandmarks || res.faceLandmarks.length === 0) return null;
            const marks = res.faceLandmarks[0];
            if (_looksSane(marks)) { _rememberCpu(); _noteFound(); return marks; }
            _engineError = "GPU·CPU 모두 좌표가 이상함 — " + _describe(marks);
            console.warn("CPU 로도", _engineError);
        } catch (e2) {
            console.warn("CPU 재시도도 실패", e2);
            _engineError = "GPU: " + trouble + " / CPU: "
                         + ((e2 && e2.message) ? e2.message : String(e2));
        }
    } else if (trouble) {
        _engineError = (_delegate || "엔진") + ": " + trouble;
    }
    return null;
}

/** 그림을 다른 모양으로 다시 그려 준다. 실패하면 null (메모리가 모자란 경우 등). */
function _redraw(imgEl, w, h, drawer) {
    try {
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(w));
        c.height = Math.max(1, Math.round(h));
        drawer(c.getContext("2d"), c.width, c.height);
        return c;
    } catch (e) {
        return null;
    }
}

/**
 * 얼굴 찾기. 한 번에 못 찾으면 그림을 바꿔 가며 몇 번 더 본다.
 *
 * 같은 사진인데 기기에 따라 되고 안 되는 일이 있었다. 인식 모델은 넣어 준
 * 그림을 정해진 크기로 줄여 보는데, 그 줄이는 방식이 기기마다 달라 얼굴이
 * 화면을 꽉 채우거나 아주 클 때 놓치는 경우가 있다.
 *
 *   1) 받은 그대로
 *   2) 긴 변 640px 로 줄여서 — 너무 큰 그림에서 놓치는 경우
 *   3) 80% 로 줄여 여백을 두르고 — 얼굴이 화면을 꽉 채워 놓치는 경우
 *
 * 2·3 은 좌표계가 달라지므로 원본 기준으로 되돌려 돌려준다.
 * 한 번에 찾으면 2·3 은 아예 하지 않는다 (평소에는 느려지지 않는다).
 */
async function _detect(imgEl) {
    const got = await _detectTries(imgEl);
    if (got) return got;
    return _probeOnCpu(() => _detectTries(imgEl));
}

async function _detectTries(imgEl) {
    const first = await _detectOnce(imgEl);
    if (first) return first;

    const w = imgEl.naturalWidth || imgEl.width;
    const h = imgEl.naturalHeight || imgEl.height;
    if (!w || !h) return null;

    // ── 2) 작게 줄여서 ──
    const long = Math.max(w, h);
    if (long > 720) {
        const k = 640 / long;
        const small = _redraw(imgEl, w * k, h * k, (x, cw, ch) => {
            x.drawImage(imgEl, 0, 0, cw, ch);
        });
        if (small) {
            const got = await _detectOnce(small);
            small.width = 0; small.height = 0;
            if (got) {
                console.info("얼굴 인식: 축소본에서 찾음");
                return got;          // 정규화 좌표라 그대로 쓸 수 있다
            }
        }
    }

    // ── 3) 여백을 둘러서 ──
    const PAD = 0.8;                 // 그림을 80% 로 넣고 둘레를 비운다
    const padded = _redraw(imgEl, w, h, (x, cw, ch) => {
        x.fillStyle = "#7a7a7a";     // 검정·흰색보다 살빛에 덜 간섭한다
        x.fillRect(0, 0, cw, ch);
        x.drawImage(imgEl, cw * (1 - PAD) / 2, ch * (1 - PAD) / 2, cw * PAD, ch * PAD);
    });
    if (padded) {
        const got = await _detectOnce(padded);
        padded.width = 0; padded.height = 0;
        if (got) {
            console.info("얼굴 인식: 여백을 두른 뒤 찾음");
            const off = (1 - PAD) / 2;
            return got.map((m) => ({
                x: (m.x - off) / PAD,
                y: (m.y - off) / PAD,
                z: m.z,
            }));
        }
    }

    return null;
}

/**
 * 얼굴만 잘라 한 번 더 인식한다.
 *
 * 인식 모델은 넣어 준 그림을 정해진 크기로 줄여서 본다. 상반신까지 나온
 * 사진에서는 입이 그 안에서 얼마 안 되는 자리를 차지해, 인중선(입술산)처럼
 * 작은 굴곡이 뭉개진 채로 나온다.
 * 1차로 얼굴 자리를 잡고, 그 얼굴만 잘라 다시 넣으면 같은 크기를 얼굴에만
 * 쓰게 되어 훨씬 촘촘한 좌표가 나온다.
 *
 * 얼굴이 이미 사진을 거의 채우고 있으면 두 번 볼 이유가 없어 그대로 쓴다.
 * 2차가 실패해도 1차 결과를 돌려준다 — 정밀도는 '있으면 좋은 것'이다.
 *
 * @returns 원본 사진 기준으로 정규화된 랜드마크 배열 (0~1)
 */
async function _detectFine(imgEl) {
    const first = await _detect(imgEl);
    if (!first) return null;

    const w = imgEl.naturalWidth || imgEl.width;
    const h = imgEl.naturalHeight || imgEl.height;

    let minX = 1, minY = 1, maxX = 0, maxY = 0;
    for (let i = 0; i < first.length; i++) {
        const m = first[i];
        if (m.x < minX) minX = m.x;
        if (m.x > maxX) maxX = m.x;
        if (m.y < minY) minY = m.y;
        if (m.y > maxY) maxY = m.y;
    }

    const padX = (maxX - minX) * 0.14, padY = (maxY - minY) * 0.14;
    const x0 = Math.max(0, Math.floor((minX - padX) * w));
    const y0 = Math.max(0, Math.floor((minY - padY) * h));
    const x1 = Math.min(w, Math.ceil((maxX + padX) * w));
    const y1 = Math.min(h, Math.ceil((maxY + padY) * h));
    const cw = x1 - x0, ch = y1 - y0;

    // 얼굴이 이미 크게 잡혀 있거나 잘라낼 것이 없으면 그대로
    if (cw < 64 || ch < 64 || (cw > w * 0.85 && ch > h * 0.85)) return first;

    let second = null;
    const c = document.createElement("canvas");
    try {
        c.width = cw; c.height = ch;
        c.getContext("2d").drawImage(imgEl, x0, y0, cw, ch, 0, 0, cw, ch);
        second = await _detect(c);
    } catch (e) {
        console.warn("2차 인식 건너뜀", e);
    } finally {
        c.width = 0; c.height = 0;              // 저사양 기기에서 바로 반납
    }
    if (!second || second.length !== first.length) return first;

    // 잘라낸 좌표계 → 원본 사진 좌표계
    return second.map((m) => ({
        x: (x0 + m.x * cw) / w,
        y: (y0 + m.y * ch) / h,
        z: m.z,
    }));
}

const r1 = (v) => Math.round(v * 10) / 10;   // 파이썬 round(x, 1) 과 동일
const r4 = (v) => Math.round(v * 10000) / 10000;

/**
 * 좌/우 눈 중심 좌표 검출.
 * Python detect_face_landmarks() 대응.
 * @returns {{left:{x,y}, right:{x,y}} | null}
 */
export async function detectEyeCenters(imgEl) {
    const geo = await detectFaceGeometry(imgEl);
    return geo ? geo.eyes : null;
}

/**
 * 얼굴이 얼마나 삐뚤게 찍혔는지 (2026-11-01 — 찍을 때 좌우 대칭 맞추기가 어렵다는 현장 의견).
 *
 *   roll  = 바깥 눈꼬리 두 점(33 · 263)을 이은 선의 기울기(도). 0 이면 수평.
 *   yaw   = 코끝(1)이 양 볼 끝(234 · 454) 사이 어디에 있나. 0 이 정면,
 *           ±1 이 볼 끝. 고개를 돌리면 한쪽 눈썹이 짧아 보여 디자인이 짝짝이로 보인다.
 *   cx · cy · size = 얼굴 가운데와 폭 (사진 폭에 대한 비율) — 거리 · 자리 안내에 쓴다.
 *
 * 위아래 숙임은 재지 않는다. 사람마다 코 길이가 달라 기준을 세울 수 없고,
 * 좌우 대칭에는 거의 영향이 없다.
 */
function poseOf(marks, w, h) {
    const P = (i) => ({ x: marks[i].x * w, y: marks[i].y * h });
    const eL = P(33), eR = P(263), nose = P(1), cL = P(234), cR = P(454), top = P(10), chin = P(152);
    // 좌우는 눈 선 방향으로 잰다. 그냥 가로(x)로 재면 고개만 기울여도
    // 코끝이 옆으로 밀려 '돌아갔다' 로 잘못 본다.
    const el = Math.hypot(eR.x - eL.x, eR.y - eL.y) || 1;
    const ux = (eR.x - eL.x) / el, uy = (eR.y - eL.y) / el;
    const along = (p) => (p.x - cL.x) * ux + (p.y - cL.y) * uy;
    const span = along(cR);
    return {
        roll: (Math.atan2(eR.y - eL.y, eR.x - eL.x) * 180) / Math.PI,
        yaw: span > 1 ? (along(nose) / span - 0.5) * 2 : 0,
        cx: (cL.x + cR.x) / 2 / w,
        cy: (top.y + chin.y) / 2 / h,
        size: Math.hypot(cR.x - cL.x, cR.y - cL.y) / w,
        eyeL: { x: eL.x / w, y: eL.y / h },
        eyeR: { x: eR.x / w, y: eR.y / h },
    };
}

/**
 * 촬영 화면에서 쓰는 빠른 자세 확인. 작은 그림 한 장으로 한 번만 본다
 * (다시 해 보기 · CPU 재시도 없음 — 다음 장면에서 또 보면 된다).
 * 엔진이 없거나 얼굴이 없으면 null.
 */
export async function detectPose(src) {
    const p = await _poseOnce(src);
    if (p) { _noteFound(); return p; }
    if (++_poseMiss >= _nextPoseProbe) {
        _nextPoseProbe = _nextPoseProbe * 2 + 30;      // 30 → 90 → 210 → 450 장면째
        return _probeOnCpu(() => _poseOnce(src));
    }
    return null;
}

async function _poseOnce(src) {
    try {
        const lm = await initFaceLandmarker();
        const W = src.width || 1, H = src.height || 1;
        let res = lm.detect(src);
        let marks = res && res.faceLandmarks && res.faceLandmarks[0];
        if (marks && _looksSane(marks)) return poseOf(marks, W, H);
        // 얼굴이 틀을 꽉 채우면 놓치는 기기가 있다 (_detect 와 같은 이유) — 둘레를 비워 한 번 더
        const PAD = 0.8;
        const padded = _redraw(src, W, H, (x, cw, ch) => {
            x.fillStyle = "#7a7a7a";
            x.fillRect(0, 0, cw, ch);
            x.drawImage(src, cw * (1 - PAD) / 2, ch * (1 - PAD) / 2, cw * PAD, ch * PAD);
        });
        if (!padded) return null;
        res = lm.detect(padded);
        padded.width = 0; padded.height = 0;
        marks = res && res.faceLandmarks && res.faceLandmarks[0];
        if (!marks || !_looksSane(marks)) return null;
        // 여백 좌표를 원래 틀 좌표로 되돌린다
        const back = marks.map((m) => ({ x: (m.x - (1 - PAD) / 2) / PAD, y: (m.y - (1 - PAD) / 2) / PAD, z: m.z }));
        return poseOf(back, W, H);
    } catch (e) {
        return null;
    }
}

/**
 * 눈 중심과 **실제 눈썹의 자리·길이·기울기**를 한 번의 인식으로 같이 얻는다.
 *
 * 눈썹을 따로 재는 이유: 눈 위치만으로 잡으면 '눈에서 얼마쯤 위'라는 평균값에
 * 기대게 되어, 눈썹이 원래 높거나 낮은 사람, 길거나 짧은 사람에게서 어긋난다.
 * 퀵은 얹자마자 그럴듯해야 하므로 눈썹 자체를 보고 맞춘다.
 *
 * 모델을 두 번 돌리지 않는 것도 중요하다. 저사양 기기에서는 인식 한 번이
 * 그대로 메모리 부담이라, 눈과 눈썹을 한 번에 뽑는다.
 */
export async function detectFaceGeometry(imgEl) {
    const marks = await _detect(imgEl);
    if (!marks) return null;

    const w = imgEl.naturalWidth || imgEl.width;
    const h = imgEl.naturalHeight || imgEl.height;

    const avg = (idxs, key, size) =>
        idxs.reduce((s, i) => s + marks[i][key], 0) / idxs.length * size;

    /** 한쪽 눈썹의 중심·길이·기울기. 길이는 머리를 기울여도 같게 나오도록
     *  양 끝점 사이의 실제 거리로 잰다. */
    const browOf = (idxs) => {
        const pts = idxs.map((i) => [marks[i].x * w, marks[i].y * h]);
        let head = pts[0], tail = pts[0];
        pts.forEach((p) => {
            if (p[0] < head[0]) head = p;
            if (p[0] > tail[0]) tail = p;
        });
        const ys = pts.map((p) => p[1]);
        return {
            cx: pts.reduce((a, p) => a + p[0], 0) / pts.length,
            cy: pts.reduce((a, p) => a + p[1], 0) / pts.length,
            width: Math.hypot(tail[0] - head[0], tail[1] - head[1]),
            height: Math.max(1, Math.max.apply(null, ys) - Math.min.apply(null, ys)),
            angle: (Math.atan2(tail[1] - head[1], tail[0] - head[0]) * 180) / Math.PI,
            // 원래 눈썹을 흐리게 할 때 그 자리를 덮는 데 쓴다 (brow-erase.js).
            // 윗줄 5점 → 아랫줄 5점, 각 줄은 꼬리에서 머리 쪽으로.
            pts: pts.map((p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]),
        };
    };

    const geo = {
        eyes: {
            left:  { x: avg(LEFT_EYE_PTS,  "x", w), y: avg(LEFT_EYE_PTS,  "y", h) },
            right: { x: avg(RIGHT_EYE_PTS, "x", w), y: avg(RIGHT_EYE_PTS, "y", h) },
        },
        brows: { left: browOf(BROW_L_IDX), right: browOf(BROW_R_IDX) },
    };
    // 눈썹 앞머리가 시작할 자리 = 앞눈꼬리 세로선. 원래 눈썹 앞머리 점(107/336)은
    // 실제 털과 어긋나는 일이 많아 기준으로 쓰지 않는다.
    // (이름이 nose 인 것은 처음에 콧등 옆면을 썼던 흔적이다. 쓰는 곳: prepare-eyebrow.js)
    const at = (i) => ({ x: marks[i].x * w, y: marks[i].y * h });
    geo.brows.left.nose = at(HEAD_ANCHOR_L);
    geo.brows.right.nose = at(HEAD_ANCHOR_R);

    // 눈썹산 위치를 상담할 때 보는 두 기준 (2026-10-12):
    //   눈동자 끝 = 홍채의 바깥쪽 가장자리, 눈꼬리 = 바깥 눈꼬리(33 / 263)
    // 홍채 점(468~477)이 없는 모델이면 눈동자 끝은 빼고 눈꼬리만 준다.
    const irisOuter = (outerIdx, innerIdx) => {
        if (marks.length < 478) return null;
        const outer = at(outerIdx), inner = at(innerIdx);
        const cx = (outer.x + inner.x) / 2;
        let best = null;
        for (const g of [[468, 469, 470, 471, 472], [473, 474, 475, 476, 477]]) {
            const pts = g.map(at);
            const gx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
            if (!best || Math.abs(gx - cx) < Math.abs(best.gx - cx)) best = { gx, pts };
        }
        const dir = Math.sign(outer.x - inner.x) || 1;      // 바깥쪽 방향
        return best.pts.reduce((m, p) => (dir * p.x > dir * m.x ? p : m), best.pts[0]);
    };
    geo.brows.left.peakRef  = { pupil: irisOuter(33, 133),  corner: at(33) };
    geo.brows.right.peakRef = { pupil: irisOuter(263, 362), corner: at(263) };
    // 황금비율 배치의 기준점 — 콧방울 (2026-11-02 원장님 가이드 사진).
    //   x = 콧방울 바깥 끝(129 / 358) — 여기서 수직으로 올린 선이 앞머리 시작
    //   y = 콧방울 아래(64 / 294) — 여기서 눈꼬리를 지나는 선이 눈썹 꼬리 끝
    geo.brows.left.alar  = { x: at(129).x, y: at(64).y };
    geo.brows.right.alar = { x: at(358).x, y: at(294).y };
    geo.pose = poseOf(marks, w, h);

    // 마지막으로 한 번 더 본다. 여기서 내보낸 값은 눈썹 자리·크기와
    // 입술선의 기준이 되므로, 사진 밖의 값이 새어 나가면 아무것도 안 보인다.
    // 그럴 바에는 '못 찾았다'고 하는 편이 낫다 — 기본 자리로 넘어가서
    // 손으로 옮길 수라도 있다.
    const inFrame = (p) => p && isFinite(p.x) && isFinite(p.y)
        && p.x > -w * 0.2 && p.x < w * 1.2
        && p.y > -h * 0.2 && p.y < h * 1.2;
    const eyeDist = Math.hypot(geo.eyes.right.x - geo.eyes.left.x,
                               geo.eyes.right.y - geo.eyes.left.y);
    if (!inFrame(geo.eyes.left) || !inFrame(geo.eyes.right)
        || !(eyeDist > w * 0.04 && eyeDist < w * 0.95)) {
        _engineError = "눈 자리가 사진 밖 (" + Math.round(geo.eyes.left.x) + ","
                     + Math.round(geo.eyes.left.y) + " / 눈 사이 " + Math.round(eyeDist) + "px)";
        console.warn("얼굴 인식", _engineError);
        return null;
    }
    return geo;
}

// ── 스무딩 (Catmull-Rom) ─────────────────────────────────────────────────

function catmullRom(p0, p1, p2, p3, t) {
    const t2 = t * t, t3 = t2 * t;
    const x = 0.5 * ((2 * p1[0]) +
        (-p0[0] + p2[0]) * t +
        (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
        (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
    const y = 0.5 * ((2 * p1[1]) +
        (-p0[1] + p2[1]) * t +
        (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
        (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
    return [r1(x), r1(y)];
}

/** Python smooth_closed_contour() 대응 (주기 스플라인). */
export function smoothClosedContour(pts, numOutputPts = 80) {
    if (pts.length < 4) return pts;
    const n = pts.length;
    const result = [];
    const steps = Math.max(2, Math.floor(numOutputPts / n));

    for (let i = 0; i < n; i++) {
        const p0 = pts[(i - 1 + n) % n];
        const p1 = pts[i];
        const p2 = pts[(i + 1) % n];
        const p3 = pts[(i + 2) % n];
        for (let s = 0; s < steps; s++) {
            result.push(catmullRom(p0, p1, p2, p3, s / steps));
        }
    }
    if (result.length > 0) result.push(result[0]);
    return result;
}

/** Python smooth_landmark_curve() 대응 (가중 스무딩 + 스플라인). */
export function smoothLandmarkCurve(pts, numOutputPts = 25) {
    if (pts.length < 3) return pts;

    // 1) 이동 가중치 스무딩
    const n = pts.length;
    const smoothed = [];
    for (let i = 0; i < n; i++) {
        if (i === 0 || i === n - 1) {
            smoothed.push(pts[i]);
        } else {
            const a = pts[i - 1], b = pts[i], c = pts[i + 1];
            smoothed.push([
                r1(0.25 * a[0] + 0.5 * b[0] + 0.25 * c[0]),
                r1(0.25 * a[1] + 0.5 * b[1] + 0.25 * c[1]),
            ]);
        }
    }

    // 2) Catmull-Rom 고밀도 곡선
    const m = smoothed.length;
    const result = [];
    const steps = Math.max(2, Math.floor(numOutputPts / (m - 1)));
    for (let i = 0; i < m - 1; i++) {
        const p0 = smoothed[Math.max(0, i - 1)];
        const p1 = smoothed[i];
        const p2 = smoothed[i + 1];
        const p3 = smoothed[Math.min(m - 1, i + 2)];
        for (let s = 0; s < steps; s++) {
            result.push(catmullRom(p0, p1, p2, p3, s / steps));
        }
    }
    result.push(smoothed[m - 1]);
    return result;
}

/**
 * 입술 랜드마크 정밀 검출.
 * Python detect_lip_landmarks() 대응 — lip_json 과 동일한 구조를 돌려줍니다.
 * 얼굴을 못 찾으면 null (호출부에서 모델 템플릿으로 대체).
 */
/**
 * 검출한 입술선을 다듬는다.
 *
 * 실제 입술은 좌우가 조금씩 다르고 가장자리가 울퉁불퉁하다. 그대로 쓰면
 * 오버립을 줄 때 그 울퉁불퉁함까지 같이 커진다.
 * 사람의 생김새는 남기고 삐뚤어짐만 줄인다 — 완전한 대칭으로 만들지 않는 이유다.
 *
 * @param curves [윗바깥, 아랫바깥, 윗안쪽, 아랫안쪽] 각 11점
 * @param sym    좌우를 얼마나 맞출지 (0 = 그대로, 1 = 완전 대칭)
 */
function refineLipRaw(curves, sym, keep) {
    const uo = curves[0];
    if (!uo || uo.length < 3) return curves;

    // 입꼬리 두 점으로 좌표계를 세운다. 고개가 기울어도 같게 다뤄진다.
    const L = uo[0], R = uo[uo.length - 1];
    const ax = R[0] - L[0], ay = R[1] - L[1];
    const len = Math.hypot(ax, ay) || 1;
    const ux = ax / len, uy = ay / len;      // 입꼬리를 잇는 방향
    const vx = -uy, vy = ux;                 // 그 수직 (입술 두께 방향)
    const cx = (L[0] + R[0]) / 2, cy = (L[1] + R[1]) / 2;

    return curves.map((pts, ci) => {
        const n = pts && pts.length;
        if (!n || n < 3) return pts;

        const q = pts.map((p) => {
            const dx = p[0] - cx, dy = p[1] - cy;
            return [dx * ux + dy * uy, dx * vx + dy * vy];
        });

        // 1) 좌우를 서로에게 조금씩 맞춘다
        const s = q.map((p, i) => {
            const m = q[n - 1 - i];
            const tx = (p[0] - m[0]) / 2, ty = (p[1] + m[1]) / 2;
            return [p[0] + (tx - p[0]) * sym, p[1] + (ty - p[1]) * sym];
        });

        // 2) 두께 방향의 잔울퉁만 고른다.
        //    입꼬리 두 점과 keep 에 적힌 자리는 건드리지 않는다.
        //    윗입술 가운데 세 점이 인중선(입술산)이라, 여기를 고르면
        //    산과 골이 뭉개져 입술이 일자로 보인다.
        const skip = keep && keep[ci];
        const out = s.map((p) => [p[0], p[1]]);
        for (let i = 1; i < n - 1; i++) {
            if (skip && skip.indexOf(i) >= 0) continue;
            out[i][1] = (s[i - 1][1] + s[i][1] * 4 + s[i + 1][1]) / 6;
        }

        return out.map((p) => [r1(cx + p[0] * ux + p[1] * vx),
                               r1(cy + p[0] * uy + p[1] * vy)]);
    });
}

/**
 * @param {object} [opts]
 * @param {boolean} [opts.refine] 검출선을 다듬어서 돌려줄지 (퀵에서 쓴다)
 */
export async function detectLipLandmarks(imgEl, opts) {
    // 입술은 인중선처럼 작은 굴곡이 결과를 좌우해서 얼굴을 잘라 다시 본다.
    // (fine: false 로 끄면 한 번만 본다 — 비교·측정용)
    const marks = (opts && opts.fine === false)
        ? await _detect(imgEl)
        : await _detectFine(imgEl);
    const w = imgEl.naturalWidth || imgEl.width;
    const h = imgEl.naturalHeight || imgEl.height;
    if (!marks) return null;

    // 1) 얼굴 BBox
    const fxs = marks.map((m) => m.x * w);
    const fys = marks.map((m) => m.y * h);
    const faceBbox = {
        x: Math.round(Math.min(...fxs)),
        y: Math.round(Math.min(...fys)),
        width:  Math.round(Math.max(...fxs) - Math.min(...fxs)),
        height: Math.round(Math.max(...fys) - Math.min(...fys)),
    };

    // 2) 입술 원본 앵커 (비대칭 보존)
    const pick = (idxs) => idxs.map((i) => [r1(marks[i].x * w), r1(marks[i].y * h)]);
    let uoRaw = pick(UPPER_OUTER_IDX);
    let loRaw = pick(LOWER_OUTER_IDX);
    let uiRaw = pick(UPPER_INNER_IDX);
    let liRaw = pick(LOWER_INNER_IDX);

    if (opts && opts.refine) {
        // 윗입술 바깥선의 4·5·6 번은 왼쪽 산 · 인중 골 · 오른쪽 산이다.
        const fixed = refineLipRaw([uoRaw, loRaw, uiRaw, liRaw], 0.6,
                                   [[4, 5, 6], null, null, null]);
        uoRaw = fixed[0]; loRaw = fixed[1]; uiRaw = fixed[2]; liRaw = fixed[3];
    }

    // 3) 폐곡선 Control Points
    const controlPoints = uoRaw.concat(loRaw.slice(1, -1));

    // 4) 폐곡선 스무딩
    const closedContourPts = smoothClosedContour(controlPoints, 80);
    const normContourPts = closedContourPts.map((p) => [r4(p[0] / w), r4(p[1] / h)]);

    // 5) 분리형 스플라인
    const uo = smoothLandmarkCurve(uoRaw, 25);
    const ui = smoothLandmarkCurve(uiRaw, 21);
    const lo = smoothLandmarkCurve(loRaw, 25);
    const li = smoothLandmarkCurve(liRaw, 21);

    const stats = (pts, minW, minH) => {
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        return {
            cx: xs.reduce((a, b) => a + b, 0) / xs.length,
            cy: ys.reduce((a, b) => a + b, 0) / ys.length,
            bw: Math.max(minW, Math.max(...xs) - Math.min(...xs)),
            bh: Math.max(minH, Math.max(...ys) - Math.min(...ys)),
            minX: Math.min(...xs), minY: Math.min(...ys),
        };
    };

    const uStat = stats(uo.concat(ui), 20.0, 8.0);
    const lStat = stats(lo.concat(li), 20.0, 8.0);
    const aStat = stats(uo.concat(ui, lo, li), 20.0, 15.0);

    const mouthBbox = {
        x: Math.round(aStat.minX),
        y: Math.round(aStat.minY),
        width: Math.round(aStat.bw),
        height: Math.round(aStat.bh),
    };

    // 6) 표준 랜드마크 포인트
    const landmarksDict = {
        left_corner:  uoRaw[0],
        right_corner: uoRaw[uoRaw.length - 1],
        cupid_left:   uoRaw.length > 4 ? uoRaw[4] : uoRaw[0],
        cupid_center: uoRaw.length > 5 ? uoRaw[5] : uoRaw[0],
        cupid_right:  uoRaw.length > 6 ? uoRaw[6] : uoRaw[uoRaw.length - 1],
        upper_center: uoRaw.length > 5 ? uoRaw[5] : uoRaw[0],
        lower_center: loRaw.length > 5 ? loRaw[5] : loRaw[0],
    };

    const originalContourDict = {
        upper_lip: { points: uo, control_points: uoRaw },
        lower_lip: { points: lo, control_points: loRaw },
    };

    const lipAnalysis = {
        detected: true,
        confidence: 0.96,
        mouth_bbox: mouthBbox,
        landmarks: landmarksDict,
        original_contour: originalContourDict,
        outer_contour: {
            points: closedContourPts,
            normalized_points: normContourPts,
            closed: true,
        },
        control_points: controlPoints,
        upper_outer: uo,
        upper_inner: ui,
        lower_outer: lo,
        lower_inner: li,
    };

    return {
        version: "2.0",
        has_landmarks: true,
        image: { filename: "customer_001.jpg", width: w, height: h },
        face: { detected: true, bbox: faceBbox },
        lip_analysis: lipAnalysis,

        // 캔버스 렌더링 호환 파라미터 (데스크톱판과 동일 키)
        control_points: controlPoints,
        upper_control_points: uoRaw,
        lower_control_points: loRaw,
        outer_closed_points: closedContourPts,
        upper_outer: uo,
        upper_inner: ui,
        upper_cx: uStat.cx,
        upper_cy: uStat.cy,
        upper_bw: uStat.bw,
        upper_bh: uStat.bh,
        lower_outer: lo,
        lower_inner: li,
        lower_cx: lStat.cx,
        lower_cy: lStat.cy,
        lower_bw: lStat.bw,
        lower_bh: lStat.bh,
        center_x: aStat.cx,
        center_y: aStat.cy,
        width: aStat.bw,
        height: aStat.bh,
        img_w: w,
        img_h: h,
    };
}

/**
 * 표준 입술 모양 만들기.
 * =========================================================================
 * 시뮬레이션은 고객의 실제 입술선을 따라 그리지 않고, 늘 좌우 대칭인
 * 정방향 표준 입술에서 시작한다. 실제 입술선은 비대칭이거나 번져 있어
 * 그걸 그대로 물려받으면 디자인을 잡기 전에 먼저 펴야 하기 때문이다.
 *
 * 얼굴이 인식되면 '입꼬리 두 점'만 받아 위치와 크기를 맞추고, 모양 자체는
 * 아래 고정 비율로 만든다. 머리가 기울어 있어도 기울기는 따라가지 않는다
 * (정방향). 인식이 안 되면 사진 기준 평균 위치에 얹어놓고 손으로 옮긴다.
 *
 * 반환 형태는 detectLipLandmarks() 와 완전히 같아서 이후 경로는 동일하다.
 *
 * @param {object|null} measured  detectLipLandmarks() 결과. 위치·크기만 쓴다.
 * =========================================================================
 */
/**
 * @param measured detectLipLandmarks() 결과 (없어도 된다)
 * @param eyes     detectFaceGeometry().eyes — 입술은 못 찾고 얼굴만 찾았을 때 쓴다
 */
export function standardLipLandmarks(w, h, measured, eyes) {
    // 아래 비율은 모델 사진 11장에서 실제로 검출된 입술을 재서 잡은 값이다.
    //   가로 중심 0.498 · 세로 중심 0.539 · 입 너비 0.134
    //   윗입술 두께 0.143 · 아랫입술 두께 0.229  (뒤 둘은 입 너비 기준)
    let cx = w * 0.50;
    let cy = h * 0.56;
    let mouthW = w * 0.16;   // 못 찾았을 땐 조금 크게 — 작아서 못 보는 것보다 낫다

    // 얼굴이 잡혔으면 입꼬리 두 점으로 위치와 폭만 가져온다.
    const corners = measured && measured.upper_control_points;
    if (corners && corners.length >= 2) {
        const L = corners[0], R = corners[corners.length - 1];
        cx = (L[0] + R[0]) / 2;
        cy = (L[1] + R[1]) / 2;              // 입꼬리를 잇는 선 = 입 다문 선
        mouthW = Math.max(20, Math.hypot(R[0] - L[0], R[1] - L[1]));
    } else if (eyes && eyes.left && eyes.right) {
        // 입술은 못 찾았지만 눈은 찾은 경우. 사진 한가운데에 놓으면 코 위에
        // 올라앉는다. 눈 위치에서 입 자리를 셈해 얼굴 위에 얹는다.
        // 비율은 모델 사진 10장에서 실제로 재어 잡았다.
        //   입 중심 = 눈 중심 + 눈 사이 거리 × 1.05 (아래로)
        //   입 너비 = 눈 사이 거리 × 0.89
        const EL = eyes.left, ER = eyes.right;
        const ed = Math.hypot(ER.x - EL.x, ER.y - EL.y);
        cx = (EL.x + ER.x) / 2;
        cy = (EL.y + ER.y) / 2 + ed * 1.05;
        mouthW = Math.max(20, ed * 0.89);
    }

    const upperH = mouthW * 0.15;     // 윗입술 도톰한 정도
    const lowerH = mouthW * 0.23;     // 아랫입술 도톰한 정도

    // 11점씩, 실제 랜드마크 배열과 같은 개수·같은 진행 방향으로 만든다.
    // (윗줄은 왼→오른쪽, 아랫줄은 오른→왼쪽 — FaceMesh 인덱스 순서와 동일)
    const LTR = (i) => cx + (i / 10 - 0.5) * mouthW;
    const RTL = (i) => cx + (0.5 - i / 10) * mouthW;

    // 윗입술 바깥선: 가운데가 살짝 파인 큐피드 활 모양
    const UPPER = [0, 0.30, 0.62, 0.86, 1.00, 0.80, 1.00, 0.86, 0.62, 0.30, 0];
    // 아랫입술 바깥선: 완만한 종 모양
    const LOWER = [0, 0.34, 0.64, 0.86, 0.97, 1.00, 0.97, 0.86, 0.64, 0.34, 0];
    // 입술 안쪽선(입 다문 선). 바깥선보다 좁고 낮게 둔다.
    const INNER = [0, 0.22, 0.42, 0.56, 0.64, 0.66, 0.64, 0.56, 0.42, 0.22, 0];
    const innerNarrow = 0.86;
    const iLTR = (i) => cx + (i / 10 - 0.5) * mouthW * innerNarrow;
    const iRTL = (i) => cx + (0.5 - i / 10) * mouthW * innerNarrow;

    const uoRaw = UPPER.map((k, i) => [r1(LTR(i)), r1(cy - upperH * k)]);
    const loRaw = LOWER.map((k, i) => [r1(RTL(i)), r1(cy + lowerH * k)]);
    const uiRaw = INNER.map((k, i) => [r1(iLTR(i)), r1(cy - upperH * 0.18 * k)]);
    const liRaw = INNER.map((k, i) => [r1(iRTL(i)), r1(cy + lowerH * 0.18 * k)]);

    const uo = smoothLandmarkCurve(uoRaw, 25);
    const ui = smoothLandmarkCurve(uiRaw, 21);
    const lo = smoothLandmarkCurve(loRaw, 25);
    const li = smoothLandmarkCurve(liRaw, 21);

    const controlPoints = uoRaw.concat(loRaw.slice(1, -1));
    const closedContourPts = smoothClosedContour(controlPoints, 80);
    const normContourPts = closedContourPts.map((p) => [r4(p[0] / w), r4(p[1] / h)]);

    const stats = (pts, minW, minH) => {
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        return {
            cx: xs.reduce((a, b) => a + b, 0) / xs.length,
            cy: ys.reduce((a, b) => a + b, 0) / ys.length,
            bw: Math.max(minW, Math.max(...xs) - Math.min(...xs)),
            bh: Math.max(minH, Math.max(...ys) - Math.min(...ys)),
            minX: Math.min(...xs), minY: Math.min(...ys),
        };
    };
    const uStat = stats(uo.concat(ui), 20.0, 8.0);
    const lStat = stats(lo.concat(li), 20.0, 8.0);
    const aStat = stats(uo.concat(ui, lo, li), 20.0, 15.0);

    return {
        version: "2.0",
        has_landmarks: !!(corners || (eyes && eyes.left)),   // 위치를 실측에서 가져왔는지
        is_standard: true,               // 모양은 언제나 표준 입술
        image: { filename: "customer_001.jpg", width: w, height: h },
        face: { detected: !!corners, bbox: (measured && measured.face) ? measured.face.bbox : null },
        lip_analysis: {
            detected: !!corners,
            confidence: corners ? 1 : 0,
            mouth_bbox: {
                x: Math.round(aStat.minX), y: Math.round(aStat.minY),
                width: Math.round(aStat.bw), height: Math.round(aStat.bh),
            },
            landmarks: {
                left_corner: uoRaw[0],
                right_corner: uoRaw[uoRaw.length - 1],
                cupid_left: uoRaw[4],
                cupid_center: uoRaw[5],
                cupid_right: uoRaw[6],
                upper_center: uoRaw[5],
                lower_center: loRaw[5],
            },
            original_contour: {
                upper_lip: { points: uo, control_points: uoRaw },
                lower_lip: { points: lo, control_points: loRaw },
            },
            outer_contour: {
                points: closedContourPts,
                normalized_points: normContourPts,
                closed: true,
            },
            control_points: controlPoints,
            upper_outer: uo, upper_inner: ui,
            lower_outer: lo, lower_inner: li,
        },

        // 캔버스 렌더링 호환 파라미터 (실측 경로와 동일한 키)
        control_points: controlPoints,
        upper_control_points: uoRaw,
        lower_control_points: loRaw,
        outer_closed_points: closedContourPts,
        upper_outer: uo,
        upper_inner: ui,
        upper_cx: uStat.cx, upper_cy: uStat.cy,
        upper_bw: uStat.bw, upper_bh: uStat.bh,
        lower_outer: lo,
        lower_inner: li,
        lower_cx: lStat.cx, lower_cy: lStat.cy,
        lower_bw: lStat.bw, lower_bh: lStat.bh,
        center_x: aStat.cx, center_y: aStat.cy,
        width: aStat.bw, height: aStat.bh,
        img_w: w,
        img_h: h,
    };
}

// ── 아이라인: 눈꺼풀 선 ─────────────────────────────────────────────────
// 478점 중 눈꺼풀 가장자리(속눈썹이 나는 선) 점들. 각 줄은 앞눈머리 → 눈꼬리 차례.
// 사진 왼쪽에 보이는 눈(고객의 오른눈)과 사진 오른쪽 눈을 따로 둔다.
const EYE_LID_IDX = [
    { side: "L", inner: 133, outer: 33,
      upper: [133, 173, 157, 158, 159, 160, 161, 246, 33],
      lower: [133, 155, 154, 153, 145, 144, 163, 7, 33] },
    { side: "R", inner: 362, outer: 263,
      upper: [362, 398, 384, 385, 386, 387, 388, 466, 263],
      lower: [362, 382, 381, 380, 374, 373, 390, 249, 263] },
];

/**
 * 아이라인을 그릴 눈꺼풀 선을 찾는다.
 * 눈은 얼굴에서 작은 자리라 얼굴만 잘라 한 번 더 본다 (_detectFine).
 * 눈 감은 사진도 같은 점이 나온다 — 위아래 선이 붙어 있을 뿐이다.
 *
 * @returns {{img_w, img_h, eyes: Array<{side, inner, outer, upper, lower, iris, open}>} | null}
 *          좌표는 사진 픽셀, open = 눈 뜬 정도(세로 틈 ÷ 눈 길이)
 */
export async function detectEyeLandmarks(imgEl) {
    const marks = await _detectFine(imgEl);
    if (!marks) return null;
    const w = imgEl.naturalWidth || imgEl.width;
    const h = imgEl.naturalHeight || imgEl.height;
    const at = (i) => [r1(marks[i].x * w), r1(marks[i].y * h)];

    const eyes = EYE_LID_IDX.map((d) => {
        const inner = at(d.inner), outer = at(d.outer);
        const len = Math.hypot(outer[0] - inner[0], outer[1] - inner[1]) || 1;
        const up = d.upper.map(at), lo = d.lower.map(at);
        const gap = Math.hypot(up[4][0] - lo[4][0], up[4][1] - lo[4][1]);
        let iris = null;
        if (marks.length >= 478) {
            const cx = (inner[0] + outer[0]) / 2;
            const groups = [[468, 469, 470, 471, 472], [473, 474, 475, 476, 477]].map((g) => g.map(at));
            const best = groups.reduce((a, g) => (Math.abs(g[0][0] - cx) < Math.abs(a[0][0] - cx) ? g : a));
            const r = best.slice(1).reduce((s, p) => s + Math.hypot(p[0] - best[0][0], p[1] - best[0][1]), 0) / 4;
            iris = { x: best[0][0], y: best[0][1], r: r1(r) };
        }
        return { side: d.side, inner, outer, upper: up, lower: lo, iris, open: r4(gap / len) };
    });

    const inFrame = (p) => isFinite(p[0]) && isFinite(p[1]) && p[0] > -w * 0.1 && p[0] < w * 1.1 && p[1] > -h * 0.1 && p[1] < h * 1.1;
    if (!eyes.every((e) => inFrame(e.inner) && inFrame(e.outer))) return null;
    return { img_w: w, img_h: h, eyes };
}


// ── 헤어라인: 머리카락 경계 ─────────────────────────────────────────────
// 얼굴 478점은 이마 위 머리카락이 시작되는 곳을 모른다. 머리카락 분할 모델(약 0.8MB)로
// 머리카락 자리를 칠한 뒤, 눈썹 위에서 위로 올라가며 처음 머리카락을 만나는 곳을 잇는다.
// 모델을 못 쓰는 기기에서는 얼굴 윤곽 윗부분으로 대신한다 (guessed: true).
const OVAL_TOP = [127, 162, 21, 54, 103, 67, 109, 10, 338, 297, 332, 284, 251, 389, 356];   // 왼 관자놀이 → 이마 위 → 오른 관자놀이
const BROW_TOP = [70, 63, 105, 66, 107, 336, 296, 334, 293, 300];
let _hairSeg = null;

async function hairSegmenter() {
    if (_hairSeg) return _hairSeg;
    const fileset = await FilesetResolver.forVisionTasks("./vendor/wasm");
    const make = (delegate) => ImageSegmenter.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: "./models/hair_segmenter.tflite", delegate },
        runningMode: "IMAGE", outputCategoryMask: true, outputConfidenceMasks: false,
    });
    try { _hairSeg = await make("GPU"); } catch (e) { _hairSeg = await make("CPU"); }
    return _hairSeg;
}

/** 머리카락 칸(1)/아닌 칸(0) 지도. 사진을 640 으로 줄여서 본다. */
async function hairMask(imgEl) {
    const w = imgEl.naturalWidth || imgEl.width, h = imgEl.naturalHeight || imgEl.height;
    const k = Math.min(1, 640 / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k));
    const c = document.createElement("canvas");
    c.width = cw; c.height = ch;
    c.getContext("2d").drawImage(imgEl, 0, 0, cw, ch);
    const seg = await hairSegmenter();
    let out = null;
    const take = (res) => {
        const m = res && res.categoryMask;
        if (!m) return;
        out = { data: new Uint8Array(m.getAsUint8Array()), w: m.width, h: m.height, k: m.width / w };
        try { m.close(); } catch (e) { /* 이미 닫힘 */ }
    };
    try {
        const r = seg.segment(c, take);
        if (!out && r) take(r);
    } finally {
        c.width = 0; c.height = 0;
    }
    return out;
}

/**
 * 지금 헤어라인과 이마 기준선들.
 * @returns {{img_w, img_h, cur:[[x,y]...], oval:[[x,y]...], browY, browL, browR, cx, chin, faceW, hair:[r,g,b]|null, guessed}} | null
 *          cur = 관자놀이 → 관자놀이 41점 (사진 픽셀). 못 찾은 칸은 이웃 값과 얼굴 윤곽으로 메운다.
 */
export async function detectHairline(imgEl) {
    const marks = await _detect(imgEl);
    if (!marks) return null;
    const w = imgEl.naturalWidth || imgEl.width, h = imgEl.naturalHeight || imgEl.height;
    const at = (i) => [marks[i].x * w, marks[i].y * h];
    const oval = OVAL_TOP.map(at);
    const brows = BROW_TOP.map(at);
    const browY = brows.reduce((a, p) => Math.min(a, p[1]), Infinity);
    const xL = oval[0][0], xR = oval[oval.length - 1][0];
    const cx = at(9)[0];
    const chin = at(152);
    const faceW = Math.abs(xR - xL);

    /** 얼굴 윤곽 윗선의 x 자리 높이 */
    const ovalY = (x) => {
        for (let i = 0; i < oval.length - 1; i++) {
            const a = oval[i], b = oval[i + 1];
            if ((x - a[0]) * (x - b[0]) <= 0) {
                const t = (x - a[0]) / ((b[0] - a[0]) || 1);
                return a[1] + (b[1] - a[1]) * t;
            }
        }
        return oval[x < cx ? 0 : oval.length - 1][1];
    };

    let mask = null;
    try { mask = await hairMask(imgEl); } catch (e) { console.warn("머리카락 분할 건너뜀", e); }

    const N = 41, cur = [];
    let found = 0;
    for (let i = 0; i < N; i++) {
        const x = xL + (xR - xL) * i / (N - 1);
        let y = null;
        if (mask) {
            const mx = Math.round(x * mask.k);
            const y0 = Math.round(Math.min(browY, ovalY(x) + (browY - ovalY(x)) * 0.6) * mask.k) - 2;
            if (mx >= 0 && mx < mask.w) {
                // 위로 올라가며 머리카락이 4칸 이어지는 첫 자리
                let run = 0;
                for (let my = Math.min(mask.h - 1, y0); my >= 0; my--) {
                    if (mask.data[my * mask.w + mx] > 0) { run++; if (run >= 4) { y = (my + 3) / mask.k; break; } }
                    else run = 0;
                }
            }
        }
        if (y != null) found++;
        cur.push([x, y]);
    }
    // 못 찾은 칸 메우기: 양옆 찾은 값 사이로 잇고, 끝은 얼굴 윤곽
    const guessed = found < N * 0.4;
    for (let i = 0; i < N; i++) {
        if (cur[i][1] != null && !guessed) continue;
        if (guessed) { cur[i][1] = ovalY(cur[i][0]); continue; }
        let a = i - 1, b = i + 1;
        while (a >= 0 && cur[a][1] == null) a--;
        while (b < N && cur[b][1] == null) b++;
        const ya = a >= 0 ? cur[a][1] : null, yb = b < N ? cur[b][1] : null;
        cur[i][1] = ya != null && yb != null ? ya + (yb - ya) * (i - a) / (b - a) : (ya != null ? ya : yb != null ? yb : ovalY(cur[i][0]));
    }
    // 잔물결 다듬기 (머리카락 끝이 삐죽한 것)
    const sm = cur.map((p, i) => {
        let s = 0, n = 0;
        for (let j = Math.max(0, i - 2); j <= Math.min(N - 1, i + 2); j++) { s += cur[j][1]; n++; }
        return [r1(p[0]), r1(s / n)];
    });

    // 머리색: 헤어라인 바로 위 띠의 가운데값
    let hair = null;
    if (!guessed) {
        try {
            const c = document.createElement("canvas");
            const k = Math.min(1, 400 / Math.max(w, h));
            c.width = Math.round(w * k); c.height = Math.round(h * k);
            const x = c.getContext("2d", { willReadFrequently: true });
            x.drawImage(imgEl, 0, 0, c.width, c.height);
            const band = (browY - sm[20][1]) * 0.25;
            const rs = [], gs = [], bs = [];
            for (let i = 6; i < N - 6; i += 2) {
                const px = Math.round(sm[i][0] * k);
                for (let d = 0.2; d <= 1; d += 0.2) {
                    const py = Math.round((sm[i][1] - band * d) * k);
                    if (py < 0 || px < 0 || px >= c.width) continue;
                    if (mask && mask.data[Math.round(py / k * mask.k) * mask.w + Math.round(px / k * mask.k)] === 0) continue;
                    const v = x.getImageData(px, py, 1, 1).data;
                    rs.push(v[0]); gs.push(v[1]); bs.push(v[2]);
                }
            }
            c.width = 0;
            const med = (a) => a.sort((p, q) => p - q)[Math.floor(a.length / 2)];
            if (rs.length >= 6) hair = [med(rs), med(gs), med(bs)];
        } catch (e) { /* 색은 기본값으로 */ }
    }

    return {
        img_w: w, img_h: h, cur: sm, oval: oval.map((p) => [r1(p[0]), r1(p[1])]),
        browY: r1(browY), cx: r1(cx), chin: [r1(chin[0]), r1(chin[1])], faceW: r1(faceW),
        hair, guessed,
    };
}


/**
 * 입술만 확대해 찍은 사진 (2026-11-29 원장님) — 상담 전에 고객이 입술만 클로즈업해 보내는 경우가 있다.
 * 얼굴 인식(MediaPipe)은 눈 · 코까지 보이는 얼굴 전체가 있어야 입술을 찾아서, 이런 사진에서는 실패한다.
 * 그때는 '피부보다 붉고 조금 어두운 큰 덩어리' 를 입술로 보고 색으로 찾는다.
 *   1) 사진을 작게 줄여 Lab 으로 바꾸고, 사진 전체의 가운데 값(대부분 피부)과 견준 '입술다움' 을 잰다.
 *   2) 오츠 문턱으로 나눠 가운데 가까운 가장 큰 덩어리를 고른다 (구멍 · 잔털은 닫기 · 열기로 정리).
 *   3) 세로줄마다 맨 위 = 윗입술 바깥선, 맨 아래 = 아랫입술 바깥선. 그 사이에 입술이 아닌 띠(치아 · 입안)가 있으면
 *      그 위 · 아래가 안쪽 선, 없으면 가장 어두운 줄(입 다문 선)이 안쪽 선.
 *   4) 얼굴 인식과 같은 모양(11점씩 · 같은 진행 방향)으로 돌려준다. 못 찾으면 null.
 * @returns {object|null} detectLipLandmarks() 와 같은 꼴 (+ source: "color")
 */
export function detectLipByColor(imgEl) {
    const W = imgEl.naturalWidth || imgEl.width, H = imgEl.naturalHeight || imgEl.height;
    if (!W || !H) return null;
    const S = Math.min(1, 320 / Math.max(W, H));
    const sw = Math.max(16, Math.round(W * S)), sh = Math.max(16, Math.round(H * S));
    const cv = document.createElement("canvas"); cv.width = sw; cv.height = sh;
    const g = cv.getContext("2d", { willReadFrequently: true });
    g.drawImage(imgEl, 0, 0, sw, sh);
    const px = g.getImageData(0, 0, sw, sh).data, N = sw * sh;
    const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    const LUT = new Float32Array(256); for (let i = 0; i < 256; i++) LUT[i] = lin(i);
    const Lc = new Float32Array(N), Ac = new Float32Array(N);
    const f = (t) => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
    for (let i = 0; i < N; i++) {
        const R = LUT[px[i * 4]], G = LUT[px[i * 4 + 1]], B = LUT[px[i * 4 + 2]];
        const fx = f((R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047), fy = f(R * 0.2126 + G * 0.7152 + B * 0.0722);
        Lc[i] = 116 * fy - 16; Ac[i] = 500 * (fx - fy);
    }
    const med = (arr) => { const a = Float32Array.from(arr).sort(); return a[a.length >> 1]; };
    const Am = med(Ac), Lm = med(Lc);
    // 입술다움: 피부보다 붉을수록 · 조금 어두울수록
    const V = new Float32Array(N);
    let vmin = 1e9, vmax = -1e9;
    for (let i = 0; i < N; i++) { const v = (Ac[i] - Am) + 0.15 * (Lm - Lc[i]); V[i] = v; if (v < vmin) vmin = v; if (v > vmax) vmax = v; }
    if (!(vmax - vmin > 6)) return null;
    // 오츠 문턱 (64칸)
    const BINS = 64, hist = new Float64Array(BINS);
    for (let i = 0; i < N; i++) hist[Math.min(BINS - 1, Math.floor((V[i] - vmin) / (vmax - vmin) * BINS))]++;
    let sumAll = 0; for (let k = 0; k < BINS; k++) sumAll += k * hist[k];
    let wB = 0, sumB = 0, best = -1, bestK = BINS >> 1;
    for (let k = 0; k < BINS; k++) {
        wB += hist[k]; if (!wB) continue;
        const wF = N - wB; if (!wF) break;
        sumB += k * hist[k];
        const mB = sumB / wB, mF = (sumAll - sumB) / wF, between = wB * wF * (mB - mF) * (mB - mF);
        if (between > best) { best = between; bestK = k; }
    }
    const thr = Math.max(vmin + (bestK + 1) / BINS * (vmax - vmin), 5);   // 피부보다 붉은기가 5 이상은 높아야 입술
    let M = new Uint8Array(N);
    for (let i = 0; i < N; i++) M[i] = V[i] > thr ? 1 : 0;
    // 닫기(메우기) → 열기(잔털 · 점 지우기)
    const morph = (src, r, grow) => {
        const out = new Uint8Array(N), tmp = new Uint8Array(N);
        for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
            let v = grow ? 0 : 1;
            for (let d = -r; d <= r && (grow ? !v : v); d++) { const xx = Math.min(sw - 1, Math.max(0, x + d)); v = grow ? (v | src[y * sw + xx]) : (v & src[y * sw + xx]); }
            tmp[y * sw + x] = v;
        }
        for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
            let v = grow ? 0 : 1;
            for (let d = -r; d <= r && (grow ? !v : v); d++) { const yy = Math.min(sh - 1, Math.max(0, y + d)); v = grow ? (v | tmp[yy * sw + x]) : (v & tmp[yy * sw + x]); }
            out[y * sw + x] = v;
        }
        return out;
    };
    const r1m = Math.max(1, Math.round(Math.min(sw, sh) * 0.012));
    M = morph(morph(M, r1m * 2, true), r1m * 2, false);
    M = morph(morph(M, r1m, false), r1m, true);
    // 가운데에 가까운 가장 큰 덩어리
    const lab = new Int32Array(N).fill(-1), comps = [];
    for (let i = 0; i < N; i++) {
        if (!M[i] || lab[i] >= 0) continue;
        const id = comps.length, q = [i]; lab[i] = id;
        let n = 0, sx = 0, sy = 0, x0 = sw, x1 = 0, y0 = sh, y1 = 0;
        while (q.length) {
            const p = q.pop(), x = p % sw, y = (p / sw) | 0;
            n++; sx += x; sy += y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
            if (x > 0 && M[p - 1] && lab[p - 1] < 0) { lab[p - 1] = id; q.push(p - 1); }
            if (x < sw - 1 && M[p + 1] && lab[p + 1] < 0) { lab[p + 1] = id; q.push(p + 1); }
            if (y > 0 && M[p - sw] && lab[p - sw] < 0) { lab[p - sw] = id; q.push(p - sw); }
            if (y < sh - 1 && M[p + sw] && lab[p + sw] < 0) { lab[p + sw] = id; q.push(p + sw); }
        }
        const cx = sx / n / sw, cy = sy / n / sh;
        const centrality = 1 - Math.min(1, Math.hypot(cx - 0.5, cy - 0.55) * 1.6);
        comps.push({ id, n, x0, x1, y0, y1, score: n * (0.35 + centrality) });
    }
    comps.sort((a, b) => b.score - a.score);
    const c = comps[0];
    if (!c) return null;
    const cw = c.x1 - c.x0 + 1, ch = c.y1 - c.y0 + 1;
    // 입술만 찍은 사진이면 입술이 크게 보인다 — 작은 덩어리(볼 홍조 · 점)는 입술로 보지 않는다
    if (c.n < N * 0.02 || cw < sw * 0.25 || cw / ch < 1.3 || cw / ch > 8) return null;
    // 붉은 가운데에 붙은 '피부보다 어두운' 입술까지 넓힌다 — 바깥쪽이 거뭇하게 침착된 입술(중화가 필요한 곳)이
    // 붉지 않아 빠지던 것. 가운데 덩어리에서 입술 두께의 35% 안쪽까지만, 어둡거나 조금이라도 붉은 곳만 붙인다.
    {
        // 위 · 옆으로는 입술 두께만큼까지 (윗입술 전체가 거뭇한 입술 — 2026-11-30 원장님 사진),
        // 아래로는 12% 까지만 — 아랫입술 밑 그늘이 입술로 붙어 아래가 뾰족해지던 것
        const reach = Math.max(2, Math.round(ch * 1.0));
        const cBot = new Int32Array(sw).fill(-1), cTop = new Int32Array(sw).fill(sh);
        for (let i = 0; i < N; i++) if (lab[i] === c.id) { const x = i % sw, y = (i / sw) | 0; if (y > cBot[x]) cBot[x] = y; if (y < cTop[x]) cTop[x] = y; }
        // 붉은 덩어리가 없는 줄은 양옆 줄에서 이어 잡는다 (끝 줄 바깥은 끝 줄 값)
        const botI = new Float32Array(sw), topI = new Float32Array(sw);
        {
            let last = -1;
            for (let x = 0; x < sw; x++) {
                if (cBot[x] < 0) continue;
                if (last < 0) for (let k = 0; k < x; k++) { botI[k] = cBot[x]; topI[k] = cTop[x]; }
                else for (let k = last + 1; k < x; k++) { const t = (k - last) / (x - last); botI[k] = cBot[last] + (cBot[x] - cBot[last]) * t; topI[k] = cTop[last] + (cTop[x] - cTop[last]) * t; }
                botI[x] = cBot[x]; topI[x] = cTop[x]; last = x;
            }
            for (let k = last + 1; k < sw; k++) { botI[k] = cBot[last]; topI[k] = cTop[last]; }
        }
        // 줄마다 피부 기준색 — 사진 위 · 아래 가장자리 띠를 8칸으로 나눠 밝은 절반의 가운데 값.
        // 한쪽이 그늘진 사진(오른쪽 볼이 어두운 등)에서 그늘진 피부가 입술로 붙던 것 (2026-11-30)
        const Lloc = new Float32Array(sw), Aloc = new Float32Array(sw);
        {
            const NB = 8, ey2 = Math.max(1, Math.round(sh * 0.09)), bL = [], bA = [];
            for (let k = 0; k < NB; k++) {
                const xa = Math.round(sw * k / NB), xb = Math.max(xa + 1, Math.round(sw * (k + 1) / NB)), o = [];
                for (let y = 0; y < sh; y++) {
                    if (y >= ey2 && y < sh - ey2) continue;
                    for (let x = xa; x < xb; x++) o.push([Lc[y * sw + x], Ac[y * sw + x]]);
                }
                o.sort((p, q) => q[0] - p[0]);
                const h = o.slice(0, Math.max(1, o.length >> 1));
                bL.push(h[h.length >> 1][0]); bA.push(med(h.map((v) => v[1])));
            }
            for (let x = 0; x < sw; x++) {
                const f = (x + 0.5) / sw * NB - 0.5, k0 = Math.max(0, Math.min(NB - 1, Math.floor(f))), k1 = Math.min(NB - 1, k0 + 1);
                const t = Math.max(0, Math.min(1, f - k0));
                Lloc[x] = bL[k0] + (bL[k1] - bL[k0]) * t; Aloc[x] = bA[k0] + (bA[k1] - bA[k0]) * t;
            }
        }
        const downMax = Math.max(1, Math.round(ch * 0.12)), upMax = Math.max(2, Math.round(ch * 0.6));
        // 옆으로는 붉은 덩어리 끝에서 폭의 15% 까지 — 덩어리 밖 줄은 아래로 넓히지 않고(입꼬리 밑 그늘),
        // 위로는 멀어질수록 덜 넓힌다(입꼬리로 모이는 모양)
        const side = Math.max(1, Math.round(cw * 0.15));
        const dist = new Int32Array(N).fill(-1), q = [];
        for (let i = 0; i < N; i++) if (lab[i] === c.id) { dist[i] = 0; q.push(i); }
        const lipColor = (p) => {
            const x = p % sw, dL = Lloc[x] - Lc[p], dA = Ac[p] - Aloc[x];
            return (dL > 8 && dA > -1.5) || (dL > 12 && dA > -5) || (Ac[p] - Am) > Math.max(3, thr * 0.5);
        };
        const ok = (p) => {
            const x = p % sw, y = (p / sw) | 0;
            const dx = x < c.x0 ? c.x0 - x : x > c.x1 ? x - c.x1 : 0;
            if (dx > side) return false;
            const tap = 1 - dx / side;
            if (y > botI[x] + (dx ? 0 : downMax) || y < topI[x] - upMax * tap) return false;
            // 회갈색으로 침착된 입술은 붉은기가 피부와 비슷하다 — 그 자리 피부보다 충분히 어두우면 넣는다
            return lipColor(p);
        };
        for (let h = 0; h < q.length; h++) {
            const p = q[h], d = dist[p];
            if (d >= reach) continue;
            const x = p % sw, y = (p / sw) | 0;
            const nb = [x > 0 ? p - 1 : -1, x < sw - 1 ? p + 1 : -1, y > 0 ? p - sw : -1, y < sh - 1 ? p + sw : -1];
            for (const o of nb) if (o >= 0 && dist[o] < 0 && ok(o)) { dist[o] = d + 1; q.push(o); }
        }
        let G = new Uint8Array(N);
        for (let i = 0; i < N; i++) G[i] = dist[i] >= 0 ? 1 : 0;
        G = morph(morph(G, r1m * 2, false), r1m * 2, true);          // 수염 · 잔털처럼 가는 것은 떨어진다
        G = morph(morph(G, r1m, true), r1m, false);
        // 처음 덩어리와 이어진 것만 (BFS)
        const keep = new Uint8Array(N), st = [];
        for (let i = 0; i < N; i++) if (lab[i] === c.id && G[i]) { keep[i] = 1; st.push(i); }
        while (st.length) {
            const p = st.pop(), x = p % sw, y = (p / sw) | 0;
            const nb = [x > 0 ? p - 1 : -1, x < sw - 1 ? p + 1 : -1, y > 0 ? p - sw : -1, y < sh - 1 ? p + sw : -1];
            for (const o of nb) if (o >= 0 && G[o] && !keep[o]) { keep[o] = 1; st.push(o); }
        }
        // 입술은 볼록한 모양 — 넓힌 덩어리의 볼록 껍질 안쪽에서 입술색인 곳은 더 넣는다.
        // 아랫입술 양옆이 통째로 회갈색이면 붉은 덩어리 밑으로 12% 제한에 걸려 빠지던 것 (2026-11-30 원장님 사진).
        // 아랫입술 밑 그늘은 볼록 껍질 바깥이라 들어오지 않는다.
        {
            const kb = new Int32Array(sw).fill(-1), kt = new Int32Array(sw).fill(sh);
            for (let i = 0; i < N; i++) if (keep[i]) { const x = i % sw, y = (i / sw) | 0; if (y > kb[x]) kb[x] = y; if (y < kt[x]) kt[x] = y; }
            const chain = (pick, lower) => {               // 단조 사슬 — lower: 아래 껍질(큰 y 쪽)
                const pts = []; for (let x = 0; x < sw; x++) if (kb[x] >= 0) pts.push([x, pick[x]]);
                const h = [];
                for (const q of pts) {
                    while (h.length >= 2) {
                        const a = h[h.length - 2], b = h[h.length - 1];
                        const cr = (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]);
                        if (lower ? cr >= 0 : cr <= 0) h.pop(); else break;
                    }
                    h.push(q);
                }
                const out = new Float32Array(sw).fill(-1);
                for (let k = 0; k + 1 < h.length; k++) for (let x = h[k][0]; x <= h[k + 1][0]; x++) out[x] = h[k][1] + (h[k + 1][1] - h[k][1]) * (x - h[k][0]) / Math.max(1, h[k + 1][0] - h[k][0]);
                if (h.length === 1) out[h[0][0]] = h[0][1];
                return out;
            };
            const hb = chain(kb, true);
            for (let x = 0; x < sw; x++) {
                if (kb[x] < 0 || hb[x] < 0) continue;
                for (let y = kb[x] + 1; y <= Math.floor(hb[x]); y++) { const p = y * sw + x; if (lipColor(p)) keep[p] = 1; else break; }
            }
        }
        let n2 = 0, gx0 = sw, gx1 = 0, gy0 = sh, gy1 = 0;
        for (let i = 0; i < N; i++) if (keep[i]) { n2++; const x = i % sw, y = (i / sw) | 0; if (x < gx0) gx0 = x; if (x > gx1) gx1 = x; if (y < gy0) gy0 = y; if (y > gy1) gy1 = y; }
        // 너무 크게 번지면(얼굴 전체가 어두운 사진 등) 넓히지 않는다
        if (n2 > c.n && n2 < c.n * 3.5 && (gx1 - gx0 + 1) / (gy1 - gy0 + 1) >= 1.2) {
            for (let i = 0; i < N; i++) lab[i] = keep[i] ? c.id : (lab[i] === c.id ? -1 : lab[i]);
            c.x0 = gx0; c.x1 = gx1; c.y0 = gy0; c.y1 = gy1; c.n = n2;
        }
    }

    // 세로줄마다 바깥 위 · 아래, 안쪽 위 · 아래
    const cols = [];
    for (let x = c.x0; x <= c.x1; x++) {
        let top = -1, bot = -1;
        for (let y = c.y0; y <= c.y1; y++) if (lab[y * sw + x] === c.id) { if (top < 0) top = y; bot = y; }
        if (top < 0 || bot - top < 2) { cols.push(null); continue; }
        // 입술 사이 빈 띠(치아 · 입안) — 가장 긴 것
        let gs = -1, ge = -1, run = -1;
        for (let y = top; y <= bot; y++) {
            const inn = lab[y * sw + x] === c.id;
            if (!inn && run < 0) run = y;
            if ((inn || y === bot) && run >= 0) { const e = inn ? y - 1 : y; if (e - run > ge - gs) { gs = run; ge = e; } run = -1; }
        }
        let iu, il;
        if (gs >= 0 && ge - gs >= 1) { iu = gs; il = ge; }
        else {
            // 다문 입: 가운데 쯤에서 가장 어두운 줄
            const a = top + Math.round((bot - top) * 0.2), b = bot - Math.round((bot - top) * 0.2);
            let bestY = (top + bot) >> 1, bestL = 1e9;
            for (let y = a; y <= b; y++) {
                const l = (Lc[y * sw + x] + Lc[Math.max(0, y - 1) * sw + x] + Lc[Math.min(sh - 1, y + 1) * sw + x]) / 3;
                if (l < bestL) { bestL = l; bestY = y; }
            }
            iu = il = bestY;
        }
        cols.push({ top, bot, iu, il });
    }
    // 바깥선의 좁게 패인 곳을 메운다 — 윗입술 가운데가 피부처럼 밝으면 바깥선이 V 자로 깊게 패이던 것 (2026-11-30).
    // 폭의 10% 보다 좁은 패임만 (위 선: 아래로 패인 곳, 아래 선: 위로 패인 곳)
    {
        const k = Math.max(2, Math.round(cols.length * 0.05));
        const filt = (key, fn) => cols.map((col, i) => { if (!col) return null; let v = null; for (let d = -k; d <= k; d++) { const o = cols[i + d]; if (o) v = v == null ? o[key] : fn(v, o[key]); } return v; });
        const t1 = filt("top", Math.min); cols.forEach((col, i) => { if (col) col._t = t1[i]; });
        const t2 = filt("_t", Math.max); const b1 = filt("bot", Math.max); cols.forEach((col, i) => { if (col) col._b = b1[i]; });
        const b2 = filt("_b", Math.min);
        // 양 끝(입꼬리 쪽 15%)은 그대로 — 거기는 원래 모이는 모양이라 메우면 입꼬리가 들린다
        const n = cols.length;
        cols.forEach((col, i) => { if (!col || i < n * 0.15 || i > n * 0.85) return; col.top = Math.min(col.top, t2[i]); col.bot = Math.max(col.bot, b2[i]); });
    }
    // 이웃 줄과 고르게 (5칸 이동 평균), 빈 줄은 건너뜀
    const smooth = (key) => cols.map((col, i) => {
        if (!col) return null;
        let s = 0, n = 0;
        for (let d = -2; d <= 2; d++) { const o = cols[i + d]; if (o) { s += o[key]; n++; } }
        return s / n;
    });
    const T = smooth("top"), B = smooth("bot"), IU = smooth("iu"), IL = smooth("il");
    const idx = cols.map((col, i) => col ? i : -1).filter((i) => i >= 0);
    if (idx.length < 8) return null;
    const iL = idx[0], iR = idx[idx.length - 1];
    const at = (arr, t) => {                       // 0 ~ 1 위치의 값 (가까운 유효 줄)
        let i = Math.round(iL + (iR - iL) * t);
        for (let d = 0; d < cols.length; d++) { if (arr[i + d] != null) return [i + d, arr[i + d]]; if (arr[i - d] != null) return [i - d, arr[i - d]]; }
        return [i, 0];
    };
    const back = (x, y) => [r1((c.x0 + x + 0.5) / S), r1((y + 0.5) / S)];
    const cornerL = back(iL, (IU[iL] + IL[iL]) / 2), cornerR = back(iR, (IU[iR] + IL[iR]) / 2);
    const line = (arr, ltr) => {
        const pts = [];
        for (let k = 0; k <= 10; k++) {
            const t = ltr ? k / 10 : 1 - k / 10;
            if (k === 0) { pts.push(ltr ? cornerL : cornerR); continue; }
            if (k === 10) { pts.push(ltr ? cornerR : cornerL); continue; }
            const [i, v] = at(arr, t);
            pts.push(back(i, v));
        }
        return pts;
    };
    let uoRaw = line(T, true), loRaw = line(B, false), uiRaw = line(IU, true), liRaw = line(IL, false);
    try {
        const fixed = refineLipRaw([uoRaw, loRaw, uiRaw, liRaw], 0.6, [[4, 5, 6], null, null, null]);
        uoRaw = fixed[0]; loRaw = fixed[1]; uiRaw = fixed[2]; liRaw = fixed[3];
    } catch (e) { /* 다듬기는 있으면 좋은 것 */ }

    const controlPoints = uoRaw.concat(loRaw.slice(1, -1));
    const closedContourPts = smoothClosedContour(controlPoints, 80);
    const normContourPts = closedContourPts.map((p) => [r4(p[0] / W), r4(p[1] / H)]);
    const uo = smoothLandmarkCurve(uoRaw, 25), ui = smoothLandmarkCurve(uiRaw, 21);
    const lo = smoothLandmarkCurve(loRaw, 25), li = smoothLandmarkCurve(liRaw, 21);
    const stats = (pts, minW, minH) => {
        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        return {
            cx: xs.reduce((a, b) => a + b, 0) / xs.length, cy: ys.reduce((a, b) => a + b, 0) / ys.length,
            bw: Math.max(minW, Math.max(...xs) - Math.min(...xs)), bh: Math.max(minH, Math.max(...ys) - Math.min(...ys)),
            minX: Math.min(...xs), minY: Math.min(...ys),
        };
    };
    const uStat = stats(uo.concat(ui), 20.0, 8.0), lStat = stats(lo.concat(li), 20.0, 8.0), aStat = stats(uo.concat(ui, lo, li), 20.0, 15.0);
    const mouthBbox = { x: Math.round(aStat.minX), y: Math.round(aStat.minY), width: Math.round(aStat.bw), height: Math.round(aStat.bh) };
    return {
        version: "2.0",
        has_landmarks: true,
        source: "color",
        image: { filename: "customer_001.jpg", width: W, height: H },
        face: { detected: false, bbox: null },
        lip_analysis: {
            detected: true, confidence: 0.6, mouth_bbox: mouthBbox,
            landmarks: {
                left_corner: uoRaw[0], right_corner: uoRaw[uoRaw.length - 1],
                cupid_left: uoRaw[4], cupid_center: uoRaw[5], cupid_right: uoRaw[6],
                upper_center: uoRaw[5], lower_center: loRaw[5],
            },
            original_contour: { upper_lip: { points: uo, control_points: uoRaw }, lower_lip: { points: lo, control_points: loRaw } },
            outer_contour: { points: closedContourPts, normalized_points: normContourPts, closed: true },
            control_points: controlPoints,
            upper_outer: uo, upper_inner: ui, lower_outer: lo, lower_inner: li,
        },
        control_points: controlPoints,
        upper_control_points: uoRaw,
        lower_control_points: loRaw,
        outer_closed_points: closedContourPts,
        upper_outer: uo, upper_inner: ui,
        upper_cx: uStat.cx, upper_cy: uStat.cy, upper_bw: uStat.bw, upper_bh: uStat.bh,
        lower_outer: lo, lower_inner: li,
        lower_cx: lStat.cx, lower_cy: lStat.cy, lower_bw: lStat.bw, lower_bh: lStat.bh,
        center_x: aStat.cx, center_y: aStat.cy, width: aStat.bw, height: aStat.bh,
        img_w: W, img_h: H,
    };
}
/**
 * 눈썹 한쪽만 찍은 사진에서 눈썹을 찾는다 (2026-11-30 원장님).
 * 손님이 얼굴 전체를 보이기 싫어 눈 · 눈썹만 찍어 보내는 일이 있다. 얼굴 인식은 얼굴 전체가
 * 보여야 돌므로, 그때는 '주변 피부보다 어두운 가로로 긴 띠' 를 눈썹으로 본다.
 *   px : RGBA 바이트 (sw × sh) — 작게 줄인 사진
 *   → { side, tail:[x,y], head:[x,y], up:[[x,y]×5], lo:[[x,y]×5], eye:{x,y}|null, tilt, conf } (작은 사진 좌표) 또는 null
 *     side: 'left' = 사진 왼쪽에 놓인 눈썹(꼬리가 왼쪽), 'right' = 사진 오른쪽 눈썹(꼬리가 오른쪽)
 */
function browFromPixels(px, sw, sh) {
    const N = sw * sh;
    const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    const LUT = new Float32Array(256); for (let i = 0; i < 256; i++) LUT[i] = lin(i);
    const f = (t) => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
    const Lc = new Float32Array(N), Ac = new Float32Array(N);
    for (let i = 0; i < N; i++) {
        const R = LUT[px[i * 4]], G = LUT[px[i * 4 + 1]], B = LUT[px[i * 4 + 2]];
        const fx = f((R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047), fy = f(R * 0.2126 + G * 0.7152 + B * 0.0722);
        Lc[i] = 116 * fy - 16; Ac[i] = 500 * (fx - fy);
    }
    // 상자 흐리기 (적분 영상)
    const blur = (src, r) => {
        const I = new Float64Array((sw + 1) * (sh + 1));
        for (let y = 0; y < sh; y++) { let row = 0; for (let x = 0; x < sw; x++) { row += src[y * sw + x]; I[(y + 1) * (sw + 1) + x + 1] = I[y * (sw + 1) + x + 1] + row; } }
        const out = new Float32Array(N);
        for (let y = 0; y < sh; y++) {
            const y0 = Math.max(0, y - r), y1 = Math.min(sh, y + r + 1);
            for (let x = 0; x < sw; x++) {
                const x0 = Math.max(0, x - r), x1 = Math.min(sw, x + r + 1);
                out[y * sw + x] = (I[y1 * (sw + 1) + x1] - I[y0 * (sw + 1) + x1] - I[y1 * (sw + 1) + x0] + I[y0 * (sw + 1) + x0]) / ((y1 - y0) * (x1 - x0));
            }
        }
        return out;
    };
    // 피부 바탕: 어두운 것(털 · 눈썹)을 바탕값으로 바꿔 두 번 흐린다 — 눈썹이 바탕을 끌어내리지 않게
    const R0 = Math.max(4, Math.round(Math.max(sw, sh) * 0.1));
    const bg1 = blur(Lc, R0);
    const L2 = new Float32Array(N); for (let i = 0; i < N; i++) L2[i] = Math.max(Lc[i], bg1[i]);
    const bg = blur(L2, R0);
    const Am = (() => { const a = Float32Array.from(Ac).sort(); return a[a.length >> 1]; })();
    const D = new Float32Array(N);
    let dmax = 0;
    for (let i = 0; i < N; i++) {
        // 입술처럼 붉은 곳은 눈썹이 아니다
        const d = Ac[i] - Am > 9 ? 0 : bg[i] - Lc[i];
        D[i] = d > 0 ? d : 0; if (D[i] > dmax) dmax = D[i];
    }
    if (dmax < 8) return null;
    // 오츠 문턱 (어두운 쪽만)
    const BINS = 64, hist = new Float64Array(BINS);
    let cnt = 0;
    for (let i = 0; i < N; i++) if (D[i] > 2) { hist[Math.min(BINS - 1, Math.floor(D[i] / dmax * BINS))]++; cnt++; }
    let sumAll = 0; for (let k = 0; k < BINS; k++) sumAll += k * hist[k];
    let wB = 0, sumB = 0, best = -1, bestK = 8;
    for (let k = 0; k < BINS; k++) {
        wB += hist[k]; if (!wB) continue;
        const wF = cnt - wB; if (!wF) break;
        sumB += k * hist[k];
        const mB = sumB / wB, mF = (sumAll - sumB) / wF, bt = wB * wF * (mB - mF) * (mB - mF);
        if (bt > best) { best = bt; bestK = k; }
    }
    const thr = Math.max(6, Math.min(22, (bestK + 1) / BINS * dmax));
    let M = new Uint8Array(N);
    for (let i = 0; i < N; i++) M[i] = D[i] > thr ? 1 : 0;
    const morph = (src, rx, ry, grow) => {
        const tmp = new Uint8Array(N), out = new Uint8Array(N);
        for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
            let v = grow ? 0 : 1;
            for (let d = -rx; d <= rx && (grow ? !v : v); d++) { const xx = Math.min(sw - 1, Math.max(0, x + d)); v = grow ? (v | src[y * sw + xx]) : (v & src[y * sw + xx]); }
            tmp[y * sw + x] = v;
        }
        for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
            let v = grow ? 0 : 1;
            for (let d = -ry; d <= ry && (grow ? !v : v); d++) { const yy = Math.min(sh - 1, Math.max(0, y + d)); v = grow ? (v | tmp[yy * sw + x]) : (v & tmp[yy * sw + x]); }
            out[y * sw + x] = v;
        }
        return out;
    };
    // 털은 가늘고 성기다 — 가로로 넉넉히 이어 붙인 뒤 점 · 잔털을 지운다
    const rx = Math.max(2, Math.round(sw * 0.025)), ry = Math.max(1, Math.round(sh * 0.012));
    M = morph(morph(M, rx, ry, true), rx, ry, false);
    M = morph(morph(M, 1, 1, false), 1, 1, true);
    const lab = new Int32Array(N).fill(-1), comps = [];
    for (let i = 0; i < N; i++) {
        if (!M[i] || lab[i] >= 0) continue;
        const id = comps.length, q = [i]; lab[i] = id;
        let n = 0, sx = 0, sy = 0, x0 = sw, x1 = 0, y0 = sh, y1 = 0, mass = 0;
        while (q.length) {
            const p = q.pop(), x = p % sw, y = (p / sw) | 0;
            n++; sx += x; sy += y; mass += D[p];
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
            if (x > 0 && M[p - 1] && lab[p - 1] < 0) { lab[p - 1] = id; q.push(p - 1); }
            if (x < sw - 1 && M[p + 1] && lab[p + 1] < 0) { lab[p + 1] = id; q.push(p + 1); }
            if (y > 0 && M[p - sw] && lab[p - sw] < 0) { lab[p - sw] = id; q.push(p - sw); }
            if (y < sh - 1 && M[p + sw] && lab[p + sw] < 0) { lab[p + sw] = id; q.push(p + sw); }
        }
        const w = x1 - x0 + 1, h = y1 - y0 + 1;
        comps.push({ id, n, mass, x0, x1, y0, y1, w, h, cx: sx / n, cy: sy / n });
    }
    const isBand = (c) => c.w >= sw * 0.22 && c.w / c.h >= 1.8 && c.h <= sh * 0.5 && c.cy <= sh * 0.85;
    const bands = comps.filter(isBand).sort((a, b) => b.mass - a.mass);
    if (!bands.length) return null;
    const overlap = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) / Math.min(a.w, b.w);
    let brow = bands[0];
    const above = bands.filter((c) => c !== brow && c.cy < brow.cy - brow.h * 0.5 && overlap(c, brow) > 0.35 && c.mass > brow.mass * 0.2);
    if (above.length) brow = above.sort((a, b) => a.cy - b.cy)[0];
    const below = bands.filter((c) => c !== brow && c.cy > brow.cy + brow.h * 0.5 && overlap(c, brow) > 0.3)
        .sort((a, b) => b.mass - a.mass);
    const eyeC = below[0] || null;
    // 머리카락: 가로로 길지 않은 큰 어두운 덩어리
    const hairs = comps.filter((c) => !isBand(c) && c.n > N * 0.03 && c.y0 < brow.y1);

    // 칸마다 눈썹 위 · 아래
    const top = new Float32Array(sw).fill(NaN), bot = new Float32Array(sw).fill(NaN);
    for (let x = brow.x0; x <= brow.x1; x++) {
        for (let y = brow.y0; y <= brow.y1; y++) if (lab[y * sw + x] === brow.id) { if (isNaN(top[x])) top[x] = y; bot[x] = y; }
    }
    const cols = []; for (let x = brow.x0; x <= brow.x1; x++) if (!isNaN(top[x])) cols.push(x);
    if (cols.length < sw * 0.18) return null;
    const sm = (arr, x, r) => { let s = 0, k = 0; for (let d = -r; d <= r; d++) { const v = arr[x + d]; if (v === v && v !== undefined) { s += v; k++; } } return k ? s / k : NaN; };
    const rr = Math.max(1, Math.round(cols.length * 0.04));
    const xa = cols[0], xb = cols[cols.length - 1], span = xb - xa;
    const th = (x) => sm(bot, x, rr) - sm(top, x, rr) + 1;
    const endAvg = (from, to) => { let s = 0, k = 0; for (let x = Math.round(from); x <= Math.round(to); x++) { const t = th(x); if (t === t) { s += t; k++; } } return k ? s / k : 0; };
    const tL = endAvg(xa, xa + span * 0.2), tR = endAvg(xb - span * 0.2, xb);
    // 눈썹산: 윗선이 가장 높은 곳 (앞머리에서 2/3 쯤, 꼬리 쪽)
    let pk = xa, pv = Infinity;
    for (let x = xa + Math.round(span * 0.1); x <= xb - Math.round(span * 0.1); x++) { const v = sm(top, x, rr * 2); if (v < pv) { pv = v; pk = x; } }
    const rel = (pk - (xa + xb) / 2) / (span / 2);
    // 털 결: 앞머리 털은 위로 서고(가로 방향 변화가 큼) 꼬리 털은 옆으로 눕는다(세로 방향 변화가 큼)
    const grain = (from, to) => {
        let ex = 0, ey = 0;
        for (let x = Math.max(1, Math.round(from)); x <= Math.min(sw - 2, Math.round(to)); x++) {
            const t0 = top[x], b0 = bot[x]; if (t0 !== t0) continue;
            for (let y = Math.max(1, t0 - 1); y <= Math.min(sh - 2, b0 + 1); y++) {
                const i = y * sw + x;
                const gx = Lc[i + 1] - Lc[i - 1], gy = Lc[i + sw] - Lc[i - sw];
                ex += gx * gx; ey += gy * gy;
            }
        }
        return ey > 0 ? ex / ey : 1;
    };
    const gL = grain(xa, xa + span * 0.3), gR = grain(xb - span * 0.3, xb);
    let vote = 0;                        // + 이면 앞머리가 왼쪽
    if (Math.abs(gL - gR) > 0.1 * Math.max(gL, gR)) vote += gL > gR ? 1.5 : -1.5;
    if (Math.abs(tL - tR) > 0.15 * Math.max(tL, tR)) vote += tL > tR ? 0.5 : -0.5;
    if (Math.abs(rel) > 0.25) vote += rel > 0 ? 1 : -1;            // 눈썹산은 꼬리 쪽에 있다
    // 눈: 꼬리는 눈꼬리 바깥까지 나가고 앞머리는 앞눈꼬리 위에서 시작한다
    if (eyeC) { const oL = eyeC.x0 - brow.x0, oR = brow.x1 - eyeC.x1; if (Math.abs(oL - oR) > sw * 0.06) vote += oR > oL ? 1 : -1; }
    // 관자놀이 머리카락이 보이면 그쪽이 꼬리다 — 가장 믿을 만한 단서
    hairs.forEach((c) => { if (c.y0 < brow.y0 && c.cx < brow.x0 + brow.w * 0.1) vote -= 3; if (c.y0 < brow.y0 && c.cx > brow.x1 - brow.w * 0.1) vote += 3; });
    const headLeft = vote >= 0;
    const side = headLeft ? "right" : "left";
    const tailX = headLeft ? xb : xa, headX = headLeft ? xa : xb;
    const F = [0.03, 0.27, 0.5, 0.73, 0.97];
    const up = [], lo = [];
    F.forEach((fr) => {
        let x = Math.round(tailX + (headX - tailX) * fr);
        x = Math.max(xa, Math.min(xb, x));
        up.push([x, sm(top, x, rr)]); lo.push([x, sm(bot, x, rr)]);
    });
    let eye = null, tilt = 0;
    if (eyeC) {
        // 감은 눈의 속눈썹 선 양 끝으로 기울기를 잰다
        const mid = (x) => { let a = NaN, b = NaN; for (let y = eyeC.y0; y <= eyeC.y1; y++) if (lab[y * sw + x] === eyeC.id) { if (a !== a) a = y; b = y; } return (a + b) / 2; };
        const e0 = eyeC.x0 + Math.round(eyeC.w * 0.08), e1 = eyeC.x1 - Math.round(eyeC.w * 0.08);
        const m0 = mid(e0), m1 = mid(e1);
        eye = { x: eyeC.cx, y: eyeC.cy };
        if (m0 === m0 && m1 === m1) {
            const t = Math.atan2(m1 - m0, e1 - e0) * 180 / Math.PI;
            if (Math.abs(t) < 25) tilt = t;
        }
    } else {
        // 눈이 안 보이면 눈썹 양 끝을 잇는 선으로 사진 기울기를 어림한다 (덜 믿으므로 70% 만)
        const lY = (sm(top, xa, rr) + sm(bot, xa, rr)) / 2, rY = (sm(top, xb, rr) + sm(bot, xb, rr)) / 2;
        const t = Math.atan2(rY - lY, span) * 180 / Math.PI * 0.7;
        if (t === t) tilt = Math.max(-20, Math.min(20, t));
    }
    let mass = 0; brow && (mass = brow.mass / brow.n);
    return { side, headLeft, vote, up, lo, tail: [tailX, (sm(top, tailX, rr) + sm(bot, tailX, rr)) / 2], head: [headX, (sm(top, headX, rr) + sm(bot, headX, rr)) / 2],
             eye, tilt, conf: mass / thr, box: [brow.x0, brow.y0, brow.x1, brow.y1], eyeBox: eyeC ? [eyeC.x0, eyeC.y0, eyeC.x1, eyeC.y1] : null, thr };
}

/**
 * 눈썹 한쪽만 찍은 사진 — 얼굴 인식이 실패했을 때 쓴다.
 * detectFaceGeometry 와 비슷한 모양으로 돌려주되 한쪽만 채운다:
 *   { single: 'left'|'right', tilt, eye: {x,y}|null, [side]: { cx, cy, width, height, angle, pts, head, tail } }
 * pts 는 얼굴 인식과 같은 순서 — 윗줄 5점(꼬리→머리), 아랫줄 5점(꼬리→머리).
 */
export function detectBrowByColor(imgEl) {
    const W = imgEl.naturalWidth || imgEl.width, H = imgEl.naturalHeight || imgEl.height;
    if (!W || !H) return null;
    const S = Math.min(1, 320 / Math.max(W, H));
    const sw = Math.max(16, Math.round(W * S)), sh = Math.max(16, Math.round(H * S));
    const cv = document.createElement("canvas"); cv.width = sw; cv.height = sh;
    const g = cv.getContext("2d", { willReadFrequently: true });
    g.drawImage(imgEl, 0, 0, sw, sh);
    const px = g.getImageData(0, 0, sw, sh).data;
    cv.width = 0; cv.height = 0;
    const r = browFromPixels(px, sw, sh);
    if (!r || !(r.conf > 0.6)) return null;
    const kx = W / sw, ky = H / sh;
    const P = (p) => [Math.round(p[0] * kx * 10) / 10, Math.round(p[1] * ky * 10) / 10];
    const pts = r.up.map(P).concat(r.lo.map(P));
    const tail = P(r.tail), head = P(r.head);
    const ys = pts.map((p) => p[1]);
    const brow = {
        cx: pts.reduce((a, p) => a + p[0], 0) / pts.length,
        cy: pts.reduce((a, p) => a + p[1], 0) / pts.length,
        width: Math.hypot(head[0] - tail[0], head[1] - tail[1]),
        height: Math.max(1, Math.max.apply(null, ys) - Math.min.apply(null, ys)),
        angle: (Math.atan2(head[1] - tail[1], head[0] - tail[0]) * 180) / Math.PI,
        pts,
        head, tail,
    };
    // detectFaceGeometry().brows 와 같은 자리에 담는다 — state.brows 로 그대로 쓴다
    const out = { single: r.side, tilt: r.tilt, source: "color", eye: r.eye ? { x: r.eye.x * kx, y: r.eye.y * ky } : null };
    out[r.side] = brow;
    return out;
}

/** 한쪽 눈썹의 앞머리 · 꼬리 방향을 뒤집는다 (자동 판단이 틀렸을 때 원장님이 누른다) */
export function flipSingleBrow(geo) {
    if (!geo || !geo.single) return geo;
    const from = geo.single, to = from === "left" ? "right" : "left";
    const b = geo[from];
    const up = b.pts.slice(0, 5).reverse(), lo = b.pts.slice(5, 10).reverse();
    const nb = Object.assign({}, b, { pts: up.concat(lo), head: b.tail, tail: b.head, angle: (b.angle + 180) % 360 });
    const out = { single: to, tilt: geo.tilt, source: geo.source, eye: geo.eye };
    out[to] = nb;
    return out;
}
