const {chromium}=require("playwright"),assert=require("node:assert/strict");
(async()=>{
 const browser=await chromium.launch(process.env.TEST_CHROMIUM?{executablePath:process.env.TEST_CHROMIUM}:{channel:"chrome"});
 try{
 const page=await browser.newPage();
 const url="http://127.0.0.1:8051/";
 const errors=[];
 page.on("pageerror",e=>errors.push(e.message));
 await page.route("**/index.m3u",r=>r.fulfill({headers:{"access-control-allow-origin":"*"},body:"#EXTM3U\n"+[1,2,3].map(n=>"#EXTINF:-1,TV "+n+"\n"+url+"surround.webm?"+n).join("\n")}));
 await page.addInitScript(()=>{
   window.graphs=[];
   const create=AudioContext.prototype.createMediaElementSource;
   AudioContext.prototype.createMediaElementSource=function(video){
     const src=create.call(this,video),connect=src.connect.bind(src);
     src.connect=node=>{
       const splitter=this.createChannelSplitter(2);
       node.connect(splitter);
       const meters=[0,1].map(i=>{
         const meter=this.createAnalyser();
         meter.fftSize=4096;meter.smoothingTimeConstant=0;
         splitter.connect(meter,i);
         return meter;
       });
       graphs.push({video,meters});
       return connect(node);
     };
     return src;
   };
   window.levels=()=>graphs.at(-1).meters.map(m=>{
     const bins=new Float32Array(m.frequencyBinCount);
     m.getFloatFrequencyData(bins);
     return [330,550,770,990,1210].map(f=>{
       const i=Math.round(f*m.fftSize/m.context.sampleRate);
       return Math.round(Math.max(...bins.slice(i-2,i+3)));
     });
   });
 });
 await page.goto(url);
 await page.waitForSelector(".channel-item");
 await page.keyboard.press("1");await page.keyboard.press("Enter");
 await page.waitForFunction(()=>videoPlayer.currentTime>.2);
 // Suspend boost activation, then deliberately let a newer mute win.
 await page.evaluate(()=>{
   const Base=window.AudioContext;
   window.AudioContext=class extends Base {
     get state(){return window.releaseResume?"running":"suspended";}
     resume(){return new Promise(resolve=>{window.releaseResume=resolve;});}
   };
 });
 await page.click("[data-act=boost]");
 await page.waitForFunction(()=>!!window.releaseResume);
 await page.click("[data-act=mute]");
 await page.evaluate(()=>releaseResume());
 assert(await page.evaluate(()=>videoPlayer.muted && !graphs.length));
 await page.click("[data-act=mute]");
 await page.waitForFunction(()=>!videoPlayer.muted);
 await page.click("#stereo");
 await page.waitForFunction(()=>graphs.length===1 && levels().every(row=>row[2]>-60),null,{timeout:8000});
 await page.waitForTimeout(350); // Fill the analyser window after connecting the graph.
 const [left,right]=await page.evaluate(()=>levels());
 console.log("Stereo output dB",left,right);
 assert(left[0]>-55 && right[1]>-55 && left[3]>-55 && right[4]>-55);
 assert(left[0]>right[0]+10 && right[1]>left[1]+10);
 await page.click("[data-act=boost]");
 await page.waitForSelector("button.active[data-act=boost]");
 assert.equal(await page.evaluate(()=>graphs.length),1);
 await page.evaluate(()=>{
   for(let i=0;i<19;i++)document.querySelector("[data-act=next]").click();
 });
 await page.waitForFunction(()=>videoPlayer.currentTime>.2);
 assert(await page.evaluate(()=>document.querySelectorAll("video").length===1 &&
   videoPlayer.currentSrc.endsWith("?2") && graphs[0].video.paused && !graphs[0].video.isConnected));
 await page.waitForFunction(()=>levels().every(row=>row.every(db=>db < -80)));
 await page.click("#stereo");
 await page.waitForFunction(()=>graphs.length===2 && levels()[0][0]>-55);
 await page.click("#stereo");
 await page.waitForFunction(()=>videoPlayer.currentTime>.2 && !graphs[1].video.isConnected);
 assert(await page.evaluate(()=>!videoPlayer.paused && !videoPlayer.muted));
 const trackTest=await page.evaluate(async()=>{
   const {watchTracks}=await import("./channel-audio.js");
   const video=new EventTarget(),select=document.createElement("select");
   video.audioTracks=Object.assign(new EventTarget(),{length:2,
     0:{label:"Surround",language:"te",enabled:true,channels:"6"},
     1:{label:"Stereo",language:"te",enabled:false,channels:"2"}});
   const stop=watchTracks(video,null,null,select);
   await Promise.resolve();
   const flags=()=>Array.from(video.audioTracks,t=>t.enabled);
   const initial=flags();
   select.selectedIndex=0;
   select.dispatchEvent(new Event("change"));
   video.audioTracks.dispatchEvent(new Event("change"));
   await Promise.resolve();
   const after=flags();
   stop();
   return [initial,after,select.hidden];
 });
 assert.deepEqual(trackTest,[[false,true],[true,false],true]);
 assert.deepEqual(errors,[]);
 console.log("Music, centre, surround, single output, switching and original playback passed");
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
