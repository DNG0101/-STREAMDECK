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
 const a=await open();await setup(a,"First-TV");
 const m=await open(true);
 const first='#playerList button:text("First-TV")',second='#playerList button:text("Second-TV")';
 await m.waitForSelector(first);
 const b=await open();await setup(b,"Second-TV");
 await m.waitForSelector(second);
 assert.equal(await m.locator('#playerList button').count(),2);
 const login=async pw=>{
   await m.click(second);await m.fill("#remotePassword",pw);await m.click("#signIn");
 };
 console.log("Both discoverable players listed");
 await login("incorrect password");
 await m.waitForSelector("#status:text('DISCONNECTED')");
 assert(await m.isDisabled('[data-act=next]'));
 assert(!await m.evaluate(()=>localStorage.getItem("streamdeck:remote:v4:phone")));
 console.log("Rejected incorrect password");
 await login(password);
 await m.waitForSelector("fieldset:enabled");
 assert(!await m.evaluate(pw=>JSON.stringify(localStorage).includes(pw),password));
 await m.click('[data-act=next]');
 await b.waitForSelector('#playerTitle:text("#2")');
 assert.match(await a.innerText('#playerTitle'),/#1/);
 console.log("Only the chosen player changed channels");
 await m.reload();
 await m.waitForSelector("fieldset:enabled");
 await m.click('[data-act=next]');
 await b.waitForSelector('#playerTitle:text("#3")');
 await b.reload();
 await b.waitForSelector('#pairPhone:text("Forget phone")');
 await m.waitForSelector("fieldset:enabled");
 await m.click('[data-act=next]');
 await b.waitForSelector('#playerTitle:text("#1")');
 console.log("Both reloads restored pairing without password entry");
 await b.click('#playerSettings');
 await b.click('#removeAccount');await b.click('#removeAccount');
 await m.waitForSelector("#status:text('DISCONNECTED')");
 await m.waitForSelector(first);
 await m.waitForSelector(second,{state:"detached"});
 assert(!await b.evaluate(()=>localStorage.getItem("streamdeck:account:v1")));
 assert.deepEqual(errors,[]);
 console.log("Revoked device and removed player from the active directory");
 // A password URL must take precedence over a previously remembered TV.
 const short="Xy5pLk",special="Example +&=#% 42";
 async function linkedPlayer(p,pw){
   await p.click("#playerSettings");
   await p.fill("#playerId","Test-Home");
   if(pw.length<8)await p.check("#allowShort");
   else await p.uncheck("#saveCopy");
   await p.fill("#playerPassword",pw);
   await p.click("#saveAccount");
   await p.waitForSelector("#accountInfo:not([hidden])");
   const copy=p.getByRole("button",{name:"Copy remote link",exact:true});
   assert(await copy.isVisible());
   await p.waitForSelector("#copyInvite:enabled");
   assert(!await p.isVisible("#copyKey"));
   const clipboard=pw.length===6;
   await p.evaluate(enabled=>Object.defineProperty(navigator,"clipboard",{configurable:true,value:enabled?{
     writeText:async text=>{window.testCopy=text;}
   }:undefined}),clipboard);
   const expected=url+"remote.html#"+new URLSearchParams({user:"Test-Home",password:pw});
   if(!clipboard){
     await p.fill("#linkPassword","not the correct password");
     await copy.click();
     await p.waitForSelector('#inviteStatus:text("Password does not match")');
     assert(!await p.evaluate(()=>window.testCopy));
     assert(await p.isHidden("#manualInvite"));
     await p.fill("#linkPassword",expected);
     await copy.click();
     await p.waitForSelector("#forgetCopy");
   }else{
     assert(await p.isHidden("#linkPassword"));
     await copy.click();
   }
   await p.waitForSelector(clipboard?'#inviteStatus:text("Copied")':"#manualInvite");
   const href=clipboard?await p.evaluate(()=>window.testCopy):await p.inputValue("#manualInvite");
   assert(href===expected);
   assert(!await p.evaluate(()=>JSON.parse(localStorage["streamdeck:account:v1"]).inviteKey));
   console.log("Primary Copy remote link produced exact credential URL via",clipboard?"clipboard":"manual copy");
   assert(!(await p.inputValue("#linkPassword")));
   await p.click("#closeAccount");
   await p.waitForSelector(".channel-item");
   await p.reload();
   await p.click("#playerSettings");
   await p.waitForSelector("#copyInvite:enabled");
   assert(await p.isHidden("#linkPassword"));
   await p.evaluate(()=>Object.defineProperty(navigator,"clipboard",{configurable:true,value:{
     writeText:async value=>{window.testCopy=value;}
   }}));
   await copy.click();
   await p.waitForSelector('#inviteStatus:text("Copied")');
   assert(await p.evaluate(value=>window.testCopy===value,expected));
   await p.click("#forgetCopy");
   await p.waitForSelector("#linkPassword");
   await p.click("#closeAccount");
   await p.click("#playerSettings");
   await p.waitForSelector("#linkPassword");
   await p.click("#closeAccount");
   console.log("One-tap password link after reload and removal of saved copy passed");
   return href;
 }
 const c=await open(),d=await open();
 const shortURL=await linkedPlayer(c,short),specialURL=await linkedPlayer(d,special);
 const savedKey="streamdeck:remote:group:v1";
 await m.goto(shortURL);
 await m.waitForSelector('#groupName:text("Test-Home")');
 await m.waitForSelector('#groupCount:text-is("1 of 1 TV connected")');
 await m.click("[data-act=next]");
 await c.waitForSelector('#playerTitle:text("#1")');
 assert(!m.url().includes("#"));
 const saved=await m.evaluate(k=>localStorage[k],savedKey);
 assert(saved&&!saved.includes(short));
 await m.goto(url+"remote.html#user=Test-Home&password=wrong-value");
 await m.waitForSelector("#status:text('DISCONNECTED')");
 assert((await m.evaluate(k=>localStorage[k],savedKey))===saved);
 await m.goto(specialURL);
 await m.waitForSelector('#groupCount:text-is("1 of 1 TV connected")');
 await m.click("[data-act=next]");
 await d.waitForSelector('#playerTitle:text("#1")');
 assert.match(await c.innerText("#playerTitle"),/#1/);
 assert(!await m.evaluate(pw=>JSON.stringify(localStorage).includes(pw),special));
 await m.reload();
 await m.waitForSelector("fieldset:enabled");
 await m.click("[data-act=next]");
 await d.waitForSelector('#playerTitle:text("#2")');
 assert.deepEqual(errors,[]);
 console.log("Password URLs, reserved characters, rejected link, saved pairing replacement and reload passed");
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
