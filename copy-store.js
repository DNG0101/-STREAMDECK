// Separate from sign-in credentials. The key cannot be exported, but scripts
// with access to this browser origin can use it. Only enable on trusted TVs.
function record(profile,operation){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open("streamdeck-link-copy",1);
    request.onupgradeneeded=()=>request.result.createObjectStore("copies");
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>reject(Error("Storage unavailable"));
    request.onsuccess=()=>{
      const db=request.result;
      try{
        const tx=db.transaction("copies",operation?"readwrite":"readonly");
        const store=tx.objectStore("copies");
        const result=operation?operation(store,profile.target):store.get(profile.target);
        tx.oncomplete=()=>resolve(result.result);
        tx.onabort=()=>reject(tx.error);
      }catch(e){reject(e);}
      finally{db.close();}
    };
  });
}
const bytes=s=>new TextEncoder().encode(s);
function algorithm(profile,iv){
  return {name:"AES-GCM",iv,additionalData:bytes(profile.registrationRecord)};
}
export async function rememberCopy(profile,password){
  const key=await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt(algorithm(profile,iv),key,bytes(password));
  await record(profile,(store,id)=>store.put({key,iv,data},id));
}
export async function readCopy(profile){
  const saved=await record(profile);
  if(!saved)return "";
  const plain=await crypto.subtle.decrypt(algorithm(profile,saved.iv),saved.key,saved.data);
  return new TextDecoder().decode(plain);
}
export function forgetCopy(profile){
  return record(profile,(store,id)=>store.delete(id));
}
