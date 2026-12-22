import {watchTracks} from "./channel-audio.js?v=tv17shared";
import { favoriteStore } from "./favorites.js?v=tv11speech";
import { setupControls, rememberChannel } from "./controls.js?v=tv17shared";
let controls;
import { parseM3U, parseExtinf } from "./playlist-parser.js";

export { parseM3U, parseExtinf };

export const DEFAULT_PLAYLIST_URL = "https://iptv-org.github.io/iptv/index.m3u";
const MAX_RENDERED_CHANNELS = 200;
const RECENT_LIMIT = 12;
const PLAYLIST_TIMEOUT_MS = 15000;

const state = {
  playlistUrl: DEFAULT_PLAYLIST_URL,
  channels: [],
  filteredChannels: [],
  selectedChannel: null,
  previousChannel: null,
  selectedView: "all",
  selectedGroup: "all",
  searchTerm: "",
  visibleLimit: MAX_RENDERED_CHANNELS,
  favorites: [],
  favoriteMode: false,
  favoriteChannels: [],
  recent: [],
  hls: null,
  playbackToken: 0,
  lastError: "",
  localPlaylistText: "",
  parserWorker: null
};

export function filterChannels(channels, { search = "", group = "all", view = "all", favorites = [], recent = [] } = {}) {
  const terms = normalizeSearch(search).split(/\s+/).filter(Boolean);
  const favoriteSet = new Set(favorites);
  const recentSet = new Set(recent);
  return channels.filter((channel) => {
    const text = channel.searchText || [channel.name, channel.group, channel.country, channel.language, channel.category, channel.tvgId].join(" ").toLocaleLowerCase();
    return (!terms.length || terms.every((term) => text.includes(term)))
      && (group === "all" || channel.group === group)
      && (view !== "favorites" || favoriteSet.has(channel.id))
      && (view !== "recent" || recentSet.has(channel.id));
  });
}

export function classifyStream(url, pageProtocol = globalThis.location?.protocol || "https:") {
  let parsed;
  try { parsed = new URL(url, globalThis.location?.href || "https://localhost/"); } catch {
    return { kind: "invalid", protocol: "", extension: "", mixedContent: false };
  }
  const path = parsed.pathname.toLowerCase();
  const extension = path.includes(".") ? path.slice(path.lastIndexOf(".")) : "";
  const kind = extension === ".m3u8" || parsed.search.toLowerCase().includes(".m3u8") ? "hls"
    : [".mp4", ".m4v", ".mov"].includes(extension) ? "mp4"
    : [".webm", ".ogv"].includes(extension) ? "webm"
    : ["http:", "https:"].includes(parsed.protocol) ? "unknown-http" : "unsupported";
  return { kind, protocol: parsed.protocol, extension, mixedContent: pageProtocol === "https:" && parsed.protocol === "http:" };
}

export function isSafeHttpUrl(value) {
  try { return ["http:", "https:"].includes(new URL(value).protocol); } catch { return false; }
}

function qs(selector) { return document.querySelector(selector); }
function setText(selector, value) { const node = qs(selector); if (node) node.textContent = value; }

function bootstrap() {
  bindEvents();
  const library = qs("#library");
  function expand(open) {
    library.setAttribute("aria-expanded", String(open));
    library.textContent = open ? "Playlist ▴" : "Playlist ▾";
    qs("#playlistForm").hidden = qs(".helper-text").hidden = !open;
  }
  library.onclick = () => expand(qs("#playlistForm").hidden);
  expand(false);
  controls = setupControls(state, playChannel, setMode, setFavorite);
  window.addEventListener("storage", event => {
    if (!state.store || (event.key !== null && event.key !== state.store.key)) return;
    state.store.read();
    syncFavorites();
  });
  updateCounts();
  updateDiagnostics();
  const startupUrl = getStartupPlaylistUrl();
  qs("#playlistUrl").value = startupUrl || DEFAULT_PLAYLIST_URL;
  loadPlaylist(startupUrl || DEFAULT_PLAYLIST_URL);
}

function bindEvents() {
  qs("#playlistForm").addEventListener("submit", (event) => {
    event.preventDefault();
    loadPlaylist(qs("#playlistUrl").value.trim());
  });
  qs("#resetPlaylistButton").addEventListener("click", () => {
    qs("#playlistUrl").value = DEFAULT_PLAYLIST_URL;
    loadPlaylist(DEFAULT_PLAYLIST_URL);
  });
  qs("#playlistFile").addEventListener("change", (event) => {
    const [file] = event.target.files || [];
    if (file) loadPlaylistFile(file);
    event.target.value = "";
  });
  qs("#reloadButton").addEventListener("click", reloadCurrentPlaylist);
  qs("#searchInput").addEventListener("input", debounce((event) => {
    state.searchTerm = event.target.value;
    state.visibleLimit = MAX_RENDERED_CHANNELS;
    qs("#clearSearch").hidden = !state.searchTerm;
    renderDirectory();
  }, 120));
  qs("#clearSearch").addEventListener("click", () => {
    qs("#searchInput").value = "";
    state.searchTerm = "";
    qs("#clearSearch").hidden = true;
    renderDirectory();
  });
  qs("#groupSelect").addEventListener("change", (event) => {
    state.selectedGroup = event.target.value;
    state.visibleLimit = MAX_RENDERED_CHANNELS;
    renderDirectory();
  });
  document.querySelectorAll(".filter-tab").forEach((button) => button.addEventListener("click", () => {
    if (button.dataset.view !== "recent") return setMode(button.dataset.view === "favorites");
    state.selectedView = "recent";
    state.visibleLimit = MAX_RENDERED_CHANNELS;
    renderDirectory();
  }));
  qs("#loadMoreButton").addEventListener("click", () => {
    state.visibleLimit += MAX_RENDERED_CHANNELS;
    renderDirectory();
  });
  qs("#retryButton").addEventListener("click", () => state.selectedChannel && playChannel(state.selectedChannel));
  qs("#copyUrlButton").addEventListener("click", copySelectedUrl);
  qs("#dismissMessage").addEventListener("click", () => { qs("#playerMessage").hidden = true; });
  bindVideo();
  bindHeader();
}

function bindVideo() {
  qs("#videoPlayer").addEventListener("loadstart", () => showPlayerLoading(true, "Loading stream…"));
  qs("#videoPlayer").addEventListener("loadedmetadata", () => {
    showPlayerLoading(false);
    updateConnection("success", "Playing");
    setText("#playerEyebrow", "NOW PLAYING");
  });
  qs("#videoPlayer").addEventListener("playing", () => {
    showPlayerLoading(false);
    updateConnection("success", "Playing");
  });
  qs("#videoPlayer").addEventListener("waiting", () => showPlayerLoading(true, "Buffering stream…"));
  qs("#videoPlayer").addEventListener("error", () => handleMediaError(qs("#videoPlayer").error));
}

function bindHeader() {
  qs("#themeToggle").addEventListener("click", toggleTheme);
  qs("#aboutButton").addEventListener("click", () => qs("#aboutDialog").showModal());
  qs("#closeAbout").addEventListener("click", () => qs("#aboutDialog").close());
  qs("#closeAboutButton").addEventListener("click", () => qs("#aboutDialog").close());
}

async function loadPlaylist(url) {
  state.localPlaylistText = "";
  if (!isSafeHttpUrl(url)) {
    showPlaylistError("Enter a valid http:// or https:// playlist URL.");
    return;
  }
  const loadToken = ++state.playbackToken;
  state.playlistUrl = url;
  qs("#playlistUrl").value = url;
  setLoading(true, "Downloading playlist…");
  updateConnection("loading", "Loading");
  clearPlayer();
  try {
    const response = await fetchWithTimeout(url, PLAYLIST_TIMEOUT_MS);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    if (loadToken !== state.playbackToken) return;
    setLoading(true, "Parsing channels off the UI thread…");
    const channels = await parsePlaylistText(text, url);
    if (loadToken !== state.playbackToken) return;
    installPlaylist(channels, text, url, loadToken);
  } catch (error) {
    if (loadToken !== state.playbackToken) return;
    setLoading(false);
    state.channels = [];
    state.store = null;
    state.selectedChannel = state.previousChannel = null;
    syncFavorites();
    updateConnection("error", "Load failed");
    showPlaylistError(classifyPlaylistError(error));
  }
}

async function loadPlaylistFile(file) {
  const loadToken = ++state.playbackToken;
  setLoading(true, `Reading ${file.name}…`);
  updateConnection("loading", "Reading file");
  clearPlayer();
  try {
    const text = await file.text();
    if (loadToken !== state.playbackToken) return;
    setLoading(true, "Parsing channels off the UI thread…");
    const channels = await parsePlaylistText(text, "");
    if (loadToken !== state.playbackToken) return;
    installPlaylist(channels, text, "", loadToken, file.name);
  } catch {
    setLoading(false);
    state.channels = [];
    state.store = null;
    state.selectedChannel = state.previousChannel = null;
    syncFavorites();
    updateConnection("error", "File failed");
    showPlaylistError("The selected playlist file could not be read.");
  }
}

function installPlaylist(parsedChannels, sourceText, baseUrl, loadToken, sourceLabel = baseUrl) {
  const channels = prepareChannels(parsedChannels);
  if (!channels.length) throw new Error("The playlist contains no valid channel entries.");
  state.localPlaylistText = baseUrl ? "" : sourceText;
  state.playlistUrl = sourceLabel;
  state.channels = channels;
  state.store = favoriteStore((baseUrl ? "url:" : "file:") + sourceLabel, channels);
  state.favorites = state.store.ids();
  state.favoriteMode = false;
  state.playlistVersion = (state.playlistVersion || 0) + 1;
  updateModeChannels();
  state.directoryVersion = (state.directoryVersion || 0) + 1;
  state.selectedChannel = null;
  state.previousChannel = null;
  controls.resetPiP();
  qs("#playerEmpty").hidden = false;
  qs("#retryButton").disabled = qs("#copyUrlButton").disabled = true;
  setText("#playerTitle", "Choose a channel to begin");
  controls.cancelEntry();
  controls.refresh();
  state.selectedGroup = "all";
  state.selectedView = "all";
  state.searchTerm = "";
  state.visibleLimit = MAX_RENDERED_CHANNELS;
  qs("#searchInput").value = "";
  qs("#clearSearch").hidden = true;
  populateGroups();
  renderDirectory();
  setLoading(false);
  updateConnection("success", `${channels.length.toLocaleString()} channels`);
  setText("#playerEyebrow", "DIRECTORY READY");
  setText("#playerMeta", `${channels.length.toLocaleString()} channels loaded from ${sourceLabel || "local file"}.`);
  updateDiagnostics();
}

function reloadCurrentPlaylist() {
  if (state.localPlaylistText) {
    const token = ++state.playbackToken;
    setLoading(true, "Rebuilding local playlist…");
    clearPlayer();
    parsePlaylistText(state.localPlaylistText, "").then((channels) => {
      if (token !== state.playbackToken) return;
      installPlaylist(channels, state.localPlaylistText, "", token, state.playlistUrl);
    }).catch((error) => {
      setLoading(false);
      showPlaylistError(classifyPlaylistError(error));
    });
    return;
  }
  loadPlaylist(state.playlistUrl);
}

function prepareChannels(channels) {
  return channels.map((channel, index) => ({
    number: index + 1,
    ...channel,
    searchText: normalizeSearch([channel.name, channel.group, channel.country, channel.language, channel.category, channel.tvgId].join(" "))
  }));
}

function normalizeSearch(value) {
  return String(value || "").toLocaleLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function parsePlaylistText(text, baseUrl) {
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker("./parser-worker.js", { type: "module" });
    } catch {
      setTimeout(() => {
        try { resolve(parseM3U(text, baseUrl)); } catch (error) { reject(error); }
      }, 0);
      return;
    }
    const timeout = setTimeout(() => {
      worker.terminate();
      reject(new Error("The playlist parser timed out."));
    }, 30000);
    worker.onmessage = ({ data }) => {
      clearTimeout(timeout);
      worker.terminate();
      if (data?.type === "error") reject(new Error(data.message));
      else resolve(data.channels || []);
    };
    worker.onerror = () => {
      clearTimeout(timeout);
      worker.terminate();
      reject(new Error("The playlist parser stopped unexpectedly."));
    };
    worker.postMessage({ type: "parse", text, baseUrl });
  });
}

async function fetchWithTimeout(url, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try { return await fetch(url, { signal: controller.signal, mode: "cors", cache: "no-store" }); }
  catch (error) {
    if (error.name === "AbortError") throw new Error("The request timed out.");
    throw error;
  } finally { clearTimeout(timeout); }
}

function updateModeChannels() {
  const ids = new Set(state.favorites);
  state.favoriteChannels = state.channels.filter(channel => ids.has(channel.id));
}

function setMode(enabled) {
  state.favoriteMode = enabled;
  state.selectedView = enabled ? "favorites" : "all";
  state.selectedGroup = "all";
  state.searchTerm = "";
  state.visibleLimit = MAX_RENDERED_CHANNELS;
  qs("#searchInput").value = "";
  qs("#clearSearch").hidden = true;
  qs("#groupSelect").value = "all";
  controls.cancelEntry();
  state.directoryVersion = (state.directoryVersion || 0) + 1;
  renderDirectory();
  controls.refresh(enabled ? "Favourite mode" : "Local mode");
}

function renderDirectory() {
  document.querySelectorAll(".filter-tab").forEach(tab => {
    const active = tab.dataset.view === state.selectedView;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  });
  setText("#directoryHeading", state.favoriteMode ? "Favourite channels" : "All channels");
  state.filteredChannels = filterChannels(state.favoriteMode ? state.favoriteChannels : state.channels, {
    search: state.searchTerm, group: state.selectedGroup, view: state.selectedView,
    favorites: state.favorites, recent: state.recent
  });
  const list = qs("#channelList");
  const focused = document.activeElement;
  const oldRow = focused.closest(".channel-item");
  const oldIndex = oldRow ? Array.prototype.indexOf.call(list.children,oldRow) : -1;
  list.textContent = "";
  if (!state.filteredChannels.length) {
    const empty = document.createElement("div");
    empty.className = "list-placeholder";
    const icon = document.createElement("span"); icon.className = "placeholder-icon"; icon.textContent = state.channels.length ? "⌕" : "⌁";
    const message = document.createElement("p"); message.textContent = state.favoriteMode && !state.favorites.length ? "Switch to Local mode and star a channel to add it here." : state.channels.length ? "No channels match this view." : "Load a playlist to see channels.";
    empty.append(icon, message); list.append(empty);
  } else {
    const fragment = document.createDocumentFragment();
    state.filteredChannels.slice(0, state.visibleLimit).forEach((channel) => fragment.append(createChannelItem(channel)));
    list.append(fragment);
  }
  if (oldIndex >= 0 && document.documentElement.classList.contains("tv")) {
    const row = list.children[Math.min(oldIndex,list.children.length - 1)];
    const next = focused === oldRow ? row : row?.querySelector("button");
    (next?.matches(".channel-item,button") ? next : qs("#backPlayer")).focus({preventScroll:true});
  }
  qs("#loadMoreButton").hidden = state.filteredChannels.length <= state.visibleLimit;
  setText("#directorySummary", state.channels.length ? `${state.filteredChannels.length.toLocaleString()} result${state.filteredChannels.length === 1 ? "" : "s"}` : "No channels loaded");
  setText("#directoryStats", state.channels.length ? `${state.channels.length.toLocaleString()} total` : "");
  updateCounts();
}

function createChannelItem(channel) {
  const item = document.createElement("div");
  item.className = "channel-item" + (state.selectedChannel?.id === channel.id ? " selected" : "");
  item.setAttribute("role", "listitem");
  item.tabIndex = 0;
  item.setAttribute("aria-label", `Play channel ${channel.number} ${channel.name}`);
  item.addEventListener("click", () => playChannel(channel));
  item.addEventListener("keydown", (event) => {
    if (event.target === item && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      playChannel(channel);
    }
  });
  const logo = createLogo(channel, false);
  const copy = document.createElement("span"); copy.className = "channel-copy";
  const name = document.createElement("span"); name.className = "channel-name"; name.textContent = `#${channel.number}  ${channel.name}`;
  const subtitle = document.createElement("span"); subtitle.className = "channel-subtitle"; subtitle.textContent = [channel.group, channel.country || channel.language].filter(Boolean).join(" · ");
  copy.append(name, subtitle);
  const favorite = document.createElement("button");
  favorite.className = "favorite-button" + (state.favorites.includes(channel.id) ? " is-favorite" : "");
  favorite.type = "button"; favorite.textContent = state.favorites.includes(channel.id) ? "★" : "☆";
  favorite.setAttribute("aria-label", state.favorites.includes(channel.id) ? `Remove ${channel.name} from favorites` : `Add ${channel.name} to favorites`);
  favorite.addEventListener("click", (event) => { event.stopPropagation(); setFavorite(channel, !state.favorites.includes(channel.id)); });
  item.append(logo, copy, favorite);
  return item;
}

function createLogo(channel, large) {
  const logo = document.createElement("span");
  logo.className = `channel-logo${large ? " large" : ""}`;
  if (large) logo.id = "playerLogo";
  const fallback = document.createElement("span");
  fallback.textContent = channel.name.slice(0, 2).toUpperCase() || "TV";
  logo.append(fallback);
  if (isSafeHttpUrl(channel.logo)) {
    const image = document.createElement("img");
    image.src = channel.logo; image.alt = ""; image.loading = "lazy";
    image.addEventListener("error", () => { image.remove(); });
    logo.append(image);
  }
  return logo;
}

async function playChannel(channel) {
  if (!qs("#playlistProgress").hidden) return;
  if (state.favoriteMode && !state.favorites.includes(channel.id)) return showToast("Switch to Local mode to play this channel");
  const token = ++state.playbackToken;
  rememberChannel(state, channel);
  if (document.activeElement.closest(".channel-item") && !document.documentElement.classList.contains("tv") &&
      !qs("#stage").classList.contains("mini-player") && matchMedia("(max-width: 740px)").matches)
    qs("#stage").scrollIntoView({block:"start"});
  addRecent(channel.id);
  renderDirectory();
  clearPlayer();
  qs("#playerEmpty").hidden = true;
  qs("#videoPlayer").hidden = false;
  const currentLogo = qs("#playerLogo");
  if (currentLogo) currentLogo.replaceWith(createLogo(channel, true));
  setText("#playerEyebrow", "CONNECTING");
  setText("#playerTitle", `#${channel.number}  ${channel.name}`);
  controls.changed();
  setText("#playerMeta", [channel.group, channel.country, channel.language].filter(Boolean).join(" · ") || "External stream");
  qs("#retryButton").disabled = false;
  qs("#copyUrlButton").disabled = false;
  showPlayerError("", "");
  updateDiagnostics(channel);
  const stream = classifyStream(channel.url);
  if (stream.mixedContent) {
    showPlayerError("Mixed content", "This HTTP stream may be blocked because GitHub Pages runs over HTTPS.");
  }
  if (stream.kind === "unsupported" || stream.kind === "invalid") {
    showPlayerError("Unsupported protocol", "This URL uses a protocol that browser media elements cannot open. VLC supports more protocols.");
    updateConnection("error", "Unsupported");
    return;
  }
  showPlayerLoading(true, "Connecting to stream…");
  const video = qs("#videoPlayer");
  const nativeHls = video.canPlayType("application/vnd.apple.mpegurl");
  const HlsPlayer = stream.kind === "hls" && !nativeHls
    ? await getHlsPlayer()
    : null;
  if (token !== state.playbackToken) return;
  if (stream.kind === "hls" && !nativeHls && HlsPlayer?.isSupported()) {
    state.hls = new HlsPlayer({
      enableWorker: true,
      lowLatencyMode: false,
      startFragPrefetch: true,
      capLevelToPlayerSize: true,
      backBufferLength: 20,
      maxBufferLength: 60,
      maxMaxBufferLength: 120,
      maxBufferSize: 60 * 1000 * 1000,
      maxBufferHole: 0.5,
      liveSyncDurationCount: 3,
      liveMaxLatencyDurationCount: 10,
      manifestLoadingMaxRetry: 3,
      levelLoadingMaxRetry: 3,
      fragLoadingMaxRetry: 3
    });
    state.hls.on(HlsPlayer.Events.MANIFEST_PARSED, () => {
      if (token === state.playbackToken) startPlayback(video, token);
    });
    state.hls.on(HlsPlayer.Events.ERROR, (_event, data) => {
      if (token !== state.playbackToken || !data?.fatal) return;
      const title = data.type === HlsPlayer.ErrorTypes.NETWORK_ERROR ? "HLS network error" : data.type === HlsPlayer.ErrorTypes.MEDIA_ERROR ? "Unsupported codec" : "HLS playback error";
      showPlayerError(title, "The browser could not play this HLS stream. It may be offline, blocked by CORS, or use an unsupported codec.");
      updateConnection("error", "Stream unavailable");
    });
    stopTracks=watchTracks(video,state.hls,HlsPlayer.Events,qs("#audioTrack"));
    state.hls.loadSource(channel.url);
    state.hls.attachMedia(video);
  } else if (stream.kind !== "hls" || nativeHls) {
    stopTracks=watchTracks(video,null,null,qs("#audioTrack"));
    video.src = channel.url;
    video.load();
  } else {
    showPlayerError("HLS unavailable", "This browser has no native HLS support and the hls.js fallback could not load. Check the network connection or use Safari.");
    updateConnection("error", "Unsupported");
    showPlayerLoading(false);
    return;
  }
  if (stream.kind !== "hls" || nativeHls) {
    const ready=()=>startPlayback(video,token);
    video.addEventListener("canplay",ready,{once:true});
    cancelStart=()=>video.removeEventListener("canplay",ready);
  }
}

function startPlayback(video, token) {
  if (token !== state.playbackToken || !video.isConnected) return;
  video.play().catch((error) => {
    if (token !== state.playbackToken) return;
    if (error.name === "NotAllowedError") showPlayerError("Press play to start", "The browser blocked autoplay with sound. Use the native player controls.");
  });
}

let hlsLoadPromise;
async function getHlsPlayer() {
  if (globalThis.Hls) return globalThis.Hls;
  if (!hlsLoadPromise) hlsLoadPromise = new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/hls.js@1.5.15/dist/hls.min.js";
    script.async = true;
    script.onload = () => resolve(globalThis.Hls || null);
    script.onerror = () => {
      hlsLoadPromise = null;
      resolve(null);
    };
    document.head.append(script);
    setTimeout(() => {
      if (!globalThis.Hls) hlsLoadPromise = null;
      resolve(globalThis.Hls || null);
    }, 8000);
  });
  await hlsLoadPromise;
  return globalThis.Hls || null;
}

let stopTracks,cancelStart;
function clearPlayer() {
  cancelStart?.();
  stopTracks?.();
  cancelStart=stopTracks=null;
  if (state.hls) { state.hls.destroy(); state.hls = null; }
  const video = qs("#videoPlayer");
  video.pause();
  video.removeAttribute("src");
  video.load();
  if (controls.resetAudio()) bindVideo();
  showPlayerLoading(false);
  qs("#playerEmpty").hidden = Boolean(state.selectedChannel);
}

function handleMediaError(mediaError) {
  if (!state.selectedChannel) return;
  const code = mediaError?.code;
  const title = code === 3 ? "Unsupported codec" : code === 4 ? "Unsupported format" : "Stream unavailable";
  showPlayerError(title, "The stream may be offline, blocked by CORS, or incompatible with this browser. The same URL may still work in VLC.");
  updateConnection("error", "Stream unavailable");
  showPlayerLoading(false);
}

function showPlaylistError(message) {
  setLoading(false);
  setText("#directorySummary", "Playlist unavailable");
  showPlayerError("Playlist error", message);
}

function classifyPlaylistError(error) {
  if (error.message.includes("no valid")) return error.message;
  if (error.message.includes("timed out")) return "The playlist request timed out. Check the URL or try again.";
  if (/HTTP 4\d\d|HTTP 5\d\d/.test(error.message)) return `The playlist server returned ${error.message.replace("HTTP ", "HTTP ")}.`;
  return "The playlist could not be fetched. The server may be offline or may not allow browser CORS requests.";
}

function showPlayerError(title, message) {
  const banner = qs("#playerMessage");
  banner.hidden = !title;
  setText("#playerMessageTitle", title);
  setText("#playerMessageText", message);
  state.lastError = title ? `${title}: ${message}` : "";
  updateDiagnostics(state.selectedChannel);
}

function showPlayerLoading(visible, text = "Loading stream…") {
  qs("#playerLoading").hidden = !visible;
  setText("#playerLoadingText", text);
}

function setLoading(visible, text = "Loading playlist…") {
  qs("#playlistProgress").hidden = !visible;
  setText("#progressText", text);
  qs("#loadPlaylistButton").disabled = visible;
  qs("#reloadButton").disabled = visible;
}

function updateConnection(stateName, text) {
  const connection = qs("#connectionState");
  connection.dataset.state = stateName;
  setText("#connectionText", text);
}

function populateGroups() {
  const select = qs("#groupSelect");
  select.textContent = "";
  const all = document.createElement("option"); all.value = "all"; all.textContent = `All groups (${state.channels.length.toLocaleString()})`; select.append(all);
  const groupCounts = new Map();
  state.channels.forEach((channel) => {
    const group = channel.group || "Uncategorized";
    groupCounts.set(group, (groupCounts.get(group) || 0) + 1);
  });
  const groups = [...groupCounts.keys()].sort((a, b) => a.localeCompare(b));
  groups.forEach((group) => {
    const option = document.createElement("option"); option.value = group; option.textContent = `${group} (${groupCounts.get(group)})`; select.append(option);
  });
}

function getStartupPlaylistUrl() {
  try {
    const candidate = new URLSearchParams(globalThis.location.search).get("playlist");
    return candidate && isSafeHttpUrl(candidate) ? candidate : "";
  } catch { return ""; }
}

function updateCounts() {
  const allTab = document.querySelector('[data-view="all"] span');
  const favoritesTab = document.querySelector('[data-view="favorites"] span');
  if (allTab) allTab.textContent = state.channels.length.toLocaleString();
  if (favoritesTab) favoritesTab.textContent = state.favorites.length;
}

function syncFavorites(note = "") {
  state.favorites = state.store?.ids() || [];
  updateModeChannels();
  state.directoryVersion = (state.directoryVersion || 0) + 1;
  renderDirectory();
  controls.refresh(note);
}

function setFavorite(channel, enabled) {
  if (!state.store || state.channels[channel?.number - 1] !== channel) return;
  const saved = state.store.write(channel.id, enabled);
  const note = saved ? (enabled ? "Added to favourites" : "Removed from favourites") :
    "Browser storage unavailable. Changes apply to this tab only.";
  syncFavorites(note);
  if (!saved) showToast(note);
}

function addRecent(id) {
  state.recent = [id, ...state.recent.filter((item) => item !== id)].slice(0, RECENT_LIMIT);
}

async function copySelectedUrl() {
  if (!state.selectedChannel) return;
  try {
    await navigator.clipboard.writeText(state.selectedChannel.url);
    showToast("Stream URL copied");
  } catch { showToast("Clipboard access is unavailable"); }
}

function updateDiagnostics(channel = state.selectedChannel) {
  const grid = qs("#diagnosticsGrid");
  if (!grid) return;
  grid.textContent = "";
  const stream = channel ? classifyStream(channel.url) : null;
  const values = [
    ["Playlist", state.playlistUrl],
    ["Channel", channel?.name || "—"],
    ["Detected type", stream?.kind || "—"],
    ["Protocol", stream?.protocol || "—"],
    ["Native HLS", qs("#videoPlayer")?.canPlayType("application/vnd.apple.mpegurl") || "no"],
    ["hls.js", globalThis.Hls ? "available" : "not loaded"],
    ["Last error", state.lastError || "—"]
  ];
  values.forEach(([key, value]) => {
    const row = document.createElement("div");
    const label = document.createElement("span"); label.textContent = key;
    const data = document.createElement("span"); data.textContent = value;
    row.append(label, data); grid.append(row);
  });
}

function toggleTheme() {
  document.documentElement.classList.toggle("light");
}

function showToast(message) {
  const toast = qs("#toast");
  toast.textContent = message; toast.classList.add("show");
  setTimeout(() => toast.classList.remove("show"), 2200);
}

function debounce(callback, delay) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => callback(...args), delay); };
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", bootstrap);
}
