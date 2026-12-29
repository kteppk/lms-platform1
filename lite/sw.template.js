if(['kteppk.github.io','vm756327.vps.masterhost.tech'].includes(self.location.hostname)){importScripts('../moved-sw.js');}else{
const VERSION='__VERSION__',BUILD='__BUILD__',PREFIX='lms-lite-shell:',CACHE=PREFIX+VERSION+':'+BUILD;
const ASSETS=['index.html','lite.css?v='+VERSION+'&build='+BUILD,'news-links.js?v='+VERSION+'&build='+BUILD,'app.js?v='+VERSION+'&build='+BUILD].map(p=>new URL(p,self.registration.scope).href);
self.addEventListener('install',event=>event.waitUntil((async()=>{const cache=await caches.open(CACHE);await cache.addAll(ASSETS);await self.skipWaiting();})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith(PREFIX)&&key!==CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('fetch',event=>{const request=event.request;if(request.method!=='GET'||new URL(request.url).origin!==self.location.origin)return;const url=new URL(request.url);const scope=new URL(self.registration.scope);if(url.pathname===scope.pathname||url.pathname===scope.pathname+'index.html'){event.respondWith(caches.open(CACHE).then(c=>c.match(ASSETS[0])).then(r=>r||fetch(request)));return;}if(ASSETS.includes(url.href))event.respondWith(caches.open(CACHE).then(c=>c.match(request)).then(r=>r||fetch(request)));});

}
