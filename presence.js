import {validName,validSuffix} from "./accounts.js?v=tv17shared";
export const options={secure:true,config:{iceServers:[
  {urls:"stun:stun.l.google.com:19302"},{urls:"stun:stun.cloudflare.com:3478"}
]}};
const hub="streamdeck-active-players-v1";
const valid=row=>validName(row?.name)&&typeof row.target==="string"&&/^[a-f0-9]{32}$/.test(row.target);
const publicRow=r=>({name:r.name,target:r.target,...(validSuffix(r.suffix)?{suffix:r.suffix}:{})});
const timeout=35000;

// Only players compete for the rendezvous ID. Discovery never handles commands.
export function presence(player,render){
  let peer,upstream,leader=false,stopped=false,paused=false,retry,started,last,attempt=0;
  const clients=new Map();
  const live=()=>!stopped&&!paused;
  const status=(rows=[],message="Looking for active players…")=>render(rows,message);
  const close=()=>{
    clearTimeout(retry);
    const old=peer;
    peer=upstream=null;
    clients.clear();
    old?.destroy();
  };
  const restart=()=>{
    close();
    if(!live())return;
    status([],player?"Reconnecting discovery…":"Looking for active players…");
    retry=setTimeout(()=>open(!!player),Math.min(12000,1200*2**Math.min(attempt++,3))+Math.random()*800);
  };
  function send(conn,data){
    if(!conn.open)return;
    try{conn.send(data);}catch{conn.close();}
  }
  function publish(){
    if(!leader||!peer?.open)return;
    const rows=[publicRow(player)];
    for(const entry of clients.values())if(entry.row)rows.push(entry.row);
    for(const [c,entry] of clients)if(entry.viewer)send(c,{rows});
  }
  function incoming(c,p){
    if(p!==peer||!leader||clients.size>=100||c.metadata?.directory!==1){
      c.on("open",()=>c.close());return;
    }
    const entry={seen:Date.now()};
    clients.set(c,entry);
    function drop(){if(clients.delete(c))publish();}
    c.on("close",drop);c.on("error",drop);
    c.on("data",m=>{
      if(peer!==p||!clients.has(c))return;
      const now=Date.now();
      if(entry.received && now-entry.seen<1000)return;
      entry.seen=now;entry.received=true;
      if(!entry.row&&!entry.viewer){
        if(m?.view===true)entry.viewer=true;
        else if(valid(m)&&c.peer==="sd-present-"+m.target)entry.row=publicRow(m);
        else {drop();c.close();return;}
        publish();
      }else if(entry.row)send(c,{alive:true});
    });
  }
  function announce(){
    if(upstream)send(upstream,player?publicRow(player):{view:true});
  }
  function open(asLeader){
    if(!live()||!window.Peer)return;
    close();
    started=last=Date.now();
    leader=asLeader;
    let p;
    try {
      const id=leader?hub:player?"sd-present-"+player.target:"sd-view-"+crypto.randomUUID();
      p=peer=new window.Peer(id,options);
    } catch {restart();return;}
    p.on("connection",c=>incoming(c,p));
    p.on("call",c=>c.close());
    p.on("open",()=>{
      if(peer!==p)return;
      if(leader){attempt=0;status([],"Discoverable");return;}
      try {
        const c=upstream=p.connect(hub,{reliable:true,serialization:"json",metadata:{directory:1}});
        c.on("open",()=>{if(peer===p){attempt=0;last=Date.now();announce();}});
        c.on("data",m=>{
          if(peer!==p)return;
          last=Date.now();
          if(player)status([],"Discoverable");
          else if(Array.isArray(m?.rows)&&m.rows.length<=101){
            const rows=new Map();
            for(const r of m.rows)if(valid(r))rows.set(r.target,publicRow(r));
            status([...rows.values()].sort((a,b)=>a.name.localeCompare(b.name)),rows.size?"Select your player":"No players online");
          }
        });
        for(const e of ["close","error"])c.on(e,()=>{if(peer===p)restart();});
      }catch{restart();}
    });
    p.on("error",e=>{
      if(peer!==p)return;
      if(leader&&e.type==="unavailable-id")open(false);
      else restart();
    });
    for(const e of ["disconnected","close"])p.on(e,()=>{if(peer===p)restart();});
  }
  const timer=setInterval(()=>{
    if(!live()||!peer)return;
    const now=Date.now();
    if(!peer.open){if(now-started>20000)restart();return;}
    if(!leader){if(now-last>timeout)restart();else announce();return;}
    for(const [c,e] of clients)if(now-e.seen>timeout){clients.delete(c);c.close();}
    publish();
  },8000);
  const events=new AbortController();
  const listen=(event,fn)=>window.addEventListener(event,fn,{signal:events.signal});
  listen("pagehide",()=>{paused=true;close();});
  listen("pageshow",e=>{if(e.persisted){paused=false;open(!!player);}});
  listen("online",()=>{if(!peer?.open)open(!!player);});
  import("./vendor/peerjs-1.5.4.min.js").then(()=>open(!!player)).catch(()=>status([],"Discovery unavailable. Reload to retry."));
  return ()=>{stopped=true;clearInterval(timer);events.abort();close();};
}
