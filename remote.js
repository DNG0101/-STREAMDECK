import {voicePanel} from "./voice.js?v=tv11speech";
import {presence} from "./presence.js";
import { join,signIn } from "./link.js?v=tv13login";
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
let starred = false, playlistVersion, scrollPosition = 0;
let requestId = 0, version, page = 0, favorites = false, current, searchTimer, timeout;
function loadPage(target = 0, delay = 0, preserve = false) {
  scrollPosition = preserve ? choices.scrollTop : 0;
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
  for (const row of choices.querySelectorAll("[data-number]")) row.setAttribute("aria-current", String(Number(row.dataset.number) === current));
}
function showPage(result) {
  if (!guide.open || result.requestId !== requestId) return;
  clearTimeout(timeout);
  page = result.page;
  $("previousPage").disabled = !page;
  $("nextPage").disabled = page >= result.last;
  $("count").textContent = result.count
    ? (result.offset + 1) + "–" + (result.offset + result.items.length) + " of " + result.count
    : favorites && !search.value ? "Tap All and star a channel to add it here." : "No channels found.";
  choices.replaceChildren();
  for (const item of result.items) {
    const row = document.createElement("button");
    row.dataset.number = item.number;
    const number = document.createElement("strong"), name = document.createElement("span");
    number.textContent = "#" + item.number;
    name.textContent = item.name;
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
    const entry = document.createElement("div"), star = document.createElement("button");
    star.className = "guide-star";
    star.setAttribute("aria-label", (item.favorite ? "Remove from favourites " : "Add to favourites ") + item.name);
    star.setAttribute("aria-pressed", String(item.favorite));
    star.textContent = item.favorite ? "★" : "☆";
    star.onclick = () => {
      if (link.connected) link.send({action:"favorite", number:item.number, enabled:!item.favorite, playlistVersion:result.playlistVersion});
    };
    entry.append(row, star);
    choices.append(entry);
  }
  highlight();
  choices.scrollTop = scrollPosition;
}
function scope(enabled) {
  if (link.connected) link.send({action:"setMode", enabled});
}
function syncMode(state) {
  const changed = favorites !== state.favoriteMode;
  favorites = !!state.favoriteMode;
  starred = !!state.starred;
  playlistVersion = state.playlistVersion;
  $("mode").textContent = favorites ? "★ Favourite mode" : "Local mode";
  $("mode").setAttribute("aria-pressed",String(favorites));
  $("star").textContent = starred ? "★ Saved" : "☆ Star";
  $("star").disabled = !current;
  $("star").setAttribute("aria-pressed",String(starred));
  if (changed) {
    page = 0;
    search.value = "";
  }
  $("allChannels").setAttribute("aria-pressed", String(!favorites));
  $("favorites").setAttribute("aria-pressed", String(favorites));
  return changed;
}
$("allChannels").onclick = () => scope(false);
$("favorites").onclick = () => scope(true);
$("done").onclick = () => guide.close();
$("previousPage").onclick = () => loadPage(page - 1);
$("nextPage").onclick = () => loadPage(page + 1);
search.oninput = () => loadPage(0, 160);
guide.onclose = () => { clearTimeout(searchTimer); clearTimeout(timeout); requestId++; };
const voice=voicePanel({
  phone:true,
  owner:active=>link?.send({action:"voiceOwner",active}),
  wake:active=>link?.send({action:"voiceWake",active}),
  perform(intent) {
    if (!link?.connected) return;
    if (intent.action==="list" || intent.action==="search") {
      if (!guide.open) guide.showModal();
      search.value=intent.query||"";
      loadPage();
      return;
    }
    if (guide.open) guide.close();
    link.send({action:"voice",intent});
  }
});
let link,stopDiscovery,selected,listing="",signing=false;
function scan(){
  stopDiscovery?.();
  $("players").hidden=false;
  $("scanState").textContent="Looking for active players…";
  listing="";
  $("playerList").replaceChildren();
  $("loginForm").hidden=true;
  selected=null;
  $("remotePassword").value="";
  stopDiscovery=presence(null,(rows,message)=>{
    if(signing||link?.connected)return;
    $("scanState").textContent=rows.length?message:"Looking for active players… Keep the player open.";
    const signature=JSON.stringify(rows);
    if(listing===signature)return;
    listing=signature;
    if(!rows.some(row=>row.target===selected?.target&&row.name===selected.name)){
      selected=null;
      $("loginForm").hidden=true;
      $("remotePassword").value="";
    }
    $("playerList").replaceChildren(...rows.map(row=>{
      const button=document.createElement("button");
      button.type="button";
      button.textContent=row.name+" · "+row.target.slice(0,6);
      button.setAttribute("aria-pressed",String(selected?.target===row.target));
      button.onclick=()=>{
        selected=row;
        for(const other of $("playerList").children)other.setAttribute("aria-pressed",String(button===other));
        $("chosenPlayer").textContent="Password for "+row.name;
        $("loginForm").hidden=false;
        $("remotePassword").value="";
        $("remotePassword").focus();
      };
      return button;
    }));
  });
}
$("rescan").onclick=scan;
$("loginForm").onsubmit=e=>{
  e.preventDefault();
  if(!selected||signing||link)return;
  const password=$("remotePassword").value;
  $("remotePassword").value="";
  if(!password)return;
  stopDiscovery?.();
  signing=true;
  $("players").hidden=true;
  $("leave").hidden=false;
  $("leave").textContent="Cancel";
  $("feedback").textContent="Checking your password…";
  $("status").textContent="CONNECTING";
  link=signIn(selected,password,callbacks);
};
const callbacks={
  waiting(message) {
    voice.disconnect();
    guide.close();
    clearTimeout(timer);
    keys.disabled = true;
    $("leave").hidden = false;
    $("status").textContent = "RECONNECTING";
    $("feedback").textContent = message + " Keep the player open.";
  },
  ready(saved) {
    signing=false;
    stopDiscovery?.();
    stopDiscovery=null;
    $("players").hidden=true;
    $("leave").textContent="Forget player";
    $("leave").hidden=false;
    keys.disabled = false;
    $("leave").hidden = false;
    $("status").textContent = saved ? "CONNECTED" : "CONNECTED · THIS TAB ONLY";
  },
  receive(state) {
    if (state.type==="voiceOff") return voice.stop("Player microphone selected");
    if (state.wakeName) voice.pairedName(state.wakeName);
    if (state.type === "channels") return showPage(state);
    current = state.number;
    const changed = syncMode(state);
    if (guide.open) {
      if (state.version !== version || changed) loadPage(page, 0, !changed);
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
    voice.disconnect();
    guide.close();
    awake.checked = false;
    syncLock();
    clearTimeout(timer);
    keys.disabled = true;
    $("leave").hidden = true;
    $("now").textContent = "Phone remote";
    $("status").textContent = "DISCONNECTED";
    $("feedback").textContent = reason;
    link=null;
    signing=false;
    $("leave").textContent="Forget player";
    scan();
  }
};
link=join(callbacks);
$("leave").onclick = () => link?.close("Select an active player or scan a pairing code.");
if (link) $("leave").hidden = false;
keys.onclick = e => {
  const button = e.target.closest("button");
  if (!button || !link?.connected) return;
  if (button.closest(".voice-buttons")) return;
  if (button.id === "mode") return scope(!favorites);
  if (button.id === "star") return link.send({action:"favorite", number:current, enabled:!starred, playlistVersion});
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
