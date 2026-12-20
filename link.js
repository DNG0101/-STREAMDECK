// Signaling only. Use a direct data channel, with no TURN/media relay.
const peerOptions = { secure: true, config: { iceServers: [{urls: "stun:stun.l.google.com:19302"}] } };
const id = () => crypto.randomUUID().replaceAll("-", "");
const $ = key => document.getElementById(key);

function session(callbacks, timeout) {
  let peer, channel, closed = false, lastSeen = Date.now(), heartbeat;
  const timer = setTimeout(() => close("Pairing timed out. Start again on the player."), timeout);
  function close(reason = "Phone disconnected") {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    clearInterval(heartbeat);
    peer?.destroy();
    $("code")?.replaceChildren();
    callbacks.ended(reason);
  }
  function send(data) { if (channel?.open && !closed) channel.send(data); }
  function accept(conn) {
    channel = conn;
    clearTimeout(timer);
    lastSeen = Date.now();
    heartbeat = setInterval(() => {
      if (Date.now() - lastSeen > 35000) close("Connection lost. Pair again.");
      else send({ ping: true });
    }, 8000);
    callbacks.ready();
  }
  async function start(localId, init) {
    try {
      await import("./vendor/peerjs-1.5.4.min.js");
      if (closed) return;
      peer = new window.Peer(localId, peerOptions);
      peer.on("error", error => {
        if (!channel && error.type !== "webrtc") close("Could not pair. Check internet and scan a new code.");
      });
      peer.on("call", call => call.close());
      init(peer);
    } catch { close("Pairing unavailable. Check WebRTC support and your connection."); }
  }
  function watch(conn, authenticate) {
    const authTimer = setTimeout(() => { if (channel !== conn) conn.close(); }, 18000);
    conn.on("data", data => {
      if (closed || !data || typeof data !== "object") return;
      if (!channel && authenticate(data)) {
        clearTimeout(authTimer);
        accept(conn);
      } else if (channel === conn) {
        lastSeen = Date.now();
        if (!data.ping) callbacks.receive(data);
      } else conn.close();
    });
    const lost = () => {
      clearTimeout(authTimer);
      if (channel === conn) close("Connection lost. Pair again.");
    };
    conn.on("close", lost);
    conn.on("error", lost);
  }
  return { start, watch, send, close, get connected() { return !!channel && !closed; } };
}

export function host(callbacks) {
  const localId = id(), secret = id();
  const link = session(callbacks, 120000);
  $("pairStatus").textContent = "Preparing a private code…";
  link.start(localId, peer => {
    peer.on("open", async () => {
      try {
        const {default: qrcode} = await import("./vendor/qrcode-1.4.4.min.js");
        if (peer.destroyed || link.connected) return;
        const url = new URL("./remote.html?v=tv3", location.href);
        url.hash = localId + "." + secret;
        const qr = qrcode(0, "M");
        qr.addData(url.href);
        qr.make();
        const img = new Image();
        img.alt = "Scan to connect a phone";
        img.src = qr.createDataURL(6, 24);
        $("code").replaceChildren(img);
        $("pairStatus").textContent = "Scan within two minutes. Start again if the code expires.";
      } catch { link.close("Could not create the code. Try again."); }
    });
    peer.on("connection", conn => {
      if (link.connected) return conn.close();
      link.watch(conn, data => {
        if (data.secret !== secret) return false;
        $("code").replaceChildren();
        conn.send({ accepted: true });
        return true;
      });
    });
  });
  return link;
}

export function join(callbacks) {
  const [target, secret] = location.hash.slice(1).split(".");
  history.replaceState(null, "", location.pathname);
  if (![target, secret].every(value => /^[a-f0-9]{32}$/.test(value))) {
    callbacks.ended("Choose Pair phone on the player and scan its QR code.");
    return;
  }
  const link = session(callbacks, 25000);
  link.start(id(), peer => {
    peer.on("connection", incoming => incoming.close());
    peer.on("open", () => {
      const conn = peer.connect(target, { reliable: true, serialization: "json" });
      link.watch(conn, data => data.accepted === true);
      conn.on("open", () => conn.send({ secret }));
    });
  });
  return link;
}
