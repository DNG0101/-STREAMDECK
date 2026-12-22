import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_PLAYLIST_URL, filterChannels, isSafeHttpUrl, parseExtinf, parseM3U, classifyStream } from "../app.js";

const sample = `#EXTM3U
#EXTINF:-1 tvg-id="news.one" tvg-name="News One" tvg-logo="https://img.example/logo.png" group-title="News" tvg-country="US" tvg-language="English",News One
https://stream.example/news.m3u8

# a comment
#EXTINF:-1 group-title="Sports",Sports HD
https://stream.example/sports.mp4
#EXTINF:-1,Unnamed fallback
https://stream.example/fallback.webm
#EXTINF:-1 group-title="Broken"
not-a-valid-stream
#EXTINF:-1 group-title="Legacy",Legacy VLC
rtsp://stream.example/live
`;

test("keeps the official default playlist immutable", () => {
  assert.equal(DEFAULT_PLAYLIST_URL, "https://iptv-org.github.io/iptv/index.m3u");
});

test("parses metadata and normalizes missing fields", () => {
  const channels = parseM3U(sample);
  assert.equal(channels.length, 5);
  assert.deepEqual(channels[0], {
    id: channels[0].id,
    name: "News One",
    url: "https://stream.example/news.m3u8",
    logo: "https://img.example/logo.png",
    group: "News",
    tvgId: "news.one",
    tvgName: "News One",
    country: "US",
    language: "English",
    category: "",
    attributes: {
      "tvg-id": "news.one", "tvg-name": "News One", "tvg-logo": "https://img.example/logo.png",
      "group-title": "News", "tvg-country": "US", "tvg-language": "English"
    }
  });
  assert.equal(channels[1].group, "Sports");
  assert.equal(channels[2].group, "Uncategorized");
  assert.ok(channels.every((channel) => channel.id));
});

test("handles single quotes, unquoted attributes, and a missing display name", () => {
  const parsed = parseExtinf("#EXTINF:-1 tvg-id='x' group-title=Kids tvg-name='Cartoon',");
  assert.equal(parsed.name, "Cartoon");
  assert.equal(parsed.group, "Kids");
  assert.equal(parsed.tvgId, "x");
});

test("resolves relative stream URLs and EXTGRP metadata against the playlist URL", () => {
  const channels = parseM3U("#EXTM3U\n#EXTINF:-1 tvg-id=\"relative\"\n#EXTGRP:Regional\nstreams/live.m3u8", "https://example.com/lists/index.m3u");
  assert.equal(channels[0].group, "Regional");
  assert.equal(channels[0].url, "https://example.com/lists/streams/live.m3u8");
});

test("isolates malformed entries and retains unsupported protocols for a clear UI message", () => {
  const channels = parseM3U("#EXTM3U\n#EXTINF:-1,Good\nhttps://a.example/a.m3u8\n#EXTINF:-1,Bad\n");
  assert.equal(channels.length, 1);
  assert.equal(parseM3U("#EXTM3U\n#EXTINF:-1,Bad\njavascript:alert(1)").length, 1);
  assert.equal(classifyStream("rtsp://stream.example/live").kind, "unsupported");
});

test("filters by search, group, favorites, and recent view", () => {
  const channels = parseM3U(sample);
  assert.equal(filterChannels(channels, { search: "english" }).length, 1);
  assert.equal(filterChannels(channels, { group: "Sports" }).length, 1);
  assert.equal(filterChannels(channels, { view: "favorites", favorites: [channels[2].id] }).length, 1);
  assert.equal(filterChannels(channels, { view: "recent", recent: [channels[4].id] })[0].name, "Legacy VLC");
});

test("validates playlist URLs without accepting executable schemes", () => {
  assert.equal(isSafeHttpUrl(DEFAULT_PLAYLIST_URL), true);
  assert.equal(isSafeHttpUrl("https://example.com/list.m3u"), true);
  assert.equal(isSafeHttpUrl("javascript:alert(1)"), false);
  assert.equal(isSafeHttpUrl("data:text/plain,playlist"), false);
});

test("classifies HLS, native media, mixed content, and unknown HTTP streams", () => {
  assert.equal(classifyStream("https://example.com/live.m3u8").kind, "hls");
  assert.equal(classifyStream("https://example.com/movie.mp4").kind, "mp4");
  assert.equal(classifyStream("https://example.com/clip.webm").kind, "webm");
  assert.equal(classifyStream("http://example.com/live.m3u8").mixedContent, true);
  assert.equal(classifyStream("https://example.com/live").kind, "unknown-http");
});

test("supports large playlists without losing duplicate display names", () => {
  const text = "#EXTM3U\n" + Array.from({ length: 10000 }, (_, i) => `#EXTINF:-1 group-title="Group ${i % 10}",Same Name\nhttps://example.com/${i}.m3u8`).join("\n");
  const channels = parseM3U(text);
  assert.equal(channels.length, 10000);
  assert.equal(new Set(channels.map((channel) => channel.id)).size, 10000);
});

import { adjacent } from "../controls.js";
test("channel stepping wraps inside the filtered view", () => {
  const channels = [{ number: 1 }, { number: 5 }, { number: 40 }];
  assert.equal(adjacent(channels, channels[0], -1).number, 40);
  assert.equal(adjacent(channels, channels[2], 1).number, 1);
  assert.equal(adjacent(channels, channels[1], 1).number, 40);
  assert.equal(adjacent(channels, null, -1).number, 40);
  assert.equal(adjacent(channels, {number: 10}, 1).number, 1);
  assert.equal(adjacent([], null, 1), undefined);
});

import { rememberChannel, jumpTarget } from "../controls.js";
test("jump swaps the last two distinct selections, independent of filters", () => {
  const channels = [1, 2, 3].map(number => ({number}));
  const state = {channels, filteredChannels: [channels[2]], selectedChannel: null};
  rememberChannel(state, channels[0]);
  assert.equal(jumpTarget(state), null);
  rememberChannel(state, channels[2]);
  rememberChannel(state, channels[2]); // Retry must not erase history.
  assert.equal(jumpTarget(state), channels[0]);
  rememberChannel(state, jumpTarget(state));
  assert.equal(jumpTarget(state), channels[2]);
  state.channels = [{number:1}, {number:2}, {number:3}];
  assert.equal(jumpTarget(state), null); // Replaced playlist.
});

import { channelPage } from "../controls.js";
test("remote directory pages, searches and favorites exclude stream URLs", () => {
  const channels = Array.from({length:11517}, (_,i) => ({
    number:i+1, name:"TV "+(i+1), group:"News", id:String(i),
    searchText:"tv "+(i+1)+" news", url:"https://private.example/stream"
  }));
  const state = {channels, favorites:["11516"], directoryVersion:2};
  const first = channelPage(state,{});
  assert.equal(first.count,11517);
  assert.equal(first.items.length,24);
  assert.equal(channelPage(state,{page:1}).items[0].number,25);
  assert.equal(channelPage(state,{page:9999}).items.at(-1).number,11517);
  assert.equal(channelPage(state,{query:"TV News"}).count,11517);
  assert.equal(channelPage(state,{query:"#22"}).items[0].number,22);
  assert.equal(channelPage(state,{query:"missing"}).count,0);
  assert.equal(channelPage(state,{favorites:true}).items[0].number,11517);
  assert(!JSON.stringify(first).includes("private.example"));
});

import { favoriteStore } from "../favorites.js";
import { modeChannels } from "../controls.js";

test("saved stars survive reordering and stay scoped to a playlist", () => {
  const storage = new Map();
  const prior = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {configurable:true,value:{
    getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v)
  }});
  try {
    const channels = [{id:"1",name:"News",url:"https://example.com/a"}, {id:"2",name:"News",url:"https://example.com/b"}];
    const first = favoriteStore("url:private", channels);
    assert(first.write("2", true));
    const reordered = [{...channels[1],id:"x"},{...channels[0],id:"y"}];
    assert.deepEqual(favoriteStore("url:private",reordered).ids(),["x"]);
    assert.deepEqual(favoriteStore("url:other",reordered).ids(),[]);
    assert.doesNotMatch(JSON.stringify([...storage]),/private|example.com/);
    first.write("2",false);
    assert.deepEqual(favoriteStore("url:private",channels).ids(),[]);
    storage.set(first.key, "broken");
    assert.deepEqual(favoriteStore("url:private",channels).ids(),[]);
    localStorage.setItem = () => { throw Error("Storage unavailable"); };
    assert.equal(first.write("1",true),false);
    assert.deepEqual(first.ids(),["1"]);
  } finally {
    if (prior) Object.defineProperty(globalThis,"localStorage",prior);
    else delete globalThis.localStorage;
  }
});

test("mode navigation ignores search and cannot jump outside favourites", () => {
  const channels = [1,2,3].map(number=>({number,id:String(number)}));
  const state = { channels, filteredChannels:[], favorites:["1","3"], favoriteChannels:[channels[0],channels[2]],
    selectedChannel:channels[0], previousChannel:channels[1] };
  assert.equal(adjacent(modeChannels(state),channels[0],1),channels[1]);
  state.favoriteMode=true;
  assert.equal(adjacent(modeChannels(state),channels[0],1),channels[2]);
  assert.equal(jumpTarget(state),null);
  state.favoriteChannels=[];
  assert.equal(adjacent(modeChannels(state),channels[0],1),undefined);
});

import {parseIntent,VoiceSession,spokenNumber} from "../voice-commands.js";
test("TV speech phrases and numbers",()=>{
  for(const [text,action] of Object.entries({
    "before channel":"prev","next channel and previous channel":"next","jump back":"jump",
    "exit full screen":"fullOff","full screen":"fullOn","pip mode":"pipOn","exit P I P":"pipOff",
    "switch to favourite mode":"favourites","local mode":"local","volume increase":"raise",
    "decrease the volume":"lower","remove boost":"unboost","boost":"boost","pause":"pause",
    "unmute":"muteOff","show channels":"list","stop listening":"stop"
  })) assert.equal(parseIntent(text)?.action,action,text);
  assert.deepEqual(parseIntent("channel no. three two"),{action:"tune",number:32});
  assert.deepEqual(parseIntent("channel one hundred and five then next"),{action:"tune",number:105});
  assert.deepEqual(parseIntent("add channel thirty two to favourites"),{action:"save",number:32});
  assert.deepEqual(parseIntent("set volume to sixty percent"),{action:"setVolume",number:60});
  assert.deepEqual(parseIntent("boost 150%"),{action:"setBoost",number:150});
  assert.equal(spokenNumber("one thousand two hundred and eight"),1208);
  for (const phrase of ["do not mute","channel 4 news","don't increase volume","noise"]) assert.equal(parseIntent(phrase),null);
});
test("one verified wake per action, extension, cancellation and timeout",()=>{
  let now=100;
  const out=[], v=new VoiceSession("Raju",i=>out.push(i.action),()=>{},()=>now);
  v.hear("next channel");v.hear("Raju next channel",false);v.hear("next channel");
  v.hear("raju");now+=4100;v.hear("mute");
  v.hear("Raju mute",true,.2);
  v.hear("Raju mute",true,.9,[{}, {text:"raju unmute",confidence:.8}]);
  assert.deepEqual(out,[]);
  v.hear("Raju");now+=3800;v.hear("volume",false);now+=800;v.hear("volume up");v.hear("volume down");
  v.hear("raju channel");v.hear("Raju");v.hear("mute");v.hear("Raju mute");
  v.hear("raju");v.hear("cancel");v.hear("next");
  assert.deepEqual(out,["raise","muteOn"]);
  v.clear();
});
test("split digits settle as one tune and a new wake cancels an old tune",async()=>{
  const out=[], v=new VoiceSession("Hey Max",i=>out.push(i),()=>{});
  v.hear("hey max channel 4");v.hear("hey max channel three");v.hear("two");
  await new Promise(resolve=>setTimeout(resolve,720));
  assert.deepEqual(out,[{action:"tune",number:32}]);
  v.clear();
});

import {resolveSpeech,grammar,canonicalWake} from "../voice-commands.js";
test("wake alias, greeting and multiword names",()=>{
  const options={name:"raju",alias:"raj oo"};
  assert.equal(canonicalWake("Hey Raj Oo, next channel",options),"raju next channel");
  assert.equal(canonicalWake("Hey Max mute",{name:"hey max"}),"hey max mute");
  assert.equal(canonicalWake("Raj book",options),"raj book");
  assert(grammar("raju").includes("un mute"));
});
test("Vosk uses the command vocabulary for weak speech and preserves channel names",()=>{
  const options={name:"raju"};
  for(const [free,focused,expected] of [
    ["raju play mode","raju pip mode","pipOn"],["raju new","raju mute","muteOn"],
    ["raju and new","raju un mute","muteOff"],["raju a local node","raju local mode","local"],
    ["raju feel screen","raju full screen","fullOn"],["raju open news","raju next","find"]
  ]) assert.equal(parseIntent(resolveSpeech(options,free,focused).slice(5)).action,expected);
  assert.equal(parseIntent("play mode"),null);
  assert.equal(resolveSpeech(options,"","raju channel number thirty to"),"raju channel number thirty two");
});
test("negated, conflicting or ambiguous speech cannot tune or reverse mute",()=>{
  const resolve=(a,b)=>resolveSpeech({name:"alexa"},a,b);
  assert.equal(resolve("alexa do not mute","alexa mute"),"cancel");
  assert.equal(resolve("alexa next channel","alexa previous channel"),"cancel");
  assert.equal(resolve("alexa channel 22","alexa channel twenty"),"cancel");
  assert.equal(resolve("alexa and new","alexa mute"),"cancel");
  assert.equal(resolve("alex next channel","alexa next channel"),"cancel");
  assert.equal(resolve("next channel","alexa next channel"),"next channel");
  assert.equal(resolveSpeech({name:"alexa"},"","alexa mute",.2),"");
});
test("a weak first word does not overrule a strong wake with agreement on channel number",()=>{
  const options={name:"raju"};
  const open="value channel number thirty two", focused="raju channel number thirty two";
  assert.equal(resolveSpeech(options,open,focused,.98,.35),focused);
  assert.equal(resolveSpeech(options,open,focused,.98,.88),"cancel");
  assert.equal(resolveSpeech(options,open,focused,.6,.35),"cancel");
});

import {preferredTrack,watchTracks} from "../channel-audio.js";
test("prefer main stereo in the current language without overriding accessible audio",()=>{
  const tracks=[{lang:"te",channels:"6",default:true},{lang:"en",channels:"2"},
    {lang:"te",channels:"2",characteristics:"public.accessibility.describes-video"},
    {lang:"te",channels:"2",name:"Commentary"},{lang:"te",channels:"2"}];
  assert.equal(preferredTrack(tracks,-1),4);
  assert.equal(preferredTrack(tracks,2),2);
  assert.equal(preferredTrack(tracks.slice(0,4),0),0);
  assert.equal(preferredTrack([{channels:"6"},{channels:"2"}],0),0);
  assert.equal(preferredTrack([],0),-1);
});
test("queued changes from a disposed player cannot touch the new audio selector",async()=>{
  const select={replaceChildren(){},hidden:false};
  const video=new EventTarget();
  const handlers=new Map();
  const hls={audioTracks:[],on:(event,fn)=>handlers.set(event,fn),off:event=>handlers.delete(event)};
  const stop=watchTracks(video,hls,{AUDIO_TRACKS_UPDATED:"updated",AUDIO_TRACK_SWITCHED:"switched"},select);
  handlers.get("updated")();
  stop();
  select.hidden=false;
  await Promise.resolve();
  assert.equal(handlers.size,0);
  assert.equal(select.hidden,false);
});
