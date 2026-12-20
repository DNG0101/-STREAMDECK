import { join } from "./link.js?v=tv5pip";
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
const link = join({
  waiting(message) {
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
  const action = button.dataset.act;
  if (action) return link.send({ action });
  const value = button.textContent;
  if (/^\d$/.test(value)) link.send({action: "digit", number: Number(value)});
  else link.send({action: value === "⌫" ? "erase" : "clear"});
};
