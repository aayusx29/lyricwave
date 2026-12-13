const DEFAULTS = { enabled: true, mode: "screen", size: 1, style: "auto", colorMode: "auto", color: "#ffffff" };
const QUICK = ["#ffffff", "#ffe14d", "#ff5fa2", "#ff6b3d", "#43d17a", "#3dd9ff", "#8b7bff"];
const $ = (id) => document.getElementById(id);

let tabId = null;

function toTab(msg) {
  return new Promise((resolve) => {
    if (tabId == null) return resolve(null);
    chrome.tabs.sendMessage(tabId, msg, (res) => {
      if (chrome.runtime.lastError) resolve(null);
      else resolve(res || null);
    });
  });
}

function renderStatus(s) {
  const dot = $("statusDot");
  dot.className = "dot";
  if (!s) {
    dot.classList.add("warn");
    $("statusMain").textContent = "Open a YouTube video";
    $("statusSub").textContent = "LyricWave only works on youtube.com. If YouTube is already open, refresh the tab once.";
    return;
  }
  if (!s.onYouTubeVideo) {
    dot.classList.add("warn");
    $("statusMain").textContent = "No video playing";
    $("statusSub").textContent = "Open a song on YouTube to see lyrics.";
  } else if (s.status === "off") {
    $("statusMain").textContent = "Lyrics are turned off";
    $("statusSub").textContent = "Switch on the toggle above.";
  } else if (s.status === "searching") {
    dot.classList.add("busy");
    $("statusMain").textContent = "Finding lyrics…";
    $("statusSub").textContent = s.title || "";
  } else if (s.status === "ready") {
    dot.classList.add("ok");
    $("statusMain").textContent = (s.track || "Lyrics loaded") + (s.artist ? " — " + s.artist : "");
    $("statusSub").textContent = s.synced ? "Time-synced lyrics" : "Plain lyrics (timing is approximate)";
  } else if (s.status === "notfound" || s.status === "error") {
    dot.classList.add("bad");
    $("statusMain").textContent = s.status === "error" ? "Couldn't load lyrics" : "No lyrics found";
    $("statusSub").textContent = s.reason || "Try searching manually below.";
  } else {
    $("statusMain").textContent = "Ready";
    $("statusSub").textContent = "";
  }
  $("offsetVal").textContent = (s.offset >= 0 ? "+" : "") + (s.offset || 0).toFixed(1) + "s";
}

async function refresh() {
  renderStatus(await toTab({ type: "lw:getStatus" }));
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab && tab.url && /^https:\/\/(www|m)\.youtube\.com\//.test(tab.url) ? tab.id : null;

  const s = await chrome.storage.sync.get(DEFAULTS);
  $("enabled").checked = s.enabled;
  $("mode").value = s.mode;
  $("style").value = s.style;
  $("size").value = s.size;
  $("sizeVal").textContent = Number(s.size).toFixed(1) + "×";
  $("colorMode").value = s.colorMode;
  $("color").value = s.color;
  $("color").style.opacity = s.colorMode === "custom" ? 1 : 0.45;

  QUICK.forEach((c) => {
    const b = document.createElement("button");
    b.className = "sw";
    b.type = "button";
    b.title = c;
    b.style.background = c;
    b.addEventListener("click", () => {
      $("color").value = c;
      $("colorMode").value = "custom";
      $("color").style.opacity = 1;
      chrome.storage.sync.set({ color: c, colorMode: "custom" });
    });
    $("swatches").appendChild(b);
  });
  $("colorMode").addEventListener("change", (e) => {
    $("color").style.opacity = e.target.value === "custom" ? 1 : 0.45;
    chrome.storage.sync.set({ colorMode: e.target.value });
  });
  $("color").addEventListener("input", (e) => {
    $("colorMode").value = "custom";
    $("color").style.opacity = 1;
    chrome.storage.sync.set({ color: e.target.value, colorMode: "custom" });
  });

  $("enabled").addEventListener("change", (e) => {
    chrome.storage.sync.set({ enabled: e.target.checked });
    setTimeout(refresh, 400);
  });
  $("mode").addEventListener("change", (e) => chrome.storage.sync.set({ mode: e.target.value }));
  $("style").addEventListener("change", (e) => chrome.storage.sync.set({ style: e.target.value }));
  $("size").addEventListener("input", (e) => {
    $("sizeVal").textContent = Number(e.target.value).toFixed(1) + "×";
    chrome.storage.sync.set({ size: Number(e.target.value) });
  });

  $("earlier").addEventListener("click", async () => renderStatus(await toTab({ type: "lw:nudge", delta: 0.5 })));
  $("later").addEventListener("click", async () => renderStatus(await toTab({ type: "lw:nudge", delta: -0.5 })));
  $("resetOffset").addEventListener("click", async () => renderStatus(await toTab({ type: "lw:resetOffset" })));

  async function doSearch() {
    const q = $("query").value.trim();
    if (!q) return;
    renderStatus({ onYouTubeVideo: true, status: "searching", title: q });
    renderStatus(await toTab({ type: "lw:search", query: q }));
  }
  $("searchBtn").addEventListener("click", doSearch);
  $("query").addEventListener("keydown", (e) => { if (e.key === "Enter") doSearch(); });

  if (tabId == null) {
    document.querySelectorAll(".row, .search").forEach((n) => n.classList.add("disabled"));
    $("enabled").closest("label").classList.remove("disabled");
  }
  refresh();
  setInterval(refresh, 1500);
}

init();
