'use strict'
// The worker handles this gallery only. No personal data or authentication is needed.
const build = '__BUILD__'
const base = self.registration.scope
const at = path => new URL(path, base).href
const prefix = 'wuyouxi:' + new URL(base).pathname + ':'
const shell = prefix + 'ui:' + build
const storage = version => prefix + 'works:' + version
const recent = prefix + 'recent:178c694acd9e1c'
const digest = async data => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), n=>n.toString(16).padStart(2,'0')).join('')
let mapPromise
function library(){
  if (!mapPromise) mapPromise = caches.open(shell).then(c=>c.match(at('library.json'))).then(r=>r.json()).catch(e=>{mapPromise=null;throw e})
  return mapPromise
}
// Keep the retained previews available offline during the transition.
// Validate the compacted bytes before the old block is retired on activation.
// The normal offline download covers missing or incomplete caches.
async function repackSavedMedia(index){
  if(!index.repack?.length)return
  const saved=await caches.open(storage(index.version))
  for(const {source,target,ranges} of index.repack){
    const path=id=>at('device/'+id+'.bin')
    if(await saved.match(path(target)))continue
    const response=await saved.match(path(source))
    if(!response)continue
    const original=await response.arrayBuffer()
    const kept=new Blob(ranges.map(([from,to])=>original.slice(from,to)),{type:'application/octet-stream'})
    if(await digest(await kept.arrayBuffer())===target){
      await saved.put(path(target),new Response(kept,{headers:{'Content-Length':String(kept.size)}}))
    }
  }
}

async function prepare(){
  const c=await caches.open(shell)
  const save=async (key,expected)=>{
    const url=at(key)
    for (let i=0;i<3;i++) {
      try {
        const r=await fetch(url+(i?'?current='+build:''),{cache:'no-cache',credentials:'omit'})
        if (!r.ok) throw Error(key)
        if (expected && await digest(await r.clone().arrayBuffer())!==expected) throw Error('Version mismatch: '+key)
        if(key==='index.html'&&!(await r.clone().text()).includes('name="offline-edition" content="'+build+'"'))throw Error('Refresh in progress')
        await c.put(url,r)
        return
      } catch(e) { if (i===2) throw e }
    }
  }
  await save('library.json','__CATALOG__')
  const index=await library()
  const assets=['index.html','app.webmanifest','icon.png','icon192.png','device.js',...Object.keys(index.essentials)]
  await Promise.all(assets.map(k=>save(k,k==='device.js'?index.deviceSha:index.essentials[k])))
  // Existing media paths are immutable. Let the page resume only the new
  // blocks without making installation depend on a large mobile transfer.
  await repackSavedMedia(index).catch(()=>{})
  await self.skipWaiting()
}
self.addEventListener('install',e=>e.waitUntil(prepare()))
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  // A previous cache can serve the retired selector during a first visit.
  // Refresh the landing page only. Never interrupt an open project or a film.
  const prior=(await caches.keys()).some(k=>k.startsWith(prefix+'ui:')&&k!==shell)
  await self.clients.claim()
  const index=await library()
  const wanted=new Set(index.blocks.map(([hash])=>at('device/'+hash+'.bin')))
  const keep=new Set(Object.keys(index.files).map(at))
  const revised=new Set(index.revised.map(at))
  for(const name of await caches.keys()){
    if(name!==shell&&name.startsWith(prefix+'ui:'))await caches.delete(name)
    if(name===storage(index.version)||name===recent){
      const c=await caches.open(name)
      for(const req of await c.keys()){
        if(!req.url.startsWith(base))continue
        if(name===recent?(!keep.has(req.url)||revised.has(req.url)):req.url.startsWith(at('device/'))&&!wanted.has(req.url))await c.delete(req)
      }
    }
  }
  if(prior){
    for(const c of await self.clients.matchAll({type:'window'})){
      const url=new URL(c.url)
      const project=url.searchParams.get('work')
      const landing=!project||index.newProjects.includes(project)
      url.search=''
      url.hash=''
      if(landing&&(url.href===base||url.href===at('index.html')))c.navigate(c.url).catch(()=>{})
    }
  }
})()))
function sendBlob(req,blob,type){
  let from=0,to=blob.size-1,status=200
  const headers={'Accept-Ranges':'bytes','Cache-Control':'no-store','Content-Type':type,'X-Content-Type-Options':'nosniff'}
  const range=req.headers.get('range')
  if(range){
    const m=/^bytes=(\d*)-(\d*)$/.exec(range)
    const fail=()=>new Response(null,{status:416,headers:{'Content-Range':'bytes */'+blob.size}})
    if(!m||(!m[1]&&!m[2]))return fail()
    from=m[1]?Number(m[1]):Math.max(0,blob.size-Number(m[2]))
    to=m[1]&&m[2]?Math.min(to,Number(m[2])):to
    if(!Number.isSafeInteger(from)||from>to||from>=blob.size)return fail()
    headers['Content-Range']='bytes '+from+'-'+to+'/'+blob.size
    status=206
  }
  headers['Content-Length']=String(to+1-from)
  return new Response(req.method==='HEAD'?null:blob.slice(from,to+1,type),{status,headers})
}
async function fromLibrary(req,key,info){
  const row=info.files[key]
  if(!row)return null
  const [part,start,length]=row
  const [hash]=info.blocks[part]
  const stored=await (await caches.open(storage(info.version))).match(at('device/'+hash+'.bin'))
  if(!stored)return null
  const type=key.endsWith('.mp4')?'video/mp4':key.endsWith('.webp')?'image/webp':'image/jpeg'
  const blob=(await stored.blob()).slice(start,start+length,type)
  return sendBlob(req,blob,type)
}
async function saveRecent(key,r){
  try{
    const c=await caches.open(recent)
    const whole=r.status===206
    if(whole){
      const b=await r.blob()
      if(r.headers.get('Content-Range')!=='bytes 0-'+(b.size-1)+'/'+b.size)return
      await c.put(at(key),new Response(b,{headers:{'Content-Type':'video/mp4','Content-Length':String(b.size)}}))
    }else if(r.status===200)await c.put(at(key),r)
    const keys=await c.keys()
    if(keys.length>120)await Promise.all(keys.slice(0,-120).map(k=>c.delete(k)))
  }catch{}
}
async function media(req,key,info,event){
  const stored=await (await caches.open(recent)).match(at(key))
  if(stored){
    if(req.headers.has('Range')||req.method==='HEAD')return sendBlob(req,await stored.blob(),stored.headers.get('content-type'))
    return stored
  }
  if(self.navigator.onLine===false){
    const local=await fromLibrary(req,key,info)
    if(local)return local
  }
  let r
  try {
    r=await fetch(req,info.revised.includes(key)&&req.destination!=='video'?{cache:"no-cache"}:undefined)
    if(r.ok){
      if(req.destination!=='video'&&req.method==='GET'&&(r.status===200||/^bytes 0-\d+\/\d+$/.test(r.headers.get('content-range')||'')))
        event.waitUntil(saveRecent(key,r.clone()))
      return r
    }
  }catch{}
  return (await fromLibrary(req,key,info))||r||new Response(null,{status:503})
}
async function handle(req,key,e){
  const info=await library()
  if(Object.hasOwn(info.files,key))return media(req,key,info,e)
  if(Object.hasOwn(info.legacy,key))return Response.redirect(at(info.legacy[key]),302)
  if(key.endsWith('/index.html')&&Object.hasOwn(info.legacy,key.slice(0,-10)))return Response.redirect(at(info.legacy[key.slice(0,-10)]),302)
  const cached=await (await caches.open(shell)).match(at(key||'index.html'))
  if(cached)return req.method==='HEAD'?new Response(null,{status:cached.status,headers:cached.headers}):cached
  return fetch(req)
}
self.addEventListener('fetch',e=>{
  const req=e.request
  if(!req.url.startsWith(base)||!['GET','HEAD'].includes(req.method))return
  const key=req.url.slice(base.length).split('?')[0].split('#')[0]
  if(key.startsWith('device/')||key==='sw.js')return
  e.respondWith(handle(req,key,e).catch(()=>fetch(req)))
})
self.addEventListener('message',e=>{
  if(e.data==='version')e.ports[0]?.postMessage({build})
})