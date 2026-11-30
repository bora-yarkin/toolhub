const shellName='toolhub-shell-8';
const officeName='toolhub-onlyoffice-9.3-v4';
const officeScope='/vendor/onlyoffice-9.3/';
const shellAssets=[
  '/','/style.css','/icons.svg','/manifest.webmanifest','/icon-192.png','/icon-512.png',
  '/office-editor.html','/templates/blank.docx','/templates/blank.xlsx','/templates/blank.pptx',
  '/js/app.mjs','/js/model.mjs','/js/compat.mjs','/js/pdf.mjs','/js/pdf-worker.mjs',
  '/js/office.mjs','/js/office-render.mjs','/js/office-editor.mjs','/js/office-editor-engine.js','/js/office-ephemeral.js',
  '/js/office-presentation-bridge.js','/js/presentation-remote-host.mjs',
  '/js/presentation-remote-protocol.mjs','/vendor/qrcodegen.mjs',
  '/js/image.mjs','/js/security.mjs','/js/ocr.mjs','/js/ocr-worker.js',
  '/vendor/pdf.mjs','/vendor/pdf.worker.mjs','/vendor/pdf-encrypt.mjs','/vendor/pdf-lib.js','/vendor/jszip.js',
  '/vendor/NotoSans-Regular.ttf','/vendor/tesseract-core.wasm.js','/vendor/deu.traineddata.gz',
  '/vendor/fra.traineddata.gz','/vendor/por.traineddata.gz',
  '/vendor/liberation-sans-regular.ttf','/vendor/liberation-sans-bold.ttf',
  '/vendor/liberation-sans-italic.ttf','/vendor/liberation-sans-bolditalic.ttf'
];

self.addEventListener('install',event=>{
  event.waitUntil(caches.open(shellName).then(cache=>cache.addAll(shellAssets)).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(names=>Promise.all(names
    .filter(name=>name.startsWith('toolhub-')&&![shellName,officeName].includes(name))
    .map(name=>caches.delete(name)))).then(()=>self.clients.claim()));
});

self.addEventListener('message',event=>{
  if(event.data?.type!=='cache-office-fonts') return;
  event.waitUntil((async()=>{
    const cache=await caches.open(officeName);
    const manifest=officeScope+'offline-fonts.json';
    if(await cache.match(manifest)) return;
    const response=await fetch(manifest);
    if(!response.ok) return;
    const names=await response.clone().json();
    await cache.addAll(names.map(name=>officeScope+'fonts/'+encodeURIComponent(name)));
    await cache.put(manifest,response);
  })().catch(()=>{}));
});

self.addEventListener('fetch',event=>{
  const {request}=event;
  const url=new URL(request.url);
  if(url.origin!==self.location.origin||!['GET','HEAD'].includes(request.method)) return;
  const office=url.pathname.startsWith(officeScope);
  if(!office&&(url.search||!shellAssets.includes(url.pathname))) return;
  event.respondWith((async()=>{
    const cache=await caches.open(office?officeName:shellName);
    const key=office?url.origin+url.pathname:request.url;
    const saved=await cache.match(key);
    if(office&&saved) {
      return request.method==='HEAD'?new Response(null,{status:saved.status,headers:saved.headers}):saved;
    }
    try {
      const response=await fetch(request);
      if(response.status===200&&request.method==='GET') event.waitUntil(cache.put(key,response.clone()).catch(()=>{}));
      return response;
    } catch(error) {
      if(saved) return request.method==='HEAD'?new Response(null,{status:saved.status,headers:saved.headers}):saved;
      throw error;
    }
  })());
});
