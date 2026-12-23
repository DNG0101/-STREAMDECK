import {rememberCopy,readCopy,forgetCopy} from "./copy-store.js?v=tv21direct";
import {matchesPassword,updateInvite,publicTV,shareGroup,validSuffix,account,removeAccount,register,validName,watchAccount} from "./accounts.js?v=tv20copy";
import {voicePanel} from "./voice.js?v=tv11speech";
import {normalize} from "./voice-commands.js?v=tv11speech";
import { setupNavigation } from "./navigation.js?v=tv11speech";
import { host } from "./link.js?v=tv19login";

export function adjacent(list, current, step) {
  const i = list.indexOf(current);
  if (i < 0) return step > 0 ? list[0] : list.at(-1);
  return list[(i + step + list.length) % list.length];
}

// Keep two distinct channel selections, independent of the active directory filter.
export function rememberChannel(state, channel) {
  if (state.selectedChannel !== channel) {
    state.previousChannel = state.selectedChannel;
    state.selectedChannel = channel;
  }
}
export function jumpTarget(state) {
  const previous = state.previousChannel;
  return previous && previous !== state.selectedChannel &&
    state.channels[previous.number - 1] === previous &&
    (!state.favoriteMode || state.favorites.includes(previous.id)) ? previous : null;
}

const $ = id => document.getElementById(id);
// Keep playlist URLs on the player and bound the size of every data message.
export function channelPage(state, request) {
  const size = 24;
  const query = String(request.query || "").slice(0, 80).trim().toLocaleLowerCase();
  const terms = query.split(/\s+/);
  const numeric = /^#?\d+$/.test(query);
  const favorites = new Set(state.favorites);
  const matches = state.channels.filter(c => {
    if ((state.favoriteMode || request.favorites) && !favorites.has(c.id)) return false;
    if (numeric) return c.number === Number(query.replace("#",""));
    return terms.every(term => c.searchText.includes(term));
  });
  const last = Math.max(0, Math.ceil(matches.length / size) - 1);
  const page = Number.isSafeInteger(request.page) ? Math.max(0, Math.min(last, request.page)) : 0;
  const offset = page * size;
  const items = matches.slice(offset, offset + size).map(c => ({
    number: c.number, name: c.name.slice(0,100), group: (c.group || "").slice(0,40),
    favorite: favorites.has(c.id)
  }));
  return { type: "channels", playlistVersion:state.playlistVersion, requestId: request.requestId, version: state.directoryVersion || 0,
    count: matches.length, offset, page, last, items };
}

export function modeChannels(state) {
  return state.favoriteMode ? state.favoriteChannels : state.channels;
}

export function setupControls(state, play, setMode, setFavorite) {
  const stage = $("stage"), field = $("number"), pair = $("pairPhone");
  let video = $("videoPlayer"), audio, gain, level = 100, link;
  let overlayTimer, digitTimer, hideTimer, digits = "";
  let phoneVoice=false, source, audioRequest=0, voice;
  const root = document.documentElement;
  const inSession = () => document.fullscreenElement === root;
  const full = () => stage.classList.contains("expanded");
  const nativePiP = () => document.pictureInPictureElement === video || video.webkitPresentationMode === "picture-in-picture";
  function nativeMethod() {
    if (document.pictureInPictureEnabled && video.requestPictureInPicture) return "standard";
    try {
      if (video.webkitSetPresentationMode && video.webkitSupportsPresentationMode?.("picture-in-picture")) return "webkit";
    } catch {}
    return null;
  }
  async function exitNative() {
    if (document.pictureInPictureElement === video) await document.exitPictureInPicture();
    else if (video.webkitPresentationMode === "picture-in-picture") video.webkitSetPresentationMode("inline");
  }
  const miniPiP = () => stage.classList.contains("mini-player");
  const pipMode = () => nativePiP() ? "native" : miniPiP() ? "window" : "off";
  let pipBusy = false, pipGeneration = 0;
  const pairLabel = pair.textContent;
  let pairingStartedFullscreen = false;
  const enterDisplay = () => root.requestFullscreen({ navigationUI: "hide" });
  const button = action => stage.querySelector('[data-act="' + action + '"]');
  function refresh(note = "") {
    const channel = state.selectedChannel;
    const starred = !!channel && state.favorites.includes(channel.id);
    button("mode").textContent = state.favoriteMode ? "★ Favourite mode" : "Local mode";
    button("mode").setAttribute("aria-pressed", String(state.favoriteMode));
    button("star").disabled = !channel;
    button("star").textContent = starred ? "★" : "☆";
    button("star").setAttribute("aria-pressed", String(starred));
    const volume = video.muted ? "Muted" : level + "%";
    button("mute").textContent = volume;
    button("boost").classList.toggle("active", level > 100);
    button("full").textContent = full() ? "⛶ Exit" : "⛶ Fullscreen";
    const previous = jumpTarget(state);
    button("pip").textContent = pipMode() === "off" ? "PiP" : "Exit PiP";
    button("pip").setAttribute("aria-pressed", String(pipMode() !== "off"));
    button("popout").hidden = !miniPiP() || !nativeMethod() || !video.videoWidth;
    button("toggle").textContent = video.paused ? "Play" : "Pause";
    $("moveMini").hidden = !miniPiP();
    $("browse").hidden = full() || miniPiP();
    button("jump").title = previous ? "Return to #" + previous.number + " " + previous.name : "No previous channel yet";
    field.placeholder = channel ? "#" + channel.number : "CH #";
    link?.send({ wakeName:voice?.name, name: channel?.name.slice(0, 160), number: channel?.number,
      version: state.directoryVersion || 0, total: modeChannels(state).length,
      favoriteMode: state.favoriteMode, starred, playlistVersion:state.playlistVersion, digits, volume, full: full(), nativeScreen: inSession(), paused: video.paused,
      pip: pipMode(), previousNumber: previous?.number, note });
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
      ++audioRequest;
      if (video.volume < 1 || level <= 100) {
        level = Math.round(video.volume * 100);
        if (gain) gain.gain.value = 1;
      }
      refresh();
    };
    video.onplaying = video.onpause = () => {resumeOutput();refresh();};
    video.addEventListener("loadedmetadata", () => refresh());
    video.addEventListener("webkitpresentationmodechanged", () => {
      if (nativePiP()) stage.classList.remove("expanded", "mini-player");
      resize();
    });
    video.addEventListener("enterpictureinpicture", () => {
      stage.classList.remove("expanded", "mini-player");
      resize();
    });
    video.addEventListener("leavepictureinpicture", () => refresh());
  }
  observe();
  // A MediaElementSource stays attached forever. Replace that element before
  // loading another provider, so ordinary non-CORS playback keeps its audio.
  function resetAudio() {
    ++audioRequest;
    if (!source) return false;
    if (nativePiP()) {
      // Native PiP belongs to the old video element; preserve a usable window
      // if changing provider requires replacing an audio-boosted element.
      stage.classList.add("mini-player");
      exitNative().catch(() => {});
    }
    const fresh = video.cloneNode(false);
    fresh.removeAttribute("crossorigin");
    fresh.volume = video.volume;
    fresh.muted = video.muted;
    video.onvolumechange = video.onplaying = video.onpause = null;
    video.replaceWith(fresh);
    video = fresh;
    source.disconnect();
    source=null;
    gain?.disconnect();
    $("stereo").setAttribute("aria-pressed","false");
    $("stereo").textContent="TV stereo";
    gain = null;
    level = Math.round(video.volume * 100);
    observe();
    refresh();
    return true;
  }
  // Only a user request for boost or stereo can attach Web Audio. Ordinary
  // playback stays native, including providers without CORS permission.
  async function volume(target,stereoOnly=false) {
    const request=++audioRequest;
    target=Math.min(200,Math.max(0,target));
    const current=video, token=state.playbackToken;
    const valid=()=>request===audioRequest && current===video && token===state.playbackToken;
    if ((target>100 || stereoOnly) && !gain) {
      const src=video.currentSrc;
      if(!src || !video.readyState) return notify("Wait for the channel to start");
      if(new URL(src).origin!==location.origin && !video.crossOrigin)
        return notify("This provider only supports original audio. Try an alternate audio track.");
      const oldLevel=video.volume, wasMuted=video.muted;
      try {
        if(!audio || audio.state==="closed") audio=new AudioContext();
        if(audio.state!=="running") {
          if(!navigator.userActivation?.isActive) return notify("Tap the audio control on the player once");
          await audio.resume();
        }
        if(!valid() || gain || oldLevel!==video.volume || wasMuted!==video.muted) return;
        if(audio.state!=="running") return notify("Audio unavailable. Try again on the player.");
        const node=audio.createGain();
        node.channelCount=2;
        node.channelCountMode="explicit";
        node.channelInterpretation="speakers";
        node.connect(audio.destination);
        try {
          source=audio.createMediaElementSource(video);
          source.connect(node);
        } catch(error) {
          node.disconnect();
          if(source) {
            source.disconnect();
            source.connect(audio.destination);
          }
          throw error;
        }
        gain=node;
        $("stereo").setAttribute("aria-pressed","true");
        $("stereo").textContent="Original audio";
      } catch {
        if(valid()) notify("Stereo processing unavailable on this browser");
        return;
      }
    }
    if(stereoOnly) return notify("TV stereo on");
    video.muted=false;
    video.volume=Math.min(target,100)/100;
    if(gain)gain.gain.value=Math.max(1,target/100);
    level=target>100?target:Math.round(video.volume*100);
    notify("Volume "+level+"%");
  }
  function mute(value) {
    ++audioRequest;
    video.muted=value;
    notify(value?"Muted":level+"%");
  }
  $("stereo").onclick=()=>{
    if(source && state.selectedChannel) return play(state.selectedChannel);
    volume(level,true);
  };
  function resumeOutput(){
    if(source && audio?.state==="suspended" && !video.paused)audio.resume().catch(()=>{});
  }
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)resumeOutput();});
  stage.addEventListener("pointerdown",resumeOutput);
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
  function resetPiP() {
    pipGeneration++;
    stage.classList.remove("mini-player");
    if (nativePiP()) exitNative().catch(() => {});
    refresh();
  }
  function showMini() {
    stage.classList.remove("expanded", "quiet");
    stage.classList.add("mini-player");
    resize();
    notify("Floating video · PiP");
  }
  async function togglePiP(remote = false, popout = false) {
    if (pipBusy) return;
    pipBusy = true;
    const generation = ++pipGeneration;
    try {
      if (nativePiP()) {
        await exitNative();
        notify("PiP off");
        return;
      }
      if (miniPiP() && !popout) {
        stage.classList.remove("mini-player");
        resize();
        notify("PiP off");
        return;
      }
      if (!state.selectedChannel || !$("playlistProgress").hidden) return notify("Play a channel before using PiP");
      // Only a direct player click can reliably grant native PiP activation.
      // The phone can always open an in-page floating player instead.
      const method = nativeMethod();
      if (!remote && method &&
          video.readyState >= 1 && video.videoWidth > 0) {
        const current = video;
        try {
          if (method === "standard") await current.requestPictureInPicture();
          else {
            current.webkitSetPresentationMode("picture-in-picture");
            if (!nativePiP()) await new Promise(resolve => setTimeout(resolve, 400));
          }
          if (!nativePiP()) throw new Error("Native PiP did not open");
          if (generation !== pipGeneration || current !== video) {
            if (document.pictureInPictureElement === current) await document.exitPictureInPicture();
            return;
          }
          stage.classList.remove("expanded", "mini-player");
          resize();
          notify("Picture-in-picture on");
          return;
        } catch { /* Unsupported, denied or unavailable: keep the floating player. */ }
      }
      if (generation === pipGeneration) showMini();
    } catch { notify("PiP could not be changed"); }
    finally { pipBusy = false; }
  }
  async function fullscreen() {
    if (pipMode() !== "off") {
      pipGeneration++;
      stage.classList.remove("mini-player");
      if (nativePiP()) await exitNative().catch(() => {});
    }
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
  const entries=new Map();
  function showPending(){
    const out=$("pending");
    const value=[...entries.values()].at(-1)?.digits||digits;
    out.hidden=!value;
    out.textContent=value?"CH "+value:"";
    for(const animation of out.getAnimations?.()||[])animation.currentTime=0;
  }
  function clearPhone(device){
    const entry=entries.get(device);
    if(!entry)return;
    clearTimeout(entry.timer);
    entries.delete(device);
    showPending();
  }
  function phoneEntry(device,data){
    let value=entries.get(device)?.digits||"";
    if(data.action==="digit"){
      if(!Number.isInteger(data.number)||data.number<0||data.number>9)return;
      value=(value+data.number).slice(0,7);
    }else value=data.action==="erase"?value.slice(0,-1):"";
    clearPhone(device);
    if(value){
      const timer=setTimeout(()=>{
        clearPhone(device);
        command("tune",Number(value),true);
        refresh();
      },4000);
      entries.set(device,{digits:value,timer});
    }
    showPending();
    refresh();
  }
  function cancelEntry() {
    clearTimeout(digitTimer);
    digits = field.value = "";
    showPending();
  }
  function enter(value) {
    cancelEntry();
    digits = field.value = value.replace(/[^0-9]/g, "").slice(0, 7);
    if (digits) {
      const out = $("pending");
      out.textContent = "CH " + digits;
      out.hidden = false;
      for (const animation of out.getAnimations?.() || []) animation.currentTime = 0;
      digitTimer = setTimeout(() => command("tune", Number(digits)), 4000);
    }
    refresh();
  }
  function command(action, number, remote = false) {
    switch (action) {
      case "mode": return setMode(!state.favoriteMode);
      case "star":
        if (state.selectedChannel) setFavorite(state.selectedChannel, !state.favorites.includes(state.selectedChannel.id));
        return;
      case "digit":
        if (Number.isInteger(number) && number >= 0 && number <= 9) enter(digits + number);
        return;
      case "erase": return enter(digits.slice(0, -1));
      case "clear": return enter("");
      case "next": case "prev": case "tune": case "jump": {
        cancelEntry();
        field.blur();
        if (!$("playlistProgress").hidden) return notify("Playlist loading…");
        const channel = action === "tune"
          ? Number.isSafeInteger(number) && state.channels[number - 1]
          : action === "jump" ? jumpTarget(state)
          : adjacent(modeChannels(state), state.selectedChannel, action === "next" ? 1 : -1);
        if (state.favoriteMode && !state.favoriteChannels.length) return notify("No favourites yet. Star channels in Local mode.");
        if (state.favoriteMode && channel && !state.favorites.includes(channel.id))
          return notify("Choose a favourite or switch to Local mode");
        if (!channel) return notify(action === "jump" ? "No previous channel yet" : action === "tune" ? "Choose channel 1–" + state.channels.length : "No channels in this view");
        play(channel);
        break;
      }
      case "down": case "up": volume(level + (action === "up" ? 5 : -5)); break;
      case "boost": volume(Math.max(100, level) + 25); break;
      case "mute": mute(!video.muted); break;
      case "full": return fullscreen();
      case "pip": return togglePiP(remote);
      case "popout": if (!remote) togglePiP(false, true); break;
      case "play": if (video.paused) command("toggle"); break;
      case "pause": video.pause(); break;
      case "toggle":
        if (!state.selectedChannel) return command("next");
        if (video.paused) video.play().catch(() => notify("Press play on the player"));
        else video.pause();
        break;
    }
  }
  stage.querySelectorAll("[data-act]").forEach(b => b.onclick = () => command(b.dataset.act));
  $("moveMini").onclick = () => {
    const corners = ["br","bl","tl","tr"];
    stage.dataset.corner = corners[(corners.indexOf(stage.dataset.corner || "br") + 1) % corners.length];
  };
  setupNavigation(stage, command, reveal);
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
      ["ArrowLeft","down"],["+", "up"],["-", "down"],["m","mute"],["f","full"],["p","pip"],["j","jump"]]).get(e.key.toLowerCase().length === 1 ? e.key.toLowerCase() : e.key);
    if (action) {
      e.preventDefault();
      if (!e.repeat || ["up","down"].includes(action)) command(action);
    }
  }, true);
  async function spoken(intent,remote=false) {
    if (!intent || typeof intent.action!=="string") return;
    cancelEntry();
    const {action,number,query}=intent;
    const valid=Number.isSafeInteger(number) && number>=0 && number<=200;
    switch(action) {
      case "muteOn": case "muteOff":
        return mute(action==="muteOn");
      case "unboost": if (level>100) return volume(100); return notify("Boost already off");
      case "normal": return volume(100);
      case "minimum": return volume(0);
      case "setVolume": case "setBoost":
        if (!valid || (action==="setVolume" ? number>100 : number<100))
          return notify(action==="setVolume"?"Use volume 0–100":"Use boost 100–200");
        return volume(number);
      case "raise": case "lower":
        if (valid) return volume(level+(action==="raise"?number:-number));
        return notify("Use a smaller volume step");
      case "fullOn": case "fullOff":
        if (full()!==(action==="fullOn")) return fullscreen();
        return notify(full()?"Already fullscreen":"Already in the directory");
      case "pipOn": case "pipOff":
        if ((pipMode()!=="off")!==(action==="pipOn")) return togglePiP(remote);
        return notify(pipMode()==="off"?"PiP already off":"PiP already active");
      case "move":
        if (miniPiP()) $("moveMini").click();
        else notify("Move is available for floating video");
        return;
      case "tvOn": case "tvOff":
        if (root.classList.contains("tv")!==(action==="tvOn")) $("tvMode").click();
        return notify(root.classList.contains("tv")?"TV mode":"Desktop controls");
      case "favourites": case "local":
        setMode(action==="favourites");
        return notify(state.favoriteMode?"Favourite mode":"Local mode");
      case "save": case "remove": {
        const selected=number===undefined ? state.selectedChannel :
          Number.isSafeInteger(number) && state.channels[number-1];
        if (!selected) return notify("Choose a valid channel");
        return setFavorite(selected,action==="save");
      }
      case "retry":
        if (!state.selectedChannel) return notify("Select a channel first");
        return command("tune",state.selectedChannel.number,remote);
      case "find": case "search": case "list": {
        if (action!=="list" && (typeof query!=="string" || query.length>80 || !query)) return;
        if (action==="find") {
          const list=modeChannels(state);
          const exact=list.filter(c=>normalize(c.name)===normalize(query));
          const candidates=exact.length ? exact : list.filter(c=>normalize(c.name).includes(normalize(query)));
          if (candidates.length===1) return command("tune",candidates[0].number,remote);
        }
        if(full()) await fullscreen();
        setMode(state.favoriteMode);
        $("searchInput").value=query||"";
        $("searchInput").dispatchEvent(new Event("input"));
        $("browse").click();
        return;
      }
      case "next": case "prev": case "jump": case "tune": case "pause": case "play": case "boost":
        return command(action,number,remote);
    }
  }
  voice=voicePanel({
    owner(active) {
      if (active) {
        phoneVoice=false;
        link?.send({type:"voiceOff"});
      }
      refresh();
    },
    wake:()=>{},
    perform:spoken
  });
  function releasePhone(device) {
    if(!device||phoneVoice===device)phoneVoice=false;
  }
  const dialog = $("pairing");
  function roster(rows,onlineLimit,savedLimit){
    const count=rows.filter(row=>row.online).length;
    pair.textContent=rows.length>1?"Phones · "+count:rows.length?count?"Forget phone":"Forget phone · waiting":pairLabel;
    pair.title=rows.length>1?"Manage connected phones":"";
    $("remoteCount").textContent=count+" of "+onlineLimit+" connected · "+rows.length+" of "+savedLimit+" saved";
    $("forgetAll").hidden=!rows.length;
    $("forgetAll").textContent="Forget all phones";
    $("addPhone").disabled=count>=onlineLimit||rows.length>=savedLimit;
    $("deviceList").replaceChildren(...rows.map(row=>{
      const item=document.createElement("div"),name=document.createElement("strong");
      item.dataset.phone=row.device.slice(0,6);
      name.textContent=row.label+(row.quick?" · Link":"")+" · "+(row.blocked?"Paused":row.online?"Connected":"Offline");
      name.title="Phone "+item.dataset.phone;
      item.append(name);
      const action=(text,fn)=>{
        const b=document.createElement("button");
        b.className="button button-quiet";
        b.textContent=text;
        b.onclick=fn;
        item.append(b);
        return b;
      };
      action("Rename",()=>{
        const input=document.createElement("input");
        input.value=row.label;
        input.maxLength=32;
        input.setAttribute("aria-label","Phone name");
        item.replaceChildren(input);
        action("Save",()=>link.edit(row.device,{label:input.value}));
        action("Cancel",()=>link.edit(row.device,{}));
        input.select();
      });
      action(row.blocked?"Resume":"Disconnect",()=>link.edit(row.device,{blocked:!row.blocked}));
      const revoke=action("Forget",()=>{
        if(revoke.textContent==="Confirm")link.remove(row.device);
        else revoke.textContent="Confirm";
      });
      return item;
    }));
  }
  function connect(restore) {
    return host({
      roster,error:notify,
      digits:device=>entries.get(device)?.digits||"",
      offline(device){clearPhone(device);releasePhone(device);},
      listing(message){$("listingState").textContent=message;},
      available:notify,
      ready(saved,qr) {
        if(qr&&dialog.open)dialog.close();
        notify(saved ? "Phone connected" : "Phone connected for this tab only");
      },
      waiting(message) {pair.title=message;},
      receive(data,device) {
        if(["digit","erase","clear"].includes(data.action))return phoneEntry(device,data);
        if(["next","prev","tune","jump","voice"].includes(data.action))clearPhone(device);
        if(data.action==="groupState"){
          if(["play","pause","muteOn","muteOff","fullOn","fullOff","pipOn","pipOff"].includes(data.value))
            return spoken({action:data.value},true);
          return;
        }
        if (data.action==="voiceOwner") {
          if (data.active===true) {
            voice.stop("Phone microphone selected");
            if(phoneVoice&&phoneVoice!==device)link.send({type:"voiceOff"},phoneVoice);
            phoneVoice=device;
          } else releasePhone(device);
          return;
        }
        if (data.action==="voiceWake") {
          // Older remotes send wake events. Never alter programme audio for them.
          return;
        }
        if (data.action==="voice") {
          if (phoneVoice===device && !voice.active) return spoken(data.intent,true);
          return;
        }
        if (data.action === "setMode") {
          if (typeof data.enabled === "boolean") setMode(data.enabled);
          return;
        }
        if (data.action === "favorite") {
          const channel = Number.isSafeInteger(data.number) && state.channels[data.number - 1];
          if (!channel || data.playlistVersion !== state.playlistVersion || typeof data.enabled !== "boolean")
            return notify("Playlist changed. Choose again.");
          return setFavorite(channel, data.enabled);
        }
        if (data.action === "channels") {
          if (Number.isSafeInteger(data.requestId)) link.send(channelPage(state, data),device);
          return;
        }
        if (data.action === "tune" && data.version !== undefined && data.version !== state.directoryVersion)
          return notify("Channel list changed. Choose again.");
        return command(data.action, data.number, true);
      },
      ended(reason) {
        releasePhone();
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
  if(!link)roster([],10,25);
  const settings=$("accountDialog"),save=$("saveAccount"),remove=$("removeAccount");
  $("remoteAddress").textContent=$("remoteAddress").href;
  let settingsRevision=0,copyPassword="";
  function showCopyMode(value){
    copyPassword=value;
    $("copySetup").hidden=!!value;
    $("linkPassword").disabled=!!value;
    $("linkPassword").required=!value;
    $("forgetCopy").hidden=!value;
    $("copyInvite").disabled=false;
  }
  function passwordFromInput(value,profile){
    try{
      const url=new URL(value);
      const fields=new URLSearchParams(url.hash.slice(1));
      if(url.origin===location.origin&&url.pathname===new URL("./remote.html",location.href).pathname&&
         fields.get("user")===profile.name&&fields.has("password"))return fields.get("password");
    }catch{}
    return value;
  }
  function renderSettings(){
    const revision=++settingsRevision;
    const profile=account();
    resetInvite();
    copyPassword="";
    $("copyInvite").disabled=true;
    $("copySetup").hidden=$("forgetCopy").hidden=true;
    if(profile)readCopy(profile).catch(()=>"").then(value=>{
      if(settingsRevision===revision&&settings.open)showCopyMode(value);
    });
    $("linkUser").textContent=profile?.name||"";
    $("passwordLinkForm").reset();
    $("revokeInvite").hidden=!profile?.inviteKey;
    $("accountForm").hidden=!!profile;
    $("accountInfo").hidden=!profile;
    $("activeId").textContent=profile?profile.name+(profile.tag?" · "+profile.tag:""):"";
    $("shareExisting").checked=validSuffix(profile?.suffix);
    $("shareExisting").disabled=!validSuffix(profile?.tag);
    $("legacyHint").hidden=!profile||validSuffix(profile.tag);
    $("publicTV").textContent="";
    if(profile)publicTV(profile).then(label=>{
      if(revision===settingsRevision)$("publicTV").textContent=label;
    }).catch(()=>{if(revision===settingsRevision)$("publicTV").textContent="TV ID unavailable";});
    $("accountNote").textContent="";
    remove.textContent="Remove ID";
    save.disabled=false;
  }
  $("shareExisting").onchange=async e=>{
    e.target.disabled=true;
    try{
      const profile=await shareGroup(e.target.checked);
      link?.enable(profile);
      renderSettings();
    }catch{
      renderSettings();
      $("accountNote").textContent="Could not update the public suffix. Check browser storage.";
    }
  };
  $("playerSettings").onclick=()=>{
    renderSettings();
    settings.showModal();
    if(!account()&&!link?.paired)$("playerId").focus();
  };
  $("closeAccount").onclick=()=>{resetInvite();settings.close();};
  let copyRevision=0;
  function resetInvite(){
    copyRevision++;
    $("manualInvite").value="";
    $("manualInvite").hidden=true;
    $("inviteStatus").textContent="";
    $("revokeInvite").textContent="Revoke key link";
  }
  function lengthRule(){
    const min=$("allowShort").checked?6:8;
    $("playerPassword").minLength=min;
    $("playerPassword").placeholder="At least "+min+" characters";
  }
  $("allowShort").onchange=lengthRule;
  $("linkPassword").oninput=resetInvite;
  settings.onclose=()=>{
    settingsRevision++;
    copyPassword="";
    $("accountForm").reset();
    lengthRule();
    $("keyOptions").open=false;
    $("passwordLinkForm").reset();
    resetInvite();
  };
  async function copyURL(url,revision){
    const valid=()=>settings.open&&revision===copyRevision;
    try{
      await navigator.clipboard.writeText(url.href);
      if(valid())$("inviteStatus").textContent="Copied. Send only to trusted phones.";
    }catch{
      if(!valid())return;
      const field=$("manualInvite");
      field.value=url.href;
      field.hidden=false;
      field.select();
      $("inviteStatus").textContent="Copy the selected private link.";
    }
  }
  $("passwordLinkForm").onsubmit=async e=>{
    e.preventDefault();
    resetInvite();
    $("keyOptions").open=false;
    const profile=account(),revision=copyRevision;
    const password=copyPassword||passwordFromInput($("linkPassword").value,profile);
    const remember=!copyPassword&&$("rememberCopy").checked;
    $("passwordLinkForm").reset();
    try{
      if(!profile)return;
      const matched=copyPassword||await matchesPassword(profile,password);
      if(revision!==copyRevision||!settings.open)return;
      if(!matched){
        $("inviteStatus").textContent="Password does not match this TV.";
        return;
      }
      const url=new URL("./remote.html",location.href);
      url.hash=new URLSearchParams({user:profile.name,password}).toString();
      const copied=copyURL(url,revision);
      if(remember){
        try{
          await rememberCopy(profile,password);
          if(settings.open&&revision===copyRevision)showCopyMode(password);
        }catch{
          await copied;
          if(settings.open&&revision===copyRevision)$("inviteStatus").textContent+=" Could not remember the password in this browser.";
          return;
        }
      }
      await copied;
    }catch{
      if(revision===copyRevision)$("inviteStatus").textContent="Unable to verify this TV password.";
    }
  };
  $("forgetCopy").onclick=async()=>{
    const profile=account();
    if(!profile)return;
    resetInvite();
    const revision=copyRevision;
    try{
      await forgetCopy(profile);
      if(revision!==copyRevision||!settings.open)return;
      showCopyMode("");
      $("rememberCopy").checked=false;
      $("inviteStatus").textContent="Saved copy removed. Existing links still work.";
    }catch{$("inviteStatus").textContent="Could not remove the copy. Check browser storage.";}
  };
  $("copyKey").onclick=async()=>{
    $("passwordLinkForm").reset();
    resetInvite();
    let profile;
    try{
      profile=updateInvite(true);
      link?.enable(profile);
      $("revokeInvite").hidden=false;
    }catch{
      $("inviteStatus").textContent="Could not save the link. Check browser storage.";
      return;
    }
    const url=new URL("./remote.html?v=tv19login",location.href);
    url.hash=new URLSearchParams({join:"1",user:profile.name,tv:profile.target,key:profile.inviteKey}).toString();
    await copyURL(url,copyRevision);
  };
  $("revokeInvite").onclick=()=>{
    if($("revokeInvite").textContent==="Revoke key link"){
      resetInvite();
      $("revokeInvite").textContent="Confirm revocation";
      $("inviteStatus").textContent="This also disconnects all phones paired with this link.";
      return;
    }
    try{
      const profile=updateInvite(false);
      link?.enable(profile);
      renderSettings();
      $("inviteStatus").textContent="Link revoked. Copy again to create a new link.";
    }catch{$("inviteStatus").textContent="Could not revoke the link. Check browser storage.";}
  };
  $("accountForm").onsubmit=async e=>{
    e.preventDefault();
    const name=$("playerId").value.trim();
    if(save.disabled||account())return;
    if(!validName(name)){
      $("accountNote").textContent="Use 3–32 letters, numbers, dots, hyphens or underscores. Start with a letter or number.";
      return;
    }
    if(!window.RTCPeerConnection||!crypto.randomUUID||!crypto.subtle||!window.WebAssembly){
      $("accountNote").textContent="This browser cannot host password sign-in.";return;
    }
    save.disabled=true;
    $("accountNote").textContent="Preparing sign-in…";
    try{
      const password=$("playerPassword").value,remember=$("saveCopy").checked;
      const profile=await register(name,password,link?.target,$("shareNew").checked,$("allowShort").checked);
      if(remember)await rememberCopy(profile,password).catch(()=>{});
      $("accountForm").reset();
      $("listingState").textContent="Starting discovery…";
      if(link)link.enable(profile);
      else link=connect(true);
      renderSettings();
    }catch{
      save.disabled=false;
      $("accountNote").textContent="Could not save your ID. Check browser storage and reload.";
    }
  };
  remove.onclick=async()=>{
    if(remove.textContent==="Remove ID"){remove.textContent="Confirm removal";return;}
    const profile=account();
    try{
      if(profile)await forgetCopy(profile).catch(()=>{});
      if(account()?.target!==profile?.target)return;
      removeAccount();
    }catch{$("accountNote").textContent="Could not remove this ID.";return;}
    link?.close("Remote ID removed",true,true);
    renderSettings();
  };
  watchAccount(()=>{
    const profile=account();
    if(link?.named && profile?.target!==link.target)link.close("Remote settings changed in another tab",false,true);
    else if(profile)link?.enable(profile);
    renderSettings();
  });
  $("forgetAll").onclick=()=>{
    if($("forgetAll").textContent!=="Confirm forget all"){
      $("forgetAll").textContent="Confirm forget all";
      if(account()?.inviteKey)$("inviteStatus").textContent="This will also revoke the remote link.";
      return;
    }
    if(account()?.inviteKey){
      try{link?.enable(updateInvite(false));}
      catch{$("inviteStatus").textContent="Cannot revoke the link. Check browser storage.";return;}
    }
    link?.close();
    renderSettings();
  };
  $("addPhone").onclick=()=>{settings.close();pairPhone();};
  pair.onclick=()=>{
    if(link?.size>1)return $("playerSettings").click();
    if(link?.paired)return link.close();
    return pairPhone();
  };
  async function pairPhone(){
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

    if (!dialog.showModal || !window.RTCPeerConnection || !crypto.randomUUID) {
      notify("Phone pairing needs a browser with WebRTC and secure pairing support.");
      return;
    }
    dialog.showModal();
    dialog.onclose = () => { link?.cancelQR(); if (!link?.paired&&!link?.named) link?.close(); };
    if(link)link.qr().catch(()=>{ $("pairStatus").textContent="Unable to show pairing code"; });
    else link = connect(false);
  };
  function audioReady() {
    try { audio ||= new AudioContext(); audio.resume().catch(() => {}); } catch {}
  }
  return { refresh, resetAudio, resetPiP, cancelEntry, changed() {
    cancelEntry();
    const ch = state.selectedChannel;
    notify("#" + ch.number + "  " + ch.name);
  } };
}
