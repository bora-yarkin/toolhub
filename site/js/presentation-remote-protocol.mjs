const encoder=new TextEncoder();
const decoder=new TextDecoder();
export const lanTest=location.protocol==='http:'&&!window.isSecureContext;

export function lanTestCodec() {
  if(!lanTest) throw new Error('Plaintext presentation messages are limited to LAN HTTP testing.');
  return {
    seal(_direction,data) { return encode64(encoder.encode(JSON.stringify(data))); },
    open(_direction,frame) { return JSON.parse(decoder.decode(decode64(frame))); }
  };
}
export const tokenPattern=/^[a-f0-9]{64}$/;

export function token() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('');
}

function encode64(bytes) {
  let binary='';
  for(let offset=0;offset<bytes.length;offset+=8192)
    binary+=String.fromCharCode(...bytes.subarray(offset,offset+8192));
  return btoa(binary).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}

function decode64(text) {
  return Uint8Array.from(atob(text.replaceAll('-','+').replaceAll('_','/')),char=>char.charCodeAt(0));
}

export async function presentationCipher(secret,id) {
  if(!tokenPattern.test(secret)||!tokenPattern.test(id)) throw new Error('Invalid presentation link.');
  const bytes=Uint8Array.from(secret.match(/../g),hex=>parseInt(hex,16));
  const key=await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt']);
  const parameters=(direction,iv)=>({name:'AES-GCM',iv,additionalData:encoder.encode('toolhub-presentation-v1:'+id+':'+direction)});
  return {
    async seal(direction,data) {
      const iv=crypto.getRandomValues(new Uint8Array(12));
      const encrypted=new Uint8Array(await crypto.subtle.encrypt(parameters(direction,iv),key,encoder.encode(JSON.stringify(data))));
      const frame=new Uint8Array(iv.length+encrypted.length);
      frame.set(iv);
      frame.set(encrypted,iv.length);
      return encode64(frame);
    },
    async open(direction,frame) {
      const bytes=decode64(frame);
      const clear=await crypto.subtle.decrypt(parameters(direction,bytes.subarray(0,12)),key,bytes.subarray(12));
      return JSON.parse(decoder.decode(clear));
    }
  };
}

export async function exchange(operation,fields={},signal,keepalive=false) {
  const timeout=AbortSignal.timeout(7000);
  const response=await fetch('/api/presentation-remote',{
    method:'POST',cache:'no-store',redirect:'manual',keepalive,
    headers:{'Content-Type':'application/json','X-ToolHub-Remote':'1'},
    body:JSON.stringify({operation,...fields}),
    signal:signal?AbortSignal.any([signal,timeout]):timeout
  });
  if(response.type==='opaqueredirect'||response.status===401)
    throw Object.assign(new Error('Sign in to ToolHub in your browser, then try again.'),{status:401});
  if(!response.ok||!response.headers.get('Content-Type')?.startsWith('application/json'))
    throw Object.assign(new Error('Presentation remote request failed.'),{status:response.status});
  return response.json();
}
