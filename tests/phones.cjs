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
 const t=await open(),m=await open(true),n=await open(true);
 await t.waitForSelector(".channel-item");
 await t.click('[data-act=next]');
 await t.addScriptTag({path:require.resolve("jsqr")});
 async function pair(p){
   await t.waitForSelector("#code img");
   const qr=await t.evaluate(()=>{
     const i=document.querySelector('#code img'),c=document.createElement('canvas'),x=c.getContext('2d');
     c.width=c.height=i.naturalWidth;x.drawImage(i,0,0);
     return jsQR(x.getImageData(0,0,c.width,c.height).data,c.width,c.height).data;
   });
   await p.goto(qr);
   await p.waitForSelector("fieldset:enabled");
   await t.waitForSelector("#pairing",{state:"hidden"});
 }
 for(const device of [m,n])await device.addInitScript(()=>{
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
 await t.click("#pairPhone");
 await pair(m);
 await t.click("#playerSettings");
 await t.click("#addPhone");
 await pair(n);
 await t.waitForSelector('#pairPhone:text-is("Phones · 2")');
 await n.click('[data-act=next]');
 await m.waitForSelector('#now:text("#2")');
 for(const p of [m,n]){
   await p.click("#talk");
   await p.fill("#wakeName","Raju");
   await p.click("#voiceForm .button-primary");
   await p.waitForFunction(()=>window.rec?.processLocally);
 }
 await m.waitForFunction(()=>rec.aborted);
 await n.evaluate(()=>say("Raju next channel"));
 await m.waitForSelector('#now:text("#3")');
 await n.click("#talk");
 console.log("Voice control transferred to the second microphone");
 await t.reload();
 await t.waitForSelector('#pairPhone:text-is("Phones · 2")');
 await t.waitForSelector('.channel-item');
 await m.click('[data-act=next]');
 await n.waitForSelector('#now:text("#1")');
 await t.click("#pairPhone");
 await t.click("#forgetAll");
 await t.click("#forgetAll");
 for(const p of [m,n])await p.waitForSelector('#status:text("DISCONNECTED")');
 assert.deepEqual(errors,[]);
 console.log("Separate QR pairings, reload and forget all passed");
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
