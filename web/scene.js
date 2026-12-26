// Khung cảnh vịnh đá vôi vẽ bằng shader (ảnh equirect), và bộ hiển thị ảnh 360.
const VS = `#version 300 es
in vec2 p; out vec2 q; void main(){ q=p; gl_Position=vec4(p,0.,1.); }`;
export function program(gl, fs, vs = VS) {
  const p = gl.createProgram();
  for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o);
    if (!gl.getShaderParameter(o, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error('shader: ' + gl.getShaderInfoLog(o));
    gl.attachShader(p, o);
  }
  gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
  const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
  for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
  return { p, u };
}
export function quad(gl) {
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  return () => { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
}

const SCENE = `#version 300 es
precision highp float; precision highp int; in vec2 q; out vec4 o; const float PI=3.14159265;
uint h3(ivec3 v){ uvec3 x=uvec3(v+40000); uint h=x.x*1597334677u^x.y*3812015801u^x.z*2798796415u; h^=h>>15; h*=2246822519u; h^=h>>13; h*=3266489917u; return h^(h>>16); }
float H(ivec3 v){ return float(h3(v)>>8)/16777216.; }
float N(vec3 p){ ivec3 i=ivec3(floor(p)); vec3 f=fract(p); f=f*f*(3.-2.*f);
  float r=0.; for(int k=0;k<8;k++){ ivec3 c=ivec3(k&1,(k>>1)&1,k>>2); vec3 w=mix(1.-f,f,vec3(c)); r+=w.x*w.y*w.z*H(i+c);} return r; }
float F(vec3 p){ float a=.5,r=0.; for(int i=0;i<6;i++){ r+=a*N(p); p=p*2.03+7.1; a*=.5;} return r; }
vec3 C(int h){ return vec3((h>>16)&255,(h>>8)&255,h&255)/255.; }
vec3 sky(vec3 d){ float t=max(d.z,0.);
  vec3 c=mix(C(0xffe2b8),C(0xff9d7a),smoothstep(0.,.2,t)); c=mix(c,C(0x4d9a9c),smoothstep(.14,.48,t)); c=mix(c,C(0x07595f),smoothstep(.4,.92,t));
  float n=F(vec3(d.xy*2.6,d.z*5.)+3.), m=smoothstep(.47,.68,n); vec3 cl=mix(C(0xffb497),C(0xfff1de),smoothstep(.5,.75,n+.12*N(d*22.)));
  c=mix(c,cl,m*.85*smoothstep(-.02,.12,t)); c+=.05*(F(d*24.)-.5);
  vec3 s=normalize(vec3(.62,.77,.2)); float a=acos(clamp(dot(d,s),-1.,1.)); c+=C(0xffc98a)*.5*exp(-a*7.); return mix(c,C(0xfffbe8),smoothstep(.062,.056,a)); }
void main(){
  float th=q.x*PI, el=q.y*PI*.5; vec3 d=vec3(sin(th)*cos(el),cos(th)*cos(el),sin(el)); vec3 c;
  if(el>0.) c=sky(d); else {
    vec2 p=d.xy/max(-d.z,1e-3); float r=length(p), far=smoothstep(30.,3.,r);
    float w=F(vec3(p*vec2(2.,2.)*3.,1.))*far+.5*(1.-far), w2=F(vec3(d*vec3(50.,50.,260.)));
    c=mix(C(0xf7c9a4),C(0x1d8a8a),smoothstep(-.0,.22,-el)); c=mix(c,C(0x064950),smoothstep(.15,1.,-el));
    c+=(w-.5)*.55*far+(w2-.5)*.22; c=mix(c,C(0xd8fff2),smoothstep(.62,.74,w)*.5*far);
    float sa=abs(atan(sin(th-.68),cos(th-.68))); c+=C(0xffc98a)*exp(-sa*9.)*.55*smoothstep(.35,.7,w2+.2);
  }
  for(int L=0;L<3;L++){ float n=float(9+L*3), x=(th/PI*.5+.5)*n; float hb=-1.,id=0.;
    for(int k=-1;k<=1;k++){ int ci=int(floor(x))+k, m=int(n), cw=((ci%m)+m)%m; float ra=H(ivec3(cw,L,1)), rb=H(ivec3(cw,L,2)), rc=H(ivec3(cw,L,3));
      if(rc<.22+.12*float(L)) continue; float wd=(.3+.45*rb), u=(x-float(ci)-.5-(ra-.5)*.5)/wd; if(abs(u)>1.) continue;
      float h=(.12+.3*rc*rc+.07*float(L))*pow(1.-pow(abs(u),3.),.6)*(.8+.4*N(vec3(cos(th)*13.,sin(th)*13.,float(L)*5.))); h+=.012*N(vec3(cos(th)*90.,sin(th)*90.,2.)); if(h>hb){hb=h;id=ra;} }
    float base=-.012-.016*float(L); vec3 rk;
    float s=F(vec3(cos(th)*34.,sin(th)*34.,el*13.)+id*9.), g=F(vec3(cos(th)*20.,sin(th)*20.,el*34.)+id*5.);
    rk=mix(C(0x5b4560),C(0xe8c3a4),smoothstep(.32,.68,s)); rk=mix(rk,mix(C(0x0d4a45),C(0x5fa06a),smoothstep(.35,.65,s)),smoothstep(.42,.56,g+el*.35));
    rk=mix(rk,C(0xf6b596),.62-.27*float(L)); rk*=.86+.3*smoothstep(-1.,1.,cos(th-.68));
    if(hb>0.&&el<hb&&el>base) c=mix(rk,C(0xffe7cf),smoothstep(.03,.0,el-base)*.5);
    if(hb>0.&&el<=base&&base-el<hb*.7) c=mix(c,rk*.7,.45*smoothstep(hb*.7,0.,base-el));
  }
  for(int b=0;b<4;b++){ float a0=float[4](-.45,1.75,2.9,-2.0)[b], sc=float[4](.15,.1,.13,.08)[b]; vec2 u=vec2(atan(sin(th-a0),cos(th-a0)),el+.035+.02*sc)/sc;
    if(abs(u.x)<1.1&&u.y>-.4&&u.y<1.5){
      float hl=.8+.25*u.y; if(u.y>-.12&&u.y<.12+.1*u.x*u.x&&abs(u.x)<hl) c=mix(C(0x3a1f2b),C(0x8a4a3c),step(.04,u.y));
      for(int s=0;s<2;s++){ vec2 v=u-vec2(s==0?-.28:.36,.16); float H1=s==0?1.15:.85, y=v.y/H1; float l=-.3+.12*y-.1*y*y, r=.26+.13*sin(y*2.6);
        if(y>0.&&y<1.-.25*(v.x+.3)&&v.x>l&&v.x<r){ float rib=abs(fract(y*6.-v.x*.5)-.5); c=mix(C(0xc93a26),C(0xff7a52),smoothstep(l,r,v.x)); c=mix(C(0x7a1f22),c,smoothstep(.42,.34,rib)); }
        if(abs(v.x)<.014&&y<1.08&&y>-.05) c=C(0x2b1720); }
      if(length(u-vec2(.78,.32))<.075) c=C(0xffe08a);
    } }
  if(el<-.3){ vec2 p=d.xy/-d.z; float r=length(p), a=atan(p.x,p.y);
    if(r<1.75){ float pl=p.x/.17, id=floor(pl), f=abs(fract(pl)-.5), g=F(vec3(p.x*38.,p.y*3.+id*7.,id)), k=F(vec3(p*14.,4.));
      c=mix(C(0x8d4f33),C(0xe0a06a),g*.9+.15*H(ivec3(int(id),3,3))); c*=.86+.3*k; c*=smoothstep(.5,.455,f)*.75+.25;
      float jy=fract(p.y/1.1+H(ivec3(int(id),7,1))); c*=.45+.55*smoothstep(.0,.014,min(jy,1.-jy));
      if(r<.62){ float an=a/(2.*PI)*8., s=abs(fract(an)-.5)*2., big=mod(floor(an+.5),2.); float R=big<.5?.56:.36; float e=R*(1.-.78*sin(min(1.-s,1.)*PI*.5)); 
        if(r<.6&&r>.575) c=C(0x3a1f2b); float lim=R*pow(s<0.?0.:abs(1.-abs(fract(an+.5)-.5)*2.),1.6); if(r<lim) c=mix(fract(an)<.5?C(0xff6b4a):C(0xfff1de),c,.18); }
      if(r>1.6){ float t=abs(r-1.675)/.075; c=mix(C(0xfff0dc),C(0xb05a3a),t*t); c*=.75+.25*step(.12,fract(a*14.)); }
    } else if(r<2.0) c*=mix(.45,1.,smoothstep(1.75,2.,r));
  }
  o=vec4(clamp(c,0.,1.),1.);
}`;
export function bakeScene(w) {
  const c = document.createElement('canvas'); c.width = w; c.height = w / 2;
  const gl = c.getContext('webgl2', { preserveDrawingBuffer: true }); if (!gl) throw new Error('webgl2');
  const { p } = program(gl, SCENE), draw = quad(gl); gl.useProgram(p); gl.enable(gl.SCISSOR_TEST);
  for (let y = 0; y < c.height; y += 256) for (let x = 0; x < w; x += 512) { gl.scissor(x, y, 512, 256); draw(); gl.flush(); }
  const out = document.createElement('canvas'); out.width = w; out.height = w / 2; out.getContext('2d').drawImage(c, 0, 0);
  gl.getExtension('WEBGL_lose_context')?.loseContext(); return out;
}

const VIEW = `#version 300 es
precision highp float; in vec2 q; out vec4 o; uniform sampler2D t; uniform mat3 Rt; uniform vec2 ex; uniform float f,st,gain,sz; uniform vec4 bg; uniform vec2 off;
void main(){ vec2 s=q*ex+off; vec3 c=normalize(vec3(s,-f)); 
  if(st>0.){ float r=length(s)/f, a=2.*atan(r); vec3 g=vec3(s/max(length(s),1e-5)*sin(a),-cos(a)); c=normalize(mix(c,g,st)); }
  vec3 d=c*Rt; float u=atan(d.x,d.y)/6.2831853+.5, v=.5-asin(clamp(d.z,-1.,1.))/3.14159265;
  vec3 k=c; float px=length(fwidth(d))*.7*sz/6.2831853; o=textureLod(t,vec2(u,v),max(0.,log2(max(px,1e-3)))); o.rgb*=gain;
  if(bg.a>0.) o.rgb=mix(o.rgb,bg.rgb,smoothstep(bg.a*.62,bg.a,length(s))); o.a=1.; }`;
// Xem ảnh equirect: phối cảnh thường (st=0) hoặc "hành tinh nhỏ" (st=1)
export class PanoView {
  constructor(canvas) {
    this.c = canvas; const gl = this.gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true }); if (!gl) throw new Error('webgl2');
    this.pr = program(gl, VIEW); this.draw = quad(gl); this.max = gl.getParameter(gl.MAX_TEXTURE_SIZE); this.ready = false;
  }
  source(img) {
    const gl = this.gl; if (this.t) gl.deleteTexture(this.t);
    this.t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.w = img.width; this.ready = true;
  }
  render(R, f, { ex, st = 0, gain = 1, bg = [0, 0, 0, 0], off = [0, 0] } = {}) {
    if (!this.ready) return; const { gl, c } = this, { p, u } = this.pr, L = Math.max(c.width, c.height);
    gl.viewport(0, 0, c.width, c.height); gl.useProgram(p); gl.bindTexture(gl.TEXTURE_2D, this.t);
    gl.uniformMatrix3fv(u.Rt, false, R); gl.uniform2fv(u.ex, ex || [c.width / L / 2, c.height / L / 2]); gl.uniform2fv(u.off, off);
    gl.uniform1f(u.f, f); gl.uniform1f(u.st, st); gl.uniform1f(u.gain, gain); gl.uniform1f(u.sz, this.w); gl.uniform4fv(u.bg, bg); this.draw();
  }
  free() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); this.ready = false; }
}
