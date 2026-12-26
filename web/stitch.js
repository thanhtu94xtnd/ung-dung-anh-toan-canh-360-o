// Ghép ảnh: tìm điểm trùng giữa các ảnh, hiệu chỉnh hướng + tiêu cự (bundle adjustment),
// cân bằng sáng, rồi trộn hai dải tần trên GPU ra ảnh equirect 2:1.
import { mul, T, app, appT, dot, cross, norm, exp, solveSPD, forward, clamp, angleBetween, D } from './math.js';
import { program, quad } from './scene.js';

const SMALL = 480, TINY = 48;
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const rest = () => new Promise(r => { const m = new MessageChannel(); m.port1.onmessage = () => r(); m.port2.postMessage(0); });

// Chuẩn bị một ảnh vừa chụp. src: canvas gốc, R: hướng theo cảm biến
export function makeShot(src, blob, R) {
  const w = src.width, h = src.height, L = Math.max(w, h), k = SMALL / L, sw = Math.round(w * k), sh = Math.round(h * k);
  const small = canvas(sw, sh), g = small.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, sw, sh);
  const px = g.getImageData(0, 0, sw, sh).data, a = new Float32Array(sw * sh);
  for (let i = 0; i < a.length; i++) a[i] = .299 * px[i * 4] + .587 * px[i * 4 + 1] + .114 * px[i * 4 + 2];
  const tw = Math.round(sw / 10), th = Math.round(sh / 10), tc = canvas(tw, th), t = tc.getContext('2d', { willReadFrequently: true });
  t.imageSmoothingQuality = 'high'; t.drawImage(small, 0, 0, tw, th);
  return { w, h, hx: w / L / 2, hy: h / L / 2, blob, small, R0: R, R, gain: [1, 1, 1],
    tiny: { w: tw, h: th, d: t.getImageData(0, 0, tw, th).data }, lv: [{ w: sw, h: sh, a }, half({ w: sw, h: sh, a })] };
}
function half(I) {
  const w = I.w >> 1, h = I.h >> 1, a = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * 2 * I.w + x * 2; a[y * w + x] = (I.a[i] + I.a[i + 1] + I.a[i + I.w] + I.a[i + I.w + 1]) / 4; }
  return { w, h, a };
}
function corners(I, cell) { // góc Shi-Tomasi, mỗi ô lấy điểm mạnh nhất
  const { w, h, a } = I, gx = new Float32Array(w * h), gy = new Float32Array(w * h), out = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; gx[i] = a[i + 1] - a[i - 1]; gy[i] = a[i + w] - a[i - w]; }
  const m = 5;
  for (let cy = m; cy < h - m; cy += cell) for (let cx = m; cx < w - m; cx += cell) {
    let best = 40, bx = 0, by = 0;
    for (let y = cy; y < Math.min(cy + cell, h - m); y += 2) for (let x = cx; x < Math.min(cx + cell, w - m); x += 2) {
      let A = 0, B = 0, C = 0;
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const k = (y + j) * w + x + i; A += gx[k] * gx[k]; B += gx[k] * gy[k]; C += gy[k] * gy[k]; }
      const e = (A + C - Math.sqrt((A - C) ** 2 + 4 * B * B)) / 50; if (e > best) { best = e; bx = x; by = y; }
    }
    if (bx) out.push([bx, by, best]);
  }
  return out.sort((p, q) => q[2] - p[2]);
}
const sample = (I, x, y) => {
  const i = x | 0, j = y | 0; if (x < 0 || y < 0 || i >= I.w - 1 || j >= I.h - 1) return NaN;
  const u = x - i, v = y - j, k = j * I.w + i, a = I.a;
  return (a[k] * (1 - u) + a[k + 1] * u) * (1 - v) + (a[k + I.w] * (1 - u) + a[k + I.w + 1] * u) * v;
};
const ray = (x, y, f) => norm([x, y, -f]);
const proj = (R, f, d) => { const c = appT(R, d); if (c[2] > -.15) return null; const s = -f / c[2]; return [c[0] * s, c[1] * s]; };
const toPx = (I, p) => { const L = Math.max(I.w, I.h); return [p[0] * L + I.w / 2 - .5, I.h / 2 - .5 - p[1] * L]; };
const fromPx = (I, x, y) => { const L = Math.max(I.w, I.h); return [(x + .5 - I.w / 2) / L, (I.h / 2 - .5 - y) / L]; };

function overlap(A, B, f) {
  let n = 0; const S = 9;
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const p = proj(B.R, f, app(A.R, ray(((i + .5) / S * 2 - 1) * A.hx, ((j + .5) / S * 2 - 1) * A.hy, f)));
    if (p && Math.abs(p[0]) < B.hx && Math.abs(p[1]) < B.hy) n++;
  }
  return n / S / S;
}
function matchPair(A, B, f, lv, search, r, maxN) {
  const I = A.lv[lv], J = B.lv[lv], out = [], n = 2 * r + 1, t = new Float32Array(n * n), step = search > 8 ? 2 : 1;
  A.cor ||= []; const cor = A.cor[lv] ||= corners(I, lv ? 14 : 20); let used = 0;
  for (const [fx, fy] of cor) {
    if (used >= maxN) break;
    const pa = fromPx(I, fx, fy), p = proj(B.R, f, app(A.R, ray(pa[0], pa[1], f))); if (!p) continue;
    const [bx, by] = toPx(J, p), cx = Math.round(bx), cy = Math.round(by);
    if (cx < r + 1 || cy < r + 1 || cx > J.w - r - 2 || cy > J.h - r - 2) continue;
    used++;
    const back = (x, y) => { const q = fromPx(J, x, y), z = proj(A.R, f, app(B.R, ray(q[0], q[1], f))); return z && toPx(I, z); };
    const e0 = back(bx, by), ex = back(bx + 4, by), ey = back(bx, by + 4); if (!e0 || !ex || !ey) continue;
    const jx = [(ex[0] - e0[0]) / 4, (ex[1] - e0[1]) / 4], jy = [(ey[0] - e0[0]) / 4, (ey[1] - e0[1]) / 4];
    let m = 0, ok = true;
    for (let y = -r, k = 0; y <= r; y++) for (let x = -r; x <= r; x++, k++) { const v = sample(I, fx + jx[0] * x + jy[0] * y, fy + jx[1] * x + jy[1] * y); if (v !== v) ok = false; t[k] = v; m += v; }
    if (!ok) continue; m /= t.length; let s = 0; for (let k = 0; k < t.length; k++) { t[k] -= m; s += t[k] * t[k]; } s = Math.sqrt(s); if (s < 3 * n) continue;
    const score = (x, y) => {
      if (x < r || y < r || x > J.w - r - 1 || y > J.h - r - 1) return -1;
      let a = 0, b = 0, c = 0, k = 0;
      for (let v = -r; v <= r; v++) { let q = (y + v) * J.w + x - r; for (let u = 0; u < n; u++) { const z = J.a[q++]; a += z; b += z * z; c += z * t[k++]; } }
      const d = b - a * a / t.length; return d < 9 ? -1 : c / (s * Math.sqrt(d));
    };
    let bs = -1, X = 0, Y = 0;
    for (let y = cy - search; y <= cy + search; y += step) for (let x = cx - search; x <= cx + search; x += step) { const v = score(x, y); if (v > bs) { bs = v; X = x; Y = y; } }
    if (step > 1) { const x0 = X, y0 = Y; for (let y = y0 - 1; y <= y0 + 1; y++) for (let x = x0 - 1; x <= x0 + 1; x++) { const v = score(x, y); if (v > bs) { bs = v; X = x; Y = y; } } }
    if (bs < .72) continue;
    const l = score(X - 1, Y), R = score(X + 1, Y), u = score(X, Y - 1), d = score(X, Y + 1), sub = (a, b) => clamp((a - b) / (2 * (a + b - 2 * bs) || 1), -.5, .5);
    // phép dời của mẫu: điểm (bx,by) dự đoán ứng với góc (fx,fy)
    out.push({ a: pa, b: fromPx(J, X + sub(l, R), Y + sub(u, d)), s: bs });
  }
  return { m: out, used };
}
let seed = 1; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const triad = (a, b) => { const z = norm(cross(a, b)), y = cross(z, a); return [a[0], y[0], z[0], a[1], y[1], z[1], a[2], y[2], z[2]]; };
function ransac(m, f, tol) {
  const P = m.map(q => ray(q.a[0], q.a[1], f)), Q = m.map(q => ray(q.b[0], q.b[1], f)); let best = [];
  if (m.length < 6) return best;
  for (let it = 0; it < 160; it++) {
    const i = rnd() * m.length | 0, j = rnd() * m.length | 0; if (i === j || dot(P[i], P[j]) > .9985) continue;
    if (Math.abs(Math.acos(clamp(dot(P[i], P[j]), -1, 1)) - Math.acos(clamp(dot(Q[i], Q[j]), -1, 1))) > tol) continue;
    const R = mul(triad(P[i], P[j]), T(triad(Q[i], Q[j]))), inl = [];
    for (let k = 0; k < m.length; k++) { const v = app(R, Q[k]); if ((v[0] - P[k][0]) ** 2 + (v[1] - P[k][1]) ** 2 + (v[2] - P[k][2]) ** 2 < tol * tol) inl.push(m[k]); }
    if (inl.length > best.length) best = inl;
  }
  return best;
}
// Tối ưu đồng thời hướng của mọi ảnh và một tiêu cự chung
function adjust(S, links, near, f, sig, iters) {
  const n = S.length, N = 3 * n + 1, w = S.map(s => s.w3 ||= [0, 0, 0]), f0 = f;
  for (let it = 0; it < iters; it++) {
    const A = new Float64Array(N * N), g = new Float64Array(N);
    const add = (i, j, v) => { A[i * N + j] += v; };
    for (const { i, j, m } of links) {
      const pw = Math.min(1, 25 / m.length) / (sig * sig);
      for (const q of m) {
        const la = Math.hypot(q.a[0], q.a[1], f), lb = Math.hypot(q.b[0], q.b[1], f), a = [q.a[0] / la, q.a[1] / la, -f / la], b = [q.b[0] / lb, q.b[1] / lb, -f / lb];
        const p = app(S[i].R, a), r = app(S[j].R, b), e = [p[0] - r[0], p[1] - r[1], p[2] - r[2]], E = Math.hypot(...e), W = pw * (E < sig ? 1 : sig / E);
        const df = (v, l) => { const k = -f / l, c = v[2] * k; return [-c * v[0], -c * v[1], k - c * v[2]]; };
        const fa = app(S[i].R, df(a, la)), fb = app(S[j].R, df(b, lb));
        const J = [[0, p[2], -p[1], 0, -r[2], r[1], fa[0] - fb[0]], [-p[2], 0, p[0], r[2], 0, -r[0], fa[1] - fb[1]], [p[1], -p[0], 0, -r[1], r[0], 0, fa[2] - fb[2]]];
        const id = [3 * i, 3 * i + 1, 3 * i + 2, 3 * j, 3 * j + 1, 3 * j + 2, N - 1];
        for (let k = 0; k < 3; k++) for (let x = 0; x < 7; x++) { g[id[x]] -= W * J[k][x] * e[k]; for (let y = 0; y < 7; y++) add(id[x], id[y], W * J[k][x] * J[k][y]); }
      }
    }
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { const p = 1 / (k < 2 ? .035 : .3) ** 2; add(3 * i + k, 3 * i + k, p); g[3 * i + k] -= p * w[i][k]; }
    for (const [i, j] of near) for (let k = 0; k < 3; k++) { const p = 1 / .025 ** 2, d = w[i][k] - w[j][k], a = 3 * i + k, b = 3 * j + k; add(a, a, p); add(b, b, p); add(a, b, -p); add(b, a, -p); g[a] -= p * d; g[b] += p * d; }
    { const p = 1 / .12 ** 2; add(N - 1, N - 1, p); g[N - 1] -= p * Math.log(f / f0); }
    const [x] = solveSPD(A, N, [g]); let mx = 0;
    for (let i = 0; i < n; i++) { const d = [x[3 * i], x[3 * i + 1], x[3 * i + 2]]; S[i].R = mul(exp(d), S[i].R); for (let k = 0; k < 3; k++) { w[i][k] += d[k]; mx = Math.max(mx, Math.abs(d[k])); } }
    f *= Math.exp(clamp(x[N - 1], -.1, .1)); if (mx < 1e-5) break;
  }
  return f;
}
function balance(S, near, f) { // bù chênh lệch sáng / màu giữa các ảnh
  const n = S.length, A = new Float64Array(n * n), b = [0, 1, 2].map(() => new Float64Array(n)); let tot = 0;
  for (const [i, j] of near) {
    const P = S[i], Q = S[j], t = P.tiny, u = Q.tiny, d = [0, 0, 0]; let c = 0;
    for (let y = 1; y < t.h - 1; y++) for (let x = 1; x < t.w - 1; x++) {
      const L = Math.max(t.w, t.h), p = proj(Q.R, f, app(P.R, ray((x + .5 - t.w / 2) / L, (t.h / 2 - .5 - y) / L, f))); if (!p) continue;
      const X = Math.round(p[0] * L + u.w / 2 - .5), Y = Math.round(u.h / 2 - .5 - p[1] * L); if (X < 1 || Y < 1 || X > u.w - 2 || Y > u.h - 2) continue;
      const k = (y * t.w + x) * 4, l = (Y * u.w + X) * 4; let ok = true;
      for (let e = 0; e < 3; e++) if (t.d[k + e] < 14 || u.d[l + e] < 14 || t.d[k + e] > 243 || u.d[l + e] > 243) ok = false;
      if (!ok) continue; c++; for (let e = 0; e < 3; e++) d[e] += clamp(Math.log(t.d[k + e] / u.d[l + e]), -.7, .7);
    }
    if (c < 12) continue; tot += c; A[i * n + i] += c; A[j * n + j] += c; A[i * n + j] -= c; A[j * n + i] -= c;
    for (let e = 0; e < 3; e++) { b[e][i] -= d[e]; b[e][j] += d[e]; }
  }
  for (let i = 0; i < n; i++) A[i * n + i] += tot / n * .06 + 1;
  const g = solveSPD(A, n, b); S.forEach((s, i) => s.gain = [0, 1, 2].map(e => Math.exp(clamp(g[e][i], -.6, .6))));
}

export async function align(S, f, onProgress = () => {}) {
  seed = 1; for (const s of S) { s.R = s.R0; s.w3 = [0, 0, 0]; s.cor = []; }
  const pairs = () => { const o = []; for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) if (dot(forward(S[i].R), forward(S[j].R)) > .2 && Math.max(overlap(S[i], S[j], f), overlap(S[j], S[i], f)) > .08) o.push([i, j]); return o; };
  const pass = async (P, lv, deg, r, tol, sig, N, from, to) => {
    const links = []; const search = Math.ceil(deg * D * f * SMALL / (1 << lv));
    for (let k = 0; k < P.length; k++) {
      const [i, j] = P[k], { m, used } = matchPair(S[i], S[j], f, lv, search, r, N), inl = ransac(m, f, tol);
      if (inl.length >= 7 && inl.length >= .3 * m.length && inl.length >= .12 * used) links.push({ i, j, m: inl });
      if (k % 3 === 0) { onProgress(from + (to - from) * k / P.length); await rest(); }
    }
    return links;
  };
  let near = pairs(); const start = f;
  { // dò thô tiêu cự nếu ống kính khác xa giả định
    const T0 = near.filter(([i, j]) => overlap(S[i], S[j], f) > .2).slice(0, 10); let best = -1, bf = f;
    for (const k of [1, .87, 1.15]) { f = start * k; const c = (await pass(T0, 1, 7, 5, .012, .006, 40, 0, .08)).reduce((a, l) => a + l.m.length, 0); if (c > best * 1.15) { best = c; bf = f; } }
    f = bf;
  }
  let links = await pass(near, 1, 7, 6, .02, .008, 45, .08, .5); if (links.length) f = adjust(S, links, near, f, .008, 15);
  near = pairs(); links = await pass(near, 0, 1.1, 6, .009, .003, 70, .5, .97); if (links.length) f = adjust(S, links, near, f, .003, 20);
  for (let round = 0; round < 2; round++) {
    const deg = S.map(() => 0); for (const l of links) { deg[l.i] += l.m.length; deg[l.j] += l.m.length; }
    const weak = near.filter(([i, j]) => (deg[i] < 25 || deg[j] < 25) && !links.some(l => l.i === i && l.j === j)); if (!weak.length || !links.length) break;
    const more = await pass(weak, 1, round ? 3.5 : 6, 7, .014, .006, 80, .97, .98); if (!more.length) break;
    f = adjust(S, [...links, ...more], near, f, .004, 10);
    const fine = await pass(weak, 0, 1.1, 7, .009, .003, 110, .98, .99); links = [...links, ...fine]; f = adjust(S, links, near, f, .003, 15);
  }
  const deg = S.map(() => 0); for (const l of links) { deg[l.i] += l.m.length; deg[l.j] += l.m.length; }
  balance(S, near, f); let e = 0, c = 0;
  for (const { i, j, m } of links) for (const q of m) { const p = app(S[i].R, ray(q.a[0], q.a[1], f)), r = app(S[j].R, ray(q.b[0], q.b[1], f)); e += Math.hypot(p[0] - r[0], p[1] - r[1], p[2] - r[2]) ** 2; c++; }
  return { f, deg, links: links.length, pairs: near.length, rms: c ? Math.sqrt(e / c) / D : null };
}

const FS_HEAD = `#version 300 es
precision highp float; in vec2 q; uniform vec4 tile; uniform float yaw; `;
const GEO = `uniform mat3 Rt; uniform float f; uniform vec2 hv;
vec3 cam(){ vec2 uv=tile.xy+vec2(q.x*.5+.5,.5-q.y*.5)*tile.zw; float th=(uv.x-.5)*6.2831853+yaw, ph=(.5-uv.y)*3.14159265;
  return Rt*vec3(sin(th)*cos(ph),cos(th)*cos(ph),sin(ph)); }
float weight(out vec2 t){ vec3 c=cam(); if(c.z>-.05) discard; vec2 p=c.xy*(-f/c.z), e=abs(p)/hv; if(max(e.x,e.y)>=.996) discard; t=vec2(.5+p.x/hv.x*.5,.5-p.y/hv.y*.5);
  vec2 g=1.-e; return max(min(g.x*hv.x,g.y*hv.y)/min(hv.x,hv.y),.004); } `;
export class Renderer {
  constructor() {
    const c = this.c = canvas(16, 16), gl = this.gl = c.getContext('webgl2', { alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true }); if (!gl) throw new Error('webgl2');
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('float');
    gl.getExtension('OES_texture_float_linear'); this.draw = quad(gl);
    this.pMax = program(gl, FS_HEAD + GEO + `out vec4 o; void main(){ vec2 t; o=vec4(weight(t)); }`);
    this.pAcc = program(gl, FS_HEAD + GEO + `uniform sampler2D img,mx; uniform vec3 gain; layout(location=0) out vec4 lo; layout(location=1) out vec4 hi;
      void main(){ vec2 t; float w=weight(t), m=texelFetch(mx,ivec2(gl_FragCoord.xy),0).r; vec3 c=texture(img,t).rgb*gain, l=textureLod(img,t,5.).rgb*gain; float a=w*w+1e-4, b=smoothstep(.86,1.,w/m)+1e-3; lo=vec4(l*a,a); hi=vec4((c-l)*b,b); }`);
    this.pOut = program(gl, FS_HEAD + `uniform sampler2D lo,hi,fill; out vec4 o; void main(){ ivec2 i=ivec2(gl_FragCoord.xy); vec4 a=texelFetch(lo,i,0), b=texelFetch(hi,i,0); vec2 uv=tile.xy+vec2(q.x*.5+.5,.5-q.y*.5)*tile.zw;
      if(a.a>0.) o=vec4(clamp(a.rgb/a.a+b.rgb/max(b.a,1e-6),0.,1.),1.); else o=vec4(texture(fill,uv).rgb,0.); }`);
    this.fill = gl.createTexture(); this.setFill(new Uint8Array([20, 40, 44, 255]), 1, 1);
  }
  setFill(d, w, h) { const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, this.fill); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, d); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); }
  size(w, h) {
    const gl = this.gl; if (this.c.width === w && this.c.height === h && this.fb) return;
    for (const t of this.tx || []) gl.deleteTexture(t); this.c.width = w; this.c.height = h;
    this.tx = [0, 1, 2].map(() => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, w, h); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); return t; });
    const mk = l => { const b = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, b); l.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0)); gl.drawBuffers(l.map((_, i) => gl.COLOR_ATTACHMENT0 + i)); if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('fbo'); return b; };
    this.fbM = mk([this.tx[0]]); this.fb = mk([this.tx[1], this.tx[2]]);
  }
  geo({ p, u }, s, tile, f, yaw) { const gl = this.gl; gl.useProgram(p); gl.uniform4fv(u.tile, tile); gl.uniform1f(u.yaw, yaw); if (s) { gl.uniformMatrix3fv(u.Rt, false, s.R); gl.uniform1f(u.f, f); gl.uniform2f(u.hv, s.hx, s.hy); } }
  hits(s, tile, f, yaw) { for (let j = 0; j <= 24; j++) for (let i = 0; i <= 24; i++) { const th = (tile[0] + i / 24 * tile[2] - .5) * 2 * Math.PI + yaw, ph = (.5 - tile[1] - j / 24 * tile[3]) * Math.PI, p = proj(s.R, f, [Math.sin(th) * Math.cos(ph), Math.cos(th) * Math.cos(ph), Math.sin(ph)]); if (p && Math.abs(p[0]) < s.hx * 1.15 && Math.abs(p[1]) < s.hy * 1.15) return true; } return false; }
  // vẽ một ô của ảnh equirect lên this.c
  async tile(S, f, yaw, tile, w, h, load, tick = () => {}) {
    const gl = this.gl; this.size(w, h); gl.viewport(0, 0, w, h); gl.enable(gl.BLEND); gl.clearColor(0, 0, 0, 0);
    const use = S.filter(s => this.hits(s, tile, f, yaw));
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbM); gl.clear(gl.COLOR_BUFFER_BIT); gl.blendEquation(gl.MAX); for (const s of use) { this.geo(this.pMax, s, tile, f, yaw); this.draw(); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); gl.clear(gl.COLOR_BUFFER_BIT); gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.ONE, gl.ONE);
    for (const s of use) {
      const img = await load(s), t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img); gl.generateMipmap(gl.TEXTURE_2D); img.close?.();
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.geo(this.pAcc, s, tile, f, yaw); const u = this.pAcc.u; gl.uniform1i(u.img, 0); gl.uniform1i(u.mx, 1); gl.uniform3fv(u.gain, s.gain);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.tx[0]); this.draw(); gl.activeTexture(gl.TEXTURE0); gl.deleteTexture(t); tick(1 / use.length);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.disable(gl.BLEND); this.geo(this.pOut, null, tile, f, yaw); const u = this.pOut.u;
    [[u.lo, this.tx[1]], [u.hi, this.tx[2]], [u.fill, this.fill]].forEach(([l, t], i) => { gl.uniform1i(l, i); gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); }); this.draw(); gl.activeTexture(gl.TEXTURE0);
  }
  free() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}
function pushPull(d, w, h) { // loang màu xung quanh vào chỗ chưa chụp
  const L = [{ w, h, d: Float32Array.from({ length: w * h * 4 }, (_, i) => { const a = d[(i >> 2) * 4 + 3] > 0 ? 1 : 0; return i % 4 === 3 ? a : d[i] * a; }) }];
  while (L.at(-1).w > 2) { const a = L.at(-1), W = a.w >> 1, H = Math.max(1, a.h >> 1), o = new Float32Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let e = 0; e < 4; e++) { let s = 0; for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) s += a.d[(Math.min(a.h - 1, y * 2 + j) * a.w + x * 2 + i) * 4 + e]; o[(y * W + x) * 4 + e] = s; }
    for (let i = 0; i < W * H; i++) { const k = o[i * 4 + 3]; if (k > 1) for (let e = 0; e < 4; e++) o[i * 4 + e] /= k; } L.push({ w: W, h: H, d: o }); }
  for (let l = L.length - 2; l >= 0; l--) { const a = L[l], b = L[l + 1];
    for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) { const i = (y * a.w + x) * 4, m = a.d[i + 3]; if (m >= 1) continue;
      const fx = (x + .5) / 2 - .5, fy = clamp((y + .5) / 2 - .5, 0, b.h - 1), x0 = Math.floor(fx), y0 = Math.floor(fy), u = fx - x0, v = fy - y0, y1 = Math.min(b.h - 1, y0 + 1), W = b.w, at = (X, Y, e) => b.d[(Y * W + (X + W) % W) * 4 + e];
      for (let e = 0; e < 4; e++) a.d[i + e] += (1 - m) * ((at(x0, y0, e) * (1 - u) + at(x0 + 1, y0, e) * u) * (1 - v) + (at(x0, y1, e) * (1 - u) + at(x0 + 1, y1, e) * u) * v); } }
  return Uint8Array.from(L[0].d, (v, i) => i % 4 === 3 ? 255 : v);
}
function fits(w) { try { const c = canvas(w, w / 2), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(w - 1, w / 2 - 1, 1, 1); const ok = g.getImageData(w - 1, w / 2 - 1, 1, 1).data[0] === 255; if (!ok) c.width = c.height = 0; return ok && c; } catch { return null; } }

export async function render(S, f, yaw, width, onProgress = () => {}) {
  const r = new Renderer();
  try {
    await r.tile(S, f, yaw, [0, 0, 1, 1], 256, 128, async s => s.small);
    const g = canvas(256, 128).getContext('2d'); const px = new Uint8Array(256 * 128 * 4), gl = r.gl; gl.readPixels(0, 0, 256, 128, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const d = new Uint8Array(px.length); for (let y = 0; y < 128; y++) d.set(px.subarray((127 - y) * 1024, (128 - y) * 1024), y * 1024);
    let cov = 0, tot = 0; for (let y = 0; y < 128; y++) { const c = Math.cos((.5 - (y + .5) / 128) * Math.PI); for (let x = 0; x < 256; x++) { tot += c; if (d[(y * 256 + x) * 4 + 3]) cov += c; } }
    if (cov / tot > .02) r.setFill(pushPull(d, 256, 128), 256, 128);
    let out; for (const w of [width, 5632, 4096, 2048]) if (w <= width && (out = fits(w))) { width = w; break; } if (!out) throw new Error('memory');
    const H = width / 2, ctx = out.getContext('2d'), nx = width > 4096 ? 2 : 1, ny = nx, tw = width / nx, th = H / ny; let done = 0; ctx.clearRect(0, 0, width, H);
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      await r.tile(S, f, yaw, [x / nx, y / ny, 1 / nx, 1 / ny], tw, th, s => s.blob ? createImageBitmap(s.blob) : s.small, k => { done += k; onProgress(Math.min(1, done / nx / ny)); });
      ctx.globalCompositeOperation = 'copy'; ctx.save(); ctx.beginPath(); ctx.rect(x * tw, y * th, tw, th); ctx.clip(); opaque(r); ctx.drawImage(r.c, x * tw, y * th); ctx.restore(); await rest();
    }
    return { canvas: out, coverage: cov / tot };
  } finally { r.free(); }
}
function opaque(r) { const gl = r.gl; gl.colorMask(false, false, false, true); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.colorMask(true, true, true, true); }

// Gắn thẻ GPano để Google Photos, Facebook... nhận ra ảnh 360
export async function tagJpeg(blob, w, h) {
  const x = `http://ns.adobe.com/xap/1.0/\0<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:GPano="http://ns.google.com/photos/1.0/panorama/" GPano:UsePanoramaViewer="True" GPano:ProjectionType="equirectangular" GPano:CroppedAreaImageWidthPixels="${w}" GPano:CroppedAreaImageHeightPixels="${h}" GPano:FullPanoWidthPixels="${w}" GPano:FullPanoHeightPixels="${h}" GPano:CroppedAreaLeftPixels="0" GPano:CroppedAreaTopPixels="0"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
  const b = new TextEncoder().encode(x), n = b.length + 2, v = new DataView(await blob.slice(0, 20).arrayBuffer());
  let at = 2; if (v.getUint16(2) === 0xffe0) at = 4 + v.getUint16(4);
  return new Blob([blob.slice(0, at), new Uint8Array([0xff, 0xe1, n >> 8, n & 255]), b, blob.slice(at)], { type: 'image/jpeg' });
}
