// Mọi tình huống lưu ảnh: node test/save.cjs <ảnh.jpg> <thư mục ảnh chụp> [ca,ca...]
const {chromium}=require('playwright'),http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const root=path.join(__dirname,'../web'),jpg=fs.readFileSync(process.argv[2]),out=process.argv[3],sha=b=>crypto.createHash('sha1').update(b).digest('hex').slice(0,8);
const srv=http.createServer((q,r)=>{if(q.url==='/x.jpg')return r.end(jpg);const f=path.join(root,q.url==='/'?'index.html':q.url.split('?')[0]);fs.readFile(f,(e,d)=>{r.writeHead(e?404:200,{'content-type':{'.js':'text/javascript','.html':'text/html','.css':'text/css'}[path.extname(f)]||'x/y'});r.end(d)})}).listen(0);
const claude=(impl,ms=0)=>`window.claude={use:n=>new Promise(r=>setTimeout(()=>r(n==='downloads'?${impl}:null),${ms}))};`;
const save=`{save:async({data})=>{const b=new Uint8Array(await new Blob([data]).arrayBuffer());window.__got=b.length;return{status:'saved'}}}`;
const rej=c=>`{save:async()=>{throw{code:'${c}',message:'x'}}}`;
const seeded={ // có sẵn một ảnh trong máy, bấm Lưu ảnh
  'khach-khong-quyen':claude('null'),'ung-dung-tu-choi':claude(rej('host_unavailable')),'nguoi-dung-huy':claude(rej('declined')),'cap-quyen-cham':claude(save,2500),'binh-thuong':claude(save),'web-ngoai':'','android-loi':`window.NativeHost={begin(){},chunk(){},end(){return false},error(){return 'ENOSPC'}};`};
const stitched={ // ghép thật vài ảnh rồi làm hỏng một khâu
  'kho-hong':`IDBObjectStore.prototype.add=IDBObjectStore.prototype.put=()=>{throw new DOMException('x','QuotaExceededError')};`,
  'ma-hoa-hong':`{const o=HTMLCanvasElement.prototype.toBlob;HTMLCanvasElement.prototype.toBlob=function(f,...a){this.width>=4096?f(null):o.call(this,f,...a)}}`,
  'ghep-hong':`{const o=window.createImageBitmap;window.__bad=1;window.createImageBitmap=(...a)=>window.__bad?Promise.reject(new Error('gia lap het bo nho')):o(...a)}`};
(async()=>{const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const pick=process.argv[4]?.split(',')||[...Object.keys(seeded),...Object.keys(stitched)];
for(const k of pick){const cx=await b.newContext({viewport:{width:390,height:780},hasTouch:true}),p=await cx.newPage();p.setDefaultTimeout(45000);p.on('pageerror',e=>console.log(k,'ERR',e.message));await p.route(/googleapis/,r=>r.abort());
 let dl=null;p.on('download',async d=>{dl=sha(fs.readFileSync(await d.path()))});
 const vis=s=>p.locator(s).isVisible().catch(()=>false),toast=async()=>await vis('#toast')?await p.textContent('#toast'):'';
 try{await p.addInitScript((seeded[k]??stitched[k])||'0');await p.goto(`http://localhost:${srv.address().port}/`);
 if(k in seeded){await p.waitForTimeout(300);await p.evaluate(async()=>{const blob=await(await fetch('/x.jpg')).blob();await new Promise((ok,no)=>{const r=indexedDB.open('pano360',1);r.onsuccess=()=>{const t=r.result.transaction('p','readwrite');t.objectStore('p').add({date:Date.now(),blob,thumb:blob,w:4096,h:2048,cov:1});t.oncomplete=ok;t.onerror=no}})});await p.reload();
  await p.locator('#list button').first().click();await p.waitForSelector('#view:not([hidden])');await p.waitForTimeout(400);
  const btn=await vis('#vd');if(btn)await p.click('#vd');await p.waitForTimeout(3200);await p.screenshot({path:`${out}/${k}.png`});
  const img=await p.evaluate(async()=>{const i=document.querySelector('#keep:not([hidden]) img');return i?new Uint8Array(await(await fetch(i.src)).arrayBuffer()).length:0});
  console.log(k,'| nút:',btn,'| nhận:',await p.evaluate(()=>window.__got||0),'| tải:',dl===sha(jpg),'| bảng nhấn giữ:',img===jpg.length,'| báo:',await toast());
 }else{await p.click('#demo');await p.waitForFunction(()=>+document.getElementById('count').textContent.split('/')[0]>=3);await p.click('#done');
  await p.waitForFunction(()=>!document.getElementById('view').hidden||!document.getElementById('home').hidden);await p.waitForTimeout(500);await p.screenshot({path:`${out}/${k}.png`});
  console.log(k,'| xem được:',await vis('#view'),'|',await p.textContent('#vinfo'),'| báo:',await toast(),'| ghi chú:',await vis('#note')?await p.textContent('#note'):'');
  if(await vis('#again')){await p.evaluate(()=>window.__bad=0);await p.click('#again');await p.waitForSelector('#view:not([hidden])');console.log(k,'| ghép lại được:',await p.textContent('#vinfo'))}
  if(await vis('#view')){await p.click('#vx');await p.waitForTimeout(400);console.log(k,'| còn trong danh sách:',await p.locator('#list button').count())}}
 }catch(e){console.log(k,'FAIL',e.message.split('\n')[0])}await cx.close()}
await b.close();srv.close()})();
