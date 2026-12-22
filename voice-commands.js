// Shared by the player and the remote. One completed intent consumes a wake.
export const normalize = s => String(s).normalize("NFKC").toLowerCase()
  .replace(/['’]/g,"").replace(/[^\p{L}\p{M}\d]+/gu," ").trim();
const units = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const tens = "x x twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
export function spokenNumber(text) {
  const words = text.trim().replace(/\boh\b/g,"zero").split(/\s+/);
  if (words.every(w => /^\d+$/.test(w) || units.slice(0,10).includes(w))) {
    const digits = words.map(w => /^\d+$/.test(w) ? w : units.indexOf(w)).join("");
    return digits.length <= 7 ? Number(digits) : null;
  }
  function group(tokens) {
    let n = 0;
    if (!tokens.length) return null;
    if (tokens[1] === "hundred") {
      const u = units.indexOf(tokens[0]);
      if (u < 1 || u > 9) return null;
      n = u * 100;
      tokens = tokens.slice(2);
      if (!tokens.length) return n;
      if (tokens[0] === "and") tokens.shift();
    }
    const u = units.indexOf(tokens[0]), t = tens.indexOf(tokens[0]);
    if (tokens.length === 1 && u >= 0) return n + u;
    if (t < 2) return null;
    if (tokens.length === 1) return n + t*10;
    const last = units.indexOf(tokens[1]);
    return tokens.length === 2 && last > 0 && last < 10 ? n+t*10+last : null;
  }
  const split = words.indexOf("thousand");
  if (split < 0) return group(words);
  const high = group(words.slice(0,split)), tail = words.slice(split+1);
  if (tail[0] === "and") tail.shift();
  const low = tail.length ? group(tail) : 0;
  return high && low !== null ? high*1000+low : null;
}

const phrases = {
  next:"play next channel|next|next channel|forward channel|channel up|channel forward|channel next",
  prev:"play previous channel|previous|previous channel|before channel|backward channel|channel down|channel back|channel previous",
  jump:"jump|last channel|go back|jump back",
  play:"play|resume|resume playback", pause:"pause|pause playback", retry:"retry|retry channel",
  fullOn:"open full screen|full screen|fullscreen|full screen on|enter full screen|enter fullscreen|go full screen",
  fullOff:"exit full screen|exit fullscreen|full screen off|leave full screen|close fullscreen",
  pipOn:"turn on pip|pip|pip mode|pip on|enable pip|enter pip|picture in picture|floating window",
  pipOff:"turn off pip|exit pip|close pip|pip off|disable pip|exit picture in picture|close floating window",
  move:"move pip|move floating window",
  tvOn:"tv mode|enable tv mode",tvOff:"exit tv mode|disable tv mode",
  local:"local mode|all channels|show all channels", favourites:"favorite mode|favorites mode|show favorites|show favorite channels",
  list:"channels|channel list|open channel list|show channels|show channel list",
  muteOn:"mute|mute volume|mute sound",muteOff:"unmute|unmute volume|unmute sound",
  boost:"boost|boost volume|volume boost", unboost:"remove boost|disable boost", normal:"normal volume|maximum volume|max volume",
  minimum:"minimum volume|min volume", stop:"stop listening|microphone off|stop audio assistance"
};
const lookup = new Map(Object.entries(phrases).flatMap(([action,values])=>values.split("|").map(s=>[s,action])));
export function parseIntent(input) {
  let s = normalize(input).replace(/^un mute\b/,"unmute")
    .replace(/^sound off$/,"mute").replace(/^sound on$/,"unmute")
    .replace(/^exit pip mode$/,"exit pip").replace(/^exit p i p mode$/,"exit pip").replace(/\bfavourite/g,"favorite").replace(/\bp i p\b/g,"pip")
    .replace(/\bt v\b/g,"tv").replace(/\bper ?cent$/,"").trim()
    .replace(/^(?:please |kindly )/,"").replace(/ please$/,"");
  s=s.replace(/^(?:switch to|enter) (local|favorites?) mode$/,"$1 mode")
    .replace(/\bchannel no (?=\S)/,"channel number ");
  if (!s || /\b(?:dont|not|never|cancel|instead|except|no)\b/.test(s)) return null;
  const first=s.split(/ (?:and then|then|and) (?=(?:next|previous|volume|channel|mute|unmute|exit|play|pause|full|pip|local|favorite|boost|stop)\b)/)[0];
  if (first!==s) return parseIntent(first);
  const action = lookup.get(s);
  if (action) return {action};
  let m = /^(?:open |play |go to |switch to )?channel(?: number)? (.+)$/.exec(s);
  if (m) {
    const number = spokenNumber(m[1]);
    if (number !== null) return {action:"tune",number};
    if (/^(?:number |zero |one |two |three |four |five |six |seven |eight |nine |\d)/.test(m[1]+" ")) return null;
  }
  m = /^(?:set )?(volume|boost)(?: to)? (.+)$/.exec(s);
  if (m) {
    const number = spokenNumber(m[2]);
    if (number !== null) return {action:m[1]==="boost"?"setBoost":"setVolume",number};
  }
  m = /^(?:volume (up|down|increase|decrease)|(increase|decrease|raise|lower|turn up|turn down)(?: the)? volume)(?: (?:by )?(.+))?$/.exec(s);
  if (m) {
    const number = m[3] ? spokenNumber(m[3]) : 5;
    if (number !== null) return {action:/down|decrease|lower/.test(m[1]||m[2])?"lower":"raise",number};
  }
  m = /^(add|remove)(?: (?:this |current )?channel(?: number)?(?: (.+?))?)? (?:to|from) favorites?$/.exec(s);
  if (m) {
    const number = m[2] ? spokenNumber(m[2]) : undefined;
    if (number !== null) return {action:m[1]==="add"?"save":"remove",number};
  }
  if (/^(?:play|open) (?:mode|screen|picture|sound|number|up|down)$/.test(s)) return null;
  m = /^(search(?: for)?|open|play) (.+)$/.exec(s);
  if (m && m[2].length <= 80 && !/^(channel|volume|boost|full|pip)\b/.test(m[2]))
    return {action:m[1].startsWith("search")?"search":"find",query:m[2]};
  // "and" inside a channel number belongs to that number.
  const parts = s.split(/ (?:and then|then|and) /);
  if (parts.length>1) {
    for (let i=parts.length-1;i>0;i--) {
      const first = parseIntent(parts.slice(0,i).join(" and "));
      if (first) return first;
    }
  }
  return null;
}

function partial(s) {
  return [...lookup.keys()].some(k=>k.startsWith(s+" ")) ||
    /^(?:(?:open|play|go to|switch to) )?channel(?: number)?$/.test(s) ||
    /^(?:set |increase |decrease )?(?:volume|boost)(?: to| up| down| by)?$/.test(s) ||
    /^(?:add|remove)(?: channel)?$/.test(s) || /^(open|search|play)$/.test(s);
}

// Timings follow Assistance's WakeSession. Interim hypotheses never operate the player.
export class VoiceSession {
  constructor(name, emit, status, clock=()=>performance.now()) {
    this.name=normalize(name);
    this.emit=emit; this.status=status; this.clock=clock;
    this.last=-Infinity;
  }
  clear() {
    clearTimeout(this.timeout); clearTimeout(this.settle);
    this.until=0; this.pending=""; this.started=0; this.preview=0;
  }
  close(message="") { this.clear(); this.status(false,message); }
  arm() {
    clearTimeout(this.timeout);
    this.timeout=setTimeout(()=>this.close(),Math.max(1,this.until-this.clock()));
    this.status(true,"Listening for a command…");
  }
  commit(intent) {
    const now=this.clock();
    const key=JSON.stringify(intent);
    this.close();
    if (key===this.lastKey && now-this.last<1000) return;
    this.last=now; this.lastKey=key;
    this.emit(intent);
  }
  hear(raw,final=true,confidence,alternatives=[]) {
    const now=this.clock();
    if (this.until && now>this.until) this.close();
    if (confidence>0 && confidence<0.5) {
      if (final && this.until) this.close("Unclear speech. Please repeat.");
      return;
    }
    const words=normalize(raw).split(" ");
    const alias = s=>s.replace(/(.)\1+/g,"$1").replace(/jo$/,"ju");
    const names=this.name.split(" ");
    let wake=-1;
    for (let i=0;i<=words.length-names.length;i++) {
      if (names.every((n,j)=>words[i+j]===n || (n.length>=4 && alias(words[i+j])===alias(n)))) {
        if (wake<0 && i>0 && !["hey","ok","okay","hello"].includes(words.slice(0,i).join(" "))) continue;
        if (wake>=0 && parseIntent(words.slice(wake,i).join(" "))) break;
        wake=i+names.length;
      }
    }
    let part=words.slice(Math.max(wake,0)).join(" ");
    if (this.preview && final && wake<0) return this.close();
    if (wake>=0) {
      const extended=this.preview ? this.until : 0;
      clearTimeout(this.settle);
      if (!final && !this.preview) this.preview=now || 0.01;
      const start=this.preview || now;
      if (final) this.clear();
      this.started=start;
      this.until=Math.max(extended,start+4000);
      this.pending="";
      if (now>this.until) return this.close();
      this.arm();
    } else if (!this.until) return;
    if (!part) return;
    if (/^(?:cancel|never mind|stop command)$/.test(part)) return this.close("Cancelled");
    const s=(this.pending+" "+part).trim();
    const intent=parseIntent(s);
    if (!final) {
      if (this.pending && intent) clearTimeout(this.settle);
      if (intent || partial(s)) {
        this.until=Math.min(this.started+8000, Math.max(this.until,now+1200));
        this.arm();
      }
      return;
    }
    this.preview=0;
    if (!intent && !partial(s)) return this.close("Try the name again");
    clearTimeout(this.settle);
    if (intent) {
      for (const alt of alternatives.slice(1)) {
        const text=normalize(alt.text);
        const other=parseIntent(text.startsWith(this.name+" ")?text.slice(this.name.length+1):text);
        if (other && alt.confidence>=0.6 && JSON.stringify(other)!==JSON.stringify(intent))
          return this.close("Unclear command. Please repeat.");
      }
      if (!["tune","setVolume","setBoost"].includes(intent.action)) return this.commit(intent);
      this.settle=setTimeout(()=>this.commit(intent),650);
    }
    this.pending=s;
    this.until=Math.min(this.started+8000,Math.max(this.until,now+1200));
    this.arm();
  }
}

// The open recognizer retains arbitrary channel names. The second pass uses
// words from the controls, including separate syllables for out-of-vocabulary words.
export function grammar(name,alias="") {
  const commands=[...lookup.keys()].map(s=>s.replace("fullscreen","full screen").replace("unmute","un mute"));
  return [...new Set([name,alias,"hey "+name,"[unk]","no","not","do not","cancel",
    "un mute","and mute","on mute","an mute",name+" un mute",name+" mute","p i p mode",
    ...commands,...units,...tens.slice(2),"channel number","channel number two","hundred","thousand",
    "and","set volume to","volume up","volume down","increase volume","decrease volume",
    "add to favorites","remove from favorites"].filter(Boolean))];
}

export function canonicalWake(raw,{name,alias}) {
  let text=normalize(raw);
  if (!name) return text;
  if(text!==name && !text.startsWith(name+" ") && text!==alias && !(alias && text.startsWith(alias+" ")))
    text=text.replace(/^(?:hello|hey|ok|okay) /,"");
  if(alias && (text===alias || text.startsWith(alias+" "))) return name+text.slice(alias.length);
  return text;
}

// Resolve overlapping results once. Never infer an action solely from an
// interim hypothesis, or silently choose between contradictory commands.
export function resolveSpeech(opts,open="",focused="",confidence=1,openConfidence=1) {
  const prefix=opts.name+" ";
  const split=raw=>{
    const text=canonicalWake(raw,opts);
    const woke=text===opts.name || text.startsWith(prefix);
    const body=woke?text.slice(prefix.length):text;
    return {text,woke,body,intent:parseIntent(body)};
  };
  const a=split(open);
  if (/\b(no|not|dont|never|cancel|instead|except)\b/.test(normalize(open+" "+focused))) return "cancel";
  if (!focused || focused.includes("[unk]") || confidence<.55) return a.text;
  const adjusted=normalize(focused)
    .replace(/\b(channel(?: number)?|volume|boost) (.+ )?to$/,"$1 $2two")
    .replace(/\b(?:an|and|on) mute$/,"unmute");
  const b=split(adjusted);
  if (!b.woke && a.woke) return a.text;
  if (a.woke===b.woke && a.intent && b.intent &&
      !["find","search"].includes(a.intent.action) && JSON.stringify(a.intent)!==JSON.stringify(b.intent)) return "cancel";
  if (b.woke && !a.woke && a.intent) return a.text;
  if (a.woke && /^(?:open|search|play) .+/.test(a.body) && a.intent &&
      ["search","find"].includes(a.intent.action)) return a.text;

  // Reject a different clearly heard speaker name before a valid command.
  if ((openConfidence>=.5 || confidence<.9) && !a.woke && b.woke && b.body && a.text.endsWith(" "+b.body) &&
      a.text.split(" ").length===b.body.split(" ").length+1 &&
      (!a.text.startsWith(opts.name.slice(0,3)) || opts.name.startsWith(a.text.split(" ")[0]))) return "cancel";
  if (b.intent && (!a.intent || b.woke)) {
    if (b.intent.action==="muteOn" && /\b(un|an|and|on) (new|mute)$/.test(a.body))
      return "cancel";
    return b.text;
  }
  return a.text || b.text;
}
