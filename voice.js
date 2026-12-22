import {VoiceSession,normalize} from "./voice-commands.js";
import {listen} from "./voice-engine.js";

const $=id=>document.getElementById(id);
const key="streamdeck:voice:v1";
export function voicePanel({phone=false,owner,wake,perform,prepare=()=>{}}) {
  const button=$("talk"), settings=$("voiceSettings"), status=$("voiceStatus");
  const dialog=document.createElement("dialog");
  dialog.className="about-dialog voice-dialog";
  dialog.innerHTML='<form id="voiceForm"><p class="eyebrow">AUDIO ASSISTANCE</p>'+
    '<h2>Choose a wake name</h2><label>Assistant name<input required id="wakeName" maxlength="32" placeholder="Raju" autocomplete="off"></label>'+
    '<label>Spoken English<select id="voiceLang"><option value="en-IN">India</option><option value="en-US">United States</option><option value="en-GB">United Kingdom</option></select></label>'+
    '<label>Recognition<select id="voiceEngine"><option value="auto">On-device first · local fallback</option><option value="device">Browser on-device only</option><option value="vosk">Local Vosk</option><option value="whisper">Local Whisper</option><option value="online">Browser speech · may send audio online</option></select></label>'+
    '<p>Say “Raju, next channel” or “Raju, channel number 32”. Say the name again for each action.</p>'+
    '<p>Listening stays on until you stop it or the browser suspends it. Local models may download tens of MB. No recordings or transcripts are saved.</p>'+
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
  function stop(message="") {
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
    $("voiceLang").value=prefs?.lang||"en-IN";
    $("voiceEngine").value=prefs?.engine||"auto";
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute("open","");
    $("wakeName").focus();
  }
  function dismiss() { if(dialog.close) dialog.close(); else dialog.removeAttribute("open"); }
  $("voiceCancel").onclick=dismiss;
  $("wakeName").oninput=e=>e.target.setCustomValidity("");
  $("voiceForm").onsubmit=e=>{
    e.preventDefault();
    const field=$("wakeName"), name=normalize(field.value);
    if (!name || !/\p{L}/u.test(name)) {
      field.setCustomValidity("Include at least one letter.");field.reportValidity();return;
    }
    prefs={name,lang:$("voiceLang").value,engine:$("voiceEngine").value};
    // Online speech always requires a fresh explicit selection after reload.
    try { localStorage.setItem(key,JSON.stringify({...prefs,engine:prefs.engine==="online"?"auto":prefs.engine})); } catch {}
    dismiss();
    start();
  };
  button.onclick=()=>running?stop():prefs?start():setup();
  settings.onclick=setup;
  window.addEventListener("pagehide",()=>stop());
  document.addEventListener("visibilitychange",()=>{if(document.hidden && running) session?.close();});
  return {stop,get active(){return running;},get name(){return prefs?.name||"";},
    pairedName(value){sharedName=String(value||"").slice(0,32);},
    disconnect(){if(phone){dismiss();stop();}}};
}
