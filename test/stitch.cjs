const {chromium}=require('playwright'),http=require('http'),fs=require('fs'),path=require('path');
const root=path.join(__dirname,'..'),out=process.argv[2]||'/tmp';
const srv=http.createServer((q,r)=>{const f=path.join(root,decodeURI(q.url.split('?')[0]));fs.readFile(f,(e,d)=>{r.writeHead(e?404:200,{'content-type':{'.js':'text/javascript','.html':'text/html'}[path.extname(f)]||'application/octet-stream'});r.end(d)})}).listen(0);
(async()=>{const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});const p=await b.newPage();p.on('console',m=>console.log('>',m.text()));p.on('pageerror',e=>console.log('ERR',e.message));
await p.goto(`http://localhost:${srv.address().port}/test/stitch.html`);await p.waitForFunction('window.ok');
const cases=[{w:720,h:960,assumed:65,real:65,noise:0,drift:0,expo:0,width:2048},{w:720,h:960,assumed:65,real:60,noise:2,drift:.12,expo:.2,width:4096},{w:540,h:960,assumed:65,real:71,noise:2,drift:.1,expo:.2,width:2048},{w:720,h:960,assumed:65,real:62,noise:2,drift:0,expo:.1,width:2048,only:9},{w:720,h:960,assumed:65,real:63,noise:1.5,drift:.1,expo:.15,width:8192}];
const pick=process.argv[3]?process.argv[3].split(',').map(Number):cases.keys();
for(const i of pick){try{console.log(i,JSON.stringify(await p.evaluate(o=>run(o),cases[i])))}catch(e){console.log(i,e.message.slice(0,600));continue}
if(i==0)fs.writeFileSync(out+'/env.jpg',Buffer.from(await p.evaluate(()=>dump('env')),'base64'));fs.writeFileSync(out+`/pano${i}.jpg`,Buffer.from(await p.evaluate(()=>dump('jpg')),'base64'))}
await b.close();srv.close()})();
