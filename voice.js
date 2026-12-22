import {VoiceSession,normalize} from "./voice-commands.js?v=tv10speech";
import {listen} from "./voice-engine.js?v=tv10speech";

const $=id=>document.getElementById(id);
const key="streamdeck:voice:v1";
export function voicePanel({phone=false,owner,wake,perform,prepare=()=>{}}) {
  const button=$("talk"), settings=$("voiceSettings"), status=$("voiceStatus");
  const dialog=document.createElement("dialog");
  dialog.setAttribute("aria-labelledby","voiceHeading");
  dialog.className="about-dialog voice-dialog";
  dialog.innerHTML='<form id="voiceForm"><p class="eyebrow">AUDIO ASSISTANCE</p>'+
    '<h2 id="voiceHeading">Choose a wake name</h2><label>Assistant name<input required id="wakeName" maxlength="32" placeholder="Raju" autocomplete="off"></label>'+
    '<label>Alternate pronunciation (optional)<input id="voiceAlias" maxlength="32" autocomplete="off" placeholder="Another spelling you hear"></label>'+
    '<label>Spoken English<select id="voiceLang"><option value="en-IN">India</option><option value="en-US">United States</option><option value="en-GB">United Kingdom</option></select></label>'+
    '<label>Recognition<select id="voiceEngine"><option value="auto">On-device first · local fallback</option><option value="device">Browser on-device only</option><option value="vosk">Local Vosk · TV commands</option><option value="whisper">Local Whisper</option><option value="online">Browser speech · may send audio online</option></select></label>'+
    '<p>Say your name before each command. Try “Raju, next channel” or “Raju, channel number 32”.</p>'+
    '<p>Listening stays on until you stop it or the browser suspends it. Local models download on first use. Indian English Vosk uses two models (about 80 MB). No recordings or transcripts are saved.</p>'+
    '<section class="voice-trial"><button id="tryVoice" type="button" class="button button-quiet" aria-pressed="false">Test my voice</button>'+
    '<output id="trialResult" role="status">Test without changing playback.</output></section>'+
    '<button class="button button-primary">Start listening</button> <button class="button button-quiet" type="button" id="voiceCancel">Cancel</button></form>';
  document.body.append(dialog);
  let prefs, stopEngine, session, running=false, engine="", messageTimer, sharedName="";
  try { prefs=JSON.parse(localStorage.getItem(key)); } catch {}
  if (!prefs || typeof prefs.name!=="string" || !prefs.name.trim()) prefs=null;
  function show(text) {
    status.textContent=text;
    status.hidden=!text;
  }
  function idle() {
    show(running ? "Say “"+prefs.name+"” · "+engine : "");
  }
  let endTrial,trialSession,trialTimer;
  function stopTrial(message="Test without changing playback.") {
    const active=!!endTrial;
    clearTimeout(trialTimer);
    trialSession?.clear();
    endTrial?.();
    endTrial=trialSession=null;
    $("trialResult").textContent=message;
    $("tryVoice").textContent="Test my voice";
    $("tryVoice").setAttribute("aria-pressed","false");
    if(active)owner(false);
  }
  function stop(message="") {
    stopTrial();
    const wasRunning=running;
    running=false;
    clearTimeout(messageTimer);
    session?.clear();
    stopEngine?.();
    session=stopEngine=null;
    button.textContent="Audio Assistance";
    button.setAttribute("aria-pressed","false");
    if (wasRunning) { wake(false);owner(false); }
    show(message);
    if(message) messageTimer=setTimeout(idle,7000);
  }
  function start() {
    if (running) stop();
    clearTimeout(messageTimer);
    prepare();
    running=true;
    owner(true,prefs.name);
    button.textContent="Stop mic";
    button.setAttribute("aria-pressed","true");
    show("Starting microphone…");
    session=new VoiceSession(prefs.name, intent=>{
      if (intent.action==="stop") return stop();
      perform(intent);
    },(armed,message)=>{
      clearTimeout(messageTimer);
      wake(armed);
      if (!message) return idle();
      show(message);
      if (!armed) messageTimer=setTimeout(idle,1800);
    });
    stopEngine=listen(prefs,{
      ready:name=>{engine=({device:"on device",online:"browser speech",vosk:"Vosk",whisper:"Whisper"})[name];if(!session.until) idle();},
      hear:(...args)=>session?.hear(...args),
      progress:message=>{if (!session.until) show(message);},
      error:stop
    });
  }
  function setup() {
    if (running) stop();
    $("wakeName").value=prefs?.name||sharedName;
    $("voiceAlias").value=prefs?.alias||"";
    $("voiceLang").value=prefs?.lang||"en-IN";
    $("voiceEngine").value=prefs?.engine||"auto";
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute("open","");
    $("wakeName").focus();
  }
  function dismiss() { stopTrial(); if(dialog.close) dialog.close(); else dialog.removeAttribute("open"); }
  dialog.oncancel=()=>stopTrial();
  $("voiceCancel").onclick=dismiss;
  $("voiceForm").oninput=e=>{e.target.setCustomValidity("");stopTrial();};
  function choices(){
    if (!$("voiceForm").reportValidity()) return;
    const field=$("wakeName"), name=normalize(field.value);
    if (!name || !/\p{L}/u.test(name)) {
      field.setCustomValidity("Include at least one letter.");field.reportValidity();return;
    }
    const alias=normalize($("voiceAlias").value);
    if(alias && !/\p{L}/u.test(alias)){
      $("voiceAlias").setCustomValidity("Include at least one letter.");
      $("voiceAlias").reportValidity();return;
    }
    return {name,alias,lang:$("voiceLang").value,engine:$("voiceEngine").value};
  }
  $("tryVoice").onclick=()=>{
    if(endTrial)return stopTrial();
    const opts=choices();
    if(!opts)return;
    owner(true,opts.name);
    const result=$("trialResult");
    const prompt="Say “"+opts.name+", next channel”.";
    $("tryVoice").textContent="Stop test";
    $("tryVoice").setAttribute("aria-pressed","true");
    result.textContent="Starting…";
    let heard="";
    trialSession=new VoiceSession(opts.name,intent=>{
      if(intent.action==="stop")return stopTrial();
      result.textContent=(intent.action==="next"?"Matched":"Different command")+" · Heard “"+heard+"”";
    },(armed,message)=>{if(message)result.textContent=message;});
    endTrial=listen(opts,{
      ready:()=>{result.textContent=prompt;clearTimeout(trialTimer);trialTimer=setTimeout(()=>stopTrial("Test ended after 30 seconds."),30000);},
      progress:s=>result.textContent=s,
      error:stopTrial,
      hear:(text,final,...rest)=>{
        if(final){heard=text.slice(0,100);result.textContent="Heard “"+heard+"” · "+prompt;}
        trialSession.hear(text,final,...rest);
      }
    });
  };
  $("voiceForm").onsubmit=e=>{
    e.preventDefault();
    const choice=choices();
    if(!choice)return;
    prefs=choice;
    // Online speech always requires a fresh explicit selection after reload.
    try { localStorage.setItem(key,JSON.stringify({...prefs,engine:prefs.engine==="online"?"auto":prefs.engine})); } catch {}
    dismiss();
    start();
  };
  button.onclick=()=>running?stop():prefs?start():setup();
  settings.onclick=setup;
  window.addEventListener("pagehide",()=>stop());
  document.addEventListener("visibilitychange",()=>{if(document.hidden){stopTrial();session?.close();}});
  return {stop,get active(){return running;},get name(){return prefs?.name||"";},
    pairedName(value){sharedName=String(value||"").slice(0,32);},
    disconnect(){if(phone){dismiss();stop();}}};
}
