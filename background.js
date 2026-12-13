// LyricWave background service worker
// Looks up lyrics on LRCLIB (https://lrclib.net), a free, open lyrics database
// with time-synced (LRC) lyrics. Requests are made here because the extension
// has host permission for lrclib.net, which avoids CORS issues on youtube.com.

const API = "https://lrclib.net/api";
const cache = new Map(); // cacheKey -> result

const DEFAULTS = { enabled: true, mode: "screen", size: 1, style: "auto" };

chrome.runtime.onInstalled.addListener(async () => {
  const current = await chrome.storage.sync.get(null);
  const missing = {};
  for (const [k, v] of Object.entries(DEFAULTS)) if (!(k in current)) missing[k] = v;
  if (Object.keys(missing).length) await chrome.storage.sync.set(missing);
});

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== "toggle-lyrics") return;
  const { enabled = true } = await chrome.storage.sync.get("enabled");
  await chrome.storage.sync.set({ enabled: !enabled });
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === "lw:findLyrics") {
    findLyrics(msg)
      .then(sendResponse)
      .catch((e) => sendResponse({ ok: false, reason: String(e && e.message || e) }));
    return true; // async response
  }
});

// ---------- helpers ----------

function normalize(s) {
  return (s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokens(s) {
  return normalize(s).split(" ").filter((w) => w.length > 0);
}

// Fraction of the result's track-name words that appear in the video title.
function nameOverlap(trackName, haystack) {
  const t = tokens(trackName);
  if (!t.length) return 0;
  const h = new Set(tokens(haystack));
  let hit = 0;
  for (const w of t) if (h.has(w)) hit++;
  return hit / t.length;
}

function score(r, duration, haystack) {
  if (!r || r.instrumental) return -Infinity;
  if (!r.syncedLyrics && !r.plainLyrics) return -Infinity;

  // The song name must really be in the video title (>= 80% of its words).
  const overlap = nameOverlap(r.trackName, haystack);
  if (overlap < 0.8) return -Infinity;

  // The artist must show up in the title/channel too, unless the title match is
  // exact and distinctive (2+ words) - stops one-word titles matching random songs.
  const artistOk = !!(r.artistName && nameOverlap(r.artistName, haystack) >= 0.5);
  const nameWords = tokens(r.trackName).length;
  if (!artistOk && !(overlap === 1 && nameWords >= 2)) return -Infinity;

  // Duration must be plausible (music videos have intros/outros, so be lenient).
  let durScore = 0;
  if (duration && r.duration) {
    const d = Math.abs(r.duration - duration);
    if (d > 30) return -Infinity;
    durScore = d <= 3 ? 60 : d <= 8 ? 40 : d <= 15 ? 20 : 0;
  }
  // Without synced lyrics, only accept a tight duration match.
  if (!r.syncedLyrics && !(durScore >= 40)) return -Infinity;

  return (r.syncedLyrics ? 100 : 20) + overlap * 30 + (artistOk ? 25 : 0) + durScore;
}

async function getJSON(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { "Lrclib-Client": "LyricWave browser extension v1.1.0" }
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error("LRCLIB HTTP " + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// msg: { attempts: [{q} | {track_name, artist_name}], duration, haystack, cacheKey }
async function findLyrics(msg) {
  const key = msg.cacheKey;
  if (key && cache.has(key)) return cache.get(key);

  const seen = new Set();
  let best = null;
  let bestScore = -Infinity;
  let networkError = null;

  for (const params of (msg.attempts || []).slice(0, 6)) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
    const url = `${API}/search?${qs.toString()}`;
    if (seen.has(url)) continue;
    seen.add(url);

    let results;
    try {
      results = await getJSON(url);
    } catch (e) {
      networkError = e;
      continue;
    }
    if (!Array.isArray(results)) continue;

    for (const r of results.slice(0, 20)) {
      const s = score(r, msg.duration, msg.haystack);
      if (s > bestScore) {
        bestScore = s;
        best = r;
      }
    }
    // Good enough: synced lyrics and a close duration match.
    if (best && best.syncedLyrics && bestScore >= 190) break;
  }

  let out;
  if (best && bestScore > -Infinity) {
    out = {
      ok: true,
      track: best.trackName,
      artist: best.artistName,
      album: best.albumName,
      duration: best.duration,
      synced: !!best.syncedLyrics,
      lyrics: best.syncedLyrics || best.plainLyrics
    };
  } else if (networkError) {
    out = { ok: false, reason: "Couldn't reach the lyrics server. Check your connection." };
  } else {
    out = { ok: false, reason: "No lyrics found for this video." };
  }
  if (key && (out.ok || !networkError)) cache.set(key, out);
  return out;
}
