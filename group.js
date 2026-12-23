import {signIn,resumeMember} from "./link.js?v=tv18invite";
import {validName} from "./accounts.js?v=tv18invite";

const key="streamdeck:remote:group:v1";
const id=s=>typeof s==="string" && /^[0-9a-f]{32}$/.test(s);

export function directory(rows){
  const names=new Map();
  for(const row of rows){
    const key=row.name+":"+(row.suffix||"");
    if(!names.has(key))names.set(key,{key,name:row.name,suffix:row.suffix,members:new Map()});
    names.get(key).members.set(row.target,row);
  }
  return [...names.values()].sort((a,b)=>a.key.localeCompare(b.key));
}

export function savedGroup(){
  try{
    const g=JSON.parse(localStorage.getItem(key));
    if(validName(g?.name)&&/^[A-Z2-7]{12}$/.test(g.tag)&&Array.isArray(g.members)&&g.members.length &&
      g.members.every(m=>m.name===g.name&&id(m.device)&&id(m.target)&&id(m.secret)))return g;
  }catch{}
}

// Each authenticated target owns its own transport and reconnect timers.
// A single source supplies the guide and UI, even while several TVs reply.
export function group({name,tag,members=[]},ui){
  const peers=new Map(),trusted=new Map(members.map(m=>[m.target,m]));
  let primary,closed=false,saved=true,mic=false,queue=[],password="",checking=0;
  function persist(){
    try{
      if(trusted.size){
        localStorage.setItem(key,JSON.stringify({name,tag,members:[...trusted.values()]}));
        localStorage.removeItem("streamdeck:remote:v4:phone");
      }
      else localStorage.removeItem(key);
      saved=true;
    }catch{saved=false;}
  }
  function update(){
    if(closed)return;
    const online=[...peers.values()].filter(p=>p.online);
    if(!primary?.online){
      const last=primary;
      primary=online[0];
      if(last)ui.switchSource();
      if(primary?.state)ui.receive(primary.state);
      if(!primary&&trusted.size)ui.waiting("Reconnecting automatically…");
    }
    if(trusted.size)ui.count(name,tag,online.length,trusted.size,checking+queue.length);
  }
  function close(reason,inform=true){
    if(closed)return;
    closed=true;
    window.removeEventListener("storage",changed);
    queue=[];
    password="";
    if(inform&&trusted.size){trusted.clear();persist();}
    for(const p of peers.values())p.link.close(reason,inform);
    peers.clear();
    ui.ended(reason);
  }
  function changed(e){
    if(e.key!==key&&e.key!==null)return;
    const g=savedGroup();
    if(!g||g.name!==name||g.tag!==tag||g.members.length!==trusted.size||
      g.members.some(m=>trusted.get(m.target)?.secret!==m.secret))close("Pairing changed in another tab.",false);
  }
  window.addEventListener("storage",changed);
  function attach(row,restore){
    const p={online:false,pending:!restore};
    peers.set(row.target,p);
    const handlers={
      ready(credentials){
        if(closed)return;
        if(p.pending){checking--;p.pending=false;}
        p.online=true;
        trusted.set(row.target,credentials);
        persist();
        ui.ready(saved,true);
        if(mic)p.link.send({action:"voiceOwner",active:true});
        pump();
        update();
      },
      receive(data){
        if(closed||!p.online)return;
        if(data.type==="voiceOff")return ui.receive(data);
        if(data.type!=="channels")p.state=data;
        if(primary===p)ui.receive(data);
      },
      waiting(){
        if(closed||!p.online)return;
        p.online=false;
        p.state=null;
        update();
      },
      ended(reason){
        if(closed)return;
        p.online=false;
        if(p.pending)checking--;
        peers.delete(row.target);
        if(trusted.delete(row.target))persist();
        pump();
        if(!peers.size)return close(reason,false);
        update();
      }
    };
    p.link=restore?resumeMember(row,handlers):signIn(row,password,handlers);
  }
  function pump(){
    while(queue.length&&checking<4){
      const row=queue.shift();
      if(peers.has(row.target)||row.name!==name)continue;
      checking++;
      attach(row,false);
    }
    if(!queue.length)password="";
  }
  function add(rows,pw){
    if(closed||checking||!pw)return;
    password=pw;
    queue=[...rows].filter(row=>row.name===name&&!peers.has(row.target));
    pump();
    update();
  }
  function send(data){
    if(data.action==="voiceOwner")mic=data.active;
    if(closed||!primary)return;
    if(data.action==="channels")return primary.link.send(data);
    const state=primary.state;
    if(state){
      const value={toggle:state.paused?"play":"pause",mute:state.volume==="Muted"?"muteOff":"muteOn",
        full:state.full?"fullOff":"fullOn",pip:state.pip==="off"?"pipOn":"pipOff"}[data.action];
      if(value)data={action:"groupState",value};
    }
    if((data.action==="tune"&&data.version!==state?.version)||
       (data.action==="favorite"&&data.playlistVersion!==state?.playlistVersion))return;
    for(const p of peers.values()){
      if(!p.online||!p.link.connected)continue;
      const packet={...data};
      if(data.action==="tune"||data.action==="favorite"){
        if(!p.state)continue;
        if(data.action==="tune")packet.version=p.state.version;
        else packet.playlistVersion=p.state.playlistVersion;
      }
      p.link.send(packet);
    }
  }
  for(const row of trusted.values())attach(row,true);
  if(trusted.size)update();
  return {name,tag,add,send,close,has:target=>peers.has(target),get connected(){return !!primary&&!closed;}};
}
