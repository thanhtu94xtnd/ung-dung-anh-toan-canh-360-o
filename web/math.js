// Hệ toạ độ thế giới: X đông, Y bắc, Z lên. Hệ camera: x phải, y lên, nhìn về -z.
// Ma trận 3x3 lưu theo hàng, R biến vector camera -> thế giới.
export const D = Math.PI / 180;
export const mul = (a, b) => {
  const r = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
    r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return r;
};
export const T = m => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
export const app = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
export const appT = (m, v) => [m[0] * v[0] + m[3] * v[1] + m[6] * v[2], m[1] * v[0] + m[4] * v[1] + m[7] * v[2], m[2] * v[0] + m[5] * v[1] + m[8] * v[2]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export function exp(w) { // vector quay -> ma trận
  const t = Math.hypot(w[0], w[1], w[2]);
  if (t < 1e-12) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const [x, y, z] = [w[0] / t, w[1] / t, w[2] / t], c = Math.cos(t), s = Math.sin(t), k = 1 - c;
  return [c + x * x * k, x * y * k - z * s, x * z * k + y * s, y * x * k + z * s, c + y * y * k, y * z * k - x * s, z * x * k - y * s, z * y * k + x * s, c + z * z * k];
}
export const angleBetween = (A, B) => { // góc quay giữa hai tư thế
  let t = 0; for (let i = 0; i < 9; i++) t += A[i] * B[i];
  return Math.acos(clamp((t - 1) / 2, -1, 1));
};
export function ortho(m) {
  const x = norm([m[0], m[3], m[6]]); let y = [m[1], m[4], m[7]];
  const d = dot(x, y); y = norm([y[0] - d * x[0], y[1] - d * x[1], y[2] - d * x[2]]);
  const z = cross(x, y);
  return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
}
export const blend = (A, B, t) => ortho(A.map((a, i) => a + (B[i] - a) * t));

// alpha/beta/gamma của trình duyệt (độ) + góc xoay màn hình -> R
export function fromDevice(al, be, ga, screenDeg = 0) {
  const cz = Math.cos(al * D), sz = Math.sin(al * D), cx = Math.cos(be * D), sx = Math.sin(be * D), cy = Math.cos(ga * D), sy = Math.sin(ga * D);
  const m = [cz * cy - sz * sx * sy, -cx * sz, cy * sz * sx + cz * sy, cy * sz + cz * sx * sy, cz * cx, sz * sy - cz * cy * sx, -cx * sy, sx, cx * cy];
  return screenDeg ? mul(m, exp([0, 0, -screenDeg * D])) : m;
}
export const dirOf = (yaw, pitch) => [Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch)];
export function lookAt(yaw, pitch) {
  const f = dirOf(yaw, pitch), r = [Math.cos(yaw), -Math.sin(yaw), 0], u = cross(r, f);
  return [r[0], u[0], -f[0], r[1], u[1], -f[1], r[2], u[2], -f[2]];
}
export const forward = R => [-R[2], -R[5], -R[8]];
export function yawOf(R) { // hướng ngang của camera; khi chĩa thẳng lên/xuống thì dùng cạnh trên máy
  const f = forward(R);
  if (Math.hypot(f[0], f[1]) > 0.3) return Math.atan2(f[0], f[1]);
  const s = f[2] > 0 ? -1 : 1; return Math.atan2(s * R[1], s * R[4]);
}
// Giải hệ đối xứng xác định dương (Cholesky), nhiều vế phải
export function solveSPD(A, n, rhs) {
  const L = Float64Array.from(A);
  for (let j = 0; j < n; j++) {
    let d = L[j * n + j]; for (let k = 0; k < j; k++) d -= L[j * n + k] ** 2;
    d = Math.sqrt(Math.max(d, 1e-12)); L[j * n + j] = d;
    for (let i = j + 1; i < n; i++) { let s = L[i * n + j]; for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k]; L[i * n + j] = s / d; }
  }
  return rhs.map(b => {
    const x = Float64Array.from(b);
    for (let i = 0; i < n; i++) { for (let k = 0; k < i; k++) x[i] -= L[i * n + k] * x[k]; x[i] /= L[i * n + i]; }
    for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k < n; k++) x[i] -= L[k * n + i] * x[k]; x[i] /= L[i * n + i]; }
    return x;
  });
}
// Tiêu cự chuẩn hoá theo cạnh dài của khung hình <-> góc nhìn cạnh dài (độ)
export const fovToF = deg => 0.5 / Math.tan(deg * D / 2);
export const fToFov = f => 2 * Math.atan(0.5 / f) / D;

// Lưới điểm ngắm phủ kín mặt cầu; hx, hy: nửa khung hình / cạnh dài
export function planTargets(f, hx, hy) {
  const hf = 2 * Math.atan(hx / f), vf = 2 * Math.atan(hy / f);
  const k = Math.ceil(Math.PI / 2 / (vf * 0.76)), step = Math.PI / 2 / k, out = [];
  const ring = (p, ov) => {
    // bề ngang phủ được ở mép gần đường chân trời của hàng
    const e = Math.max(0, Math.abs(p) - step / 2), half = Math.atan(hx / f / (Math.cos(p) + Math.abs(Math.sin(p)) * Math.tan(Math.abs(p) - e)));
    const n = Math.max(3, Math.ceil(2 * Math.PI / (2 * half * ov)));
    for (let i = 0; i < n; i++) out.push({ yaw: 2 * Math.PI * i / n, pitch: p });
  };
  ring(0, 0.7);
  for (let i = 1; i < k; i++) { ring(i * step, 0.78); ring(-i * step, 0.78); }
  out.push({ yaw: 0, pitch: Math.PI / 2, pole: true }, { yaw: 0, pitch: -Math.PI / 2, pole: true });
  return { targets: out, hf, vf, step };
}
