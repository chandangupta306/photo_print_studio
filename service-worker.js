const CACHE='passport-v18';
const FILES=[
  './','./index.html','./app.js','./passport-layout.js','./aadhaar.js','./document-print.js','./pwa.js',
  './manifest.json','./icon.svg','./icon-192.png','./icon-512.png','./apple-touch-icon.png',
  './mediapipe/vision_bundle.mjs',
  './mediapipe/wasm/vision_wasm_internal.js','./mediapipe/wasm/vision_wasm_internal.wasm',
  './mediapipe/wasm/vision_wasm_nosimd_internal.js','./mediapipe/wasm/vision_wasm_nosimd_internal.wasm',
  './models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',
  './models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite'];
self.addEventListener('install',e=>e.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  await cache.addAll(FILES.map(path=>new URL(path,self.registration.scope)));
  await self.skipWaiting();
})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  const oldNames=(await caches.keys()).filter(name=>name.startsWith('passport-')&&name!==CACHE);
  for(const name of oldNames){
    await caches.delete(name);
  }
  await clients.claim();
})()));
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET')return;
  const requestUrl=new URL(e.request.url),scopeUrl=new URL(self.registration.scope);
  const inScope=requestUrl.origin===scopeUrl.origin&&requestUrl.href.startsWith(scopeUrl.href);
  if(!inScope)return;
  e.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    const cached=await cache.match(e.request,{ignoreSearch:true});
    if(cached)return cached;
    try{
      const response=await fetch(e.request);
      if(response.ok&&inScope){
        try{await cache.put(e.request,response.clone())}
        catch(error){console.warn('Offline cache update failed:',error)}
      }
      return response;
    }catch(error){
      if(e.request.mode==='navigate'&&inScope){
        const shell=await cache.match(new URL('./index.html',self.registration.scope));
        if(shell)return shell;
      }
      throw error;
    }
  })());
});
