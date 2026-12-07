/**
 * Agento Chat Widget v2.5
 * Website: https://agentoai.app
 * CDN: https://cdn.agentoai.app/widget.js
 */
(function () {
  "use strict";

  let widgetShadow;
  const document = new Proxy(window.document, {
    get(target, property) {
      if (property === "getElementById") return (id) => widgetShadow?.getElementById(id) || target.getElementById(id);
      if (property === "querySelector") return (selector) => widgetShadow?.querySelector(selector) || target.querySelector(selector);
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  // ═══════════════════════════════════════════════════
  // ۱. تنظیمات اولیه
  // ═══════════════════════════════════════════════════
  const config = window.AgentoConfig || {};
  const API_URL = typeof config.apiUrl === "string" ? config.apiUrl.replace(/\/$/, "") : "";
  const COLOR = normalizeColor(config.color) || "#4F46E5";
  const POSITION = config.position || "bottom-right";
  const OFFSET_X = Math.max(0, Math.min(500, Number(config.offsetX ?? 24) || 0));
  const OFFSET_Y = Math.max(0, Math.min(500, Number(config.offsetY ?? 24) || 0));
  const SESSION_KEY = "agento_sess_" + window.location.host.toLowerCase();
  const SHOW_DESKTOP = config.showDesktop !== false;
  const SHOW_MOBILE = config.showMobile !== false;
  const WIDGET_TITLE = config.title || "پشتیبانی";
  let AVATAR_URL = config.avatar || null;

  if (!API_URL) {
    console.error("[Agento] آدرس اتصال هم‌دامنهٔ افزونه تنظیم نشده است.");
    return;
  }

  function widgetEndpoint(path) {
    const url = new URL(API_URL, window.location.href);
    const suffix = String(path || "").replace(/^\/+/, "");
    if (url.searchParams.has("rest_route")) {
      const route = (url.searchParams.get("rest_route") || "").replace(/\/+$/, "");
      url.searchParams.set("rest_route", `${route}/${suffix}`);
    } else {
      url.pathname = `${url.pathname.replace(/\/+$/, "")}/${suffix}`;
    }
    return url.toString();
  }

  // ═══════════════════════════════════════════════════
  // ۲. State
  // ═══════════════════════════════════════════════════
  let isOpen = false;
  let conversationId = null;
  let conversationToken = null;
  let formSubmissionToken = null;
  let lastOperatorMessageId = 0;
  let polling = false;
  let isWaitingForResponse = false;
  let config_data = null;
  let preChatForm = null;
  let formSubmissionId = null;
  let currentAbortController = null;
  let savedMessagesHTML = null;

  // ═══ تنظیمات داینامیک ═══
  let agentId = null;
  let inputPlaceholder = "هر سوالی داری بپرس...";
  let showFeedbackButtons = true;
  let enableCopyMessage = true;
  let footerText = null;
  let brandingRemoved = false;
  let suggestedMessages = [];

  // ═══ Tools ═══
  let enableEndConversationTool = false;
  let endConversationButtonName = "پایان مکالمه";
  let enableHumanHandoffTool = false;
  let handoffBeforeMessage = "ارتباط با اپراتور";
  let handoffAfterMessage = "درخواست شما برای ارتباط ارسال شد.";

  function agentoFetch(url, options) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(options.method || "GET", url, true);

      // headers
      if (options.headers) {
        Object.entries(options.headers).forEach(([k, v]) => {
          xhr.setRequestHeader(k, v);
        });
      }

      xhr.onload = function () {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve({
            ok: true,
            status: xhr.status,
            json: () => Promise.resolve(JSON.parse(xhr.responseText)),
            text: () => Promise.resolve(xhr.responseText),
          });
        } else {
          reject(new Error(`HTTP ${xhr.status}`));
        }
      };

      xhr.onerror = () => reject(new Error("Network error"));
      xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));

      if (options.signal) {
        options.signal.addEventListener("abort", () => xhr.abort());
      }

      xhr.send(options.body);
    });
  }

  // ═══════════════════════════════════════════════════
  // ۳. Helpers
  // ═══════════════════════════════════════════════════
  function getOrCreateUserId() {
    let id = localStorage.getItem("agento_user_id");
    if (!id) {
      id =
        "user_" +
        Math.random().toString(36).substring(2, 15) +
        Date.now().toString(36);
      localStorage.setItem("agento_user_id", id);
    }
    return id;
  }

  // ═══════════════════════════════════════════════════
  // ذخیره‌سازی ساده در localStorage (base64)
  // ═══════════════════════════════════════════════════
  const STORAGE_PREFIX = "agento_sess_";
  const SESSION_EXPIRE_MS = 24 * 60 * 60 * 1000;
  const MAX_MESSAGES = 30;

  function encodeB64(str) {
    try {
      return btoa(unescape(encodeURIComponent(str)));
    } catch (e) {
      return "";
    }
  }
  function decodeB64(str) {
    try {
      return decodeURIComponent(escape(atob(str)));
    } catch (e) {
      return "";
    }
  }

  function loadSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;

      const decoded = decodeB64(raw);
      if (!decoded) return null;

      const data = JSON.parse(decoded);
      if (!data || !data.startedAt) return null;

      if (Date.now() - data.startedAt > SESSION_EXPIRE_MS) {
        localStorage.removeItem(SESSION_KEY);
        return null;
      }

      return data;
    } catch (e) {
      return null;
    }
  }

  function saveSession(data) {
    try {
      if (!data.startedAt || Date.now() - data.startedAt > SESSION_EXPIRE_MS) {
        localStorage.removeItem(SESSION_KEY);
        return;
      }

      if (Array.isArray(data.messages) && data.messages.length > MAX_MESSAGES) {
        data.messages = data.messages.slice(-MAX_MESSAGES);
      }

      localStorage.setItem(
        SESSION_KEY,
        encodeB64(JSON.stringify(data))
      );
    } catch (e) { }
  }

  function updateSession(patch) {
    let data = loadSession();
    if (!data) {
      data = { startedAt: Date.now(), messages: [] };
    }
    Object.assign(data, patch);
    saveSession(data);
    return data;
  }

  function clearSession() {
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch (e) { }
  }

  function appendSessionMessage(role, text, sources, extra = {}) {
    const data = loadSession() || {
      startedAt: Date.now(),
      messages: [],
    };

    data.messages.push({
      role,
      text: typeof text === "string" ? text : "",
      sources: sources || null,
      at: Date.now(),
      ...extra,
    });

    if (data.messages.length > MAX_MESSAGES) {
      data.messages = data.messages.slice(-MAX_MESSAGES);
    }

    saveSession(data);
  }

  // ═══════════════════════════════════════════════════
  // Pre-load config برای نمایش لوگو روی FAB
  // ═══════════════════════════════════════════════════
  async function prefetchConfig() {
    try {
      const res = await agentoFetch(widgetEndpoint("config"), {
        method: "GET",
        headers: { "Content-Type": "application/json" },
      });
      const data = await res.json();
      if (data.success && data.data) {
        config_data = data.data;
        applyConfigFromApi(data.data);
        // ذخیره‌ی لوگو از API
        if (data.data.agentAvatar) {
          AVATAR_URL = data.data.agentAvatar;
        }
      }
    } catch (e) {
      // شکست در prefetch نباید init رو خراب کنه — fallback به SVG چت
      console.warn("[Agento] prefetch config failed", e);
    }
  }

  // ═══════════════════════════════════════════════════
  // ۴. آیکون‌ها
  // ═══════════════════════════════════════════════════
  const ICON_SPARKLE =
    '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M10.5 5.5c.55 4.2 2.3 5.95 6.5 6.5-4.2.55-5.95 2.3-6.5 6.5-.55-4.2-2.3-5.95-6.5-6.5 4.2-.55 5.95-2.3 6.5-6.5z"/><path d="M18.2 2.6c.22 1.7.9 2.4 2.6 2.6-1.7.22-2.4.9-2.6 2.6-.22-1.7-.9-2.4-2.6-2.6 1.7-.22 2.4-.9 2.6-2.6z"/></svg>';
  const SVG_ATTR =
    'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';
  const ICON_THUMB_UP = `<svg ${SVG_ATTR}><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg>`;
  const ICON_THUMB_DOWN = `<svg ${SVG_ATTR}><path d="M17 14V2"/><path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"/></svg>`;
  const ICON_COPY = `<svg ${SVG_ATTR}><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>`;
  const ICON_CHECK = `<svg ${SVG_ATTR}><polyline points="20 6 9 17 4 12"/></svg>`;
  const ICON_OPERATOR = `<svg ${SVG_ATTR}><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`;
  const ICON_CLOSE = `<svg ${SVG_ATTR}><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
  const ICON_ARROW = `<svg ${SVG_ATTR}><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>`;

  // ═══════════════════════════════════════════════════
  // ۵. Color Utils
  // ═══════════════════════════════════════════════════
  function normalizeColor(c) {
    if (typeof c !== "string") return null;
    let h = c.trim().replace(/^#/, "");
    if (/^[0-9a-f]{3}$/i.test(h))
      h = h
        .split("")
        .map((x) => x + x)
        .join("");
    return /^[0-9a-f]{6}$/i.test(h) ? "#" + h : null;
  }
  function hexToRgbArr(hex) {
    hex = hex.replace("#", "");
    return [0, 2, 4].map((i) => parseInt(hex.substr(i, 2), 16));
  }
  function hexToRgba(hex, alpha) {
    const [r, g, b] = hexToRgbArr(hex);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  function mixColors(a, b, t) {
    const pa = hexToRgbArr(a);
    const pb = hexToRgbArr(b);
    return (
      "#" +
      pa
        .map((v, i) =>
          Math.round(v + (pb[i] - v) * t)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")
    );
  }

  // ═══════════════════════════════════════════════════
  // ۶. تزریق CSS
  // ═══════════════════════════════════════════════════
  function injectStyles() {
    const side =
      POSITION === "bottom-left"
      ? `left: ${OFFSET_X}px; right: auto;`
      : `right: ${OFFSET_X}px; left: auto;`;
    const origin = POSITION === "bottom-left" ? "bottom left" : "bottom right";

    const cLight = mixColors(COLOR, "#ffffff", 0.32);
    const cDark = mixColors(COLOR, "#000000", 0.22);
    const cNavy = mixColors(COLOR, "#14132e", 0.65);
    const cSoft = mixColors(COLOR, "#ffffff", 0.9);
    const cLine = mixColors(COLOR, "#ffffff", 0.8);

    const cardBg = `radial-gradient(150px 170px at -8% 80%, rgba(246,160,206,0.62), rgba(246,160,206,0) 72%), radial-gradient(280px 220px at 92% 102%, ${hexToRgba(cLight, 0.38)}, ${hexToRgba(cLight, 0)} 72%), radial-gradient(260px 180px at 105% 4%, ${hexToRgba(cLine, 0.55)}, ${hexToRgba(cLine, 0)} 70%), linear-gradient(180deg, #f5f4ff 0%, #faf9ff 48%, #f7f5ff 100%)`;

    if (config.fontUrl && typeof FontFace === "function" && document.fonts) {
      const font = new FontFace("AgentoWidgetShadowSahel", `url(${JSON.stringify(config.fontUrl)})`, { style: "normal", weight: "400" });
      document.fonts.add(font);
      font.load().catch(() => {});
    }
    const style = document.createElement("style");
    style.id = "agento-widget-styles";
    style.textContent = `
      .agento-widget, .agento-widget * { box-sizing: border-box; font-family: 'AgentoWidgetShadowSahel', 'AgentoWidgetSahel', -apple-system, BlinkMacSystemFont, 'Segoe UI', Tahoma, Roboto, Arial, sans-serif; -webkit-font-smoothing: antialiased; }
      .agento-widget { direction: rtl; text-align: right; --ag-c: ${COLOR}; --ag-c-light: ${cLight}; --ag-c-dark: ${cDark}; --ag-navy: ${cNavy}; --ag-soft: ${cSoft}; --ag-line: ${cLine}; --ag-text: #25234a; --ag-muted: #4d4c73; }
      .agento-widget button { font-family: inherit; }
      .agento-history-button { align-self:center; display:flex; align-items:center; gap:7px; margin:10px auto 18px; padding:8px 14px; border:1px solid var(--ag-line); border-radius:18px; background:#f8f7ff; color:var(--ag-c); font-size:12px; cursor:pointer; }
      .agento-teaser { position:fixed; bottom:${OFFSET_Y + 72}px; ${side} z-index:2147483645; display:flex; align-items:center; gap:4px; width:min(300px,calc(100vw - 48px)); padding:6px; background:#fff; border:1px solid var(--ag-line); border-radius:14px; box-shadow:0 8px 25px #25234a24; }
      .agento-teaser[hidden] { display:none; }.agento-teaser-text { min-width:0; flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; background:none; border:0; color:var(--ag-text); text-align:right; padding:8px; font-size:13px; cursor:pointer; }.agento-teaser-close { flex:none; width:28px; height:28px; border:0; border-radius:8px; background:#f5f4fb; color:var(--ag-muted); cursor:pointer; }

      /* ═══ Searching Animation ═══ */
      .agento-searching { background: linear-gradient(135deg, ${hexToRgba(COLOR, 0.06)}, ${hexToRgba(cLight, 0.04)}); border: 1px solid ${hexToRgba(COLOR, 0.15)}; border-radius: 16px; padding: 14px 16px; margin: 4px 4px 4px 20px; animation: agento-search-pulse 2s ease-in-out infinite; }
      @keyframes agento-search-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.88; } }
      .agento-searching-header { display: flex; align-items: center; gap: 10px; font-size: 13px; font-weight: 600; color: var(--ag-c); margin-bottom: 10px; }
      .agento-searching-spinner { width: 16px; height: 16px; border: 2px solid ${hexToRgba(COLOR, 0.2)}; border-top-color: var(--ag-c); border-radius: 50%; animation: agento-spin 0.8s linear infinite; flex-shrink: 0; }
      @keyframes agento-spin { to { transform: rotate(360deg); } }
      .agento-searching-sources { display: flex; flex-direction: column; gap: 6px; }
      .agento-source-item { display: flex; align-items: center; gap: 8px; font-size: 12px; color: #6b6a8f; }
      .agento-source-dot { width: 6px; height: 6px; border-radius: 50%; background: #d1d5db; flex-shrink: 0; transition: background 0.3s ease, transform 0.3s ease; }
      .agento-source-dot.done { background: #10b981; }
      .agento-source-dot.loading { background: var(--ag-c); animation: agento-dot-pulse 1s ease-in-out infinite; }
      @keyframes agento-dot-pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.5; transform: scale(1.4); } }

      /* ═══ Floating Button ═══ */
      .agento-fab { position: fixed; bottom: ${OFFSET_Y}px; ${side} width: 60px; height: 60px; border-radius: 50%; background: linear-gradient(145deg, var(--ag-c-light) 0%, var(--ag-c) 55%, var(--ag-c-dark) 100%); color: #fff; border: none; cursor: pointer; z-index: 2147483646; box-shadow: 0 8px 26px ${hexToRgba(COLOR, 0.4)}, 0 0 0 0 ${hexToRgba(COLOR, 0.45)}; transition: transform 0.3s ease, box-shadow 0.3s ease; display: flex; align-items: center; justify-content: center; padding: 0; overflow: hidden; animation: agento-pulse 2.5s infinite; }
      .agento-fab:hover { transform: scale(1.08); }
      .agento-fab:active { transform: scale(0.95); }
      .agento-fab svg { width: 28px; height: 28px; transition: transform 0.3s ease, opacity 0.25s ease; }
      .agento-fab .agento-fab-chat { position: absolute; opacity: 1; transform: scale(1); }
      .agento-fab .agento-fab-x { position: absolute; opacity: 0; transform: rotate(-90deg) scale(0.6); }
      .agento-fab-avatar { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; border-radius: 50%; opacity: 1; transform: scale(1); transition: opacity 0.3s ease, transform 0.35s ease; }
      .agento-fab.agento-has-avatar .agento-fab-chat { opacity: 0; transform: scale(0.6) rotate(-90deg); }
      .agento-fab.agento-has-avatar:hover .agento-fab-avatar { opacity: 0; transform: scale(0.85); }
      .agento-fab.agento-has-avatar:hover .agento-fab-chat { opacity: 1; transform: scale(1) rotate(0deg); }
      .agento-fab.agento-fab-open { animation: none; }
      .agento-fab.agento-fab-open .agento-fab-avatar { opacity: 0; transform: scale(0.6) rotate(45deg); }
      .agento-fab.agento-fab-open .agento-fab-chat { opacity: 0; transform: rotate(90deg) scale(0.6); }
      .agento-fab.agento-fab-open .agento-fab-x { opacity: 1; transform: none; }
      @keyframes agento-pulse { 0%, 100% { box-shadow: 0 8px 26px ${hexToRgba(COLOR, 0.4)}, 0 0 0 0 ${hexToRgba(COLOR, 0.45)}; } 50% { box-shadow: 0 8px 26px ${hexToRgba(COLOR, 0.4)}, 0 0 0 12px ${hexToRgba(COLOR, 0)}; } }

      /* ═══ Chat Window ═══ */
      .agento-window { position: fixed; bottom: ${OFFSET_Y + 72}px; ${side} width: 380px; height: 640px; max-height: calc(100vh - ${OFFSET_Y + 96}px); z-index: 2147483647; opacity: 0; visibility: hidden; transform: translateY(20px) scale(0.96); transform-origin: ${origin}; pointer-events: none; transition: opacity 0.3s ease, transform 0.3s ease, visibility 0s linear 0.3s; }
      .agento-window.agento-window-open { opacity: 1; visibility: visible; transform: none; pointer-events: auto; transition-delay: 0s; }
      .agento-card { position: relative; width: 100%; height: 100%; display: flex; flex-direction: column; border-radius: 30px; overflow: hidden; background: ${cardBg}; box-shadow: 0 24px 70px ${hexToRgba(COLOR, 0.18)}, 0 2px 10px rgba(15, 23, 42, 0.05); }
      .agento-close { display: none; position: absolute; top: 14px; left: 14px; width: 34px; height: 34px; border-radius: 50%; border: none; background: rgba(255, 255, 255, 0.75); color: var(--ag-muted); cursor: pointer; align-items: center; justify-content: center; z-index: 6; padding: 0; box-shadow: 0 2px 8px rgba(15, 23, 42, 0.08); }
      .agento-close svg { width: 18px; height: 18px; }
      .agento-content { flex: 1; min-height: 0; display: flex; flex-direction: column; position: relative; z-index: 1; }

      /* ═══ Messages Area ═══ */
      .agento-messages { flex: 1; min-height: 0; overflow-y: auto; padding: 26px 22px 14px; display: flex; flex-direction: column; gap: 22px; scroll-behavior: smooth; }
      .agento-messages::-webkit-scrollbar { width: 5px; }
      .agento-messages::-webkit-scrollbar-thumb { background: rgba(90, 88, 150, 0.22); border-radius: 3px; }

      /* ═══ Messages ═══ */
      .agento-msg { animation: agento-msg-in 0.3s ease; }
      @keyframes agento-msg-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
      .agento-msg-user { align-self: flex-start; max-width: 86%; }
      .agento-msg-user .agento-msg-bubble { background: var(--ag-soft); color: var(--ag-text); padding: 9px 18px; border-radius: 20px; font-size: 14px; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
      .agento-msg-ai { align-self: stretch; display: flex; flex-direction: column; gap: 14px; }
      .agento-msg-avatar { align-self: flex-end; width: 28px; height: 28px; border-radius: 50%; background: var(--ag-navy); color: #fff; display: flex; align-items: center; justify-content: center; overflow: hidden; flex-shrink: 0; box-shadow: 0 3px 10px rgba(30, 27, 75, 0.18); }
      .agento-msg-avatar svg { width: 16px; height: 16px; }
      .agento-msg-avatar.agento-has-img { background: #fff; }
      .agento-msg-avatar img { width: 100%; height: 100%; object-fit: cover; }
      .agento-msg-avatar.agento-operator-avatar { background: var(--ag-c); }
      .agento-operator-label { font-size: 11px; color: var(--ag-c); font-weight: 600; padding: 0 20px 0 4px; }
      .agento-msg-body { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
      .agento-msg-text { font-size: 14px; line-height: 1.7; color: var(--ag-text); white-space: pre-wrap; overflow-wrap: anywhere; padding: 0 20px 0 4px; }
      .agento-msg-text.agento-error { background: #fee4e2; color: #b42318; border-radius: 16px; padding: 10px 16px; margin-right: 16px; }
      .agento-msg-system { align-self: center; text-align: center; font-size: 12px; color: #8686a3; padding: 6px 16px; background: rgba(255,255,255,0.6); border-radius: 20px; margin: 8px auto; max-width: 80%; }
      .agento-msg-meta { display: flex; align-items: center; direction: ltr; gap: 2px; color: var(--ag-muted); padding-left: 1px; }
      .agento-msg-time { font-size: 12px; color: var(--ag-muted); margin-right: 4px; }
      .agento-meta-sep { width: 1px; height: 16px; background: rgba(80, 78, 130, 0.28); margin: 0 6px; }
      .agento-act { width: 24px; height: 24px; border: none; background: transparent; border-radius: 8px; padding: 0; display: flex; align-items: center; justify-content: center; cursor: pointer; color: var(--ag-muted); transition: background 0.15s, color 0.15s; }
      .agento-act:hover { background: ${hexToRgba(COLOR, 0.1)}; color: var(--ag-c); }
      .agento-act.agento-active { color: var(--ag-c); }
      .agento-act.agento-active svg { fill: ${hexToRgba(COLOR, 0.18)}; }
      .agento-act svg { width: 15px; height: 15px; }

      /* ═══ Typing Indicator ═══ */
      .agento-typing { align-self: flex-end; display: flex; gap: 5px; padding: 4px 20px 0 4px; }
      .agento-typing-dot { width: 7px; height: 7px; background: var(--ag-c); border-radius: 50%; animation: agento-typing-bounce 1.4s infinite ease-in-out; }
      .agento-typing-dot:nth-child(1) { animation-delay: 0s; }
      .agento-typing-dot:nth-child(2) { animation-delay: 0.2s; }
      .agento-typing-dot:nth-child(3) { animation-delay: 0.4s; }
      @keyframes agento-typing-bounce { 0%, 60%, 100% { transform: translateY(0); opacity: 0.35; } 30% { transform: translateY(-5px); opacity: 1; } }

      /* ═══ Sources ═══ */
      .agento-sources { display: flex; flex-wrap: wrap; gap: 6px; padding-right: 20px; }
      .agento-source-chip { display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; background: rgba(255, 255, 255, 0.7); border: 1px solid var(--ag-line); border-radius: 999px; font-size: 11px; color: #6b6a8f; }
      .agento-source-chip svg { width: 11px; height: 11px; }

      /* ═══ Suggested Messages ═══ */
      .agento-suggested { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 22px 12px; }
      .agento-suggested-chip { display: inline-flex; align-items: center; padding: 7px 14px; background: rgba(255, 255, 255, 0.85); border: 1px solid var(--ag-line); border-radius: 999px; font-size: 12.5px; color: var(--ag-text); cursor: pointer; transition: all 0.15s; font-family: inherit; }
      .agento-suggested-chip:hover { background: ${hexToRgba(COLOR, 0.08)}; border-color: ${hexToRgba(COLOR, 0.35)}; }
      .agento-suggested-chip:active { transform: scale(0.97); }

      /* ═══ Footer ═══ */
      .agento-footer { display: flex; justify-content: center; align-items: center; padding: 6px 22px 6px; font-size: 11.5px; color: #a3a2c0; }
      .agento-footer a { display: inline-flex; align-items: center; gap: 5px; color: #a3a2c0; text-decoration: none; }
      .agento-footer a:hover { color: var(--ag-c); }
      .agento-footer strong { background: linear-gradient(120.84deg, #BA9BFF 0%, #0E4DEC 100%); -webkit-background-clip: text; -webkit-text-fill-color: transparent; }
      .agento-disclaimer { text-align: center; padding: 0 22px 10px; font-size: 11px; color: #8b8aa8; line-height: 1.7; white-space: pre-wrap; }

      /* ═══ Tools Bar ═══ */
      .agento-tools-bar { display: flex; gap: 8px; padding: 0 22px 10px; justify-content: flex-start; }
      .agento-tool-btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 16px; background: #fff; border: 1.5px solid var(--ag-line); border-radius: 20px; font-size: 12.5px; font-weight: 500; color: var(--ag-text); cursor: pointer; transition: all 0.2s; box-shadow: 0 2px 6px rgba(0,0,0,0.02); }
      .agento-tool-btn:hover { background: var(--ag-soft); border-color: var(--ag-c); color: var(--ag-c); }
      .agento-tool-btn svg { width: 14px; height: 14px; }

      /* ═══ Input Area ═══ */
      .agento-input-area { padding: 0 22px 20px; position: relative; z-index: 2; }
      .agento-input-wrap { flex: 1; min-height: 54px; display: flex; align-items: center; gap: 12px; padding: 6px 18px 6px 7px; border-radius: 30px; border: 1.5px solid transparent; background: linear-gradient(#fff, #fff) padding-box, linear-gradient(90deg, var(--ag-c) 0%, var(--ag-c-light) 55%, var(--ag-line) 100%) border-box; box-shadow: 0 8px 28px ${hexToRgba(COLOR, 0.16)}; transition: box-shadow 0.2s ease; }
      .agento-input-wrap:focus-within { box-shadow: 0 8px 30px ${hexToRgba(COLOR, 0.28)}; }
      .agento-input { flex: 1; min-width: 0; border: none; background: transparent; outline: none; font-size: 14px; color: var(--ag-text); resize: none; max-height: 100px; line-height: 1.6; padding: 0; margin: 0; }
      .agento-input::placeholder { color: #a3a2c0; opacity: 1; }
      .agento-send { width: 40px; height: 40px; border-radius: 50%; border: none; padding: 0; cursor: pointer; color: #fff; display: flex; align-items: center; justify-content: center; flex-shrink: 0; background: radial-gradient(circle at 30% 25%, var(--ag-c-light) 0%, var(--ag-c) 60%, var(--ag-c-dark) 100%); box-shadow: 0 6px 16px ${hexToRgba(COLOR, 0.42)}, 0 0 0 4px ${hexToRgba(COLOR, 0.12)}; transition: transform 0.15s ease, opacity 0.15s ease; }
      .agento-send:hover:not(:disabled) { transform: scale(1.06); }
      .agento-send:disabled { opacity: 0.55; cursor: not-allowed; }
      .agento-send svg { width: 20px; height: 20px; }

      /* ═══ Welcome ═══ */
      .agento-welcome { display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 40px 20px; text-align: center; flex: 1; }
      .agento-welcome-icon { width: 72px; height: 72px; border-radius: 50%; background: var(--ag-navy); color: #fff; display: flex; align-items: center; justify-content: center; margin-bottom: 18px; box-shadow: 0 10px 30px ${hexToRgba(COLOR, 0.3)}; }
      .agento-welcome-title { font-size: 17px; font-weight: 700; color: var(--ag-text); margin-bottom: 8px; }
      .agento-welcome-subtitle { font-size: 14px; color: #6b6a8f; line-height: 1.8; max-width: 280px; }

      /* ═══ PreChat / MidChat Form ═══ */
      .agento-prechat { flex: 1; min-height: 0; overflow-y: auto; padding: 30px 24px 24px; }
      .agento-prechat-title { font-size: 18px; font-weight: 700; color: var(--ag-text); margin-bottom: 8px; }
      .agento-prechat-desc { font-size: 13px; color: #6b6a8f; margin-bottom: 20px; line-height: 1.8; }
      .agento-prechat-field { margin-bottom: 16px; }
      .agento-prechat-label { display: block; font-size: 13px; font-weight: 600; color: var(--ag-text); margin-bottom: 6px; }
      .agento-prechat-label .agento-required { color: #ef4444; margin-right: 2px; }
      .agento-prechat-input, .agento-prechat-textarea { width: 100%; padding: 11px 14px; border: 1.5px solid var(--ag-line); border-radius: 16px; font-size: 14px; color: var(--ag-text); background: rgba(255, 255, 255, 0.9); outline: none; }
      .agento-prechat-input:focus, .agento-prechat-textarea:focus { border-color: var(--ag-c); box-shadow: 0 0 0 3px ${hexToRgba(COLOR, 0.12)}; }
      .agento-prechat-textarea { resize: vertical; min-height: 80px; }
      .agento-prechat-submit { width: 100%; padding: 13px; background: linear-gradient(145deg, var(--ag-c-light) 0%, var(--ag-c) 60%, var(--ag-c-dark) 100%); color: #fff; border: none; border-radius: 28px; font-size: 15px; font-weight: 700; cursor: pointer; margin-top: 8px; }
      .agento-rating { display: flex; gap: 6px; direction: ltr; justify-content: flex-end; }
      .agento-star { font-size: 26px; line-height: 1; color: #d6d5ea; cursor: pointer; user-select: none; transition: color 0.15s ease, transform 0.15s ease; }
      .agento-star:hover { transform: scale(1.15); }
      .agento-star.agento-star-on { color: #f5b301; }

      /* ═══ Product Cards ═══ */
      .agento-product-cards { display: flex; gap: 12px; overflow-x: auto; padding: 8px 4px 8px 20px; scroll-snap-type: x mandatory; -webkit-overflow-scrolling: touch; }
      .agento-product-cards::-webkit-scrollbar { height: 5px; }
      .agento-product-cards::-webkit-scrollbar-thumb { background: rgba(90, 88, 150, 0.22); border-radius: 3px; }
            .agento-product-card { flex: 0 0 180px; min-width: 180px; scroll-snap-align: start; background: #fff; border-radius: 16px; overflow: hidden; text-decoration: none; color: inherit; box-shadow: 0 4px 16px rgba(79, 70, 229, 0.06); transition: transform 0.2s ease, box-shadow 0.2s ease; border: 1px solid ${hexToRgba(COLOR, 0.08)}; display: flex; flex-direction: column; }
      .agento-product-card:hover { transform: translateY(-4px); box-shadow: 0 12px 32px ${hexToRgba(COLOR, 0.18)}; border-color: ${hexToRgba(COLOR, 0.22)}; }
      .agento-product-card:active { transform: translateY(-2px) scale(0.98); }
      .agento-product-image { position: relative; width: 100%; aspect-ratio: 1 / 1; background: linear-gradient(135deg, #f5f4ff, #eae8ff); overflow: hidden; display: flex; align-items: center; justify-content: center; }
      .agento-product-image img { width: 100%; height: 100%; object-fit: contain; padding: 14px; transition: transform 0.3s ease; }
      .agento-product-card:hover .agento-product-image img { transform: scale(1.05); }
      .agento-product-no-image { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: rgba(79, 70, 229, 0.25); }
      .agento-product-no-image svg { width: 40px; height: 40px; }
      .agento-product-badge { position: absolute; top: 8px; right: 8px; background: linear-gradient(135deg, #ef4444, #dc2626); color: #fff; font-size: 10px; font-weight: 700; padding: 4px 9px; border-radius: 8px; box-shadow: 0 2px 6px rgba(239, 68, 68, 0.4); }
      .agento-product-stock-out { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.55); color: #fff; font-size: 13px; font-weight: 700; display: flex; align-items: center; justify-content: center; }
      .agento-product-info { padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 6px; flex: 1; }
      .agento-product-title { font-size: 12.5px; font-weight: 700; color: var(--ag-text); line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; min-height: 38px; }
      .agento-product-subtitle { font-size: 10.5px; color: #9ca3af; line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; min-height: 30px; }
      .agento-product-price { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: auto; padding-top: 4px; }
      .agento-price-old { font-size: 10.5px; color: #9ca3af; text-decoration: line-through; }
      .agento-price-new { font-size: 13px; font-weight: 800; color: var(--ag-c); }
      .agento-price-new.discounted { color: #dc2626; }
      .agento-price-new.free { color: #10b981; }

      /* ═══ Mobile ═══ */
      @media (max-width: 480px) {
        .agento-window { position: fixed; top: 0; right: 0; bottom: 0; left: 0; width: 100%; height: 100%; height: 100dvh; max-height: 100dvh; transform: none; transform-origin: center; border-radius: 0; }
        .agento-window.agento-window-open { transform: none; }
        .agento-card { border-radius: 0; height: 100%; }
        .agento-close { display: flex; }
        .agento-messages { padding-top: 60px; }
        .agento-prechat { padding-top: 64px; }
        .agento-input-area { padding-bottom: calc(16px + env(safe-area-inset-bottom, 0px)); }
        .agento-fab { bottom: ${OFFSET_Y}px; width: 56px; height: 56px; }
        .agento-fab svg { width: 24px; height: 24px; }
        .agento-fab.agento-fab-open { opacity: 0; pointer-events: none; }
      }
      @media (max-width: 767px) { #agento-widget-root { display: ${SHOW_MOBILE ? "block" : "none"} !important; } }
      @media (min-width: 768px) { #agento-widget-root { display: ${SHOW_DESKTOP ? "block" : "none"} !important; } }
    `;
    const host = document.createElement("div");
    host.style.setProperty("all", "initial", "important");
    document.body.appendChild(host);
    widgetShadow = host.attachShadow({ mode: "open" });
    widgetShadow.appendChild(style);
  }

  // ═══════════════════════════════════════════════════
  // ۷. ساخت HTML
  // ═══════════════════════════════════════════════════
  function buildWidget() {
    const root = document.createElement("div");
    root.className = "agento-widget";
    root.id = "agento-widget-root";

    // ─── دکمه شناور ───
    const fabBtn = document.createElement("button");
    fabBtn.className = "agento-fab";
    fabBtn.id = "agento-fab";
    fabBtn.type = "button";
    fabBtn.setAttribute("aria-label", "باز کردن چت");
    fabBtn.title = WIDGET_TITLE;

    const avatarContent = AVATAR_URL
      ? `<img class="agento-fab-avatar" src="${escapeHtml(AVATAR_URL)}" alt="" />`
      : "";

    fabBtn.innerHTML = `
  ${avatarContent}
  <svg class="agento-fab-chat" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
    <circle cx="8" cy="10" r="1" fill="currentColor"></circle>
    <circle cx="12" cy="10" r="1" fill="currentColor"></circle>
    <circle cx="16" cy="10" r="1" fill="currentColor"></circle>
  </svg>
  <svg class="agento-fab-x" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
    <line x1="18" y1="6" x2="6" y2="18"></line>
    <line x1="6" y1="6" x2="18" y2="18"></line>
  </svg>
`;

    // ─── پنجره چت ───
    const win = document.createElement("div");
    win.className = "agento-window";
    win.id = "agento-window";
    win.setAttribute("role", "dialog");
    win.setAttribute("aria-label", WIDGET_TITLE);
    win.innerHTML = `
      <div class="agento-card">
        <button class="agento-close" id="agento-close" type="button" aria-label="بستن">
          ${ICON_CLOSE}
        </button>
        <div class="agento-content" id="agento-content"></div>
        <div class="agento-suggested" id="agento-suggested" style="display: none;"></div>
        <div class="agento-disclaimer" id="agento-disclaimer" style="display: none;"></div>
        <div class="agento-footer" id="agento-footer">
          <a href="https://www.agentoai.app" target="_blank" rel="noopener noreferrer nofollow">
            <svg width="22" height="22" viewBox="0 0 22 22" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M9.20117 0C12.7113 1.05568e-05 15.5603 2.77547 15.5996 6.21387V3.14355C19.1342 3.14355 21.9999 5.95725 22 9.42871C22 12.887 19.1565 15.6924 15.6406 15.7139H19.1992C19.1992 19.1854 16.3335 22 12.7988 22C9.28834 22 6.43914 19.224 6.40039 15.7852V18.8584C2.86583 18.8584 9.81316e-05 16.0437 0 12.5723C0 9.1007 2.86577 6.28613 6.40039 6.28613V15.7139H12.5986L15.5986 18.2676V15.7139H15.5996V6.28613H2.80078C2.80078 2.81457 5.66655 0 9.20117 0Z" fill="url(#paint0_linear)"/>
              <defs>
                <linearGradient id="paint0_linear" x1="0" y1="0" x2="25.9015" y2="15.466" gradientUnits="userSpaceOnUse">
                  <stop stop-color="#BA9BFF"/>
                  <stop offset="1" stop-color="#0E4DEC"/>
                </linearGradient>
              </defs>
            </svg>
            <span>مبتنی بر <strong>ایجنتو</strong></span>
          </a>
        </div>
        <div class="agento-tools-bar" id="agento-tools-bar" style="display: none;">
          <button class="agento-tool-btn" id="agento-end-btn" type="button"></button>
          <button class="agento-tool-btn" id="agento-handoff-btn" type="button"></button>
        </div>
        <div class="agento-input-area" id="agento-input-area" style="display: none;">
          <div class="agento-input-wrap">
            <textarea class="agento-input" id="agento-input" placeholder="هر سوالی داری بپرس..." rows="1" maxlength="2000"></textarea>
            <button class="agento-send" id="agento-send" type="button" aria-label="ارسال">${ICON_ARROW}</button>
          </div>
        </div>
      </div>
    `;

    root.appendChild(fabBtn);
    const teaser = document.createElement("div");
    teaser.className = "agento-teaser";
    const teaserText = document.createElement("button");
    teaserText.type = "button";
    teaserText.className = "agento-teaser-text";
    const mobile = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    teaserText.textContent = ((mobile && config_data && config_data.useMobileWelcomeMessage && config_data.welcomeMessageMobile) || (config_data && config_data.welcomeMessage) || "سلام! چطور می‌تونم کمکت کنم؟").replace(/\s+/g, " ").trim();
    const teaserClose = document.createElement("button");
    teaserClose.type = "button";
    teaserClose.className = "agento-teaser-close";
    teaserClose.setAttribute("aria-label", "بستن پیام خوش‌آمدگویی");
    teaserClose.textContent = "×";
    teaserText.addEventListener("click", () => { teaser.hidden = true; openWidget(); });
    teaserClose.addEventListener("click", () => { teaser.hidden = true; });
    teaser.append(teaserText, teaserClose);
    fabBtn.addEventListener("click", () => { teaser.hidden = true; });
    root.appendChild(teaser);
    root.appendChild(win);
    widgetShadow.appendChild(root);
  }

  // ═══════════════════════════════════════════════════
  // ۸. Element References
  // ═══════════════════════════════════════════════════
  let fab, windowEl, content, inputEl, sendBtn;
  let suggestedEl, disclaimerEl, footerEl, toolsBarEl, endBtnEl, handoffBtnEl;

  function initRefs() {
    fab = document.getElementById("agento-fab");
    windowEl = document.getElementById("agento-window");
    content = document.getElementById("agento-content");
    inputEl = document.getElementById("agento-input");
    sendBtn = document.getElementById("agento-send");
    suggestedEl = document.getElementById("agento-suggested");
    disclaimerEl = document.getElementById("agento-disclaimer");
    footerEl = document.getElementById("agento-footer");
    toolsBarEl = document.getElementById("agento-tools-bar");
    endBtnEl = document.getElementById("agento-end-btn");
    handoffBtnEl = document.getElementById("agento-handoff-btn");
  }

  async function restoreMessagesFromSession(messages) {
    if (!messages || messages.length === 0) return;
    renderMessages();

    for (const m of messages) {
      if (!m || !m.role) continue;
      if (m.role === "user") {
        addMessage("user", m.text || "");
      } else if (m.role === "ai") {
        if (Array.isArray(m.blocks) && m.blocks.length) await renderBlocks(m.blocks, m.messageId, true, m.at);
        else addMessage("ai", m.text || "", m.sources || null, { messageId: m.messageId, at: m.at });
      } else if (m.role === "operator") {
        addMessage("operator", m.text || "", null, { messageId: m.messageId, at: m.at });
      } else if (m.role === "system") {
        addMessage("system", m.text || "");
      }
    }
  }

  // ═══════════════════════════════════════════════════
  // ۹. UI Actions
  // ═══════════════════════════════════════════════════
  function renderInitialState(session) {
    if (!(session && session.formDone) && config_data && config_data.requiresForm && config_data.preChatForm) {
      preChatForm = config_data.preChatForm;
      const fields = preChatForm.fields || preChatForm.Fields || [];
      if (!fields.length) {
        renderError("فرم پیش‌گفتگو فیلدی برای نمایش ندارد.");
        return;
      }

      preChatForm.fields = fields;
      const inputArea = document.getElementById("agento-input-area");
      if (inputArea) inputArea.style.display = "none";
      if (suggestedEl) suggestedEl.style.display = "none";
      renderPreChatForm(preChatForm, false);
      return;
    }

    const isMobile = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    let welcome = config_data && config_data.welcomeMessage;
    if (isMobile && config_data && config_data.useMobileWelcomeMessage && config_data.welcomeMessageMobile)
      welcome = config_data.welcomeMessageMobile;

    if (welcome) {
      renderMessages();
      addMessage("ai", welcome, null, { meta: false });
    } else {
      renderWelcome(config_data && config_data.agentName, null);
    }

    showInputArea();
    renderSuggestedMessages();
  }

  function openWidget() {
    if (isOpen) return;
    isOpen = true;
    void pollOperatorMessages();
    windowEl.classList.add("agento-window-open");
    fab.classList.add("agento-fab-open");
    fab.setAttribute("aria-label", "بستن چت");

    updateMobileViewportHeight();

    const session = loadSession();
    if (session && session.pendingForm) {
      preChatForm = session.pendingForm;
      const inputArea = document.getElementById("agento-input-area");
      if (inputArea) inputArea.style.display = "none";
      if (suggestedEl) suggestedEl.style.display = "none";
      renderPreChatForm(preChatForm, true);
      return;
    }
    if (!(session && session.formDone) && config_data && config_data.requiresForm && config_data.preChatForm) {
      renderInitialState(session);
      return;
    }
    if (session && session.messages && session.messages.length > 0) {
      renderMessages();
      const historyButton = document.createElement("button");
      historyButton.type = "button";
      historyButton.className = "agento-history-button";
      historyButton.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/></svg> مشاهده پیام‌های قبلی';
      historyButton.addEventListener("click", () => { void restoreMessagesFromSession((loadSession() || {}).messages); });
      document.getElementById("agento-messages-list").appendChild(historyButton);
      showInputArea();
      renderSuggestedMessages();
      if (inputEl) setTimeout(() => inputEl.focus(), 150);
      return;
    }

    if (preChatForm && !(session && session.formDone)) return;
    renderInitialState(session);
  }

  function closeWidget() {
    if (!isOpen) return;
    isOpen = false;
    if (currentAbortController) {
      currentAbortController.abort();
      currentAbortController = null;
    }
    windowEl.classList.remove("agento-window-open");
    fab.classList.remove("agento-fab-open");
    fab.setAttribute("aria-label", "باز کردن چت");

    if (window.innerWidth <= 480) {
      windowEl.style.height = "";
      windowEl.style.top = "";
      windowEl.style.bottom = "";
    }
  }

  function toggleWidget() {
    if (isOpen) closeWidget();
    else openWidget();
  }

  // ═══════════════════════════════════════════════════
  // ۱۰. Render Helpers
  // ═══════════════════════════════════════════════════
  function aiAvatarHtml() {
    if (AVATAR_URL)
      return `<div class="agento-msg-avatar agento-has-img"><img src="${escapeHtml(AVATAR_URL)}" alt=""></div>`;
    return `<div class="agento-msg-avatar">${ICON_SPARKLE}</div>`;
  }

  function operatorAvatarHtml() {
    return `<div class="agento-msg-avatar agento-operator-avatar">${ICON_OPERATOR}</div>`;
  }

  function metaHtml(at) {
    const buttons = [];
    if (showFeedbackButtons) {
      buttons.push(
        `<button type="button" class="agento-act" data-act="like" aria-label="پاسخ خوب بود">${ICON_THUMB_UP}</button>`,
      );
      buttons.push(
        `<button type="button" class="agento-act" data-act="dislike" aria-label="پاسخ خوب نبود">${ICON_THUMB_DOWN}</button>`,
      );
    }
    if (enableCopyMessage)
      buttons.push(
        `<button type="button" class="agento-act" data-act="copy" aria-label="کپی">${ICON_COPY}</button>`,
      );
    return `<div class="agento-msg-meta"><span class="agento-msg-time">${formatTime(at ? new Date(at) : new Date())}</span>${buttons.length ? '<span class="agento-meta-sep"></span>' : ''}${buttons.join("")}</div>`;
  }

  function sourcesHtmlFor(sources) {
    if (!sources || sources.length === 0) return "";
    const unique = Array.from(new Map(sources.filter((s) => !/^محصولات ووکامرس\s*[-–]/.test(s.knowledgeBaseName || "")).map((s) => [s.knowledgeBaseName || s.documentTitle || "منبع", s])).values());
    if (!unique.length) return "";
    return `<div class="agento-sources">${unique
      .map(
        (s) => `
      <span class="agento-source-chip">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path></svg>
        ${escapeHtml(s.knowledgeBaseName || s.documentTitle || "منبع")}
      </span>`,
      )
      .join("")}</div>`;
  }

  function renderSearchingAnimation() {
    const div = document.createElement("div");
    div.className = "agento-searching";
    div.innerHTML = `
      <div class="agento-searching-header"><div class="agento-searching-spinner"></div><span>در حال جستجو در منابع...</span></div>
      <div class="agento-searching-sources">
        <div class="agento-source-item"><span class="agento-source-dot done"></span><span>پایگاه دانش شما</span></div>
        <div class="agento-source-item"><span class="agento-source-dot loading"></span><span>دیجی‌کالا</span></div>
        <div class="agento-source-item"><span class="agento-source-dot pending"></span><span>ترب</span></div>
      </div>`;
    return div;
  }

  function renderProductCards(products) {
    const div = document.createElement("div");
    div.className = "agento-product-cards";
    div.innerHTML = products
      .map(
        (p) => `
      <a class="agento-product-card" href="${escapeHtml(p.productUrl || "#")}" target="_blank" rel="noopener noreferrer">
        <div class="agento-product-image">
          ${p.imageUrl ? `<img src="${escapeHtml(p.imageUrl)}" alt="${escapeHtml(p.title)}" loading="lazy">` : `<div class="agento-product-no-image">${ICON_SPARKLE}</div>`}
          ${p.badge ? `<span class="agento-product-badge">${escapeHtml(p.badge)}</span>` : ""}
          ${p.stock === "ناموجود" ? `<span class="agento-product-stock-out">ناموجود</span>` : ""}
        </div>
        <div class="agento-product-info">
          <div class="agento-product-title">${escapeHtml(p.title)}</div>
          ${p.subtitle ? `<div class="agento-product-subtitle">${escapeHtml(p.subtitle)}</div>` : ""}
          <div class="agento-product-price">
            ${p.discountedPrice && p.price && p.discountedPrice < p.price
            ? `<span class="agento-price-old">${formatPrice(p.price)}</span><span class="agento-price-new discounted">${formatPrice(p.discountedPrice)}</span>`
            : p.price
              ? `<span class="agento-price-new">${formatPrice(p.price)}</span>`
              : `<span class="agento-price-new free">رایگان</span>`
          }
          </div>
        </div>
      </a>`,
      )
      .join("");
    return div;
  }

  function formatPrice(value) {
    if (value === null || value === undefined || value === 0) return "رایگان";
    const num = Number(value);
    if (isNaN(num)) return "";
    return toFa(num.toLocaleString("en-US")) + " تومان";
  }

  async function renderBlocks(blocks, messageId, instant = false, at = null) {
    const list = document.getElementById("agento-messages-list");
    if (!list) return;
    const welcome = list.querySelector(".agento-welcome");
    if (welcome) welcome.remove();

    const msgEl = document.createElement("div");
    msgEl.className = "agento-msg agento-msg-ai";
    msgEl.innerHTML = `${aiAvatarHtml()}<div class="agento-msg-body" data-message-id="${messageId || ""}"></div>`;
    list.appendChild(msgEl);
    scrollToBottom();

    const bodyEl = msgEl.querySelector(".agento-msg-body");

    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];
      if (block.type === "text") {
        const textEl = document.createElement("div");
        textEl.className = "agento-msg-text";
        textEl.dir = "auto";
        bodyEl.appendChild(textEl);
        const displayText = hideOrderMarker(block.content || "");
        if (instant) textEl.textContent = displayText;
        else await typeWriter(textEl, displayText);
        scrollToBottom();
      } else if (
        block.type === "products" &&
        block.items &&
        block.items.length > 0
      ) {
        const loadingEl = renderSearchingAnimation();
        bodyEl.appendChild(loadingEl);
        scrollToBottom();
        if (!instant) await sleep(1200);
        loadingEl.querySelectorAll(".agento-source-dot").forEach((dot) => {
          dot.classList.remove("loading", "pending");
          dot.classList.add("done");
        });
        if (!instant) await sleep(400);
        loadingEl.remove();
        const cardsEl = renderProductCards(block.items);
        bodyEl.appendChild(cardsEl);
        scrollToBottom();
      }
    }

    {
      bodyEl.insertAdjacentHTML("beforeend", metaHtml(at));
      scrollToBottom();
    }
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function renderWelcome(agentName, welcomeMessage) {
    content.innerHTML = `
      <div class="agento-messages" id="agento-messages-list">
        <div class="agento-welcome">
          <div class="agento-welcome-icon">${ICON_SPARKLE}</div>
          <div class="agento-welcome-title">${escapeHtml(agentName || "پشتیبانی")}</div>
          <div class="agento-welcome-subtitle">${escapeHtml(welcomeMessage || "سلام! چطور می‌تونم کمکت کنم؟")}</div>
        </div>
      </div>`;
  }

  function renderMessages() {
    content.innerHTML = `<div class="agento-messages" id="agento-messages-list"></div>`;
  }

  function hideOrderMarker(text) {
    return text.replace(/\[ORDER_LOOKUP\s*:[^\]]*\]/gi, "نتیجهٔ پیگیری سفارش دریافت نشد.");
  }

  function addMessage(role, text, sources, opts) {
    const list = document.getElementById("agento-messages-list");
    if (!list) return;
    const welcome = list.querySelector(".agento-welcome");
    if (welcome) welcome.remove();

    const msgEl = document.createElement("div");

    if (role === "system") {
      msgEl.className = "agento-msg agento-msg-system";
      msgEl.innerHTML = `<div dir="auto">${escapeHtml(text)}</div>`;
      list.appendChild(msgEl);
      scrollToBottom();
      return;
    }

    msgEl.className = `agento-msg agento-msg-${role === "operator" ? "ai" : role}`;

    if (role === "user") {
      msgEl.innerHTML = `<div class="agento-msg-bubble" dir="auto">${escapeHtml(text)}</div>`;
    } else if (role === "operator") {
      msgEl.innerHTML = `${aiAvatarHtml()}<div class="agento-msg-body" data-message-id="${opts && opts.messageId ? opts.messageId : ""}"><div class="agento-msg-text" dir="auto">${escapeHtml(text)}</div>${metaHtml(opts && opts.at)}</div>`;
    } else {
      const showMeta = !(opts && opts.meta === false);
      const messageId = opts && opts.messageId ? opts.messageId : "";
      msgEl.innerHTML = `${aiAvatarHtml()}<div class="agento-msg-body" data-message-id="${messageId}"><div class="agento-msg-text" dir="auto">${escapeHtml(hideOrderMarker(text.replace(/\[PRODUCTS\]/g, "")))}</div>${sourcesHtmlFor(sources)}${showMeta ? metaHtml(opts && opts.at) : ""}</div>`;
    }
    list.appendChild(msgEl);
    scrollToBottom();
  }

  function addTypingIndicator() {
    const list = document.getElementById("agento-messages-list");
    if (!list) return;
    const typingEl = document.createElement("div");
    typingEl.className = "agento-msg agento-msg-ai";
    typingEl.id = "agento-typing";
    typingEl.innerHTML = `${aiAvatarHtml()}<div class="agento-typing"><div class="agento-typing-dot"></div><div class="agento-typing-dot"></div><div class="agento-typing-dot"></div></div>`;
    list.appendChild(typingEl);
    scrollToBottom();
  }

  function removeTypingIndicator() {
    const typing = document.getElementById("agento-typing");
    if (typing) typing.remove();
  }

  async function addMessageWithTyping(text, sources, messageId) {
    const list = document.getElementById("agento-messages-list");
    if (!list) return;
    const welcome = list.querySelector(".agento-welcome");
    if (welcome) welcome.remove();

    const msgEl = document.createElement("div");
    msgEl.className = "agento-msg agento-msg-ai";
    msgEl.innerHTML = `${aiAvatarHtml()}<div class="agento-msg-body" data-message-id="${messageId || ""}"><div class="agento-msg-text" dir="auto"></div></div>`;
    list.appendChild(msgEl);
    scrollToBottom();

    const body = msgEl.querySelector(".agento-msg-body");
    const textEl = msgEl.querySelector(".agento-msg-text");
    await typeWriter(textEl, text);
    body.insertAdjacentHTML("beforeend", sourcesHtmlFor(sources) + metaHtml());
    scrollToBottom();
  }

  function typeWriter(element, text, speed = 20) {
    return new Promise((resolve) => {
      let i = 0;
      element.textContent = "";
      const timer = setInterval(() => {
        if (i < text.length) {
          element.textContent += text.charAt(i);
          i++;
          scrollToBottom();
        } else {
          clearInterval(timer);
          resolve();
        }
      }, speed);
    });
  }

  function scrollToBottom() {
    const messagesEl = document.querySelector(".agento-messages");
    if (messagesEl) messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function toFa(str) {
    return String(str).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[d]);
  }

  function formatTime(date) {
    return toFa(
      `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`,
    );
  }

  function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text || "";
    return div.innerHTML.replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext)
      return navigator.clipboard.writeText(text);
    return new Promise((resolve, reject) => {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.cssText = "position:fixed;opacity:0;top:0;left:0;";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
        resolve();
      } catch (e) {
        reject(e);
      }
    });
  }

  function handleContentClick(e) {
    const star = e.target.closest(".agento-star");
    if (star) {
      const n = Number(star.getAttribute("data-value"));
      star.parentElement.querySelectorAll(".agento-star").forEach((s) => {
        const v = Number(s.getAttribute("data-value"));
        s.classList.toggle("agento-star-on", v <= n);
        s.classList.toggle("active", v === n);
      });
      return;
    }

    const suggestedChip = e.target.closest(".agento-suggested-chip");
    if (suggestedChip) {
      const text = suggestedChip.getAttribute("data-text") || "";
      if (text) {
        inputEl.value = text;
        autoResizeInput();
        hideSuggestedMessages();
        sendMessage();
      }
      return;
    }

    const btn = e.target.closest(".agento-act");
    if (!btn) return;
    const act = btn.getAttribute("data-act");
    const meta = btn.parentElement;

    if (act === "copy") {
      const msg = btn.closest(".agento-msg-ai");
      const textEl = msg && msg.querySelector(".agento-msg-text");
      if (!textEl) return;
      copyText(textEl.textContent)
        .then(() => {
          const original = btn.innerHTML;
          btn.innerHTML = ICON_CHECK;
          setTimeout(() => {
            btn.innerHTML = original;
          }, 1500);
        })
        .catch(() => { });
      return;
    }

    const wasActive = btn.classList.contains("agento-active");
    meta
      .querySelectorAll('[data-act="like"], [data-act="dislike"]')
      .forEach((b) => b.classList.remove("agento-active"));
    if (!wasActive) {
      btn.classList.add("agento-active");
      const bodyEl = btn.closest(".agento-msg-body");
      const messageId = bodyEl ? bodyEl.getAttribute("data-message-id") : null;
      if (messageId) sendFeedback(messageId, act === "like", null);
    }
  }

  async function sendFeedback(messageId, isApproved, feedback) {
    try {
      const endpoint = isApproved ? "approve" : "reject";
      const body = isApproved ? {} : { feedback: feedback || null };
      await agentoFetch(widgetEndpoint(`message/${messageId}/${endpoint}`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (e) {
      console.warn("[Agento] feedback error", e);
    }
  }

  // ═══════════════════════════════════════════════════
  // ۱۱. Suggested Messages
  // ═══════════════════════════════════════════════════
  function renderSuggestedMessages() {
    if (!suggestedEl) return;
    if (!suggestedMessages || suggestedMessages.length === 0) {
      suggestedEl.style.display = "none";
      suggestedEl.innerHTML = "";
      return;
    }
    suggestedEl.innerHTML = suggestedMessages
      .map(
        (m) =>
          `<button type="button" class="agento-suggested-chip" data-text="${escapeHtml(m.text)}">${escapeHtml(m.text)}</button>`,
      )
      .join("");
    suggestedEl.style.display = "flex";
  }

  function hideSuggestedMessages() {
    if (suggestedEl) suggestedEl.style.display = "none";
  }

  // ═══════════════════════════════════════════════════
  // ۱۲. Apply Config
  // ═══════════════════════════════════════════════════
  function applyConfigFromApi(data) {
    if (data.agentId) agentId = data.agentId;

    const finalColor = normalizeColor(data.agentColor) || COLOR;

    const cLight = mixColors(finalColor, "#ffffff", 0.32);
    const cDark = mixColors(finalColor, "#000000", 0.22);
    const cNavy = mixColors(finalColor, "#14132e", 0.65);
    const cSoft = mixColors(finalColor, "#ffffff", 0.9);
    const cLine = mixColors(finalColor, "#ffffff", 0.8);

    const root = document.getElementById("agento-widget-root");
    if (root) {
      root.style.setProperty("--ag-c", finalColor);
      root.style.setProperty("--ag-c-light", cLight);
      root.style.setProperty("--ag-c-dark", cDark);
      root.style.setProperty("--ag-navy", cNavy);
      root.style.setProperty("--ag-soft", cSoft);
      root.style.setProperty("--ag-line", cLine);
    }

    if (data.inputPlaceholder) {
      inputPlaceholder = data.inputPlaceholder;
      if (inputEl) inputEl.placeholder = inputPlaceholder;
    }
    if (typeof data.showFeedbackButtons === "boolean")
      showFeedbackButtons = data.showFeedbackButtons;
    if (typeof data.enableCopyMessage === "boolean")
      enableCopyMessage = data.enableCopyMessage;

    if (data.footerText) {
      footerText = data.footerText;
      if (disclaimerEl) {
        disclaimerEl.textContent = footerText;
        disclaimerEl.style.display = "block";
      }
    }

    if (typeof data.brandingRemoved === "boolean")
      brandingRemoved = data.brandingRemoved;
    if (footerEl) footerEl.style.display = brandingRemoved ? "none" : "flex";
    if (Array.isArray(data.suggestedMessages))
      suggestedMessages = data.suggestedMessages;

    if (typeof data.enableEndConversationTool === "boolean")
      enableEndConversationTool = data.enableEndConversationTool;
    if (data.endConversationButtonName)
      endConversationButtonName = data.endConversationButtonName;
    if (typeof data.enableHumanHandoffTool === "boolean")
      enableHumanHandoffTool = data.enableHumanHandoffTool;
    if (data.handoffBeforeMessage)
      handoffBeforeMessage = data.handoffBeforeMessage;
    if (data.handoffAfterMessage)
      handoffAfterMessage = data.handoffAfterMessage;

    renderTools();
  }

  // ═══════════════════════════════════════════════════
  // ۱۳. Tools UI
  // ═══════════════════════════════════════════════════
  function renderTools() {
    if (!toolsBarEl) return;
    let showTools = false;

    if (enableEndConversationTool && endBtnEl) {
      endBtnEl.textContent = endConversationButtonName;
      endBtnEl.style.display = "inline-flex";
      endBtnEl.onclick = handleEndConversation;
      showTools = true;
    } else if (endBtnEl) {
      endBtnEl.style.display = "none";
    }

    if (enableHumanHandoffTool && handoffBtnEl) {
      handoffBtnEl.textContent = handoffBeforeMessage;
      handoffBtnEl.style.display = "inline-flex";
      handoffBtnEl.onclick = handleHandoff;
      showTools = true;
    } else if (handoffBtnEl) {
      handoffBtnEl.style.display = "none";
    }

    toolsBarEl.style.display = showTools ? "flex" : "none";
  }

  async function handleEndConversation() {
    if (!conversationId) return;
    if (!confirm("آیا از پایان مکالمه مطمئن هستید؟")) return;
    try {
      const res = await agentoFetch(widgetEndpoint("end"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId, conversationToken }),
      });
      const data = await res.json();
      if (data.success) {
        addMessage("system", "مکالمه شما پایان یافت.", null, { meta: false });
        if (toolsBarEl) toolsBarEl.style.display = "none";
        if (inputEl) inputEl.disabled = true;
        if (sendBtn) sendBtn.disabled = true;
        clearSession();
        conversationId = null;
        formSubmissionId = null;
      } else {
        alert(data.message || "خطا در پایان مکالمه.");
      }
    } catch (e) {
      alert("خطا در ارتباط با سرور.");
    }
  }

  async function handleHandoff() {
    if (!conversationId) return;
    if (!confirm("آیا می‌خواهید به اپراتور انسانی متصل شوید؟")) return;
    try {
      const res = await agentoFetch(widgetEndpoint("handoff"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId, conversationToken }),
      });
      const data = await res.json();
      if (data.success) {
        addMessage("system", handoffAfterMessage, null, { meta: false });
        if (handoffBtnEl) handoffBtnEl.style.display = "none";
      } else {
        alert(data.message || "خطا در درخواست اپراتور.");
      }
    } catch (e) {
      alert("خطا در ارتباط با سرور.");
    }
  }

  // ═══════════════════════════════════════════════════
  // ۱۴. API Calls
  // ═══════════════════════════════════════════════════
  async function pollOperatorMessages() {
    if (!isOpen || !conversationId || !conversationToken || polling) return;
    polling = true;
    const currentId = conversationId;
    try {
      const response = await agentoFetch(widgetEndpoint("updates"), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId, conversationToken, afterMessageId: lastOperatorMessageId }),
      });
      const result = await response.json();
      if (!result.success || !Array.isArray(result.data) || currentId !== conversationId) return;
      for (const message of result.data) {
        if (message.id <= lastOperatorMessageId) continue;
        addMessage("operator", message.content, null, { messageId: message.id, at: message.sentAt });
        appendSessionMessage("operator", message.content, null, { messageId: message.id, at: message.sentAt || Date.now() });
        lastOperatorMessageId = message.id;
        updateSession({ lastOperatorMessageId });
      }
    } catch (error) { console.warn("[Agento] Could not update conversation.", error); }
    finally { polling = false; }
  }

  async function startSession() {
    if (conversationId && conversationToken) return true;
    currentAbortController = new AbortController();
    try {
      const res = await agentoFetch(widgetEndpoint("start"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          externalUserId: getOrCreateUserId(),
          formSubmissionId,
          formSubmissionToken,
        }),
        signal: currentAbortController.signal,
      });
      const data = await res.json();
      if (!data.success) {
        renderError(data.message || "خطا در شروع مکالمه");
        return false;
      }

      config_data = data.data;
      applyConfigFromApi(config_data);

      if (config_data.requiresForm && config_data.preChatForm) {
        preChatForm = config_data.preChatForm;

        const fields = preChatForm.fields || preChatForm.Fields || [];

        if (!fields || fields.length === 0) {
          renderError("فرم پیش‌گفتگو فیلدی برای نمایش ندارد.");
          return false;
        }

        preChatForm.fields = fields;

        const inputArea = document.getElementById("agento-input-area");
        if (inputArea) inputArea.style.display = "none";
        if (suggestedEl) suggestedEl.style.display = "none";

        renderPreChatForm(preChatForm, false);
        return false;
      }

      const previousConversationId = conversationId;
      conversationId = Number(config_data.conversationId) || null;
      conversationToken = config_data.conversationToken || null;
      if (previousConversationId !== conversationId) lastOperatorMessageId = 0;
      if (!conversationId) {
        renderError("مکالمه از سرور دریافت نشد. دوباره پیام را ارسال کنید.");
        return false;
      }

      updateSession({ conversationId, conversationToken, formSubmissionId, lastOperatorMessageId });
      void pollOperatorMessages();
      return true;
    } catch (error) {
      if (error.name === "AbortError") return false;
      renderError("خطا در ارتباط با سرور");
      return false;
    } finally {
      currentAbortController = null;
    }
  }

  async function sendMessage() {
    const session = loadSession();
    if ((session && session.pendingForm) || (!(session && session.formDone) && config_data && config_data.requiresForm && config_data.preChatForm)) return;
    const text = inputEl.value.trim();
    if (!text || isWaitingForResponse) return;

    isWaitingForResponse = true;
    updateSendButton();
    inputEl.disabled = true;
    try {
      if ((!conversationId || !conversationToken) && !(await startSession())) return;

      inputEl.value = "";
      autoResizeInput();
      addMessage("user", text);
      appendSessionMessage("user", text, null);
      hideSuggestedMessages();
      addTypingIndicator();

      currentAbortController = new AbortController();
      const res = await agentoFetch(widgetEndpoint("message"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId,
          conversationToken,
          message: text,
        }),
        signal: currentAbortController.signal,
      });
      let data;
      try {
        data = await res.json();
      } catch (_) {
        throw new Error("invalid_chat_response");
      }
      removeTypingIndicator();

      if (!data.success) {
        addMessage("ai", data.message || "خطا در پردازش پیام", null, {
          meta: false,
        });
      } else if (!data.data || typeof data.data !== "object") {
        addMessage("ai", "پاسخ سرویس گفتگو ناقص بود. لطفاً دوباره تلاش کنید.", null, { meta: false });
      } else if (!data.data.waitingForOperator) {
        if (conversationId && conversationToken) {
          const attribution = encodeURIComponent(JSON.stringify({ id: conversationId, token: conversationToken }));
          window.document.cookie = 'agento_attribution=' + attribution + '; path=/; max-age=172800; SameSite=Lax' + (window.location.protocol === 'https:' ? '; Secure' : '');
        }
        const assistantMessageId = data.data.assistantMessageId;

        if (data.data.blocks && data.data.blocks.length > 0) {
          await renderBlocks(data.data.blocks, assistantMessageId);
        } else {
          await addMessageWithTyping(
            data.data.message,
            data.data.sources,
            assistantMessageId,
          );
        }

        if (data.data.message || (data.data.blocks && data.data.blocks.length)) {
          appendSessionMessage("ai", data.data.message, data.data.blocks && data.data.blocks.some((block) => block.type === "products") ? null : data.data.sources || null, { blocks: data.data.blocks || null, messageId: assistantMessageId });
        }

        // ═══ نمایش فرم MidChat (اگر بک‌اند برگردانده) ═══
        if (data.data.triggerForm) {
          await sleep(800);
          showMidChatForm(data.data.triggerForm);
        }
      }
    } catch (error) {
      if (error.name === "AbortError") {
        removeTypingIndicator();
        return;
      }
      removeTypingIndicator();
      const errorMessage = error.message === "invalid_chat_response"
        ? "پاسخ نامعتبر از سرویس گفتگو دریافت شد. لطفاً دوباره تلاش کنید."
        : "ارتباط با سرویس گفتگو برقرار نشد. لطفاً دوباره تلاش کنید.";
      addMessage("ai", errorMessage, null, {
        meta: false,
      });
      appendSessionMessage("ai", errorMessage, null);
    } finally {
      isWaitingForResponse = false;
      inputEl.disabled = false;
      updateSendButton();
      currentAbortController = null;
      if (isOpen) inputEl.focus();
    }
  }

  // ═══════════════════════════════════════════════════
  // ۱۵. PreChat Form (قبل از چت)
  // ═══════════════════════════════════════════════════
  async function submitPreChatForm(formData) {
    try {
      const submitBtn = document.getElementById("agento-prechat-submit");
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "در حال ارسال...";
      }

      const res = await agentoFetch(widgetEndpoint("forms/submit"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agentId: agentId || config_data.agentId || 0,
          formId: preChatForm.formId,
          data: formData,
        }),
      });
      const data = await res.json();

      if (!data.success || !data.data || !data.data.submissionId) {
        alert(data.message || "خطا در ثبت فرم");
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "ادامه";
        }
        return;
      }

      conversationId = data.data.conversationId || null;
      conversationToken = null;
      formSubmissionId = data.data.submissionId;
      formSubmissionToken = data.data.submissionToken || null;
      updateSession({
        formSubmissionId: formSubmissionId,
        formSubmissionToken,
        conversationId: conversationId,
        formDone: true,
      });

      renderInitialState({ formDone: true });
    } catch (error) {
      console.error("[Agento] خطا در submitPreChatForm:", error);
      alert("خطا در ارتباط با سرور");
    }
  }

  // ═══════════════════════════════════════════════════
  // ۱۶. MidChat Form (وسط چت)
  // ═══════════════════════════════════════════════════
  function showMidChatForm(form) {
    updateSession({ pendingForm: form });
    // ۱. ذخیره‌ی HTML فعلی پیام‌ها
    savedMessagesHTML = content.innerHTML;

    // ۲. پنهان کردن نوار تایپ
    const inputArea = document.getElementById("agento-input-area");
    if (inputArea) inputArea.style.display = "none";

    // ۳. ذخیره‌ی فرم و نمایش
    preChatForm = form;
    renderPreChatForm(form, true);
  }

  async function submitMidChatForm(formData) {
    try {
      const submitBtn = document.getElementById("agento-prechat-submit");
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "در حال ثبت...";
      }

      const res = await agentoFetch(widgetEndpoint("forms/submit"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agentId: agentId,
          formId: preChatForm.formId,
          conversationId: conversationId, // ← مکالمه‌ی موجود
          conversationToken,
          data: formData,
        }),
      });
      const data = await res.json();

      if (!data.success) {
        alert(data.message || "خطا در ثبت فرم");
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "ثبت اطلاعات";
        }
        return;
      }

      updateSession({
        formSubmissionId: formSubmissionId,
        conversationId: conversationId,
        pendingForm: null,
      });

      // ═══ بازگرداندن پیام‌های قبلی ═══
      if (savedMessagesHTML) {
        content.innerHTML = savedMessagesHTML;
        savedMessagesHTML = null;
      } else {
        renderMessages();
      }

      showInputArea();
      addMessage("system", "اطلاعات شما با موفقیت ثبت شد.", null, {
        meta: false,
      });
      scrollToBottom();
    } catch (error) {
      console.error("[Agento] خطا در submitMidChatForm:", error);
      alert("خطا در ارتباط با سرور.");
    }
  }

  // ═══════════════════════════════════════════════════
  // ۱۷. Form Render (مشترک PreChat و MidChat)
  // ═══════════════════════════════════════════════════
  function renderPreChatForm(form, isMidChat = false) {
    const fields = form.fields || form.Fields || [];
    if (!fields || fields.length === 0) {
      content.innerHTML = `
            <div class="agento-prechat">
                <div class="agento-prechat-title">${escapeHtml(form.name || "فرم")}</div>
                <div class="agento-prechat-desc" style="color: #dc2626;">
                    خطا: فیلدهای این فرم بارگذاری نشده‌اند.
                </div>
            </div>`;
      return;
    }

    form.fields = fields;

    let fieldsHtml = "";

    form.fields.forEach((field) => {
      const required = field.isRequired
        ? '<span class="agento-required">*</span>'
        : "";
      const placeholder = field.placeholder || "";

      if (field.type === "Textarea") {
        fieldsHtml += `
          <div class="agento-prechat-field">
            <label class="agento-prechat-label">${escapeHtml(field.label)} ${required}</label>
            <textarea class="agento-prechat-textarea" data-key="${escapeHtml(field.key)}" placeholder="${escapeHtml(placeholder)}" ${field.isRequired ? "required" : ""}></textarea>
          </div>`;
      } else if (field.type === "Rating") {
        fieldsHtml += `
          <div class="agento-prechat-field">
            <label class="agento-prechat-label">${escapeHtml(field.label)} ${required}</label>
            <div class="agento-rating" data-key="${escapeHtml(field.key)}">
              ${[1, 2, 3, 4, 5].map((n) => `<span class="agento-star" data-value="${n}">★</span>`).join("")}
            </div>
          </div>`;
      } else {
        const inputType =
          field.type === "Email"
            ? "email"
            : field.type === "Phone"
              ? "tel"
              : field.type === "Number"
                ? "number"
                : "text";
        fieldsHtml += `
          <div class="agento-prechat-field">
            <label class="agento-prechat-label">${escapeHtml(field.label)} ${required}</label>
            <input type="${inputType}" class="agento-prechat-input" data-key="${escapeHtml(field.key)}" placeholder="${escapeHtml(placeholder)}" ${field.isRequired ? "required" : ""} />
          </div>`;
      }
    });

    content.innerHTML = `
      <div class="agento-prechat">
        <div class="agento-prechat-title">${escapeHtml(form.name)}</div>
        ${form.description ? `<div class="agento-prechat-desc">${escapeHtml(form.description)}</div>` : ""}
        <form id="agento-prechat-form">
          ${fieldsHtml}
          <button type="submit" class="agento-prechat-submit" id="agento-prechat-submit">
            ${isMidChat ? "ثبت اطلاعات" : "ادامه"}
          </button>
        </form>
      </div>`;

    const formEl = document.getElementById("agento-prechat-form");
    formEl.addEventListener("submit", (e) => {
      e.preventDefault();

      const data = {};
      const inputs = formEl.querySelectorAll("[data-key]");
      inputs.forEach((input) => {
        const key = input.getAttribute("data-key");
        if (input.tagName === "DIV") {
          const activeStar = input.querySelector(".agento-star.active");
          data[key] = activeStar ? activeStar.getAttribute("data-value") : "";
        } else {
          data[key] = input.value.trim();
        }
      });

      if (isMidChat) {
        submitMidChatForm(data);
      } else {
        submitPreChatForm(data);
      }
    });
  }

  // ═══════════════════════════════════════════════════
  // ۱۸. UI Helpers
  // ═══════════════════════════════════════════════════
  function showInputArea() {
    const inputArea = document.getElementById("agento-input-area");
    if (inputArea) inputArea.style.display = "flex";
    updateSendButton();
    if (isOpen && inputEl) {
      setTimeout(() => {
        inputEl.focus();
        updateMobileViewportHeight();
      }, 150);
    }
  }

  function autoResizeInput() {
    inputEl.style.height = "auto";
    inputEl.style.height = Math.min(inputEl.scrollHeight, 100) + "px";
  }

  function updateSendButton() {
    sendBtn.disabled = isWaitingForResponse;
  }

  function renderError(message) {
    content.innerHTML = `
      <div class="agento-messages">
        <div class="agento-msg agento-msg-ai">
          ${aiAvatarHtml()}
          <div class="agento-msg-body">
            <div class="agento-msg-text agento-error" dir="auto">${escapeHtml(message)}</div>
          </div>
        </div>
      </div>`;
  }

  function handleOutsideClick(e) {
    if (!isOpen) return;
    if (e.composedPath().includes(widgetShadow.host)) return;

    if (fab && fab.contains(e.target)) return;
    if (windowEl && windowEl.contains(e.target)) return;

    closeWidget();
  }

  function updateMobileViewportHeight() {
    if (!window.visualViewport) return;

    const isMobile = window.matchMedia("(max-width: 480px)").matches;
    if (!isMobile) return;

    const vv = window.visualViewport;

    const height = vv.height;
    const offsetTop = vv.offsetTop;

    const root = document.getElementById("agento-widget-root");
    if (!root) return;

    const win = root.querySelector(".agento-window");
    if (!win) return;

    win.style.height = height + "px";
    win.style.top = offsetTop + "px";
    win.style.bottom = "auto";
  }

  // ═══════════════════════════════════════════════════
  // ۱۹. Init
  // ═══════════════════════════════════════════════════
  async function init() {
    await prefetchConfig();

    const session = loadSession();
    if (session) {
      formSubmissionId = session.formSubmissionId || null;
      formSubmissionToken = session.formSubmissionToken || null;
      conversationId = session.conversationId || null;
      conversationToken = session.conversationToken || null;
      lastOperatorMessageId = session.lastOperatorMessageId || 0;
      if (conversationId && !conversationToken) { conversationId = null; formSubmissionId = null; clearSession(); }
    }

    injectStyles();
    buildWidget();
    initRefs();
    setInterval(() => { if (isOpen && !document.hidden) void pollOperatorMessages(); }, 10000);

    if (config_data) {
      applyConfigFromApi(config_data);
    }

    if (AVATAR_URL) {
      fab.classList.add("agento-has-avatar");
    }

    fab.addEventListener("click", toggleWidget);
    document
      .getElementById("agento-close")
      .addEventListener("click", closeWidget);
    content.addEventListener("click", handleContentClick);
    suggestedEl.addEventListener("click", handleContentClick);

    if (inputEl) {
      inputEl.addEventListener("input", autoResizeInput);
      inputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          if (!sendBtn.disabled) sendMessage();
        }
      });
    }

    if (sendBtn) {
      sendBtn.addEventListener("click", sendMessage);
    }

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && isOpen) closeWidget();
    });

    document.addEventListener("click", handleOutsideClick);

    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", updateMobileViewportHeight);
      window.visualViewport.addEventListener("scroll", updateMobileViewportHeight);
    }
    window.addEventListener("resize", updateMobileViewportHeight);
    updateMobileViewportHeight();
  }

  // ═══════════════════════════════════════════════════
  // ۲۰. Start
  // ═══════════════════════════════════════════════════
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      init().catch((e) => console.error("[Agento] init failed", e));
    });
  } else {
    init().catch((e) => console.error("[Agento] init failed", e));
  }
})();
