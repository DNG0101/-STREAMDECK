import {grammar,resolveSpeech,canonicalWake} from "./voice-commands.js?v=tv11speech";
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
  const load=file=>new Promise((resolve,reject)=>{
    const model=new window.Vosk.Model(new URL("/Assistance/"+file+".tar.gz",location.href).href,-1);
    (run.models ||= []).push(model);
    let loaded=false;
    const fail=()=>{
      if (signal.aborted) return;
      model.worker.terminate();
      if (loaded) hooks.fail("Vosk worker failed");
      else reject(Error("Model unavailable"));
    };
    model.worker.onerror=fail;
    model.on("error",fail);
    model.on("load",event=>{
      if (!event.result) return fail();
      loaded=true;
      resolve(model);
    });
  });
  // The English command vocabulary also covers names that the India
  // model routinely drops. Keep the selected accent for free speech.
  const english=load("english");
  const [primary,commands]=await Promise.all([
    opts.lang==="en-IN"?load("india").catch(()=>english):english,english
  ]);
  signal.throwIfAborted();
  const general=new primary.KaldiRecognizer(16000);
  const focused=new commands.KaldiRecognizer(16000,JSON.stringify(grammar(opts.name,opts.alias)));
  const frames=[0,0],pending=[[],[]];
  let previous="",sent=0,lastEnd=-1;
  // Both workers receive identical 100 ms packets. Match utterances by
  // audio time, even if one worker is faster or splits a phrase.
  function drain(){
    const processed=Math.min(...frames);
    while(pending[0].length || pending[1].length){
      const first=Math.min(...pending.map(q=>q[0]?.frame??Infinity));
      const pair=pending.map(q=>q[0]?.frame<=first+6?q[0]:null);
      if ((!pair[0] || !pair[1]) && processed<first+6) return;
      pair.forEach((v,i)=>{if(v) pending[i].shift();});
      const end=Math.max(...pair.map(v=>v?.end??-1));
      if(end>=0 && end<=lastEnd+.12) continue;
      lastEnd=Math.max(lastEnd,end);
      previous="";
      const text=resolveSpeech(opts,pair[0]?.text,pair[1]?.text,pair[1]?.confidence,pair[0]?.confidence);
      if (text) hooks.hear(text,true);
    }
  }
  [general,focused].forEach((rec,i)=>{
    rec.setWords(true);
    rec.on("result",({result})=>{
      if(signal.aborted)return;
      frames[i]++;
      if(result.text) pending[i].push({frame:frames[i],text:result.text,end:result.result?.at(-1)?.end,confidence:result.result?.[0]?.conf});
      drain();
    });
    rec.on("partialresult",({result})=>{
      if(signal.aborted)return;
      frames[i]++;
      drain();
      if(i===1 && result.partial && result.partial!==previous && !result.partial.includes("[unk]")){
        previous=result.partial;
        hooks.hear(result.partial,false);
      }
    });
  });
  const node=captureInput(run);
  node.onprocessorerror=()=>hooks.fail("audio-capture");
  node.port.onmessage=({data})=>{
    if(signal.aborted)return;
    if(++sent-Math.min(...frames)>45) return hooks.fail("Decoder too slow");
    const pcm=pcm16k(data);
    focused.acceptWaveformFloat(pcm,16000);
    general.acceptWaveformFloat(pcm,16000);
  };
  hooks.ready();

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
    run.models?.forEach(model=>model.worker.terminate());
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
      hear:(...args)=>{if(active()) callbacks.hear(canonicalWake(args[0],opts),...args.slice(1));},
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
          hints:[opts.name,opts.alias||opts.name,"channel number","next channel","previous channel","volume up","volume down","full screen","favourite mode"],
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
