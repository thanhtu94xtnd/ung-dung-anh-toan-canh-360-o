// Lưu ảnh qua NativeHost (giả) phải ra đúng từng byte; nút quay lại phải đóng màn hình xem
const {chromium}=require('playwright'),http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const root=path.join(__dirname,'../web'),jpg=fs.readFileSync(process.argv[2]);
const srv=http.createServer((q,r)=>{if(q.url==='/x.jpg')return r.end(jpg);const f=path.join(root,q.url==='/'?'index.html':q.url);fs.readFile(f,(e,d)=>{r.writeHead(e?404:200,{'content-type':{'.js':'text/javascript','.html':'text/html','.css':'text/css'}[path.extname(f)]||'x/y'});r.end(d)})}).listen(0);
(async()=>{const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});const p=await b.newPage({viewport:{width:360,height:720}});p.on('pageerror',e=>console.log('ERR',e.message));await p.route(/googleapis/,r=>r.abort());
await p.addInitScript(()=>{window.__c=[];window.NativeHost={begin(n){__c=[];window.__n=n},chunk(s){__c.push(s)},end(){return true}}});
const u=`http://localhost:${srv.address().port}/`;await p.goto(u);await p.waitForTimeout(500);
await p.evaluate(async()=>{const blob=await(await fetch('/x.jpg')).blob();await new Promise((ok,no)=>{const r=indexedDB.open('pano360',1);r.onsuccess=()=>{const t=r.result.transaction('p','readwrite');t.objectStore('p').add({date:Date.now(),blob,thumb:blob,w:4096,h:2048,cov:1});t.oncomplete=ok;t.onerror=no}})});
await p.reload();await p.locator('#list button').first().click({timeout:30000});await p.waitForSelector('#view:not([hidden])');await p.waitForTimeout(1000);await p.screenshot({path:process.argv[3]});await p.click('#vd');await p.waitForFunction(()=>!document.getElementById('toast').hidden);
const got=Buffer.concat((await p.evaluate(()=>__c)).map(s=>Buffer.from(s,'base64'))),h=x=>crypto.createHash('sha1').update(x).digest('hex');console.log(await p.evaluate(()=>__n),got.length,'khớp byte:',h(got)===h(jpg),'|',await p.textContent('#toast'));
await p.click('#vr');await p.click('#vr');await p.waitForTimeout(500);console.log('sau khi xoá còn',await p.locator('#list button').count(),'ảnh');await b.close();srv.close()})().catch(e=>{console.log('FAIL',e.message);process.exit(1)});
