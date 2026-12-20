import { join } from "./link.js?v=tv6list";
const $ = id => document.getElementById(id);
const key = action => document.querySelector('[data-act="' + action + '"]');
const keys = document.querySelector("fieldset");
let digits = "", summary = "", timer;
function feedback(note) {
  clearTimeout(timer);
  $("feedback").textContent = digits ? "Channel " + digits : note || summary;
  if (note) timer = setTimeout(() => feedback(), 2200);
}
let lock, requesting = false;
const awake = $("awake");
$("awakeLabel").hidden = !navigator.wakeLock;
async function syncLock() {
  if (!awake.checked || document.hidden) {
    await lock?.release().catch(() => {});
    lock = null;
    $("wakeText").textContent = "Keep screen awake";
    return;
  }
  if (lock || requesting) return;
  requesting = true;
  try {
    const next = await navigator.wakeLock.request("screen");
    if (!awake.checked || document.hidden) return await next.release();
    lock = next;
    $("wakeText").textContent = "Screen awake";
    next.onrelease = () => {
      if (lock !== next) return;
      lock = null;
      $("wakeText").textContent = "Keep screen awake";
      if (!document.hidden) awake.checked = false;
    };
  } catch {
    awake.checked = false;
    $("wakeText").textContent = "Screen lock unavailable";
  } finally { requesting = false; }
}
awake.onchange = syncLock;
document.addEventListener("visibilitychange", syncLock);
// A camera can reuse the existing tab and change only its URL fragment.
window.addEventListener("hashchange", () => {
  if (/^#[a-f0-9]{32}\.[a-f0-9]{32}$/.test(location.hash)) location.reload();
});
const guide = $("guide"), choices = $("choices"), search = $("findChannel");
let requestId = 0, version, page = 0, favorites = false, current, searchTimer, timeout;
function loadPage(target = 0, delay = 0) {
  clearTimeout(searchTimer);
  clearTimeout(timeout);
  const serial = ++requestId;
  choices.replaceChildren();
  $("previousPage").disabled = $("nextPage").disabled = true;
  $("count").textContent = "Loading channels…";
  searchTimer = setTimeout(() => {
    if (!guide.open || !link?.connected) return;
    link.send({action:"channels", requestId:serial, query:search.value, favorites, page:target});
    timeout = setTimeout(() => {
      $("count").textContent = "No response. Refresh the player and try again.";
    }, 8000);
  }, delay);
}
function highlight() {
  for (const row of choices.children) row.setAttribute("aria-current", String(Number(row.dataset.number) === current));
}
function showPage(result) {
  if (!guide.open || result.requestId !== requestId) return;
  clearTimeout(timeout);
  page = result.page;
  $("previousPage").disabled = !page;
  $("nextPage").disabled = page >= result.last;
  $("count").textContent = result.count
    ? (result.offset + 1) + "–" + (result.offset + result.items.length) + " of " + result.count
    : favorites && !search.value ? "Star a channel on the player to see it here." : "No channels found.";
  choices.replaceChildren();
  for (const item of result.items) {
    const row = document.createElement("button");
    row.dataset.number = item.number;
    const number = document.createElement("strong"), name = document.createElement("span");
    number.textContent = "#" + item.number;
    name.textContent = (item.favorite ? "★ " : "") + item.name;
    if (item.group) {
      const group = document.createElement("small");
      group.textContent = item.group;
      name.append(group);
    }
    row.append(number, name);
    row.onclick = () => {
      if (!link.connected) return;
      link.send({action:"tune", number:item.number, version:result.version});
      guide.close();
    };
    choices.append(row);
  }
  highlight();
  choices.scrollTop = 0;
}
function scope(onlyFavorites) {
  favorites = onlyFavorites;
  $("allChannels").setAttribute("aria-pressed", String(!favorites));
  $("favorites").setAttribute("aria-pressed", String(favorites));
  loadPage();
}
$("allChannels").onclick = () => scope(false);
$("favorites").onclick = () => scope(true);
$("done").onclick = () => guide.close();
$("previousPage").onclick = () => loadPage(page - 1);
$("nextPage").onclick = () => loadPage(page + 1);
search.oninput = () => loadPage(0, 160);
guide.onclose = () => { clearTimeout(searchTimer); clearTimeout(timeout); requestId++; };
const link = join({
  waiting(message) {
    guide.close();
    clearTimeout(timer);
    keys.disabled = true;
    $("leave").hidden = false;
    $("status").textContent = "RECONNECTING";
    $("feedback").textContent = message + " Keep the player open.";
  },
  ready(saved) {
    keys.disabled = false;
    $("leave").hidden = false;
    $("status").textContent = saved ? "CONNECTED" : "CONNECTED · THIS TAB ONLY";
  },
  receive(state) {
    if (state.type === "channels") return showPage(state);
    current = state.number;
    if (guide.open) {
      if (state.version !== version) loadPage();
      else highlight();
    }
    version = state.version;
    digits = state.digits || "";
    $("feedback").classList.toggle("entering", !!digits);
    $("now").textContent = state.number ? "#" + state.number + "  " + state.name : "Choose a channel";
    summary = state.total + " channels  ·  Volume " + state.volume;
    key("toggle").textContent = state.paused ? "Play" : "Pause";
    key("mute").textContent = state.volume === "Muted" ? "Unmute" : "Mute";
    key("full").textContent = state.full ? (state.nativeScreen ? "Directory" : "Exit window view") : "Fullscreen";
    const pip = state.pip === "native" || state.pip === "window";
    key("pip").textContent = pip ? "Exit PiP" : "PiP";
    key("pip").setAttribute("aria-pressed", String(pip));
    key("jump").textContent = state.previousNumber ? "Jump #" + state.previousNumber : "↶ Jump";
    key("jump").title = state.previousNumber ? "Return to channel " + state.previousNumber : "No previous channel yet";
    if (pip) summary += state.pip === "native" ? " · Native PiP" : " · Floating PiP";
    feedback(state.note);
  },
  ended(reason) {
    guide.close();
    awake.checked = false;
    syncLock();
    clearTimeout(timer);
    keys.disabled = true;
    $("leave").hidden = true;
    $("now").textContent = "Phone remote";
    $("status").textContent = "DISCONNECTED";
    $("feedback").textContent = reason;
  }
});
$("leave").onclick = () => link.close("Scan a new code to reconnect.");
if (link) $("leave").hidden = false;
keys.onclick = e => {
  const button = e.target.closest("button");
  if (!button || !link?.connected) return;
  if (button.id === "channels") {
    if (digits) link.send({action:"clear"});
    guide.showModal();
    loadPage(page);
    return;
  }
  const action = button.dataset.act;
  if (action) return link.send({ action });
  const value = button.textContent;
  if (/^\d$/.test(value)) link.send({action: "digit", number: Number(value)});
  else link.send({action: value === "⌫" ? "erase" : "clear"});
};
