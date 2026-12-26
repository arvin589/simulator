/* NabPlayer web: the window.nab API over IndexedDB. Music stays on the phone; only playlist names go to GitHub. */
(()=>{
const IMPD='/import/',files=new Map(),urls=new Map();
const dbP=new Promise((ok,no)=>{const r=indexedDB.open('nabweb',1);r.onupgradeneeded=()=>{r.result.createObjectStore('kv');r.result.createObjectStore('files')};r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const tx=async(s,mode,fn)=>{const db=await dbP;return new Promise((ok,no)=>{const t=db.transaction(s,mode),r=fn(t.objectStore(s));t.oncomplete=()=>ok(r&&r.result);t.onerror=t.onabort=()=>no(t.error)})};
const get=k=>tx('kv','readonly',s=>s.get(k)),put=(k,v)=>tx('kv','readwrite',s=>s.put(v,k));
const ready=(async()=>{const all=await tx('files','readonly',s=>s.getAll());for(const f of all)files.set(f.path,f)})().catch(()=>{});
const base=p=>p.slice(p.lastIndexOf('/')+1);
const track=f=>({path:f.path,title:base(f.path).replace(/\.[^.]+$/,''),artist:'',album:'',duration:0,size:f.size,mtime:f.mtime,dup:false,imported:true});
const nfc=s=>String(s).normalize('NFC');
if(navigator.storage&&navigator.storage.persist)navigator.storage.persist();
try{navigator.audioSession.type='playback'}catch(e){}

function pick(accept,multiple){return new Promise(ok=>{const i=document.createElement('input');i.type='file';if(accept)i.accept=accept;i.multiple=multiple;i.style.display='none';document.body.appendChild(i);
  i.onchange=()=>{const l=[...i.files];i.remove();ok(l)};i.oncancel=()=>{i.remove();ok([])};i.click()})}
async function addFiles(list){let failed=0;
  for(const f of list){if(!/\.(mp3|m4a|m4b|aac|flac|wav|aif|aiff|caf|ogg|opus|mp4)$/i.test(f.name))continue;
    const path=IMPD+nfc(f.name),rec={path,size:f.size,mtime:f.lastModified,blob:f};
    try{await tx('files','readwrite',s=>s.put(rec,path));files.set(path,rec);const u=urls.get(path);if(u){URL.revokeObjectURL(u);urls.delete(path)}}catch(e){failed++}}
  if(failed)alert(failed+' file(s) could not be saved. The iPhone storage may be full.')}

// ---- GitHub: playlists and favorites only (file names, in order)
const names=l=>(l||[]).filter(p=>typeof p=='string'&&!p.startsWith('sc:')).map(base);
const snapshot=s=>({app:'NabPlayer',v:1,playlists:Object.fromEntries(Object.entries(s.playlists||{}).map(([n,l])=>[n,names(l)])),favorites:names(s.favorites)});
const cfg=async()=>Object.assign({repo:'arvin589/nabplayer-data',token:'',linked:false,last:''},await get('gh'));
async function api(c,opt){const r=await fetch('https://api.github.com/repos/'+c.repo+'/contents/nabplayer-playlists.json',Object.assign({cache:'no-store',headers:{Authorization:'Bearer '+c.token,Accept:'application/vnd.github+json'}},opt));
  if(r.status==401)throw new Error('The token is wrong or expired');
  if(r.status==403)throw new Error('The token has no write permission (Contents: Read and write)');
  return r}
const b64=s=>{const b=new TextEncoder().encode(s);let o='';for(let i=0;i<b.length;i+=32768)o+=String.fromCharCode(...b.subarray(i,i+32768));return btoa(o)};
const unb64=s=>new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g,'')),c=>c.charCodeAt(0)));
async function remote(c){const r=await api(c);if(r.status==404){const t=await fetch('https://api.github.com/repos/'+c.repo,{headers:{Authorization:'Bearer '+c.token}});
    if(!t.ok)throw new Error('Repository '+c.repo+' was not found, or the token has no access to it');return null}
  if(!r.ok)throw new Error('GitHub error '+r.status);const j=await r.json();return{sha:j.sha,data:JSON.parse(unb64(j.content))}}
let chain=Promise.resolve();
const upload=(snap)=>{const job=chain.then(async()=>{const c=await cfg(),old=await remote(c),text=JSON.stringify(snap,null,1);
    const r=await api(c,{method:'PUT',body:JSON.stringify({message:'NabPlayer playlists',content:b64(text),sha:old?old.sha:undefined})});
    if(!r.ok)throw new Error('GitHub error '+r.status);c.linked=true;c.last=new Date().toLocaleString();c.sent=JSON.stringify(snap);await put('gh',c)});
  chain=job.catch(()=>{});return job};
let autoTm=0,ghErr='';
async function auto(s){const c=await cfg();if(!c.token||!c.linked)return;const snap=snapshot(s);if(JSON.stringify(snap)===c.sent)return;
  clearTimeout(autoTm);autoTm=setTimeout(()=>upload(snap).then(()=>ghErr='').catch(e=>ghErr=e.message),4000)}
function applySnapshot(state,d){const paths=l=>(l||[]).map(n=>IMPD+nfc(base(String(n))));
  state.playlists=Object.assign({},state.playlists);for(const[n,l]of Object.entries(d.playlists||{}))state.playlists[n]=paths(l);
  state.favorites=[...new Set((state.favorites||[]).concat(paths(d.favorites)))]}

window.nabWeb={
  ghInfo:async()=>Object.assign(await cfg(),{error:ghErr}),
  async ghSetup(){const c=await cfg();const repo=prompt('Private repository for the playlists (owner/name):',c.repo);if(!repo)return;
    const token=prompt('Paste the GitHub token (stored only on this device):','');if(!token)return;
    const n={repo:repo.trim(),token:token.trim(),linked:false,last:''};await remote(n);await put('gh',n);ghErr=''},
  async ghBackup(state){const c=await cfg(),old=await remote(c),snap=snapshot(state);
    if(old){const lost=Object.keys(old.data.playlists||{}).filter(n=>!snap.playlists[n]);if(lost.length&&!confirm('GitHub also has: '+lost.join(', ')+'. Replace it with the list on this device?'))return false}
    await upload(snap);return true},
  async ghRestore(state){const c=await cfg(),old=await remote(c);if(!old)throw new Error('There is no backup on GitHub yet');applySnapshot(state,old.data);c.linked=true;await put('gh',c);return Object.keys(old.data.playlists||{}).length},
  async importPlaylist(state){const [f]=await pick('',false);if(!f)return'';const text=await f.text();
    if(/\.json$/i.test(f.name)){const d=JSON.parse(text);applySnapshot(state,d);return Object.keys(d.playlists||{}).length+' playlist(s) imported'}
    const lines=text.split(/\r?\n/).map(x=>x.trim()).filter(x=>x&&!x.startsWith('#'));
    const byName=new Map();for(const p of files.keys()){const b=base(p).toLowerCase();byName.set(b,p);byName.set(b.replace(/\.[^.]+$/,''),p)}
    // song lists from the Shortcuts app hold titles, not file names: also match the title in each file's tags
    if(lines.some(x=>!byName.has(nfc(x.split(/[\\/]/).pop()).toLowerCase())))for(const p of files.keys()){const m=await window.nab.meta(p);if(m&&m.title){const k=nfc(m.title).toLowerCase();if(!byName.has(k))byName.set(k,p)}}
    const out=lines.map(x=>{const b=nfc(x.split(/[\\/]/).pop());return byName.get(b.toLowerCase())||IMPD+b});
    if(!out.length)throw new Error('No songs found in this file');
    const n=f.name.replace(/\.[^.]+$/,'');state.playlists=Object.assign({},state.playlists,{[n]:out});return'Playlist "'+n+'": '+out.length+' songs'}
};

const none=async()=>null,noop=()=>{};
window.nab={
  async getState(){await ready;return(await get('state'))||{}},
  async setState(s){const copy=JSON.parse(JSON.stringify(s));
    // songs removed from the library also free their space on the phone
    for(const p of copy.hidden||[])if(files.has(p)){files.delete(p);tx('files','readwrite',o=>o.delete(p))}
    if(s.hidden)s.hidden.length=0;copy.hidden=[];await put('state',copy);auto(copy);return true},
  async cacheGet(){return(await get('cache'))||''},cacheSet:t=>put('cache',t),
  async playGet(k){return(await get('play-'+k))||''},playSet:(k,t)=>put('play-'+k,t),
  async listImport(){await ready;return[...files.values()].map(track)},
  async tracks(ps){await ready;return ps.filter(p=>files.has(p)).map(p=>track(files.get(p)))},
  scanDir:none,scan:async()=>[],scanFlat:async()=>[],
  async meta(p){const f=files.get(p);if(!f||!window.jsmediatags)return null;
    return new Promise(ok=>{const done=v=>ok(v);try{window.jsmediatags.read(f.blob,{onSuccess:({tags:t})=>{let cover=null;const pic=t.picture;
        if(pic&&pic.data){let o='';const d=pic.data;for(let i=0;i<d.length;i+=32768)o+=String.fromCharCode.apply(null,d.slice(i,i+32768));cover='data:'+(pic.format||'image/jpeg')+';base64,'+btoa(o)}
        const ext=base(p).split('.').pop().toLowerCase();done({title:t.title,artist:t.artist,album:t.album,cover,lossless:/^(flac|wav|aif|aiff)$/.test(ext)})},onError:()=>done(null)})}catch(e){done(null)}})},
  fileUrl(p){let u=urls.get(p);if(u)return u;const f=files.get(p);if(!f)return'';u=URL.createObjectURL(f.blob);urls.set(p,u);
    if(urls.size>6){const[k,v]=urls.entries().next().value;URL.revokeObjectURL(v);urls.delete(k)}return u},
  async importFiles(list){await addFiles(list&&list.length&&list[0] instanceof Blob?list:await pick('audio/*,.mp3,.m4a,.flac,.wav,.aac,.aiff',true))},
  pickFolder:none,pickBackup:none,restore:async()=>-1,reveal:noop,paste:noop,stat:async()=>[],
  scSearch:async()=>[],scStream:none,nowPlaying:noop,playing:noop,takeOpen:async()=>[],onOpen:noop,onCmd:noop,pathFor:()=>''
};
})();
