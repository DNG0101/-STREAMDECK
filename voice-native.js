// Adapted from DNG0101/Assistance site/native.js at fbeb3a6.
export function browserRecognizer(scope = globalThis) {
  return scope.SpeechRecognition || scope.webkitSpeechRecognition || null
}
// Like JSVoice/annyang, use final results only, restart cleanly after service
// endpoints, and keep permission failures separate from transient failures.
export function startBrowserSpeech({Ctor,lang,local=false,onText,onState,onFailure,hints=[],
  schedule=(fn,ms)=>setTimeout(fn,ms),cancel=id=>clearTimeout(id),startupMs=30000}) {
  const r = new Ctor()
  if (local && !('processLocally' in r)) throw Error('On-device recognition unavailable')
  if (local) r.processLocally = true
  r.lang=lang
  r.continuous=true
  r.interimResults=true
  r.maxAlternatives=3
  // Newer browser implementations offer phrase biasing. Unsupported engines
  // continue normally; never depend on this optional API.
  try {
    const Phrase=globalThis.SpeechRecognitionPhrase
    if(Phrase&&'phrases' in r) r.phrases=[...new Set(hints.filter(Boolean))].slice(0,16).map(text=>new Phrase(text,2))
  } catch {}
  let closed=false,timer=null,watchdog=null,retries=0,startedAt=0,failed=false
  const completed=new Set()
  const clearStartup=()=>{
    if(watchdog!==null) cancel(watchdog)
    watchdog=null
  }
  const stop=()=>{
    if (closed) return
    closed=true
    if (timer!==null) cancel(timer)
    clearStartup()
    r.onstart=r.onend=r.onerror=r.onresult=r.onspeechstart=r.onspeechend=null
    try {r.abort()} catch {}
  }
  const fail=(code)=>{
    if (closed || failed) return
    failed=true
    stop()
    onFailure(code)
  }
  const begin=()=>{
    if(closed) return
    timer=null
    startedAt=0
    completed.clear()
    clearStartup()
    watchdog=schedule(()=>fail('startup-timeout'),startupMs)
    try {r.start()} catch(e) {fail(e.name||'start-failed')}
  }
  r.onstart=()=>{if(!closed){clearStartup();startedAt=Date.now();onState('listening')}}
  r.onspeechstart=()=>{if(!closed)onState('hearing')}
  r.onspeechend=()=>{if(!closed)onState('processing')}
  r.onresult=e=>{
    if(closed) return
    for(let i=e.resultIndex??0;i<e.results.length;i++){
      const item=e.results[i]
      if (!item?.length) continue
      if(completed.has(i)) continue
      if (item.isFinal) {completed.add(i);retries=0}
      onText(item[0].transcript,!!item.isFinal,item[0].confidence,
        Array.from(item,a=>({text:a.transcript,confidence:a.confidence})))
      if(closed)break
    }
  }
  r.onerror=e=>{
    if(closed) return
    if(e.error==='no-speech'||e.error==='aborted') return
    fail(e.error||'unknown')
  }
  r.onend=()=>{
    if(closed||timer!==null)return
    clearStartup()
    if (startedAt && Date.now()-startedAt>15000) retries=0
    if(++retries>5)return fail('restart-limit')
    onState('reconnecting')
    timer=schedule(begin,Math.min(2000,250*retries))
  }
  begin()
  return stop
}
