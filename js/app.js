/**
 * app.js — 브로우리스트 모바일 앱 셸
 * =========================================================================
 * Streamlit 이 하던 역할(사진 업로드, 디자인 선택, 파이썬 전처리, 컴포넌트
 * 마운트)을 순수 브라우저 코드로 대체합니다.
 *
 * 캔버스 JS 두 벌은 전역 변수명이 겹치므로(canvas, ctx, targetW ...) 데스크톱판
 * 과 동일하게 iframe 으로 격리해 띄웁니다. 원본 코드를 한 줄도 고치지 않고
 * 그대로 쓸 수 있는 방식입니다.
 * =========================================================================
 */

import { initFaceLandmarker, detectFaceGeometry, detectLipLandmarks, detectLipByColor, detectBrowByColor, flipSingleBrow, standardLipLandmarks, detectEyeLandmarks, detectHairline, detectPose, engineStatus } from "./face-detect.js?v=224";
import { buildEyebrowConfig, lastCanvasRequest } from "./prepare-eyebrow.js?v=224";
import * as License from "./license.js?v=224";
import * as Custom from "./custom-designs.js?v=224";
import * as Update from "./update.js?v=224";
import * as Crm from "./crm-ui.js?v=224";

const BUILD = "224";                   // 에셋 캐시 무효화용 (수정 시 올릴 것)
/**
 * 작업용 사진의 최대 변 길이.
 *
 * 사진 한 장이 메모리를 얼마나 먹는지는 픽셀 수에 비례한다.
 * 1500px 짜리 세로 사진이면 픽셀 250만, ImageData 로 펴면 10MB 다.
 * 여기에 원본 캔버스·합성 캔버스·눈썹 레이어·내보내기 캔버스가 겹치면
 * 저사양 기기에서는 금방 한계에 부딪힌다.
 * 기기가 알려주는 메모리 크기에 맞춰 낮춰 잡는다. (모르면 보수적으로)
 */
const MAX_SIZE = (() => {
    const gb = navigator.deviceMemory;          // 크롬 계열만 알려준다
    if (typeof gb !== "number") return 1400;    // 모르면 중간값
    if (gb <= 2) return 1000;
    if (gb <= 4) return 1200;
    return 1500;
})();
const DEFAULT_BROW_COLOR = "#3D2B1F";
const DEFAULT_LIP_COLOR  = "#E25B6F";

const DEFAULT_DESIGN = "female_arch_natural.png";
// 디자인은 탭(인덱스 파일철)으로 나눠 보여 준다 — DESIGN_TABS. 여성 9장은 2026-10-11 원장님이 준 그림으로 바꿨다.
const DESIGN_TABS = [
    { id: "natural",   label: "자연결" },
    { id: "gradation", label: "그라데이션" },
    { id: "combo",     label: "콤보" },
    { id: "stroke",    label: "헤어스트록" },   // 2026-12-04 원장님 그림 3장 (종이 사진 2장은 배경을 지워 결만) · 남성 앞
    { id: "male",      label: "남성" },
    { id: "mine",      label: "내 디자인" },
];
const EYEBROW_DESIGNS = [
    { file: "female_straight_natural.png",   label: "자연결 · 일자",       tab: "natural",   short: "일자" },
    { file: "female_semiarch_natural.png",   label: "자연결 · 세미아치",   tab: "natural",   short: "세미아치" },
    { file: "female_arch_natural.png",       label: "자연결 · 아치",       tab: "natural",   short: "아치" },
    { file: "female_straight_gradation.png", label: "그라데이션 · 일자",   tab: "gradation", short: "일자" },
    { file: "female_semiarch_gradation.png", label: "그라데이션 · 세미아치", tab: "gradation", short: "세미아치" },
    { file: "female_arch_gradation.png",     label: "그라데이션 · 아치",   tab: "gradation", short: "아치" },
    { file: "female_straight_combo.png",     label: "콤보 · 일자",         tab: "combo",     short: "일자" },
    { file: "female_semiarch_combo.png",     label: "콤보 · 세미아치",     tab: "combo",     short: "세미아치" },
    { file: "female_arch_combo.png",         label: "콤보 · 아치",         tab: "combo",     short: "아치" },
    { file: "hairstroke_1.png",              label: "헤어스트록1",         tab: "stroke",    short: "헤어스트록1" },
    { file: "hairstroke_2.png",              label: "헤어스트록2",         tab: "stroke",    short: "헤어스트록2" },
    { file: "hairstroke_3.png",              label: "헤어스트록3",         tab: "stroke",    short: "헤어스트록3" },
    { file: "male_straight_natural.png",     label: "남성 · 자연결",       tab: "male",      short: "자연결" },
    { file: "male_straight_gradation.png",   label: "남성 · 그라데이션",   tab: "male",      short: "그라데이션" },
    { file: "male_straight_combo.png",       label: "남성 · 콤보",         tab: "male",      short: "콤보" },
];

/** 직접 등록한 디자인은 state.design 에 "custom:<id>" 로 들어간다. */
const CUSTOM_PREFIX = "custom:";

/** 이어서 쓸 밑그림을 몇 장까지 들고 있을지. 많이 쌓으면 그것만으로 메모리를 먹는다. */
const MAX_BASES = 6;
let customDesigns = [];          // 화면에 뿌린 등록 디자인 목록 (buildDesignGrid 가 채운다)

/** 얼굴 인식을 건너뛰고 기본 입술선으로 시작할지. 기기별 설정이라 저장해 둔다. */
const STANDARD_LIP_KEY = "bl.standardLipOnly";
function loadStandardLipOnly() {
    try { return localStorage.getItem(STANDARD_LIP_KEY) === "1"; } catch (e) { return false; }
}
function saveStandardLipOnly(v) {
    try { localStorage.setItem(STANDARD_LIP_KEY, v ? "1" : "0"); } catch (e) {}
}

/** 편집 방식. 퀵은 바로 조절, 메뉴얼은 디자인 선택 + 세부 조정. */
/** 앱을 켜면 언제나 퀵으로 시작한다.
 *  현장에서는 대부분 퀵으로 쓰고, 세부 작업이 필요할 때만 메뉴얼로 넘어간다.
 *  지난번에 메뉴얼로 끝냈다고 다음 손님까지 메뉴얼로 시작할 이유는 없다. */
function loadEditMode() {
    // 프로그램 설정의 '시작 방식' (2026-11-17). 고르지 않았으면 예전처럼 퀵.
    try {
        const shop = JSON.parse(localStorage.getItem("pmus.shop") || "{}");
        return shop && shop.start === "manual" ? "manual" : "quick";
    } catch (e) { return "quick"; }
}
function saveEditMode() { /* 켤 때마다 퀵으로 시작하므로 남겨둘 것이 없다 */ }

const state = {
    photo: null,          // HTMLImageElement (리사이즈 완료)
    photoDataUrl: null,
    // '맨얼굴 위에 그 부위만 얹은 그림' 들. 다른 부위를 편집할 때 배경으로
    // 깔아 두 시술을 한 화면에 같이 보여준다. 여러 장이 쌓이면 그중에서
    // 이어서 쓸 것을 고른다.
    // 자기 부위는 절대 배경에 굽지 않으므로, 눈썹↔입술을 몇 번 오가도
    // 같은 시술이 두 번 겹쳐 그려지지 않는다.
    bases: [],
    baseChoice: null,     // 고른 밑그림의 id ("orig" 면 맨얼굴)

    eyes: null,           // detectFaceGeometry().eyes
    brows: null,          // detectFaceGeometry().brows — 실제로 잰 눈썹 자리
    lipInfo: null,        // detectLipLandmarks 결과
    eyeInfo: null,        // detectEyeLandmarks 결과 (아이라인)
    hairInfo: null,       // detectHairline 결과 (헤어라인)
    eyeClosed: null,      // 눈 감은 사진 {b64, eye_json} — 아이라인 나란히 보기 (기기 밖으로 나가지 않는다)
    mode: "brow",
    design: DEFAULT_DESIGN,
    lic: null,          // License.getLicense() 결과
    mountedKind: null,  // 지금 iframe 에 떠 있는 시뮬레이터 ("brow" | "lip" | null)
    standardLipOnly: loadStandardLipOnly(),   // 인식 건너뛰고 기본 입술선으로
    editMode: loadEditMode(),                 // "quick" | "manual"
};

const $ = (id) => document.getElementById(id);

// ── 유틸 ────────────────────────────────────────────────────────────────

function toast(msg, ms = 2600) {
    const t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, ms);
}

/**
 * 네이티브 스플래시(브로우리스트 로고)를 내린다.
 * launchAutoHide:false 로 띄워두었기 때문에 여기서 직접 내려야 하고,
 * 초기화 중 예외가 나도 화면이 갇히지 않도록 안전 타이머를 함께 건다.
 */
let splashHidden = false;
const SPLASH_MIN_MS = 1000;          // 로고를 최소 1초는 보여준다
const splashShownAt = Date.now();

function hideSplash() {
    if (splashHidden) return;
    // 준비가 1초보다 빨리 끝나면 남은 시간만큼 로고를 더 띄워 둔다.
    const left = SPLASH_MIN_MS - (Date.now() - splashShownAt);
    if (left > 0) { setTimeout(hideSplash, left); return; }

    splashHidden = true;
    const p = globalThis.Capacitor && globalThis.Capacitor.Plugins;
    if (p && p.SplashScreen) p.SplashScreen.hide({ fadeOutDuration: 260 }).catch(() => {});
}
setTimeout(hideSplash, 8000);   // 어떤 이유로든 준비가 안 끝나면 8초 뒤 강제로 내린다

// ── 로딩 안내 (2026-11-29 원장님) — 단계 · 진행 막대 · 멈춘 게 아니라는 안내 ──
// 글자로 단계를 가늠한다: 사진 → 얼굴 → 눈썹 · 입술 → 편집 화면. 막대는 단계 안에서 천천히 차오르고(끝까지는 안 감),
// 오래 걸리면 안내 문구가 바뀌며 기다려도 된다는 것을 알린다.
const LD = { step: 0, since: 0, start: 0, timer: 0, tip: 0, wait: 0, on: false };
const LD_DELAY = 700;   // 이보다 빨리 끝나는 기기에서는 안내를 띄우지 않는다
const LD_TIPS = [
    "앱이 멈춘 게 아니에요. 얼굴을 찾고 있어요.",
    "사진에 따라 몇 초 더 걸릴 수 있어요. 잠시만 기다려 주세요.",
    "밝고 정면을 본 사진일수록 빨리 끝나요.",
    "처음 한 번은 인식 엔진을 준비하느라 조금 더 걸려요.",
];
// 사진 가져오는 단계(1)의 안내 — 아이클라우드 · 구글 포토 사진은 폰이 받아 오는 데 몇 초 걸린다 (2026-12-04 원장님)
const LD_TIPS_PICK = [
    "앱이 멈춘 게 아니에요. 사진을 가져오고 있어요.",
    "아이클라우드 · 구글 포토에 있는 사진은 받아 오느라 조금 더 걸려요.",
    "큰 사진은 작업용 크기로 줄이고 있어요. 잠시만 기다려 주세요.",
];
function loadingStepOf(text) {
    const t = String(text || "");
    if (/엔진|얼굴/.test(t)) return 2;
    if (/입술|눈썹|합성|분석/.test(t)) return 3;
    if (/편집|화면/.test(t)) return 4;
    return 1;
}
function drawLoading() {
    const now = Date.now(), inStep = (now - LD.since) / 1000, all = (now - LD.start) / 1000;
    const base = (LD.step - 1) * 25, pct = Math.min(97, base + 24 * (1 - Math.exp(-inStep / 2.5)));
    const fill = $("ld-fill"); if (fill) fill.style.width = pct.toFixed(1) + "%";
    document.querySelectorAll("#ld-steps li").forEach((li) => {
        const s = +li.dataset.s;
        li.classList.toggle("is-done", s < LD.step);
        li.classList.toggle("is-on", s === LD.step);
    });
    const tips = LD.step <= 1 ? LD_TIPS_PICK : LD_TIPS;
    const tip = all < 3 ? 0 : 1 + Math.floor((all - 3) / 4) % (tips.length - 1);
    const note = $("ld-note");
    const key = (LD.step <= 1 ? "p" : "f") + tip;
    if (note && key !== LD.tip) { LD.tip = key; note.textContent = tips[tip]; }
}
function showLoading(text, now) {
    $("loading-text").textContent = text;
    const el = $("canvas-loading");
    const step = loadingStepOf(text);
    if (!LD.on) { LD.on = true; LD.start = Date.now(); LD.step = 0; LD.tip = -1; }
    if (step !== LD.step) { LD.step = step; LD.since = Date.now(); }
    if (!el.hidden) { drawLoading(); return; }
    if (now) {                       // 사진 고르기처럼 사람이 기다리는 걸 아는 때는 바로 띄운다
        if (LD.wait) { clearTimeout(LD.wait); LD.wait = 0; }
        el.hidden = false;
        drawLoading();
        if (!LD.timer) LD.timer = setInterval(drawLoading, 250);
        return;
    }
    if (LD.wait) return;
    LD.wait = setTimeout(() => {
        LD.wait = 0;
        if (!LD.on) return;
        el.hidden = false;
        drawLoading();
        if (!LD.timer) LD.timer = setInterval(drawLoading, 250);
    }, Math.max(0, LD_DELAY - (Date.now() - LD.start)));
}
function hideLoading() {
    $("canvas-loading").hidden = true;
    if (LD.timer) { clearInterval(LD.timer); LD.timer = 0; }
    if (LD.wait) { clearTimeout(LD.wait); LD.wait = 0; }
    LD.step = 0; LD.on = false;
}

/**
 * 파일 → 작업용으로 줄인 이미지 + dataURL
 *
 * 메모리를 아끼려고 두 가지를 지킨다.
 *   · 원본 파일을 base64 로 통째로 들고 있지 않는다. FileReader 로 읽으면
 *     4000×3000 사진이 8MB 짜리 문자열(자바스크립트 안에서는 그 두 배)로
 *     남는다. objectURL 로 넘기고 다 쓰면 바로 놓아준다.
 *   · 결과를 PNG 가 아니라 JPEG 로 만든다. 사진을 PNG 로 담으면
 *     실측 2256KB, JPEG 로는 296KB — 7.6배 차이다. 이 문자열은 앱 셸과
 *     시뮬레이터 양쪽에 여러 벌 복사되므로 차이가 그대로 누적된다.
 *     (눈썹·입술 레이어는 투명이 필요하므로 그대로 PNG 를 쓴다)
 */
function loadCustomerImage(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();

        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("이미지 형식이 아닙니다")); };
        img.onload = () => {
            let { naturalWidth: w, naturalHeight: h } = img;
            const scale = Math.min(1, MAX_SIZE / Math.max(w, h));
            w = Math.round(w * scale);
            h = Math.round(h * scale);

            const c = document.createElement("canvas");
            c.width = w; c.height = h;
            const ctx = c.getContext("2d");
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(img, 0, 0, w, h);

            const dataUrl = c.toDataURL("image/jpeg", 0.9);
            c.width = 0; c.height = 0;          // 작업용 캔버스 즉시 반납
            // objectURL 을 놓아주면 원본 비트맵도 함께 회수된다.
            // (img.src 를 비우면 로드를 다시 걸어 onerror 가 난다 — 건드리지 않는다)
            URL.revokeObjectURL(url);

            const out = new Image();
            out.onerror = () => reject(new Error("이미지를 준비하지 못했습니다"));
            out.onload = () => resolve({ img: out, dataUrl });
            out.src = dataUrl;
        };

        img.src = url;
    });
}

/** 사용자가 지은 디자인 이름을 그대로 HTML 에 넣지 않도록 막는다. */
function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (ch) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
}

function loadImage(src) {
    return new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () => reject(new Error("이미지 로드 실패: " + src));
        i.src = src;
    });
}

async function fetchText(url) {
    const r = await fetch(url + (url.includes("?") ? "&" : "?") + "v=" + BUILD);
    if (!r.ok) throw new Error(`${url} 로드 실패 (${r.status})`);
    return r.text();
}

/**
 * 안드로이드 시스템 바(상태표시줄·네비게이션 바) 높이를 잰다.
 * targetSdk 35+ 부터 앱이 화면 끝까지 그려지므로, 그대로 두면 시뮬레이터 상단 버튼과
 * 하단 시트가 시스템 바에 가려진다. iframe 안에서는 env(safe-area-inset-*) 가
 * 0 으로 나오기 때문에 바깥(앱 셸)에서 재서 넘겨준다.
 */
/**
 * 아이폰 · 아이패드 상태표시줄 아래 흐림 띠 (2026-12-04 원장님 — iOS 업데이트 뒤 일부 아이폰에서
 * 맨 위 [사진 · 디자인 변경] 줄이 흐림에 덮여 눌리지 않음). 상태표시줄이 화면에 겹칠 때(홈 화면 웹앱)만
 * 그 아래로 이만큼 더 비운다. 아이패드 넓은 화면은 mobile-ui.js layoutWide 가 따로 24px 내린다.
 */
function iosTopBand(top) {
    const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    return ios && top > 0 ? 22 : 0;
}

function safeAreaInsets() {
    const probe = document.createElement("div");
    probe.style.cssText =
        "position:fixed;visibility:hidden;pointer-events:none;" +
        "top:0;left:0;" +
        "padding-top:env(safe-area-inset-top);" +
        "padding-bottom:env(safe-area-inset-bottom);" +
        "padding-left:env(safe-area-inset-left);" +
        "padding-right:env(safe-area-inset-right);";
    document.body.appendChild(probe);
    const cs = getComputedStyle(probe);
    const px = (v) => Math.round(parseFloat(v) || 0);
    const out = {
        top: px(cs.paddingTop), bottom: px(cs.paddingBottom),
        left: px(cs.paddingLeft), right: px(cs.paddingRight),
    };
    probe.remove();
    return out;
}

/** {{key}} 치환 */
function fillTemplate(tpl, cfg) {
    return tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => (cfg[k] !== undefined ? String(cfg[k]) : ""));
}

// ── 시뮬레이터 마운트 ───────────────────────────────────────────────────

/**
 * 추출한 css + 마크업 + CFG + 캔버스 JS 를 한 장의 문서로 조립해 iframe 에 띄웁니다.
 * Streamlit components.html 이 만들던 환경과 동일합니다.
 */
// ── 암전(먹통) 방지 ─────────────────────────────────────────────────────
// 편집 화면은 body.sim-fullscreen 으로 위쪽 단계를 전부 숨긴다. 그래서
// '전체화면인데 정작 캔버스는 안 보이는' 상태가 되면 화면에 아무것도 남지
// 않고, 빠져나올 버튼조차 없다. 여기서 그 상태가 생길 길을 막는다.
//
//   renderToken  화면을 벗어났는데 뒤늦게 끝난 렌더가 편집 화면을 띄우는 것
//   mountGen     이미 내려간 iframe 이 뒤늦게 보내는 준비 완료 신호
//   watchdog     어떤 이유로든 준비 완료가 오지 않을 때의 탈출구
let renderToken = 0;
let mountGen = 0;
let readyWatchdog = null;

/** 진행 중인 렌더를 버린다 (화면을 벗어날 때 부른다) */
function cancelRender() {
    renderToken++;
    if (readyWatchdog) { clearTimeout(readyWatchdog); readyWatchdog = null; }
}

/** 편집 화면을 접고 설정 화면으로 돌아간다. 막힌 상태에서 빠져나오는 길이다. */
function bailToSettings(msg) {
    frameHeightLocked = false;
    document.body.classList.remove("sim-fullscreen");
    $("sim-frame").srcdoc = "";
    $("sim-frame").style.height = "";
    state.mountedKind = null;
    $("step-canvas").hidden = true;
    openSettings(true);
    if (msg) toast(msg, 4000);
}

let i18nJsText = null;
/** 편집 화면(iframe) <head> 에 넣을 언어팩 — 고른 언어 · 사전 · i18n.js */
async function i18nFrameHead() {
    const I = window.PMUS_I18N;
    if (!I || I.lang === "ko") return "";
    try { await I.ready; } catch (e) { /* 사전을 못 받았으면 한국어로 */ }
    const d = I.dict();
    if (!d) return "";
    if (i18nJsText === null) i18nJsText = await fetchText("js/i18n.js").catch(() => "");
    if (!i18nJsText) return "";
    // </script> 가 글자 속에 있으면 문서가 끊기므로 < 를 바꿔 둔다
    const json = JSON.stringify(d).replace(/</g, "\\u003c");
    return `<script>window.__I18N_LANG=${JSON.stringify(I.lang)};window.__I18N_DICT=${json};<\/script><script>${i18nJsText}<\/script>`;
}

async function mountSimulator(kind, cfg) {
    // 파일을 받아오는 동안에도 화면을 벗어날 수 있다. 받아온 뒤 한 번 더 본다.
    const my = renderToken;
    const [css, markup, js, muiCss, skinCss, muiJs, helperJs, iconJs] = await Promise.all([
        fetchText(`css/${kind}.css`),
        fetchText(`js/${kind}-markup.html`),
        fetchText(`js/${kind}-canvas.js`),
        fetchText("css/mobile-ui.css"),
        fetchText("css/skins.css"),
        fetchText("js/mobile-ui.js"),
        // 원래 눈썹을 흐리게 하는 계산. 캔버스 JS 가 바로 쓰므로 그보다 먼저 싣는다.
        kind === "brow" ? fetchText("js/brow-erase.js") : Promise.resolve(""),
        // 이모지 → 선 아이콘 (앱 화면과 같은 표)
        fetchText("js/line-icons.js"),
    ]);
    // 언어팩 (2026-11-20) — 편집 화면에도 같은 사전을 실어 보낸다. 한국어면 아무것도 싣지 않는다.
    const i18nHead = await i18nFrameHead();
    // 앱 안 알림창 (주소가 안 보이는 확인 · 경고 창) — 편집 화면에도 같은 것을
    const dialogJs = await fetchText("js/dialog.js").catch(() => "");

    // 이번 마운트의 번호. **문서 문자열을 만들기 전에** 넣어야 한다.
    // CFG 는 아래에서 JSON 으로 굳어 iframe 안에 박히므로, 그 뒤에 넣으면
    // 시뮬레이터는 번호를 모른 채 뜨고 준비 완료 신호가 전부 걸러진다.
    cfg.mount_gen = ++mountGen;
    // 작업 이어하기 — 되살릴 조절값이 있으면 이번 편집 화면에만 실어 보낸다
    if (pendingRestore && pendingRestore.kind === kind) {
        cfg.restore = pendingRestore.state;
        SESS.sim = { kind: kind, gen: mountGen, state: pendingRestore.state };
    }
    pendingRestore = null;
    // 저장 사진에 찍을 상호 (2026-10-30 — 묶음 할인 키를 다른 매장이 빌려 쓰지 못하게, 정상 구매자에게는 홍보)
    cfg.owner_shop = ownerShopLabel();

    // 모바일 재배치 레이어는 캔버스 JS 가 전부 실행된 뒤에 붙여야
    // 기존 컨트롤의 이벤트 핸들러가 살아 있는 상태로 이동시킬 수 있다.
    const sa = safeAreaInsets();
    let doc = `<!DOCTYPE html>
<html lang="ko" translate="no" class="notranslate" data-skin="${shopSet.theme ? "midnight" : currentSkin()}"><head><meta charset="utf-8"><meta name="google" content="notranslate">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<style>:root{--sa-top:${sa.top}px;--sa-band:${iosTopBand(sa.top)}px;--sa-bottom:${sa.bottom}px;--sa-left:${sa.left}px;--sa-right:${sa.right}px}</style>${i18nHead}
<script>(function(){
function s(k,m){try{window.parent.postMessage({type:"mui:err",kind:k,msg:String(m).slice(0,240)},"*")}catch(e){}}
window.addEventListener("error",function(e){var t=e.target;
if(t&&t!==window&&t.tagName){var u=String(t.src||t.href||"");if(!u||u===location.href||u===document.baseURI)return;s("그림","<"+t.tagName.toLowerCase()+"> 못 읽음 "+u.slice(0,40));return}
s("오류",(e.message||"")+" @"+(e.lineno||0))},true);
window.addEventListener("unhandledrejection",function(e){var r=e.reason;s("미처리",(r&&r.message)||r)});
window.__blReport=s;})();<\/script>
<style>${shopRecolor(css)}</style>
<style>${skinCss}</style>
<style>${shopRecolor(muiCss)}</style>${shopFrameStyle()}</head>
<body>
${fillTemplate(shopRecolor(markup), cfg)}
<script>${iconJs}<\/script>
<script>${dialogJs}<\/script>
<script>window.CFG = ${JSON.stringify(cfg)};<\/script>
<script>${helperJs}<\/script>
<script>${js}<\/script>
<script>${muiJs}<\/script>
<script>(function(){
/* 작업 이어하기 — 조절값이 바뀌면 앱 본체에 알리고, 되살릴 값이 실려 왔으면 적용한다 */
var last="",K="${kind}",R=window.CFG&&window.CFG.restore;
function snap(){try{if(typeof window.__blGetState!=="function")return;var st=window.__blGetState();var j=JSON.stringify(st);if(j===last)return;last=j;
window.parent.postMessage({type:"mui:state",gen:window.CFG.mount_gen,kind:K,state:JSON.parse(j)},"*")}catch(e){}}
function begin(){setInterval(snap,1500);
document.addEventListener("visibilitychange",function(){if(document.visibilityState!=="visible")snap()});
window.addEventListener("pagehide",snap)}
function put(){try{window.__blSetState(R)}catch(e){if(window.__blReport)window.__blReport("이어하기",e&&e.message)}}
if(R&&typeof window.__blSetState==="function"){
/* 그림이 다 실린 뒤 자리를 다시 잡는 초기화가 있어, 조금 사이를 두고 두 번 적용한다 */
setTimeout(put,500);setTimeout(function(){put();begin()},1600)}else begin();
})();<\/script>
</body></html>`;

    if (my !== renderToken) return;

    // 재마운트 시 이전 상태 해제 (눈썹 ↔ 입술 전환 등)
    frameHeightLocked = false;
    document.body.classList.remove("sim-fullscreen");

    const frame = $("sim-frame");
    frame.style.height = "";
    frame.srcdoc = doc;
    // doc 은 사진과 캔버스 JS 를 합친 수 MB 짜리 문자열이다.
    // srcdoc 에 넘긴 뒤에는 붙들고 있을 이유가 없다.
    doc = null;
    state.mountedKind = kind;
    $("step-canvas").hidden = false;

    // 준비 완료가 끝내 오지 않으면(스크립트 오류·메모리 부족 등) 갇히지 않게
    // 설정 화면으로 되돌린다.
    const gen = cfg.mount_gen;
    if (readyWatchdog) clearTimeout(readyWatchdog);
    readyWatchdog = setTimeout(() => {
        readyWatchdog = null;
        if (gen !== mountGen) return;                       // 이미 다시 띄웠다
        if (document.body.classList.contains("sim-fullscreen")) return;   // 잘 떴다
        bailToSettings("편집 화면을 열지 못했습니다. 다시 시도해 주세요.");
    }, 12000);   // 저사양 기기에서 캔버스가 늦게 뜨는 것을 실패로 보지 않게 넉넉히
}

/**
 * 결과 사진을 기기 사진첩에 저장한다.
 *
 * 안드로이드 WebView 는 <a download> 를 처리하지 않아 눌러도 아무 일이
 * 일어나지 않는다. 그래서 시뮬레이터 안에서 저장 요청을 가로채 여기로 넘기고,
 * 네이티브 플러그인이 MediaStore 를 통해 갤러리에 넣는다.
 * 앱이 아닌 브라우저에서 열었을 때는 원래대로 링크 내려받기로 떨어진다.
 */
const saveQueue = [];
let saveRunning = false;

/**
 * 저장 파일 이름을 하나로: PMUS_고객명_날짜_부위(_비교).jpg (2026-10-21)
 * 웹앱은 갤러리에 폴더를 만들 수 없어서, 이름 앞머리 'PMUS' 로 검색해 한 번에 모아 보게 한다.
 * 고객관리에 남기는 사진은 이 파일과 상관없이 앱 안 장부에 따로 복사돼 있다 (갤러리에서 지워도 남는다).
 */
function pmusFileName(orig) {
    const o = String(orig || "");
    const ext = /\.png$/i.test(o) ? ".png" : ".jpg";
    const d = new Date(), z = (n) => String(n).padStart(2, "0");
    const when = d.getFullYear() + z(d.getMonth() + 1) + z(d.getDate()) + "_" + z(d.getHours()) + z(d.getMinutes()) + z(d.getSeconds());
    const PART = { brow: "눈썹", lip: "입술", eyeline: "아이라인", hairline: "헤어라인" };
    const part = PART[state.mountedKind || state.mode] || "";
    let who = "";
    try { const c = typeof Crm !== "undefined" && Crm.getCurrent && Crm.getCurrent(); if (c && c.name) who = c.name; } catch (e) { /* 고객관리 없음 */ }
    who = who.replace(/[\\/:*?"<>|\s]+/g, "").slice(0, 20);
    const extra = /비교|compare|split|2분할/i.test(o) ? "_비교" : /전체|all/i.test(o) ? "_묶음" : "";
    return ["PMUS", who, when, part].filter(Boolean).join("_") + extra + ext;
}

let stampChain = Promise.resolve();
let stampPending = 0;
function saveToGallery(dataUrl, filename) {
    filename = pmusFileName(filename);
    // '전체 저장' 은 여러 장이 한꺼번에 몰려온다. 동시에 쓰면 사진첩에
    // 뒤엉키므로 줄을 세워 한 장씩 처리하고, 끝나면 몇 장인지 알린다.
    // 매장 로고를 찍는 동안(그림을 다시 굽는다)에도 들어온 차례가 바뀌지 않게 한 줄로 잇고,
    // 몰려온 것을 다 찍은 뒤에 한꺼번에 넘긴다 — 아이폰은 여러 장을 '저장' 창 하나로 넘겨야 한다.
    stampPending++;
    stampChain = stampChain
        .then(() => shopStamp(dataUrl))
        .then((stamped) => {
            saveQueue.push({ dataUrl: stamped, filename });
            if (--stampPending === 0 && !saveRunning) runSaveQueue();
        });
}

/**
 * 저장하는 사진에 매장 로고를 찍는다 (2026-11-18 원장님 요청).
 * 로고가 없거나 '넣지 않기' 면 그대로 돌려준다. 실패해도 저장은 되어야 하므로 원래 사진을 돌려준다.
 * 크기는 사진 짧은 변의 15%, 아래쪽 자리는 안내 띠 · 상호 글자를 피해 조금 올려 찍는다.
 */
function shopStamp(dataUrl) {
    if (typeof shopSet === "undefined" || !shopSet.logo || shopSet.stamp === "off") return Promise.resolve(dataUrl);
    return Promise.all([loadImage(dataUrl), loadImage(shopSet.logo)]).then(([im, lg]) => {
        const w = im.naturalWidth, h = im.naturalHeight;
        if (!w || !h || !lg.naturalWidth) return dataUrl;
        const c = document.createElement("canvas");
        c.width = w; c.height = h;
        const x = c.getContext("2d");
        x.drawImage(im, 0, 0);
        const box = Math.min(w, h) * 0.15, m = Math.min(w, h) * 0.03;
        const k = Math.min(box / lg.naturalWidth, box / lg.naturalHeight);
        const lw = lg.naturalWidth * k, lh = lg.naturalHeight * k;
        const right = shopSet.stamp === "tr" || shopSet.stamp === "br";
        const bottom = shopSet.stamp === "bl" || shopSet.stamp === "br";
        const px = right ? w - m - lw : m;
        const py = bottom ? h - Math.max(m, h * 0.11) - lh : m + Math.min(w, h) * 0.05;
        x.imageSmoothingQuality = "high";
        x.globalAlpha = 0.92;
        x.drawImage(lg, px, py, lw, lh);
        const out = /^data:image\/png/i.test(dataUrl) ? c.toDataURL("image/png") : c.toDataURL("image/jpeg", 0.92);
        c.width = 0; c.height = 0;
        return out;
    }).catch(() => dataUrl);
}

async function runSaveQueue() {
    // 아이폰 웹앱: 사진첩에 바로 못 쓴다. 모아서 '사진 앱에 저장' 창으로 넘긴다
    // (공유 창 → 이미지 저장). pwa.js 참고.
    // 안드로이드 크롬은 공유 창에 '저장' 이 없으니 아래 내려받기로 바로 저장한다
    // (갤러리의 Download 앨범에 들어간다).
    const web = window.PMUSWeb;
    if (web && web.isWeb && web.isIOS && web.canShareImages()) {
        const jobs = saveQueue.splice(0);
        if (jobs.length) web.saveImages(jobs);
        return;
    }
    saveRunning = true;
    const plugins = globalThis.Capacitor && globalThis.Capacitor.Plugins;
    let ok = 0, failed = 0;

    while (saveQueue.length > 0) {
        const job = saveQueue.shift();
        const left = saveQueue.length;

        if (plugins && plugins.GallerySaver) {
            if (left > 0 || ok + failed > 0) toast(`사진첩에 저장 중... ${ok + failed + 1}/${ok + failed + 1 + left}`, 1500);
            try {
                await plugins.GallerySaver.save(job);
                ok++;
            } catch (err) {
                failed++;
                console.error(err);
            }
        } else {
            // 앱이 아닌 브라우저에서는 원래대로 링크 내려받기
            const a = document.createElement("a");
            a.href = job.dataUrl;
            a.download = job.filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            ok++;
        }
    }

    saveRunning = false;
    if (ok) License.countUsage("saves", ok);   // 활용도 지표 — 결과 저장
    if (!plugins || !plugins.GallerySaver) return;
    if (failed === 0) toast(ok === 1 ? "사진첩에 저장했습니다" : `${ok}장을 사진첩에 저장했습니다`);
    else if (ok === 0) toast("저장에 실패했습니다");
    else toast(`${ok}장 저장, ${failed}장 실패`);
}

/** 띄워둔 시뮬레이터를 내린다. (라이선스가 바뀌어 권한이 사라졌을 때) */
function unmountSimulator() {
    cancelRender();
    const frame = $("sim-frame");
    // 아래에서 mountedKind 를 비우므로, 늦게 오는 mui:ready 는 무시된다
    frame.srcdoc = "";
    frame.style.height = "";
    state.mountedKind = null;
    frameHeightLocked = false;
    document.body.classList.remove("sim-fullscreen", "settings-open");
    $("step-canvas").hidden = true;
}

// 모바일 재배치가 켜지면 iframe 은 한 화면에 고정되므로 높이 신호를 무시한다.
let frameHeightLocked = false;

/**
 * 이 메시지가 편집 화면(sim-frame)에서 왔는지.
 *
 * 사파리(WebKit)는 srcdoc iframe 이 window.parent.postMessage 로 보낸 신호의
 * e.source 를 **앱 본체 창(window)** 으로 알려 준다. 크롬처럼 iframe 창과
 * 비교하면 늘 '다른 창' 이 된다. 그래서 본체 창으로 찍힌 것도 받는다 —
 * 이전 iframe 의 늦은 신호는 mount 번호(gen)로 따로 걸러낸다.
 */
function fromSimFrame(e) {
    const frame = $("sim-frame");
    if (!e.source || e.source === window) return true;
    if (e.source === frame.contentWindow) return true;
    try { return e.source.frameElement === frame; } catch (err) { return false; }
}

window.addEventListener("message", (e) => {
    const d = e.data;
    if (!d) return;

    if (d.type === "mui:ready") {
        // 이미 내려간 시뮬레이터가 뒤늦게 보내온 신호는 버린다.
        //
        // 시뮬레이터를 띄우는 도중에 부위 탭을 누르면 화면은 내려가는데,
        // 로딩이 끝난 iframe 이 그제서야 이 신호를 보낸다. 그대로 받아들이면
        // 전체화면 모드가 켜져 위쪽 단계가 전부 숨겨지고, 정작 캔버스는
        // 이미 숨겨진 뒤라 화면에 아무것도 남지 않았다(암전).
        if (!state.mountedKind) return;
        // 보낸 창이 지금 편집 화면인지 본다. 사파리(아이폰)는 e.source 가 iframe 창이
        // 아니라 본체 창으로 나와서, 예전 비교로는 준비 완료가 늘 버려지고 편집 화면이
        // 영영 안 열렸다(2026-09-29). fromSimFrame 참고. 이전 iframe 은 아래 번호가 거른다.
        if (!fromSimFrame(e)) return;
        // srcdoc 을 갈아 끼워도 창 객체는 그대로라 위 검사만으로는 이전
        // iframe 의 신호를 걸러내지 못한다. 띄울 때 심어 둔 번호로 확인한다.
        if (d.gen !== mountGen) return;

        if (readyWatchdog) { clearTimeout(readyWatchdog); readyWatchdog = null; }
        License.countUsage("sims");       // 활용도 지표 — 시뮬레이션
        frameHeightLocked = true;
        document.body.classList.add("sim-fullscreen");
        $("sim-frame").style.height = "";   // CSS(100dvh !important)가 맡는다
        $("step-canvas").hidden = false;
        $("step-canvas").scrollIntoView({ block: "start" });
        return;
    }

    if (d.type === "mui:state") {
        // 편집 화면의 조절값 — 작업 이어하기용으로 들고 있다가 sessionTick 이 적는다
        if (d.gen !== mountGen || !fromSimFrame(e)) return;
        SESS.sim = { kind: d.kind, gen: d.gen, state: d.state };
        if (document.visibilityState !== "visible") sessionTick();
        return;
    }

    if (d.type === "mui:err") {
        // 편집 화면 안에서 터진 것. 그대로 두면 아무 흔적 없이 사라진다.
        diagAdd("[편집화면] " + (d.kind || "") + ": " + (d.msg || ""));
        return;
    }

    if (d.type === "mui:settings") {
        // 나가기 직전에 지금 작업을 구워 둔다. 다른 부위를 고르면 이 그림이
        // 배경이 되어 눈썹과 입술이 한 화면에 같이 보인다.
        requestCapture();
        openSettings(true);
        return;
    }

    if (d.type === "mui:resetAll") {
        resetEverything();
        return;
    }

    // 눈썹 한쪽 사진: 앞머리 · 꼬리 방향을 뒤집어 다시 얹는다
    if (d.type === "mui:flipBrow") {
        if (state.brows && state.brows.single && state.mode === "brow") {
            state.brows = flipSingleBrow(state.brows);
            renderBrow();
        }
        return;
    }

    if (d.type === "mui:saveCustomer") {
        /* 편집 화면에서 '고객 이력으로 저장' 을 눌렀다.
         *
         * 시술 전 자리에는 시뮬레이션에 쓴 원본 사진(얼굴 전체)을 넣는다.
         * 고객이 자기 원래 모습을 기억하는 것이 상담의 출발점이다.
         * 예상 자리에는 방금 구운 화면이 들어간다. */
        if (!hasFeature("crm")) { toast("고객 관리 기능이 없습니다"); return; }
        if (!d.dataUrl) { toast("결과를 굽지 못했습니다. 다시 시도해 주세요", 3200); return; }
        Crm.saveResult({
            area: PART_LABEL[d.part] ? d.part : "brow",
            label: d.label || "",
            before: state.photoDataUrl || null,
            sim: d.dataUrl,
        }).then((rec) => {
            if (rec) toast("고객 이력에 저장했습니다", 2600);
        }).catch((err) => {
            toast("저장하지 못했습니다 — " + err.message, 3600);
        });
        return;
    }

    if (d.type === "mui:captured") {
        if (d.dataUrl && PART_LABEL[d.part]) {
            addBase(d.part, d.dataUrl, d.label);
        }
        return;
    }

    if (d.type === "mui:pickDesign") {
        swapBrowDesign(d.key);
        return;
    }

    if (d.type === "mui:mode") {
        applyEditMode(d.mode === "manual" ? "manual" : "quick", true);
        return;
    }

    if (d.type === "eye:pickClosed") {
        pickClosedEyePhoto();
        return;
    }

    if (d.type === "mui:save") {
        saveToGallery(d.dataUrl, d.filename);
        return;
    }

    if (d.type === "streamlit:setFrameHeight" && typeof d.height === "number") {
        if (frameHeightLocked) return;
        $("sim-frame").style.height = Math.max(600, d.height) + "px";
    }
});

/** 전체화면 편집 중에 위쪽 설정 단계(사진·부위·디자인)를 펴거나 접는다. */
/**
 * 부위·편집 방식에 따라 어떤 단계를 보여줄지 한 곳에서 정한다.
 * 눈썹 디자인 고르기는 메뉴얼에서만 쓴다. 퀵은 바로 편집으로 들어간다.
 */
function updateStepVisibility() {
    // 디자인 그리드는 퀵에서도 열어 둔다 — 다른 것은 '흐름'뿐이다.
    // 메뉴얼은 디자인을 고르는 화면에서 한 번 멈추고, 퀵은 바로 편집으로 간다.
    // 사진을 고르기 전에는 디자인을 보여줄 이유가 없다 (고를 대상이 없다)
    $("step-design").hidden = !(state.mode === "brow" && state.photo);
    $("opt-standard-lip").hidden = state.mode !== "lip";
    document.querySelectorAll(".edit-tab").forEach((t) =>
        t.classList.toggle("is-active", t.dataset.edit === state.editMode));
    updateCarryUI();
}

function openSettings(open) {
    if (open) cancelRender();          // 설정으로 돌아가면 진행 중인 렌더는 버린다
    document.body.classList.toggle("settings-open", open);
    $("settings-toggle").textContent = open ? "✕ 편집으로 돌아가기" : "⚙️ 사진 · 디자인 변경";
    window.scrollTo(0, 0);
}


// ── 라이선스 ────────────────────────────────────────────────────────────

/**
 * 체험 신청 양식 (2026-10-18).
 * 받는 것: 상호 · 성함 · 연락처 (+ 소개해 준 판매처, 선택).
 * 동의: 수집 · 이용은 필수(체험 제공 · 중복 확인 · 구매 때 바로 발급에 꼭 필요),
 *       판매처 제공 · 구매 안내 연락은 선택 — 개인정보 보호법상 꼭 필요하지 않은 동의는
 *       거부해도 서비스를 막으면 안 된다.
 * 다 채우면 신청 정보를 기기에 잠깐 담아 두고 카카오 로그인으로 보낸다.
 * 돌아오면 syncTrial() 이 서버(start_trial)로 함께 보내고 지운다.
 */
const TRIAL_SOURCES = ["유튜브", "인스타그램 광고", "인스타그램 게시물 · 릴스", "스레드", "네이버 블로그", "네이버 · 구글 검색",
    "카카오톡", "엠버서더 · 지인 소개", "교육 · 세미나", "기타"];
function renderTrialForm() {
    const prev = License.trialProfile() || {};
    const ref = License.rememberRef() || prev.ref || "";
    const esc = (v) => escapeHtml(String(v || ""));
    $("lic-message").innerHTML =
        "카카오 계정으로 시작하시면 <strong>7일 동안 모든 기능</strong>을 무료로 쓰실 수 있습니다.<br>" +
        "체험은 <strong>한 분당 한 번</strong>이며, 기기 · 브라우저를 바꿔도 남은 기간이 이어집니다." +
        '<div class="trial-form">' +
        '<label><span>상호 <b>*</b></span><input id="tf-shop" maxlength="60" placeholder="예) ○○브로우 강남점" value="' + esc(prev.shop) + '"></label>' +
        '<label><span>원장님 성함 <b>*</b></span><input id="tf-name" maxlength="30" placeholder="예) 김○○" value="' + esc(prev.name) + '"></label>' +
        '<label><span>연락처 <b>*</b></span><input id="tf-phone" type="tel" inputmode="tel" maxlength="16" placeholder="010-1234-5678" value="' + esc(prev.phone) + '"></label>' +
        // 담당 엠버서더 (2026-11-21) — 목록에서 고르고, 없으면 '엠버서더 없음'. 목록을 못 받으면 예전처럼 직접 입력
        '<label id="tf-amb-box" hidden><span>담당 엠버서더 <b>*</b></span><select id="tf-amb"></select></label>' +
        '<label id="tf-ref-box"><span>소개해 주신 곳 <i>(선택)</i></span><input id="tf-ref" maxlength="40" placeholder="판매처 · 엠버서더 원장님 이름" value="' + esc(ref) + '"></label>' +
        // 알게 된 경로 (2026-11-20) — 광고 · 채널별 유입을 재려고. 여러 개 고를 수 있다
        '<div class="tf-src"><span>PMUS 를 어디서 보고 오셨나요? <b>*</b> <i>(여러 개 골라도 돼요)</i></span><div class="tf-src-list" id="tf-src">' +
        TRIAL_SOURCES.map((v) => '<label class="tf-chip"><input type="checkbox" value="' + esc(v) + '"' +
            (String(prev.source || "").split(", ").includes(v) ? " checked" : "") + "><span>" + esc(v) + "</span></label>").join("") +
        "</div></div>" +
        '<div class="trial-consents">' +
        '<label class="tc-all"><input type="checkbox" id="tc-all"> <strong>아래 내용에 모두 동의합니다</strong></label>' +
        '<label><input type="checkbox" id="tc-privacy"> <span><b class="req">[필수]</b> 개인정보 수집 · 이용 동의</span></label>' +
        '<details><summary>내용 보기</summary><p>' +
        "· 수집 항목: 상호, 성함, 연락처, 카카오 계정(이메일), 기기 코드, 알게 된 경로<br>" +
        "· 목적: 무료 체험 제공 · 중복 체험 확인, 정식 구매 시 라이선스 발급, 문의 응대, 홍보 채널별 효과 확인<br>" +
        "· 보유 기간: 체험 종료 후 1년 (정식 구매 시 거래 기록 보존 기간까지) · 동의를 철회하면 바로 파기<br>" +
        "· 동의를 거부할 수 있으나, 거부하시면 무료 체험을 이용하실 수 없습니다.</p></details>" +
        '<label><input type="checkbox" id="tc-third"> <span><b class="opt">[선택]</b> 개인정보 제3자 제공 동의 (판매처)</span></label>' +
        '<details><summary>내용 보기</summary><p>' +
        "· 제공받는 자: PMUS 공식 판매처 (총판 · 엠버서더 등 원장님께 PMUS 를 소개했거나 해당 지역을 맡은 판매처)<br>" +
        "· 제공 항목: 상호, 성함, 연락처<br>" +
        "· 목적: 구매 상담, 설치 · 사용 안내<br>" +
        "· 보유 기간: 목적 달성 후 즉시 파기 (최대 1년)<br>" +
        "· 동의하지 않으셔도 무료 체험은 그대로 이용하실 수 있습니다.</p></details>" +
        '<label><input type="checkbox" id="tc-mkt"> <span><b class="opt">[선택]</b> 구매 · 업데이트 안내 연락 받기 (문자 · 카카오톡)</span></label>' +
        '<a class="tc-policy" href="https://www.pmus.io/privacy" target="_blank" rel="noopener">개인정보처리방침 전문 보기</a>' +
        "</div>" +
        '<div class="lic-error" id="tf-err" hidden></div>' +
        '<button type="button" class="btn kakao-btn" id="tf-go">카카오로 체험 시작하기</button>' +
        "<small>이미 구매하셨다면 아래에 등록 키를 넣어 주세요.</small>" +
        "</div>";

    // 엠버서더 목록 — 판매처가 나눠 준 주소(?ref=번호 또는 이름)로 들어왔으면 그 엠버서더를 미리 골라 둔다
    License.ambassadors().then((list) => {
        if (!list || !$("tf-amb")) return;
        const low = (v) => String(v || "").trim().toLowerCase();
        const r = low(ref);
        const hit = r === "none" ? { id: "none" } : (list.find((a) => low(a.id) === r || low(a.label) === r)
            || (r.length > 1 ? list.find((a) => low(a.label).includes(r)) : null));
        $("tf-amb").innerHTML = '<option value="">엠버서더를 골라 주세요</option>' +
            list.map((a) => '<option value="' + esc(a.id) + '">' + esc(a.label) + "</option>").join("") +
            '<option value="none">엠버서더 없음 (직접 찾아왔어요)</option>';
        if (hit) $("tf-amb").value = hit.id;
        $("tf-amb-box").hidden = false;
        $("tf-ref-box").hidden = true;
    });

    const ids = ["tc-privacy", "tc-third", "tc-mkt"];
    $("tc-all").addEventListener("change", (e) => ids.forEach((i) => { $(i).checked = e.target.checked; }));
    ids.forEach((i) => $(i).addEventListener("change", () => { $("tc-all").checked = ids.every((x) => $(x).checked); }));
    $("tf-phone").addEventListener("input", (e) => {
        const d = e.target.value.replace(/\D/g, "").slice(0, 11);
        e.target.value = d.length < 4 ? d : d.length < 8 ? d.slice(0, 3) + "-" + d.slice(3) : d.slice(0, 3) + "-" + d.slice(3, d.length - 4) + "-" + d.slice(-4);
    });
    $("tf-go").addEventListener("click", () => {
        const shop = $("tf-shop").value.trim(), name = $("tf-name").value.trim();
        const digits = $("tf-phone").value.replace(/\D/g, "");
        const err = (m, el) => { $("tf-err").textContent = m; $("tf-err").hidden = false; if (el) el.focus(); };
        if (!shop) return err("상호를 입력해 주세요", $("tf-shop"));
        if (!name) return err("원장님 성함을 입력해 주세요", $("tf-name"));
        if (!/^01\d{8,9}$/.test(digits) && !/^0\d{8,10}$/.test(digits)) return err("연락처를 정확히 입력해 주세요 (예: 010-1234-5678)", $("tf-phone"));
        const pick = !$("tf-amb-box").hidden;
        if (pick && !$("tf-amb").value) return err("담당 엠버서더를 골라 주세요 — 없으면 맨 아래 「엠버서더 없음」을 고르시면 됩니다", $("tf-amb"));
        const source = [...document.querySelectorAll("#tf-src input:checked")].map((c) => c.value).join(", ");
        if (!source) return err("PMUS 를 어디서 보고 오셨는지 하나 이상 골라 주세요", document.querySelector("#tf-src input"));
        if (!$("tc-privacy").checked) return err("[필수] 개인정보 수집 · 이용에 동의해 주셔야 체험을 시작할 수 있습니다", $("tc-privacy"));
        License.saveTrialProfile({
            shop, name, phone: digits, ref: pick ? $("tf-amb").value : $("tf-ref").value.trim(), source,
            consent_privacy: true, consent_third: $("tc-third").checked, consent_marketing: $("tc-mkt").checked,
        });
        location.href = License.kakaoLoginUrl();
    });
}

// ── 화면 디자인(스킨) (2026-10-21) ────────────────────────────────────
// 색은 css/skins.css 의 이름으로만 쓰고, 여기서는 <html data-skin> 만 바꾼다.
const SKINS = [
    { key: "midnight", name: "미드나잇 로즈골드", note: "어두운 바탕 + 로고 로즈골드 (기본)", c: ["#131014", "#241f27", "#c99a72", "#f3ece6"], bar: "#131014" },
    { key: "noir", name: "블랙 샴페인", note: "깊은 검정 + 샴페인 골드", c: ["#0e0e10", "#212125", "#c8a96a", "#f5f2ec"], bar: "#0e0e10" },
    { key: "ivory", name: "아이보리 골드", note: "밝은 크림 + 앤틱 골드", c: ["#f6f2ea", "#fffdf9", "#b08a3e", "#2a241c"], bar: "#f6f2ea" },
    { key: "rose", name: "로즈 누드", note: "옅은 분홍 베이지 + 로즈", c: ["#f8efed", "#fffafa", "#c0727f", "#3a2629"], bar: "#f8efed" },
];
function currentSkin() {
    try { const k = localStorage.getItem("pmus.skin"); if (SKINS.some((x) => x.key === k)) return k; } catch (e) { /* 개인 모드 */ }
    return "midnight";
}
function applySkin(key) {
    const sk = SKINS.find((x) => x.key === key) || SKINS[0];
    document.documentElement.setAttribute("data-skin", sk.key);
    try { localStorage.setItem("pmus.skin", sk.key); } catch (e) { /* 개인 모드 */ }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", sk.bar);
    // 열려 있는 편집 화면에도 바로 (srcdoc 은 같은 출처라 직접 바꿀 수 있다)
    try { const fd = $("sim-frame").contentDocument; if (fd && fd.documentElement) fd.documentElement.setAttribute("data-skin", sk.key); } catch (e) { /* 아직 없음 */ }
    document.querySelectorAll(".skin-card").forEach((b) => b.classList.toggle("is-active", b.dataset.skin === sk.key));
}
function bindSkins() {
    const grid = $("skin-grid");
    if (!grid) return;
    grid.innerHTML = SKINS.map((sk) =>
        '<button type="button" class="skin-card" data-skin="' + sk.key + '">' +
        '<span class="skin-swatch" style="background:' + sk.c[0] + '">' +
        '<i class="s-card" style="background:' + sk.c[1] + '"></i>' +
        '<i class="s-btn" style="background:' + sk.c[2] + '"></i>' +
        '<i class="s-txt" style="background:' + sk.c[3] + '"></i></span>' +
        '<b>' + sk.name + '</b><small>' + sk.note + '</small></button>').join("");
    grid.addEventListener("click", (e) => {
        const b = e.target.closest(".skin-card");
        if (b) applySkin(b.dataset.skin);
    });
    $("skin-btn").addEventListener("click", () => { $("skin-sheet").hidden = false; });
    $("skin-close").addEventListener("click", () => { $("skin-sheet").hidden = true; });
    $("skin-sheet").addEventListener("click", (e) => { if (e.target === $("skin-sheet")) $("skin-sheet").hidden = true; });
    applySkin(currentSkin());
}

/** 저장 사진에 찍을 이름 — 정식 등록은 발급받은 상호, 그 밖에는 판 이름 */
function ownerShopLabel() {
    const l = state.lic;
    if (!l || !l.active) return "";
    if (l.staff) return "PMUS 시연용";
    if (l.free) return "PMUS 교육용";
    if (l.trial) return "PMUS 무료 체험";
    return String((l.payload && l.payload.shop) || "").trim().slice(0, 40);
}

function hasFeature(f) {
    if (!(state.lic && state.lic.active)) return false;
    // 아이라인 · 헤어라인은 따로 팔지 않는다 — 지금 이용권(눈썹 · 입술)에 포함 (2026-10-18 결정)
    if (f === "eyeline" || f === "hairline") {
        return ["brow", "lip", f].some((x) => License.grants(state.lic.features, x));
    }
    return License.grants(state.lic.features, f);
}

const PART_LABEL = { brow: "눈썹", lip: "입술", eyeline: "아이라인", hairline: "헤어라인" };

/** 사용 중지 목록을 받아 보고, 상태가 바뀌었으면 화면에 반영한다 (앱을 열 때·돌아올 때·30분마다) */
async function checkRevocation() {
    const was = state.lic && state.lic.active;
    if (!(await License.syncRevocations())) return;
    // 발급 키 불러오기 (2026-11-27) — 새로 발급 · 재발급 · 기간 추가된 키가 있으면 저절로 바꿔 끼운다
    try {
        const pr = await License.pullLicense({ auto: true });
        if (pr.ok && pr.changed) {
            await refreshLicense();
            toast((was ? "새 등록 키로 바꿨습니다 — " : "등록 완료 — ") + (pr.payload.shop || ""), 3600);
            return;
        }
    } catch (e) { /* 인터넷이 없으면 다음에 */ }
    const lic = await License.getLicense();
    if (!!lic.active !== !!was || lic.revoked) {
        if (!lic.active) unmountSimulator();
        await refreshLicense();
    }
}

/** 라이선스 상태를 다시 읽어 화면(게이트·배지·탭 잠금)에 반영한다. */
async function refreshLicense() {
    state.lic = await License.getLicense();
    const lic = state.lic;

    $("lic-device-code").textContent = lic.deviceCode;

    // 아무 기능도 못 쓰면 등록 화면만 보여준다
    const locked = !lic.active;
    $("license-gate").hidden = !locked;
    ["step-photo", "step-mode", "step-design", "step-canvas"].forEach((id) => {
        if (locked) $(id).hidden = true;
    });
    if (locked) {
        $("lic-badge").hidden = true;
        // 무료판은 등록이라는 절차가 없다. 기기 코드를 보내 키를 받으라는
        // 안내를 그대로 두면, 무료로 나눠 준 판에서 엉뚱한 길을 알려 주게 된다.
        document.body.classList.toggle("is-free", !!lic.free || !!lic.staff);
        if (lic.staff) {
            // 직원용 — 등록 키 대신 웹 관리자 로그인
            document.querySelector(".lic-title").textContent = lic.reason || "직원 로그인이 필요합니다";
            $("lic-message").innerHTML = lic.staffOffline
                ? "직원용(판매 · 교육)은 <strong>인터넷에 연결된 곳</strong>에서만 열립니다.<br>와이파이 · 데이터를 켠 뒤 다시 열어 주세요."
                : (lic.detail || "") + "<br><br><a class=\"btn btn-primary\" style=\"display:inline-block;text-decoration:none\" href=\"/admin?next=app\">직원 로그인</a>";
            $("lic-back-trial").hidden = true;
            return;
        }
        if (lic.needsTrialLogin) {
            // 7일 체험 — 신청 정보(상호 · 성함 · 연락처)와 동의를 받고 카카오 로그인으로 시작 (한 분당 한 번, 서버 기록)
            document.querySelector(".lic-title").textContent = "7일 무료 체험 시작하기";
            renderTrialForm();
            $("lic-back-trial").hidden = true;
            showPrevKey();
            return;
        }
        if (lic.free) {
            document.querySelector(".lic-title").textContent = "교육용 무료 체험 종료";
            $("lic-message").innerHTML =
                "교육용 무료 체험 시간이 끝났습니다.<br>" +
                "계속 쓰시려면 <strong>정식판</strong>을 판매처에 문의해 주세요.";
        }
        if (lic.revoked) {
            // 환불 등으로 원격 사용 중지 — 정중하게 작별 인사
            document.querySelector(".lic-title").textContent = "이용이 종료되었습니다";
            $("lic-message").innerHTML =
                "그동안 PMUS를 이용해 주셔서 진심으로 감사드립니다.<br>" +
                (lic.revokeReason === "refund"
                    ? "요청하신 환불이 처리되어, 이 기기의 라이선스 이용이 종료되었습니다.<br><br>"
                    : "라이선스 이용이 종료되었습니다.<br><br>") +
                "원장님의 상담에 PMUS가 작은 도움이 되었기를 바랍니다.<br>" +
                "다음 기회에 더 좋은 모습으로 다시 뵙겠습니다.<br>" +
                "<span class=\"lic-sign\">— PMUS 드림</span><br>" +
                "<small>다시 이용하시려면 새 라이선스를 등록해 주세요.</small>";
        } else if (lic.needsOnline) {
            document.querySelector(".lic-title").textContent = "라이선스 확인이 필요합니다";
            $("lic-message").innerHTML =
                "7일 넘게 인터넷에 연결되지 않아 라이선스를 확인하지 못했습니다.<br>" +
                "<strong>인터넷(와이파이·데이터)에 연결한 뒤 앱을 다시 열어 주세요.</strong> 등록 키를 다시 넣을 필요는 없습니다.";
        }
        if (lic.trialEnded) {
            document.querySelector(".lic-title").textContent = "무료 체험이 끝났습니다";
            $("lic-message").innerHTML =
                "7일 무료 체험 기간이 끝났습니다.<br>" +
                "계속 쓰시려면 라이선스를 구매하신 뒤, 아래 <strong>기기 코드</strong>를 보내 주시고 받은 등록 키를 넣어 주세요.";
        }
        $("lic-back-trial").hidden = true;
        showPrevKey();
        if (lic.reason && lic.reason !== "미등록" && !lic.trialEnded && !lic.revoked && !lic.needsOnline) {
            showLicError(lic.reason, lic.detail);
        }
        return;
    }
    $("lic-back-trial").hidden = true;
    $("lic-prev").hidden = true;
    document.body.classList.toggle("is-free", !!lic.free || !!lic.staff);
    document.body.classList.toggle("is-trial", !!lic.trial);
    if (lic.trialFresh) $("trial-sheet").hidden = false;
    if (lic.trial) {
        const d = new Date(lic.endsAt);
        $("trial-until").textContent = (d.getMonth() + 1) + "월 " + d.getDate() + "일 " +
            String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0") + "까지";
    }

    // 사용 가능 → 사진 단계부터 다시 노출
    $("step-photo").hidden = false;

    // 상단 배지
    const badge = $("lic-badge");
    badge.hidden = false;
    if (lic.staff) {
        badge.textContent = "직원용";
        badge.className = "lic-badge is-free";
    } else if (lic.free) {
        // 무료로 쓰고 있다는 것이 늘 보여야 한다.
        // 남은 시간까지 늘 붙이면 상단 자리를 먹어 '버전' 이 두 줄로 접힌다.
        // 테스트판은 기한이 없다. 남은 시간을 보여 줄 것이 없다.
        if (lic.beta) {
            badge.textContent = "베타";
            badge.className = "lic-badge is-free";
        } else {
            // 평소에는 '무료' 만, 끝이 가까워지면 그때 시간을 같이 보여 준다.
            const soon = lic.hoursLeft <= 6;
            badge.textContent = soon ? ("무료 " + lic.hoursLeft + "시간") : "무료";
            badge.className = "lic-badge is-free" + (soon ? " is-soon" : "");
        }
    } else if (lic.trial) {
        // 7일 무료 체험 — 남은 날, 하루 안쪽이면 시간
        const soon = lic.hoursLeft <= 24;
        badge.textContent = soon ? ("체험 " + lic.hoursLeft + "시간") : ("체험 D-" + lic.daysLeft);
        badge.className = "lic-badge is-free" + (soon ? " is-soon" : "");
    } else if (lic.daysLeft === null) {
        badge.textContent = "영구";
        badge.className = "lic-badge";
    } else if (lic.daysLeft <= 30) {
        badge.textContent = `D-${lic.daysLeft}`;
        badge.className = "lic-badge is-warn";
    } else {
        badge.textContent = `D-${lic.daysLeft}`;
        badge.className = "lic-badge";
    }

    // 고객 장부는 따로 파는 기능이다
    Crm.setEnabled(hasFeature("crm"));

    // 구매하지 않은 부위 탭 잠금
    document.querySelectorAll(".mode-tab:not(.is-soon)").forEach((tab) => {
        const f = tab.dataset.feat;
        const ok = hasFeature(f);
        tab.classList.toggle("is-locked", !ok);
        tab.innerHTML = (PART_LABEL[f] || f) + (ok ? "" : " 🔒") + (tab.dataset.beta ? "<small>베타</small>" : "");
    });

    // 잠긴 부위를 보고 있었다면 사용 가능한 쪽으로 되돌린다
    if (!hasFeature(state.mode)) {
        // "*"(전체 이용권)은 부위 이름이 아니므로 실제 부위 중에서 고른다
        const first = ["brow", "lip"].find((f) => hasFeature(f));
        if (first) {
            state.mode = first;
            document.querySelectorAll(".mode-tab").forEach((t) =>
                t.classList.toggle("is-active", t.dataset.mode === first));
        }
    }

    // 이미 띄워둔 시뮬레이터가 이제 권한 밖이면 즉시 내린다.
    // (라이선스를 바꾸기 전에 열어둔 화면이 그대로 남아 제한이 안 걸린 것처럼 보였다)
    if (state.mountedKind && !hasFeature(state.mountedKind)) {
        unmountSimulator();
    }
    // 사진이 그대로 있으면 허용된 부위로 다시 띄워준다
    if (!state.mountedKind && state.photo && hasFeature(state.mode)) {
        await rerender();
    }
}

function showLicError(msg, detail) {
    const box = $("lic-error");
    box.innerHTML = `<strong>${msg}</strong>` + (detail ? `<br><span>${detail}</span>` : "");
    box.hidden = false;
}

/** 체험 중에 정식 등록을 하러 등록 화면을 연다 (돌아가기 버튼과 함께) */
function openRegisterFromTrial() {
    ["step-photo", "step-mode", "step-design", "step-canvas"].forEach((id) => { $(id).hidden = true; });
    document.querySelector(".lic-title").textContent = "라이선스 등록";
    $("lic-message").innerHTML =
        "무료 체험 중입니다 — 남은 기간 <strong>" + (state.lic.hoursLeft <= 24
            ? state.lic.hoursLeft + "시간" : state.lic.daysLeft + "일") + "</strong>.<br>" +
        "구매하신 뒤 아래 <strong>기기 코드</strong>를 보내 주시고, 받은 등록 키를 넣어 주세요.";
    $("license-gate").hidden = false;
    $("lic-back-trial").hidden = false;
    window.scrollTo({ top: 0 });
}

/** 등록 키 변경을 실수로 눌렀을 때 — 바로 전 키가 아직 쓸 수 있으면 "이전 등록 키로 계속 쓰기"를 보여 준다 */
async function showPrevKey() {
    const box = $("lic-prev");
    box.hidden = true;
    // 화면 맨 위(제목 바로 아래)에 둔다 — 체험 신청 양식이 길어 아래에 두면 스크롤해야 보인다
    const msg = $("lic-message");
    if (msg && msg.parentNode && box.nextElementSibling !== msg) msg.parentNode.insertBefore(box, msg);
    let prev = null;
    try { prev = await License.previousKey(); } catch (e) { prev = null; }
    if (!prev || $("license-gate").hidden) return;
    $("lic-prev-info").textContent = (prev.shop ? prev.shop + " · " : "") + "이용 기한 " + License.fmtDate(prev.exp);
    box.hidden = false;
}

/** 결제 · 환불 규정 — policy.html 의 #policy 를 가져와 보여 준다 */
let policyLoaded = false;
/** 번역본 규정 맨 위 안내 — 효력은 한국어 원문 (2026-11-21 원장님 요청). 그 나라 말로 적어 두고 번역하지 않는다. */
const POLICY_NOTE = {
    en: ["This translation is for reference only. If it differs from the Korean original, the Korean original prevails.", "View Korean original", "View translation"],
    ja: ["この翻訳は参考用です。韓国語の原文と内容が異なる場合は、韓国語の原文が優先されます。", "韓国語の原文を見る", "翻訳を見る"],
    zh: ["本译文仅供参考。如与韩文原文不一致，以韩文原文为准。", "查看韩文原文", "查看译文"],
    es: ["Esta traducción es solo de referencia. En caso de discrepancia con el original en coreano, prevalece el texto en coreano.", "Ver original en coreano", "Ver traducción"],
    fr: ["Cette traduction est fournie à titre indicatif. En cas de divergence avec l'original coréen, le texte coréen fait foi.", "Voir l'original coréen", "Voir la traduction"],
    pt: ["Esta tradução é apenas para referência. Em caso de divergência com o original em coreano, prevalece o texto em coreano.", "Ver original em coreano", "Ver tradução"],
    ru: ["Этот перевод носит справочный характер. При расхождении с оригиналом на корейском языке преимущественную силу имеет корейский текст.", "Оригинал на корейском", "Перевод"],
    ar: ["هذه الترجمة للاستئناس فقط. في حال وجود أي اختلاف عن الأصل الكوري، يُعتمد النص الكوري.", "عرض الأصل الكوري", "عرض الترجمة"],
};
function showPolicy(html) {
    const box = $("policy-body");
    const I = window.PMUS_I18N;
    const note = I && POLICY_NOTE[I.lang];
    if (!note) { box.innerHTML = html; return; }
    box.innerHTML = "";
    const bar = document.createElement("div");
    bar.className = "policy-note";
    bar.setAttribute("data-no-i18n", "");
    bar.dir = I.lang === "ar" ? "rtl" : "auto";
    const p = document.createElement("p");
    p.textContent = note[0];
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "btn btn-ghost btn-sm";
    btn.textContent = note[1];
    bar.appendChild(p); bar.appendChild(btn);
    const text = document.createElement("div");
    box.appendChild(bar); box.appendChild(text);
    let original = false;
    const paint = () => {
        // 원문은 번역 장치가 손대지 않게 표시를 달고 통째로 다시 넣는다
        if (original) { text.setAttribute("data-no-i18n", ""); text.lang = "ko"; } else { text.removeAttribute("data-no-i18n"); text.removeAttribute("lang"); }
        text.innerHTML = html;
        btn.textContent = original ? note[2] : note[1];
    };
    btn.addEventListener("click", () => { original = !original; paint(); });
    paint();
}

async function openPolicy() {
    $("policy-sheet").hidden = false;
    if (policyLoaded) return;
    try {
        const html = await fetch("policy.html?v=" + BUILD).then((r) => r.text());
        const doc = new DOMParser().parseFromString(html, "text/html");
        const el = doc.getElementById("policy");
        if (el) { showPolicy(el.innerHTML); policyLoaded = true; }
    } catch (e) {
        $("policy-body").textContent = "규정을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.";
    }
}

/** 체험이 끝나는 순간 등록 화면으로 — 1분마다 남은 시간도 고친다 */
function watchTrial() {
    setInterval(() => {
        const lic = state.lic;
        if (!lic || !lic.trial || !lic.active) return;
        if (Date.now() >= lic.endsAt) {
            unmountSimulator();
            refreshLicense();
            return;
        }
        const msLeft = lic.endsAt - Date.now();
        lic.daysLeft = Math.ceil(msLeft / 86400000);
        lic.hoursLeft = Math.ceil(msLeft / 3600000);
        const badge = $("lic-badge");
        const soon = lic.hoursLeft <= 24;
        badge.textContent = soon ? ("체험 " + lic.hoursLeft + "시간") : ("체험 D-" + lic.daysLeft);
        badge.className = "lic-badge is-free" + (soon ? " is-soon" : "");
    }, 60000);
}

function bindLicenseUI() {
    // 활용도 지표 (2026-11-27) — 앱 연 횟수 · 편집 화면을 본 시간(분)을 세고, 30분마다 · 낮 12시 · 저녁 8시에 보낸다
    License.countUsage("opens");
    setInterval(() => {
        if (document.visibilityState === "visible" && state.mountedKind) License.countUsage("mins");
        const kst = new Date(Date.now() + 9 * 3600000);
        const h = kst.getUTCHours(), m = kst.getUTCMinutes();
        if ((h === 11 || h === 19) && (m === 50 || m === 57)) License.sendUsage(true);   // 서버가 모으기(12시 · 20시) 조금 전에
        else License.sendUsage(false);
    }, 60000);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") License.sendUsage(false); });
    // 사용 중지 확인 — 처음, 앱으로 돌아올 때, 인터넷이 다시 연결될 때, 30분마다
    setTimeout(checkRevocation, 1500);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkRevocation(); });
    window.addEventListener("online", checkRevocation);
    // 직원용: 다른 창(웹 관리자)에서 로그아웃하면 바로 잠근다
    window.addEventListener("storage", (e) => { if (e.key && e.key.indexOf("-auth-token") > 0) checkRevocation(); });
    setInterval(checkRevocation, 30 * 60 * 1000);
    document.querySelectorAll("[data-open-policy]").forEach((b) => b.addEventListener("click", openPolicy));
    $("policy-close").addEventListener("click", () => { $("policy-sheet").hidden = true; });
    $("trial-ok").addEventListener("click", () => { $("trial-sheet").hidden = true; });
    $("lic-back-trial").addEventListener("click", () => {
        $("lic-error").hidden = true;
        refreshLicense();
    });
    watchTrial();

    $("lic-copy-device").addEventListener("click", async () => {
        const code = $("lic-device-code").textContent;
        try {
            await navigator.clipboard.writeText(code);
            toast("기기 코드를 복사했습니다");
        } catch {
            toast("복사에 실패했습니다. 화면의 코드를 직접 적어 보내주세요.");
        }
    });

    // 입금 계좌 복사 (2026-12-04) — 은행 이름째 "농협 302-…" 로. 클립보드가 막힌 곳(오래된 웹뷰 등)은 옛 방식으로 한 번 더
    $("lic-copy-bank").addEventListener("click", async (e) => {
        const text = e.currentTarget.dataset.copy;
        let ok = false;
        try {
            await navigator.clipboard.writeText(text);
            ok = true;
        } catch {
            const ta = document.createElement("textarea");
            ta.value = text;
            ta.setAttribute("readonly", "");
            ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;";
            document.body.appendChild(ta);
            ta.select();
            try { ok = document.execCommand("copy"); } catch { ok = false; }
            ta.remove();
        }
        toast(ok ? "계좌번호를 복사했습니다" : "복사에 실패했습니다. 화면의 계좌번호를 직접 적어 주세요.");
    });

    $("lic-restore-prev").addEventListener("click", async () => {
        const res = await License.restorePrevious();
        if (!res.ok) {
            $("lic-prev").hidden = true;
            return showLicError(res.reason, res.detail);
        }
        $("lic-error").hidden = true;
        $("lic-prev").hidden = true;
        $("lic-token").value = "";
        await refreshLicense();
        toast(`이전 등록 키로 돌아왔습니다 — ${res.payload.shop}`);
    });

    // 발급 키 불러오기 — 등록 화면과 라이선스 정보 창 두 곳
    const pullNow = async (btn, fromSheet) => {
        if (btn.disabled) return;
        btn.disabled = true;
        const label = btn.textContent;
        btn.textContent = "불러오는 중…";
        let res;
        try { res = await License.pullLicense(); } finally { btn.disabled = false; btn.textContent = label; }
        if (res.ok && res.changed) {
            $("lic-error").hidden = true;
            if (fromSheet) $("lic-sheet").hidden = true;
            await refreshLicense();
            toast((fromSheet ? "새 등록 키로 바꿨습니다 — " : "등록 완료 — ") + (res.payload.shop || ""), 3600);
            return;
        }
        if (res.ok) { toast("이미 최신 등록 키를 쓰고 있습니다"); return; }
        if (fromSheet) { toast(res.reason || "불러오지 못했습니다", 3600); return; }
        showLicError(res.reason || "불러오지 못했습니다", res.detail);
        if (res.needsKakao && res.token) {
            const b = document.createElement("button");
            b.type = "button"; b.className = "btn kakao-btn"; b.style.marginTop = "10px";
            b.textContent = "카카오로 로그인하고 등록하기";
            b.addEventListener("click", () => { License.savePendingToken(res.token); location.href = License.kakaoLoginUrl(); });
            $("lic-error").appendChild(b);
        }
    };
    $("lic-pull").addEventListener("click", () => pullNow($("lic-pull"), false));
    $("lic-pull2").addEventListener("click", () => pullNow($("lic-pull2"), true));

    $("lic-activate").addEventListener("click", async () => {
        const token = $("lic-token").value;
        if (!token.trim()) return showLicError("등록 키를 입력해 주세요");

        const res = await License.activate(token);
        if (!res.ok) {
            showLicError(res.reason, res.detail);
            if (res.needsKakao) {
                // 묶음 할인 키 — 구매자 카카오로 로그인하고 돌아오면 이 키로 바로 등록을 이어 간다
                const b = document.createElement("button");
                b.type = "button"; b.className = "btn kakao-btn"; b.style.marginTop = "10px";
                b.textContent = "카카오로 로그인하고 등록하기";
                b.addEventListener("click", () => { License.savePendingToken(token); location.href = License.kakaoLoginUrl(); });
                $("lic-error").appendChild(b);
            }
            return;
        }

        $("lic-error").hidden = true;
        $("lic-token").value = "";
        await refreshLicense();
        toast(`등록 완료 — ${res.payload.shop}`);
    });

    $("lic-badge").addEventListener("click", () => {
        if (state.lic && state.lic.staff) {
            toast("직원용(판매 · 교육) — " + (state.lic.payload.staff || "") + " 로 로그인", 3600);
            return;
        }
        if (state.lic && state.lic.trial) {
            openRegisterFromTrial();
            return;
        }
        if (state.lic && state.lic.beta) {
            toast("테스트판입니다 — 기한 없이 쓰실 수 있습니다", 3000);
        } else if (state.lic && state.lic.free) {
            const h = state.lic.hoursLeft;
            toast("교육용 무료판입니다 — " + h + "시간 뒤에 끝납니다", 3600);
            return;
        }
        const p = state.lic && state.lic.payload;
        if (!p) return;
        const rows = [
            ["상호", p.shop],
            ["라이선스", p.lic],
            ["요금제", License.planLabel(p.plan)],
            ["사용 기능", (p.feat || []).map(License.featureLabel).join(", ")],
            ["이용 기한", License.fmtDate(p.exp)],
            ["업데이트 보장", License.fmtDate(p.upd)],
            ["기기 코드", state.lic.deviceCode],
        ];
        $("lic-detail").innerHTML = rows
            .map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
        $("lic-sheet").hidden = false;
    });

    $("lic-close").addEventListener("click", () => { $("lic-sheet").hidden = true; });
    $("lic-change").addEventListener("click", async () => {
        $("lic-sheet").hidden = true;
        unmountSimulator();
        await License.deactivate();
        await refreshLicense();
    });
}

// ── 렌더 파이프라인 ─────────────────────────────────────────────────────

/** state.design 이 가리키는 눈썹 레퍼런스의 실제 주소를 돌려준다.
 *  기본 제공 디자인은 파일명, 직접 등록한 디자인은 "custom:<id>" 형태다. */
async function designSource(key) {
    // 디자인 그림을 갈아 끼웠을 때 예전 것이 캐시로 남지 않게 버전을 붙인다
    if (!String(key).startsWith(CUSTOM_PREFIX)) return `assets/eyebrow_refs/${key}?v=${BUILD}`;
    const row = await Custom.get(String(key).slice(CUSTOM_PREFIX.length));
    if (!row) throw new Error("등록한 디자인을 찾지 못했습니다");
    return row.dataUrl;
}

/** 퀵 편집 화면 안에서 좌우로 넘겨 고를 디자인 목록.
 *
 *  시뮬레이터는 srcdoc iframe 이라 상대 주소를 풀지 못한다. 기본 디자인은
 *  절대 주소로 바꿔 넘기고(파일은 시뮬레이터가 직접 읽는다), 직접 등록한
 *  디자인만 작은 미리보기로 구워서 넘긴다. 등록 원본은 최대 1200px 라
 *  그대로 넣으면 iframe 문서가 통째로 무거워진다. */
let quickDesignCache = { sig: "", list: null };

async function designListForQuick() {
    const sig = customDesigns.map((c) => c.id).join(",");
    if (quickDesignCache.list && quickDesignCache.sig === sig) return quickDesignCache.list;

    const abs = (u) => {
        try { return new URL(u, location.href).href; } catch (e) { return u; }
    };

    const list = EYEBROW_DESIGNS.map((d) => ({
        key: d.file, label: d.label, short: d.short, tab: d.tab,
        url: abs(`assets/eyebrow_refs/${d.file}?v=${BUILD}`),
    }));

    for (const c of customDesigns) {
        let url = c.dataUrl;
        try {
            const img = await loadImage(c.dataUrl);
            const W = 160, H = 56;
            const cv = document.createElement("canvas");
            cv.width = W; cv.height = H;
            const k = Math.min(W / img.naturalWidth, H / img.naturalHeight);
            const dw = img.naturalWidth * k, dh = img.naturalHeight * k;
            cv.getContext("2d").drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
            url = cv.toDataURL("image/png");
            cv.width = 0; cv.height = 0;
        } catch (e) { /* 원본을 그대로 쓴다 */ }
        list.push({ key: CUSTOM_PREFIX + c.id, label: c.label, short: c.label, tab: "mine", url: url });
    }

    quickDesignCache = { sig: sig, list: list };
    return list;
}

/** 편집 중에 눈썹 디자인만 갈아 끼운다.
 *  자리·크기·색 같은 조절값은 시뮬레이터 안에 있으므로 그대로 남는다.
 *  여기서는 지금 설정 그대로 새 디자인을 구워 밑그림만 보낸다. */
async function swapBrowDesign(key) {
    if (state.mode !== "brow" || !state.photo || !key) return;
    if (key === state.design) return;
    License.countUsage("designs");        // 활용도 지표 — 디자인 바꿔 보기

    const prev = state.design;
    state.design = key;
    try {
        const browImg = await loadImage(await designSource(key));
        const cfg = buildEyebrowConfig(
            browImg,
            state.photo.naturalWidth,
            state.photo.naturalHeight,
            state.eyes,
            {
                color_hex: DEFAULT_BROW_COLOR,
                design_name: currentDesignLabel(),
                brows: state.brows,
            }
        );
        const frame = $("sim-frame");
        if (frame.contentWindow) {
            frame.contentWindow.postMessage({
                type: "mui:brow", l_b64: cfg.l_b64, r_b64: cfg.r_b64,
                name: cfg.safe_design_name, key: key,
            }, "*");
        }
        // 설정 화면의 디자인 그리드도 같은 것을 고른 상태로 맞춘다
        document.querySelectorAll(".design-card").forEach((b) => {
            b.classList.toggle("is-active", b.dataset.file === key);
        });
    } catch (err) {
        state.design = prev;
        toast("디자인을 바꾸지 못했습니다: " + err.message);
        console.error(err);
    }
}

/** 이어서 작업할 밑그림을 고른다.
 *
 *  자기 부위가 이미 구워진 그림 위에 또 얹으면 같은 시술이 두 번 그려진다.
 *  그래서 지금 고른 부위와 **다른 부위** 로 구운 것만 후보가 된다.
 *  고른 것이 없거나 후보에서 빠졌으면 가장 최근 것을, 그것도 없으면 맨얼굴을 쓴다.
 */
/**
 * 앱을 껐다 켜지 않고 처음 상태로 되돌린다.
 *
 * 저장한 결과물이 쌓이면 그것만으로 메모리를 먹는데, 지금까지는 그걸 비우려면
 * 앱을 껐다 켜야 했다. 손님이 바뀔 때마다 그러기는 번거롭다.
 *
 * 지우는 것 : 고른 사진 · 편집 중인 화면 · 저장한 결과물 · 이어서 쓸 밑그림
 * 남기는 것 : 등록해 둔 내 디자인 · 라이선스 · 기본 입술선 설정
 *
 * 결과물은 시뮬레이터가 sessionStorage 에 넣어 둔다. srcdoc iframe 은 출처를
 * 물려받으므로 같은 저장소다 — 여기서 지울 수 있다.
 */
const SIM_HISTORY_KEYS = [
    "brow_preview_studio_history_v2",
    "lip_preview_studio_history_v3",
];

/**
 * 저장한 결과물 기록을 모두 비운다.
 * 시뮬레이터는 기록을 sessionStorage 와 함께 이 창(window)의 메모리에도 들고 있고,
 * 다시 뜰 때 메모리 쪽을 먼저 읽는다. 전에는 sessionStorage 만 지워서
 * 초기화 · 새 사진 뒤에도 앞 손님 얼굴이 비교 보기 · 전체 저장에 남았다 (2026-11-30 원장님).
 */
function clearSimHistory() {
    SIM_HISTORY_KEYS.forEach((k) => {
        try { sessionStorage.removeItem(k); } catch (e) { /* 없으면 그만 */ }
    });
    try { delete window.__BROW_STUDIO_HISTORY_CACHE__; } catch (e) { window.__BROW_STUDIO_HISTORY_CACHE__ = null; }
    try { delete window.__lipHistoryGlobalCache; } catch (e) { window.__lipHistoryGlobalCache = null; }
}

function resetEverything() {
    unmountSimulator();
    clearSimHistory();

    state.photo = null;
    state.photoDataUrl = null;
    state.eyes = null;
    state.brows = null;
    state.lipInfo = null;
    state.eyeInfo = null;
    state.hairInfo = null;
    state.eyeClosed = null;
    state.bases = [];
    state.baseChoice = null;
    state.design = DEFAULT_DESIGN;
    state.mode = "brow";
    state.editMode = "quick";

    // 1단계(사진 고르기)로 되돌린다
    $("drop-zone").hidden = false;
    $("photo-preview").hidden = true;
    $("preview-img").removeAttribute("src");
    $("step-mode").hidden = true;
    // 같은 사진을 다시 고를 수 있게 파일 입력을 비운다 (안 비우면 change 가 안 온다)
    ["file-camera", "file-gallery"].forEach((id) => {
        const f = $(id);
        if (f) f.value = "";
    });

    document.querySelectorAll(".mode-tab").forEach((t) =>
        t.classList.toggle("is-active", t.dataset.mode === state.mode));
    document.querySelectorAll(".design-card").forEach((b) =>
        b.classList.toggle("is-active", b.dataset.file === state.design));

    updateStepVisibility();
    openSettings(false);
    window.scrollTo(0, 0);
    toast("모든 작업을 초기화했습니다");
}

/* ── 메모리 ────────────────────────────────────────────────────────────
 *
 * 어떤 기기에서 '눈썹 합성 실패: Out of memory at ImageData creation' 이 났다.
 * 그런데 그때 만들려던 판은 눈썹 디자인 한 장(500×140, 280KB)이다.
 * 그만한 것도 못 잡는다는 건 **그 앞에서 이미 바닥났다** 는 뜻이다.
 * 사진을 작게 줄여 올려도 같은 오류가 났다는 것이 그 증거다.
 *
 * 바닥나는 자리는 셋이다.
 *   1) 앞서 띄운 편집 화면(iframe)이 아직 살아 있다. 그 안에는 사진만
 *      두 장(배경·맨얼굴) + 합성용 판 여럿이 잡혀 있다. 새 편집 화면을
 *      만들기 전에 먼저 내려놓는다.
 *   2) 편집 화면에 사진을 두 번 실어 보냈다. 이어 그릴 밑그림이 없으면
 *      배경과 맨얼굴이 같은 사진인데도 문자열을 두 벌 만들었다.
 *   3) 그래도 모자라면 사진을 줄여 한 번 더 해본다.
 * ------------------------------------------------------------------- */

/** 편집 화면을 내려 그 안의 판을 모두 놓아준다. (진행 중인 렌더는 건드리지 않는다) */
function releaseFrame() {
    const frame = $("sim-frame");
    if (!frame) return;
    if (frame.srcdoc) frame.srcdoc = "";
    frame.style.height = "";
    state.mountedKind = null;
    frameHeightLocked = false;
    document.body.classList.remove("sim-fullscreen");
}

/** 지금 무엇을 얼마나 들고 있는지 한 줄로. 오류가 났을 때 같이 보여준다. */
function memReport() {
    const bits = [];
    if (state.photo) {
        const w = state.photo.naturalWidth, h = state.photo.naturalHeight;
        bits.push(`사진 ${w}×${h}(${Math.round(w * h * 4 / 1048576)}MB)`);
    }
    if (state.photoDataUrl) {
        bits.push(`원본문자열 ${Math.round(state.photoDataUrl.length / 1024)}KB`);
    }
    if (state.bases.length) {
        const kb = state.bases.reduce((s, b) => s + b.dataUrl.length + b.thumb.length, 0) / 1024;
        bits.push(`밑그림 ${state.bases.length}장(${Math.round(kb)}KB)`);
    }
    bits.push(`상한 ${MAX_SIZE}px`);
    // 무엇을 만들다 실패했는지가 가장 중요한 단서다
    try {
        const c = lastCanvasRequest;
        if (c && c.w) {
            bits.push(`마지막 판 ${c.w}×${c.h}(${(c.w * c.h * 4 / 1048576).toFixed(1)}MB)`);
        }
    } catch (e) { /* 무시 */ }
    try {
        const m = performance.memory;
        if (m) {
            bits.push(`JS ${Math.round(m.usedJSHeapSize / 1048576)}/` +
                      `${Math.round(m.jsHeapSizeLimit / 1048576)}MB`);
        }
    } catch (e) { /* 크롬 계열만 알려준다 */ }
    return bits.join(" · ");
}

/**
 * 사진을 더 작게 줄여 다시 시도할 수 있게 한다.
 * 눈·눈썹 좌표는 사진 픽셀 기준이라, 줄인 뒤에는 다시 재야 한다.
 * @returns 줄였으면 true
 */
async function shrinkPhotoForRetry(maxEdge) {
    if (!state.photo) return false;
    const w = state.photo.naturalWidth, h = state.photo.naturalHeight;
    const k = Math.min(1, maxEdge / Math.max(w, h));
    if (k >= 0.999) return false;

    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    const x = c.getContext("2d");
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = "high";
    x.drawImage(state.photo, 0, 0, c.width, c.height);
    const url = c.toDataURL("image/jpeg", 0.88);
    c.width = 0; c.height = 0;

    const img = await loadImage(url);
    state.photo = img;
    state.photoDataUrl = url;
    state.lipInfo = null;
    state.eyeInfo = null;
    state.hairInfo = null;
    // 이어 그릴 밑그림은 크기가 달라져 못 쓴다
    state.bases = [];
    state.baseChoice = null;

    const geo = await detectFaceGeometry(img);
    state.eyes = geo ? geo.eyes : null;
    state.brows = geo ? geo.brows : null;
    if (!geo) singleBrowFallback(img);

    $("preview-img").src = url;
    $("photo-size").textContent = `${img.naturalWidth} × ${img.naturalHeight}`;
    updateCarryUI();
    console.info("메모리가 모자라 사진을 줄였습니다:", w + "×" + h, "→",
                 img.naturalWidth + "×" + img.naturalHeight);
    return true;
}

/** 메모리가 모자라 실패한 것인지 */
function looksLikeOutOfMemory(err) {
    const m = String((err && err.message) || err || "");
    return /out of memory|allocation|메모리/i.test(m);
}

function baseCandidates(part) {
    return state.bases.filter((b) => b.part !== part);
}

function baseFor(part) {
    const list = baseCandidates(part);
    if (!list.length) return state.photoDataUrl;
    if (state.baseChoice === "orig") return state.photoDataUrl;
    const picked = list.find((b) => b.id === state.baseChoice);
    return (picked || list[0]).dataUrl;
}

/** 편집 화면에 지금 작업을 구워서 달라고 한다 (설정으로 나갈 때 한 번) */
function requestCapture() {
    const frame = $("sim-frame");
    if (!state.mountedKind || !frame.contentWindow) return;
    try {
        frame.contentWindow.postMessage({ type: "mui:capture" }, "*");
    } catch (e) { /* 못 받으면 이번 작업은 안 넘어갈 뿐이다 */ }
}

/** 목록에 뿌릴 작은 그림. 원본을 그대로 걸면 한 장에 수 MB 라 6장이면 버겁다. */
function makeThumb(dataUrl) {
    return new Promise((resolve) => {
        const im = new Image();
        im.onload = () => {
            try {
                const W = 220;
                const c = document.createElement("canvas");
                c.width = W;
                c.height = Math.max(1, Math.round(W * im.naturalHeight / im.naturalWidth));
                c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
                const url = c.toDataURL("image/jpeg", 0.8);
                c.width = 0; c.height = 0;
                resolve(url);
            } catch (e) { resolve(dataUrl); }
        };
        im.onerror = () => resolve(dataUrl);
        im.src = dataUrl;
    });
}

/** 구워 온 작업물을 후보 목록에 넣는다 (오래된 것부터 밀려난다) */
async function addBase(part, dataUrl, label) {
    const thumb = await makeThumb(dataUrl);
    state.bases.unshift({
        id: "b" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        part: part,
        label: label || ((PART_LABEL[part] || "") + " 작업"),
        dataUrl: dataUrl,
        thumb: thumb,
    });
    // 너무 많이 쌓으면 그것만으로 메모리를 먹는다
    while (state.bases.length > MAX_BASES) state.bases.pop();
    updateCarryUI();
}

/** 부위 탭 아래 — 무엇이 반영되는지와, 이어서 쓸 사진 고르기 */
function updateCarryUI() {
    const note = $("carry-note");
    const picker = $("carry-picker");
    if (!note || !picker) return;

    const list = state.photo ? baseCandidates(state.mode) : [];
    if (!list.length) {
        note.hidden = true;
        picker.hidden = true;
        picker.innerHTML = "";
        const goOff = $("carry-go");
        if (goOff) goOff.hidden = true;
        return;
    }

    const other = [...new Set(list.map((b) => PART_LABEL[b.part]).filter(Boolean))].join(" · ");
    note.hidden = false;
    note.textContent = `${other} 작업을 이어서 편집합니다 — 아래에서 사진을 고르세요`;

    // 고른 것이 후보에서 빠졌으면 가장 최근 것으로 되돌린다
    if (state.baseChoice !== "orig" && !list.some((b) => b.id === state.baseChoice)) {
        state.baseChoice = list[0].id;
    }

    picker.hidden = false;
    picker.innerHTML = "";

    const add = (id, label, src) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "carry-item" + (state.baseChoice === id ? " is-active" : "");
        b.innerHTML =
            `<img src="${src}" alt="" loading="lazy">` +
            `<span>${escapeHtml(label)}</span>`;
        b.addEventListener("click", () => pickBase(id));
        picker.appendChild(b);
    };

    list.forEach((x) => add(x.id, x.label, x.thumb));
    add("orig", "맨얼굴", state.photoDataUrl);

    const go = $("carry-go");
    if (go) go.hidden = false;
}

/**
 * 이어서 쓸 사진을 골라야 하는 상황인가.
 *
 * 앞 작업이 있으면 어느 사진 위에서 이어갈지가 갈린다. 그때 부위만 누르고
 * 곧장 편집으로 넘어가면 원장님은 무엇 위에서 그리고 있는지 모른 채
 * 시작하게 된다. 그래서 이때는 반드시 고르고 '편집하기' 를 누르게 한다.
 * 맨 처음(앞 작업이 없을 때)은 고를 것이 없으므로 바로 넘어간다.
 */
function needsBasePick() {
    return !!(state.photo && baseCandidates(state.mode).length);
}

/** 밑그림을 바꾼다. 편집은 '편집하기' 를 눌러야 시작한다. */
function pickBase(id) {
    if (state.baseChoice === id) return;
    state.baseChoice = id;
    state.lipInfo = null;             // 입술 기준선도 새 사진에서 다시 잡는다
    // 지금 떠 있는 편집 화면은 다른 사진 위의 작업이라 이어붙일 수 없다
    if (state.mountedKind) {
        unmountSimulator();
        openSettings(true);
    }
    updateCarryUI();
}

/** 고른 사진으로 편집을 시작한다 */
async function startEditing() {
    if (!state.photo) { toast("먼저 사진을 선택해 주세요"); return; }
    openSettings(false);
    await rerender();
}

async function renderBrow(retried) {
    const my = ++renderToken;
    showLoading("눈썹을 합성하는 중...");
    // 앞서 띄운 편집 화면이 살아 있으면 그 안의 판이 그대로 메모리를 잡고 있다.
    // 새로 만들기 전에 먼저 놓아준다.
    releaseFrame();
    try {
        const browImg = await loadImage(await designSource(state.design));
        const cfg = buildEyebrowConfig(
            browImg,
            state.photo.naturalWidth,
            state.photo.naturalHeight,
            state.eyes,
            {
                color_hex: DEFAULT_BROW_COLOR,
                design_name: currentDesignLabel(),
                // 실제 눈썹을 재어 그 자리에 그 길이로 얹는다.
                // 눈 위치만으로 잡으면 '눈에서 얼마쯤 위' 라는 평균값에 기대게 되어
                // 눈썹이 원래 높거나 짧은 사람에게서 어긋난다. 퀵이든 메뉴얼이든
                // 시작 자리가 정확할수록 손이 덜 간다.
                brows: state.brows,
            }
        );
        cfg.bg_b64 = baseFor("brow");
        // 이어 그릴 밑그림이 없으면 배경과 맨얼굴이 같은 사진이다.
        // 같은 문자열을 두 벌 실어 보내면 그만큼 메모리를 두 배로 쓴다.
        if (cfg.bg_b64 !== state.photoDataUrl) cfg.orig_b64 = state.photoDataUrl;
        // 원래 눈썹 자리 — '기존 눈썹 진하기' 로 흐리게 할 때 덮을 곳.
        // 잰 사진 크기를 같이 보내 배경 크기가 달라도 맞춰 쓴다.
        if (state.brows && state.brows.single) {
            const one = state.brows.single;
            cfg.single_side = one;
            if (state.brows[one] && state.brows[one].pts) {
                cfg.nat_brows = { w: state.photo.naturalWidth, eyes: null };
                cfg.nat_brows[one] = state.brows[one].pts;
                // 흐리게 할 때 눈꺼풀까지 내려가지 않게 — 눈이 보였으면 그 자리, 눈 사이 거리는 눈썹 길이로 어림
                if (state.brows.eye) {
                    cfg.nat_brows.eyes = {};
                    cfg.nat_brows.eyes[one] = state.brows.eye;
                    cfg.nat_brows.eyeDist = state.brows[one].width * 0.95;
                }
            }
        } else if (state.brows && state.brows.left && state.brows.left.pts && state.brows.right && state.brows.right.pts) {
            cfg.nat_brows = {
                left: state.brows.left.pts,
                right: state.brows.right.pts,
                // 눈 자리 — 두꺼운 눈썹을 찾아 넓혀 가도 눈꺼풀 · 속눈썹은 건드리지 않게 (brow-erase.js)
                eyes: state.eyes ? { left: state.eyes.left, right: state.eyes.right } : null,
                w: state.photo.naturalWidth,
            };
        }
        // 눈썹산 위치 기준선 (눈동자 끝 · 눈꼬리)
        if (state.brows && state.brows.left && state.brows.left.peakRef && state.brows.right && state.brows.right.peakRef) {
            cfg.peak_refs = {
                left: state.brows.left.peakRef,
                right: state.brows.right.peakRef,
                w: state.photo.naturalWidth,
            };
        }
        cfg.ui_mode = state.editMode;
        // 퀵에서는 편집 화면 안에서 바로 디자인을 넘겨 고를 수 있어야 한다
        cfg.designs = await designListForQuick();
        cfg.design_key = state.design;
        cfg.design_tabs = DESIGN_TABS;
        if (my !== renderToken) return;      // 그 사이에 화면을 벗어났다
        await mountSimulator("brow", cfg);
        if (cfg.single_side && !retried) {
            toast("눈썹 한쪽만 찍은 사진으로 보고 그 눈썹에 맞췄습니다. 앞머리 방향이 반대면 [↔ 앞머리 방향] 을 눌러 주세요.", 5200);
        }
    } catch (err) {
        console.error(err, memReport());
        // 메모리가 모자라면 사진을 줄여 딱 한 번 다시 해본다
        if (!retried && looksLikeOutOfMemory(err) && await shrinkPhotoForRetry(1000)) {
            hideLoading();
            toast("메모리가 모자라 사진을 줄여 다시 합성합니다", 3000);
            return renderBrow(true);
        }
        toast("눈썹 합성 실패: " + err.message + "\n" + memReport(), 7000);
    } finally {
        hideLoading();
    }
}

async function renderLip(retried) {
    const my = ++renderToken;
    showLoading("입술을 분석하는 중...");
    releaseFrame();
    try {
        if (!state.lipInfo) {
            // 인식은 기기를 탄다. 어떤 폰은 되고 어떤 폰은 안 된다.
            // 그래서 인식은 '있으면 좋은 것'으로만 두고, 무슨 일이 있어도
            // 입술은 반드시 올라가게 한다.
            // 퀵은 '실제 입술을 따라간다' 가 전부라, 기본 입술선 설정과 상관없이
            // 인식을 먼저 시도한다. 그 설정은 메뉴얼용 탈출구다.
            const wantDetect = (state.editMode === "quick") || !state.standardLipOnly;
            let measured = null;
            if (wantDetect) {
                try {
                    // refine: 검출선의 삐뚤어짐과 잔울퉁을 다듬어서 받는다.
                    // 그대로 쓰면 오버립을 줄 때 그 울퉁불퉁함까지 같이 커진다.
                    measured = await detectLipLandmarks(state.photo, { refine: true });
                } catch (e) {
                    console.warn("입술 인식 건너뜀", e);
                }
                // 입술만 확대해 찍은 사진 (2026-11-29 원장님) — 얼굴이 안 보여 인식이 실패하면 입술 색으로 찾는다
                if (!measured) {
                    try { measured = detectLipByColor(state.photo); } catch (e) { console.warn("입술 색 인식 실패", e); }
                } else if (measured.width / (state.photo.naturalWidth || 1) > 0.3) {
                    // 입술이 사진 폭의 30% 넘게 = 확대 사진. 얼굴 일부(코 · 턱)만 보여 얼굴 인식이 입술을 치우치게 잡는다 — 색으로 찾은 것이 있으면 그것을
                    try { const byColor = detectLipByColor(state.photo); if (byColor) measured = byColor; } catch (e) { console.warn("입술 색 인식 실패", e); }
                }
            }
            window.__lipSource = measured ? (measured.source || "face") : "none";

            // 퀵은 고객의 실제 입술을 그대로 쓴다. '도톰하게'는 지금 이 입술에서
            // 얼마나 도톰해지는지를 보여주는 화면이라, 표준 입술로 갈아 끼우면
            // 정작 그 사람의 입술이 아니게 된다.
            //
            // 메뉴얼은 반대다. 실제 입술은 비대칭이거나 번져 있어, 디자인을
            // 처음부터 잡을 때는 그걸 먼저 펴야 한다. 그래서 인식에서는
            // 입꼬리 위치와 폭만 받아 좌우 대칭 표준 입술로 시작한다.
            const useMeasured = !!measured && state.editMode === "quick";
            state.lipInfo = useMeasured
                ? measured
                : standardLipLandmarks(
                    state.photo.naturalWidth, state.photo.naturalHeight,
                    measured, state.eyes);

            if (measured && measured.source === "color") {
                toast("입술만 찍은 사진으로 보고 입술 색으로 자리를 잡았습니다. 어긋나면 끌어서 맞춰주세요.", 4200);
            }
            if (!measured && wantDetect) {
                toast(state.eyes
                    ? "입술선을 못 읽어 눈 위치로 입 자리를 잡았습니다. 끌어서 맞춰주세요."
                    : "얼굴 미검출 — 사진 가운데에 놓았습니다. 끌어서 맞춰주세요.", 4200);
            }
        }
        const cfg = {
            bg_b64: baseFor("lip"),
            img_w: state.photo.naturalWidth,
            img_h: state.photo.naturalHeight,
            // lip-canvas.js 는 CFG.lip_json 을 객체로 읽는다(lipData.upper_control_points …).
            // 문자열로 넘기면 모든 좌표가 undefined 가 되어 틴트·시술선이 통째로 안 그려진다.
            lip_json: state.lipInfo,
            default_color: DEFAULT_LIP_COLOR,
            default_tech: "natural",
            ui_mode: state.editMode,
        };
        // 같은 사진이면 두 번 싣지 않는다 (시뮬레이터는 없으면 bg_b64 를 쓴다)
        if (cfg.bg_b64 !== state.photoDataUrl) cfg.orig_b64 = state.photoDataUrl;
        if (my !== renderToken) return;      // 그 사이에 화면을 벗어났다
        await mountSimulator("lip", cfg);
    } catch (err) {
        console.error(err, memReport());
        if (!retried && looksLikeOutOfMemory(err) && await shrinkPhotoForRetry(1000)) {
            hideLoading();
            toast("메모리가 모자라 사진을 줄여 다시 시작합니다", 3000);
            return renderLip(true);
        }
        toast("입술 분석 실패: " + err.message + "\n" + memReport(), 7000);
    } finally {
        hideLoading();
    }
}

/**
 * 아이라인 (베타) — 눈꺼풀 선을 찾아 편집 화면에 넘긴다.
 * 그리는 일은 전부 eyeline-canvas.js 가 한다.
 */
async function renderEyeline(retried) {
    const my = ++renderToken;
    showLoading("눈꺼풀 선을 찾는 중...");
    releaseFrame();
    try {
        if (!state.eyeInfo) {
            try {
                state.eyeInfo = await detectEyeLandmarks(state.photo);
            } catch (e) {
                console.warn("눈꺼풀 인식 건너뜀", e);
            }
        }
        const cfg = {
            bg_b64: baseFor("eyeline"),
            img_w: state.photo.naturalWidth,
            img_h: state.photo.naturalHeight,
            eye_json: state.eyeInfo,
            eye_centers: state.eyes,
            closed: state.eyeClosed,
            ui_mode: state.editMode,
        };
        if (cfg.bg_b64 !== state.photoDataUrl) cfg.orig_b64 = state.photoDataUrl;
        if (my !== renderToken) return;
        await mountSimulator("eyeline", cfg);
    } catch (err) {
        console.error(err, memReport());
        if (!retried && looksLikeOutOfMemory(err) && await shrinkPhotoForRetry(1000)) {
            hideLoading();
            toast("메모리가 모자라 사진을 줄여 다시 시작합니다", 3000);
            return renderEyeline(true);
        }
        toast("아이라인 준비 실패: " + err.message + "\n" + memReport(), 7000);
    } finally {
        hideLoading();
    }
}

/**
 * 헤어라인 (베타) — 지금 헤어라인(머리카락 분할 모델)과 이마 기준선을 찾아 편집 화면에 넘긴다.
 * 결을 그리는 일은 전부 hairline-canvas.js 가 한다.
 */
async function renderHairline(retried) {
    const my = ++renderToken;
    showLoading("헤어라인을 찾는 중...");
    releaseFrame();
    try {
        if (!state.hairInfo) {
            try {
                state.hairInfo = await detectHairline(state.photo);
            } catch (e) {
                console.warn("헤어라인 인식 건너뜀", e);
            }
        }
        const cfg = {
            bg_b64: baseFor("hairline"),
            img_w: state.photo.naturalWidth,
            img_h: state.photo.naturalHeight,
            hair_json: state.hairInfo,
            ui_mode: state.editMode,
        };
        if (cfg.bg_b64 !== state.photoDataUrl) cfg.orig_b64 = state.photoDataUrl;
        if (my !== renderToken) return;
        await mountSimulator("hairline", cfg);
    } catch (err) {
        console.error(err, memReport());
        if (!retried && looksLikeOutOfMemory(err) && await shrinkPhotoForRetry(1000)) {
            hideLoading();
            toast("메모리가 모자라 사진을 줄여 다시 시작합니다", 3000);
            return renderHairline(true);
        }
        toast("헤어라인 준비 실패: " + err.message + "\n" + memReport(), 7000);
    } finally {
        hideLoading();
    }
}

/** 아이라인: 눈 감은 사진을 골라 눈꺼풀 선을 찾고 편집 화면에 넘긴다 */
function pickClosedEyePhoto() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/jpeg,image/png,image/webp";   // 갤러리가 바로 열리는 형식 목록 (앨범 단추와 같음)
    const tell = (m) => { try { $("sim-frame").contentWindow.postMessage(m, "*"); } catch (e) { /* 편집 화면이 내려갔다 */ } };
    input.addEventListener("change", async () => {
        const file = input.files && input.files[0];
        if (!file) return;
        showLoading("눈 감은 사진을 살피는 중...");
        try {
            const { img, dataUrl } = await loadCustomerImage(file);
            const info = await detectEyeLandmarks(img);
            if (!info) {
                tell({ type: "eye:closedFail", msg: "이 사진에서 눈을 찾지 못했습니다.\n얼굴 정면이 보이는 사진으로 다시 골라 주세요." });
                return;
            }
            state.eyeClosed = { b64: dataUrl, eye_json: info };
            tell({ type: "eye:closedInfo", dataUrl, eye_json: info });
        } catch (err) {
            tell({ type: "eye:closedFail", msg: "사진을 읽지 못했습니다 — " + err.message });
        } finally {
            hideLoading();
        }
    });
    input.click();
}

function currentDesignLabel() {
    const d = EYEBROW_DESIGNS.find((x) => x.file === state.design);
    if (d) return d.label;
    const c = customDesigns.find((x) => CUSTOM_PREFIX + x.id === state.design);
    return c ? c.label : "눈썹 디자인";
}

async function rerender() {
    if (!hasFeature(state.mode)) {
        toast("사용 권한이 없는 기능입니다");
        return;
    }
    if (state.mode === "brow") await renderBrow();
    else if (state.mode === "eyeline") await renderEyeline();
    else if (state.mode === "hairline") await renderHairline();
    else await renderLip();
}

// ── 사진 처리 ───────────────────────────────────────────────────────────

/**
 * 앨범 · 카메라 창이 닫힌 뒤 change 가 오기까지 (2026-12-04 원장님: "사진 불러오기가 한번에 빠르게 안 될 때가 있어")
 * ─ 아이폰은 아이클라우드, 안드로이드는 구글 포토에 있는 사진을 폰이 먼저 받아 와야 change 가 온다.
 *   그동안 화면에 아무것도 없어 멈춘 것처럼 보였다. 고르는 창에서 돌아오는 순간 로딩 화면을 바로 띄운다.
 * ─ 고르지 않고 닫으면 cancel 이 온다(크롬 113 · 사파리 16.4~). cancel 을 모르는 옛 브라우저는 12초 뒤 내린다.
 */
const PICK = { armed: 0, guard: 0 };
function armPhotoPick() { PICK.armed = Date.now(); }
function pickReturned() {
    if (!PICK.armed || Date.now() - PICK.armed > 10 * 60 * 1000) return;
    if (document.visibilityState === "hidden") return;
    PICK.armed = 0;
    showLoading("사진을 가져오는 중...", true);
    clearTimeout(PICK.guard);
    const hasCancel = "oncancel" in HTMLInputElement.prototype;
    PICK.guard = setTimeout(() => { if (!PICK.busy) hideLoading(); }, hasCancel ? 60000 : 12000);
}
function pickCancelled() {
    PICK.armed = 0;
    clearTimeout(PICK.guard);
    if (!PICK.busy) hideLoading();
}
/** 로딩 화면이 실제로 그려진 뒤에 무거운 일을 시작한다 (큰 사진을 푸는 동안 화면이 굳으면 로딩도 안 보인다) */
function nextPaint() {
    // 화면이 가려져 있으면 requestAnimationFrame 이 오지 않는다 — 늦어도 0.15초 뒤에는 넘어간다
    return new Promise((r) => { let done = false; const go = () => { if (!done) { done = true; r(); } };
        requestAnimationFrame(() => setTimeout(go, 30)); setTimeout(go, 150); });
}

async function handlePhoto(file) {
    PICK.armed = 0;
    clearTimeout(PICK.guard);
    if (!file) { if (!PICK.busy) hideLoading(); return; }
    PICK.busy = true;
    showLoading("사진을 불러오는 중...", true);
    await nextPaint();
    try {
        const { img, dataUrl } = await loadCustomerImage(file);
        await usePhoto(img, dataUrl);
    } catch (err) {
        toast(err.message);
        console.error(err);
    } finally {
        PICK.busy = false;
        hideLoading();
    }
}

/**
 * 얼굴 자세 기준 (2026-11-01 — 찍을 때 좌우 대칭 맞추기가 어렵다는 현장 의견).
 *   level*   찍은 사진을 자동으로 수평 맞추는 범위 (도). 이보다 작으면 손대지 않고,
 *            크면 너무 많이 잘려 나가므로 돌리지 않는다.
 *   roll · yaw  촬영 화면에서 '바르다' 고 보는 한도. 기울기는 찍은 뒤 수평을
 *            맞추므로 넉넉히, 옆으로 돌린 고개는 펼 수 없으니 엄하게 본다.
 *   yawWarn  찍은 사진에서 다시 찍기를 권하는 한도.
 */
const POSE = {
    levelMin: 0.8,
    levelMax: 12,
    roll: 4,           // 수평선을 초록으로 그리는 한도 (찍는 것은 막지 않는다 — 찍은 뒤 수평을 맞춘다)
    yaw: 0.12,
    yawWarn: 0.16,
    sizeMin: 0.36,     // 얼굴 폭 / 틀 폭 — 이보다 작으면 '가까이'
    sizeMax: 0.9,      //                    이보다 크면 '뒤로'
    center: 0.12,      // 얼굴 가운데가 틀 가운데에서 이만큼(틀 폭 비율) 넘게 벗어나면 안내
    keep: 1.3,         // 바른 자세로 세는 동안은 한도를 이만큼 넓힌다 (경계에서 깜빡이지 않게)
    holdMs: 900,       // 바른 자세가 이만큼 이어지면 자동 촬영
};

/**
 * 두 눈을 이은 선이 수평이 되도록 사진을 돌린다.
 *
 * 돌리면 모서리가 비므로 빈 곳이 안 생길 만큼만 살짝 키운다 (3° 에 약 6%).
 * 사진 크기는 그대로라 저장 · 비교 화면이 달라지지 않고, '시술 전' 도
 * 이 사진이라 비교가 어긋나지 않는다.
 * @returns {Promise<{img, dataUrl, deg} | null>} 돌릴 필요가 없으면 null
 */
function levelPhoto(img, rollDeg) {
    const a = Math.abs(rollDeg);
    if (!(a >= POSE.levelMin && a <= POSE.levelMax)) return Promise.resolve(null);
    const w = img.naturalWidth, h = img.naturalHeight;
    const rad = (-rollDeg * Math.PI) / 180;
    const s = Math.cos(Math.abs(rad)) + Math.max(w / h, h / w) * Math.sin(Math.abs(rad));
    return new Promise((resolve) => {
        try {
            const c = document.createElement("canvas");
            c.width = w; c.height = h;
            const ctx = c.getContext("2d");
            ctx.imageSmoothingQuality = "high";
            ctx.translate(w / 2, h / 2);
            ctx.rotate(rad);
            ctx.scale(s, s);
            ctx.drawImage(img, -w / 2, -h / 2, w, h);
            const dataUrl = c.toDataURL("image/jpeg", 0.92);
            c.width = 0; c.height = 0;
            const out = new Image();
            out.onload = () => resolve({ img: out, dataUrl, deg: rollDeg });
            out.onerror = () => resolve(null);
            out.src = dataUrl;
        } catch (e) {
            resolve(null);                // 메모리가 모자라면 원래 사진 그대로
        }
    });
}

/**
 * 준비된 사진 하나를 화면에 앉히고 얼굴을 찾는다.
 * 앨범에서 고른 것과 앱 안에서 찍은 것이 같은 길을 타도록 따로 뺐다.
 */
async function usePhoto(img, dataUrl) {
    showLoading("사진을 불러오는 중...");
    try {
        state.photo = img;
        state.photoDataUrl = dataUrl;
        state.lipInfo = null;
        state.eyeInfo = null;
        state.hairInfo = null;
        state.eyeClosed = null;
        state.brows = null;
        state.bases = [];                 // 남의 사진 작업이 남으면 안 된다
        state.baseChoice = null;
        clearSimHistory();                // 새 사진 = 새 손님. 앞 손님 결과물도 지운다
        License.countUsage("photos");     // 활용도 지표 — 새 상담

        $("preview-img").src = dataUrl;
        $("photo-size").textContent = `${img.naturalWidth} × ${img.naturalHeight}`;
        $("drop-zone").hidden = true;
        $("photo-preview").hidden = false;
        $("step-mode").hidden = false;

        // 얼굴 인식
        const badge = $("detect-status");
        badge.textContent = "얼굴 인식 중...";
        badge.className = "badge";
        showLoading("얼굴을 인식하는 중...");

        let geo = await detectFaceGeometry(img);

        // 고개가 기울어 찍혔으면 사진을 돌려 두 눈을 수평으로 맞춘다.
        // 디자인은 눈 선을 따라 얹히므로, 기운 채로 두면 한쪽 눈썹이 올라가 보인다.
        let leveled = null;
        let tiltTooMuch = 0;
        if (geo && geo.eyes) {
            // 디자인이 따라가는 것과 같은 선(두 눈 중심)으로 잰다 — 돌린 뒤 디자인 기울기가 0 이 되게
            const e = geo.eyes;
            const tiltDeg = (Math.atan2(e.right.y - e.left.y, e.right.x - e.left.x) * 180) / Math.PI;
            leveled = await levelPhoto(img, tiltDeg);
            // 너무 기울면 돌릴 때 얼굴이 많이 잘려 손대지 않는다 — 말없이 넘어가지 않고 알려 준다
            if (!leveled && Math.abs(tiltDeg) > POSE.levelMax) tiltTooMuch = Math.abs(tiltDeg);
            if (leveled) {
                const geo2 = await detectFaceGeometry(leveled.img);
                if (geo2) {
                    geo = geo2;
                    img = leveled.img;
                    dataUrl = leveled.dataUrl;
                    state.photo = img;
                    state.photoDataUrl = dataUrl;
                    $("preview-img").src = dataUrl;
                } else {
                    leveled = null;      // 돌린 사진에서 못 찾으면 원래 사진 그대로
                }
            }
        }

        state.eyes = geo ? geo.eyes : null;
        state.brows = geo ? geo.brows : null;
        if (!geo) singleBrowFallback(img);
        if (state.eyes) {
            badge.textContent = leveled
                ? `얼굴 인식 완료 · 수평 ${Math.abs(leveled.deg).toFixed(1)}° 맞춤`
                : "얼굴 인식 완료";
            badge.className = "badge badge-ok";
            if (tiltTooMuch) {
                badge.textContent += ` · 고개가 ${tiltTooMuch.toFixed(0)}° 기울어짐`;
                badge.className = "badge badge-warn";
                toast("고개가 많이 기울어 수평을 자동으로 맞추지 못했습니다. 조금 더 바르게 다시 찍어 주세요.", 4200);
            }
            // 고개를 옆으로 돌린 사진은 돌려서 펼 수 없다 — 다시 찍기를 권한다.
            if (geo.pose && Math.abs(geo.pose.yaw) > POSE.yawWarn) {
                badge.textContent += " · 고개가 옆으로 돌아감";
                badge.className = "badge badge-warn";
                toast("고개가 옆으로 돌아간 사진이라 좌우가 달라 보일 수 있습니다. 정면으로 다시 찍으면 더 정확합니다.", 4200);
            }
        } else {
            // 얼굴이 안 보이는 것과, 이 기기에서 인식 엔진이 아예 못 도는 것은
            // 다른 문제다. 문의가 왔을 때 구분할 수 있게 다르게 적는다.
            const eng = engineStatus();
            badge.textContent = eng.ready
                ? "얼굴 미검출 — 수동 배치"
                : "인식 엔진 사용 불가 — 수동 배치";
            badge.className = "badge badge-warn";
            if (state.brows && state.brows.single) {
                badge.textContent = "부분 사진 — 눈썹 · 입술을 색으로 찾음";
                badge.className = "badge badge-ok";
            }
        }

        // 사진만 올렸다고 바로 편집으로 넘기지 않는다.
        // 눈썹은 디자인을 고르는 순간, 입술은 부위를 고르는 순간 편집으로 들어간다.
        updateStepVisibility();
    } catch (err) {
        toast(err.message);
        console.error(err);
    } finally {
        hideLoading();
    }
}

// ── 초기화 ──────────────────────────────────────────────────────────────

/** 지금 보고 있는 디자인 탭. 처음엔 고른 디자인이 들어 있는 탭을 연다. */
let designTab = null;
function tabOfDesign(key) {
    if (String(key).startsWith(CUSTOM_PREFIX)) return "mine";
    const d = EYEBROW_DESIGNS.find((x) => x.file === key);
    return d ? d.tab : DESIGN_TABS[0].id;
}

async function buildDesignGrid() {
    const grid = $("design-grid");
    grid.innerHTML = "";
    if (!designTab) designTab = tabOfDesign(state.design);

    // 인덱스 파일철 모양 탭
    let tabs = $("design-tabs");
    if (!tabs) {
        tabs = document.createElement("div");
        tabs.id = "design-tabs";
        tabs.className = "idx-tabs";
        tabs.setAttribute("role", "tablist");
        grid.parentNode.insertBefore(tabs, grid);
        grid.classList.add("idx-panel");
    }
    tabs.innerHTML = "";
    DESIGN_TABS.forEach((t, i) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "idx-tab" + (t.id === designTab ? " is-on" : "");
        b.style.setProperty("--i", i);
        b.setAttribute("role", "tab");
        b.setAttribute("aria-selected", t.id === designTab ? "true" : "false");
        b.textContent = t.label;
        b.addEventListener("click", () => {
            if (designTab === t.id) return;
            designTab = t.id;
            buildDesignGrid();
        });
        tabs.appendChild(b);
    });

    try {
        customDesigns = await Custom.list();
    } catch (err) {
        customDesigns = [];
        console.error(err);
    }

    const cards = EYEBROW_DESIGNS.filter((d) => d.tab === designTab).map((d) => ({
        key: d.file, label: d.short,
        src: `assets/eyebrow_refs/${d.file}?v=${BUILD}`, custom: false,
    })).concat(designTab !== "mine" ? [] : customDesigns.map((c) => ({
        key: CUSTOM_PREFIX + c.id, label: c.label,
        src: c.dataUrl, custom: true, id: c.id,
    })));

    cards.forEach((d) => {
        const btn = document.createElement("button");
        btn.className = "design-card" + (d.key === state.design ? " is-active" : "");
        btn.dataset.file = d.key;
        btn.innerHTML =
            `<img src="${d.src}" alt="" loading="lazy">` +
            `<span>${escapeHtml(d.label)}</span>` +
            (d.custom ? `<b class="design-mine">내 디자인</b>` : "");

        if (d.custom) {
            const del = document.createElement("i");
            del.className = "design-del";
            del.textContent = "×";
            del.title = "삭제";
            del.addEventListener("click", async (e) => {
                e.stopPropagation();      // 카드 선택으로 번지지 않게
                if (!(await window.pmusConfirm(`'${d.label}' 디자인을 삭제할까요?`))) return;
                await Custom.remove(d.id);
                if (state.design === d.key) state.design = DEFAULT_DESIGN;
                await buildDesignGrid();
                toast("삭제했습니다");
            });
            btn.appendChild(del);
        }

        btn.addEventListener("click", async () => {
            grid.querySelectorAll(".design-card").forEach((b) => b.classList.remove("is-active"));
            btn.classList.add("is-active");
            state.design = d.key;
            if (!state.photo) return;
            License.countUsage("designs");    // 활용도 지표
            // 앞 작업이 있으면 밑그림을 고르고 '편집하기' 를 눌러야 넘어간다
            if (needsBasePick()) {
                $("carry-picker").scrollIntoView({ behavior: "smooth", block: "center" });
                return;
            }
            openSettings(false);          // 설정을 열어둔 상태였다면 편집으로 돌아간다
            await renderBrow();
        });
        grid.appendChild(btn);
    });

    // '내 디자인' 탭 끝에만 '내 디자인 등록' 카드
    if (designTab !== "mine") return;
    // 이름표(label)로 — 앨범 단추와 같은 이유 (갤러리가 바로 열리게)
    const add = document.createElement("label");
    add.className = "design-card design-add";
    add.htmlFor = "design-file";
    add.setAttribute("role", "button");
    add.innerHTML = `<i>＋</i><span>내 디자인 등록</span>`;
    grid.appendChild(add);
}

// ── 내 디자인 등록 ──────────────────────────────────────────────────────

/** 등록 화면에 올라와 있는 파일과 미리보기 상태 */
const pending = { file: null, flip: false, prepared: null };

async function refreshPendingPreview() {
    const err = $("design-dlg-error");
    err.hidden = true;
    try {
        pending.prepared = await Custom.prepare(pending.file, { flip: pending.flip });
        $("design-dlg-preview").src = pending.prepared.dataUrl;
        $("design-dlg-size").textContent = pending.prepared.fromPhoto
            ? (pending.prepared.fromSkin ? "사진에서 피부를 지우고 눈썹만 남겼습니다" : "사진에서 종이 배경을 지웠습니다")
              + ` · ${pending.prepared.width} × ${pending.prepared.height}px`
            : `${pending.prepared.width} × ${pending.prepared.height}px (여백 잘라냄)`;
        $("design-dlg-save").disabled = false;
    } catch (e) {
        pending.prepared = null;
        $("design-dlg-preview").removeAttribute("src");
        $("design-dlg-size").textContent = "";
        err.textContent = e.message;
        err.hidden = false;
        $("design-dlg-save").disabled = true;
    }
}

async function openDesignDialog(file) {
    pending.file = file;
    pending.flip = false;
    $("design-dlg-name").value = Custom.labelFromFilename(file.name);
    $("design-dlg-flip").classList.remove("is-active");
    $("design-dialog").hidden = false;
    await refreshPendingPreview();
}

function closeDesignDialog() {
    $("design-dialog").hidden = true;
    pending.file = null;
    pending.prepared = null;
    $("design-file").value = "";     // 같은 파일을 다시 골라도 change 가 뜨도록
}

function bindDesignRegister() {
    $("design-file").addEventListener("change", (e) => {
        const f = e.target.files && e.target.files[0];
        if (f) openDesignDialog(f);
    });

    $("design-dlg-flip").addEventListener("click", async () => {
        pending.flip = !pending.flip;
        $("design-dlg-flip").classList.toggle("is-active", pending.flip);
        await refreshPendingPreview();
    });

    $("design-dlg-cancel").addEventListener("click", closeDesignDialog);

    $("design-dlg-save").addEventListener("click", async () => {
        if (!pending.prepared) return;
        try {
            const saved = await Custom.add($("design-dlg-name").value, pending.prepared);
            state.design = CUSTOM_PREFIX + saved.id;
            designTab = "mine";
            closeDesignDialog();
            await buildDesignGrid();
            toast("디자인을 등록했습니다");
            if (state.photo) {
                openSettings(false);
                await renderBrow();
            }
        } catch (e) {
            $("design-dlg-error").textContent = "저장하지 못했습니다: " + e.message;
            $("design-dlg-error").hidden = false;
        }
    });
}

/** '기본 입술선으로 시작' 체크박스 */
function bindStandardLipOption() {
    const chk = $("chk-standard-lip");
    chk.checked = state.standardLipOnly;
    $("opt-standard-lip").hidden = state.mode !== "lip";

    chk.addEventListener("change", async () => {
        state.standardLipOnly = chk.checked;
        saveStandardLipOnly(chk.checked);
        state.lipInfo = null;                 // 다음 렌더에서 새로 만든다
        toast(chk.checked
            ? "기본 입술선으로 시작합니다"
            : "얼굴 인식을 다시 사용합니다");
        if (state.photo && state.mode === "lip") {
            openSettings(false);
            await renderLip();
        }
    });
}


// ── 촬영 화면 (가이드 점선) ─────────────────────────────────────────────
//
// 기본 카메라 앱을 부르면(capture="user") 그 화면 위에는 아무것도 그릴 수
// 없다. 그래서 앱 안에서 카메라를 직접 열고 점선을 얹는다.
// 카메라를 못 열면 예전처럼 기본 카메라 앱으로 넘어간다.

/**
 * 기준 사진에서 잰 구도. 가이드 점선과 잘라내기 비율을 여기서 정한다.
 * 원장님마다 찍는 거리가 달라 편집 값이 모자라는 일을 막으려는 것이라,
 * 이 숫자가 곧 '표준 구도' 다. 기준 사진이 바뀌면 여기만 고치면 된다.
 */
const FRAME_GUIDE = {
    // ── 기준사진.png (1122×1402) 을 얼굴 인식으로 잰 값 ──────────────
    //   비율 0.8003 · 눈높이 0.4388 · 턱끝 0.8769
    //   얼굴 폭(볼) 0.6708 · 눈사이 거리 0.3218 · 이마 랜드마크 상단 0.2189
    //
    // 머리 타원은 이마 랜드마크 위로 머리통·머리카락 몫(얼굴 높이의 28%)을
    // 얹어 잡았다. 가로 중심만은 기준사진(0.468) 대신 정가운데로 둔다.
    // 가이드는 '이렇게 찍으세요' 이므로 치우친 원본을 따를 이유가 없다.
    aspect: 1122 / 1402,                                 // 0.8003
    head: { cx: 0.500, cy: 0.456, rx: 0.360, ry: 0.421 },
    // 격자 '선' 개수 (가로·세로 각각). 홀수여야 정가운데 선이 생긴다.
    // 5줄이면 1/6 · 2/6 · 3/6 · 4/6 · 5/6 자리에 놓이고 3/6 이 정중앙이다.
    gridLines: 5,
};

const cam = { stream: null, facing: "environment", dz: 1 };

/**
 * 촬영 거리 (2026-11-19 현장 의견).
 * 폰 카메라는 광각이라, 얼굴을 타원에 꽉 채우려면 30cm 안팎까지 다가가야 했다. 그렇게 가까우면 코 · 이마가
 * 볼록 렌즈처럼 부풀어 얼굴이 둥글게 찍히고, 찍는 사람 · 찍히는 사람 모두 부담스럽다.
 * 50cm 쯤 떨어져 찍어도 얼굴이 타원에 맞도록 화면을 이만큼 당겨 보여 준다 (원근 왜곡은 거리로 줄고, 크기는 확대로 맞춘다).
 * 카메라가 '줌' 을 지원하면 카메라 줌으로, 아니면 영상의 가운데를 잘라 쓴다.
 */
const CAM_ZOOM = 1.6;

function applyGuideGeometry() {
    const g = FRAME_GUIDE;
    // 좌표계를 가로 100 으로 두고 세로는 비율에서 뽑는다.
    // 틀의 CSS 비율도 같은 값에서 나오므로 둘이 어긋날 수 없다.
    const W = 100, H = +(W / g.aspect).toFixed(2);
    $("cam-frame").style.aspectRatio = String(g.aspect);
    $("cam-guide").setAttribute("viewBox", `0 0 ${W} ${H}`);

    const head = $("g-head");
    head.setAttribute("cx", (g.head.cx * W).toFixed(2));
    head.setAttribute("cy", (g.head.cy * H).toFixed(2));
    head.setAttribute("rx", (g.head.rx * W).toFixed(2));
    head.setAttribute("ry", (g.head.ry * H).toFixed(2));

    // 격자 — 선을 n 줄 놓으려면 화면을 n+1 로 나눈다.
    // n 이 홀수면 한가운데 줄이 정확히 0.5 에 떨어진다.
    const NS = "http://www.w3.org/2000/svg";
    const grid = $("g-grid");
    grid.textContent = "";
    const n = g.gridLines, mid = (n + 1) / 2;
    for (let i = 1; i <= n; i++) {
        const t = i / (n + 1);
        const center = i === mid;          // 정가운데 줄은 조금 진하게

        const v = document.createElementNS(NS, "line");
        v.setAttribute("x1", (t * W).toFixed(2)); v.setAttribute("y1", 0);
        v.setAttribute("x2", (t * W).toFixed(2)); v.setAttribute("y2", H);
        if (center) v.setAttribute("class", "is-center");
        grid.appendChild(v);

        const h = document.createElementNS(NS, "line");
        h.setAttribute("x1", 0); h.setAttribute("y1", (t * H).toFixed(2));
        h.setAttribute("x2", W); h.setAttribute("y2", (t * H).toFixed(2));
        if (center) h.setAttribute("class", "is-center");
        grid.appendChild(h);
    }
}

async function openCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        $("file-camera").click();               // 카메라를 못 여는 환경
        return;
    }
    applyGuideGeometry();
    $("cam-error").hidden = true;
    $("cam").hidden = false;
    await startStream();
}

async function startStream() {
    stopStream();
    const video = $("cam-video");
    try {
        cam.stream = await navigator.mediaDevices.getUserMedia({
            video: {
                facingMode: cam.facing,
                // 가운데를 잘라 당겨 쓰므로 받을 수 있는 만큼 크게 받는다
                width:  { ideal: 3840 },
                height: { ideal: 3840 },
            },
            audio: false,
        });
        video.srcObject = cam.stream;
        // 50cm 거리에 맞춰 당긴다 — 카메라 줌이 되면 그걸로, 안 되면 잘라서
        cam.dz = CAM_ZOOM;
        try {
            const track = cam.stream.getVideoTracks()[0];
            const caps = track && track.getCapabilities ? track.getCapabilities() : null;
            if (caps && caps.zoom && caps.zoom.max >= 1.2) {
                const z = Math.min(caps.zoom.max, CAM_ZOOM);
                await track.applyConstraints({ advanced: [{ zoom: z }] });
                cam.dz = Math.max(1, CAM_ZOOM / z);
            }
        } catch (e) { cam.dz = CAM_ZOOM; }
        $("cam-frame").style.setProperty("--cam-zoom", String(cam.dz));
        $("cam-frame").classList.toggle("is-mirrored", cam.facing === "user");
        $("cam-shoot").disabled = false;
        await video.play().catch(() => {});
        // 촬영 중 자세 안내 · 자동 촬영은 뺐다 (2026-11-14 원장님 — 손으로 찍고, 찍은 사진의 수평만 자동으로).
        // 손으로 셔터를 누르면 usePhoto 가 두 눈을 수평으로 돌려 맞춘다. startLive() 는 부르지 않는다.
    } catch (err) {
        $("cam-shoot").disabled = true;
        $("cam-error").hidden = false;
        $("cam-error").innerHTML =
            "카메라를 열지 못했습니다. 이 기기에서는 기본 카메라로 촬영해 주세요.<br>" +
            "<span style='opacity:.8'>" + escapeHtml(err && err.message ? err.message : String(err)) + "</span>" +
            "<button type='button' id='cam-fallback' class='btn btn-ghost btn-sm' " +
            "style='margin-top:10px'>기본 카메라로 촬영</button>";
        $("cam-fallback").addEventListener("click", () => {
            closeCamera();
            $("file-camera").click();
        });
        console.error(err);
    }
}

function stopStream() {
    if (cam.stream) {
        cam.stream.getTracks().forEach((t) => t.stop());
        cam.stream = null;
    }
    $("cam-video").srcObject = null;
}

function closeCamera() {
    stopLive();
    stopStream();
    $("cam").hidden = true;
}

/** 영상에서 촬영 틀에 보이는 부분 (object-fit: cover 와 같은 계산) */
function camCrop(video) {
    const vw = video.videoWidth, vh = video.videoHeight;
    const want = FRAME_GUIDE.aspect;
    let sw = vw, sh = vh;
    if (vw / vh > want) sw = Math.round(vh * want);   // 좌우가 남으면 잘라낸다
    else sh = Math.round(vw / want);                  // 위아래가 남으면 잘라낸다
    // 촬영 거리 맞춤 — 화면에 당겨 보여 준 만큼 가운데만 쓴다 (CAM_ZOOM 참고)
    const dz = cam.dz > 1 ? cam.dz : 1;
    sw = Math.round(sw / dz); sh = Math.round(sh / dz);
    return { sx: Math.round((vw - sw) / 2), sy: Math.round((vh - sh) / 2), sw, sh };
}

// ── 촬영 중 자세 확인 · 자동 촬영 ────────────────────────────────────────
//
// 찍고 나서야 삐뚤어진 걸 알면 몇 번을 다시 찍게 된다 (2026-11-01 현장 의견:
// "3번 찍었는데도 대칭을 못 맞췄어요"). 그래서 찍기 전에 영상에서 얼굴을
// 계속 보고, 바르게 선 순간 저절로 찍는다. 인식은 작은 그림으로 한 번에
// 하나씩만 돌려 저사양 기기에서도 화면이 버벅이지 않게 한다.

const live = { on: false, timer: 0, okSince: 0, canvas: null, failed: 0, miss: 0 };
// 기기 진단에 보여 줄 촬영 안내 기록 (안 찍힌다는 문의가 오면 어디서 막혔는지 본다)
const camStats = { tries: 0, found: 0, last: "", p: null };
const CAM_AUTO_KEY = "pmus.camAuto";

function camAutoOn() {
    try { return localStorage.getItem(CAM_AUTO_KEY) !== "0"; } catch (e) { return true; }
}

function syncCamAutoButton() {
    const on = camAutoOn();
    const b = $("cam-auto");
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.textContent = on ? "자동 촬영 켜짐" : "자동 촬영 꺼짐";
}

function setCamStatus(text, kind) {
    const el = $("cam-status");
    el.hidden = !text;
    el.textContent = text || "";
    el.className = "cam-status" + (kind ? " is-" + kind : "");
    $("cam-shoot").classList.toggle("is-ready", kind === "ok");
}

function startLive() {
    stopLive();
    live.on = true;
    live.okSince = 0;
    live.failed = 0;
    live.miss = 0;
    camStats.tries = 0; camStats.found = 0; camStats.last = ""; camStats.p = null;
    setCamStatus("얼굴을 찾는 중...", "");
    live.timer = setTimeout(liveTick, 300);
}

function stopLive() {
    live.on = false;
    clearTimeout(live.timer);
    live.okSince = 0;
    setCamStatus("", "");
    $("g-level").classList.remove("is-on", "is-ok");
    if (live.canvas) { live.canvas.width = 0; live.canvas.height = 0; live.canvas = null; }
}

async function liveTick() {
    if (!live.on) return;
    const video = $("cam-video");
    if (video && video.videoWidth && video.videoHeight && !video.paused) {
        const { sx, sy, sw, sh } = camCrop(video);
        const W = 288, H = Math.round(W / FRAME_GUIDE.aspect);
        if (!live.canvas) live.canvas = document.createElement("canvas");
        const c = live.canvas;
        if (c.width !== W) { c.width = W; c.height = H; }
        c.getContext("2d").drawImage(video, sx, sy, sw, sh, 0, 0, W, H);
        const pose = await detectPose(c);
        if (!live.on) return;
        if (!pose && !engineStatus().ready) {
            // 이 기기에서 인식 엔진이 안 돌면 안내 없이 예전처럼 손으로 찍는다
            if (++live.failed >= 3) { stopLive(); return; }
        }
        judgePose(pose);
    }
    live.timer = setTimeout(liveTick, 110);
}

/** 화면에 보이는 그대로의 자세로 바꾼다 (앞 카메라는 좌우가 뒤집혀 보인다) */
function screenPose(p) {
    if (!$("cam-frame").classList.contains("is-mirrored")) return p;
    const flip = (e) => ({ x: 1 - e.x, y: e.y });
    return { ...p, roll: -p.roll, yaw: -p.yaw, cx: 1 - p.cx, eyeL: flip(p.eyeR), eyeR: flip(p.eyeL) };
}

function drawLevelLine(p, ok) {
    const line = $("g-level");
    if (!p) { line.classList.remove("is-on", "is-ok"); return; }
    const W = 100, H = W / FRAME_GUIDE.aspect;
    // 두 눈꼬리를 이은 선을 양쪽으로 조금 늘려 그린다
    const ax = p.eyeL.x * W, ay = p.eyeL.y * H, bx = p.eyeR.x * W, by = p.eyeR.y * H;
    const k = 0.45;
    line.setAttribute("x1", (ax - (bx - ax) * k).toFixed(2));
    line.setAttribute("y1", (ay - (by - ay) * k).toFixed(2));
    line.setAttribute("x2", (bx + (bx - ax) * k).toFixed(2));
    line.setAttribute("y2", (by + (by - ay) * k).toFixed(2));
    line.classList.add("is-on");
    line.classList.toggle("is-ok", ok);
}

function judgePose(raw) {
    const auto = camAutoOn();
    camStats.tries++;
    if (!raw) {
        // 한두 장면 놓친 것은 넘어간다 (손떨림 · 초점). 바로 처음부터 세면 끝내 안 찍힌다.
        if (live.okSince && ++live.miss <= 2) return;
        live.okSince = 0;
        drawLevelLine(null);
        setCamStatus("얼굴을 점선 안에 맞춰 주세요", "");
        camStats.last = "얼굴 못 찾음";
        return;
    }
    live.miss = 0;
    camStats.found++;
    const p = screenPose(raw);
    camStats.p = p;
    // 이미 바른 자세로 세고 있으면 한도를 넓힌다 — 한도 언저리에서 '바름 · 아님' 이 번갈아
    // 나오며 처음부터 다시 세는 바람에 끝내 안 찍히는 일을 막는다 (2026-11-02 현장)
    const k = live.okSince ? POSE.keep : 1;
    let msg = "";
    if (p.size < POSE.sizeMin / k) msg = "조금 더 가까이 찍어 주세요";
    else if (p.size > POSE.sizeMax * k) msg = "조금 뒤로 물러나 주세요";
    else if (Math.abs(p.cx - 0.5) > POSE.center * k) msg = "코를 가운데 세로선에 맞춰 주세요";
    else if (Math.abs(p.yaw) > POSE.yaw * k) {
        // 코가 화면 오른쪽으로 쏠렸으면 얼굴을 화면 왼쪽으로 돌려야 정면이 된다
        msg = p.yaw > 0 ? "◀ 얼굴을 화면 왼쪽으로 조금 돌려 주세요" : "얼굴을 화면 오른쪽으로 조금 돌려 주세요 ▶";
    }
    // 기울기는 찍은 뒤 자동으로 수평을 맞추므로, 맞출 수 있는 한도를 넘을 때만 막는다
    else if (Math.abs(p.roll) > POSE.levelMax) msg = `고개가 ${Math.abs(p.roll).toFixed(0)}° 기울었어요 — 똑바로`;
    camStats.last = msg || "바름";

    const ok = !msg;
    drawLevelLine(p, Math.abs(p.roll) <= POSE.roll);
    if (!ok) {
        live.okSince = 0;
        setCamStatus(msg, "warn");
        return;
    }
    const now = performance.now();
    if (!live.okSince) live.okSince = now;
    if (!auto) { setCamStatus("좋아요 — 지금 찍으세요", "ok"); return; }
    setCamStatus("좋아요, 그대로 계세요 — 자동으로 찍습니다", "ok");
    if (now - live.okSince >= POSE.holdMs) {
        stopLive();
        shoot();
    }
}

/** 미리보기에서 '틀 안에 보이던 그대로' 잘라 담는다 (object-fit: cover 와 같은 계산) */
function shoot() {
    const video = $("cam-video");
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) { toast("카메라가 아직 준비되지 않았습니다"); return; }

    const { sx, sy, sw, sh } = camCrop(video);

    const scale = Math.min(1, MAX_SIZE / Math.max(sw, sh));
    const w = Math.round(sw * scale), h = Math.round(sh * scale);

    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    if (cam.facing === "user") {          // 앞 카메라는 좌우가 뒤집혀 보이므로 되돌린다
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
    }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, w, h);

    const dataUrl = c.toDataURL("image/jpeg", 0.9);
    c.width = 0; c.height = 0;
    closeCamera();

    const img = new Image();
    img.onload = () => usePhoto(img, dataUrl);
    img.onerror = () => toast("사진을 준비하지 못했습니다");
    img.src = dataUrl;
}

function bindCamera() {
    $("cam-close").addEventListener("click", closeCamera);
    $("cam-shoot").addEventListener("click", shoot);
    syncCamAutoButton();
    $("cam-auto").addEventListener("click", () => {
        try { localStorage.setItem(CAM_AUTO_KEY, camAutoOn() ? "0" : "1"); } catch (e) {}
        syncCamAutoButton();
        live.okSince = 0;
    });
    $("cam-flip").addEventListener("click", async () => {
        cam.facing = cam.facing === "user" ? "environment" : "user";
        await startStream();
    });
}

/** 퀵 / 메뉴얼 탭 */
function bindEditModeTabs() {
    updateStepVisibility();                    // 지난번에 쓰던 방식을 탭에 표시
    document.querySelectorAll(".edit-tab").forEach((tab) => {
        tab.addEventListener("click", async () => {
            if (state.editMode === tab.dataset.edit) return;
            await applyEditMode(tab.dataset.edit);
        });
    });
}

/** 편집 방식을 바꾼다. 시뮬레이터가 떠 있으면 그 안의 화면만 갈아끼운다.
 *  (같은 조절값을 쓰므로 다시 띄우지 않아도 되고, 지금까지 만진 값이 그대로 남는다) */
async function applyEditMode(mode, fromSim) {
    state.editMode = mode;
    saveEditMode(mode);
    updateStepVisibility();

    if (fromSim) return;                       // 시뮬레이터가 스스로 바꾼 경우

    // 아직 편집에 들어가지 않았다면 시작 기준이 방식마다 다르므로 다시 잡는다.
    // (편집 중이라면 아래에서 화면만 바꾸고 값은 건드리지 않는다)
    if (!state.mountedKind) state.lipInfo = null;

    const frame = $("sim-frame");
    if (state.mountedKind && frame.contentWindow) {
        try {
            frame.contentWindow.postMessage({ type: "mui:setMode", mode }, "*");
            return;
        } catch (e) { /* 아래로 떨어져 다시 띄운다 */ }
    }
    // 퀵은 고를 것 없이 바로 편집으로 들어간다 (입술은 원래부터 그렇다).
    // 앞 작업이 있으면 밑그림부터 고르게 두고 여기서 넘기지 않는다.
    if (state.photo && !state.mountedKind && !needsBasePick()
        && (mode === "quick" || state.mode === "lip")) {
        openSettings(false);
        await rerender();
    }
}

function bindEvents() {
    $("btn-camera").addEventListener("click", openCamera);
    // 앨범: 단추가 입력칸의 이름표(label)라 누르면 브라우저가 바로 연다. 코드로 대신 열면(click())
    // 삼성 인터넷이 '작업 선택(카메라 · 캠코더 · 파일)' 을 먼저 띄웠다 (2026-10-21 원장님 기기 시험).
    // 키보드로 고를 때만 대신 열어 준다.
    // 삼성 인터넷으로 설치한 웹앱은 어떤 방식으로도 '작업 선택' 이 먼저 뜬다 (2026-10-21 원장님 기기 시험) — 한 줄 안내
    if (/SamsungBrowser/i.test(navigator.userAgent) && matchMedia("(display-mode: standalone)").matches && $("samsung-hint")) {
        $("samsung-hint").hidden = false;
    }
    $("btn-gallery").addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("file-gallery").click(); } });
    $("file-camera").addEventListener("change", (e) => handlePhoto(e.target.files[0]));
    $("file-gallery").addEventListener("change", (e) => handlePhoto(e.target.files[0]));
    // 고르는 창이 열렸다 닫히는 것을 따라가 그사이 로딩 화면을 띄운다 (pickReturned 참고)
    ["file-camera", "file-gallery"].forEach((id) => {
        $(id).addEventListener("click", armPhotoPick);
        $(id).addEventListener("cancel", pickCancelled);
    });
    window.addEventListener("focus", () => setTimeout(pickReturned, 60));
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") setTimeout(pickReturned, 60); });

    $("btn-rephoto").addEventListener("click", () => {
        // 사진이 바뀌면 지금 띄워 둔 편집 화면은 남의 사진이다. 같이 내린다.
        // (내리지 않으면 전체화면 상태만 남아 화면이 까맣게 보인다)
        unmountSimulator();
        $("drop-zone").hidden = false;
        $("photo-preview").hidden = true;
        $("step-canvas").hidden = true;
        $("step-design").hidden = true;
        $("step-mode").hidden = true;
        state.photo = null;
        state.eyes = null;
        state.brows = null;
        state.lipInfo = null;
        state.eyeInfo = null;
        state.hairInfo = null;
        state.eyeClosed = null;
        state.bases = [];
        state.baseChoice = null;
        updateCarryUI();
    });

    $("settings-toggle").addEventListener("click", async () => {
        const open = !document.body.classList.contains("settings-open");

        // 편집으로 돌아가려는데 시뮬레이터가 내려가 있으면 다시 띄운다.
        //
        // 부위 탭(눈썹)을 누르면 '디자인부터 고르게' 하려고 시뮬레이터를
        // 내린다. 그 상태에서 편집으로 돌아가기를 누르면 화면 요소가 전부
        // 감춰진 채 빈 iframe 만 남아 까맣게 보였다.
        if (!open) {
            if (!state.photo) { toast("먼저 사진을 선택해 주세요"); return; }
            if (!state.mountedKind) await rerender();
            if (!state.mountedKind) return;      // 못 띄웠으면 설정 화면에 머문다
        }

        openSettings(open);
    });

    document.querySelectorAll(".mode-tab").forEach((tab) => {
        tab.addEventListener("click", async () => {
            // 아이라인 · 헤어라인(SMP) — 시뮬레이터를 만드는 중. 고르지는 않고 안내만 한다.
            if (tab.dataset.soon) {
                toast(tab.dataset.soon + " 시뮬레이터는 준비 중입니다 — 완성되면 업데이트로 바로 추가됩니다", 3200);
                return;
            }
            if (!hasFeature(tab.dataset.feat)) {
                toast(`${License.featureLabel(tab.dataset.feat)}는 별도 구매가 필요합니다`);
                return;
            }
            document.querySelectorAll(".mode-tab").forEach((t) => t.classList.remove("is-active"));
            tab.classList.add("is-active");
            state.mode = tab.dataset.mode;
            updateStepVisibility();
            $("opt-standard-lip").hidden = state.mode !== "lip";
            if (!state.photo) return;
            // 앞 작업이 있으면 어느 사진 위에서 이어갈지부터 고르게 한다
            if (needsBasePick()) {
                unmountSimulator();
                openSettings(true);
                $("carry-picker").scrollIntoView({ behavior: "smooth", block: "center" });
                return;
            }
            // 퀵은 고를 것 없이 바로 편집으로. 메뉴얼 눈썹만 디자인부터 고르게 한다.
            if (state.mode !== "brow" || state.editMode === "quick") {
                openSettings(false);
                await rerender();
            } else {
                unmountSimulator();
                $("step-design").scrollIntoView({ behavior: "smooth", block: "start" });
            }
        });
    });
}


/* ── 진단 ──────────────────────────────────────────────────────────────
 *
 * 어떤 기기에서는 오류 한 줄 없이 눈썹이 안 보이고 입술색도 안 올라간다.
 * 손에 없는 폰이라 여기서는 재현이 안 된다. 그러면 폰이 직접 말하게
 * 만드는 수밖에 없다.
 *
 * 모으는 것
 *   · 편집 화면(iframe) 안에서 터진 오류 — 원래는 바깥 창에 안 들린다
 *   · 그림을 못 읽은 일 — img 는 오류 없이 조용히 실패한다
 *   · 이 기기가 판을 되읽을 수 있는지 (getImageData)
 *   · 눈썹 한 벌을 실제로 구워 보고, 그 결과에 화소가 남아 있는지
 * ------------------------------------------------------------------- */

const diagLog = [];
let diagToasted = 0;

function diagAdd(line) {
    const t = new Date();
    const p = (n) => String(n).padStart(2, "0");
    diagLog.push(p(t.getHours()) + ":" + p(t.getMinutes()) + ":" + p(t.getSeconds()) + "  " + line);
    if (diagLog.length > 60) diagLog.shift();
    console.warn("[진단]", line);
    // 처음 두 번만 알린다. 그 뒤로는 진단 화면에 쌓아만 둔다.
    if (diagToasted < 2) {
        diagToasted++;
        toast("문제가 기록되었습니다 — 위쪽 '진단' 을 눌러 확인", 3400);
    }
}

/** 이 기기가 판을 되읽을 수 있는지 실제로 해본다. */
function diagReadback(size) {
    try {
        const c = document.createElement("canvas");
        c.width = c.height = size;
        const x = c.getContext("2d", { willReadFrequently: true });
        x.fillStyle = "#ff8000";
        x.fillRect(0, 0, size, size);
        const d = x.getImageData(0, 0, size, size).data;
        c.width = 0; c.height = 0;
        return (d[0] === 255 && d[1] === 128 && d[2] === 0)
            ? "정상"
            : "값이 다름 (" + d[0] + "," + d[1] + "," + d[2] + "," + d[3] + ")";
    } catch (e) {
        return "실패 — " + ((e && e.message) || e);
    }
}

/** 구워 낸 그림 한 장을 도로 풀어, 실제로 남은 화소를 센다. */
function diagCountPixels(dataUrl) {
    return new Promise((resolve) => {
        const kb = Math.round((dataUrl || "").length / 1024);
        if (!dataUrl || dataUrl.length < 128) {
            resolve("빈 문자열 (" + (dataUrl || "").length + "자)");
            return;
        }
        const im = new Image();
        im.onload = () => {
            try {
                const c = document.createElement("canvas");
                c.width = im.naturalWidth;
                c.height = im.naturalHeight;
                const x = c.getContext("2d", { willReadFrequently: true });
                x.drawImage(im, 0, 0);
                const d = x.getImageData(0, 0, c.width, c.height).data;
                let n = 0;
                for (let i = 3; i < d.length; i += 4) if (d[i] > 8) n++;
                c.width = 0; c.height = 0;
                resolve(im.naturalWidth + "×" + im.naturalHeight
                        + " · 남은 화소 " + n + " · " + kb + "KB"
                        + (n === 0 ? "  ← 비었음" : ""));
            } catch (e) {
                resolve("되읽기 실패 — " + ((e && e.message) || e));
            }
        };
        im.onerror = () => resolve("그림으로 못 읽음 · " + kb + "KB · 머리 "
                                   + String(dataUrl).slice(0, 24));
        im.src = dataUrl;
    });
}

async function runSelfTest() {
    const out = $("diag-out");
    out.textContent = "진단하는 중...";
    const L = [];
    L.push("Build " + BUILD + " · 사진 상한 " + MAX_SIZE + "px");
    L.push("기기 " + navigator.userAgent.replace(/^Mozilla\/5\.0\s*/, ""));
    L.push("메모리표시 " + (navigator.deviceMemory || "모름") + "GB · 코어 "
           + (navigator.hardwareConcurrency || "모름"));
    L.push(memReport());
    L.push("");
    L.push("캔버스 되읽기 64px  : " + diagReadback(64));
    L.push("캔버스 되읽기 1024px: " + diagReadback(1024));
    try {
        const es = engineStatus();
        L.push("얼굴 엔진      : " + (es.ready ? "준비됨" : "안 됨")
               + " · " + (es.delegate || "미정")
               + (es.error ? " · " + es.error : ""));
        const cs = camStats, cp = cs.p;
        L.push("촬영 안내      : " + (cs.tries
            ? "얼굴 찾음 " + cs.found + "/" + cs.tries + " · 마지막 '" + cs.last + "'"
              + (cp ? " (크기 " + cp.size.toFixed(2) + " · 가운데 " + (cp.cx - 0.5).toFixed(2)
                    + " · 돌림 " + cp.yaw.toFixed(2) + " · 기울기 " + cp.roll.toFixed(1) + "°)" : "")
            : "아직 카메라를 열지 않음"));
    } catch (e) { /* 없으면 그만 */ }
    L.push("");

    if (!state.photo) {
        L.push("사진이 없어 눈썹 굽기는 건너뜁니다.");
    } else {
        try {
            const browImg = await loadImage(await designSource(state.design));
            L.push("디자인 원본 : " + browImg.naturalWidth + "×" + browImg.naturalHeight);
            const cfg = buildEyebrowConfig(
                browImg,
                state.photo.naturalWidth, state.photo.naturalHeight,
                state.eyes,
                { color_hex: DEFAULT_BROW_COLOR, brows: state.brows });
            const pt = (p) => (p ? Math.round(p.x) + "," + Math.round(p.y) : "없음");
            const bpt = (p) => (p ? Math.round(p.cx) + "," + Math.round(p.cy) : "없음");   // 잰 눈썹은 cx · cy (예전엔 x · y 로 읽어 NaN)
            L.push("잰 눈 자리  : 왼 " + pt(state.eyes && state.eyes.left)
                   + " / 오 " + pt(state.eyes && state.eyes.right));
            L.push("잰 눈썹     : " + (state.brows && state.brows.single
                   ? "한쪽(" + state.brows.single + ") 폭 " + Math.round(state.brows[state.brows.single].width)
                   : state.brows
                   ? "왼 " + bpt(state.brows.left) + "(폭 " + Math.round(state.brows.left.width) + ")"
                     + " / 오 " + bpt(state.brows.right) + "(폭 " + Math.round(state.brows.right.width) + ")"
                   : "없음"));
            L.push("마지막 캔버스 : " + lastCanvasRequest.w + "×" + lastCanvasRequest.h);
            L.push("왼쪽 눈썹  : " + (await diagCountPixels(cfg.l_b64)));
            L.push("오른쪽 눈썹: " + (await diagCountPixels(cfg.r_b64)));
            L.push("놓을 자리  : 왼 " + Math.round(cfg.left_center_x) + "," + Math.round(cfg.left_center_y)
                   + " / 오 " + Math.round(cfg.right_center_x) + "," + Math.round(cfg.right_center_y));
        } catch (e) {
            L.push("눈썹 굽기 실패 — " + ((e && e.message) || e));
        }
    }

    L.push("");
    L.push(diagLog.length ? "── 기록된 문제 ──" : "기록된 문제 없음");
    diagLog.forEach((s) => L.push(s));
    out.textContent = L.join("\n");
}

/* ── 새 판 확인 · 받기 ─────────────────────────────────────────────────
 *
 * 지금까지는 새 판이 나오면 APK 를 손으로 보내야 했다. 받는 쪽도 파일을
 * 찾아 눌러야 했고, 누가 아직 옛 판을 쓰는지 알 수 없었다.
 *
 * 앱을 열 때 조용히 한 번 확인하고, 새 판이 있을 때만 알린다. 없으면
 * 아무 말도 하지 않는다 — 상담 중에 뜨는 알림만큼 방해되는 것이 없다.
 */
let pendingUpdate = null;          // 확인해 둔 새 판 정보

function verSay(text, kind) {
    const el = $("ver-state");
    el.textContent = text;
    el.classList.toggle("is-new", kind === "new");
    el.classList.toggle("is-bad", kind === "bad");
}

function verBar(percent) {
    const bar = $("ver-bar");
    if (percent === null) { bar.hidden = true; return; }
    bar.hidden = false;
    $("ver-bar-fill").style.width = Math.max(0, Math.min(100, percent)) + "%";
}

/**
 * @param quiet 조용히 확인한다 (앱을 열 때). 새 판이 없거나 실패해도 말하지 않는다.
 */
/** 아이폰 웹앱의 새 버전 확인. 서비스 워커가 받아 두고, 적용은 사람이 누를 때만. */
async function checkWebUpdate(quiet) {
    if (quiet) return;          // 앱을 열 때는 pwa.js 가 알아서 받아 둔다
    verSay("확인하는 중...");
    const r = await window.PMUSWeb.checkUpdate();
    if (r === "ready") {
        pendingUpdate = { web: true };
        $("ver-get").hidden = false;
        $("ver-get").textContent = "새 버전 적용하기";
        verSay("새 버전을 받아 두었습니다. 아래 버튼을 누르면 화면이 한 번 새로 뜨면서 적용됩니다.", "new");
    } else if (r === "latest") {
        verSay("최신 버전입니다.\n새 버전이 나오면 저절로 받아, 사진을 고르기 전 첫 화면에서 바로 적용합니다.");
    } else {
        verSay("홈 화면에 추가한 앱에서만 새 버전을 저절로 받습니다.");
    }
}

async function checkUpdate(quiet) {
    if (window.PMUSWeb && window.PMUSWeb.isWeb) return checkWebUpdate(quiet);
    // 무료판은 설치 ID 가 달라, 정식판 APK 를 받아 봐야 '업데이트' 가 아니라
    // 정식판이 따로 깔린다. 받게 두면 라이선스 화면에서 막혀 더 헷갈린다.
    if (state.lic && state.lic.free) {
        if (!quiet) verSay(state.lic.beta
            ? "테스트판은 자동 업데이트를 쓰지 않습니다."
            : "교육용 무료판은 자동 업데이트를 쓰지 않습니다.");
        return;
    }
    if (!Update.configured()) {
        if (!quiet) verSay("업데이트 주소가 아직 설정되지 않았습니다.", "bad");
        return;
    }
    if (!quiet) verSay("확인하는 중...");
    try {
        const info = await Update.check(parseInt(BUILD, 10));
        if (!info) {
            pendingUpdate = null;
            $("ver-get").hidden = true;
            if (!quiet) verSay("최신 버전입니다.");
            return;
        }
        pendingUpdate = info;
        $("ver-get").hidden = false;
        const head = "새 버전 " + info.name + " 이(가) 나왔습니다.";
        verSay(info.notes ? [head, "", info.notes].join("\n") : head, "new");
        if (quiet) toast("새 버전이 나왔습니다 — 위쪽 '버전' 에서 받으세요", 4200);
    } catch (err) {
        pendingUpdate = null;
        $("ver-get").hidden = true;
        if (!quiet) verSay("확인하지 못했습니다 — " + err.message, "bad");
        else console.warn("새 버전 확인 실패", err);
    }
}

async function getUpdate() {
    if (!pendingUpdate) return;
    if (pendingUpdate.web) {
        verSay("적용하는 중...");
        if (!window.PMUSWeb.applyUpdate()) verSay("적용할 새 버전이 없습니다. 다시 확인해 보세요.", "bad");
        return;
    }
    const btn = $("ver-get");
    btn.disabled = true;
    $("ver-check").disabled = true;
    verSay("받는 중입니다. 화면을 끄지 말아 주세요.");
    verBar(0);

    const stop = Update.onProgress((p) => verBar(p));
    try {
        const path = await Update.download(pendingUpdate);
        verBar(100);
        verSay("다 받았습니다. 설치를 시작합니다.");
        const started = await Update.install(path);
        if (!started) {
            // 이 앱에 '출처를 알 수 없는 앱 설치' 가 아직 허용되지 않았다.
            // 설정 화면은 열어 줬으니, 허용한 뒤 다시 누르면 된다.
            verSay([
                "설치 권한을 켜 주세요.",
                "",
                "방금 열린 설정에서 이 앱을 허용한 뒤,",
                "돌아와 다시 눌러 주세요.",
            ].join("\n"), "new");
        }
    } catch (err) {
        verSay("받지 못했습니다 — " + err.message, "bad");
        diagAdd("업데이트 실패: " + err.message);
    } finally {
        stop();
        verBar(null);
        btn.disabled = false;
        $("ver-check").disabled = false;
    }
}

/** 업데이트 내역 — www/changelog.json (빌드 업데이트 내역.md 에서 만든 것) 을 펼쳐 보인다.
 *  못 읽으면 칸을 통째로 감춘다. 빈 상자를 보여 줄 이유가 없다. */
let changelogDone = false;
async function renderChangelog() {
    if (changelogDone) return;
    const box = $("ver-log-box"), list = $("ver-log");
    try {
        const items = await fetch("changelog.json?v=" + BUILD, { cache: "no-cache" }).then((r) => {
            if (!r.ok) throw new Error(r.status);
            return r.json();
        });
        if (!Array.isArray(items) || !items.length) throw new Error("empty");
        list.textContent = "";
        let marked = false;
        for (const it of items) {
            const li = document.createElement("li");
            // 같은 번호가 두 줄이면(안드로이드 먼저, 웹앱 나중) 가장 최근 줄에만 표시한다
            if (!marked && String(it.build) === String(BUILD)) { li.className = "is-now"; marked = true; }
            const b = document.createElement("span"); b.className = "b"; b.textContent = it.build;
            const t = document.createElement("span"); t.className = "t"; t.textContent = String(it.at).replace(/-/g, ".");
            const x = document.createElement("span"); x.className = "x"; x.textContent = it.text;
            li.append(b, t, x);
            list.appendChild(li);
        }
        changelogDone = true;
    } catch (err) {
        box.hidden = true;
    }
}

function bindDiag() {
    bindSkins();
    $("diag-btn").addEventListener("click", () => {
        $("diag-sheet").hidden = false;
        const free = state.lic && state.lic.free;
        const webTag = window.PMUSWeb && window.PMUSWeb.isWeb ? "웹앱 · " : "";
        const staff = state.lic && state.lic.staff;
        $("ver-current").textContent = webTag + (staff ? "직원용 · " : "") + (free ? "무료 교육용 · " : "") + "Build " + BUILD;
        if (free) {
            verSay("교육용 무료판입니다. " + state.lic.hoursLeft + "시간 뒤에 끝납니다.", "new");
        }
        if (!pendingUpdate) verSay("새 버전이 있는지 확인해 보세요.");
        runSelfTest();
        renderChangelog();
    });
    $("ver-check").addEventListener("click", () => checkUpdate(false));
    $("ver-get").addEventListener("click", getUpdate);
    $("diag-run").addEventListener("click", runSelfTest);
    $("diag-close").addEventListener("click", () => { $("diag-sheet").hidden = true; });
    $("diag-copy").addEventListener("click", async () => {
        try {
            await navigator.clipboard.writeText($("diag-out").textContent);
            toast("복사했습니다");
        } catch (e) {
            toast("복사가 안 되는 기기입니다 — 화면을 캡처해 주세요", 3200);
        }
    });

    // 앱 셸 쪽에서 터진 것도 같이 모은다.
    window.addEventListener("error", (e) => {
        const t = e.target;
        if (t && t !== window && t.tagName) {
            diagAdd("파일 못 읽음: " + String(t.src || t.href || "").slice(-60));
            return;
        }
        diagAdd("앱 오류: " + e.message + " @" + (e.lineno || 0));
    }, true);
    window.addEventListener("unhandledrejection", (e) => {
        const r = e.reason;
        diagAdd("앱 미처리: " + ((r && r.message) || r));
    });
}


/* ── 작업 이어하기 (2026-11-16 현장 의견) ───────────────────────────────
 *
 * 작업하다 카톡 · 전화 · 카메라 같은 다른 앱에 다녀오면 처음 화면으로 돌아가 있다는 의견이 나왔다.
 * 폰은 뒤로 간 앱의 메모리를 거둬 가고, 돌아오면 앱을 처음부터 다시 띄운다. 막을 수는 없다.
 * 그래서 작업 내용을 기기 안(IndexedDB)에 계속 적어 두고, 다시 뜰 때 그 자리로 되돌린다.
 *
 *   photo  고른 사진 (수평 맞춘 것)                — 바뀔 때만 다시 쓴다 (수백 KB)
 *   bases  이어서 쓸 밑그림들 (눈썹 ↔ 입술)         — 바뀔 때만
 *   meta   부위 · 디자인 · 퀵/메뉴얼 · 잰 얼굴 자리 · 편집 화면의 조절값
 *
 * 편집 화면(iframe)은 조절값이 바뀔 때마다 mui:state 로 알려 주고, 여기서 2초마다 · 앱이 뒤로 갈 때 적는다.
 * 사진을 바꾸거나 [전체 초기화] 를 누르면 지운다. 시간 제한은 없다 — 언제 돌아와도 이어 간다 (2026-11-17 원장님).
 * 고객 사진은 이 기기 밖으로 나가지 않는다.
 * ------------------------------------------------------------------- */
const SESS = { db: null, ready: false, hadData: false, photoRef: null, basesSig: "", metaJson: "", sim: null };
const SESS_MAX_AGE = 2 * 60 * 60 * 1000;      // 마지막으로 손댄 지 2시간이 넘으면 되살리지 않는다
const SESS_GUARD_KEY = "pmus.restoring";
/** 되살릴 편집 화면 조절값 — 다음에 띄우는 편집 화면 한 번에만 실어 보낸다 */
let pendingRestore = null;

function sessOpen() {
    return new Promise((resolve, reject) => {
        const r = indexedDB.open("pmus-session", 1);
        r.onupgradeneeded = () => { r.result.createObjectStore("kv"); };
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
    });
}
/** 저장소를 못 쓰는 기기(개인 모드 등)에서는 조용히 넘어간다 — 이어하기만 안 될 뿐이다 */
async function sessDo(mode, fn) {
    try {
        if (!SESS.db) SESS.db = await sessOpen();
        return await new Promise((resolve, reject) => {
            const tx = SESS.db.transaction("kv", mode);
            const req = fn(tx.objectStore("kv"));
            tx.oncomplete = () => resolve(req ? req.result : undefined);
            tx.onerror = tx.onabort = () => reject(tx.error);
        });
    } catch (e) {
        return undefined;
    }
}
const sessGet = (k) => sessDo("readonly", (s) => s.get(k));
const sessPut = (k, v) => sessDo("readwrite", (s) => s.put(v, k));
const sessClear = () => sessDo("readwrite", (s) => s.clear());

/** 지금 상태를 적는다. 바뀐 것만 쓴다. */
function sessionTick() {
    if (!SESS.ready) return;
    if (!state.photo || !state.photoDataUrl) {
        if (SESS.hadData) {                       // 사진을 내렸다 (다시 찍기 · 전체 초기화) → 지운다
            SESS.hadData = false; SESS.photoRef = null; SESS.basesSig = ""; SESS.metaJson = ""; SESS.sim = null;
            sessClear();
        }
        return;
    }
    SESS.hadData = true;
    if (SESS.photoRef !== state.photoDataUrl) {
        if (SESS.photoRef) SESS.sim = null;       // 다른 사진이면 앞 사진의 조절값은 버린다
        SESS.photoRef = state.photoDataUrl;
        sessPut("photo", state.photoDataUrl);
    }
    const sig = state.bases.map((b) => b.id).join(",");
    if (sig !== SESS.basesSig) {
        SESS.basesSig = sig;
        sessPut("bases", state.bases);
    }
    const sim = (SESS.sim && SESS.sim.kind === state.mountedKind && SESS.sim.gen === mountGen)
        ? { kind: SESS.sim.kind, state: SESS.sim.state } : null;
    const meta = {
        v: 1, mode: state.mode, design: state.design, editMode: state.editMode,
        eyes: state.eyes, brows: state.brows, lipInfo: state.lipInfo, baseChoice: state.baseChoice,
        mounted: state.mountedKind, sim: sim,
    };
    let json = "";
    try { json = JSON.stringify(meta); } catch (e) { return; }
    if (json !== SESS.metaJson) {
        SESS.metaJson = json;
        meta.at = Date.now();
        sessPut("meta", meta);
    }
}

/**
 * 앱이 다시 떴을 때, 하던 작업이 남아 있으면 그 자리로 되돌린다.
 * 되살리다 앱이 또 죽으면(메모리 부족 등) 켤 때마다 죽는 꼴이 되므로,
 * 되살리는 중이라는 표시를 남겨 두고 다음에 그 표시가 있으면 지우고 새로 시작한다.
 */
async function restoreSession() {
    let crashed = false;
    try { crashed = localStorage.getItem(SESS_GUARD_KEY) === "1"; } catch (e) {}
    if (crashed) {
        try { localStorage.removeItem(SESS_GUARD_KEY); } catch (e) {}
        await sessClear();
        return false;
    }
    const meta = await sessGet("meta");
    // 시간 제한은 두지 않는다 — 언제 돌아와도 하던 작업을 이어 간다 (2026-11-17 원장님: "항시").
    // 다음 손님은 사진을 새로 넣거나 [전체 초기화] 를 누르면 앞 작업이 지워진다.
    if (!meta || meta.v !== 1) {
        if (meta) await sessClear();
        return false;
    }
    const photo = await sessGet("photo");
    if (!photo) return false;
    try { localStorage.setItem(SESS_GUARD_KEY, "1"); } catch (e) {}
    try {
        showLoading("하던 작업을 불러오는 중...");
        const img = await loadImage(photo);
        const bases = (await sessGet("bases")) || [];
        state.photo = img;
        state.photoDataUrl = photo;
        state.eyes = meta.eyes || null;
        state.brows = meta.brows || null;
        state.lipInfo = meta.lipInfo || null;
        state.bases = Array.isArray(bases) ? bases : [];
        state.baseChoice = meta.baseChoice || null;
        state.editMode = meta.editMode === "manual" ? "manual" : "quick";
        if (meta.mode && hasFeature(meta.mode)) state.mode = meta.mode;
        if (meta.design) {
            // 그사이 지운 '내 디자인' 이면 기본 디자인으로
            try { await designSource(meta.design); state.design = meta.design; } catch (e) { /* 기본 그대로 */ }
        }
        // 이미 적혀 있는 것과 같으니 다시 쓰지 않게 표시해 둔다
        SESS.photoRef = photo;
        SESS.basesSig = state.bases.map((b) => b.id).join(",");
        SESS.hadData = true;

        $("preview-img").src = photo;
        $("photo-size").textContent = `${img.naturalWidth} × ${img.naturalHeight}`;
        $("drop-zone").hidden = true;
        $("photo-preview").hidden = false;
        $("step-mode").hidden = false;
        const badge = $("detect-status");
        badge.textContent = state.eyes ? "얼굴 인식 완료" : "얼굴 미검출 — 수동 배치";
        badge.className = state.eyes ? "badge badge-ok" : "badge badge-warn";
        document.querySelectorAll(".mode-tab").forEach((t) =>
            t.classList.toggle("is-active", t.dataset.mode === state.mode));
        document.querySelectorAll(".design-card").forEach((b) =>
            b.classList.toggle("is-active", b.dataset.file === state.design));
        updateStepVisibility();

        if (meta.mounted && meta.mounted === state.mode) {
            pendingRestore = (meta.sim && meta.sim.kind === meta.mounted && meta.sim.state)
                ? { kind: meta.sim.kind, state: meta.sim.state } : null;
            openSettings(false);
            await rerender();
        }
        toast("하던 작업을 이어서 엽니다", 3200);
        // 편집 화면이 뜨고도 한동안 멀쩡하면 표시를 지운다
        setTimeout(() => { try { localStorage.removeItem(SESS_GUARD_KEY); } catch (e) {} }, 6000);
        return true;
    } catch (err) {
        console.warn("작업 이어하기 실패", err);
        try { localStorage.removeItem(SESS_GUARD_KEY); } catch (e) {}
        await sessClear();
        return false;
    } finally {
        hideLoading();
    }
}

function startSessionKeeper() {
    SESS.ready = true;
    setInterval(sessionTick, 2000);
    // 앱이 뒤로 가는 순간 한 번 더 — 그 뒤로는 언제 메모리를 거둬 갈지 모른다
    document.addEventListener("visibilitychange", () => { if (document.visibilityState !== "visible") sessionTick(); });
    window.addEventListener("pagehide", sessionTick);
}


/* ── 프로그램 설정 (2026-11-17 원장님 요청) ─────────────────────────────
 *
 * 매장마다 프로그램을 자기 것처럼 쓰게 한다: 위쪽 로고 · 화면 색(배경 + 버튼 두 가지) · 시작 방식 · 작업 이어하기 시간.
 * 전부 이 기기(localStorage "pmus.shop")에만 둔다.
 *
 * 색은 두 가지만 받고 나머지(카드 · 선 · 글자 · 눌린 버튼 …)는 거기서 계산한다 — 열몇 가지를 다 고르게 하면
 * 글자가 안 보이는 조합이 쉽게 나온다. 배경이 밝으면 글자를 어둡게, 어두우면 밝게 뒤집는다.
 * 화면에 색을 입히는 길은 둘이다:
 *   ① 이름 붙은 색(--bg · --accent …)은 그 이름에 새 값을 넣는다
 *   ② css 에 숫자로 박혀 있는 기본 색은 글자째 새 색으로 바꿔 끼운다 (shopRecolor)
 * 편집 화면(iframe)은 띄울 때 mountSimulator 가 같은 방법으로 입힌다.
 * ------------------------------------------------------------------- */
const SHOP_KEY = "pmus.shop";
const SHOP_DEFAULT_LOGO = "assets/logo.png";
/** 기본 화면(로즈골드)의 색 — css 에 박혀 있는 값들. 색을 바꿀 때 이 값들을 찾아 바꾼다. */
const SHOP_BASE = {
    bg: "#131014", bgDeep: "#0e0b0f", surface: "#1b171d", surface2: "#241f27", surface3: "#322b35",
    line: "#2f2832", line2: "#443b47", text: "#f3ece6", text2: "#ddd3cc", muted: "#a89a92", muted2: "#8b7e77",
    accent: "#c99a72", accent2: "#ebcba9", accentLine: "#6e5440", selBg: "#3a2d26", onAccent: "#241812",
};
/** 배색 12가지 — 앞의 넷은 테스트 버전의 스킨 넷(2026-11-17 원장님: 기본으로 깔고 정식판에도),
 *  나머지는 검은 바탕부터 흰 바탕까지 · 빨주노초파남보 색상을 고루. */
const SHOP_LEGACY = {
    bgDeep: "181615 171513 1c1917 191424", surface: "1e1a17", surface2: "241e19 25201b 25201c 2d241c",
    surface3: "332b24 362b20 3a3026 3a322c 3e3227 3d332a", line2: "483a2c 44372c 5a4737",
    accent2: "e6c8a6 e9cfa8", accentLine: "8c6239 7a6553", text: "fff9f2", text2: "e4dfd7 e0e0e0 c8c8c8", muted: "a89f91 a89b8c",
};
const SHOP_PRESETS = [
    { name: "미드나잇 로즈골드", bg: "#131014", accent: "#c99a72" },
    { name: "블랙 샴페인", bg: "#0e0e10", accent: "#c8a96a" },
    { name: "아이보리 골드", bg: "#f6f2ea", accent: "#b08a3e" },
    { name: "로즈 누드", bg: "#f8efed", accent: "#c0727f" },
    { name: "와인 레드", bg: "#190e11", accent: "#d9596b" },
    { name: "선셋 오렌지", bg: "#1a130e", accent: "#e58a45" },
    { name: "허니 옐로", bg: "#faf6e4", accent: "#b08c14" },
    { name: "포레스트 그린", bg: "#0e1613", accent: "#6dba8d" },
    { name: "오션 블루", bg: "#0e1520", accent: "#62a4e6" },
    { name: "딥 인디고", bg: "#111129", accent: "#8d95ee" },
    { name: "라벤더 화이트", bg: "#f4f1fa", accent: "#7a5fc7" },
    { name: "스노 화이트", bg: "#fbfbfa", accent: "#3a3a40" },
];
/** 밝은 바탕에서만 손볼 것 — 어두운 바탕을 전제로 박아 둔 흰 글자 · 흰 테두리 · 흰 견본 그림 */
const SHOP_LIGHT_CSS = `
.design-card img, .mui-qdesign img { filter: brightness(0) opacity(.55); }
.design-card.is-active img, .mui-qdesign.is-active img { filter: brightness(0) opacity(.9); }
html.mui-on .mui-chips.mui-chips > * { background: var(--surface-2) !important; color: var(--text-2) !important; border: 1px solid var(--line-2) !important; box-shadow: none !important; text-shadow: none !important; }
html.mui-on .mui-chips.mui-chips > .active, html.mui-on .mui-chips.mui-chips > .is-active { background: var(--accent) !important; color: var(--on-accent) !important; border-color: var(--accent) !important; }
.diag-btn { color: var(--text-2) !important; background: var(--surface-2) !important; border-color: var(--line-2) !important; }
.lic-sheet { background: rgba(40, 34, 28, .45) !important; }
.ctrl-row label, .acc-title, .acc-header { color: var(--text) !important; }
.ctrl-row label span { color: var(--accent-2) !important; }
`;
/** 글꼴 — 모두 무료로 쓸 수 있는 것 (SIL Open Font License). 기본 말고는 구글 폰트에서 받아 온다.
 *  인터넷이 안 되는 곳에서는 받아 둔 적이 없으면 기본 글꼴로 보인다. */
const SHOP_FONTS = [
    { key: "default", name: "기본 (프리텐다드)", family: "" },
    { key: "noto", name: "노토 산스", family: "'Noto Sans KR'", g: "Noto+Sans+KR:wght@400;500;700;800" },
    { key: "nanumgothic", name: "나눔고딕", family: "'Nanum Gothic'", g: "Nanum+Gothic:wght@400;700;800" },
    { key: "gowundodum", name: "고운돋움", family: "'Gowun Dodum'", g: "Gowun+Dodum" },
    { key: "plex", name: "IBM 플렉스 산스", family: "'IBM Plex Sans KR'", g: "IBM+Plex+Sans+KR:wght@400;500;700" },
    { key: "nanummyeongjo", name: "나눔명조", family: "'Nanum Myeongjo'", g: "Nanum+Myeongjo:wght@400;700;800" },
    { key: "gowunbatang", name: "고운바탕", family: "'Gowun Batang'", g: "Gowun+Batang:wght@400;700" },
    { key: "jua", name: "주아 (둥근)", family: "'Jua'", g: "Jua" },
];
const SHOP_SIZES = [["0.92", "작게"], ["1", "보통"], ["1.1", "크게"], ["1.2", "아주 크게"]];
let shopSet = { logo: null, theme: null, start: "quick", resume: 2, font: "default", size: 1, stamp: "tl" };
try {
    const raw = JSON.parse(localStorage.getItem(SHOP_KEY) || "{}");
    if (raw && typeof raw === "object") {
        if (typeof raw.logo === "string" && raw.logo.startsWith("data:image/")) shopSet.logo = raw.logo;
        if (raw.theme && /^#[0-9a-f]{6}$/i.test(raw.theme.bg || "") && /^#[0-9a-f]{6}$/i.test(raw.theme.accent || "")) {
            shopSet.theme = { bg: raw.theme.bg.toLowerCase(), accent: raw.theme.accent.toLowerCase() };
        }
        if (raw.start === "manual") shopSet.start = "manual";
        if ([0, 2, 12].includes(raw.resume)) shopSet.resume = raw.resume;
        if (SHOP_FONTS.some((f) => f.key === raw.font)) shopSet.font = raw.font;
        if (["tl", "tr", "bl", "br", "off"].includes(raw.stamp)) shopSet.stamp = raw.stamp;
        if (SHOP_SIZES.some((z) => parseFloat(z[0]) === raw.size)) shopSet.size = raw.size;
    }
} catch (e) { /* 저장소를 못 쓰는 창 — 기본값으로 */ }
function shopSave() {
    try { localStorage.setItem(SHOP_KEY, JSON.stringify(shopSet)); return true; } catch (e) { return false; }
}
/** 작업 이어하기를 되살리는 시간 (ms). 0 이면 끔. */
function shopResumeMs() { return shopSet.resume * 60 * 60 * 1000; }

// ── 색 계산 ──
function hexRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function rgbHex(c) { return "#" + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join(""); }
function mixHex(a, b, t) { const x = hexRgb(a), y = hexRgb(b); return rgbHex(x.map((v, i) => v + (y[i] - v) * t)); }
function lumOf(h) {
    const c = hexRgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrastOf(a, b) { const x = lumOf(a), y = lumOf(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
/** 배경 · 버튼 두 색에서 화면에 쓰는 색 한 벌을 만든다 */
function shopPalette(bg, accent) {
    const dark = lumOf(bg) < 0.4;
    const ink = dark ? "#ffffff" : "#000000";               // 배경에서 멀어지는 쪽
    const text = dark ? mixHex("#ffffff", accent, 0.08) : mixHex("#17130f", accent, 0.10);
    // 버튼 색이 배경에 묻히면 글자 · 테두리가 안 보인다 — 구분될 때까지 배경 반대쪽으로 민다
    let acc = accent;
    for (let i = 0; i < 12 && contrastOf(acc, bg) < 2.6; i++) acc = mixHex(acc, ink, 0.12);
    const onAccent = contrastOf(acc, "#1b1410") >= contrastOf(acc, "#ffffff") ? "#1b1410" : "#ffffff";
    let acc2 = mixHex(acc, ink, dark ? 0.42 : 0.30);        // 글자로 쓰는 밝은(어두운) 버튼 색
    for (let i = 0; i < 12 && contrastOf(acc2, bg) < 4.5; i++) acc2 = mixHex(acc2, ink, 0.15);
    return {
        dark: dark,
        bg: bg, bgDeep: mixHex(bg, dark ? "#000000" : "#ffffff", dark ? 0.28 : 0.45),
        surface: mixHex(bg, ink, dark ? 0.045 : 0.035), surface2: mixHex(bg, ink, dark ? 0.085 : 0.07),
        surface3: mixHex(bg, ink, dark ? 0.15 : 0.12),
        line: mixHex(bg, ink, dark ? 0.13 : 0.14), line2: mixHex(bg, ink, dark ? 0.22 : 0.24),
        text: text, text2: mixHex(text, bg, 0.14), muted: mixHex(text, bg, 0.38), muted2: mixHex(text, bg, 0.48),
        accent: acc, accent2: acc2, accentLine: mixHex(bg, acc, 0.5), selBg: mixHex(bg, acc, 0.24), onAccent: onAccent,
    };
}
function shopNowPalette() { return shopSet.theme ? shopPalette(shopSet.theme.bg, shopSet.theme.accent) : null; }
/** 이름 붙은 색에 넣을 값들 */
function shopVars(pal) {
    const a = hexRgb(pal.accent).join(", "), b = hexRgb(pal.bg).join(", ");
    return `--bg:${pal.bg};--bg-deep:${pal.bgDeep};--surface:${pal.surface};--surface-2:${pal.surface2};--surface-3:${pal.surface3};`
        + `--surface-deep:${pal.surface};--line:${pal.line};--line-2:${pal.line2};--text:${pal.text};--text-2:${pal.text2};`
        + `--muted:${pal.muted};--muted-2:${pal.muted2};--link:${pal.accent2};--accent:${pal.accent};--accent-2:${pal.accent2};`
        + `--accent-line:${pal.accentLine};--on-accent:${pal.onAccent};--sel:${pal.accent};--sel-bg:${pal.selBg};`
        + `--accent-rgb:${a};--bg-rgb:${b};`;
}
/** 글자 크기 — css 에 px 로 박혀 있어 한 번에 키울 수 없다. 글자째 찾아 배율을 곱한다. */
function shopResize(text) {
    const k = shopSet.size;
    if (!text || k === 1) return text;
    return text.replace(/font-size:\s*([\d.]+)px/g, (m, n) => "font-size: " + Math.round(parseFloat(n) * k * 10) / 10 + "px");
}
/** css · 마크업 글자 속의 기본 색을 새 색으로 바꿔 끼우고 글자 크기를 맞춘다. 바꾼 것이 없으면 그대로 돌려준다. */
function shopRecolor(text) {
    text = shopResize(text);
    const pal = shopNowPalette();
    if (!pal || !text) return text;
    const map = {};
    Object.keys(SHOP_BASE).forEach((k) => { map[SHOP_BASE[k].slice(1)] = pal[k]; });
    // 눈썹 · 입술 화면에 예전부터 박혀 있던 갈색 계열도 같은 자리의 새 색으로
    Object.keys(SHOP_LEGACY).forEach((k) => { SHOP_LEGACY[k].split(" ").forEach((h) => { map[h] = pal[k]; }); });
    const ar = hexRgb(pal.accent), br = hexRgb(pal.bg), dr = hexRgb(pal.bgDeep);
    return text
        .replace(/#([0-9a-fA-F]{6})\b/g, (m, h) => map[h.toLowerCase()] || m)
        .replace(/rgba\(\s*201\s*,\s*154\s*,\s*114\s*,/g, `rgba(${ar[0]}, ${ar[1]}, ${ar[2]},`)
        .replace(/rgba\(\s*19\s*,\s*16\s*,\s*20\s*,/g, `rgba(${br[0]}, ${br[1]}, ${br[2]},`)
        .replace(/rgba\(\s*14\s*,\s*11\s*,\s*15\s*,/g, `rgba(${dr[0]}, ${dr[1]}, ${dr[2]},`);
}
/** 편집 화면(iframe) 문서의 <head> 에 넣을 것 */
function shopFrameStyle() {
    const pal = shopNowPalette();
    return shopFontHead()
        + (pal ? `<style>html:root:root{${shopVars(pal)}}${pal.dark ? "" : SHOP_LIGHT_CSS}</style>` : "");
}
/** 글꼴 · 글자 크기를 입히는 <link> · <style> (앱 화면과 편집 화면이 같이 쓴다) */
function shopFontHead() {
    const f = SHOP_FONTS.find((x) => x.key === shopSet.font) || SHOP_FONTS[0];
    let out = "";
    if (f.g) {
        out += `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${f.g}&display=swap">`
            + `<style>html body, html button, html input, html select, html textarea { font-family: ${f.family}, "Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", system-ui, sans-serif !important; }</style>`;
    }
    // rem · em 으로 적힌 글자는 바탕 크기를 따라간다
    if (shopSet.size !== 1) out += `<style>html { font-size: ${Math.round(16 * shopSet.size * 10) / 10}px; }</style>`;
    return out;
}

let shopCssText = null;        // css/app.css 원문 (한 번만 받는다)
async function applyShopTheme() {
    document.querySelectorAll("[data-shop-font]").forEach((n) => n.remove());
    let pal = shopNowPalette();
    let tag = document.getElementById("shop-theme");
    const meta = document.querySelector('meta[name="theme-color"]');
    // 글꼴 · 글자 크기
    const fontHead = shopFontHead();
    if (fontHead) {
        const box = document.createElement("template");
        box.innerHTML = fontHead;
        Array.from(box.content.children).forEach((n) => { n.setAttribute("data-shop-font", "1"); document.head.appendChild(n); });
    }
    if (!pal && shopSet.size === 1) {
        document.querySelectorAll("#shop-theme").forEach((n) => n.remove());
        if (meta) meta.setAttribute("content", SHOP_BASE.bg);
        return;
    }
    if (shopCssText === null) {
        const link = document.querySelector('link[rel="stylesheet"][href*="css/app.css"]');
        try { shopCssText = await (await fetch(link ? link.getAttribute("href") : "css/app.css")).text(); } catch (e) { shopCssText = ""; }
    }
    // 위에서 기다리는 사이 다른 호출이 먼저 만들었을 수 있다 — 다시 찾아 하나만 둔다
    const tags = document.querySelectorAll("#shop-theme");
    tags.forEach((n, i) => { if (i > 0) n.remove(); });
    tag = tags[0] || null;
    if (!tag) { tag = document.createElement("style"); tag.id = "shop-theme"; document.head.appendChild(tag); }
    // 기다리는 사이 설정이 또 바뀌었을 수 있으니 지금 값으로 다시 본다
    const palNow = shopNowPalette();
    pal = palNow;
    if (!palNow && shopSet.size === 1) { tag.remove(); if (meta) meta.setAttribute("content", SHOP_BASE.bg); return; }
    // 박혀 있는 색을 바꾼 사본을 뒤에 한 번 더 싣고, 이름 붙은 색에는 새 값을 넣는다
    tag.textContent = shopRecolor(shopCssText)
        + (pal ? `\nhtml:root:root{${shopVars(pal)}}` + (pal.dark ? "" : SHOP_LIGHT_CSS) : "");
    if (meta) meta.setAttribute("content", pal ? pal.bg : SHOP_BASE.bg);
    // 테스트 버전의 스킨(data-skin)은 '미드나잇' 으로 돌려 둔다 — 고른 배색이 그 위에 덮인다
    if (pal && document.documentElement.hasAttribute("data-skin")) document.documentElement.setAttribute("data-skin", "midnight");
}
function applyShopLogo() {
    document.querySelectorAll(".app-logo").forEach((im) => {
        im.style.display = "";
        im.src = shopSet.logo || (SHOP_DEFAULT_LOGO + "?v=" + BUILD);
        im.classList.toggle("is-shop", !!shopSet.logo);
    });
    const pv = $("shop-logo-prev");
    if (pv) pv.src = shopSet.logo || (SHOP_DEFAULT_LOGO + "?v=" + BUILD);
}
/** 고른 그림을 로고 크기로 줄여 담는다 (투명 배경은 그대로) */
function shopReadLogo(file) {
    return new Promise((resolve, reject) => {
        if (!file || !/^image\//.test(file.type)) { reject(new Error("그림 파일을 골라 주세요")); return; }
        const url = URL.createObjectURL(file);
        const im = new Image();
        im.onload = () => {
            try {
                const k = Math.min(1, 512 / im.naturalWidth, 512 / im.naturalHeight);     // 권장: 정사각형 512px
                const c = document.createElement("canvas");
                c.width = Math.max(1, Math.round(im.naturalWidth * k));
                c.height = Math.max(1, Math.round(im.naturalHeight * k));
                const x = c.getContext("2d");
                x.imageSmoothingQuality = "high";
                x.drawImage(im, 0, 0, c.width, c.height);
                const out = c.toDataURL("image/png");
                c.width = 0; c.height = 0;
                resolve(out);
            } catch (e) { reject(new Error("이 그림은 쓸 수 없습니다")); } finally { URL.revokeObjectURL(url); }
        };
        im.onerror = () => { URL.revokeObjectURL(url); reject(new Error("그림을 읽지 못했습니다")); };
        im.src = url;
    });
}
function bindShopSettings() {
    const sheet = $("shop-sheet");
    if (!sheet) return;
    const seg = (id, cur, onPick) => {
        const box = $(id);
        if (!box) return;        // 화면(index.html)과 코드의 판이 잠깐 어긋나도 여기서 멈추지 않게
        const paint = (v) => box.querySelectorAll("button").forEach((b) => b.classList.toggle("is-on", b.dataset.v === String(v)));
        box.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { paint(b.dataset.v); onPick(b.dataset.v); }));
        paint(cur);
    };
    const paintColors = () => {
        const t = shopSet.theme || { bg: SHOP_BASE.bg, accent: SHOP_BASE.accent };
        $("shop-bg").value = t.bg;
        $("shop-accent").value = t.accent;
        $("shop-presets").querySelectorAll(".shop-preset").forEach((b) =>
            b.classList.toggle("is-on", b.dataset.bg === t.bg && b.dataset.accent === t.accent));
    };
    const setTheme = async (bg, accent) => {
        bg = bg.toLowerCase(); accent = accent.toLowerCase();
        shopSet.theme = (bg === SHOP_BASE.bg && accent === SHOP_BASE.accent) ? null : { bg: bg, accent: accent };
        shopSave();
        paintColors();
        await applyShopTheme();
    };
    const presets = $("shop-presets");
    SHOP_PRESETS.forEach((p) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "shop-preset";
        b.dataset.bg = p.bg; b.dataset.accent = p.accent;
        const sw = document.createElement("i");
        sw.style.background = `linear-gradient(90deg, ${p.bg} 0 55%, ${p.accent} 55% 100%)`;
        const nm = document.createElement("span"); nm.textContent = p.name;
        b.appendChild(sw); b.appendChild(nm);
        b.addEventListener("click", () => setTheme(p.bg, p.accent));
        presets.appendChild(b);
    });
    $("shop-bg").addEventListener("input", (e) => setTheme(e.target.value, $("shop-accent").value));
    $("shop-accent").addEventListener("input", (e) => setTheme($("shop-bg").value, e.target.value));
    $("shop-color-reset").addEventListener("click", () => setTheme(SHOP_BASE.bg, SHOP_BASE.accent));

    $("shop-logo-file").addEventListener("change", async (e) => {
        const f = e.target.files && e.target.files[0];
        e.target.value = "";
        if (!f) return;
        try {
            shopSet.logo = await shopReadLogo(f);
            if (!shopSave()) { shopSet.logo = null; toast("이 기기에 로고를 저장하지 못했습니다 (저장 공간 부족)", 3600); }
            applyShopLogo();
        } catch (err) { toast(err.message); }
    });
    $("shop-logo-reset").addEventListener("click", () => { shopSet.logo = null; shopSave(); applyShopLogo(); });

    seg("shop-start", shopSet.start, (v) => {
        shopSet.start = v === "manual" ? "manual" : "quick";
        shopSave();
        // 아직 편집에 들어가지 않았으면 바로 따라간다
        if (!state.mountedKind) { state.editMode = shopSet.start; updateStepVisibility(); }
    });
    seg("shop-stamp", shopSet.stamp, (v) => { shopSet.stamp = v; shopSave(); });
    seg("shop-size", shopSet.size, async (v) => { shopSet.size = parseFloat(v) || 1; shopSave(); paintPreview(); await applyShopTheme(); });
    const fonts = $("shop-fonts");
    const BASE_FAMILY = '"Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", system-ui, sans-serif';
    const familyOf = (f) => (f.family ? f.family + ", " : "") + BASE_FAMILY;
    /** 미리 보기 상자를 지금 고른 글꼴 · 크기로 */
    const paintPreview = () => {
        const f = SHOP_FONTS.find((x) => x.key === shopSet.font) || SHOP_FONTS[0];
        const box = $("shop-fontprev");
        if (!box) return;
        box.style.setProperty("font-family", familyOf(f), "important");
        box.style.fontSize = Math.round(14 * shopSet.size * 10) / 10 + "px";
        const size = (SHOP_SIZES.find((z) => parseFloat(z[0]) === shopSet.size) || ["", "보통"])[1];
        $("shop-fp-name").textContent = f.name + " · " + size;
    };
    const paintFonts = () => {
        fonts.querySelectorAll("button").forEach((b) => b.classList.toggle("is-on", b.dataset.v === shopSet.font));
        paintPreview();
    };
    /** 설정을 열 때 글꼴 여덟 가지를 한꺼번에 받아 둔다 — 단추마다 제 글꼴로 보이게 */
    const loadAllFonts = () => {
        if (document.getElementById("shop-font-all")) return;
        const link = document.createElement("link");
        link.id = "shop-font-all"; link.rel = "stylesheet";
        link.href = "https://fonts.googleapis.com/css2?" + SHOP_FONTS.filter((f) => f.g).map((f) => "family=" + f.g).join("&") + "&display=swap";
        document.head.appendChild(link);
    };
    SHOP_FONTS.forEach((f) => {
        const b = document.createElement("button");
        b.type = "button"; b.dataset.v = f.key; b.textContent = f.name;
        b.style.setProperty("font-family", familyOf(f), "important");      // 단추 글씨는 그 글꼴로
        b.addEventListener("click", async () => { shopSet.font = f.key; shopSave(); paintFonts(); await applyShopTheme(); });
        fonts.appendChild(b);
    });
    paintFonts();

    // 모든 설정 기본값으로 (2026-11-17 원장님 요청)
    const paintSeg = (id, v) => { const box = $(id); if (box) box.querySelectorAll("button").forEach((b) => b.classList.toggle("is-on", b.dataset.v === String(v))); };
    const resetAll = $("shop-reset-all");
    if (resetAll) resetAll.addEventListener("click", async () => {
        let ok = false;
        try { ok = await window.pmusConfirm("로고 · 화면 색 · 글꼴 · 글자 크기 · 시작 방식을 모두 처음 상태로 되돌릴까요?"); } catch (e) { ok = false; }
        if (!ok) return;
        shopSet = { logo: null, theme: null, start: "quick", resume: 2, font: "default", size: 1, stamp: "tl" };
        try { localStorage.removeItem(SHOP_KEY); } catch (e) { /* 못 지워도 화면은 되돌린다 */ }
        if (!state.mountedKind) { state.editMode = "quick"; updateStepVisibility(); }
        paintColors(); paintFonts(); paintSeg("shop-size", 1); paintSeg("shop-start", "quick"); paintSeg("shop-stamp", "tl");
        applyShopLogo();
        await applyShopTheme();
        toast("모든 설정을 기본값으로 되돌렸습니다");
    });

    // 언어 (2026-11-20) — 누르면 다시 연다 (i18n.js)
    const langBox = $("shop-lang");
    const I18N = window.PMUS_I18N;
    if (langBox && I18N) {
        I18N.langs.forEach(([code, name]) => {
            const b = document.createElement("button");
            b.type = "button"; b.dataset.v = code; b.textContent = name;
            b.lang = code;
            b.classList.toggle("is-on", code === I18N.lang);
            b.addEventListener("click", () => { if (code !== I18N.lang) I18N.set(code); });
            langBox.appendChild(b);
        });
    }

    $("shop-btn").addEventListener("click", () => { loadAllFonts(); paintColors(); paintFonts(); applyShopLogo(); sheet.hidden = false; });
    $("shop-close").addEventListener("click", () => { sheet.hidden = true; });
    sheet.addEventListener("click", (e) => { if (e.target === sheet) sheet.hidden = true; });
}

(async function init() {
    // 프로그램 설정 — 화면이 보이기 전에 매장 로고 · 색부터 입힌다
    // 여기서 오류가 나면 아래 초기화(단추 묶기 · 등록 확인)가 통째로 안 돌아 화면의 어떤 단추도
    // 먹지 않게 된다 (2026-11-17 현장: "설정을 바꾸고 다시 켰더니 설정 · 버전 단추가 안 눌린다").
    // 새 판을 받는 사이 화면(index.html)과 코드(app.js)의 판이 어긋나면 그럴 수 있어, 하나씩 감싼다.
    try { applyShopLogo(); } catch (e) { console.warn("설정: 로고", e); }
    try { await applyShopTheme(); } catch (e) { console.warn("설정: 색 · 글꼴", e); }
    try { bindShopSettings(); } catch (e) { console.warn("설정: 화면 묶기", e); }
    await buildDesignGrid();
    bindEvents();
    bindLicenseUI();
    bindDesignRegister();
    bindStandardLipOption();
    bindCamera();
    bindEditModeTabs();
    bindDiag();
    /* 고객 장부.
     *
     * 첫 방문은 사진부터, 재방문은 고객부터 시작한다. 기존 흐름은 그대로
     * 두고 1단계 맨 위에 고객 줄만 얹었다. 고객을 안 고르면 지금까지와
     * 똑같이 동작한다. */
    Crm.init({
        onStart: () => {
            // 카드에서 '이 고객으로 상담 시작' — 사진 고르는 자리로 돌려보낸다
            openSettings(false);
            $("step-photo").scrollIntoView({ block: "start" });
            toast("사진을 찍거나 앨범에서 고르세요", 2600);
        },
    });
    $("carry-go").addEventListener("click", startEditing);
    // 카카오 로그인에서 돌아왔으면 로그인 정보를 받아 서버에 체험 시작을 기록한다
    let pendingRes = null;
    if (License.takeLoginFromUrl()) {
        // 묶음 할인 키를 등록하려고 카카오에 다녀온 경우 — 체험이 아니라 그 키 등록을 이어 간다
        const pending = License.takePendingToken();
        if (pending) pendingRes = await License.activate(pending);
        else await License.syncTrial();
    }
    await refreshLicense();
    if (pendingRes) {
        if (pendingRes.ok) toast(`등록 완료 — ${pendingRes.payload.shop}`);
        else { showLicError(pendingRes.reason, pendingRes.detail); toast(pendingRes.reason, 4000); }
    }
    if (!state.lic.active) {            // 등록 전에는 무거운 초기화를 하지 않는다
        hideSplash();
        return;
    }
    try {
        showLoading("얼굴 인식 엔진을 준비하는 중...");
        await initFaceLandmarker((m) => { $("loading-text").textContent = m; });
    } catch (err) {
        toast("얼굴 인식 엔진 로드 실패 — 수동 배치로 사용 가능합니다");
        console.error(err);
    } finally {
        hideLoading();
        hideSplash();
    }

    // 다른 앱에 다녀온 사이 앱이 내려갔다 다시 뜬 것이면, 하던 작업을 그 자리로 되돌린다
    await restoreSession();
    startSessionKeeper();

    // 화면이 다 뜬 뒤에 조용히 확인한다. 새 판이 있을 때만 알린다.
    setTimeout(() => { checkUpdate(true); }, 2500);

    /* 걸려 있어야 할 리터치 알림을 다시 맞춘다.
     *
     * 안드로이드는 앱을 지웠다 깔거나, 기기를 바꾸거나, 알림 권한을 껐다
     * 켜면 예약이 날아간다. 장부에는 예정일이 남아 있는데 알림만 없는
     * 상태가 된다 — 원장님은 알림이 오는 줄 알고 기다린다.
     * 앱을 열 때마다 장부를 기준으로 다시 걸어 두면 그 틈이 없다. */
    setTimeout(() => {
        if (!hasFeature("crm")) return;
        Crm.syncReminders().catch((e) => console.warn("알림 재예약 실패", e));
    }, 3200);
})();

/**
 * 눈썹 한쪽만 찍은 사진 (2026-11-30 원장님) — 얼굴 전체가 안 보여 인식이 실패하면
 * 주변 피부보다 어두운 가로 띠를 눈썹으로 찾는다. 찾으면 state.brows 에 한쪽만 담는다.
 */
function singleBrowFallback(img) {
    try {
        const one = detectBrowByColor(img);
        if (one) { state.brows = one; state.eyes = null; }
        window.__browSource = one ? "color:" + one.single : "none";
    } catch (e) {
        console.warn("눈썹 색 인식 실패", e);
    }
}
