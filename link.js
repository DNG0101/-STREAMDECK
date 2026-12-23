// Only rendezvous uses PeerJS. Commands travel directly over WebRTC.
import {options,presence} from "./presence.js?v=tv18invite";
import {account,challenge,verify,opaque,validName} from "./accounts.js?v=tv18invite";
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
function forget(role, target,device) {
  try {
    const saved=read(role);
    if(saved?.target===target&&(!device||device===saved.device))localStorage.removeItem(storageKey(role));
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

function phone(credentials, callbacks, restored, password="", managed=false) {
  const role="phone";
  const { target } = credentials;
  credentials.device ||= id();
  let sequence=0,stateVersion=0;
  const login=!!password;
  const openingLink=()=>credentials.quick===true&&!paired;
  let peer, channel, pending, retry, deadline, heartbeat, opening;
  let closed = false, paused = false, attempts = 0, paired = restored;
  let lastSeen = Date.now(), lastTick = Date.now();
  const events = new AbortController();
  const listen = (node, name, fn) => node.addEventListener(name, fn, { signal: events.signal });
  const active = () => !closed && !paused;
  const connected = () => active() && !!channel?.open;

  function send(data) {
    if (!connected()) return;
    try { channel.send(data.action ? {...data,sequence:++sequence} : data); } catch { lost(channel); }
  }
  function dispose() {
    clearTimeout(retry);
    clearTimeout(opening);
    retry = pending = channel = null;
    const previous = peer;
    peer = null;
    previous?.destroy();
  }
  function finish(reason = "Pairing removed", inform = true, disable=false) {
    if (closed) return;
    if (inform) send({ forget: true });
    password="";
    closed = true;
    events.abort();
    clearTimeout(deadline);
    clearInterval(heartbeat);
    if(!managed&&paired) forget(role, target,credentials.device);
    $("code")?.replaceChildren();
    callbacks.ended(reason);
    // Allow the final unpair packet to drain before closing the channel.
    setTimeout(dispose, 200);
  }
  function status() {
    callbacks.waiting?.(paired ? "Reconnecting automatically…" : "Connecting…");
  }
  function schedule(immediate = false) {
    if (!active() || connected() || pending || retry) return;
    status();
    const wait = immediate ? 0 : Math.min(15000, 750 * 2 ** Math.min(attempts++, 5));
    retry = setTimeout(() => {
      retry = null;
      if (!active() || connected() || pending) return;
      if (!peer || peer.destroyed || peer.disconnected) start();
      else if (peer.open) dial(peer);
    }, wait);
  }
  function lost(conn) {
    if (!conn || (conn !== channel && conn !== pending)) return;
    if (channel === conn) channel = null;
    if (pending === conn) pending = null;
    conn.close();
    if(openingLink())return finish("Link unavailable. Check that the TV is online and the link is still active.",false);
    if(login&&!paired)return finish("Could not sign in. Check the password or try again.",false);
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
    if(managed) callbacks.ready(credentials);
    else {
      const saved=remember(role,credentials);
      if(saved){
        // Replace a previous group only after the new TV proves its identity.
        try{localStorage.removeItem("streamdeck:remote:group:v1");}catch{}
      }
      callbacks.ready(saved);
    }
  }

  function watch(conn, owner) {
    const nonce = id();
    let device, transcript, clientLoginState,deviceKey, verified = false, busy = false;
    const fail=message=>{
      if(pending===conn&&!closed)finish(message,false);
      else conn.close();
    };
    const timeout=setTimeout(()=>{if(conn!==channel)lost(conn);},25000);
    const current=()=>active()&&owner===peer&&conn.open&&(pending===conn||channel===conn);
    // Bind first sign-in to both actual PeerJS endpoints. The resulting device
    // key is independently derived on each side and never sent or advertised.
    const derive=key=>deviceSecret(key,target,owner.id,device,credentials.name);
    const context=()=>[target,owner.id,device,credentials.name].join(":");
    conn.on("open",async()=>{
      if(!current())return;
      if(!password)return conn.send({hello:nonce,device:credentials.device,quick:openingLink()});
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
        if(data.stateVersion!==undefined){
          if(!Number.isSafeInteger(data.stateVersion)||data.stateVersion<=stateVersion)return;
          stateVersion=data.stateVersion;
        }
        if (!data.pong) callbacks.receive(data);
        return;
      }
      if (busy || verified) return;
      busy = true;
      try {
        if(clientLoginState && !deviceKey){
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
        if(deviceKey){
          if(data.accepted!==true||data.binding!==await proof(deviceKey,"player:"+context())||!current()||pending!==conn)return conn.close();
          credentials.secret=deviceKey;
        }else{
          if(login && !paired)return conn.close();
          if (!transcript && valid(data.nonce)) {
            transcript = [target, credentials.device, nonce, data.nonce].join(".");
            if(openingLink()){
              credentials.secret=await deviceSecret(credentials.secret,target,"remote-link-v1",credentials.device,credentials.name);
            }
            if (data.auth !== await proof(credentials.secret, "player." + transcript)) return conn.close();
            const auth = await proof(credentials.secret, "phone." + transcript);
            if (current()) conn.send({ auth });
            return;
          }
          if (!transcript) return conn.close();
          if(data.accepted!==true||pending!==conn)return conn.close();
        }
        sequence=stateVersion=0;
        verified = true;
        clearTimeout(timeout);
        accept(conn);
      } catch { fail("Sign-in failed. Check the player and password."); }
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
    const owner = peer = new window.Peer(id(), options);
    opening = setTimeout(() => {
      if (peer === owner && !owner.open && !connected()) { dispose(); schedule(); }
    }, 18000);
    owner.on("open", () => {
      if (owner !== peer || !active()) return;
      clearTimeout(opening);
      dial(owner);
    });
    owner.on("connection",conn=>conn.close());
    owner.on("call", call => call.close());
    owner.on("disconnected", () => {
      if(peer===owner){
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
    if(paired&&(e.key===null||e.key===storageKey(role))){
      const next=read(role);
      if(next?.target!==target||next.device!==credentials.device||next.secret!==credentials.secret)
        finish("Pairing changed in another tab",false);
    }
  });
  heartbeat = setInterval(() => {
    if (channel && !channel.open) lost(channel);
    if (!connected()) return;
    const now = Date.now();
    // Timer throttling is not evidence of a broken connection. Probe on resume.
    if (now - lastTick > 20000) lastSeen = now;
    lastTick = now;
    if(!document.hidden && now-lastSeen>30000)lost(channel);
    else send({ ping: true });
  }, 8000);
  if (!paired) deadline = setTimeout(() => finish(login||openingLink()?"Player unavailable. Please retry.":"Pairing expired. Scan a new code."),login||openingLink()?35000:120000);
  import("./vendor/peerjs-1.5.4.min.js").then(start).catch(() => {
    if (active()) callbacks.waiting?.("Cannot load peer support. Reload the page.");
  });
  return {send, close:finish, target, get connected(){return connected();},get paired(){return paired;}};
}

async function deviceSecret(key,target,peer,device,name){
  const signed=await proof(key,"streamdeck-device-v1:"+[target,peer,device,name].join(":"));
  return Array.from(atob(signed).slice(0,16),c=>c.charCodeAt(0).toString(16).padStart(2,"0")).join("");
}

async function showCode({ target, secret }) {
  const { default: qrcode } = await import("./vendor/qrcode-1.4.4.min.js");
  if (!$("pairing").open) return;
  const url = new URL("./remote.html?v=tv18invite", location.href);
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

// Consume the fragment before restoring a saved phone. Never send the link
// password in the HTTP request or include it in PeerJS metadata.
export function openInvite(callbacks,fragment){
  const params=new URLSearchParams(fragment.slice(1));
  const target=params.get("tv"),name=params.get("user"),secret=params.get("key");
  if(params.get("join")!=="1"||!valid(target)||!validName(name)||!valid(secret)||
     [...params.keys()].length!==4){
    callbacks.ended("Invalid remote link. Ask the TV owner for a new one.");
    return;
  }
  const prior=read("phone");
  const device=prior?.quick&&prior.target===target&&valid(prior.device)?prior.device:id();
  return phone({target,name,device,secret,quick:true},callbacks,false);
}

export function join(callbacks) {
  const [target, secret] = location.hash.slice(1).split(".");
  history.replaceState(null, "", location.pathname + location.search);
  const fresh = valid(target) && valid(secret);
  const prior = read("phone");
  const saved = fresh ? null : prior;
  if (!fresh && !saved) {
    callbacks.ended("Select an active player below or scan a pairing code.");
    return;
  }
  return phone(saved || { target, secret }, callbacks, !!saved);
}


export function signIn(row,password,callbacks){
  return phone({target:row.target,name:row.name,device:id()},callbacks,false,password,true);
}

export function resumeMember(credentials,callbacks){
  return phone(credentials,callbacks,true,"",true);
}

// A single PeerJS endpoint serves all authenticated data channels for this TV.
const maxOnline=10,maxSaved=25;
const rosterKey="streamdeck:remote:player:v5";
function loadRoster(profile){
  try{
    const r=JSON.parse(localStorage.getItem(rosterKey));
    if(valid(r?.target)&&(!profile||r.target===profile.target)&&Array.isArray(r.devices)&&
       r.devices.length<=maxSaved&&r.devices.every(d=>valid(d?.device)&&valid(d.secret)))return r;
  }catch{}
  const old=read("player");
  if(valid(old?.device)&&(!profile||old.target===profile.target))
    return {target:old.target,devices:[{device:old.device,secret:old.secret}]};
}

export function host(ui,restore=false){
  let profile=account();
  const saved=restore?loadRoster(profile):null;
  if(restore&&!profile&&!saved)return null;
  const target=profile?.target||saved?.target||id();
  const devices=new Map(saved?.devices.filter(d=>!d.quick||valid(profile?.inviteKey)).map(d=>[d.device,d]));
  const live=new Map(),pending=new Set(),attempts=[];
  let peer,listing,retry,opening,qrTimeout,invite,closed=false,paused=false,delay=800;
  let generation=0,stateVersion=0,queue=Promise.resolve(),lastTick=Date.now();
  const events=new AbortController();
  const listen=(obj,event,fn)=>obj.addEventListener(event,fn,{signal:events.signal});
  function persist(){
    try{
      if(devices.size)localStorage.setItem(rosterKey,JSON.stringify({target,devices:[...devices.values()]}));
      else localStorage.removeItem(rosterKey);
      forget("player",target);
      return true;
    }catch{return false;}
  }
  function roster(){
    ui.roster([...devices.values()].map(({device,label,blocked,quick})=>({
      device,quick:!!quick,label:label||"Phone "+device.slice(0,6),blocked:!!blocked,online:live.has(device)
    })),maxOnline,maxSaved);
  }
  function drop(p){
    clearTimeout(p.timeout);
    pending.delete(p);
    if(live.get(p.device)!==p)return;
    live.delete(p.device);
    ui.offline(p.device);
    roster();
    if(!live.size&&devices.size)ui.waiting("Waiting for a phone to reconnect");
  }
  function write(p,data){
    try{p.conn.send(data);}catch{drop(p);p.conn.close();}
  }
  function send(data,only){
    const version=data.type?null:++stateVersion;
    for(const [device,p] of live){
      if(only&&only!==device)continue;
      write(p,version?{...data,stateVersion:version,digits:ui.digits(device),remoteId:device.slice(0,6)}:data);
    }
  }
  function cancelQR(){
    clearTimeout(qrTimeout);
    invite=null;
    $("code").replaceChildren();
  }
  async function qr(){
    cancelQR();
    if(devices.size>=maxSaved||live.size>=maxOnline){
      $("pairStatus").textContent="Remote limit reached. Manage phones in Settings.";
      return;
    }
    const secret=invite=id();
    qrTimeout=setTimeout(()=>{
      cancelQR();
      $("pairStatus").textContent="Code expired. Reopen pairing for a new code.";
    },120000);
    await showCode({target,secret});
  }
  function remove(device,inform=true){
    const p=live.get(device);
    if(inform&&p)write(p,{forget:true});
    devices.delete(device);
    if(p){drop(p);setTimeout(()=>p.conn.close(),200);}
    const ok=persist();
    roster();
    if(!devices.size&&!profile&&!invite)close("Pairing removed",false);
    else ui.available(ok?"Phone removed":"Could not save changes. Clear site data before leaving.");
  }
  function close(reason="Pairing removed",inform=true,disable=false){
    if(closed)return;
    generation++;
    cancelQR();
    if(inform)send({forget:true});
    devices.clear();
    for(const p of [...live.values()]){
      drop(p);
      setTimeout(()=>p.conn.close(),200);
    }
    if(inform)persist();
    roster();
    if(profile&&!disable){ui.available(reason);return;}
    closed=true;
    events.abort();
    clearInterval(heartbeat);
    listing?.();
    clearTimeout(retry);
    clearTimeout(opening);
    setTimeout(()=>peer?.destroy(),250);
    ui.ended(reason);
  }
  function watch(conn,owner){
    if(pending.size>=16){conn.on("open",()=>conn.close());return;}
    const p={conn,seq:0,seen:Date.now(),generation};
    pending.add(p);
    const reject=()=>{drop(p);conn.close();};
    p.timeout=setTimeout(reject,25000);
    conn.on("close",()=>drop(p));
    conn.on("error",reject);
    let busy=false,loginState,transcript,secret,fromQR=false,inviteKey;
    const current=()=>!closed&&!paused&&p.generation===generation&&peer===owner&&conn.open;
    const available=()=>live.has(p.device)||live.size<maxOnline;
    conn.on("data",async data=>{
      if(!current()||!data||typeof data!=="object")return;
      if(live.get(p.device)===p){
        p.seen=Date.now();
        if(data.forget)return remove(p.device,false);
        if(data.ping)return write(p,{pong:true});
        if(data.pong||typeof data.action!=="string")return;
        if(data.sequence!==undefined){
          if(!Number.isSafeInteger(data.sequence)||data.sequence<=p.seq)return;
          p.seq=data.sequence;
        }
        // Keep arrival order through asynchronous display transitions. Recheck
        // membership so a revoked or replaced connection cannot run queued work.
        queue=queue.then(()=>{
          if(current()&&live.get(p.device)===p)return ui.receive(data,p.device);
        }).catch(()=>ui.error("Unable to apply remote command"));
        return;
      }
      if(busy||!pending.has(p))return;
      busy=true;
      try{
        if(!p.device){
          if(!valid(data.device))return reject();
          p.device=data.device;
          if(!available())return reject();
          const known=devices.get(p.device);
          if(known?.blocked||(!known&&devices.size>=maxSaved))return reject();
          if(profile&&typeof data.login==="string"&&!known){
            const now=Date.now();
            while(attempts.length&&now-attempts[0]>60000)attempts.shift();
            if(data.login.length>2048||attempts.length>=10)return reject();
            attempts.push(now);
            const auth=await challenge(profile,data.login);
            if(!current()||!pending.has(p))return;
            loginState=auth.serverLoginState;
            conn.send({loginResponse:auth.loginResponse});
            return;
          }
          if(!valid(data.hello))return reject();
          if(data.quick===true){
            inviteKey=profile?.inviteKey;
            if(!valid(inviteKey)||(known&&!known.quick))return reject();
            secret=await deviceSecret(inviteKey,target,"remote-link-v1",p.device,profile.name);
          }else{
            fromQR=!known;
            secret=known?.secret||invite;
          }
          if(!secret)return reject();
          const nonce=id();
          transcript=[target,p.device,data.hello,nonce].join(".");
          const auth=await proof(secret,"player."+transcript);
          if(current()&&pending.has(p))conn.send({nonce,auth});
          return;
        }
        let binding;
        if(loginState){
          if(typeof data.finish!=="string"||data.finish.length>2048)return reject();
          const context=[target,conn.peer,p.device,profile.name].join(":");
          secret=await deviceSecret(await verify(loginState,data.finish),target,conn.peer,p.device,profile.name);
          if(data.binding!==await proof(secret,"phone:"+context))return reject();
          binding=await proof(secret,"player:"+context);
        }else if(!transcript||data.auth!==await proof(secret,"phone."+transcript))return reject();
        if(!current()||!pending.has(p)||!available())return reject();
        const known=devices.get(p.device);
        if(inviteKey){
          if(inviteKey!==profile?.inviteKey||(!known&&devices.size>=maxSaved)||
             (known&&(!known.quick||known.blocked||known.secret!==secret)))return reject();
        }else if(fromQR||loginState){
          if(known||devices.size>=maxSaved||(fromQR&&secret!==invite))return reject();
        }else if(!known||known.blocked||known.secret!==secret)return reject();
        conn.send({accepted:true,binding});
        if(fromQR)cancelQR();
        clearTimeout(p.timeout);
        pending.delete(p);
        const old=live.get(p.device);
        if(old)drop(old);
        devices.set(p.device,known||{device:p.device,secret,quick:!!inviteKey});
        live.set(p.device,p);
        old?.conn.close();
        roster();
        ui.ready(persist(),fromQR);
      }catch{reject();}
      finally{busy=false;}
    });
  }
  function restart(){
    if(closed||paused||retry)return;
    retry=setTimeout(()=>{
      retry=null;
      if(closed||paused)return;
      if(peer?.disconnected&&!peer.destroyed&&live.size){
        try{peer.reconnect();}catch{}
        restart();
      }else if(!peer?.open||peer.destroyed)start();
    },delay);
    delay=Math.min(delay*2,15000);
  }
  function dispose(){
    clearTimeout(opening);
    clearTimeout(retry);
    retry=null;
    const old=peer;
    peer=null;
    for(const p of [...live.values(),...pending])drop(p);
    old?.destroy();
  }
  function advertise(){
    if(profile&&!listing&&peer?.open)listing=presence(profile,(_,m)=>ui.listing(m));
  }
  function start(){
    if(closed||paused)return;
    dispose();
    const owner=peer=new window.Peer(target,options);
    opening=setTimeout(()=>{if(peer===owner&&!owner.open){dispose();restart();}},18000);
    owner.on("open",()=>{
      if(peer!==owner||closed)return;
      clearTimeout(opening);
      delay=800;
      advertise();
    });
    owner.on("connection",conn=>{
      if(peer!==owner||closed||paused)return conn.close();
      watch(conn,owner);
    });
    owner.on("call",call=>call.close());
    for(const event of ["error","disconnected","close"])owner.on(event,()=>{
      if(owner===peer&&(!owner.open||owner.disconnected||owner.destroyed))restart();
    });
  }
  const heartbeat=setInterval(()=>{
    const now=Date.now();
    for(const p of live.values()){
      if(now-lastTick>20000)p.seen=now;
      if(!p.conn.open||now-p.seen>60000){drop(p);p.conn.close();}
      else write(p,{ping:true});
    }
    lastTick=now;
  },8000);
  listen(window,"pagehide",()=>{paused=true;dispose();});
  listen(window,"pageshow",e=>{if(e.persisted){paused=false;start();}});
  listen(window,"online",()=>{if(!peer?.open)restart();});
  listen(window,"storage",e=>{
    if(e.key===null||e.key===rosterKey)close("Pairings changed in another tab",false,true);
  });
  if(saved&&read("player")?.target===target)persist();
  roster();
  if(!restore)qr().catch(()=>ui.error("Unable to show pairing code"));
  import("./vendor/peerjs-1.5.4.min.js").then(start).catch(()=>ui.error("Unable to start remote support"));
  return {target,send,close,qr,cancelQR,remove,
    get named(){return !!profile;},get connected(){return !!live.size;},get paired(){return !!devices.size;},
    get size(){return devices.size;},
    enable(record){
      if(record.target!==target||closed)return;
      if(profile?.suffix!==record.suffix){listing?.();listing=null;}
      const revoked=profile?.inviteKey&&profile.inviteKey!==record.inviteKey;
      profile=record;
      if(revoked){
        for(const item of [...devices.values()])if(item.quick)remove(item.device);
      }
      advertise();
    },
    edit(device,changes){
      const item=devices.get(device);
      if(!item)return;
      if(typeof changes.label==="string")item.label=changes.label.trim().slice(0,32);
      if(typeof changes.blocked==="boolean"){
        item.blocked=changes.blocked;
        const p=live.get(device);
        if(p&&item.blocked){drop(p);p.conn.close();}
      }
      if(!persist())ui.error("Could not save phone settings");
      roster();
    }
  };
}
