// LyricWave content script — runs on YouTube only.
// Detects the song in the current video, loads synced lyrics, and animates
// them across the screen using colors and motion sampled from the video.
(() => {
  if (window.__lyricWaveLoaded) return;
  window.__lyricWaveLoaded = true;

  const DEFAULTS = { enabled: true, mode: "screen", size: 1, style: "auto", colorMode: "auto", color: "#ffffff" };
  const STYLES = ["neon", "pop", "dreamy", "cinematic"];

  let settings = { ...DEFAULTS };

  const state = {
    videoId: null,
    video: null,
    lastTitle: "",
    status: "idle", // idle | searching | ready | notfound | error | off
    reason: "",
    track: "",
    artist: "",
    synced: false,
    lines: [], // [{t, end, text}]
    idx: -2,
    offset: 0,
    token: 0,
    lineEl: null,
    lineWords: [],
    lineStart: 0,
    lineEnd: 0,
    litCount: -1,
    recentPos: [],
    style: "neon",
    lastPulse: 0
  };

  // ---------------- small utils ----------------

  const $ = (sel, root = document) => root.querySelector(sel);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text; // never innerHTML (YouTube enforces Trusted Types)
    return e;
  }

  function getVideoId() {
    try {
      const u = new URL(location.href);
      if (u.pathname === "/watch") return u.searchParams.get("v");
      const m = u.pathname.match(/^\/shorts\/([\w-]+)/);
      if (m) return "shorts:" + m[1];
    } catch (_) {}
    return null;
  }

  function getVideo() {
    if (location.pathname.startsWith("/shorts/")) {
      const active =
        $("ytd-reel-video-renderer[is-active] video") ||
        $("#shorts-player video") ||
        $("ytd-shorts video");
      if (active) return active;
    }
    return $("#movie_player video.html5-main-video") || $("video.html5-main-video") || $("video");
  }

  function getPlayer() {
    if (location.pathname.startsWith("/shorts/")) {
      return $("#shorts-player") || (state.video && state.video.closest(".html5-video-player"));
    }
    return $("#movie_player") || (state.video && state.video.closest(".html5-video-player"));
  }

  // ---------------- song detection ----------------

  function readMeta() {
    let title = "";
    let channel = "";
    const h1 =
      $("ytd-watch-metadata h1 yt-formatted-string") ||
      $("h1.ytd-watch-metadata") ||
      $("#title h1") ||
      $("ytd-reel-video-renderer[is-active] h2") ||
      $(".slim-video-information-title");
    if (h1) title = (h1.textContent || "").trim();
    if (!title) {
      title = document.title.replace(/^\(\d+\)\s*/, "").replace(/\s*-\s*YouTube\s*$/i, "").trim();
    }
    const ch =
      $("ytd-watch-metadata ytd-channel-name a") ||
      $("#owner #channel-name a") ||
      $("ytd-reel-video-renderer[is-active] ytd-channel-name a") ||
      $("#channel-name a");
    if (ch) channel = (ch.textContent || "").trim();
    try {
      const md = navigator.mediaSession && navigator.mediaSession.metadata;
      if (!title && md && md.title) title = md.title;
      if (!channel && md && md.artist) channel = md.artist;
    } catch (_) {}
    return { title, channel };
  }

  const JUNK = new RegExp(
    "\\b(" +
      [
        "official\\s+(?:music\\s+|lyrics?\\s+|hd\\s+)?(?:video|audio|visuali[sz]er)",
        "official",
        "music\\s+video",
        "lyrics?\\s+video",
        "lyrical(?:\\s+video)?",
        "(?:full\\s+)?(?:video|audio|lyrical|lyric|lyrics)\\s+song",
        "full\\s+(?:video|song|audio)",
        "lyrics?",
        "visuali[sz]er",
        "hd",
        "hq",
        "4k",
        "8k",
        "mv",
        "m\\/v",
        "remastered(?:\\s+\\d{4})?",
        "\\d{4}\\s+remaster"
      ].join("|") +
      ")\\b",
    "gi"
  );

  function cleanPart(s) {
    return (s || "")
      .replace(/[([【「{][^)\]】」}]*[)\]】」}]/g, " ") // bracketed bits
      .replace(/#\S+/g, " ")
      .replace(/\s+(?:ft\.?|feat\.?|featuring|prod\.?(?:\s+by)?)\s+.*$/i, "")
      .replace(JUNK, " ")
      .replace(/^[\s"“”'‘’«»*~|:,-]+|[\s"“”'‘’«»*~|:,-]+$/g, "")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  function cleanChannel(c) {
    return (c || "")
      .replace(/\s*-\s*Topic$/i, "")
      .replace(/VEVO$/i, "")
      .replace(/\s*(official|music|records|tv)$/i, "")
      .trim();
  }

  function buildAttempts(title, channel) {
    const ch = cleanChannel(channel);
    // "Song | Movie | Singer" style titles: keep the first segment as the song.
    const pipeParts = title.split(/\s*[|｜]\s*/);
    const main = pipeParts[0];
    const parts = main.split(/\s+[-–—~]\s+|\s[-–—]\s?|\s?[-–—]\s/).map(cleanPart).filter(Boolean);
    const whole = cleanPart(main);
    const attempts = [];

    if (parts.length >= 2) {
      const [a, b] = parts;
      attempts.push({ track_name: b, artist_name: a });
      attempts.push({ track_name: a, artist_name: b });
      attempts.push({ q: `${a} ${b}` });
    } else {
      if (ch) attempts.push({ track_name: whole, artist_name: ch });
      if (ch) attempts.push({ q: `${whole} ${ch}` });
      attempts.push({ q: whole });
      if (pipeParts.length > 1) {
        const extra = cleanPart(pipeParts.slice(1).join(" "));
        if (extra) attempts.push({ q: `${whole} ${extra}` });
      }
    }
    attempts.push({ track_name: parts.length >= 2 ? parts[1] : whole });
    const haystack = `${title} ${channel}`;
    return { attempts, haystack };
  }

  const NON_MUSIC = /\b(podcast|episode|ep\.?\s?\d+|tutorial|how\s+to|review|reaction|gameplay|walkthrough|trailer|news|interview|lecture|full\s+movie|full\s+match|highlights|vlog|unboxing|live\s?stream|livestream|asmr|documentary|explained|speech|audiobook|compilation|playlist|non[- ]?stop|mashup\s+mix|1\s?hour|hours?\s+of)\b/i;

  function looksLikeNonMusic(title, duration) {
    if (duration && (duration > 14 * 60 || duration < 45)) return true; // songs are ~1-14 min
    return NON_MUSIC.test(title || "");
  }

  // ---------------- lyrics parsing ----------------

  function parseLRC(lrc) {
    const out = [];
    for (const raw of (lrc || "").split(/\r?\n/)) {
      const tags = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
      if (!tags.length) continue;
      const text = raw.replace(/\[[^\]]*\]/g, "").trim();
      for (const m of tags) {
        const t = parseInt(m[1], 10) * 60 + parseFloat(m[2].replace(":", "."));
        out.push({ t, text });
      }
    }
    out.sort((a, b) => a.t - b.t);
    return out;
  }

  // Plain lyrics have no timing: spread lines across the song, weighted by length.
  function spreadPlain(text, duration) {
    const lines = (text || "").split(/\r?\n/).map((l) => l.trim());
    const dur = duration && isFinite(duration) ? duration : 200;
    const start = dur * 0.07;
    const end = dur * 0.93;
    const weights = lines.map((l) => (l ? Math.max(4, l.length) : 6));
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    let t = start;
    return lines.map((l, i) => {
      const item = { t, text: l };
      t += ((end - start) * weights[i]) / total;
      return item;
    });
  }

  function finalizeLines(lines) {
    for (let i = 0; i < lines.length; i++) {
      const next = lines[i + 1];
      lines[i].end = next ? next.t : lines[i].t + 6;
    }
    return lines;
  }

  // ---------------- overlay DOM ----------------

  const root = el("div", "lw-root");
  root.setAttribute("aria-hidden", "true");
  const stage = el("div", "lw-stage");
  const badge = el("div", "lw-badge");
  root.append(stage, badge);

  function mountTarget() {
    if (settings.mode === "player") return getPlayer();
    const fs = document.fullscreenElement || document.webkitFullscreenElement;
    return fs || document.body;
  }

  function mount() {
    const target = mountTarget();
    if (!target) return;
    root.classList.toggle("lw-in-player", settings.mode === "player" || target !== document.body);
    if (root.parentNode !== target) target.appendChild(root);
    resize();
  }

  function applyColor() {
    const custom = settings.colorMode === "custom" && /^#[0-9a-f]{6}$/i.test(settings.color || "");
    root.classList.toggle("lw-custom", custom);
    if (custom) root.style.setProperty("--lw-color", settings.color);
    else root.style.removeProperty("--lw-color");
  }

  function resize() {
    const w = root.clientWidth || window.innerWidth;
    const base = settings.mode === "player" ? w * 0.05 : w * 0.042;
    const fs = clamp(base, 18, 84) * (Number(settings.size) || 1);
    root.style.setProperty("--lw-fs", fs.toFixed(1) + "px");
  }

  function applyVisibility() {
    const player = getPlayer();
    const adShowing = !!(player && player.classList.contains("ad-showing"));
    const show = settings.enabled && !adShowing && state.status === "ready" && !!state.video;
    root.classList.toggle("lw-hidden", !show);
  }

  function showBadge(text, ms = 4500) {
    badge.textContent = text;
    badge.classList.remove("lw-badge-on");
    void badge.offsetWidth;
    badge.classList.add("lw-badge-on");
    clearTimeout(showBadge._t);
    showBadge._t = setTimeout(() => badge.classList.remove("lw-badge-on"), ms);
  }

  function clearStage() {
    stage.textContent = "";
    state.lineEl = null;
    state.lineWords = [];
    state.idx = -2;
    state.litCount = -1;
  }

  // ---------------- video theme sampling ----------------

  const cv = document.createElement("canvas");
  cv.width = 48;
  cv.height = 27;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  let prevPixels = null;
  let canSample = true;
  const theme = { hx: Math.cos(4.2), hy: Math.sin(4.2), h: 240, h2: 320, L: 0.3, S: 0.5, motion: 0.03, motionAvg: 0.03 };

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return [h / 6, s, l];
  }

  function sampleVideo() {
    const v = state.video;
    if (!canSample || !v || v.readyState < 2 || v.paused || root.classList.contains("lw-hidden")) return;
    let data;
    try {
      cx.drawImage(v, 0, 0, cv.width, cv.height);
      data = cx.getImageData(0, 0, cv.width, cv.height).data;
    } catch (_) {
      canSample = false; // canvas tainted — keep default palette
      return;
    }
    const bins = new Float32Array(12);
    let sumL = 0, sumS = 0, diff = 0;
    const n = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const [h, s, l] = rgbToHsl(r, g, b);
      const chroma = s * (1 - Math.abs(2 * l - 1));
      bins[Math.floor(h * 12) % 12] += chroma;
      sumL += l;
      sumS += chroma;
      if (prevPixels) diff += Math.abs(r - prevPixels[i]) + Math.abs(g - prevPixels[i + 1]) + Math.abs(b - prevPixels[i + 2]);
    }
    prevPixels = data;

    let top = 0;
    for (let i = 1; i < 12; i++) if (bins[i] > bins[top]) top = i;
    let second = -1;
    for (let i = 0; i < 12; i++) {
      const dist = Math.min(Math.abs(i - top), 12 - Math.abs(i - top));
      if (dist >= 3 && (second < 0 || bins[i] > bins[second])) second = i;
    }
    const hue = (top + 0.5) / 12;
    const a = 0.18; // smoothing
    theme.hx += (Math.cos(hue * 2 * Math.PI) - theme.hx) * a;
    theme.hy += (Math.sin(hue * 2 * Math.PI) - theme.hy) * a;
    theme.h = ((Math.atan2(theme.hy, theme.hx) / (2 * Math.PI)) * 360 + 360) % 360;
    const h2Target = second >= 0 && bins[second] > bins[top] * 0.25 ? ((second + 0.5) / 12) * 360 : (theme.h + 150) % 360;
    let dh = ((h2Target - theme.h2 + 540) % 360) - 180;
    theme.h2 = (theme.h2 + dh * a + 360) % 360;
    theme.L += (sumL / n - theme.L) * a;
    theme.S += (Math.min(1, (sumS / n) * 2.2) - theme.S) * a;
    const motion = prevPixels ? diff / (n * 3 * 255) : 0;
    theme.motion += (motion - theme.motion) * 0.35;
    theme.motionAvg += (motion - theme.motionAvg) * 0.05;

    applyTheme();

    // Visual "beat": a sudden change in the picture pulses the current line.
    const now = performance.now();
    if (state.lineEl && motion > 0.06 && motion > theme.motionAvg * 2.2 && now - state.lastPulse > 450) {
      state.lastPulse = now;
      state.lineEl.classList.remove("lw-pulse");
      void state.lineEl.offsetWidth;
      state.lineEl.classList.add("lw-pulse");
    }
  }

  function applyTheme() {
    root.style.setProperty("--lw-h", theme.h.toFixed(0));
    root.style.setProperty("--lw-h2", theme.h2.toFixed(0));
    const m = theme.motion;
    const dur = m > 0.09 ? 0.45 : m > 0.04 ? 0.7 : 1.05;
    root.style.setProperty("--lw-dur", dur + "s");
  }

  function pickStyle() {
    if (STYLES.includes(settings.style)) return settings.style;
    const dark = theme.L < 0.4;
    const vivid = theme.S > 0.3;
    if (dark && vivid) return "neon";
    if (dark) return "cinematic";
    if (vivid || theme.motion > 0.08) return "pop";
    return "dreamy";
  }

  // ---------------- line rendering ----------------

  function choosePosition(text) {
    const inPlayer = root.classList.contains("lw-in-player");
    const long = text.length > 38;
    const xr = long ? [44, 56] : [28, 72];
    const yr = inPlayer ? [18, 70] : [20, 78];
    let best = null, bestD = -1;
    for (let i = 0; i < 8; i++) {
      const p = { x: xr[0] + Math.random() * (xr[1] - xr[0]), y: yr[0] + Math.random() * (yr[1] - yr[0]) };
      const d = state.recentPos.length ? Math.min(...state.recentPos.map((q) => Math.hypot(q.x - p.x, (q.y - p.y) * 1.4))) : 50;
      if (d > bestD) { bestD = d; best = p; }
    }
    state.recentPos.push(best);
    if (state.recentPos.length > 3) state.recentPos.shift();
    return best;
  }

  function retireCurrent() {
    const old = state.lineEl;
    if (!old) return;
    old.classList.add("lw-out");
    setTimeout(() => old.remove(), 1600);
    state.lineEl = null;
    state.lineWords = [];
  }

  function showLine(i) {
    state.idx = i;
    state.litCount = -1;
    retireCurrent();
    const line = state.lines[i];
    if (!line || !line.text) return; // instrumental gap

    state.style = pickStyle();
    const lineEl = el("div", `lw-line lw-style-${state.style}`);
    const words = line.text.split(/\s+/).filter(Boolean);
    const intense = state.style === "pop" || theme.motion > 0.08;
    lineEl.style.setProperty("--lw-rot", ((Math.random() * 2 - 1) * (intense ? 5 : 2)).toFixed(2) + "deg");
    words.forEach((w, k) => {
      const span = el("span", "lw-w", w);
      span.style.setProperty("--i", k);
      lineEl.appendChild(span);
      if (k < words.length - 1) lineEl.appendChild(document.createTextNode(" "));
    });
    const pos = choosePosition(line.text);
    lineEl.style.left = pos.x + "%";
    lineEl.style.top = pos.y + "%";
    stage.appendChild(lineEl);

    // Keep the whole line inside the screen, whatever its length or style.
    const rw = root.clientWidth || window.innerWidth;
    const rh = root.clientHeight || window.innerHeight;
    const hw = lineEl.offsetWidth / 2 + 16;
    const hh = lineEl.offsetHeight / 2 + 16;
    const px = clamp((pos.x / 100) * rw, Math.min(hw, rw / 2), Math.max(rw - hw, rw / 2));
    const py = clamp((pos.y / 100) * rh, Math.min(hh, rh / 2), Math.max(rh - hh, rh / 2));
    lineEl.style.left = px + "px";
    lineEl.style.top = py + "px";

    // Keep at most a few elements around.
    const all = stage.querySelectorAll(".lw-line");
    for (let k = 0; k < all.length - 4; k++) all[k].remove();

    state.lineEl = lineEl;
    state.lineWords = [...lineEl.querySelectorAll(".lw-w")];
    state.lineStart = line.t;
    state.lineEnd = line.end;
  }

  function findIndex(t) {
    const L = state.lines;
    let lo = 0, hi = L.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (L[mid].t <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  function tick() {
    requestAnimationFrame(tick);
    if (!settings.enabled || state.status !== "ready" || !state.video || !state.lines.length) return;
    const t = state.video.currentTime + state.offset;
    let i = findIndex(t);
    // Hide a line that has gone on far too long (e.g. a long instrumental at the end).
    if (i >= 0 && t - state.lines[i].t > 12 && t > state.lines[i].end) i = -1;
    if (i !== state.idx) showLine(i);

    // Karaoke-style word lighting across the line's duration.
    if (state.lineWords.length) {
      const span = Math.max(0.6, Math.min(state.lineEnd - state.lineStart, 7) * 0.85);
      const frac = clamp((t - state.lineStart) / span, 0, 1);
      const lit = Math.ceil(frac * state.lineWords.length);
      if (lit !== state.litCount) {
        state.litCount = lit;
        state.lineWords.forEach((w, k) => w.classList.toggle("lw-lit", k < lit));
      }
    }
  }

  // ---------------- loading lyrics ----------------

  function waitForDuration(v, ms = 6000) {
    return new Promise((resolve) => {
      if (v && isFinite(v.duration) && v.duration > 0) return resolve(v.duration);
      const start = Date.now();
      const iv = setInterval(() => {
        const vv = getVideo();
        if (vv && isFinite(vv.duration) && vv.duration > 0) { clearInterval(iv); resolve(vv.duration); }
        else if (Date.now() - start > ms) { clearInterval(iv); resolve(0); }
      }, 250);
    });
  }

  async function waitForFreshTitle(prev) {
    for (let k = 0; k < 24; k++) {
      const meta = readMeta();
      if (meta.title && meta.title !== prev) return meta;
      await sleep(250);
    }
    return readMeta();
  }

  function sendMessage(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) resolve({ ok: false, reason: chrome.runtime.lastError.message });
          else resolve(res || { ok: false, reason: "No response" });
        });
      } catch (e) {
        resolve({ ok: false, reason: "Extension was updated — refresh this tab." });
      }
    });
  }

  function useResult(res, duration) {
    if (!res || !res.ok) {
      state.status = res && /reach|refresh|connection/i.test(res.reason || "") ? "error" : "notfound";
      state.reason = (res && res.reason) || "No lyrics found.";
      applyVisibility();
      return;
    }
    state.track = res.track || "";
    state.artist = res.artist || "";
    state.synced = !!res.synced;
    let lines = res.synced ? parseLRC(res.lyrics) : spreadPlain(res.lyrics, duration);
    if (!lines.length) lines = spreadPlain(res.lyrics, duration);
    state.lines = finalizeLines(lines);
    state.status = "ready";
    state.reason = "";
    clearStage();
    mount();
    applyVisibility();
    if (settings.enabled) {
      showBadge(`♪ ${state.track}${state.artist ? " — " + state.artist : ""}${state.synced ? "" : "  (approximate timing)"}`);
    }
  }

  async function loadForCurrentVideo() {
    const token = ++state.token;
    const prevTitle = state.lastTitle;
    state.status = "searching";
    state.reason = "";
    state.lines = [];
    state.offset = 0;
    state.track = state.artist = "";
    clearStage();
    applyVisibility();

    const meta = await waitForFreshTitle(prevTitle);
    if (token !== state.token) return;
    state.lastTitle = meta.title;
    state.video = getVideo();
    const duration = await waitForDuration(state.video);
    if (token !== state.token) return;
    state.video = getVideo();

    if (!meta.title) {
      state.status = "notfound";
      state.reason = "Couldn't read the video title.";
      return;
    }
    if (looksLikeNonMusic(meta.title, duration)) {
      state.status = "notfound";
      state.reason = "This doesn't look like a song, so no lyrics were searched.";
      applyVisibility();
      return;
    }
    const { attempts, haystack } = buildAttempts(meta.title, meta.channel);
    const res = await sendMessage({ type: "lw:findLyrics", attempts, haystack, duration, cacheKey: state.videoId });
    if (token !== state.token) return;
    useResult(res, duration);
  }

  async function manualSearch(query) {
    const token = ++state.token;
    state.status = "searching";
    state.offset = 0;
    clearStage();
    applyVisibility();
    state.video = getVideo();
    const duration = await waitForDuration(state.video, 1500);
    const q = query.trim();
    const parts = q.split(/\s+[-–—]\s+/);
    const attempts = parts.length >= 2
      ? [{ track_name: parts[1], artist_name: parts[0] }, { track_name: parts[0], artist_name: parts[1] }, { q }]
      : [{ q }, { track_name: q }];
    const res = await sendMessage({ type: "lw:findLyrics", attempts, haystack: q, duration, cacheKey: "manual:" + q.toLowerCase() });
    if (token !== state.token) return;
    useResult(res, duration);
  }

  // ---------------- navigation & lifecycle ----------------

  function checkNavigation() {
    const id = getVideoId();
    if (id === state.videoId) {
      // Same video, but YouTube may have swapped the <video> element.
      const v = getVideo();
      if (v && v !== state.video) state.video = v;
      return;
    }
    state.videoId = id;
    if (!id) {
      state.token++;
      state.status = "idle";
      state.lines = [];
      clearStage();
      applyVisibility();
      return;
    }
    if (settings.enabled) loadForCurrentVideo();
    else { state.status = "off"; state.lines = []; clearStage(); applyVisibility(); }
  }

  document.addEventListener("yt-navigate-finish", () => setTimeout(checkNavigation, 50));
  document.addEventListener("fullscreenchange", () => setTimeout(mount, 60));
  document.addEventListener("webkitfullscreenchange", () => setTimeout(mount, 60));
  window.addEventListener("resize", resize);
  setInterval(() => {
    checkNavigation();
    if (state.status === "ready") {
      if (!root.isConnected || root.parentNode !== mountTarget()) mount();
      applyVisibility();
    }
  }, 1000);
  setInterval(sampleVideo, 180);
  try { new ResizeObserver(resize).observe(root); } catch (_) {}

  chrome.storage.sync.get(DEFAULTS, (s) => {
    settings = { ...DEFAULTS, ...s };
    mount();
    applyTheme();
    applyColor();
    checkNavigation();
    requestAnimationFrame(tick);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    const wasEnabled = settings.enabled;
    for (const [k, { newValue }] of Object.entries(changes)) settings[k] = newValue;
    if (changes.mode) { clearStage(); mount(); }
    if (changes.size) resize();
    if (changes.color || changes.colorMode) applyColor();
    if (changes.style) state.idx = -2; // redraw current line in the new style
    if (!wasEnabled && settings.enabled && state.videoId && (state.status === "off" || state.status === "idle")) {
      loadForCurrentVideo();
    }
    if (!settings.enabled) clearStage();
    applyVisibility();
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string" || !msg.type.startsWith("lw:")) return;
    const status = () => ({
      ok: true,
      onYouTubeVideo: !!state.videoId,
      status: settings.enabled ? state.status : "off",
      reason: state.reason,
      track: state.track,
      artist: state.artist,
      synced: state.synced,
      offset: state.offset,
      title: state.lastTitle
    });
    switch (msg.type) {
      case "lw:getStatus":
        sendResponse(status());
        break;
      case "lw:nudge":
        state.offset = Math.round((state.offset + Number(msg.delta || 0)) * 100) / 100;
        state.idx = -2;
        sendResponse(status());
        break;
      case "lw:resetOffset":
        state.offset = 0;
        state.idx = -2;
        sendResponse(status());
        break;
      case "lw:search":
        manualSearch(String(msg.query || "")).then(() => sendResponse(status()));
        return true;
      case "lw:reload":
        if (state.videoId) loadForCurrentVideo().then(() => sendResponse(status()));
        else sendResponse(status());
        return true;
    }
  });
})();
