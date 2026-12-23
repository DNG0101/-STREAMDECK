// Registration stays on the player. Only OPAQUE protocol messages cross WebRTC.
const key="streamdeck:account:v1";
export const validName=s=>typeof s==="string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{2,31}$/.test(s);
export function account(){
  try {
    const value=JSON.parse(localStorage.getItem(key));
    if(validName(value?.name)&&/^[a-f0-9]{32}$/.test(value.target)&&value.registrationRecord&&value.serverSetup)return value;
  } catch {}
}
// The reusable invite has its own random credential. Rotating it never
// requires the account password and leaves password and QR pairings intact.
export function updateInvite(enable){
  const profile=account();
  if(!profile)throw Error("No active TV account");
  if(enable)profile.inviteKey ||= crypto.randomUUID().replaceAll("-","");
  else delete profile.inviteKey;
  localStorage.setItem(key,JSON.stringify(profile));
  return profile;
}
export function removeAccount(){localStorage.removeItem(key);}
export function watchAccount(fn){
  window.addEventListener("storage",e=>{if(!e.key||e.key===key)fn();});
}
export async function opaque(){
  const api=await import("./vendor/opaque-1.1.0.js");
  await api.ready;
  return api;
}
function identity(name,target){return "streamdeck-v1/"+target+"/"+name;}
export async function register(name,password,existingTarget,share=false,allowShort=false){
  if(!validName(name)||password.length<(allowShort?6:8)||password.length>128)throw Error("Invalid credentials");
  const {client,server}=await opaque();
  const target=existingTarget||crypto.randomUUID().replaceAll("-","");
  const userIdentifier=identity(name,target),serverSetup=server.createSetup();
  const {clientRegistrationState,registrationRequest}=client.startRegistration({password});
  const {registrationResponse}=server.createRegistrationResponse({serverSetup,userIdentifier,registrationRequest});
  const {registrationRecord}=client.finishRegistration({clientRegistrationState,registrationResponse,password});
  const record={name,target,tag:await groupTag(name,password),userIdentifier,registrationRecord,serverSetup};
  if(share)record.suffix=await sharedSuffix(name,record.tag);
  localStorage.setItem(key,JSON.stringify(record));
  return record;
}
export async function challenge(record,startLoginRequest){
  const {server}=await opaque();
  return server.startLogin({...record,startLoginRequest});
}
export async function verify(serverLoginState,finishLoginRequest){
  const {server}=await opaque();
  return server.finishLogin({serverLoginState,finishLoginRequest}).sessionKey;
}

// Private display label only. Never publish it in presence or use it for login.
export async function groupTag(name,password){
  const bytes=s=>new TextEncoder().encode(s);
  const key=await crypto.subtle.importKey("raw",bytes(password),"PBKDF2",false,["deriveBits"]);
  const bits=await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",
    salt:bytes("streamdeck/private-label/v1/"+name),iterations:600000},key,96);
  return Array.from(new Uint8Array(bits),n=>"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[n&31]).join("");
}

// Individual mode uses the public TV identity. Shared mode uses the advertised group.
export async function publicTV({name,target,suffix:shared}){
  if(validSuffix(shared))return name+" · "+shared;
  const bytes=new TextEncoder().encode("streamdeck/tv/v1/"+name+"/"+target);
  const hash=await crypto.subtle.digest("SHA-256",bytes);
  const suffix=Array.from(new Uint8Array(hash,0,12),n=>"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[n&31]).join("");
  return name+" · "+suffix;
}

// Only the optional directory suffix is advertised, never the private label.
// Public deterministic labels permit offline guesses, so require opt-in.
export const validSuffix=value=>typeof value==="string"&&/^[A-Z2-7]{12}$/.test(value);
export async function sharedSuffix(name,tag){
  if(!validName(name)||!validSuffix(tag))throw Error("Missing group identity");
  const input=new TextEncoder().encode("streamdeck/public-group/v1/"+name+"/"+tag);
  const hash=await crypto.subtle.digest("SHA-256",input);
  return Array.from(new Uint8Array(hash,0,12),n=>"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[n&31]).join("");
}
export async function shareGroup(enabled){
  const profile=account();
  if(!profile)throw Error("No player ID");
  if(enabled)profile.suffix=await sharedSuffix(profile.name,profile.tag);
  else delete profile.suffix;
  if(account()?.target!==profile.target)throw Error("Player changed");
  localStorage.setItem(key,JSON.stringify(profile));
  return profile;
}

// Older TVs may predate the private group tag. Verify the entered password
// locally against the existing registration without changing the pairing.
export async function matchesPassword(profile,password){
  if(!profile||!password||password.length>128)return false;
  if(validSuffix(profile.tag))return await groupTag(profile.name,password)===profile.tag;
  const {client}=await opaque();
  const {clientLoginState,startLoginRequest}=client.startLogin({password});
  const {serverLoginState,loginResponse}=await challenge(profile,startLoginRequest);
  const answer=client.finishLogin({clientLoginState,password,loginResponse});
  if(!answer)return false;
  return await verify(serverLoginState,answer.finishLoginRequest)===answer.sessionKey;
}
