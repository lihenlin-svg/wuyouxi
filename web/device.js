'use strict'
;(()=>{
 const offlineLink=new URL(location.href).searchParams.get('offline')==='1'
 const supported='serviceWorker' in navigator&&window.isSecureContext&&'caches' in window
 if(!supported&&!offlineLink)return
 const base=new URL('./',location.href)
 const at=name=>new URL(name,base).href
 const prefix='wuyouxi:'+base.pathname+':'
 const build=document.querySelector('meta[name=offline-edition]').content
 const styles=document.createElement('style')
 styles.textContent=
 '.topbar .device-ready{color:var(--soft,#fff);display:inline-flex;justify-content:center;align-items:center;white-space:nowrap;gap:6px;background:none;border:0;margin:0;padding:0 2px;min-height:44px;min-width:44px;font:600 14px/1 system-ui,"Microsoft YaHei",sans-serif;cursor:pointer;letter-spacing:0;transition:color .18s}' +
 '.topbar .device-ready svg{color:var(--accent,#9de805);width:21px;height:21px;flex-shrink:0}.topbar .device-ready:hover,.topbar .device-ready:focus-visible,.topbar .device-ready[data-mode="ok"]{color:var(--accent,#9de805)}'+
 '.topbar .device-ready:focus-visible{outline:2px solid var(--accent,#9de805);outline-offset:2px}'+
 '.device-ready[data-mode="loading"]{color:var(--accent,#9de805);font-variant-numeric:tabular-nums}.device-ready[data-mode="loading"] svg{display:none}'+
 '.device-note{position:fixed;z-index:5000;left:50%;bottom:calc(24px + env(safe-area-inset-bottom,0px));transform:translate(-50%,6px);width:max-content;max-width:calc(100vw - 32px);box-sizing:border-box;pointer-events:none;background:#271259;color:#f9f7ff;padding:13px 18px 13px 20px;font:500 14px/1.65 system-ui,"Microsoft YaHei",sans-serif;border-left:3px solid #9de805;box-shadow:0 7px 26px #16083840;opacity:0;transition:opacity .18s,transform .18s}'+
 '.device-note.visible{opacity:1;transform:translate(-50%,0)}'+
 '@media(max-width:1100px) and (min-width:821px){.show-window .tools{gap:8px}}'+
 '@media(max-width:820px){.topbar .device-ready{font-size:13px;gap:5px}.topbar .device-ready svg{width:20px;height:20px}}'+
 '@media(max-width:370px){.topbar .device-ready:not([data-mode="loading"]) span{display:none}.topbar .device-ready{min-width:35px}.topbar .tools{gap:1px}}'
 document.head.append(styles)
 const note=document.createElement('div')
 note.className='device-note'
 note.setAttribute('aria-live','polite')
 note.setAttribute('role','status')
 document.body.appendChild(note)
 let timer
 const announce=t=>{
   clearTimeout(timer)
   note.textContent=t
   note.classList.add('visible')
   timer=setTimeout(()=>note.classList.remove('visible'),4000)
 }
 if(!supported){
   announce('当前浏览器只支持在线浏览。请用系统浏览器打开离线链接。')
   return
 }
 const button=document.createElement('button')
 button.type='button'
 button.className='device-ready'
 button.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="M6.5 18.5H6a4.75 4.75 0 0 1-.65-9.45 6.8 6.8 0 0 1 13.24.34A4.55 4.55 0 0 1 18 18.5h-.5"/><path data-symbol/></svg><span></span>'
 const glyph=button.querySelector('[data-symbol]'),text=button.querySelector('span')
 const status=(mode,label,tip)=>{
   if(button.dataset.mode!==mode)button.dataset.mode=mode
   button.title=tip
   button.setAttribute('aria-label',tip)
   glyph.setAttribute('d',mode==='ok'?'m8.8 14.5 2.3 2.35L16 11.5':'M12 10v9m-3.4-3.5L12 19l3.4-3.5')
   text.textContent=label
 }
 const insert=()=>{
   const target=document.querySelector('.topbar .tools .quick-find')
   if(target&&!button.isConnected) target.before(button)
 }
 let info,cache,controller,ready=false,progressBytes=0,stored=new Set(),opening,progressCount,reason=''
 status('idle','离线','离线浏览 · 缓存全部作品，约 86.1 MB')
 insert()
 const keepButton=new MutationObserver(insert)
 keepButton.observe(document.body,{childList:true,subtree:true})
 function intent(save){
   try{
     const k=prefix+'continue'
     if(typeof save==='boolean'){ if(save)localStorage.setItem(k,'1');else localStorage.removeItem(k) }
     return localStorage.getItem(k)==='1'
   }catch{return false}
 }
 const delay=n=>new Promise(r=>setTimeout(r,n))
 const packUrl=hash=>at('device/'+hash+'.bin')
 const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('')
 async function open(){
   const r=await navigator.serviceWorker.register(at('sw.js'),{scope:base.pathname,updateViaCache:'none'})
   const ready=await Promise.race([navigator.serviceWorker.ready,delay(65000).then(()=>{throw Error('time')})])
   if(!ready?.active||!r.active)throw Error('Inactive')
   const response=await fetch(at('library.json'))
   if(!response.ok)throw Error('Index')
   info=await response.json()
   if(info.release!==document.querySelector('[name=portfolio-release]').content)throw Error('Old release')
   cache=await caches.open(prefix+'works:'+info.version)
   const actual=await cache.keys()
   stored=new Set(actual.map(req=>req.url))
   progressBytes=info.blocks.filter(([id])=>stored.has(packUrl(id))).reduce((n,e)=>n+e[1],0)
   progressCount=info.blocks.reduce((n,e)=>n+e[1],0)
   const previous=info.previousBlockCount
   // A user who previously saved the full edition should get just the new works.
   // Remember the attempt so pausing it remains effective on later visits.
   if(previous>0&&previous<info.blocks.length&&progressBytes<progressCount&&
      info.blocks.slice(0,previous).every(([id])=>stored.has(packUrl(id)))){
     try{
       const key=prefix+'upgraded'
       if(localStorage.getItem(key)!==info.release){
         localStorage.setItem(key,info.release)
         intent(true)
       }
     }catch{}
   }
 }
 async function connect(){
   if(!opening)opening=open().catch(e=>{opening=null;throw e})
   return opening
 }
 function show(){
   ready=!!info&&progressBytes===progressCount
   if(ready){
     status('ok','已缓存','全部作品已缓存，可离线浏览')
     intent(false)
   }else if(controller){
     const pct=Math.min(99,Math.floor(progressBytes*100/progressCount))+'%'
     status('loading',pct,'正在缓存作品 '+pct+'，点击暂停')
   }else if(progressBytes||intent()){
     status('paused','继续','继续缓存全部作品')
   }else status('idle','离线','离线浏览 · 缓存全部作品，约 86.1 MB')
 }
 async function save(id,bytes,signal){
   const url=packUrl(id)
   for(let retry=0;retry<4;retry++){
     if(signal.aborted)throw Error('pause')
     try{
       const res=await fetch(url,{credentials:'omit',signal,cache:'no-store'})
       if(!res.ok)throw Error('Data')
       const data=await res.arrayBuffer()
       if(data.byteLength!==bytes||await sha(data)!==id)throw Error('Mismatch')
       if(signal.aborted)throw Error('pause')
       await cache.put(url,new Response(data,{headers:{'Content-Type':'application/octet-stream','Content-Length':String(bytes)}}))
       stored.add(url)
       progressBytes+=bytes
       show()
       return
     }catch(e){
       if(signal.aborted||!navigator.onLine||retry>=3||e.name==='QuotaExceededError')throw e
       await delay([800,2100,4600][retry])
     }
   }
 }
 async function cacheAll(user){
   if(controller||ready)return
   const active=controller=new AbortController()
   intent(true)
   reason=''
   show()
   if(user)announce('正在缓存约 '+Math.max(1,Math.round((progressCount-progressBytes)/1e6))+' MB，请保持页面打开。点进度可暂停。')
   try{
     const available=await navigator.storage?.estimate?.().catch(()=>null)
     if(available?.quota&&available.quota-(available.usage||0)<progressCount-progressBytes)throw new DOMException('storage','QuotaExceededError')
     const queue=info.blocks.filter(([hash])=>!stored.has(packUrl(hash)))
     const run=async()=>{
       while(queue.length&&!active.signal.aborted){
         const [hash,length]=queue.shift()
         await save(hash,length,active.signal)
       }
     }
     const tasks=Array.from({length:4},()=>run())
     try{await Promise.all(tasks)}catch(e){active.abort();await Promise.allSettled(tasks);throw e}
     if(progressCount===progressBytes){
       intent(false)
       announce('全部作品已缓存，断网后可用同一网址打开。')
     }
   }catch(e){
     active.abort()
     if(e.name==='QuotaExceededError'){
       intent(false)
       announce('设备空间不足，已保留缓存进度。')
     }else if(!reason)announce('网络中断，已保留进度。联网后可继续。')
   }finally{
     controller=null
     show()
   }
 }
 button.addEventListener('click',async()=>{
   if(controller){
     requested=false
     reason='pause'
     intent(false)
     controller.abort()
     announce('已暂停，点云朵可继续。')
     return
   }
   if(ready){
     announce('全部作品可离线浏览。清理网站数据会移除缓存。')
     return
   }
   if(!navigator.onLine){
     announce('已离线。联网后可缓存全部作品。')
     return
   }
   if(navigator.storage?.persist)navigator.storage.persist().catch(()=>{})
   if(!cache)announce('正在准备离线浏览…')
   try{await connect();show();await cacheAll(true)}
   catch{announce('当前无法启用离线浏览，请用系统浏览器联网重试。')}
 })
 // The offline link is explicit. Opening the regular public URL alone never
 // starts a full download. Pausing in the current document cancels auto-resume.
 let requested=offlineLink
 async function resume(){
   if(controller||ready)return
   try{
     await connect();show()
     if(requested){
       requested=false
       if(ready){announce('已缓存，可断网浏览全部作品。');return}
       if(!navigator.onLine){requested=true;announce('请联网完成首次缓存。');return}
       await cacheAll(true)
     }else if(intent()&&navigator.onLine&&!controller&&!ready)await cacheAll(false)
   }catch{
     if(requested)announce('暂时无法缓存。请用系统浏览器联网重试。')
   }
 }
 window.addEventListener('online',resume)
 window.addEventListener('pageshow',e=>{if(e.persisted&&!controller){opening=null;ready=false;resume()}})
 window.addEventListener('pagehide',()=>{if(controller){reason='leaving';controller.abort()}})
 resume()
})()