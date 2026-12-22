// Exercise the deployed Assistance assets with synthetic microphone audio.
const {chromium}=require("playwright");
(async()=>{
  const browser=await chromium.launch({channel:"chrome"});
  try {
    const p=await browser.newPage();
    p.on("pageerror",console.error);
    p.on("console",m=>console.log(m.text().slice(0,160)));
    await p.goto("http://127.0.0.1:8052/voice-test.html");
    await p.evaluate(async()=>{
      const {listen}=await import("./voice-engine.js");
      const {VoiceSession}=await import("./voice-commands.js");
      const ctx=new AudioContext();
      const dest=ctx.createMediaStreamDestination();
      navigator.mediaDevices.getUserMedia=async()=>dest.stream;
      const audio=await ctx.decodeAudioData(await (await fetch("voice.wav")).arrayBuffer());
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error("Audio test timed out")),75000);
        const session=new VoiceSession("alexa",intent=>{
          if(intent.action==="next"){clearTimeout(timer);stop();resolve();}
        },()=>{});
        const stop=listen({engine:"vosk",lang:"en-US",name:"alexa"},{
          async ready(){
            await ctx.resume();
            const source=ctx.createBufferSource();
            source.buffer=audio;
            source.connect(dest);
            source.start(ctx.currentTime+.6);
          },
          hear(text,final){console.log(text,final);session.hear(text,final);},
          progress:console.log,error:reject
        });
      });
      await ctx.close();
    });
    console.log("Synthetic speech through local Vosk passed");
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
