// node app.cjs <thư mục ảnh> demo|live
const {chromium,devices}=require('playwright'),http=require('http'),fs=require('fs'),path=require('path');
const root=path.join(__dirname,'../web'),out=process.argv[2],mode=process.argv[3];
const srv=http.createServer((q,r)=>{const f=path.join(root,q.url==='/'?'index.html':decodeURI(q.url.split('?')[0]));fs.readFile(f,(e,d)=>{r.writeHead(e?404:200,{'content-type':{'.js':'text/javascript','.html':'text/html','.css':'text/css'}[path.extname(f)]||'application/octet-stream'});r.end(d)})}).listen(0);
(async()=>{const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const cx=await b.newContext({viewport:{width:390,height:780},deviceScaleFactor:1,hasTouch:true,isMobile:true,userAgent:devices['Pixel 7'].userAgent});const p=await cx.newPage();p.on('console',m=>/error|warn/.test(m.type())&&!/GPU stall|ERR_|preload/.test(m.text())&&console.log('>',m.text().slice(0,400)));p.on('pageerror',e=>console.log('ERR',e.stack.slice(0,600)));
await p.route(/googleapis/,r=>r.abort());
const shot=n=>p.screenshot({path:`${out}/${mode}-${n}.png`});
if(mode==='live')await p.addInitScript(()=>{ // camera + cảm biến giả, đi qua đúng đường mã của máy thật
  navigator.mediaDevices.getUserMedia=async()=>{const M=await import('/math.js'),S=await import('/scene.js');const env=S.bakeScene(2048),c=document.createElement('canvas');c.width=540;c.height=720;const v=new S.PanoView(c);v.source(env);
    let y=1,q=.3;window.__aim=(a,b)=>{y=a;q=b};let cy=1,cq=.3;const st=c.captureStream(30);
    setInterval(()=>{cy+=(y-cy)*.35;cq+=(q-cq)*.35;const R=M.lookAt(cy,cq);v.render(R,M.fovToF(68));window.__R=R;},40);return st};
  // R -> alpha,beta,gamma (đảo của ma trận chuẩn W3C)
  const ev=()=>{const R=window.__R||[1,0,0,0,0,-1,0,1,0];const D=Math.PI/180;const be=Math.asin(Math.max(-1,Math.min(1,R[7]))),cb=Math.cos(be);let al,ga;if(cb>1e-4){al=Math.atan2(-R[1],R[4]);ga=Math.atan2(-R[6],R[8]);}else{ga=0;al=Math.atan2(R[3],R[0]);}
    // gamma ngoài [-90,90] -> dạng tương đương
    let A=al/D,B=be/D,G=ga/D;if(G>90||G<-90){A+=180;B=180-B;G+=G>0?-180:180}
    dispatchEvent(new DeviceOrientationEvent('deviceorientation',{alpha:(A+720)%360,beta:B>180?B-360:B,gamma:G}))};setInterval(ev,16);
});
await p.goto(`http://localhost:${srv.address().port}/`);await p.waitForTimeout(mode==='demo'?9000:7500);await shot('home');
if(mode==='home'){await p.screenshot({path:out+'/home-full.png',fullPage:true});await p.setViewportSize({width:1100,height:700});await p.waitForTimeout(1500);await shot('wide');await b.close();return srv.close()}
const t0=Date.now();
if(mode==='demo'){await p.tap('#demo');await p.waitForTimeout(4000);await shot('cap');}
else{await p.tap('#start');await p.waitForSelector('#cap:not([hidden])',{timeout:20000}).catch(async()=>console.log('note:',await p.textContent('#note')));await p.waitForTimeout(800);console.log('tip',await p.textContent('#tip'));await shot('first');
  const {T}=await p.evaluate(async()=>{const M=await import('/math.js');return{T:M.planTargets(M.fovToF(65),.375,.5).targets}});
  let n=0;for(const t of T){await p.evaluate(([a,b])=>__aim(a,b),[1+t.yaw,t.pitch]);const want=++n;await p.waitForFunction(w=>+document.getElementById('count').textContent.split('/')[0]>=w,want,{timeout:9000}).catch(async()=>console.log('kẹt ở',want,JSON.stringify(t),await p.textContent('#tip'),await p.textContent('#count')));if(n===8)await shot('cap');if(n===16)await shot('cap2');if(Date.now()-t0>60000){console.log('dừng sớm ở',n);break}}
  console.log('chụp xong',await p.textContent('#count'),(Date.now()-t0)/1000);await p.tap('#done');}
await p.waitForSelector('#view:not([hidden])',{timeout:70000});await p.waitForTimeout(1500);console.log((Date.now()-t0)/1000,'s',await p.evaluate(()=>JSON.stringify({fov:2*Math.atan(.5/__last.f)*180/Math.PI,...__last,deg:undefined})));await shot('view');
await p.tap('#vp');await p.waitForTimeout(2500);await shot('planet');
const [d]=await Promise.all([p.waitForEvent('download',{timeout:8000}),p.tap('#vd')]);await d.saveAs(out+`/${mode}.jpg`);console.log(d.suggestedFilename());
await p.tap('#vx');await p.waitForTimeout(500);console.log('ảnh đã lưu:',await p.locator('#list button').count());
await b.close();srv.close()})().catch(e=>{console.log('FAIL',e.message.slice(0,500));process.exit(1)});
