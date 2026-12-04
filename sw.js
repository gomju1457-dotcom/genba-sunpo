"use strict";
// 電波のない現場でも開けるように、アプリの部品を端末に置く。記録と写真はここでは扱わない。
// 次の VERSION と FILES の行は node tools/release.mjs が書く（手で直さない）。dist を変えたら必ず流す。
const VERSION="6b454f71712d";
const FILES={"./":"","app.js":"sha256-gFZQ4M0fYGcy1+KXme23HJoTKKllFmgrNlAvM+XfSIg=","draft.js":"sha256-MB/FQctYNIqku7BgbLGJIiNqOEyGVMujGtd84OG1uOI=","icon-180.png":"sha256-KsFbNm7H9zfq6fHudFJP6s/ArhyP1h90uf5bVFIIyRo=","icon-512.png":"sha256-z0vfrA9xf3nFVNqYQQg+wWsf1zpkk86xgH8jL/jRoSY=","lines.js":"sha256-2t0Emfup609OpjyS4R8rWrp0lJ1vdOe2ig0F8yWQ4Cc=","manifest.webmanifest":"sha256-fOtkUMRpM/PsD/lmSTNnWudzrWwWGQEm0giwVq3gSic=","model.js":"sha256-7E0QJQXs310oyTXKjGoQe03Znb6WkSETifu6FSgY6IE=","photo.js":"sha256-6AQ6onjZoJWLyNe0qpwI+30W7lF6d7f5Vxrs8+zm1es=","store.js":"sha256-BKlbK5hdCrTCF+tmzMReLWoIm6CBfLW4OgkgVavFHxA=","style.css":"sha256-tGRGc7bf3k+HV4REgKsJle9vgl+zVGmvuOrAjtilGQQ="};
const PREFIX="genba-sunpo-";
const CACHE=PREFIX+VERSION;
// index.html は "./" として置く（公開先によっては /index.html が転送され、転送された応答は画面に使えない）。

self.addEventListener("install",event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(Object.entries(FILES).map(([url,integrity])=>
    new Request(url,integrity?{cache:"reload",integrity}:{cache:"reload"})))));
});
self.addEventListener("activate",event=>{
  // 同じ住所に別のアプリが同居していても、消すのは自分の古い版だけ。
  event.waitUntil(caches.keys()
    .then(keys=>Promise.all(keys.filter(key=>key.startsWith(PREFIX)&&key!==CACHE).map(key=>caches.delete(key))))
    .then(()=>self.clients.claim()));
});
self.addEventListener("message",event=>{if(event.data==="use-new-version")self.skipWaiting();});
self.addEventListener("fetch",event=>{
  const request=event.request;
  if(request.method!=="GET"||!request.url.startsWith(self.registration.scope))return;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    const hit=await cache.match(request.mode==="navigate"?"./":request,{ignoreSearch:true});
    return hit||fetch(request);
  })());
});
