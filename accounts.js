// Registration stays on the player. Only OPAQUE protocol messages cross WebRTC.
const key="streamdeck:account:v1";
export const validName=s=>typeof s==="string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{2,31}$/.test(s);
export function account(){
  try {
    const value=JSON.parse(localStorage.getItem(key));
    if(validName(value?.name)&&/^[a-f0-9]{32}$/.test(value.target)&&value.registrationRecord&&value.serverSetup)return value;
  } catch {}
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
export async function register(name,password,existingTarget){
  if(!validName(name)||password.length<8||password.length>128)throw Error("Invalid credentials");
  const {client,server}=await opaque();
  const target=existingTarget||crypto.randomUUID().replaceAll("-","");
  const userIdentifier=identity(name,target),serverSetup=server.createSetup();
  const {clientRegistrationState,registrationRequest}=client.startRegistration({password});
  const {registrationResponse}=server.createRegistrationResponse({serverSetup,userIdentifier,registrationRequest});
  const {registrationRecord}=client.finishRegistration({clientRegistrationState,registrationResponse,password});
  const record={name,target,tag:await groupTag(name,password),userIdentifier,registrationRecord,serverSetup};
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

// Public TV identity only. It stays stable across reloads and never uses the password.
export async function publicTV({name,target}){
  const bytes=new TextEncoder().encode("streamdeck/tv/v1/"+name+"/"+target);
  const hash=await crypto.subtle.digest("SHA-256",bytes);
  const suffix=Array.from(new Uint8Array(hash,0,12),n=>"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[n&31]).join("");
  return name+" · "+suffix;
}
