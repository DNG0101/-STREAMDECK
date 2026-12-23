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
 async function setup(p,name){
   await p.click("#playerSettings");
   await p.fill("#playerId",name);
   await p.fill("#playerPassword",password);
   await p.click("#saveAccount");
   await p.waitForSelector("#accountInfo:not([hidden])");
   assert(!await p.evaluate(pw=>JSON.stringify(localStorage).includes(pw),password));
   await p.click("#closeAccount");
   await p.waitForSelector('.channel-item');
   await p.click('[data-act=next]');
   await p.waitForSelector('#playerTitle:text("#1")');
 }
 const a=await open(),b=await open();
 await setup(a,"First-TV");
 await setup(b,"Second-TV");
 async function copy(p){
   await p.click("#playerSettings");
   await p.evaluate(()=>Object.defineProperty(navigator,"clipboard",{configurable:true,value:undefined}));
   await p.click("#keyOptions summary");
   await p.click("#copyKey");
   await p.waitForSelector("#manualInvite");
   const href=await p.inputValue("#manualInvite");
   assert(!decodeURIComponent(href).includes(password));
   assert(new URL(href).hash.startsWith("#join=1&user="));
   await p.click("#closeAccount");
   await p.waitForFunction(()=>!document.getElementById("manualInvite").value);
   return href;
 }
 const first=await copy(a),second=await copy(b);
 await b.click("#playerSettings");
 await b.evaluate(()=>Object.defineProperty(navigator,"clipboard",{configurable:true,value:{
   writeText:async value=>{window.lastCopy=value;}
 }}));
 await b.click("#keyOptions summary");
 await b.click("#copyKey");
 await b.waitForSelector('#inviteStatus:text("Copied")');
 assert(await b.evaluate(href=>window.lastCopy===href,second));
 await b.click("#closeAccount");
 const m=await open(true),n=await open(true);
 const key="streamdeck:remote:v4:phone",group="streamdeck:remote:group:v1";
 await m.click('#playerList button:text("First-TV")');
 await m.fill("#remotePassword",password);
 await m.click("#signIn");
 await m.waitForSelector("fieldset:enabled");
 assert(await m.evaluate(k=>!!localStorage[k],group));
 await m.evaluate(()=>localStorage.setItem("test-keep","retained"));
 async function follow(p,href){
   // Exercise fragment-only navigation in a tab that is already connected.
   await p.goto(href);
   const params=new URLSearchParams(new URL(href).hash.slice(1));
   await p.waitForFunction(({key,target})=>!location.hash&&JSON.parse(localStorage.getItem(key))?.target===target,
     {key,target:params.get("tv")});
   await p.waitForSelector("fieldset:enabled");
   assert(!await p.evaluate(secret=>JSON.stringify(localStorage).includes(secret),params.get("key")));
 }
 await follow(m,second);
 assert(!await m.evaluate(k=>localStorage[k],group));
 assert.equal(await m.evaluate(()=>localStorage.getItem("test-keep")),"retained");
 await m.click("[data-act=next]");
 await b.waitForSelector('#playerTitle:text("#2")');
 assert.match(await a.innerText("#playerTitle"),/#1/);
 await follow(n,second);
 await b.waitForSelector('#pairPhone:text-is("Phones · 2")');
 await m.reload();
 await m.waitForSelector("fieldset:enabled");
 await m.click("[data-act=next]");
 await n.waitForSelector('#now:text("#3")');
 console.log("Reusable invite replaced a group, synced two phones and restored after reload");
 await follow(m,first);
 await m.click("[data-act=next]");
 await a.waitForSelector('#playerTitle:text("#2")');
 const prior=await m.evaluate(k=>localStorage[k],key);
 const bad=first.slice(0,-1)+(first.endsWith("0")?"1":"0");
 await m.goto(bad);
 await m.waitForSelector('#status:text("DISCONNECTED")');
 assert.equal(await m.evaluate(k=>localStorage[k],key),prior);
 await b.click("#playerSettings");
 await b.click("#keyOptions summary");
 await b.click("#revokeInvite");
 await b.click("#revokeInvite");
 await n.waitForSelector('#status:text("DISCONNECTED")');
 await m.goto(second);
 await m.waitForSelector('#status:text("DISCONNECTED")');
 assert.equal(await m.evaluate(k=>localStorage[k],key),prior);
 await m.reload();
 await m.waitForSelector("fieldset:enabled");
 await m.click("[data-act=next]");
 await a.waitForSelector('#playerTitle:text("#3")');
 assert.deepEqual(errors,[]);
 console.log("Invalid and revoked links left previous pairing intact");
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
