import {voicePanel} from "./voice.js?v=tv11speech";
import {presence} from "./presence.js?v=tv19login";
import {directory,group,savedGroup} from "./group.js?v=tv19login";
import {validName,groupTag,publicTV,sharedSuffix} from "./accounts.js?v=tv19login";
import { join,openInvite } from "./link.js?v=tv19login";
const passwordFragment=hash=>/^#(?:user|password)=/.test(hash);
let incoming=passwordFragment(location.hash)||location.hash.startsWith("#join=")?location.hash:"";
if(incoming)history.replaceState(null,"",location.pathname+location.search);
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
  if (passwordFragment(location.hash)||location.hash.startsWith("#join=")||/^#[a-f0-9]{32}\.[a-f0-9]{32}$/.test(location.hash)) location.reload();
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
let link,stopDiscovery,selected,listing="",signing=false,adding=false,attempt=0;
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
    if(signing||(!adding&&link?.connected))return;
    if(adding)rows=rows.filter(row=>row.name===link?.name&&!link.has(row.target));
    $("scanState").textContent=rows.length?message:"Looking for active players… Keep the player open.";
    const signature=JSON.stringify(rows);
    if(listing===signature)return;
    listing=signature;
    const groups=directory(rows);
    selected=groups.find(row=>row.key===selected?.key);
    if(!selected){
      selected=null;
      $("loginForm").hidden=true;
      $("remotePassword").value="";
    }
    $("playerList").replaceChildren(...groups.map(row=>{
      const button=document.createElement("button");
      button.type="button";
      button.dataset.count=row.members.size;
      button.disabled=true;
      button.textContent=row.name+" · Loading TV IDs…";
      Promise.all([...row.members.values()].map(publicTV)).then(labels=>{
        const count=labels.length>1?"\n"+labels.length+" TVs":"";
        button.textContent=[...new Set(labels)].sort().join("\n")+count;
        button.disabled=false;
      }).catch(()=>{button.textContent=row.name+" · TV IDs unavailable";});
      button.setAttribute("aria-pressed",String(selected?.key===row.key));
      button.onclick=()=>{
        selected=row;
        for(const other of $("playerList").children)other.setAttribute("aria-pressed",String(button===other));
        $("chosenPlayer").textContent="Password for "+row.name+(row.suffix?" · "+row.suffix:"");
        $("loginForm").hidden=false;
        $("remotePassword").value="";
        $("remotePassword").focus();
      };
      return button;
    }));
  });
}
$("rescan").onclick=scan;
function stopScan(){
  stopDiscovery?.();
  stopDiscovery=null;
  adding=false;
  $("players").hidden=true;
  $("remotePassword").value="";
  $("findMore").textContent="Add TVs";
}
$("findMore").onclick=()=>{
  if(adding)return stopScan();
  adding=true;
  $("findMore").textContent="Cancel";
  scan();
};
$("loginForm").onsubmit=async e=>{
  e.preventDefault();
  if(!selected||signing||(link&&!adding))return;
  const password=$("remotePassword").value;
  $("remotePassword").value="";
  if(!password)return;
  const row=selected,token=++attempt;
  signing=true;
  stopScan();
  if(!link){
    $("leave").hidden=false;
    $("leave").textContent="Cancel";
    $("feedback").textContent="Checking your password…";
    $("status").textContent="CONNECTING";
  }
  try{
    const tag=await groupTag(row.name,password);
    const suffix=await sharedSuffix(row.name,tag);
    if(token!==attempt)return;
    if(row.suffix&&row.suffix!==suffix){
      signing=false;
      if(link)return feedback("Password does not match this group.");
      return callbacks.ended("Password does not match this group.");
    }
    if(link&&tag!==link.tag){
      signing=false;
      return feedback("Use the password for the current group.");
    }
    if(link)signing=false;
    else link=group({name:row.name,tag},callbacks);
    link.add(row.members.values(),password);
  }catch{
    if(token!==attempt)return;
    signing=false;
    if(link)feedback("Unable to add TVs.");
    else callbacks.ended("Unable to sign in. Check browser support and try again.");
  }
};
const callbacks={
  switchSource(){
    guide.close();
    version=undefined;
    requestId++;
  },
  count(name,tag,online,total,pending){
    $("groupInfo").hidden=false;
    $("groupCount").textContent=online+" of "+total+(total===1?" TV":" TVs")+" connected"+(pending?" · Checking "+pending:"");
    $("groupName").textContent=name+" · "+tag;
    $("findMore").disabled=!!pending;
    $("leave").textContent="Forget group";
  },
  waiting(message) {
    voice.disconnect();
    guide.close();
    clearTimeout(timer);
    keys.disabled = true;
    $("leave").hidden = false;
    $("status").textContent = "RECONNECTING";
    $("feedback").textContent = message + " Keep the player open.";
  },
  ready(saved,grouped=false) {
    signing=false;
    if(!adding)stopScan();
    $("leave").textContent=grouped?"Forget group":"Forget player";
    $("leave").hidden=false;
    keys.disabled = false;
    $("leave").hidden = false;
    $("status").textContent = saved ? "CONNECTED" : "CONNECTED · THIS TAB ONLY";
  },
  receive(state) {
    if (state.type==="voiceOff") return voice.stop("Another microphone selected");
    if (state.wakeName) voice.pairedName(state.wakeName);
    if (state.type === "channels") return showPage(state);
    $("phoneCode").textContent=state.remoteId?"Phone "+state.remoteId:"";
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
    attempt++;
    stopScan();
    $("groupInfo").hidden=true;
    $("phoneCode").textContent="";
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
// Discover by exact ID. Each candidate must complete the normal OPAQUE login.
// Never pass a password to the discovery service or store it on the phone.
async function connectPassword(fragment){
  const token=++attempt;
  signing=true;
  $("leave").hidden=false;
  $("leave").textContent="Cancel";
  $("feedback").textContent="Finding matching TVs…";
  const params=new URLSearchParams(fragment.slice(1));
  fragment="";
  const name=params.get("user");
  let password=params.get("password");
  if([...params].length!==2||!validName(name)||!password||password.length>128)
    return callbacks.ended("Invalid password link. Copy it again from TV settings.");
  params.delete("password");
  try{
    const tag=await groupTag(name,password);
    const suffix=await sharedSuffix(name,tag);
    if(attempt!==token)return;
    let settle;
    const timeout=setTimeout(()=>{
      if(attempt===token)callbacks.ended("No matching TV found. Keep the TV open and check the link.");
    },25000);
    const stop=presence(null,rows=>{
      if(token!==attempt)return;
      clearTimeout(settle);
      const sameName=rows.filter(row=>row.name===name);
      if(!sameName.length)return;
      const candidates=sameName.filter(row=>!row.suffix||row.suffix===suffix);
      settle=setTimeout(()=>{
        if(token!==attempt)return;
        if(!candidates.length)return callbacks.ended("No matching group. Check the password link.");
        const pw=password;
        stopScan();
        $("feedback").textContent="Connecting to "+name+"…";
        const existing=remembered?.name===name&&remembered.tag===tag?remembered.members:[];
        link=group({name,tag,members:existing},callbacks);
        link.add(candidates,pw);
      },800);
    });
    stopDiscovery=()=>{
      password="";
      clearTimeout(timeout);
      clearTimeout(settle);
      stop();
    };
  }catch{
    if(token===attempt)callbacks.ended("Unable to open password link. Try signing in manually.");
  }
}
const remembered=savedGroup();
const qr=/^#[a-f0-9]{32}\.[a-f0-9]{32}$/.test(location.hash);
function restore(){
  if(incoming){
    const fragment=incoming;
    incoming="";
    if(passwordFragment(fragment)){
      connectPassword(fragment);
      return;
    }
    $("feedback").textContent="Connecting to the TV in your link…";
    return openInvite(callbacks,fragment);
  }
  if(qr)return join(callbacks);
  try{if(localStorage.getItem("streamdeck:remote:v4:phone"))return join(callbacks);}catch{}
  return remembered?group(remembered,callbacks):join(callbacks);
}
link=restore();
$("leave").onclick = () => link?link.close("Select an active player or scan a pairing code."):callbacks.ended("Sign-in cancelled.");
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
