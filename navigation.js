// The TV remote moves focus. Desktop arrow shortcuts remain available outside TV mode.
export function setupNavigation(stage, command, reveal) {
  const toggle = document.getElementById("tvMode");
  const root = document.documentElement;
  const directory = document.getElementById("channelList");
  const isTV = /smart[- ]?tv|tizen|web0s|webos|googletv|android tv|hbbtv|aft[a-z]+\b|netcast|viera/i.test(navigator.userAgent);
  function setTV(enabled) {
    root.classList.toggle("tv", enabled);
    toggle.setAttribute("aria-pressed", String(enabled));
    toggle.textContent = enabled ? "TV ✓" : "TV";
    if (enabled) focus(stage.querySelector('[data-act="toggle"]'));
  }
  function focus(node) {
    if (!node) return;
    node.focus({preventScroll:true});
    node.scrollIntoView({block:"nearest",inline:"nearest"});
  }
  const firstChannel = () => directory.querySelector(".selected") || directory.querySelector(".channel-item");
  function browse() {
    const node = firstChannel() || document.getElementById("searchInput");
    focus(node);
    if (!root.classList.contains("tv")) document.querySelector(".directory").scrollIntoView({block:"start"});
  }
  document.getElementById("browse").onclick = browse;
  document.getElementById("backPlayer").onclick = () => focus(stage.querySelector('[data-act="toggle"]'));
  toggle.onclick = () => setTV(!root.classList.contains("tv"));
  setTV(isTV);
  const keys = {ChannelUp:"next", ChannelDown:"prev", MediaTrackNext:"next",
    MediaTrackPrevious:"prev", MediaPlayPause:"toggle", MediaPlay:"play", MediaPause:"pause"};
  const selectors = "button:enabled, a[href], input:enabled, select:enabled, summary, .channel-item";
  function move(key) {
    const active = document.activeElement;
    const item = active.closest(".channel-item");
    if (item) {
      const star = active !== item;
      if (key === "ArrowRight" && !star) return focus(item.querySelector("button"));
      if (key === "ArrowLeft" && star) return focus(item);
      const neighbor = key === "ArrowDown" ? item.nextElementSibling :
        key === "ArrowUp" ? item.previousElementSibling : null;
      if (neighbor) return focus(star ? neighbor.querySelector("button") : neighbor);
      if (key === "ArrowDown") {
        const more = document.getElementById("loadMoreButton");
        if (!more.hidden) return focus(more);
        return;
      }
    }
    const area = stage.classList.contains("expanded") ? stage : document;
    if (active === document.body || !area.contains(active)) return focus(stage.querySelector('[data-act="toggle"]'));
    const horizontal = key === "ArrowRight" || key === "ArrowLeft";
    const sign = key === "ArrowDown" || key === "ArrowRight" ? 1 : -1;
    const a = active.getBoundingClientRect();
    let best, score = Infinity;
    const first = firstChannel();
    for (const node of area.querySelectorAll(selectors)) {
      if (node === active || node.closest("[hidden]")) continue;
      if (directory.contains(node) && node !== first) continue;
      const b = node.getBoundingClientRect();
      if (!b.width || !b.height) continue;
      const dx = (b.left+b.right-a.left-a.right)/2;
      const dy = (b.top+b.bottom-a.top-a.bottom)/2;
      const distance = sign * (horizontal ? dx : dy);
      if (distance < 4) continue;
      const cross = Math.abs(horizontal ? dy : dx);
      const cost = distance + 3*cross;
      if (cost < score) { score = cost; best = node; }
    }
    focus(best);
  }
  document.addEventListener("keydown", e => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || document.querySelector("dialog[open]")) return;
    if (e.key === "Escape" && stage.classList.contains("mini-player")) {
      e.preventDefault();
      command("pip");
      return;
    }
    if (e.target.closest("input,select,textarea,[contenteditable]")) {
      if (root.classList.contains("tv") && ["ArrowUp","ArrowDown"].includes(e.key) && e.target.tagName === "INPUT") {
        e.preventDefault();
        move(e.key);
      }
      return;
    }
    const action = Object.prototype.hasOwnProperty.call(keys,e.key) && keys[e.key];
    if (action) {
      e.preventDefault();
      if (!e.repeat) command(action);
      return;
    }
    if (!root.classList.contains("tv")) return;
    if (e.key.startsWith("Arrow")) {
      e.preventDefault();
      reveal();
      move(e.key);
    } else if (e.key === "Enter" && stage.classList.contains("quiet")) {
      e.preventDefault();
      reveal();
      focus(stage.querySelector('[data-act="toggle"]'));
    }
  }, true);
}
