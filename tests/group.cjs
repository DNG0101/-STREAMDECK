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
   if(p!==b)await p.check("#shareNew");
   await p.click("#saveAccount");
   if(p===b){
     await p.check("#shareExisting");
     await p.waitForFunction(()=>!document.getElementById("shareExisting").disabled);
   }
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
 const listing=m.locator('#playerList button[data-count="2"]:enabled');
 const other=m.locator('#playerList button[data-count="1"]:enabled');
 await listing.waitFor();
 await other.waitFor();
 const ids=await Promise.all([a,b,c].map(tv=>tv.textContent("#publicTV")));
 assert.equal(ids[0],ids[1]);
 assert.notEqual(ids[0],ids[2]);
 const before=await listing.innerText();
 assert.equal(before,ids[0]+"\n2 TVs");
 assert.equal(await other.innerText(),ids[2]);
 assert.match(ids[0],/^Lounge · [A-Z2-7]{12}$/);
 assert(!before.includes(await tag(a)));
 await m.reload();
 await listing.waitFor();
 await other.waitFor();
 assert.equal(await listing.innerText(),before);
 console.log("Same credentials share one public suffix, other password separate after reload");
 await other.click();
 await m.fill("#remotePassword",password);
 await m.click("#signIn");
 await m.waitForSelector("#status:text('DISCONNECTED')");
 await other.waitFor();
 await listing.click();
 assert.equal(await m.locator("#playerList button").count(),2);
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
 // A second phone signs into the same group without replacing the first.
 const n=await open(true);
 await n.click('#playerList button[data-count="2"]');
 await n.fill("#remotePassword",password);
 await n.click("#signIn");
 const secondReady=()=>n.waitForSelector('#groupCount:text-is("2 of 2 TVs connected")');
 await secondReady();
 await two();
 const bothAt=async number=>{
   for(const p of [a,b])await check(p,number);
   for(const p of [m,n])await p.waitForSelector('#now:text("#'+number+'")');
   await check(c,1);
 };
 await Promise.all([next(),n.click('[data-act=next]')]);
 await bothAt(3);
 console.log("Two simultaneous remotes advanced both TVs once each");
 const digit=(p,x)=>p.getByRole("button",{name:String(x),exact:true}).click();
 await digit(m,1);
 await m.waitForSelector('#feedback:text-is("Channel 1")');
 await m.waitForTimeout(950);
 await digit(n,2);
 await n.waitForSelector('#feedback:text-is("Channel 2")');
 await m.waitForSelector('#feedback:text-is("Channel 1")');
 await bothAt(1);
 await bothAt(2);
 console.log("Independent four-second digit timers and shared state passed");
 await n.reload();
 await secondReady();
 await n.click('[data-act=prev]');
 await bothAt(1);
 await a.click("#playerSettings");
 await a.waitForSelector('#remoteCount:text("2 of 10 connected")');
 const id=await n.evaluate(()=>JSON.parse(localStorage["streamdeck:remote:group:v1"]).members
   .map(d=>[d.target,d.device.slice(0,6)]));
 const target=await a.evaluate(()=>JSON.parse(localStorage["streamdeck:account:v1"]).target);
 const entry=a.locator('[data-phone="'+id.find(pair=>pair[0]===target)[1]+'"]');
 await entry.getByText("Rename").click();
 await entry.locator("input").fill("Family phone");
 await entry.getByText("Save").click();
 await entry.getByText("Disconnect").click();
 await n.waitForSelector('#groupCount:text-is("1 of 2 TVs connected")');
 await two();
 await entry.getByText("Resume").click();
 await secondReady();
 await entry.getByText("Forget").click();
 await entry.getByText("Confirm").click();
 await n.waitForSelector('#groupCount:text-is("1 of 1 TV connected")');
 await a.click("#closeAccount");
 await n.click("#leave");
 await b.waitForSelector('#pairPhone:text-is("Forget phone")');
 await two();
 console.log("Independent resume, rename and per-TV revocation passed");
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
 await m.locator("#playerList button").filter({hasText:ids[0]}).click();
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
