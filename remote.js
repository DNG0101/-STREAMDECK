import { join } from "./link.js";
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
    $("now").textContent = state.number ? "#" + state.number + "  " + state.name : "Choose a channel";
    summary = state.total + " channels  ·  Volume " + state.volume;
    key("toggle").textContent = state.paused ? "Play" : "Pause";
    key("mute").textContent = state.volume === "Muted" ? "Unmute" : "Mute";
    key("full").textContent = state.full ? "Exit screen" : "Fill screen";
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
  if (action) {
    digits = "";
    link.send({ action });
  } else if (button.textContent === "Go") {
    if (!digits) return feedback("Enter a channel number");
    link.send({ action: "tune", number: Number(digits) });
    digits = "";
  } else if (button.textContent === "⌫") digits = digits.slice(0, -1);
  else digits = (digits + button.textContent).slice(-7);
  feedback();
};
