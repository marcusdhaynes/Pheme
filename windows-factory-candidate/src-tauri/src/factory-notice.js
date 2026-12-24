// Native factory-only display and link boundary. Original app files remain unchanged.
(() => {
 if (location.origin !== 'http://sur.localhost') return;
 'use strict';
 const originalFetch = window.fetch.bind(window);
 let message = 'Checking the public PHEME edition…';
 function render() {
  let badge=document.getElementById('pheme-native-feed-status');
  if(!badge){
   const anchor=document.querySelector('.edition-line');
   if(!anchor)return;
   badge=document.createElement('p');badge.id='pheme-native-feed-status';badge.setAttribute('role','status');
   badge.style.cssText='margin:3px 0;text-align:center;font-size:10px;line-height:1.35;white-space:normal';
   anchor.after(badge);
  }
  badge.textContent=message;
  let sign=document.getElementById('somniel-login-button');
  if(sign){sign.disabled=true;sign.textContent='Sign in (web only)';sign.title='Account sign-in is unavailable in this standalone reader.';}
 }
 function update(r) {
  const state=r.headers.get('X-Pheme-Feed-State'), updated=r.headers.get('X-Pheme-Feed-Updated');
  const date=updated&&Number.isFinite(Date.parse(updated))?new Date(updated).toLocaleString():null;
  const label={online:'Public feed retrieved', 'not-modified':'Public feed unchanged (conditional check)', cached:'Public feed unavailable — saved edition', 'online-no-cache':'Public feed retrieved — offline save unavailable'};
  message=r.ok&&date&&label[state]?label[state]+' · collected '+date:'Public feed unavailable; no saved edition.';
  render();
 }
 window.fetch=async(input,init)=>{
  const url=new URL(typeof input==='string'||input instanceof URL?input:input.url,location.href);
  if(url.href!=='http://sur.localhost/news/stories.json')return originalFetch(input,init);
  try{const r=await originalFetch(input,init);update(r);return r}catch(e){message='Public feed unavailable; no saved edition.';render();throw e;}
 };
 document.addEventListener('DOMContentLoaded',render,{once:true});
 document.addEventListener('click',event=>{
  const a=event.target instanceof Element?event.target.closest('a[href]'):null;
  if(!a)return;
  const u=new URL(a.href,location.href);
  if(u.origin===location.origin)return;
  event.preventDefault();event.stopImmediatePropagation();
  if(!event.isTrusted||u.protocol!=='https:'||u.username||u.password||u.port)return;
  const marker=new URL('/open-source',location.origin);marker.searchParams.set('url',u.href);
  window.open(marker.href,'_blank','noopener,noreferrer');
 },true);
})();