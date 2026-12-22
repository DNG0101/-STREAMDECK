import {browserRecognizer,startBrowserSpeech} from "./voice-native.js";

// Reuse the existing GitHub Pages deployment and models on the same origin.
// No microphone stream is posted to these URLs.
let vosk;
function loadVosk() {
  if (!vosk) vosk=new Promise((resolve,reject)=>{
    const script=document.createElement("script");
    script.src="/Assistance/vosk.js";
    script.onload=resolve;
    script.onerror=()=>{vosk=null;reject(Error("Vosk unavailable"));};
    document.head.append(script);
  });
  return vosk;
}
async function offline(run, name, opts, hooks) {
  const {signal}=run.abort;
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) throw Error("No microphone support");
  const ctx=run.ctx=new AudioContext();
  await ctx.resume();
  signal.throwIfAborted();
  const stream=await navigator.mediaDevices.getUserMedia({audio:{
    echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1
  }});
  if (signal.aborted) { stream.getTracks().forEach(t=>t.stop());return; }
  run.stream=stream;
  stream.getAudioTracks()[0].onended=()=>hooks.fail("audio-capture");
  await ctx.audioWorklet.addModule("/Assistance/capture.js");
  signal.throwIfAborted();
  if (name==="whisper") {
    const {connectWhisper}=await import("/Assistance/whisper.js");
    signal.throwIfAborted();
    run.cutoff=0;
    run.whisperOptions={model:"Xenova/whisper-tiny.en",language:null};
    return connectWhisper(run,{
      onReady:hooks.ready,onFrame:()=>{},onStatus:hooks.progress,onError:hooks.fail,
      onText:(text,start,end,confidence)=>hooks.hear(text,true,confidence)
    });
  }
  const [{captureInput,pcm16k}]=await Promise.all([import("/Assistance/engine.js"),loadVosk()]);
  signal.throwIfAborted();
  const file=opts.lang==="en-IN"?"india":"english";
  const model=run.model=new window.Vosk.Model(new URL("/Assistance/"+file+".tar.gz",location.href).href,-1);
  model.worker.onerror=()=>hooks.fail("Vosk worker failed");
  model.on("error",()=>hooks.fail("Vosk load failed"));
  model.on("load",event=>{
    if (signal.aborted) return;
    if (!event.result) return hooks.fail("Vosk model unavailable");
    try {
      const rec=new model.KaldiRecognizer(16000);
      rec.setWords(true);
      rec.on("result",e=>{if (e.result.text) hooks.hear(e.result.text,true);});
      let previous="";
      rec.on("partialresult",e=>{
        const s=e.result.partial;
        if (s && s!==previous) hooks.hear(s,false);
        previous=s;
      });
      const node=captureInput(run);
      node.onprocessorerror=()=>hooks.fail("audio-capture");
      node.port.onmessage=({data})=>{if(!signal.aborted) rec.acceptWaveformFloat(pcm16k(data),16000);};
      hooks.ready();
    } catch { hooks.fail("Vosk startup failed"); }
  });
}

export function listen(opts, callbacks) {
  const order=opts.engine==="auto"?["device","vosk","whisper"]:[opts.engine];
  let current,stopped=false;
  function dispose() {
    const run=current;
    current=null;
    if (!run) return;
    clearTimeout(run.timer);
    run.abort.abort();
    run.stop?.();
    run.capture?.port.close();
    run.model?.worker?.terminate();
    run.stream?.getTracks().forEach(track=>track.stop());
    run.ctx?.close().catch(()=>{});
  }
  async function next() {
    if (stopped) return;
    dispose();
    const name=order.shift();
    const run=current={abort:new AbortController()};
    const active=()=>current===run && !stopped;
    const hooks={
      ready:()=>{if(active()){clearTimeout(run.timer); callbacks.ready(name);}},
      progress:msg=>{if(active()) callbacks.progress(msg);},
      hear:(...args)=>{if(active()) callbacks.hear(...args);},
      fail:reason=>{
        if (!active()) return;
        dispose();
        if (["not-allowed","NotAllowedError","SecurityError"].includes(reason))
          return callbacks.error("Microphone blocked. Check site permissions.");
        if (["audio-capture","NotFoundError","NotReadableError"].includes(reason))
          return callbacks.error("Check the microphone and try again.");
        if (order.length) return next();
        callbacks.error("Speech unavailable. Check language support or choose another engine.");
      }
    };
    try {
      if (name==="device" || name==="online") {
        const Ctor=browserRecognizer();
        const local=name==="device";
        if (!Ctor) throw Error("Browser speech unavailable");
        if (local && Ctor.available) {
          const support=await Ctor.available({langs:[opts.lang],processLocally:true});
          if (support!=="available") throw Error("No installed language pack");
        }
        if (!active()) return;
        run.stop=startBrowserSpeech({Ctor,lang:opts.lang,local,
          hints:[opts.name,"channel number","next channel","previous channel","volume up","volume down","full screen","favourite mode"],
          onText:hooks.hear,onFailure:hooks.fail,
          onState:s=>{if(s==="listening") hooks.ready();else if(s==="reconnecting") hooks.progress("Restarting microphone…");}
        });
      } else {
        hooks.progress("Loading local "+name+"…");
        run.timer=setTimeout(()=>hooks.fail("Model timed out"),160000);
        await offline(run,name,opts,hooks);
      }
    } catch (e) { hooks.fail(e.name); }
  }
  queueMicrotask(next);
  return ()=>{stopped=true;dispose();};
}
