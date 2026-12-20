import { join } from "./link.js?v=tv3";
const $ = id => document.getElementById(id);
const key = action => document.querySelector('[data-act="' + action + '"]');
const keys = document.querySelector("fieldset");
let digits = "", summary = "", timer;
function feedback(note) {
  clearTimeout(timer);
  $("feedback").textContent = digits ? "Channel " + digits : note || summary;
  if (note) timer = setTimeout(() => feedback(), 2200);
}
const link = join({
  ready() {
    keys.disabled = false;
    $("leave").hidden = false;
    $("status").textContent = "CONNECTED";
  },
  receive(state) {
    digits = state.digits || "";
    $("feedback").classList.toggle("entering", !!digits);
    $("now").textContent = state.number ? "#" + state.number + "  " + state.name : "Choose a channel";
    summary = state.total + " channels  ·  Volume " + state.volume;
    key("toggle").textContent = state.paused ? "Play" : "Pause";
    key("mute").textContent = state.volume === "Muted" ? "Unmute" : "Mute";
    key("full").textContent = state.full ? (state.nativeScreen ? "Directory" : "Exit window view") : "Fullscreen";
    feedback(state.note);
  },
  ended(reason) {
    clearTimeout(timer);
    keys.disabled = true;
    $("leave").hidden = true;
    $("now").textContent = "Phone remote";
    $("status").textContent = "DISCONNECTED";
    $("feedback").textContent = reason;
  }
});
$("leave").onclick = () => link.close("Scan a new code to reconnect.");
window.addEventListener("pagehide", () => link?.close());
keys.onclick = e => {
  const button = e.target.closest("button");
  if (!button || !link?.connected) return;
  const action = button.dataset.act;
  if (action) return link.send({ action });
  const value = button.textContent;
  if (/^\d$/.test(value)) link.send({action: "digit", number: Number(value)});
  else link.send({action: value === "⌫" ? "erase" : "clear"});
};
