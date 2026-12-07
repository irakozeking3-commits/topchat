/* Catch the browser's install offer even if it fires before pwa.js has loaded. */
try{window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__tcBIP=e;});}catch(e){}
try{var t=localStorage.getItem('tc_theme');if(t==='light'||(t==='system'&&matchMedia('(prefers-color-scheme: light)').matches))document.getElementById('tc-splash').className='light'}catch(e){}

// Recovery watchdog: if the app has not drawn anything after 12 s (for example scripts from an older release are stuck in a cache), clear caches, drop the service worker and reload once.
setTimeout(function(){try{var a=document.getElementById('app');if(a&&a.children.length)return;if(sessionStorage.getItem('tc_recover'))return;sessionStorage.setItem('tc_recover','1');
var jobs=[];if(window.caches)jobs.push(caches.keys().then(function(k){return Promise.all(k.map(function(x){return caches.delete(x)}))}));
if(navigator.serviceWorker)jobs.push(navigator.serviceWorker.getRegistrations().then(function(r){return Promise.all(r.map(function(x){return x.unregister()}))}));
Promise.all(jobs).catch(function(){}).then(function(){location.reload()})}catch(e){}},12000);
