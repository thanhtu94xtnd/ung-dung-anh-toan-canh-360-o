import * as M from './math.js';
import { bakeScene, PanoView, program } from './scene.js';
import { makeShot, align, render, tagJpeg } from './stitch.js';

const $ = id => document.getElementById(id), sleep = ms => new Promise(r => setTimeout(r, ms));
const show = id => { for (const s of ['home', 'cap', 'work', 'view']) $(s).hidden = s !== id; };
let toastT; const toast = (t, ms = 4500) => { $('toast').textContent = t; $('toast').hidden = false; clearTimeout(toastT); toastT = setTimeout(() => $('toast').hidden = true, ms); };
const note = t => { $('note').textContent = t; $('note').hidden = !t; };
const mem = { get(k, d) { try { return localStorage.getItem('p360:' + k) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('p360:' + k, v); } catch {} } };
const inClaude = !!window.claude?.use, use = n => inClaude ? window.claude.use(n).catch(() => null) : Promise.resolve(null);
let perms = null, downloads = null; use('permissions').then(p => perms = p); use('downloads').then(d => downloads = d);

// ---------- Cảm biến hướng ----------
const sensor = {
  R: null, speed: 0, t: 0, on: false,
  ev(e) {
    if (e.alpha == null || e.beta == null) return;
    const a = screen.orientation?.angle ?? window.orientation ?? 0, R = M.fromDevice(e.alpha, e.beta, e.gamma, a), t = performance.now();
    if (sensor.R) { const dt = Math.max(4, t - sensor.t) / 1000; sensor.speed += (M.angleBetween(sensor.R, R) / dt - sensor.speed) * Math.min(1, dt * 12); }
    sensor.R = R; sensor.t = t;
  },
  async start() {
    const P = window.DeviceOrientationEvent?.requestPermission; if (P) await P.call(DeviceOrientationEvent).catch(() => {}); // kết quả thật quyết định bằng việc có sự kiện hay không
    if (!sensor.on) { addEventListener('deviceorientation', sensor.ev); sensor.on = true; } sensor.R = null;
    for (let i = 0; i < 20 && !sensor.R; i++) await sleep(100); if (!sensor.R) { sensor.stop(); throw new Error('motion'); }
  },
  stop() { removeEventListener('deviceorientation', sensor.ev); sensor.on = false; },
};

// ---------- Nguồn hình: camera thật hoặc cảnh mẫu ----------
class Live {
  async open() {
    const id = $('lens').value, v = $('vid');
    const want = { width: { ideal: 1920 }, height: { ideal: 1440 }, ...(id ? { deviceId: { exact: id } } : { facingMode: { ideal: 'environment' } }) };
    try { this.s = await navigator.mediaDevices.getUserMedia({ video: want, audio: false }); }
    catch (e) { if (e.name !== 'OverconstrainedError') throw e; $('lens').value = ''; this.s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }); }
    v.srcObject = this.s; await v.play(); for (let i = 0; i < 40 && !v.videoWidth; i++) await sleep(50);
    this.track = this.s.getVideoTracks()[0]; this.el = v; const c = this.track.getCapabilities?.() || {};
    this.canLock = !!(c.exposureMode?.includes('manual') || c.whiteBalanceMode?.includes('manual')); this.caps = c; listLenses();
  }
  get w() { return this.el.videoWidth; } get h() { return this.el.videoHeight; }
  read() { return sensor.R; } get speed() { return sensor.speed; }
  async lock(on) {
    const a = {}, c = this.caps, s = this.track.getSettings(), m = on ? 'manual' : 'continuous';
    if (c.whiteBalanceMode?.includes(m)) { a.whiteBalanceMode = m; if (on && s.colorTemperature) a.colorTemperature = s.colorTemperature; }
    if (c.exposureMode?.includes(m)) { a.exposureMode = m; if (on && s.exposureTime) a.exposureTime = s.exposureTime; if (on && s.iso) a.iso = s.iso; }
    await this.track.applyConstraints({ advanced: [a] });
  }
  close() { this.s?.getTracks().forEach(t => t.stop()); $('vid').srcObject = null; sensor.stop(); }
}
class Sim { // camera ảo: cảm biến có sai số, góc nhìn thật khác giả định để thử phần ghép
  constructor(env) { this.env = env; this.yaw = .5; this.pitch = .04; this.auto = true; this.speed = 0; this.n = 0; }
  async open() { const c = this.el = document.createElement('canvas'); c.width = 720; c.height = 960; this.v = new PanoView(c); this.v.source(this.env); this.f = M.fovToF(62); this.tick(0); }
  get w() { return 720; } get h() { return 960; }
  tick(dt, target) {
    const y = this.yaw, p = this.pitch;
    if (this.auto && target && dt) { const k = 1 - Math.exp(-dt * 9), d = Math.atan2(Math.sin(target.yaw - y), Math.cos(target.yaw - y)); if (Math.abs(target.pitch) < 1.5) this.yaw += d * k; this.pitch += (target.pitch - p) * k; }
    if (dt) this.speed = Math.hypot((this.yaw - y) * Math.cos(p), this.pitch - p) / dt; this.n += dt;
    this.R = M.lookAt(this.yaw, this.pitch); this.v.render(this.R, this.f, { gain: 1 + .08 * Math.sin(this.yaw * 2) });
    const e = M.D; this.S = M.mul(M.exp([Math.sin(this.n * .7) * e, Math.cos(this.n * .5) * e, this.n * .06 * e]), this.R);
  }
  read() { return this.S; } close() { this.v.free(); }
}
async function listLenses() {
  try {
    const l = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput' && !/front|trước|user/i.test(d.label)), s = $('lens'), cur = s.value; if (!l.length || !l[0].deviceId) return;
    s.length = 1; l.forEach((d, i) => s.add(new Option(d.label || 'Camera ' + (i + 1), d.deviceId))); s.value = cur; if (s.selectedIndex < 0) s.value = '';
  } catch {}
}

// ---------- Khung ngắm: mặt cầu các ảnh đã chụp + hình trực tiếp ----------
class Finder {
  constructor(c) {
    this.c = c; const gl = this.gl = c.getContext('webgl2', { antialias: true }); if (!gl) throw new Error('webgl2');
    const head = `#version 300 es\nprecision highp float; uniform mat3 V; uniform vec2 s; `;
    this.t = program(gl, `#version 300 es\nprecision highp float; in vec2 q; out vec4 o; uniform sampler2D i; uniform float a; void main(){ vec2 e=smoothstep(1.,.95,abs(q)); o=vec4(texture(i,vec2(q.x*.5+.5,.5-q.y*.5)).rgb,a>1.?1.:a*e.x*e.y); }`,
      head + `in vec2 p; out vec2 q; uniform vec2 hv; uniform float f; void main(){ q=p; vec3 v=V*vec3(p*hv,-f); gl_Position=vec4(v.xy*s,0.,-v.z); }`);
    this.l = program(gl, `#version 300 es\nprecision highp float; out vec4 o; uniform vec4 k; void main(){ o=k; }`, head + `in vec3 p; void main(){ vec3 v=V*p; gl_Position=vec4(v.xy*s,0.,-v.z); }`);
    this.qb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.qb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const L = [], seg = (a, b) => L.push(...a, ...b), S = 72;
    for (let i = 0; i < S; i++) seg(M.dirOf(i / S * 6.283185, 0), M.dirOf((i + 1) / S * 6.283185, 0)); this.h0 = L.length / 3;
    for (let p = -75; p <= 75; p += 15) if (p) for (let i = 0; i < S; i++) seg(M.dirOf(i / S * 6.283185, p * M.D), M.dirOf((i + 1) / S * 6.283185, p * M.D));
    for (let y = 0; y < 360; y += 15) for (let p = -75; p < 75; p += 5) seg(M.dirOf(y * M.D, p * M.D), M.dirOf(y * M.D, (p + 5) * M.D));
    this.n = L.length / 3; this.lb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.lb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(L), gl.STATIC_DRAW); this.live = this.tex();
  }
  tex(img) { const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); if (img) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img); return t; }
  draw(R, fv, src, f, shots) { // fv: tiêu cự màn hình (px css)
    const { gl, c } = this, W = c.clientWidth, H = c.clientHeight, s = [2 * fv / W, 2 * fv / H]; gl.viewport(0, 0, c.width, c.height); gl.clearColor(.03, .16, .18, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.enableVertexAttribArray(0);
    gl.useProgram(this.l.p); gl.uniformMatrix3fv(this.l.u.V, false, R); gl.uniform2fv(this.l.u.s, s); gl.bindBuffer(gl.ARRAY_BUFFER, this.lb); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.uniform4f(this.l.u.k, 1, 1, 1, .1); gl.drawArrays(gl.LINES, this.h0, this.n - this.h0); gl.uniform4f(this.l.u.k, 1, .89, .72, .55); gl.drawArrays(gl.LINES, 0, this.h0);
    gl.useProgram(this.t.p); gl.uniform2fv(this.t.u.s, s); gl.uniform1f(this.t.u.f, f); gl.bindBuffer(gl.ARRAY_BUFFER, this.qb); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    for (const q of shots) { gl.bindTexture(gl.TEXTURE_2D, q.tex); gl.uniformMatrix3fv(this.t.u.V, false, M.mul(M.T(q.R), R)); gl.uniform2f(this.t.u.hv, q.hx, q.hy); gl.uniform1f(this.t.u.a, .9); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    const L = Math.max(src.w, src.h); gl.bindTexture(gl.TEXTURE_2D, this.live); try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src.el); } catch {}
    gl.uniformMatrix3fv(this.t.u.V, false, [1, 0, 0, 0, 1, 0, 0, 0, 1]); gl.uniform2f(this.t.u.hv, src.w / L / 2, src.h / L / 2); gl.uniform1f(this.t.u.a, 2); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

// ---------- Phiên chụp ----------
let finder, ses = null, wake = null;
const fit = c => { const d = Math.min(devicePixelRatio || 1, 2), w = Math.round(c.clientWidth * d), h = Math.round(c.clientHeight * d); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } return d; };
async function begin(src) {
  await src.open(); if (!src.w) throw new Error('video'); finder ||= new Finder($('gl'));
  const L = Math.max(src.w, src.h), f = M.fovToF(src instanceof Sim ? 65 : +$('fov').value), P = M.planTargets(f, src.w / L / 2, src.h / L / 2);
  ses = { src, f, T: P.targets, left: new Set(P.targets), shots: [], anchor: null, hold: 0, busy: false, Rv: null, cur: null, last: performance.now(), flash: 0 };
  $('ae').hidden = !src.canLock; $('ae').setAttribute('aria-pressed', false); show('cap'); count(); try { wake = await navigator.wakeLock?.request('screen'); } catch {} requestAnimationFrame(loop);
}
function endSession() { if (!ses) return; const s = ses; ses = null; s.src.close(); for (const q of s.shots) finder.gl.deleteTexture(q.tex); wake?.release?.(); wake = null; try { screen.orientation?.unlock?.(); if (document.fullscreenElement) document.exitFullscreen(); } catch {} }
function count() { const n = ses.shots.length, t = ses.T.length; $('count').textContent = `${n}/${t}`; $('prog').style.width = 100 * n / t + '%'; $('undo').disabled = !n; $('done').disabled = n < 2; $('done').textContent = ses.left.size && n >= 2 ? 'Ghép luôn' : 'Ghép ảnh'; }
function pick(R) { // chấm kế tiếp: ưu tiên vòng ngang, rồi hàng đang chụp dở
  const fw = M.forward(R), eq = [...ses.left].some(t => t.pitch === 0), row = ses.shots.at(-1)?.target.pitch ?? 0; let best = null, bc = 1e9;
  for (const t of ses.left) { const a = Math.acos(M.clamp(M.dot(fw, t.dir), -1, 1)), c = a + (eq && t.pitch !== 0 ? 1.2 : 0) + (t.pitch !== row ? .9 : 0) - (t === ses.cur ? .12 : 0); if (c < bc) { bc = c; best = t; } }
  let near = null, na = .045; for (const t of ses.left) { const a = Math.acos(M.clamp(M.dot(fw, t.dir), -1, 1)); if (a < na) { na = a; near = t; } }
  return near || best;
}
const place = a => { for (const t of ses.T) t.dir = M.dirOf(t.yaw + a, t.pitch); };
function loop(now) {
  if (!ses) return; const s = ses, dt = Math.min(.1, (now - s.last) / 1000); s.last = now;
  if (s.src.tick) s.src.tick(dt, s.cur && { yaw: s.cur.yaw + (s.anchor ?? 0), pitch: s.cur.pitch });
  const R = s.src.read(); if (!R || !s.src.w) return requestAnimationFrame(loop);
  s.Rv = s.Rv ? M.blend(s.Rv, R, 1 - Math.exp(-dt * 22)) : R;
  if (s.anchor == null) { place(M.yawOf(R)); s.cur = s.T[0]; } else s.cur = pick(R);
  const t = s.cur, fw = M.forward(R), err = t ? Math.acos(M.clamp(M.dot(fw, t.dir), -1, 1)) : 9, roll = Math.asin(M.clamp(R[6], -1, 1)), steep = Math.abs(fw[2]) > .85, rollOk = steep || Math.abs(roll) < 11 * M.D;
  const on = t && err < 2.4 * M.D, still = s.src.speed < 7 * M.D; if (on && rollOk && still && !s.busy) s.hold += dt; else s.hold = Math.max(0, s.hold - dt * 3);
  const need = s.src instanceof Sim ? .1 : .4; if (s.hold >= need) { s.hold = 0; shoot(t, R); }
  let tip; if (!t) tip = 'Đã đủ ảnh. Bấm Ghép ảnh.'; else if (!on) tip = s.anchor == null ? (fw[2] > 0 ? 'Hạ máy ngang tầm mắt' : 'Nâng máy ngang tầm mắt') : t.pole ? (t.pitch > 0 ? 'Ngước thẳng lên trên' : 'Chĩa thẳng xuống chân') : 'Đưa vòng tròn vào chấm cam'; else if (!rollOk) tip = 'Giữ máy cho thẳng, đừng nghiêng'; else tip = still ? 'Giữ yên…' : 'Chậm lại một chút';
  if ($('tip').textContent !== tip) $('tip').textContent = tip;
  paint(s, s.hold / need, roll, steep); requestAnimationFrame(loop);
}
function paint(s, hold, roll, steep) {
  const g = $('gl'), o = $('ov'); fit(g); const d = fit(o), W = o.clientWidth, H = o.clientHeight, L = Math.max(s.src.w, s.src.h), hx = s.src.w / L / 2, hy = s.src.h / L / 2;
  const fv = Math.min(W * .39 / hx, H * .27 / hy) * s.f; finder.draw(s.Rv, fv, s.src, s.f, s.shots); // cùng một phép chiếu cho mọi lớp
  const x = o.getContext('2d'); x.setTransform(d, 0, 0, d, 0, 0); x.clearRect(0, 0, W, H); const cx = W / 2, cy = H / 2, k = fv / s.f, bw = hx * k, bh = hy * k;
  s.flash = Math.max(0, s.flash - .07); if (s.flash) { x.fillStyle = `rgba(255,255,255,${s.flash * .8})`; x.fillRect(cx - bw, cy - bh, bw * 2, bh * 2); }
  x.lineWidth = 2; x.strokeStyle = '#ffffffd9'; x.strokeRect(cx - bw, cy - bh, bw * 2, bh * 2); const pr = v => { const c = M.appT(s.Rv, v); return [cx - c[0] / c[2] * fv, cy + c[1] / c[2] * fv, c]; };
  if (s.anchor != null) for (const t of s.left) { if (t === s.cur) continue; const [a, b, c] = pr(t.dir); if (c[2] > -.1) continue; x.beginPath(); x.arc(a, b, 8, 0, 7); x.fillStyle = '#ffffffd0'; x.fill(); x.lineWidth = 2; x.strokeStyle = '#0b151788'; x.stroke(); }
  x.lineWidth = 5; x.strokeStyle = '#0b151766'; x.beginPath(); x.arc(cx, cy, 30, 0, 7); x.stroke(); x.lineWidth = 3; x.strokeStyle = '#fff'; x.stroke();
  if (!steep && Math.abs(roll) > 5 * M.D) { x.save(); x.translate(cx, cy); x.rotate(roll); x.strokeStyle = '#ffe2b8'; x.beginPath(); x.moveTo(-84, 0); x.lineTo(-42, 0); x.moveTo(42, 0); x.lineTo(84, 0); x.stroke(); x.restore(); }
  if (s.cur) {
    const [a, b, c] = pr(s.cur.dir), vis = c[2] < -.1 && Math.abs(a - cx) < W / 2 - 24 && Math.abs(b - cy) < H / 2 - 90; x.fillStyle = '#ff7a58';
    if (vis) { x.beginPath(); x.arc(a, b, 17 + 2 * Math.sin(performance.now() / 160), 0, 7); x.fill(); x.lineWidth = 3; x.strokeStyle = '#fff'; x.stroke(); }
    if (!vis || Math.hypot(a - cx, b - cy) > 60) { const q = Math.atan2(-c[1], c[0]); x.save(); x.translate(cx, cy); x.rotate(q); x.translate(54, 0); x.beginPath(); x.moveTo(16, 0); x.lineTo(-6, -13); x.lineTo(-1, 0); x.lineTo(-6, 13); x.closePath(); x.fill(); x.lineWidth = 2; x.strokeStyle = '#fff'; x.stroke(); x.restore(); }
  }
  if (hold > 0) { x.lineWidth = 7; x.strokeStyle = '#ff7a58'; x.beginPath(); x.arc(cx, cy, 30, -Math.PI / 2, -Math.PI / 2 + Math.min(1, hold) * 2 * Math.PI); x.stroke(); }
}
async function shoot(t, R) {
  const s = ses; s.busy = true;
  try {
    const c = s.cv ||= document.createElement('canvas'); c.width = s.src.w; c.height = s.src.h; c.getContext('2d').drawImage(s.src.el, 0, 0); s.flash = 1; navigator.vibrate?.(30); if (window.NativeHost?.ios) NativeHost.tap();
    if (s.anchor == null) { s.anchor = M.yawOf(R); place(s.anchor); }
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .93)); if (ses !== s) return;
    const q = makeShot(c, blob, R); q.target = t; q.tex = finder.tex(q.small); s.shots.push(q); s.left.delete(t); count(); if (!s.left.size && s.src instanceof Sim) setTimeout(() => ses === s && finish(), 700);
  } finally { s.busy = false; }
}
async function finish() {
  const s = ses; if (!s || s.shots.length < 2) return; const shots = s.shots, sim = s.src instanceof Sim; ses = null; s.src.close(); show('work');
  const step = (t, p) => { $('wtext').textContent = t; $('wprog').style.width = 100 * p + '%'; }; step('Đang so khớp các ảnh', 0); await sleep(60);
  try {
    const a = await align(shots, s.f, p => step('Đang so khớp các ảnh', p * .5)), yaw = M.yawOf(shots[0].R); let out; const W = sim ? 4096 : +$('size').value;
    for (const w of [W, 4096, 2048]) { if (w > W) continue; try { out = await render(shots, a.f, yaw, w, p => step('Đang trộn thành ảnh cầu', .5 + p * .46)); break; } catch (e) { console.warn(e); if (e.message === 'webgl2' || e.message === 'float' || w === 2048) throw e; } }
    if (!sim && a.links >= shots.length) { $('fov').value = M.fToFov(a.f); fovText(); mem.set('fov:' + $('lens').value, $('fov').value); }
    step('Đang lưu', .98); const c = out.canvas, w = c.width, h = c.height, raw = await new Promise(r => c.toBlob(r, 'image/jpeg', .92)); if (!raw) throw new Error('memory');
    const tc = document.createElement('canvas'); tc.width = 480; tc.height = 240; const tg = tc.getContext('2d'); tg.imageSmoothingQuality = 'high'; tg.drawImage(c, 0, 0, 480, 240); c.width = c.height = 0;
    const it = { date: Date.now(), blob: await tagJpeg(raw, w, h), thumb: await new Promise(r => tc.toBlob(r, 'image/jpeg', .85)), w, h, cov: out.coverage, sim };
    try { it.id = await store.put(it); } catch { toast('Bộ nhớ trình duyệt không lưu được ảnh. Hãy bấm Lưu ảnh ngay.'); }
    if (a.links < shots.length * .6) toast('Một số ảnh ít chi tiết nên được ghép theo cảm biến, chỗ nối có thể lệch.'); else if (out.coverage < .985) toast(`Đã phủ ${Math.floor(out.coverage * 100)}%. Phần chưa chụp được loang màu xung quanh.`);
    window.__last = { ...a, coverage: out.coverage }; list(); await openView(it);
  } catch (e) { console.error(e); show('home'); note(e.message === 'webgl2' || e.message === 'float' ? 'Trình duyệt này không hỗ trợ ghép ảnh bằng GPU (WebGL2). Hãy thử Chrome hoặc Safari bản mới.' : 'Ghép không thành công vì máy hết bộ nhớ. Đóng bớt ứng dụng, chọn 4096 × 2048 rồi chụp lại.'); }
  finally { for (const q of shots) finder.gl.deleteTexture(q.tex); wake?.release?.(); wake = null; try { if (document.fullscreenElement) await document.exitFullscreen(); } catch {} }
}

// ---------- Kho ảnh trong máy ----------
const store = {
  db() { return this.p ||= new Promise((ok, no) => { const r = indexedDB.open('pano360', 1); r.onupgradeneeded = () => r.result.createObjectStore('p', { keyPath: 'id', autoIncrement: true }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); },
  async run(m, f) { const d = await this.db(); return new Promise((ok, no) => { const t = d.transaction('p', m), r = f(t.objectStore('p')); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); }); },
  put(x) { return this.run('readwrite', s => s.add(x)); }, all() { return this.run('readonly', s => s.getAll()); }, del(id) { return this.run('readwrite', s => s.delete(id)); },
};
let urls = [];
async function list() {
  let a = []; try { a = (await store.all()).reverse(); } catch {} urls.forEach(URL.revokeObjectURL); urls = []; $('none').hidden = !!a.length;
  $('list').replaceChildren(...a.map(p => { const b = document.createElement('button'), i = new Image(), u = URL.createObjectURL(p.thumb); urls.push(u); i.src = u; i.alt = ''; b.append(i, new Date(p.date).toLocaleString('vi-VN', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) + (p.sim ? ' (cảnh mẫu)' : '')); b.onclick = () => openView(p); return b; }));
}

// ---------- Xem ảnh 360 ----------
let pv, vw = null;
async function openView(it) {
  pv ||= new PanoView($('pano')); const max = Math.min(pv.max, 8192), img = await createImageBitmap(it.blob, it.w > max ? { resizeWidth: max, resizeHeight: max / 2 } : {});
  pv.source(img); img.close(); vw = { it, yaw: 0, pitch: 0, fov: 85, st: 0, planet: false, gyro: false, vy: .12, idle: true, last: performance.now() };
  for (const b of ['vg', 'vp']) $(b).setAttribute('aria-pressed', false); ask(false); $('vinfo').textContent = `${it.w} × ${it.h}`; $('vd').hidden = inClaude && !downloads && !window.NativeHost; use('downloads').then(d => { if (d) $('vd').hidden = false; }); show('view'); requestAnimationFrame(look);
}
const still = matchMedia('(prefers-reduced-motion:reduce)');
function look(now) {
  if (!vw) return; const v = vw, dt = Math.min(.1, (now - v.last) / 1000); v.last = now; if (v.idle && !v.gyro && !still.matches) v.yaw += v.vy * dt;
  v.st += ((v.planet ? 1 : 0) - v.st) * (1 - Math.exp(-dt * 7)); if (Math.abs(v.st - v.planet) < .002) v.st = +v.planet; fit($('pano'));
  let R; if (v.gyro && sensor.R && !v.planet) { v.g0 ??= M.yawOf(sensor.R) - v.yaw; R = M.mul(M.exp([0, 0, v.g0]), sensor.R); v.Rs = v.Rs ? M.blend(v.Rs, R, 1 - Math.exp(-dt * 25)) : R; R = v.Rs; } else R = M.lookAt(v.yaw, v.pitch * (1 - v.st) - Math.PI / 2 * v.st);
  const f = M.fovToF(v.fov) * (1 - v.st) + v.st * .19 * 85 / v.fov; pv.render(R, f, { st: v.st }); requestAnimationFrame(look);
}
{ const c = $('pano'), P = new Map(); let pd = 0;
  c.onpointerdown = e => { c.setPointerCapture(e.pointerId); P.set(e.pointerId, [e.clientX, e.clientY]); if (vw) vw.idle = false; pd = 0; };
  c.onpointermove = e => { const o = P.get(e.pointerId); if (!o || !vw) return; const n = [e.clientX, e.clientY]; P.set(e.pointerId, n);
    if (P.size === 1) { const k = 1 / (M.fovToF(vw.fov) * Math.max(c.clientWidth, c.clientHeight)), dx = (n[0] - o[0]) * k; if (vw.planet) vw.yaw += dx * 1.5; else { vw.yaw -= dx; vw.pitch = M.clamp(vw.pitch + (n[1] - o[1]) * k, -1.57, 1.57); if (vw.gyro) vw.g0 += dx; } }
    else if (P.size === 2) { const [a, b] = [...P.values()], q = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pd) vw.fov = M.clamp(vw.fov * pd / q, 25, 120); pd = q; } };
  c.onpointerup = c.onpointercancel = e => { P.delete(e.pointerId); pd = 0; };
  c.onwheel = e => { e.preventDefault(); vw.fov = M.clamp(vw.fov * Math.exp(e.deltaY * .001), 25, 120); };
  c.onkeydown = e => { const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]; if (k && vw) { e.preventDefault(); vw.idle = false; vw.yaw += k[0] * .1; vw.pitch = M.clamp(vw.pitch + k[1] * .1, -1.57, 1.57); } }; }
function closeView() { if (vw?.gyro) sensor.stop(); vw = null; show('home'); }
let askT; const ask = on => { clearTimeout(askT); $('vr').classList.toggle('ask', on); $('vr').querySelector('span').textContent = on ? 'Xoá hẳn?' : ''; if (on) askT = setTimeout(() => ask(false), 3500); };
$('vx').onclick = closeView;
$('vp').onclick = () => { vw.planet = !vw.planet; $('vp').setAttribute('aria-pressed', vw.planet); };
$('vg').onclick = async () => { const v = vw; if (v.gyro) { v.gyro = false; sensor.stop(); } else try { await sensor.start(); if (vw !== v) return sensor.stop(); v.gyro = true; v.idle = false; v.g0 = v.Rs = undefined; } catch { toast('Không đọc được cảm biến xoay ở đây.'); } $('vg').setAttribute('aria-pressed', v.gyro); };
$('vr').onclick = async () => { if (!$('vr').classList.contains('ask')) return ask(true); ask(false); try { if (vw.it.id != null) await store.del(vw.it.id); } catch {} closeView(); list(); };
$('vd').onclick = async () => {
  const { blob, date } = vw.it, d = new Date(date), z = n => String(n).padStart(2, '0'), name = `toan-canh-360-${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}.jpg`; $('vd').disabled = true;
  try {
    if (window.NativeHost) { const b = new Uint8Array(await blob.arrayBuffer()), N = 3 * 262144; await NativeHost.begin(name); for (let i = 0; i < b.length; i += N) { let s = ''; for (let j = i; j < Math.min(i + N, b.length); j += 8192) s += String.fromCharCode(...b.subarray(j, Math.min(j + 8192, i + N))); await NativeHost.chunk(btoa(s)); } toast(await NativeHost.end() ? (NativeHost.ios ? 'Đã lưu vào ứng dụng Ảnh.' : 'Đã lưu vào Thư viện ảnh, thư mục Pictures/ToanCanh360.') : NativeHost.ios ? 'Không lưu được. Hãy cho phép thêm ảnh trong Cài đặt của iPhone rồi thử lại.' : 'Không lưu được. Kiểm tra bộ nhớ máy.'); }
    else if (downloads) { await downloads.save({ filename: name, data: blob }); toast('Đã lưu ảnh.'); }
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
  } catch (e) { if (e?.code !== 'declined') toast('Ở đây không lưu được ảnh. Hãy mở trang bằng Chrome hoặc Safari.'); }
  $('vd').disabled = false;
};

// ---------- Nút bấm ----------
const APP_MSG = 'Ở đây trang không được dùng camera và cảm biến. Hãy mở liên kết này bằng Chrome (Android) hoặc Safari (iPhone), không mở trong ứng dụng Claude.';
$('start').onclick = async () => {
  note(''); $('start').disabled = true; let src;
  try {
    if (perms) { const st = await Promise.all(['camera', 'motion'].map(k => Promise.resolve(perms.state?.(k)).catch(() => null))); if (st.includes('unavailable')) throw new Error('app'); if (st.some(x => x !== 'granted')) { note('Hãy cho phép camera và chuyển động. Trang sẽ tải lại, sau đó bấm Bắt đầu chụp lần nữa.'); await perms.request(['camera', 'motion']); note(''); } }
    await sensor.start(); src = new Live(); if (!navigator.mediaDevices?.getUserMedia) throw new Error('camera');
    if (/Android/.test(navigator.userAgent) && !window.NativeHost) try { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); await screen.orientation.lock('portrait'); } catch {}
    await begin(src);
  } catch (e) {
    console.warn(e); src?.close(); sensor.stop(); try { if (document.fullscreenElement) document.exitFullscreen(); } catch {}
    note(e.message === 'motion' && !/Android|iPhone|iPad/.test(navigator.userAgent) ? 'Máy này không có cảm biến xoay. Hãy mở trang trên điện thoại, hoặc bấm Xem chụp thử.' : inClaude ? APP_MSG : e.message === 'motion' ? 'Chưa đọc được cảm biến xoay. Hãy cho phép quyền Chuyển động rồi thử lại.' : e.name === 'NotAllowedError' ? 'Camera đang bị chặn. Hãy cho phép quyền Camera rồi thử lại.' : 'Không mở được camera. Đóng ứng dụng khác đang dùng camera rồi thử lại.');
  }
  $('start').disabled = false;
};
$('demo').onclick = async () => { note(''); try { await begin(new Sim(env())); toast('Máy ảo tự chụp. Kéo màn hình nếu muốn tự ngắm.', 3500); } catch (e) { console.error(e); note('Trình duyệt này không hỗ trợ WebGL2. Hãy thử Chrome hoặc Safari bản mới.'); } };
{ let p = null; const o = $('ov'); o.onpointerdown = e => { o.setPointerCapture(e.pointerId); p = [e.clientX, e.clientY]; }; o.onpointermove = e => { const s = ses?.src; if (!p || !(s instanceof Sim)) return; s.auto = false; const k = .0032; s.yaw -= (e.clientX - p[0]) * k; s.pitch = M.clamp(s.pitch + (e.clientY - p[1]) * k, -1.5707, 1.5707); p = [e.clientX, e.clientY]; }; o.onpointerup = o.onpointercancel = () => p = null; }
$('quit').onclick = () => { if (ses?.shots.length > 1 && !$('quit').dataset.y) { $('quit').dataset.y = 1; toast('Bấm lần nữa để bỏ lượt chụp này.', 3000); setTimeout(() => delete $('quit').dataset.y, 3000); return; } delete $('quit').dataset.y; endSession(); show('home'); };
$('undo').onclick = () => { const s = ses, q = s?.shots.pop(); if (!q) return; finder.gl.deleteTexture(q.tex); s.left.add(q.target); if (s.src instanceof Sim) s.src.auto = false; if (!s.shots.length) { s.anchor = null; s.left = new Set(s.T); } count(); };
$('done').onclick = finish;
$('ae').onclick = async () => { const on = $('ae').getAttribute('aria-pressed') !== 'true'; try { await ses.src.lock(on); $('ae').setAttribute('aria-pressed', on); toast(on ? 'Đã khoá độ sáng.' : 'Độ sáng tự động.', 1800); } catch { toast('Camera này không khoá sáng được.'); } };
const fovText = () => $('fovo').textContent = Math.round($('fov').value) + '°', loadFov = () => { $('fov').value = mem.get('fov:' + $('lens').value, /ultra|siêu rộng/i.test($('lens').selectedOptions[0]?.text) ? 105 : 65); fovText(); };
$('fov').oninput = () => { fovText(); mem.set('fov:' + $('lens').value, $('fov').value); }; $('lens').onchange = loadFov; $('size').onchange = () => mem.set('size', $('size').value); $('size').value = mem.get('size', '4096'); loadFov();
document.addEventListener('visibilitychange', () => { if (!document.hidden && ses?.src instanceof Live && ses.src.track.readyState === 'ended') { const n = ses.shots.length; if (n >= 2) finish(); else { endSession(); show('home'); note('Camera đã bị ngắt. Hãy chụp lại.'); } } });

// ---------- Hình mở đầu ----------
let baked; const env = () => baked ||= bakeScene(4096); list();
setTimeout(() => {
  let hv; try { hv = new PanoView($('planet')); hv.source(env()); } catch (e) { console.warn(e); return; }
  let a = 2.4, last = 0; const t = now => { requestAnimationFrame(t); if ($('home').hidden || now - last < 30) return; if (!still.matches || !last) a += Math.min(.05, (now - last) / 1000) * .06; last = now; const c = $('planet'); fit(c); const W = c.clientWidth, H = c.clientHeight, L = Math.max(W, H), wide = W >= 860, S = wide ? Math.min(W / 2, H) : Math.min(W, (H - $('home').querySelector('.lead').offsetHeight - 28) * 1.02);
    const cx = wide ? W * .74 : W / 2, cy = wide ? H / 2 : S / 2 + 4; hv.render(M.lookAt(a, -Math.PI / 2), S * .215 / L, { st: 1, off: [(W / 2 - cx) / L, (cy - H / 2) / L], bg: [7 / 255, 89 / 255, 95 / 255, S * .68 / L] }); }; requestAnimationFrame(t);
}, 30);
