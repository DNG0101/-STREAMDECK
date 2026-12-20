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
await t.route('**/index.m3u',r=>r.fulfill({headers:{'access-control-allow-origin':'*'},body:'#EXTM3U\n'+[1,2,3].map(i=>'#EXTINF:-1,TV '+i+'\n'+url+'demo.webm?'+i).join('\n')}));
await t.goto(url);
await t.waitForSelector('.channel-item');
await t.keyboard.press('2'); await t.keyboard.press('Enter');
await t.waitForFunction(()=>!videoPlayer.paused);
const click=(p,a)=>p.click('[data-act='+a+']');
await click(t,'boost'); await t.waitForSelector('button.active[data-act=boost]');
await click(t,'prev'); await click(t,'prev');
assert.match(await t.innerText('#playerTitle'),/#3/);
await click(t,'full'); await t.waitForFunction(()=>!!document.fullscreenElement); await click(t,'full');
console.log('local pass');
await t.click('#pairPhone');
await t.waitForSelector('#code img');
await t.addScriptTag({path:require.resolve('jsqr')});
const qr=await t.evaluate(()=>{
 const i=document.querySelector('#code img'),c=document.createElement('canvas'),x=c.getContext('2d');
 c.width=c.height=i.naturalWidth;x.drawImage(i,0,0);
 return jsQR(x.getImageData(0,0,c.width,c.height).data,c.width,c.height).data;
});
console.log('QR decoded');
await m.goto(qr);
await m.waitForSelector('fieldset:enabled');
await click(m,'next');await m.waitForSelector('#now:text("#1")');
await m.click('#pad button:text("2")');await m.click('#pad button:text("Go")');
await m.waitForSelector('#now:text("#2")');
await click(m,'down'); await m.waitForSelector('#feedback:text("95%")');
await t.waitForFunction(()=>videoPlayer.readyState>=2);
await click(m,'boost');await m.waitForSelector('#feedback:text("125%")');
await click(m,'full'); await t.waitForSelector('.expanded');
await click(m,'full');await t.waitForSelector('.expanded',{state:'detached'});
assert(await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
await m.click('#leave');await t.waitForSelector('#pairPhone:text("Pair phone")');
await click(t,'next');assert.match(await t.innerText('#playerTitle'),/#3/);
console.log("remote pass");
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
