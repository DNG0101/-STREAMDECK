// Only rendezvous uses PeerJS. Commands travel directly over WebRTC.
import {options,presence} from "./presence.js?v=tv14groups";
import {account,challenge,verify,opaque} from "./accounts.js?v=tv14groups";
const $ = key => document.getElementById(key);
const id = () => crypto.randomUUID().replaceAll("-", "");
const valid = value => typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
const storageKey = role => "streamdeck:remote:v4:" + role;
function read(role) {
  try {
    const item = JSON.parse(localStorage.getItem(storageKey(role)));
    if (valid(item?.target) && valid(item?.secret)) return item;
  } catch {}
}
function remember(role, credentials) {
  try {
    localStorage.setItem(storageKey(role), JSON.stringify(credentials));
    return true;
  } catch { return false; }
}
function forget(role, target) {
  try {
    if (read(role)?.target === target) localStorage.removeItem(storageKey(role));
  } catch {}
}

// Prove possession in both directions. Never send the saved key to a peer
// just because it registered the same public ID while the player was offline.
const encode = value => new TextEncoder().encode(value);
async function proof(secret, message) {
  const key = await crypto.subtle.importKey("raw", encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encode(message));
  return btoa(String.fromCharCode(...new Uint8Array(signature)));
}

function session(role, credentials, callbacks, restored, record=null, password="", managed=false) {
  const player = role === "player";
  const { target } = credentials;
  if (!player) credentials.device ||= id();
  let stopListing,epoch=0;
  const attemptsByTime=[];
  const openingChannels=new Set();
  let named=!!record,qrTimer;
  const login=!!password;
  let peer, channel, pending, retry, deadline, heartbeat, opening;
  let closed = false, paused = false, attempts = 0, paired = restored;
  let lastSeen = Date.now(), lastTick = Date.now();
  const events = new AbortController();
  const listen = (node, name, fn) => node.addEventListener(name, fn, { signal: events.signal });
  const active = () => !closed && !paused;
  const connected = () => active() && !!channel?.open;

  function send(data) {
    if (!connected()) return;
    try { channel.send(data); } catch { lost(channel); }
  }
  function dispose() {
    clearTimeout(retry);
    clearTimeout(opening);
    retry = pending = channel = null;
    stopListing?.();
    stopListing=null;
    openingChannels.clear();
    const previous = peer;
    peer = null;
    previous?.destroy();
  }
  function finish(reason = "Pairing removed", inform = true, disable=false) {
    if (closed) return;
    if (inform) send({ forget: true });
    clearTimeout(qrTimer);
    epoch++;
    password="";
    if(named&&!disable){
      const old=channel;
      channel=null;
      delete credentials.device;
      credentials.secret=id();
      paired=false;
      forget(role,target);
      callbacks.available?.(reason);
      if(old)setTimeout(()=>old.close(),200);
      if(!peer?.open)schedule(true);
      return;
    }
    closed = true;
    stopListing?.();
    stopListing=null;
    events.abort();
    clearTimeout(deadline);
    clearInterval(heartbeat);
    if(!managed) forget(role, target);
    $("code")?.replaceChildren();
    callbacks.ended(reason);
    // Allow the final unpair packet to drain before closing the channel.
    setTimeout(dispose, 200);
  }
  function status() {
    if (paired || !player) callbacks.waiting?.(paired ? "Reconnecting automatically…" : "Connecting…");
    else if(named) callbacks.listing?.("Reconnecting player…");
  }
  function schedule(immediate = false) {
    if (!active() || connected() || pending || retry) return;
    status();
    const wait = immediate ? 0 : Math.min(15000, 750 * 2 ** Math.min(attempts++, 5));
    retry = setTimeout(() => {
      retry = null;
      if (!active() || connected() || pending) return;
      if (!peer || peer.destroyed || peer.disconnected) start();
      else if (peer.open && !player) dial(peer);
    }, wait);
  }
  function lost(conn) {
    if (!conn || (conn !== channel && conn !== pending)) return;
    if (channel === conn) channel = null;
    if (pending === conn) pending = null;
    conn.close();
    if(login&&!paired)return finish("Could not sign in. Check the password or try again.",false);
    schedule();
  }
  function accept(conn) {
    clearTimeout(qrTimer);
    clearTimeout(deadline);
    clearTimeout(retry);
    retry = pending = null;
    const old = channel;
    channel = conn;
    if (old && old !== conn) old.close();
    paired = true;
    attempts = 0;
    lastTick = lastSeen = Date.now();
    $("code")?.replaceChildren();
    if(managed) callbacks.ready(credentials);
    else callbacks.ready(remember(role, credentials));
  }

  function watch(conn, owner) {
    if(player && openingChannels.size>=8){conn.on("open",()=>conn.close());return;}
    openingChannels.add(conn);
    let lastSequence=0;
    const version=epoch;
    const nonce = id();
    let device, transcript, serverLoginState,clientLoginState,deviceKey, verified = false, busy = false;
    const fail=message=>{
      if(!player && pending===conn && !closed)finish(message,false);
      else conn.close();
    };
    const timeout = setTimeout(() => {
      openingChannels.delete(conn);
      if (conn !== channel) { conn.close(); lost(conn); }
    }, 25000);
    const current = () => active() && version===epoch && owner === peer && conn.open;
    // Bind first sign-in to both actual PeerJS endpoints. The resulting device
    // key is independently derived on each side and never sent or advertised.
    const context=()=>[target,player?conn.peer:owner.id,device,player?record.name:credentials.name].join(":");
    const derive=async key=>{
      const signed=await proof(key,"streamdeck-device-v1:"+context());
      return Array.from(atob(signed).slice(0,16),c=>c.charCodeAt(0).toString(16).padStart(2,"0")).join("");
    };
    if (!player) conn.on("open",async()=>{
      if(!current())return;
      if(!password)return conn.send({hello:nonce,device:credentials.device});
      try{
        device=credentials.device;
        const api=await opaque();
        if(!current())return;
        const start=api.client.startLogin({password});
        clientLoginState=start.clientLoginState;
        conn.send({login:start.startLoginRequest,device});
      }catch{fail("Password sign-in is unavailable in this browser.");}
    });
    conn.on("data", async data => {
      if (!current() || !data || typeof data !== "object") return;
      if (channel === conn) {
        lastSeen = Date.now();
        if (data.forget) return finish("Pairing removed on the other device", false);
        if (data.ping) return send({ pong: true });
        if(player && data.sequence!==undefined){
          if(!Number.isSafeInteger(data.sequence)||data.sequence<=lastSequence)return;
          lastSequence=data.sequence;
        }
        if (!data.pong) callbacks.receive(data);
        return;
      }
      if (busy || verified) return;
      busy = true;
      try {
        if(player && named && !transcript && !serverLoginState && typeof data.login==="string"){
          if(data.login.length>2048||!valid(data.device)||connected())return conn.close();
          const now=Date.now();
          while(attemptsByTime.length && now-attemptsByTime[0]>60000)attemptsByTime.shift();
          if(attemptsByTime.length>=10)return conn.close();
          attemptsByTime.push(now);
          device=data.device;
          const auth=await challenge(record,data.login);
          if(!current())return;
          serverLoginState=auth.serverLoginState;
          conn.send({loginResponse:auth.loginResponse});
          return;
        }
        if(!player && clientLoginState && !deviceKey){
          if(typeof data.loginResponse!=="string"||data.loginResponse.length>2048)return conn.close();
          const api=await opaque();
          if(!current())return;
          const result=api.client.finishLogin({clientLoginState,password,loginResponse:data.loginResponse});
          password="";
          clientLoginState=null;
          if(!result)return fail("Sign-in failed. Check the player and password.");
          deviceKey=await derive(result.sessionKey);
          const binding=await proof(deviceKey,"phone:"+context());
          if(current())conn.send({finish:result.finishLoginRequest,binding});
          return;
        }
        if(player && serverLoginState){
          if(typeof data.finish!=="string"||data.finish.length>2048)return conn.close();
          deviceKey=await derive(await verify(serverLoginState,data.finish));
          if(data.binding!==await proof(deviceKey,"phone:"+context()))return conn.close();
          const binding=await proof(deviceKey,"player:"+context());
          if(!current()||connected())return conn.close();
          credentials.device=device;
          credentials.secret=deviceKey;
          conn.send({accepted:true,binding});
        }else if(!player && deviceKey){
          if(data.accepted!==true||data.binding!==await proof(deviceKey,"player:"+context())||!current()||pending!==conn)return conn.close();
          credentials.secret=deviceKey;
        }else{
          if(!player && login && !paired)return conn.close();
        if (player && !transcript && valid(data.hello)) {
          device = data.device;
          if (!valid(device) || (credentials.device && credentials.device !== device)) return conn.close();
          transcript = [target, device, data.hello, nonce].join(".");
          const auth = await proof(credentials.secret, "player." + transcript);
          if (current()) conn.send({ nonce, auth });
          return;
        }
        if (!player && !transcript && valid(data.nonce)) {
          transcript = [target, credentials.device, nonce, data.nonce].join(".");
          if (data.auth !== await proof(credentials.secret, "player." + transcript)) return conn.close();
          const auth = await proof(credentials.secret, "phone." + transcript);
          if (current()) conn.send({ auth });
          return;
        }
        if (!transcript) return conn.close();
        if (player) {
          if (data.auth !== await proof(credentials.secret, "phone." + transcript)) return conn.close();
          if (!current() || (credentials.device && credentials.device !== device)) return conn.close();
          credentials.device = device;
          conn.send({ accepted: true });
        } else if (data.accepted !== true || pending !== conn) return conn.close();
        }
        openingChannels.delete(conn);
        verified = true;
        clearTimeout(timeout);
        accept(conn);
      } catch { fail("Sign-in failed. Check the player and password."); }
      finally { busy = false; }
    });
    const drop = () => { openingChannels.delete(conn); clearTimeout(timeout); lost(conn); };
    conn.on("close", drop);
    conn.on("error", drop);
  }
  function dial(owner) {
    if (!active() || pending || connected() || owner !== peer) return;
    try {
      pending = owner.connect(target, { reliable: true, serialization: "json" });
      watch(pending, owner);
    } catch { pending = null; schedule(); }
  }
  function start() {
    if (!active() || connected()) return;
    dispose();
    const owner = peer = new window.Peer(player ? target : id(), options);
    opening = setTimeout(() => {
      if (peer === owner && !owner.open && !connected()) { dispose(); schedule(); }
    }, 18000);
    owner.on("open", () => {
      if (owner !== peer || !active()) return;
      clearTimeout(opening);
      if (!player) dial(owner);
      else if (named) {
        if(!stopListing)stopListing=presence(record,(_,message)=>callbacks.listing?.(message));
      }
      else if (!paired) showCode(credentials).catch(() => finish("Unable to show pairing code"));
    });
    owner.on("connection", conn => {
      if (!player || owner !== peer || !active()) return conn.close();
      watch(conn, owner);
    });
    owner.on("call", call => call.close());
    owner.on("disconnected", () => {
      if(peer===owner){
        stopListing?.();stopListing=null;
        if(!connected())schedule();
      }
    });
    owner.on("error", error => {
      if (peer !== owner || connected()) return;
      if (error.type === "peer-unavailable") lost(pending);
      else if (owner.destroyed || owner.disconnected || !owner.open) {
        dispose();
        schedule();
      }
    });
  }
  function wake() {
    if (!active() || !window.Peer) return;
    if (connected()) {
      lastSeen = lastTick = Date.now();
      send({ ping: true });
      return;
    }
    clearTimeout(retry);
    retry = null;
    schedule(true);
  }
  listen(window, "online", wake);
  listen(document, "visibilitychange", () => { if (!document.hidden) wake(); });
  listen(window, "pagehide", () => { paused = true; dispose(); });
  listen(window, "pageshow", e => { if (e.persisted) { paused = false; wake(); } });
  if(!managed) listen(window, "storage", e => {
    if ((e.key === null || e.key === storageKey(role)) && read(role)?.target !== target && (paired||!named)) finish("Pairing changed in another tab", false);
  });
  heartbeat = setInterval(() => {
    if (channel && !channel.open) lost(channel);
    if (!connected()) return;
    const now = Date.now();
    // Timer throttling is not evidence of a broken connection. Probe on resume.
    if (now - lastTick > 20000) lastSeen = now;
    lastTick = now;
    // If signaling and the data channel both went silent, register the host
    // again so a returning phone can find it. Keep a healthy direct link.
    if (player && (peer?.disconnected || peer?.destroyed) && now - lastSeen > 45000) lost(channel);
    else if (!player && !document.hidden && now - lastSeen > 30000) lost(channel);
    else send({ ping: true });
  }, 8000);
  if (!paired && !named) deadline = setTimeout(() => finish(login?"Player unavailable. Please retry.":"Pairing expired. Scan a new code."),login?35000:120000);
  import("./vendor/peerjs-1.5.4.min.js").then(start).catch(() => {
    if (active()) callbacks.waiting?.("Cannot load peer support. Reload the page.");
  });
  return { send, close: finish, target, get named(){return named;},
    enable(profile){
      if(!player || closed || profile.target!==target)return;
      record=profile;
      named=true;
      clearTimeout(deadline);
      if(peer?.open&&!stopListing)stopListing=presence(record,(_,message)=>callbacks.listing?.(message));
    },
    qr(){
      clearTimeout(qrTimer);
      qrTimer=setTimeout(()=>{
        if(!paired && !closed){
          credentials.secret=id();
          epoch++;
          $("code").replaceChildren();
          $("pairStatus").textContent="Code expired. Reopen pairing for a new code.";
        }
      },120000);
      return showCode(credentials);
    }, get connected() { return connected(); }, get paired() { return paired; } };
}

async function showCode({ target, secret }) {
  const { default: qrcode } = await import("./vendor/qrcode-1.4.4.min.js");
  if (!$("pairing").open) return;
  const url = new URL("./remote.html?v=tv14groups", location.href);
  url.hash = target + "." + secret;
  const qr = qrcode(0, "M");
  qr.addData(url.href);
  qr.make();
  const img = new Image();
  img.alt = "Scan to connect a phone";
  img.src = qr.createDataURL(6, 24);
  $("code").replaceChildren(img);
  $("pairStatus").textContent = "Scan within two minutes. Pair only on trusted devices.";
}

export function host(callbacks, restore = false) {
  const profile=account();
  const saved = restore && read("player");
  if(profile){
    const match=saved && saved.target===profile.target;
    return session("player",match?saved:{target:profile.target,secret:id()},callbacks,!!match,profile);
  }
  if (restore && !saved) return null;
  if (!saved) $("pairStatus").textContent = "Preparing a private code…";
  return session("player", saved || { target: id(), secret: id() }, callbacks, !!saved);
}

export function join(callbacks) {
  const [target, secret] = location.hash.slice(1).split(".");
  history.replaceState(null, "", location.pathname + location.search);
  const fresh = valid(target) && valid(secret);
  const prior = read("phone");
  const saved = fresh && prior?.target !== target ? null : prior;
  if (!fresh && !saved) {
    callbacks.ended("Select an active player below or scan a pairing code.");
    return;
  }
  return session("phone", saved || { target, secret }, callbacks, !!saved);
}


export function signIn(row,password,callbacks){
  return session("phone",{target:row.target,name:row.name,device:id()},callbacks,false,null,password,true);
}

export function resumeMember(credentials,callbacks){
  return session("phone",credentials,callbacks,true,null,"",true);
}
