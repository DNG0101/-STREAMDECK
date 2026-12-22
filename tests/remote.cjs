const {chromium}=require("playwright"), assert=require("node:assert/strict");
(async()=>{
const browser=await chromium.launch({channel:'chrome'});
try{
const clients=new Map(), url="http://127.0.0.1:8051/";
async function page(width){
 const p=await browser.newPage({viewport:{width,height:820}});
 p.setDefaultTimeout(20000);
 p.on('pageerror',console.error);
 p.on('console',m=>{if(m.type()==="error")console.log(m.text())});
 await p.routeWebSocket(/peerjs/,ws=>{
   const src=new URL(ws.url()).searchParams.get("id");
   clients.set(src,ws);
   ws.onMessage(raw=>{
     const msg=JSON.parse(raw);
     if(msg.dst)clients.get(msg.dst)?.send(JSON.stringify({...msg,src}));
   });
   ws.send(JSON.stringify({type:'OPEN'}));
 });
 return p;
}
const t=await page(1280), m=await page(360);
await m.addInitScript(() => {
  const create = RTCPeerConnection.prototype.createDataChannel;
  RTCPeerConnection.prototype.createDataChannel = function(...args) {
    window.testChannel = create.apply(this,args);
    return window.testChannel;
  };
});
await t.route('**/index.m3u',r=>r.fulfill({headers:{'access-control-allow-origin':'*'},body:'#EXTM3U\n'+[1,2,3].map(i=>'#EXTINF:-1,TV '+i+'\n'+url+'demo.webm?'+i).join('\n')}));
for (const device of [t,m]) await device.addInitScript(()=>{
  window.SpeechRecognition=class {
    processLocally=false;
    start(){
      window.rec=this;
      const results=[];
      window.say=text=>{
        const item=[{transcript:text,confidence:.95}];
        item.isFinal=true;
        results.push(item);
        this.onresult?.({resultIndex:results.length-1,results});
      };
      this.onstart?.();
    }
    abort(){this.aborted=true;}
  };
});
await t.goto(url);
await t.waitForSelector('.channel-item');
await t.keyboard.press('2'); await t.keyboard.press('Enter');
await t.waitForFunction(()=>!videoPlayer.paused);
const click=(p,a)=>p.click('[data-act='+a+']');
await click(t,'boost'); await t.waitForSelector('button.active[data-act=boost]');
await click(t,'prev'); await click(t,'prev');
assert.match(await t.innerText('#playerTitle'),/#3/);
async function checkCover() {
  await t.waitForFunction(()=>{
    const v=document.querySelector('video'), rect=v.getBoundingClientRect();
    return getComputedStyle(v).objectFit==='cover' && rect.width===innerWidth &&
      rect.height===innerHeight && rect.x===0 && rect.y===0;
  });
}
await click(t,'full'); await t.waitForFunction(()=>!!document.fullscreenElement);
await checkCover();
await click(t,'full');
await t.waitForFunction(()=>!document.fullscreenElement);
await click(t,'pip');
await t.waitForFunction(()=>document.pictureInPictureElement === videoPlayer ||
  document.querySelector('#stage').classList.contains('mini-player'));
await click(t,'pip');
await t.waitForFunction(()=>!document.pictureInPictureElement &&
  !document.querySelector('#stage').classList.contains('mini-player'));
// Check the same playing element through TV navigation, rotations and PiP fallback.
await t.waitForFunction(()=>videoPlayer.videoWidth>0);
await t.click('#tvMode');
await t.waitForSelector('html.tv');
assert(await t.locator('[data-act=toggle]').evaluate(el=>el===document.activeElement));
await t.keyboard.press('ArrowRight');
assert(await t.locator('#browse').evaluate(el=>el===document.activeElement));
await t.keyboard.press('Enter');
await t.waitForSelector('.channel-item:focus');
await t.keyboard.press('ArrowUp');
await t.keyboard.press('Enter');
await t.waitForSelector('#playerTitle:text("#2")');
await t.waitForSelector('.channel-item.selected:focus');
await t.click('#tvMode');
await click(t,'next');
await t.waitForFunction(()=>videoPlayer.videoWidth>0);
console.log("TV focus, selection and retained focus passed");
await t.evaluate(()=>{
  Object.defineProperty(document,"pictureInPictureEnabled",{configurable:true,value:false});
});
await click(t,'pip');
await t.waitForSelector('#stage.mini-player');
await m.goto(url+"remote.html");
const screens=[[320,568],[390,844],[667,375],[800,480],[1024,600],[1366,768],[1920,1080]];
for (const [width,height] of screens) {
  await t.setViewportSize({width,height});
  await m.setViewportSize({width,height});
  for (const p of [t,m]) {
    const overflow=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
    assert(overflow<=1, p.url()+" overflow at "+width+" by "+overflow);
  }
  await t.waitForFunction(()=> {
    const r=document.querySelector("#stage").getBoundingClientRect();
    return r.left>=0 && r.top>=0 && r.right<=innerWidth+1 && r.bottom<=innerHeight+1;
  });
  assert(await t.isVisible('#moveMini'));
  await t.click('#moveMini');
  assert(await t.isVisible('#stage.mini-player [data-act=pip]'));
  console.log("Screen and floating player passed",width,height);
}
await m.setViewportSize({width:360,height:820});
await t.setViewportSize({width:1280,height:820});
await t.keyboard.press('Escape');
await t.waitForSelector('#stage.mini-player',{state:'detached'});
// Simulate WebKit's presentation API in Chrome, then a platform denial.
await t.evaluate(()=>{
  const v=document.querySelector("video");
  v.webkitPresentationMode="inline";
  v.webkitSupportsPresentationMode=()=>true;
  v.webkitSetPresentationMode=mode=>{
    v.webkitPresentationMode=mode;
    v.dispatchEvent(new Event("webkitpresentationmodechanged"));
  };
});
await click(t,'pip');
await t.waitForFunction(()=>videoPlayer.webkitPresentationMode==="picture-in-picture");
await click(t,'pip');
await t.waitForFunction(()=>videoPlayer.webkitPresentationMode==="inline");
await t.evaluate(()=>{videoPlayer.webkitSetPresentationMode=()=>{throw Error("Unavailable")};});
await click(t,'pip');
await t.waitForSelector('#stage.mini-player');
await click(t,'pip');
await t.evaluate(()=>{
  delete document.pictureInPictureEnabled;
  delete videoPlayer.webkitPresentationMode;
  delete videoPlayer.webkitSupportsPresentationMode;
  delete videoPlayer.webkitSetPresentationMode;
});
console.log("Simulated WebKit and refused PiP passed");

console.log('local pass');
await t.click('#pairPhone');
await t.waitForSelector('#code img');
const nativeSession = () => t.evaluate(()=>document.fullscreenElement===document.documentElement);
assert(await nativeSession(), 'Pairing must start native fullscreen');
assert(!await t.isVisible('body.cinema'));
await t.addScriptTag({path:require.resolve('jsqr')});
const qr=await t.evaluate(()=>{
 const i=document.querySelector('#code img'),c=document.createElement('canvas'),x=c.getContext('2d');
 c.width=c.height=i.naturalWidth;x.drawImage(i,0,0);
 return jsQR(x.getImageData(0,0,c.width,c.height).data,c.width,c.height).data;
});
console.log('QR decoded');
await m.goto("about:blank");
await m.goto(qr);
await m.waitForSelector('fieldset:enabled');
// Mode is shared. Editing stars must never select a row.
await m.waitForSelector('#mode:text("Local mode")');
await m.click('#mode');
await t.waitForSelector('[data-act=mode][aria-pressed=true]');
await click(m,'next');
await m.waitForSelector('#feedback:text("No favourites")');
assert.match(await t.innerText('#playerTitle'),/#3/);
await click(t,'mode');
await m.waitForSelector('#mode[aria-pressed=false]');
await m.click('#star');
await t.waitForSelector('[data-act=star][aria-pressed=true]');
await m.click('#channels');
await m.locator('#choices .guide-star').first().click();
await t.waitForSelector('.channel-item:first-child .is-favorite');
assert.match(await t.innerText('#playerTitle'),/#3/);
await m.click('#favorites');
await m.waitForSelector('#count:text("1–2 of 2")');
await m.click('#done');
await click(m,'next');
await m.waitForSelector('#now:text("#1")');
await click(m,'prev');
await m.waitForSelector('#now:text("#3")');
await click(m,'prev');
await m.waitForSelector('#now:text("#1")');
await click(m,'next');
await m.waitForSelector('#now:text("#3")');
await m.click('#star');
await m.waitForSelector('#star[aria-pressed=false]');
await m.click('#channels');
await m.waitForSelector('#count:text("1–1 of 1")');
await m.click('#choices .guide-star');
await m.waitForSelector('#count:text("Tap All")');
await m.click('#allChannels');
await m.waitForSelector('#count:text("1–3 of 3")');
await m.click('#done');
console.log("Mode sync, phone stars, empty list and wrapping passed");
await t.locator('.favorite-button').nth(1).click();
await m.click('#channels');
await m.waitForSelector('#choices button[aria-current=true][data-number="3"]');
assert.equal(await m.locator('#choices [data-number]').count(),3);
await m.click('#favorites');
await m.waitForSelector('#count:text("1–1 of 1")');
assert.equal(await m.locator('#choices [data-number]').first().getAttribute('data-number'),'2');
await m.click('#allChannels');
await m.waitForSelector('#count:text("1–3 of 3")');
await m.fill('#findChannel','TV 1');
await m.waitForSelector('#choices button[data-number="1"]');
assert.equal(await m.locator('#choices [data-number]').count(),1);
await m.click('#choices [data-number]');
await t.waitForSelector('#playerTitle:text("#1")',{timeout:2500});
await m.waitForSelector('#now:text("#1")');
assert(await m.isHidden('#guide'));
assert.equal(await m.innerText('[data-act=jump]'),'Jump #3');
assert(await nativeSession());
console.log('Phone directory, favorites, search, immediate tune and history passed');
assert.equal(await m.getByRole('button',{name:'Go',exact:true}).count(),0);
const press = label => m.getByRole('button',{name:label,exact:true}).click();
await press('3');
await t.waitForSelector('#pending:text("CH 3")');
await press('Clear number');
await t.waitForSelector('#pending',{state:'hidden'});
await press('0');
await t.waitForSelector('#pending:text("CH 0")');
await press('1');
await t.waitForSelector('#pending:text("CH 01")');
await press('Backspace');
await t.waitForSelector('#pending:text-is("CH 0")');
await t.waitForTimeout(1200);
const start=Date.now();
await press('2');
await t.waitForSelector('#pending:text("CH 02")');
await m.waitForSelector('#feedback:text("Channel 02")');
await t.waitForTimeout(3150);
assert.match(await t.innerText('#playerTitle'),/#1/);
assert.equal(await t.innerText('#pending'),'CH 02');
await m.waitForSelector('#now:text("#2")',{timeout:3000});
assert(Date.now()-start >= 3950);
assert(await t.isHidden('#pending'));
console.log('Four-second tuning passed', Date.now()-start);
// Jump cancels pending digits and toggles both ways across channel history.
await press('3');
await t.waitForSelector('#pending:text("CH 3")');
await click(m,'jump');
await m.waitForSelector('#now:text("#1")');
assert(await t.isHidden('#pending'));
await click(m,'jump');
await m.waitForSelector('#now:text("#2")');
// A remote PiP command must work without activation in the player.
await click(m,'pip');
await t.waitForSelector('#stage.mini-player');
await m.waitForSelector('[data-act=pip]:text("Exit PiP")');
assert(await nativeSession());
await click(m,'jump');
await m.waitForSelector('#now:text("#1")');
assert(await t.isVisible('#stage.mini-player'));
await click(m,'jump');
await m.waitForSelector('#now:text("#2")');
await click(m,'pip');
await t.waitForSelector('#stage.mini-player',{state:'detached'});
await click(m,'pip');
await t.waitForSelector('#stage.mini-player');
await click(m,'full');
await t.waitForSelector('body.cinema');
assert(await t.isHidden('#stage.mini-player'));
await click(m,'full');
await t.waitForSelector('body.cinema',{state:'detached'});
assert(await nativeSession());
await click(m,'down'); await m.waitForSelector('#feedback:text("95%")');
await t.waitForFunction(()=>videoPlayer.readyState>=2);
await click(m,'boost');await m.waitForSelector('#feedback:text("125%")');
// No local activation after QR pairing, including repeated transitions.
for (let i=0;i<2;i++) {
  await click(m,'full');
  await t.waitForSelector('body.cinema');
  assert(await nativeSession());
  assert(await t.isHidden('#maximize'));
  await checkCover();
  await click(m,'full');
  await t.waitForSelector('body.cinema',{state:'detached'});
  assert(await nativeSession());
}
console.log("Native fullscreen persisted across both remote toggles");
assert(await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
assert(!m.url().includes('#'));
await m.evaluate(()=>window.testChannel.close());
await m.waitForSelector('fieldset:disabled');
await m.waitForSelector('fieldset:enabled');
assert(await nativeSession());
await m.reload();
await m.waitForSelector('fieldset:enabled');
await m.waitForSelector('#now:text("#2")');
await click(m,'next');
await t.waitForSelector('#playerTitle:text("#3")');
await click(m,'prev');
await t.waitForSelector('#playerTitle:text("#2")');
console.log("Channel recovery and phone reload passed");
await t.click("#talk");
await t.fill("#wakeName","Raju");
await t.fill("#voiceAlias","Raj oo");
await t.click("#tryVoice");
await t.waitForFunction(()=>window.rec?.processLocally);
await t.evaluate(()=>say("Raj oo next channel"));
assert.match(await t.innerText("#trialResult"),/Matched/);
assert.match(await t.innerText("#playerTitle"),/#2/);
await t.click("#tryVoice");
assert(await t.evaluate(()=>rec.aborted));
await t.click("#voiceForm .button-primary");
await t.waitForFunction(()=>window.rec?.processLocally);
await t.evaluate(()=>say("next channel"));
assert.match(await t.innerText("#playerTitle"),/#2/);
assert(await t.evaluate(()=>{
  const volume=videoPlayer.volume;
  say("raju");
  return videoPlayer.volume===volume;
}),"Voice listening must not attenuate the channel");
await t.evaluate(()=>{say("next channel");say("previous channel");});
await t.waitForSelector('#playerTitle:text("#3")');
await t.click("#talk");
assert(await t.evaluate(()=>rec.aborted));
await t.click("#talk");
await t.waitForFunction(()=>!rec.aborted);
await m.click("#talk");
assert.equal(await m.inputValue("#wakeName"),"raju");
await m.click("#voiceForm .button-primary");
await t.waitForFunction(()=>rec.aborted);
await m.evaluate(()=>say("Raju channel number two"));
await t.waitForSelector('#playerTitle:text("#2")');
await m.evaluate(()=>say("Raju mute"));
await t.waitForFunction(()=>document.querySelector("video").muted);
await m.evaluate(()=>say("Raju unmute"));
await t.waitForFunction(()=>!document.querySelector("video").muted);
await m.evaluate(()=>say("Raju stop listening"));
assert(await m.evaluate(()=>rec.aborted));
await m.reload();
await m.waitForSelector('fieldset:enabled');
await m.click("#talk");
await m.waitForFunction(()=>window.rec?.processLocally);
await m.click("#talk");
console.log("Voice commands, saved wake name, stop and phone microphone handover passed");
await m.click('#leave');await t.waitForSelector('#pairPhone:text("Pair phone")');
await t.waitForFunction(()=>!document.fullscreenElement);
await click(t,'next');assert.match(await t.innerText('#playerTitle'),/#3/);
await m.reload();
await m.waitForSelector('#status:text("DISCONNECTED")');
assert(await m.isDisabled('[data-act=next]'));
assert(await m.isDisabled('#pad button:first-child'));
assert(await m.evaluate(()=>!localStorage.getItem('streamdeck:remote:v4:phone')));
await t.click('#pairPhone');
await t.waitForSelector('#code img');
const url2=await t.evaluate(()=>{
 const i=document.querySelector('#code img'),c=document.createElement('canvas'),x=c.getContext('2d');
 c.width=c.height=i.naturalWidth;x.drawImage(i,0,0);
 return jsQR(x.getImageData(0,0,c.width,c.height).data,c.width,c.height).data;
});
await m.goto(url2);
await m.waitForSelector('fieldset:enabled');
await t.reload();
await t.waitForSelector('.channel-item');
await t.waitForSelector('#pairPhone:text-is("Forget phone")');
assert.equal(await t.locator('.channel-item .is-favorite').count(),1);
assert(await t.locator('.channel-item').nth(1).locator('.is-favorite').count());
assert.equal(await t.innerText('[data-act=mode]'),'Local mode');
console.log('Favourites persisted on the player after reload');
await m.waitForSelector('fieldset:enabled');
await click(m,'next');
await t.waitForSelector('#playerTitle:text("#1")');
await t.click('#pairPhone');
await m.waitForSelector('#status:text("DISCONNECTED")');
console.log("Player reload and two-way forget passed");
console.log("remote pass");
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
