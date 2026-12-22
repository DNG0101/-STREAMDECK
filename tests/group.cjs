// Browser integration with an in-memory signaling service. PeerJS still
// negotiates real WebRTC channels between separate Chrome contexts.
const {chromium}=require("playwright"),assert=require("node:assert/strict");
(async()=>{
 const browser=await chromium.launch(process.env.TEST_CHROMIUM?{executablePath:process.env.TEST_CHROMIUM}:{channel:"chrome"});
 const clients=new Map(),errors=[],url="http://127.0.0.1:8051/";
 try{
 async function open(phone=false) {
   const p=await browser.newPage({viewport:{width:phone?360:1080,height:800}});
   p.setDefaultTimeout(22000);
   p.on("pageerror",e=>{errors.push(e.message);console.error(e.message);});
   await p.routeWebSocket(/peerjs/,ws=>{
     const src=new URL(ws.url()).searchParams.get("id");
     const send=msg=>ws.send(JSON.stringify(msg));
     if(clients.has(src)){send({type:"ID-TAKEN"});return;}
     clients.set(src,ws);
     ws.onClose(()=>{if(clients.get(src)===ws)clients.delete(src);});
     ws.onMessage(raw=>{
       const msg=JSON.parse(raw);
       if(!msg.dst)return;
       if(clients.has(msg.dst))clients.get(msg.dst).send(JSON.stringify({...msg,src}));
       else if(msg.type==="OFFER")send({type:"EXPIRE",src:msg.dst});
     });
     send({type:"OPEN"});
   });
   await p.route('**/index.m3u',r=>r.fulfill({headers:{'access-control-allow-origin':'*'},body:'#EXTM3U\n'+[1,2,3].map(i=>'#EXTINF:-1,TV '+i+'\n'+url+'demo.webm?'+i).join('\n')}));
   await p.goto(url+(phone?"remote.html":""));
   return p;
 }
 const password="music garden 54";
 async function setup(p,name,pw=password){
   await p.click("#playerSettings");
   await p.fill("#playerId",name);
   await p.fill("#playerPassword",pw);
   await p.click("#saveAccount");
   await p.waitForSelector("#accountInfo:not([hidden])");
   assert(!await p.evaluate(pw=>JSON.stringify(localStorage).includes(pw),password));
   await p.click("#closeAccount");
   await p.waitForSelector('.channel-item');
   await p.click('[data-act=next]');
   await p.waitForSelector('#playerTitle:text("#1")');
 }
 const a=await open(),b=await open(),c=await open();
 await setup(a,"Lounge");
 await setup(b,"Lounge");
 await setup(c,"Lounge","another garden 586");
 const tag=p=>p.textContent("#activeId");
 assert.equal(await tag(a),await tag(b));
 assert.notEqual(await tag(a),await tag(c));
 const m=await open(true);
 await m.click('#playerList button[data-count="3"]');
 assert.equal(await m.locator("#playerList button").count(),1);
 const login=async()=>{
   await m.fill("#remotePassword",password);
   await m.click("#signIn");
 };
 await login();
 const two=()=>m.waitForSelector('#groupCount:text-is("2 of 2 TVs connected")');
 await two();
 assert.equal(await m.textContent("#groupName"),await tag(a));
 assert(!await m.evaluate(pw=>JSON.stringify(localStorage).includes(pw),password));
 const check=async(p,n)=>p.waitForSelector('#playerTitle:text("#'+n+'")');
 const next=()=>m.click('[data-act=next]');
 await next();
 await Promise.all([check(a,2),check(b,2),check(c,1)]);
 await m.waitForSelector('#now:text("#2")');
 await m.click("#star");
 for(const tv of [a,b])await tv.waitForSelector('[data-act=star][aria-pressed=true]');
 await m.click('[data-act=down]');
 for(const tv of [a,b])await tv.waitForSelector('[data-act=mute]:text("95%")');
 await m.waitForSelector('#feedback:text("95%")');
 await m.click('[data-act=mute]');
 for(const tv of [a,b])await tv.waitForSelector('[data-act=mute]:text("Muted")');
 await m.waitForSelector('[data-act=mute]:text-is("Unmute")');
 await m.click('[data-act=mute]');
 for(const tv of [a,b])await tv.waitForSelector('[data-act=mute]:text("95%")');
 console.log("Shared credentials grouped, different password excluded");
 await m.reload();
 await two();
 await next();
 await Promise.all([check(a,3),check(b,3),check(c,1)]);
 await a.click('#pairPhone');
 await m.waitForSelector('#groupCount:text-is("1 of 1 TV connected")');
 await next();
 await Promise.all([check(a,3),check(b,1),check(c,1)]);
 console.log("Phone restored both connections and survivor remained controllable");
 await m.click('#findMore');
 await m.click('#playerList button[data-count="2"]');
 await login();
 await two();
 await next();
 await Promise.all([check(a,1),check(b,2),check(c,1)]);
 await m.click('#leave');
 await m.waitForSelector("#status:text('DISCONNECTED')");
 assert(!await m.evaluate(()=>localStorage.getItem("streamdeck:remote:group:v1")));
 assert.deepEqual(errors,[]);
 console.log("Rejoined one TV without duplicating commands, forgot whole group");
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
