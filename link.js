// Only rendezvous uses PeerJS. Commands travel directly over WebRTC.
const options = { secure: true, config: { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] } };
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

function session(role, credentials, callbacks, restored) {
  const player = role === "player";
  const { target } = credentials;
  if (!player) credentials.device ||= id();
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
    const previous = peer;
    peer = null;
    previous?.destroy();
  }
  function finish(reason = "Pairing removed", inform = true) {
    if (closed) return;
    if (inform) send({ forget: true });
    closed = true;
    events.abort();
    clearTimeout(deadline);
    clearInterval(heartbeat);
    forget(role, target);
    $("code")?.replaceChildren();
    callbacks.ended(reason);
    // Allow the final unpair packet to drain before closing the channel.
    setTimeout(dispose, 200);
  }
  function status() {
    if (paired || !player) callbacks.waiting?.(paired ? "Reconnecting automatically…" : "Connecting…");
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
    schedule();
  }
  function accept(conn) {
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
    callbacks.ready(remember(role, credentials));
  }

  function watch(conn, owner) {
    const nonce = id();
    let device, challenge, verified = false, busy = false;
    const timeout = setTimeout(() => {
      if (conn !== channel) { conn.close(); lost(conn); }
    }, 15000);
    const current = () => active() && owner === peer && conn.open;
    if (!player) conn.on("open", () => conn.send({ hello: nonce, device: credentials.device }));
    conn.on("data", async data => {
      if (!current() || !data || typeof data !== "object") return;
      if (channel === conn) {
        lastSeen = Date.now();
        if (data.forget) return finish("Pairing removed on the other device", false);
        if (data.ping) return send({ pong: true });
        if (!data.pong) callbacks.receive(data);
        return;
      }
      if (busy || verified) return;
      busy = true;
      try {
        if (player && !challenge && valid(data.hello)) {
          device = data.device;
          if (!valid(device) || (credentials.device && credentials.device !== device)) return conn.close();
          challenge = [target, device, data.hello, nonce].join(".");
          const auth = await proof(credentials.secret, "player." + challenge);
          if (current()) conn.send({ nonce, auth });
          return;
        }
        if (!player && !challenge && valid(data.nonce)) {
          challenge = [target, credentials.device, nonce, data.nonce].join(".");
          if (data.auth !== await proof(credentials.secret, "player." + challenge)) return conn.close();
          const auth = await proof(credentials.secret, "phone." + challenge);
          if (current()) conn.send({ auth });
          return;
        }
        if (!challenge) return conn.close();
        if (player) {
          if (data.auth !== await proof(credentials.secret, "phone." + challenge)) return conn.close();
          if (!current() || (credentials.device && credentials.device !== device)) return conn.close();
          credentials.device = device;
          conn.send({ accepted: true });
        } else if (data.accepted !== true || pending !== conn) return conn.close();
        verified = true;
        clearTimeout(timeout);
        accept(conn);
      } catch { conn.close(); }
      finally { busy = false; }
    });
    const drop = () => { clearTimeout(timeout); lost(conn); };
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
      else if (!paired) showCode(credentials).catch(() => finish("Unable to show pairing code"));
    });
    owner.on("connection", conn => {
      if (!player || owner !== peer || !active()) return conn.close();
      watch(conn, owner);
    });
    owner.on("call", call => call.close());
    owner.on("disconnected", () => {
      if (peer === owner && !connected()) schedule();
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
  listen(window, "storage", e => {
    if (e.key === storageKey(role) && read(role)?.target !== target) finish("Pairing changed in another tab", false);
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
  if (!paired) deadline = setTimeout(() => finish("Pairing expired. Scan a new code."), 120000);
  import("./vendor/peerjs-1.5.4.min.js").then(start).catch(() => {
    if (active()) callbacks.waiting?.("Cannot load peer support. Reload the page.");
  });
  return { send, close: finish, get connected() { return connected(); }, get paired() { return paired; } };
}

async function showCode({ target, secret }) {
  const { default: qrcode } = await import("./vendor/qrcode-1.4.4.min.js");
  if (!$("pairing").open) return;
  const url = new URL("./remote.html?v=tv11speech", location.href);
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
  const saved = restore && read("player");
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
    callbacks.ended("Choose Pair phone on the player and scan its QR code.");
    return;
  }
  return session("phone", saved || { target, secret }, callbacks, !!saved);
}
