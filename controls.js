import { host } from "./link.js?v=tv4b";

export function adjacent(list, current, step) {
  const i = list.indexOf(current);
  if (i < 0) return step > 0 ? list[0] : list.at(-1);
  return list[(i + step + list.length) % list.length];
}

const $ = id => document.getElementById(id);
export function setupControls(state, play) {
  const stage = $("stage"), field = $("number"), pair = $("pairPhone");
  let video = $("videoPlayer"), audio, gain, level = 100, link;
  let overlayTimer, digitTimer, hideTimer, digits = "";
  const root = document.documentElement;
  const inSession = () => document.fullscreenElement === root;
  const full = () => stage.classList.contains("expanded");
  const pairLabel = pair.textContent;
  let pairingStartedFullscreen = false;
  const enterDisplay = () => root.requestFullscreen({ navigationUI: "hide" });
  const button = action => stage.querySelector('[data-act="' + action + '"]');
  function refresh(note = "") {
    const channel = state.selectedChannel;
    const volume = video.muted ? "Muted" : level + "%";
    button("mute").textContent = volume;
    button("boost").classList.toggle("active", level > 100);
    button("full").textContent = full() ? "⛶ Exit" : "⛶ Fullscreen";
    field.placeholder = channel ? "#" + channel.number : "CH #";
    link?.send({ name: channel?.name.slice(0, 160), number: channel?.number,
      total: state.channels.length, digits, volume, full: full(), nativeScreen: inSession(), paused: video.paused, note });
  }
  function notify(text) {
    const out = $("osd");
    out.textContent = text;
    out.hidden = false;
    clearTimeout(overlayTimer);
    overlayTimer = setTimeout(() => out.hidden = true, 2200);
    refresh(text);
  }
  function observe() {
    video.onvolumechange = () => {
      if (video.volume < 1 || level <= 100) {
        level = Math.round(video.volume * 100);
        if (gain) gain.gain.value = 1;
      }
      refresh();
    };
    video.onplaying = video.onpause = () => refresh();
  }
  observe();
  // A MediaElementSource stays attached forever. Replace that element before
  // loading another provider, so ordinary non-CORS playback keeps its audio.
  function resetAudio() {
    if (!gain) return false;
    const fresh = video.cloneNode(false);
    fresh.removeAttribute("crossorigin");
    fresh.volume = video.volume;
    fresh.muted = video.muted;
    video.onvolumechange = video.onplaying = video.onpause = null;
    video.replaceWith(fresh);
    video = fresh;
    gain.disconnect();
    gain = null;
    level = Math.round(video.volume * 100);
    observe();
    refresh();
    return true;
  }
  async function volume(target) {
    target = Math.min(200, Math.max(0, target));
    if (target > 100 && !gain) {
      const src = video.currentSrc;
      if (!src) return notify("Play a channel before boosting");
      if (new URL(src).origin !== location.origin && !video.crossOrigin)
        return notify("Boost unavailable for this external stream. Use device volume.");
      const current = video, token = state.playbackToken;
      try {
        audio ||= new AudioContext();
        if (audio.state !== "running") {
          if (!navigator.userActivation?.isActive) return notify("Tap Boost on the player once");
          await audio.resume();
        }
        if (current !== video || token !== state.playbackToken || gain) return;
        const node = audio.createGain();
        node.connect(audio.destination);
        audio.createMediaElementSource(video).connect(node);
        gain = node;
      } catch { return notify("Audio boost unavailable in this browser"); }
    }
    video.muted = false;
    video.volume = Math.min(target, 100) / 100;
    if (gain) gain.gain.value = Math.max(1, target / 100);
    level = target > 100 ? target : Math.round(video.volume * 100);
    notify("Volume " + level + "%");
  }
  function reveal() {
    stage.classList.remove("quiet");
    clearTimeout(hideTimer);
    if (full()) hideTimer = setTimeout(() => {
      if (document.activeElement !== field) stage.classList.add("quiet");
    }, 3200);
  }
  // A phone message cannot supply browser user activation. Keep the whole
  // document fullscreen during pairing and swap only the player layout.
  function resize() {
    $("maximize").hidden = !full() || inSession() || !document.fullscreenEnabled;
    document.body.classList.toggle("cinema", full());
    reveal();
    refresh();
  }
  async function fullscreen() {
    if (full()) {
      stage.classList.remove("expanded");
      if (!link && inSession()) await document.exitFullscreen().catch(() => {});
    } else {
      if (!inSession() && document.fullscreenEnabled) {
        try { await enterDisplay(); } catch { /* Offer local activation below. */ }
      }
      stage.classList.add("expanded");
    }
    resize();
    if (full() && !inSession()) notify(document.fullscreenEnabled
      ? "Click the player’s full screen button to hide the address bar"
      : "Fullscreen unavailable in this browser");
  }
  $("maximize").onclick = () => enterDisplay().catch(() => notify("Fullscreen request declined"));
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement) {
      stage.classList.remove("expanded");
      pairingStartedFullscreen = false;
    }
    resize();
  });
  for (const e of ["pointermove", "pointerdown", "focusin", "focusout"]) stage.addEventListener(e, reveal);
  // One timer on the player keeps phone, keyboard and input edits in sync.
  function cancelEntry() {
    clearTimeout(digitTimer);
    digits = field.value = "";
    $("pending").hidden = true;
  }
  function enter(value) {
    cancelEntry();
    digits = field.value = value.replace(/[^0-9]/g, "").slice(0, 7);
    if (digits) {
      const out = $("pending");
      out.textContent = "CH " + digits;
      out.hidden = false;
      for (const animation of out.getAnimations()) animation.currentTime = 0;
      digitTimer = setTimeout(() => command("tune", Number(digits)), 4000);
    }
    refresh();
  }
  function command(action, number) {
    switch (action) {
      case "digit":
        if (Number.isInteger(number) && number >= 0 && number <= 9) enter(digits + number);
        return;
      case "erase": return enter(digits.slice(0, -1));
      case "clear": return enter("");
      case "next": case "prev": case "tune": {
        cancelEntry();
        field.blur();
        if (!$("playlistProgress").hidden) return notify("Playlist loading…");
        const channel = action === "tune"
          ? Number.isSafeInteger(number) && state.channels[number - 1]
          : adjacent(state.filteredChannels, state.selectedChannel, action === "next" ? 1 : -1);
        if (!channel) return notify(action === "tune" ? "Choose channel 1–" + state.channels.length : "No channels in this view");
        play(channel);
        break;
      }
      case "down": case "up": volume(level + (action === "up" ? 5 : -5)); break;
      case "boost": volume(Math.max(100, level) + 25); break;
      case "mute": video.muted = !video.muted; notify(video.muted ? "Muted" : level + "%"); break;
      case "full": fullscreen(); break;
      case "toggle":
        if (!state.selectedChannel) return command("next");
        if (video.paused) video.play().catch(() => notify("Press play on the player"));
        else video.pause();
        break;
    }
  }
  stage.querySelectorAll("[data-act]").forEach(b => b.onclick = () => command(b.dataset.act));
  field.oninput = () => enter(field.value);
  $("tune").onsubmit = e => {
    e.preventDefault();
    command("tune", Number(field.value));
    field.value = "";
    field.blur();
  };
  document.addEventListener("keydown", e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented || document.querySelector("dialog[open]") ||
        e.target.closest("input,textarea,select,[contenteditable]")) return;
    if (e.key === "Escape" && stage.classList.contains("expanded")) return command("full");
    if (/^\d$/.test(e.key)) {
      e.preventDefault();
      return enter(digits + e.key);
    }
    if (digits && (e.key === "Backspace" || e.key === "Delete")) {
      e.preventDefault();
      return command(e.key === "Backspace" ? "erase" : "clear");
    }
    if (digits && e.key === "Enter") {
      e.preventDefault();
      return command("tune", Number(digits));
    }
    const action = new Map([["ArrowUp","next"],["ArrowDown","prev"],["ArrowRight","up"],
      ["ArrowLeft","down"],["+", "up"],["-", "down"],["m","mute"],["f","full"]]).get(e.key.toLowerCase().length === 1 ? e.key.toLowerCase() : e.key);
    if (action) {
      e.preventDefault();
      if (!e.repeat || ["up","down"].includes(action)) command(action);
    }
  }, true);
  const dialog = $("pairing");
  function connect(restore) {
    return host({
      ready(saved) {
        if (dialog.open) dialog.close();
        pair.textContent = "Forget phone";
        pair.title = "Remove this saved pairing";
        notify(saved ? "Phone connected" : "Phone connected for this tab only");
      },
      waiting(message) {
        pair.textContent = "Forget phone · waiting";
        pair.title = message;
        cancelEntry();
      },
      receive: data => command(data.action, data.number),
      ended(reason) {
        cancelEntry();
        link = null;
        pair.textContent = pairLabel;
        pair.title = "";
        if (pairingStartedFullscreen && inSession()) {
          pairingStartedFullscreen = false;
          document.exitFullscreen().catch(() => {});
        }
        if (dialog.open) $("pairStatus").textContent = reason;
        else notify(reason);
      }
    }, restore);
  }
  link = connect(true);
  if (link) pair.textContent = "Forget phone · waiting";
  pair.onclick = async () => {
    if (link) return link.close();
    audioReady();
    if (!inSession() && document.fullscreenEnabled) {
      try {
        await enterDisplay();
        pairingStartedFullscreen = true;
      } catch { /* Keep pairing available if fullscreen is declined. */ }
    }
    $("screenHint").textContent = inSession()
      ? "Use Fullscreen on your phone to switch between video and the directory. Esc restores the browser."
      : "Browser fullscreen is off. You may need to click the player to hide the address bar.";

    dialog.showModal();
    dialog.onclose = () => { if (!link?.paired) link?.close(); };
    link = connect(false);
  };
  function audioReady() {
    try { audio ||= new AudioContext(); audio.resume().catch(() => {}); } catch {}
  }
  return { refresh, resetAudio, cancelEntry, changed() {
    cancelEntry();
    const ch = state.selectedChannel;
    notify("#" + ch.number + "  " + ch.name);
  } };
}
