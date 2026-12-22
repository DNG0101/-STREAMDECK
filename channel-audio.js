// Keep the current language and accessibility selection. Prefer an explicitly
// marked two-channel rendition over a surround mix of the same programme.
function language(t) { return String(t.lang || t.language || "").toLowerCase(); }
function channels(t) { return parseInt(t.channels || t.attrs?.CHANNELS,10); }
function special(t) {
  return !!(t.characteristics || (t.kind && !["main","alternative"].includes(t.kind)) ||
    /commentary|descriptive|description|dialog(?:ue)? only|music only/i.test(t.name || t.label || ""));
}
export function preferredTrack(tracks,current) {
  if(!tracks.length) return -1;
  if(!tracks[current]) current=tracks.findIndex(t=>t.default);
  if(current<0) current=0;
  const base=tracks[current];
  if(!language(base) || special(base) || !(channels(base)>2)) return current;
  const stereo=tracks.findIndex(t=>language(t)===language(base) && !special(t) && channels(t)===2);
  return stereo<0?current:stereo;
}

export function watchTracks(video,hls,events,select) {
  const native=hls?null:video.audioTracks;
  let disposed=false,manual=false,group=null,queued=false;
  const list=()=>Array.from(hls?hls.audioTracks||[]:native||[]);
  function update() {
    queued=false;
    if(disposed) return;
    const tracks=list();
    const current=hls?hls.audioTrack:tracks.findIndex(t=>t.enabled);
    const signature=JSON.stringify(tracks.map(t=>[t.groupId,t.id,t.name,t.label,language(t),t.channels]));
    const changed=signature!==group;
    if(changed){
      group=signature;
      select.replaceChildren(...tracks.map((t,i)=>{
        const label=t.name || t.label || "Track "+(i+1);
        const count=channels(t);
        return new Option([label,language(t),count===2?"Stereo":count?count+" ch":""].filter(Boolean).join(" · "),i);
      }));
      select.hidden=tracks.length<2;
    }
    if(!tracks.length)return;
    const target=changed&&!manual?preferredTrack(tracks,current):current;
    if(target>=0 && (target!==current || (!hls && tracks.filter(t=>t.enabled).length>1))) setTrack(tracks,target);
    select.selectedIndex=target;
  }
  function setTrack(tracks,index) {
    if(!tracks[index]) return;
    if(hls)hls.audioTrack=index;
    else {
      tracks[index].enabled=true;
      tracks.forEach((track,i)=>{if(i!==index && track.enabled)track.enabled=false;});
    }
  }
  function schedule() {
    if(!queued&&!disposed){queued=true;queueMicrotask(update);}
  }
  select.onchange=()=>{
    if(disposed)return;
    manual=true;
    setTrack(list(),select.selectedIndex);
  };
  const types=hls?[events.AUDIO_TRACKS_UPDATED,events.AUDIO_TRACK_SWITCHED]:["change","addtrack","removetrack"];
  for(const type of types) {
    if(hls) hls.on(type,schedule);
    else native?.addEventListener?.(type,schedule);
  }
  video.addEventListener("loadedmetadata",schedule);
  schedule();
  return ()=>{
    disposed=true;
    select.onchange=null;
    select.hidden=true;
    select.replaceChildren();
    video.removeEventListener("loadedmetadata",schedule);
    for(const type of types) {
      if(hls)hls.off(type,schedule);
      else native?.removeEventListener?.(type,schedule);
    }
  };
}
