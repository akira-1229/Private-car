// Interior of the Insight (EX BLACK STYLE), modelled from photos of the owner's car:
// - seats: grey suede centre panels with light stitch lines, black leather side bolsters, shoulders
//   and headrests; front headrests on two chrome posts, map pocket on the front seat backs; rear
//   bench with leather centre (armrest) panel, black belts and red buckle buttons
// - dashboard: suede wing across the passenger side (stitched, flowing down into the console),
//   centre vents over the navigation screen, climate panel with two dials, side vents
// - leather steering wheel with the H emblem and spoke switches, TFT meter under a brow
// - floating centre console with the push-button shift, leather armrest and rear vents
// - door trims (front and rear): leather top, suede band with stitching, armrest with window
//   switches, chrome inner handle, door pocket
// - POWER switch right of the steering wheel (silver ring, gloss black face, "POWER" + power mark)
// Coordinates: +X = front, +Y = up, +Z = right side (driver side, right-hand drive), metres.
import * as THREE from 'three';
import { mergeVertices } from '../vendor/utils/BufferGeometryUtils.js';
import { hEmblem } from './emblem.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp;

// ---------------------------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------------------------
/**
 * Rounded box (w along x, h along y, d along z) with corner radius r. `crown` bulges one face
 * outwards in the middle like an upholstered pad: crown = [axis 0|1|2, sign ±1, height].
 */
export function roundBox(w, h, d, r, { seg = 3, mid = 4, crown = null } = {}) {
  const half = [w / 2, h / 2, d / 2];
  // small parts (buttons, stitches, levers) do not need the fine subdivision of the pads
  if (Math.max(w, h, d) < 0.06 && !crown) { seg = Math.min(seg, 2); mid = Math.min(mid, 1); }
  r = Math.max(0.0005, Math.min(r, ...half.map((v) => v - 0.0002)));
  const N = seg * 2 + mid;
  const g = new THREE.BoxGeometry(1, 1, 1, N, N, N);
  const P = g.attributes.position;
  const remap = (u, k) => {
    const i = Math.round((u + 0.5) * N), hf = half[k], inner = hf - r;
    if (i <= seg) return -hf + r * (i / seg);
    if (i >= N - seg) return hf - r * ((N - i) / seg);
    return -inner + (2 * inner * (i - seg)) / mid;
  };
  const v = [0, 0, 0], c = [0, 0, 0];
  for (let i = 0; i < P.count; i++) {
    v[0] = remap(P.getX(i), 0); v[1] = remap(P.getY(i), 1); v[2] = remap(P.getZ(i), 2);
    for (let k = 0; k < 3; k++) c[k] = clamp(v[k], -(half[k] - r), half[k] - r);
    const dx = v[0] - c[0], dy = v[1] - c[1], dz = v[2] - c[2];
    const L = Math.hypot(dx, dy, dz);
    if (L > 1e-9) for (let k = 0; k < 3; k++) v[k] = c[k] + ([dx, dy, dz][k] / L) * r;
    if (crown) {
      const [ax, sg, ch] = crown;
      let f = Math.max(0, (v[ax] * sg + half[ax]) / (2 * half[ax]));
      for (let k = 0; k < 3; k++) if (k !== ax) f *= Math.max(0, 1 - (v[k] / half[k]) ** 2);
      v[ax] += sg * ch * f;
    }
    P.setXYZ(i, v[0], v[1], v[2]);
  }
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  const m = mergeVertices(g, 1e-6);
  m.computeVertexNormals();
  return m;
}

/** extrusion of a closed (x, y) profile along z from z0 to z1; deform(x, y, z) -> [x, y] */
function prism(profile, z0, z1, { steps = 1, deform = null, caps = true } = {}) {
  const M = profile.length, pos = [], idx = [];
  for (let s = 0; s <= steps; s++) {
    const z = z0 + ((z1 - z0) * s) / steps;
    for (const [x, y] of profile) {
      const [px, py] = deform ? deform(x, y, z) : [x, y];
      pos.push(px, py, z);
    }
  }
  for (let s = 0; s < steps; s++) {
    for (let j = 0; j < M; j++) {
      const a = s * M + j, b = s * M + ((j + 1) % M), c2 = a + M, d = b + M;
      idx.push(a, b, c2, b, d, c2);
    }
  }
  if (caps) {
    // fan caps (profiles are star-shaped around their centroid)
    for (const [s, flip] of [[0, true], [steps, false]]) {
      const base = pos.length / 3;
      let cx = 0, cy = 0;
      for (let j = 0; j < M; j++) { cx += pos[(s * M + j) * 3]; cy += pos[(s * M + j) * 3 + 1]; }
      pos.push(cx / M, cy / M, pos[s * M * 3 + 2]);
      for (let j = 0; j < M; j++) {
        const a = s * M + j, b = s * M + ((j + 1) % M);
        idx.push(...(flip ? [base, b, a] : [base, a, b]));
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  // flat-ish shading on the hard edges: split by angle via non-indexed normals is costly; smooth is fine
  g.computeVertexNormals();
  return g;
}

/** flat strap (seat belt) through points; `face` = approximate normal of the strap face */
function strap(points, width, face, thick = 0.0025) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  const n = Math.max(8, points.length * 8);
  const pts = curve.getSpacedPoints(n);
  const pos = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const p = pts[i];
    const t = pts[Math.min(n, i + 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize();
    const s = new THREE.Vector3().crossVectors(t, face).normalize().multiplyScalar(width / 2);
    const o = face.clone().normalize().multiplyScalar(thick / 2);
    for (const [a, b] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) pos.push(p.x + s.x * a + o.x * b, p.y + s.y * a + o.y * b, p.z + s.z * a + o.z * b);
  }
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 4; k++) {
      const a = i * 4 + k, b = i * 4 + ((k + 1) % 4), c = a + 4, d = b + 4;
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const tubeGeo = (points, r, radial = 8, closed = false) => new THREE.TubeGeometry(
  new THREE.CatmullRomCurve3(points, closed, 'centripetal'), Math.max(12, points.length * 6), r, radial, closed);

// ---------------------------------------------------------------------------------------------
// Canvas textures
// ---------------------------------------------------------------------------------------------
function canvas(w, h, draw) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
// deterministic noise so the textures look the same on every load
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function speckle(c, x, y, w, h, n, colors, size, seed) {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    c.fillStyle = colors[(r() * colors.length) | 0];
    c.fillRect(x + r() * w, y + r() * h, size * (0.5 + r()), size * (0.5 + r()));
  }
}

/** door trim: leather top, stitched suede band, black lower part (u = rear -> front, v = y 0.36 -> 1.02) */
function doorTrimTexture() {
  return canvas(1024, 512, (c, W, H) => {
    const Y = (y) => (1 - (y - 0.36) / 0.66) * H;
    c.fillStyle = '#141518';
    c.fillRect(0, 0, W, H);
    speckle(c, 0, 0, W, H, 6000, ['#17181b', '#121316', '#16171a'], 1.6, 7);
    // suede band: top edge rises slightly towards the front, lower edge just under the armrest
    const top = (u) => 0.79 + 0.025 * u;
    c.beginPath();
    c.moveTo(0, Y(top(0)));
    for (let i = 1; i <= 20; i++) c.lineTo((W * i) / 20, Y(top(i / 20)));
    c.lineTo(W, Y(0.62));
    c.lineTo(0, Y(0.6));
    c.closePath();
    c.fillStyle = '#4d4744';
    c.fill();
    c.save();
    c.clip();
    speckle(c, 0, 0, W, H, 14000, ['#504a47', '#4a4441', '#4e4845', '#47423f'], 1.5, 11);
    c.restore();
    // stitch line along the top of the suede, and the seam/step above it
    c.strokeStyle = 'rgba(0,0,0,0.65)';
    c.lineWidth = 5;
    c.beginPath();
    for (let i = 0; i <= 20; i++) c.lineTo((W * i) / 20, Y(top(i / 20)) - 2);
    c.stroke();
    c.strokeStyle = '#a19d98';
    c.lineWidth = 2;
    c.setLineDash([9, 6]);
    c.beginPath();
    for (let i = 0; i <= 20; i++) c.lineTo((W * i) / 20, Y(top(i / 20)) + 7);
    c.stroke();
    c.setLineDash([]);
    // soft highlight on the sculpted shoulder above the suede
    const g = c.createLinearGradient(0, Y(0.9), 0, Y(0.83));
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(255,255,255,0.05)');
    c.fillStyle = g;
    c.fillRect(0, Y(0.9), W, Y(0.83) - Y(0.9));
    // lower edge of the suede
    c.strokeStyle = 'rgba(0,0,0,0.6)';
    c.lineWidth = 4;
    c.beginPath(); c.moveTo(0, Y(0.6)); c.lineTo(W, Y(0.62)); c.stroke();
  });
}

/** POWER switch face: gloss black, "POWER" over the power mark */
function powerFaceTexture(glow = false) {
  return canvas(256, 256, (c, W) => {
    if (glow) { c.fillStyle = '#000'; c.fillRect(0, 0, W, W); } else {
      const g = c.createRadialGradient(W * 0.38, W * 0.32, 4, W / 2, W / 2, W / 2);
      g.addColorStop(0, '#2a2d31');
      g.addColorStop(0.45, '#0b0c0e');
      g.addColorStop(1, '#030304');
      c.fillStyle = g;
      c.fillRect(0, 0, W, W);
      // knurled inner edge
      c.strokeStyle = '#3a3c40';
      c.lineWidth = 6;
      c.setLineDash([2, 3]);
      c.beginPath(); c.arc(W / 2, W / 2, W / 2 - 6, 0, Math.PI * 2); c.stroke();
      c.setLineDash([]);
    }
    if (glow) {
      c.strokeStyle = '#ffffff';
      c.lineWidth = 9;
      c.beginPath(); c.arc(W / 2, W / 2, W / 2 - 9, 0, Math.PI * 2); c.stroke();
    }
    c.fillStyle = c.strokeStyle = glow ? '#ffffff' : '#d9dbde';
    c.font = '700 50px Arial, Helvetica, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('POWER', W / 2, W * 0.4);
    c.lineWidth = 7;
    c.lineCap = 'round';
    c.beginPath(); c.arc(W / 2, W * 0.66, 27, -Math.PI / 2 + 0.75, -Math.PI / 2 - 0.75 + Math.PI * 2); c.stroke();
    c.beginPath(); c.moveTo(W / 2, W * 0.66 - 35); c.lineTo(W / 2, W * 0.66 - 4); c.stroke();
  });
}

/** shift panel: P / R / N / D buttons on gloss black (u = rear -> front) */
function shiftTexture() {
  return canvas(256, 384, (c, W, H) => {
    c.fillStyle = '#070809';
    c.fillRect(0, 0, W, H);
    const btn = (x, y, w, h, label, r = 14) => {
      c.fillStyle = '#16181b';
      c.beginPath(); c.roundRect(x, y, w, h, r); c.fill();
      c.strokeStyle = '#8d9298'; c.lineWidth = 3; c.stroke();
      c.fillStyle = '#e9ebee';
      c.font = '700 44px Arial, sans-serif';
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(label, x + w / 2, y + h / 2 + 2);
    };
    // front of the car is the top of the texture
    btn(78, 24, 100, 76, 'P');
    btn(70, 118, 116, 64, 'R', 30);
    btn(48, 200, 72, 70, 'N');
    btn(136, 200, 72, 70, 'D');
    c.fillStyle = '#9aa0a6';
    c.font = '600 22px Arial, sans-serif';
    c.textAlign = 'center';
    c.fillText('ECON', 70, 320); c.fillText('EV', 186, 320);
    c.strokeStyle = '#4a4e53'; c.lineWidth = 2;
    c.beginPath(); c.roundRect(28, 296, 84, 50, 10); c.stroke();
    c.beginPath(); c.roundRect(144, 296, 84, 50, 10); c.stroke();
  });
}

/** navigation screen (drawn again with the current time when the power comes on) */
function drawNav(c, W, H, now = new Date()) {
  c.fillStyle = '#0d1a14';
  c.fillRect(0, 0, W, H);
  // map: blocks, a river, roads and the route
  c.fillStyle = '#16261d';
  const r = rng(5);
  for (let i = 0; i < 70; i++) c.fillRect(r() * W, 60 + r() * H, 20 + r() * 70, 14 + r() * 50);
  c.strokeStyle = '#25506e'; c.lineWidth = 26;
  c.beginPath(); c.moveTo(0, H * 0.82); c.bezierCurveTo(W * 0.3, H * 0.62, W * 0.5, H * 0.98, W, H * 0.7); c.stroke();
  c.strokeStyle = '#c9c5b5'; c.lineWidth = 9;
  for (const [x0, y0, x1, y1] of [[0, 230, W, 300], [180, 60, 260, H], [0, 470, W, 420], [560, 60, 700, H], [W, 140, 300, 560]]) {
    c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
  }
  c.strokeStyle = '#8f8b7e'; c.lineWidth = 4;
  for (let i = 0; i < 14; i++) { c.beginPath(); c.moveTo(r() * W, 60 + r() * H); c.lineTo(r() * W, 60 + r() * H); c.stroke(); }
  c.strokeStyle = '#3d8dff'; c.lineWidth = 14; c.lineCap = 'round';
  c.beginPath(); c.moveTo(232, H); c.lineTo(214, 262); c.lineTo(560, 290); c.lineTo(640, 60); c.stroke();
  // own car mark
  c.fillStyle = '#ff5b36';
  c.beginPath(); c.moveTo(224, 420); c.lineTo(244, 470); c.lineTo(224, 458); c.lineTo(204, 470); c.closePath(); c.fill();
  // top bar: clock and status
  c.fillStyle = 'rgba(8,12,16,0.92)';
  c.fillRect(0, 0, W, 60);
  c.fillStyle = '#ffffff';
  c.font = '600 38px Arial, sans-serif';
  c.textBaseline = 'middle';
  c.textAlign = 'right';
  c.fillText(`${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`, W - 24, 31);
  c.textAlign = 'left';
  c.font = '600 28px Arial, sans-serif';
  c.fillStyle = '#9fd1ff';
  c.fillText('NAVI', 24, 31);
  c.fillStyle = '#cfd6dd';
  c.fillText('FM 80.0', 130, 31);
  // side keys
  c.fillStyle = 'rgba(10,14,18,0.88)';
  c.fillRect(W - 120, 60, 120, H - 60);
  c.fillStyle = '#d9e2ea';
  c.font = '600 24px Arial, sans-serif';
  c.textAlign = 'center';
  ['MENU', 'AUDIO', 'TEL', 'INFO'].forEach((s, i) => {
    c.strokeStyle = '#3a4652'; c.lineWidth = 2;
    c.strokeRect(W - 110, 80 + i * 128, 100, 108);
    c.fillText(s, W - 60, 134 + i * 128);
  });
}

/** TFT meter: power gauge, speed, READY, battery / fuel */
function drawMeter(c, W, H) {
  c.fillStyle = '#05080c';
  c.fillRect(0, 0, W, H);
  const arc = (cx, cy, r, a0, a1, col, w) => { c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.arc(cx, cy, r, a0, a1); c.stroke(); };
  // left: power / charge gauge
  arc(200, 190, 130, Math.PI * 0.8, Math.PI * 2.2, '#1d2a38', 22);
  arc(200, 190, 130, Math.PI * 1.3, Math.PI * 1.5, '#3ea0ff', 22);
  c.fillStyle = '#cfe6ff'; c.font = '600 30px Arial, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText('POWER', 200, 190); c.font = '500 22px Arial, sans-serif'; c.fillText('CHRG', 120, 290);
  // centre: speed
  c.fillStyle = '#ffffff'; c.font = '700 150px Arial, sans-serif';
  c.fillText('0', W / 2, 160);
  c.font = '500 30px Arial, sans-serif'; c.fillStyle = '#b8c4cf';
  c.fillText('km/h', W / 2, 250);
  c.fillStyle = '#39d98a'; c.font = '700 40px Arial, sans-serif';
  c.fillText('READY', W / 2, 40);
  // right: battery and fuel bars
  c.textAlign = 'left'; c.font = '500 24px Arial, sans-serif'; c.fillStyle = '#b8c4cf';
  c.fillText('HV', 760, 90); c.fillText('FUEL', 760, 200);
  for (let i = 0; i < 8; i++) {
    c.fillStyle = i < 6 ? '#3ea0ff' : '#1d2a38'; c.fillRect(840 + i * 20, 72, 14, 36);
    c.fillStyle = i < 5 ? '#e8edf2' : '#1d2a38'; c.fillRect(840 + i * 20, 182, 14, 36);
  }
  c.fillStyle = '#8fa0ae'; c.font = '500 24px Arial, sans-serif';
  c.fillText('ODO 012345 km', 760, 280);
  c.textAlign = 'center';
  c.fillText('P', W / 2, 290);
}

function drawClimate(c, W, H) {
  c.fillStyle = '#04070a';
  c.fillRect(0, 0, W, H);
  c.fillStyle = '#e8f3ff';
  c.font = '600 54px Arial, sans-serif';
  c.textBaseline = 'middle';
  c.textAlign = 'left'; c.fillText('22.0', 16, H / 2);
  c.textAlign = 'right'; c.fillText('22.0', W - 16, H / 2);
  c.textAlign = 'center'; c.font = '600 34px Arial, sans-serif'; c.fillStyle = '#7fc4ff';
  c.fillText('AUTO', W / 2, H / 2);
}

function liveTexture(w, h, draw) {
  const t = canvas(w, h, draw);
  t.userData.redraw = (...a) => { const cv = t.image; draw(cv.getContext('2d'), cv.width, cv.height, ...a); t.needsUpdate = true; };
  return t;
}

// ---------------------------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------------------------
export function interiorMaterials(envMap = null) {
  const std = (o) => new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, ...o });
  return {
    leather: std({ color: 0x141518, roughness: 0.5, metalness: 0.05 }),
    suede: std({ color: 0x4b4643, roughness: 1, metalness: 0 }),
    suedeDark: std({ color: 0x3a3634, roughness: 1, metalness: 0 }),
    stitch: std({ color: 0x9a9792, roughness: 0.9 }),
    plastic: std({ color: 0x111215, roughness: 0.72, metalness: 0.05 }),
    softTop: std({ color: 0x17181b, roughness: 0.8, metalness: 0.02 }),
    piano: new THREE.MeshPhysicalMaterial({ color: 0x050607, roughness: 0.12, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.05, side: THREE.DoubleSide }),
    silver: new THREE.MeshStandardMaterial({ color: 0xc9ced4, metalness: 1, roughness: 0.22, envMap, envMapIntensity: 1.4 }),
    satinSilver: new THREE.MeshStandardMaterial({ color: 0x9da3aa, metalness: 0.9, roughness: 0.35 }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xf0f2f5, metalness: 1, roughness: 0.08, envMap, envMapIntensity: 1.6 }),
    vent: std({ color: 0x070708, roughness: 0.9 }),
    belt: std({ color: 0x0f1012, roughness: 0.85 }),
    red: new THREE.MeshStandardMaterial({ color: 0xd8121e, roughness: 0.35, emissive: 0x3a0005, emissiveIntensity: 0.4 }),
    carpet: std({ color: 0x161719, roughness: 1 }),
    mat: std({ color: 0x0f1012, roughness: 1 }),
    trim: std({ map: doorTrimTexture(), roughness: 0.8, metalness: 0.02 }),
    shift: new THREE.MeshPhysicalMaterial({ map: shiftTexture(), roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.08 }),
  };
}

// ---------------------------------------------------------------------------------------------
// Seats
// ---------------------------------------------------------------------------------------------
/** light stitch line across a pad: along z at height y, from z0 to z1 (local coords) */
function stitchZ(g, mat, x, y, z0, z1) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.0028, 0.0022, Math.abs(z1 - z0)), mat);
  m.position.set(x, y, (z0 + z1) / 2);
  g.add(m);
  return m;
}

/** front seat; origin on the floor under the middle of the seat, +x forward, side = +1 right / -1 left */
function frontSeat(M, side) {
  const g = new THREE.Group();
  const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz); g.add(m); return m;
  };
  const inb = -side; // towards the centre of the car
  // frame / rails with the side cover and adjust levers on the outboard side
  add(roundBox(0.46, 0.09, 0.44, 0.015), M.plastic, -0.01, 0.405, 0);
  add(roundBox(0.34, 0.075, 0.02, 0.008), M.plastic, 0.0, 0.445, side * 0.235);
  add(roundBox(0.09, 0.016, 0.014, 0.006), M.plastic, 0.07, 0.445, side * 0.248, 0, 0, 0.15);
  add(roundBox(0.03, 0.05, 0.014, 0.006), M.plastic, -0.07, 0.455, side * 0.248);
  // cushion: two suede pads (one seam across), leather side bolsters and front roll
  add(roundBox(0.27, 0.065, 0.27, 0.025, { crown: [1, 1, 0.012] }), M.suede, -0.075, 0.485, 0);
  add(roundBox(0.13, 0.062, 0.27, 0.022, { crown: [1, 1, 0.01] }), M.suede, 0.135, 0.483, 0);
  stitchZ(g, M.stitch, 0.065, 0.515, -0.12, 0.12);
  stitchZ(g, M.stitch, 0.075, 0.515, -0.12, 0.12);
  for (const s of [1, -1]) {
    add(roundBox(0.46, 0.1, 0.11, 0.04, { crown: [1, 1, 0.01] }), M.leather, -0.005, 0.5, s * 0.188, s * -0.2, 0, 0);
  }
  add(roundBox(0.055, 0.08, 0.46, 0.028), M.leather, 0.215, 0.47, 0);
  // seat belt buckle (red release button) on the inboard side
  add(roundBox(0.022, 0.07, 0.03, 0.008), M.plastic, -0.2, 0.555, inb * 0.255, 0, 0, 0.35);
  add(roundBox(0.018, 0.012, 0.016, 0.004), M.red, -0.212, 0.594, inb * 0.255, 0, 0, 0.35);
  // backrest, tilted back about its foot
  const bk = new THREE.Group();
  bk.position.set(-0.235, 0.5, 0);
  bk.rotation.z = 0.24;
  g.add(bk);
  const addB = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz); bk.add(m); return m;
  };
  addB(roundBox(0.075, 0.64, 0.48, 0.03), M.leather, -0.035, 0.32, 0); // shell
  // suede insert: four pads with stitch lines between them
  const pads = [[0.03, 0.15], [0.155, 0.255], [0.26, 0.36], [0.365, 0.47]];
  for (const [y0, y1] of pads) addB(roundBox(0.045, y1 - y0, 0.27, 0.018, { crown: [0, 1, 0.012] }), M.suede, 0.018, (y0 + y1) / 2, 0);
  for (const y of [0.152, 0.257, 0.362]) stitchZ(bk, M.stitch, 0.046, y, -0.125, 0.125);
  // leather bolsters wrapping forwards
  for (const s of [1, -1]) addB(roundBox(0.1, 0.5, 0.1, 0.04, { crown: [0, 1, 0.01] }), M.leather, 0.03, 0.27, s * 0.19, 0, s * 0.28, 0);
  addB(roundBox(0.09, 0.16, 0.46, 0.05, { crown: [0, 1, 0.01] }), M.leather, 0.0, 0.555, 0); // shoulders
  // map pocket on the back
  addB(roundBox(0.016, 0.24, 0.36, 0.008), M.leather, -0.078, 0.18, 0);
  addB(new THREE.BoxGeometry(0.004, 0.003, 0.32), M.stitch, -0.087, 0.3, 0);
  addB(new THREE.BoxGeometry(0.004, 0.006, 0.34), M.plastic, -0.086, 0.296, 0);
  // headrest on two chrome posts
  addB(roundBox(0.12, 0.17, 0.26, 0.055, { crown: [0, 1, 0.008] }), M.leather, 0.0, 0.765, 0);
  addB(new THREE.BoxGeometry(0.003, 0.002, 0.18), M.stitch, 0.062, 0.79, 0);
  for (const z of [0.07, -0.07]) {
    addB(new THREE.CylinderGeometry(0.0055, 0.0055, 0.12, 10), M.chrome, -0.005, 0.66, z);
    addB(new THREE.CylinderGeometry(0.011, 0.011, 0.012, 12), M.plastic, -0.005, 0.605, z);
  }
  return g;
}

/** rear bench; origin on the floor under its middle */
function rearBench(M) {
  const g = new THREE.Group();
  const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0, parent = g) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz); parent.add(m); return m;
  };
  add(roundBox(0.48, 0.1, 1.3, 0.03), M.plastic, 0, 0.41, 0);
  // cushion: suede for all three places, the outer two with three lines across the front half
  for (const s of [1, -1]) {
    add(roundBox(0.25, 0.075, 0.42, 0.028, { crown: [1, 1, 0.012] }), M.suede, -0.09, 0.49, s * 0.37);
    add(roundBox(0.075, 0.072, 0.42, 0.022, { crown: [1, 1, 0.006] }), M.suede, 0.075, 0.488, s * 0.37);
    add(roundBox(0.085, 0.07, 0.42, 0.024, { crown: [1, 1, 0.008] }), M.suede, 0.16, 0.486, s * 0.37);
    for (const x of [0.036, 0.114, 0.2]) stitchZ(g, M.stitch, x, 0.523, s * 0.37 - 0.18, s * 0.37 + 0.18);
    add(roundBox(0.44, 0.09, 0.07, 0.03), M.leather, 0.0, 0.5, s * 0.615, s * -0.15, 0, 0); // outer bolster
    add(roundBox(0.44, 0.07, 0.025, 0.01), M.leather, 0.0, 0.488, s * 0.152); // divider
  }
  add(roundBox(0.42, 0.07, 0.27, 0.026, { crown: [1, 1, 0.01] }), M.suede, -0.005, 0.485, 0);
  add(roundBox(0.09, 0.08, 1.3, 0.03), M.leather, -0.215, 0.5, 0); // leather band at the back of the cushion
  add(roundBox(0.05, 0.08, 1.3, 0.026), M.leather, 0.225, 0.47, 0); // front roll
  // backrest
  const bk = new THREE.Group();
  bk.position.set(-0.25, 0.505, 0);
  bk.rotation.z = 0.3;
  g.add(bk);
  add(roundBox(0.06, 0.56, 1.3, 0.025), M.leather, -0.04, 0.28, 0, 0, 0, 0, bk);
  for (const s of [1, -1]) {
    for (const [y0, y1] of [[0.04, 0.2], [0.205, 0.33], [0.335, 0.47]]) {
      add(roundBox(0.045, y1 - y0, 0.38, 0.018, { crown: [0, 1, 0.012] }), M.suede, 0.012, (y0 + y1) / 2, s * 0.37, 0, 0, 0, bk);
    }
    for (const y of [0.202, 0.332]) stitchZ(bk, M.stitch, 0.04, y, s * 0.37 - 0.17, s * 0.37 + 0.17);
    add(roundBox(0.08, 0.5, 0.1, 0.035, { crown: [0, 1, 0.01] }), M.leather, 0.02, 0.26, s * 0.6, 0, s * 0.25, 0, bk); // wings
    // fixed leather headrests on the outer places
    add(roundBox(0.1, 0.13, 0.26, 0.05, { crown: [0, 1, 0.008] }), M.leather, -0.005, 0.6, s * 0.37, 0, 0, 0, bk);
  }
  // centre: leather fold-down armrest panel
  add(roundBox(0.065, 0.42, 0.27, 0.03, { crown: [0, 1, 0.008] }), M.leather, 0.012, 0.25, 0, 0, 0, 0, bk);
  add(new THREE.BoxGeometry(0.003, 0.003, 0.2), M.stitch, 0.05, 0.44, 0, 0, 0, 0, bk);
  add(roundBox(0.08, 0.1, 1.28, 0.04), M.leather, 0.0, 0.52, 0, 0, 0, 0, bk); // top roll
  // belts: from the shelf behind the outer headrest diagonally down to the buckle side of the place
  bk.updateMatrix();
  const toCar = (x, y, z) => V(x, y, z).applyMatrix4(bk.matrix);
  for (const s of [1, -1]) {
    const pts = [toCar(-0.06, 0.62, s * 0.56), toCar(0.06, 0.5, s * 0.5), toCar(0.052, 0.3, s * 0.38), toCar(0.05, 0.08, s * 0.24), toCar(0.06, -0.02, s * 0.2)];
    const face = V(Math.cos(0.3), Math.sin(0.3), 0);
    g.add(new THREE.Mesh(strap(pts, 0.046, face), M.belt));
    // lap part along the cushion to the outer anchor
    g.add(new THREE.Mesh(strap([V(-0.24, 0.54, s * 0.2), V(-0.2, 0.545, s * 0.4), V(-0.22, 0.53, s * 0.6)], 0.046, V(0.3, 1, 0)), M.belt));
    // buckle receiver with the red button between the places
    add(roundBox(0.03, 0.06, 0.022, 0.008), M.plastic, -0.215, 0.555, s * 0.17, 0, 0, 0.3);
    add(roundBox(0.022, 0.012, 0.016, 0.004), M.red, -0.226, 0.587, s * 0.17, 0, 0, 0.3);
    add(roundBox(0.03, 0.05, 0.022, 0.008), M.plastic, -0.215, 0.55, s * 0.12, 0, 0, 0.3);
  }
  return g;
}

// ---------------------------------------------------------------------------------------------
// Air vents: dark recess with horizontal slats, facing -x (towards the cabin) by default
// ---------------------------------------------------------------------------------------------
function vent(M, w, h, { slats = 4, bezel = M.piano, ring = null } = {}) {
  const g = new THREE.Group();
  if (ring) { const r = new THREE.Mesh(roundBox(0.012, h + 0.012, w + 0.012, 0.004), ring); r.position.x = 0.004; g.add(r); }
  g.add(new THREE.Mesh(roundBox(0.014, h + 0.006, w + 0.006, 0.003), bezel));
  const hole = new THREE.Mesh(new THREE.BoxGeometry(0.004, h, w), M.vent);
  hole.position.x = -0.0055;
  g.add(hole);
  for (let i = 0; i < slats; i++) {
    const s = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.0022, w * 0.97), M.plastic);
    s.position.set(-0.007, -h / 2 + (h * (i + 0.5)) / slats, 0);
    s.rotation.z = -0.25;
    g.add(s);
  }
  return g;
}

// ---------------------------------------------------------------------------------------------
// Cabin (seats, dashboard, steering wheel, console, floor) + the POWER switch and screens
// ---------------------------------------------------------------------------------------------
/**
 * Returns { cabin, screens, power }:
 *  cabin   — static group (bake it)
 *  screens — [{ mesh, max }] meshes that light up with the power (emissive), not baked
 *  power   — { switchGroup, cap, axis, depth, hit, refresh() }
 */
export function buildCabin(M, { envMap = null } = {}) {
  const cabin = new THREE.Group();
  const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0, parent = cabin) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz); parent.add(m); return m;
  };

  // ---------------- floor ----------------
  add(new THREE.BoxGeometry(2.25, 0.04, 1.46), M.carpet, -0.45, 0.33, 0);
  for (const s of [1, -1]) {
    add(roundBox(0.46, 0.012, 0.44, 0.03), M.mat, 0.36, 0.356, s * 0.39); // front mats
    add(roundBox(0.36, 0.012, 0.5, 0.03), M.mat, -0.67, 0.356, s * 0.38); // rear mats
  }
  // tunnel and footwell front wall
  add(roundBox(1.25, 0.1, 0.24, 0.04), M.carpet, -0.1, 0.37, 0);
  add(prism([[0.6, 0.35], [0.7, 0.35], [0.7, 0.62], [0.6, 0.6], [0.55, 0.45]], -0.74, 0.74), M.carpet, 0, 0, 0);
  // pedals (right-hand drive): accelerator, brake, footrest
  add(roundBox(0.012, 0.13, 0.045, 0.006), M.plastic, 0.56, 0.45, 0.45, 0, 0, -0.45);
  add(roundBox(0.015, 0.06, 0.075, 0.008), M.plastic, 0.52, 0.5, 0.32, 0, 0, -0.35);
  add(new THREE.CylinderGeometry(0.008, 0.008, 0.15, 8), M.plastic, 0.56, 0.57, 0.32, 0, 0, 0.3);
  add(roundBox(0.012, 0.13, 0.06, 0.006), M.plastic, 0.55, 0.43, 0.15, 0, 0, -0.6);

  // ---------------- seats ----------------
  for (const s of [1, -1]) {
    const fs = frontSeat(M, s);
    fs.position.set(-0.12, 0, s * 0.37);
    cabin.add(fs);
  }
  const rb = rearBench(M);
  rb.position.set(-1.08, 0, 0);
  cabin.add(rb);
  // front belts hanging along the B pillars (D-ring at the top)
  for (const s of [1, -1]) {
    cabin.add(new THREE.Mesh(strap([V(-0.37, 1.2, s * 0.705), V(-0.37, 0.9, s * 0.712), V(-0.365, 0.6, s * 0.712), V(-0.35, 0.45, s * 0.705)], 0.046, V(-1, 0, 0)), M.belt));
    add(roundBox(0.012, 0.045, 0.06, 0.008), M.plastic, -0.362, 1.22, s * 0.7);
  }
  // rear parcel shelf with the belt retractors and speaker grilles
  add(roundBox(0.38, 0.02, 1.24, 0.01), M.softTop, -1.72, 1.035, 0);
  for (const s of [1, -1]) {
    add(roundBox(0.07, 0.03, 0.06, 0.01), M.plastic, -1.6, 1.055, s * 0.56);
    add(new THREE.CylinderGeometry(0.06, 0.06, 0.004, 24), M.plastic, -1.78, 1.047, s * 0.36);
  }

  // ---------------- dashboard ----------------
  // upper dash: soft-touch top from the windshield base to the brow, falling face below it
  const dashProfile = [[0.8, 0.88], [0.78, 0.935], [0.64, 0.97], [0.5, 0.99], [0.43, 0.992], [0.405, 0.984], [0.392, 0.962], [0.394, 0.935], [0.41, 0.915], [0.6, 0.87], [0.8, 0.86]];
  add(prism(dashProfile, -0.815, 0.815, { steps: 14, deform: (x, y, z) => [x + 0.06 * (Math.abs(z) / 0.735) ** 3, y - 0.012 * (Math.abs(z) / 0.735) ** 2] }), M.softTop, 0, 0, 0);
  // passenger side suede wing (stitched) ...
  const wing = [[0.46, 0.925], [0.415, 0.924], [0.388, 0.912], [0.374, 0.89], [0.374, 0.868], [0.386, 0.85], [0.412, 0.838], [0.46, 0.836]];
  add(prism(wing, -0.8, -0.13, { steps: 10, deform: (x, y, z) => [x + 0.06 * (Math.abs(z) / 0.735) ** 3, y] }), M.suede, 0, 0, 0);
  for (const y of [0.835, 0.926]) {
    const pts = [];
    for (let z = -0.79; z <= -0.13; z += 0.05) pts.push(V((y > 0.9 ? 0.413 : 0.411) + 0.06 * (Math.abs(z) / 0.735) ** 3 - 0.002, y + (y > 0.9 ? -0.001 : 0.002), z));
    cabin.add(new THREE.Mesh(tubeGeo(pts, 0.0013, 4), M.stitch));
  }
  // ... flowing down along the console side (the "swoosh")
  {
    const path = [V(0.39, 0.88, -0.128), V(0.355, 0.84, -0.128), V(0.29, 0.75, -0.13), V(0.2, 0.67, -0.132), V(0.08, 0.635, -0.134), V(-0.04, 0.625, -0.134)];
    const pts = new THREE.CatmullRomCurve3(path, false, 'centripetal').getSpacedPoints(30);
    const prof = [[0, -0.032], [0.008, -0.03], [0.014, -0.02], [0.017, 0], [0.014, 0.02], [0.008, 0.03], [0, 0.032]];
    const frames = pts.map((p) => ({ p, n: V(0, 0, -1) }));
    // built with a fixed outward normal; the binormal lies in the x-y plane
    const pos = [], idx = [];
    for (let i = 0; i < frames.length; i++) {
      const t = frames[Math.min(frames.length - 1, i + 1)].p.clone().sub(frames[Math.max(0, i - 1)].p).normalize();
      const b = new THREE.Vector3().crossVectors(t, frames[i].n).normalize();
      for (const [u, v] of prof) {
        const q = frames[i].p.clone().addScaledVector(frames[i].n, u).addScaledVector(b, v);
        pos.push(q.x, q.y, q.z);
      }
    }
    const Mp = prof.length;
    for (let i = 0; i < frames.length - 1; i++) for (let j = 0; j < Mp - 1; j++) {
      const a = i * Mp + j, b = a + 1, c2 = a + Mp, d = c2 + 1;
      idx.push(a, b, c2, b, d, c2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    cabin.add(new THREE.Mesh(geo, M.suede));
    cabin.add(new THREE.Mesh(tubeGeo(pts.map((p) => p.clone().add(V(0, 0, -0.0165))), 0.0012, 4), M.stitch));
    // the console side panels under it (both sides), so the suede reads as the trimmed top edge
    for (const s of [-1, 1]) {
      const top = pts.map((p) => V(p.x, p.y - 0.02, s * 0.131));
      const bot = pts.map((p) => V(p.x, 0.44, s * 0.131));
      cabin.add(new THREE.Mesh(gridOf([bot, top]), M.plastic));
      if (s > 0) cabin.add(new THREE.Mesh(tubeGeo(pts.map((p) => V(p.x, p.y - 0.018, 0.133)), 0.006, 6), M.softTop));
    }
  }
  // lower dash: glove box (passenger) and knee panel (driver)
  // (the face from y 0.79 to 0.86 leans back and up: the POWER switch sits on it, right of the wheel)
  const lower = [[0.41, 0.915], [0.42, 0.86], [0.398, 0.79], [0.425, 0.7], [0.5, 0.6], [0.62, 0.57], [0.66, 0.6], [0.66, 0.88]];
  add(prism(lower, -0.815, -0.13, { steps: 6, deform: (x, y, z) => [x + 0.06 * (Math.abs(z) / 0.735) ** 3, y] }), M.plastic, 0, 0, 0);
  add(prism(lower, 0.13, 0.815, { steps: 6, deform: (x, y, z) => [x + 0.06 * (Math.abs(z) / 0.735) ** 3, y] }), M.plastic, 0, 0, 0);
  // glove box lid line + handle
  add(new THREE.BoxGeometry(0.003, 0.003, 0.36), M.vent, 0.4, 0.795, -0.44, 0, 0, 0.3);
  add(new THREE.BoxGeometry(0.003, 0.003, 0.36), M.vent, 0.445, 0.68, -0.44, 0, 0, 0.75);
  add(roundBox(0.012, 0.016, 0.07, 0.005), M.piano, 0.402, 0.785, -0.4, 0, 0, 0.3);
  // side vents (outer ends) and the passenger centre-side vent above the suede
  for (const [z, w] of [[0.64, 0.075], [-0.645, 0.075], [-0.4, 0.11]]) {
    const v = vent(M, w, 0.04, { slats: 4 });
    v.position.set(0.397 + 0.06 * (Math.abs(z) / 0.735) ** 3, 0.95, z);
    v.rotation.z = -0.2;
    cabin.add(v);
  }
  // meter: gloss frame on the dash face, under a brow (hood) that reaches back over it
  add(roundBox(0.02, 0.115, 0.35, 0.012), M.piano, 0.393, 0.948, 0.37, 0, 0, -0.12);
  add(roundBox(0.1, 0.035, 0.39, 0.016, { crown: [1, 1, 0.006] }), M.softTop, 0.41, 1.012, 0.37, 0, 0, -0.06);
  // centre stack: vents, navigation screen, climate panel
  add(roundBox(0.1, 0.26, 0.28, 0.02), M.softTop, 0.45, 0.86, 0);
  {
    const v = vent(M, 0.21, 0.032, { slats: 3 });
    v.position.set(0.403, 0.972, 0);
    v.rotation.z = -0.18;
    cabin.add(v);
  }
  add(roundBox(0.022, 0.15, 0.25, 0.01), M.piano, 0.39, 0.893, 0, 0, 0, -0.18); // screen bezel
  add(roundBox(0.03, 0.075, 0.27, 0.012), M.piano, 0.4, 0.79, 0, 0, 0, -0.08); // climate panel
  for (const z of [0.092, -0.092]) {
    add(new THREE.CylinderGeometry(0.02, 0.021, 0.022, 28), M.silver, 0.383, 0.79, z, 0, 0, Math.PI / 2 - 0.08);
    add(new THREE.CylinderGeometry(0.016, 0.017, 0.024, 28), M.plastic, 0.381, 0.79, z, 0, 0, Math.PI / 2 - 0.08);
  }
  for (let i = 0; i < 4; i++) add(roundBox(0.006, 0.012, 0.022, 0.003), M.plastic, 0.386, 0.766, -0.036 + i * 0.024, 0, 0, -0.08);
  // lower stack running into the console
  add(roundBox(0.2, 0.17, 0.26, 0.025), M.plastic, 0.3, 0.66, 0);
  add(roundBox(0.012, 0.03, 0.06, 0.006), M.piano, 0.398, 0.725, 0.06); // USB / 12V lid
  // steering column
  add(new THREE.CylinderGeometry(0.026, 0.032, 0.2, 16), M.plastic, 0.3, 0.84, 0.37, 0, 0, Math.PI / 2 + 0.42);
  add(roundBox(0.13, 0.07, 0.095, 0.03), M.plastic, 0.35, 0.815, 0.37, 0, 0, -0.42);
  for (const s of [1, -1]) add(new THREE.CylinderGeometry(0.005, 0.007, 0.09, 8), M.plastic, 0.3, 0.845, 0.37 + s * 0.075, s * 1.35, 0, 0.2);

  // ---------------- steering wheel (leather, H emblem, three spokes) ----------------
  {
    const sw = new THREE.Group();
    sw.position.set(0.205, 0.885, 0.37);
    sw.rotation.z = -0.42;
    cabin.add(sw);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.183, 0.0175, 14, 64), M.leather);
    rim.rotation.y = Math.PI / 2;
    rim.scale.set(1, 1, 1.15);
    sw.add(rim);
    add(roundBox(0.06, 0.12, 0.15, 0.035, { crown: [0, -1, 0.012] }), M.leather, -0.005, 0.005, 0, 0, 0, 0, sw); // hub pad
    const emb = hEmblem(0.044, { chrome: M.chrome, black: M.piano, baseDepth: 0.004 });
    emb.rotation.y = -Math.PI / 2;
    emb.position.set(-0.048, 0.012, 0);
    sw.add(emb);
    for (const s of [1, -1]) {
      add(roundBox(0.035, 0.05, 0.1, 0.015), M.leather, 0.002, -0.01, s * 0.12, 0, 0, 0, sw); // side spokes
      add(roundBox(0.01, 0.04, 0.055, 0.006), M.piano, -0.018, -0.008, s * 0.115, 0, 0, 0, sw); // switch pads
      for (const [dy, dz] of [[0.009, -0.013], [0.009, 0.013], [-0.011, -0.013], [-0.011, 0.013]]) {
        add(roundBox(0.004, 0.011, 0.016, 0.002), M.plastic, -0.024, -0.008 + dy, s * 0.115 + dz, 0, 0, 0, sw);
      }
      add(new THREE.CylinderGeometry(0.0035, 0.0035, 0.003, 10), M.satinSilver, -0.024, -0.008, s * 0.115, 0, 0, Math.PI / 2, sw);
      add(roundBox(0.008, 0.075, 0.014, 0.003), M.satinSilver, -0.012, -0.108, s * 0.03, s * -0.38, 0, 0, sw); // lower spoke (silver V)
    }
    add(roundBox(0.025, 0.05, 0.07, 0.012), M.leather, 0.004, -0.085, 0, 0, 0, 0, sw);
  }

  // ---------------- centre console (floating bridge, shift buttons, armrest, rear vents) ----------------
  // bridge with the push-button shift on its sloping top
  add(roundBox(0.18, 0.04, 0.24, 0.016), M.plastic, 0.17, 0.64, 0, 0, 0, 0.12);
  {
    // P / R / N / D plate on the bridge top, tilted with it (texture top = front of the car)
    const pivot = new THREE.Group();
    pivot.position.set(0.17, 0.64, 0);
    pivot.rotation.z = 0.12;
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.1), M.shift);
    plate.rotation.set(-Math.PI / 2, 0, -Math.PI / 2);
    plate.position.set(0, 0.021, 0);
    pivot.add(plate);
    cabin.add(pivot);
  }
  // open tray under the bridge and the console walls
  add(roundBox(0.3, 0.02, 0.22, 0.01), M.plastic, 0.12, 0.43, 0);
  for (const s of [1, -1]) {
    add(roundBox(0.82, 0.28, 0.025, 0.012), M.plastic, -0.12, 0.5, s * 0.125);
  }
  // cup holders under the sliding cover, then the leather armrest over the storage box
  add(roundBox(0.14, 0.022, 0.24, 0.01), M.piano, 0.025, 0.625, 0);
  for (const z of [0.052, -0.052]) add(new THREE.CylinderGeometry(0.037, 0.037, 0.004, 28), M.vent, 0.025, 0.636, z);
  add(roundBox(0.38, 0.24, 0.24, 0.02), M.plastic, -0.27, 0.52, 0);
  add(roundBox(0.38, 0.065, 0.21, 0.028, { crown: [1, 1, 0.01] }), M.leather, -0.26, 0.668, 0);
  for (const z of [0.083, -0.083]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.002, 0.0028), M.stitch);
    m.position.set(-0.26, 0.7015, z);
    cabin.add(m);
  }
  // rear end: twin rear-seat vents in a chrome-edged gloss panel
  add(roundBox(0.012, 0.1, 0.18, 0.01), M.chrome, -0.458, 0.53, 0);
  add(roundBox(0.012, 0.09, 0.17, 0.008), M.piano, -0.462, 0.53, 0);
  for (const z of [0.042, -0.042]) {
    const v = vent(M, 0.06, 0.045, { slats: 3, bezel: M.plastic });
    v.position.set(-0.469, 0.54, z);
    v.rotation.y = Math.PI;
    cabin.add(v);
  }
  add(roundBox(0.01, 0.018, 0.05, 0.004), M.plastic, -0.469, 0.497, 0); // 12V / USB lid

  // ---------------- screens (light up with the power) ----------------
  const screens = [];
  const screenMat = (tex) => new THREE.MeshStandardMaterial({
    color: 0x020304, roughness: 0.18, metalness: 0.1, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0,
  });
  const navTex = liveTexture(1024, 600, drawNav);
  const nav = new THREE.Mesh(new THREE.PlaneGeometry(0.215, 0.126), screenMat(navTex));
  nav.position.set(0.3778, 0.893, 0);
  nav.rotation.set(0, -Math.PI / 2, 0);
  nav.rotateX(-0.18);
  nav.name = 'navScreen';
  screens.push({ mesh: nav, max: 1.05 });
  const meterTex = liveTexture(1024, 320, drawMeter);
  const meter = new THREE.Mesh(new THREE.PlaneGeometry(0.31, 0.097), screenMat(meterTex));
  meter.position.set(0.381, 0.948, 0.37);
  meter.rotation.set(0, -Math.PI / 2, 0);
  meter.rotateX(-0.12);
  meter.name = 'meterScreen';
  screens.push({ mesh: meter, max: 1.1 });
  const clim = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 0.022), screenMat(liveTexture(512, 100, drawClimate)));
  clim.position.set(0.384, 0.81, 0);
  clim.rotation.set(0, -Math.PI / 2, 0);
  clim.rotateX(-0.08);
  screens.push({ mesh: clim, max: 1.0 });
  for (const s of screens) s.mesh.userData.noGlow = true;

  // ---------------- POWER switch (right of the steering wheel, below the outer vent) ----------------
  const power = buildPowerSwitch(M, envMap);
  const n = V(-0.954, 0.3, 0.05).normalize(); // the lower dash face, looking back and a little up
  const X = new THREE.Vector3().crossVectors(V(0, 1, 0), n).normalize();
  const Y = new THREE.Vector3().crossVectors(n, X).normalize();
  power.switchGroup.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, n));
  power.switchGroup.position.set(0.4395, 0.826, 0.585); // on the lower dash face (incl. its outward sweep)
  // a row of three small switches under it (as in the photo of the driver's side)
  for (let i = 0; i < 3; i++) {
    const b = new THREE.Mesh(roundBox(0.017, 0.01, 0.006, 0.0025), M.plastic);
    b.position.set(-0.022 + i * 0.022, -0.038, 0.0);
    power.switchGroup.add(b);
  }
  power.refresh = () => { navTex.userData.redraw(new Date()); };
  return { cabin, screens, power };
}

/** the switch itself, built facing +z (local): silver ring, knurled bezel, gloss black face */
function buildPowerSwitch(M, envMap = null) {
  const g = new THREE.Group();
  g.name = 'powerSwitch';
  // dark recess ring in the dash
  const recess = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.004, 40), M.vent);
  recess.rotation.x = Math.PI / 2;
  recess.position.z = 0.0;
  g.add(recess);
  // brushed silver ring (lathe: inner lip -> crown -> outer edge)
  const ring = new THREE.Mesh(new THREE.LatheGeometry([
    new THREE.Vector2(0.0158, 0.0), new THREE.Vector2(0.0158, 0.0052), new THREE.Vector2(0.0172, 0.0068),
    new THREE.Vector2(0.0205, 0.0068), new THREE.Vector2(0.0222, 0.0052), new THREE.Vector2(0.0226, 0.0),
  ], 56), M.silver);
  ring.rotation.x = Math.PI / 2;
  g.add(ring);
  // the moving part: thin dark bezel + face
  const cap = new THREE.Group();
  const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.0156, 0.0156, 0.006, 48), M.piano);
  bezel.rotation.x = Math.PI / 2;
  bezel.position.z = 0.0025;
  cap.add(bezel);
  const faceMat = new THREE.MeshPhysicalMaterial({
    // own (weak) reflections so the face stays gloss black instead of mirroring the bright garage
    map: powerFaceTexture(false), roughness: 0.25, metalness: 0.1, clearcoat: 0.35, clearcoatRoughness: 0.12,
    specularIntensity: 0.25, envMap, envMapIntensity: 0.25,
    emissive: 0x3aa8ff, emissiveMap: powerFaceTexture(true), emissiveIntensity: 0,
  });
  // slightly domed face (planar uv keeps the lettering undistorted); the dome spreads the light's
  // highlight into a band instead of tinting the whole flat face at one angle
  const faceGeo = new THREE.RingGeometry(0, 0.0152, 48, 8);
  {
    const P = faceGeo.attributes.position, N = faceGeo.attributes.normal, R2 = 0.0152 ** 2, h = 0.0018;
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i), y = P.getY(i);
      P.setZ(i, h * (1 - (x * x + y * y) / R2));
      const n = new THREE.Vector3((2 * h * x) / R2, (2 * h * y) / R2, 1).normalize();
      N.setXYZ(i, n.x, n.y, n.z);
    }
  }
  const face = new THREE.Mesh(faceGeo, faceMat);
  face.position.z = 0.0056;
  face.name = 'powerFace';
  cap.add(face);
  g.add(cap);
  // generous invisible tap area (the switch is only ~4.5 cm across)
  const hit = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
  hit.position.z = 0.01;
  hit.userData.noGlow = true;
  g.add(hit);
  return { switchGroup: g, cap, face, axis: V(0, 0, 1), depth: 0.0035, hit };
}

// ---------------------------------------------------------------------------------------------
// Door trims (ride on the door; built in car coordinates with the door closed)
// ---------------------------------------------------------------------------------------------
/**
 * @param d      DOORS entry ({ front, sd })
 * @param probe  surface probe of the body shell
 * @param M      interiorMaterials()
 * @param beltAt window-sill height along x
 * @param isDriver right front door (window switch bank)
 */
export function buildDoorTrim(d, probe, M, beltAt, isDriver = false) {
  const g = new THREE.Group();
  const { sd, front } = d;
  const TH = 0.062; // door thickness: trim surface sits this far inside the outer skin
  const xf = front ? 0.66 : -0.395;
  const xrTop = front ? -0.335 : -1.075;
  const xr = (y) => (front ? xrTop : Math.max(xrTop, -1.35 + Math.sqrt(Math.max(0, 0.235 - (y - 0.32) ** 2)) + 0.025));
  const y0 = 0.37;
  const y1 = (x) => beltAt(x) + 0.018;
  const at = (x, y, extra = 0) => {
    const h = probe.side(x, y, -(TH + extra), sd);
    return h ? h.p : V(x, y, sd * (0.9 - TH - extra));
  };
  const outer = (x, y) => {
    const h = probe.side(x, y, -0.006, sd);
    return h ? h.p : V(x, y, sd * 0.894);
  };
  // trim panel grid with uv (u = rear -> front over the door, v = absolute height)
  const R = 16, C = 28, rows = [], outerRows = [], uvs = [];
  const xMin = front ? xrTop : -1.1;
  for (let i = 0; i <= R; i++) {
    const row = [], orow = [], urow = [];
    for (let j = 0; j <= C; j++) {
      const u = j / C;
      const yTop = y1(lerp(xrTop, xf, u));
      let y = y0 + (yTop - y0) * (i / R);
      const x = lerp(xr(y), xf, u);
      if (i === R) y = y1(x);
      row.push(at(x, y));
      orow.push(outer(x, y));
      urow.push([(x - xMin) / (xf - xMin), (y - 0.36) / 0.66]);
    }
    rows.push(row); outerRows.push(orow); uvs.push(urow);
  }
  g.add(new THREE.Mesh(gridOf(rows, uvs), M.trim));
  // door edges (jambs): strips between the outer skin and the trim panel
  const edge = (a, b) => g.add(new THREE.Mesh(gridOf([a, b]), M.plastic));
  edge(rows[0], outerRows[0]); // bottom
  edge(rows.map((r) => r[0]), outerRows.map((r) => r[0])); // rear
  edge(rows.map((r) => r[C]), outerRows.map((r) => r[C])); // front
  // window sill: rounded leather top from the trim to the glass line
  {
    const sill = [];
    for (let j = 0; j <= C; j++) {
      const x = lerp(xr(y1(lerp(xrTop, xf, j / C))), xf, j / C);
      const yb = y1(x);
      sill.push([at(x, yb - 0.01), at(x, yb + 0.004, -0.008), outer(x, yb + 0.006)]);
    }
    g.add(new THREE.Mesh(gridOf([sill.map((s) => s[0]), sill.map((s) => s[1]), sill.map((s) => s[2])]), M.leather));
  }
  const place = (mesh, x, y, extra) => { mesh.position.copy(at(x, y, extra)); g.add(mesh); return mesh; };
  const yawTo = (xa, xb, y) => { const a = at(xa, y), b = at(xb, y); return Math.atan2(-(b.z - a.z), b.x - a.x); };
  // armrest (with the pull pocket) and the window switch panel on its front end
  const a0 = front ? -0.26 : -0.95, a1 = front ? 0.5 : -0.48;
  const ay = front ? 0.665 : 0.675;
  const arm = place(new THREE.Mesh(roundBox(a1 - a0, 0.055, 0.12, 0.022, { crown: [1, 1, 0.006] }), M.leather), (a0 + a1) / 2, ay, 0.0);
  arm.rotation.y = yawTo(a0, a1, ay);
  const armBase = place(new THREE.Mesh(roundBox(a1 - a0 - 0.04, 0.07, 0.08, 0.02), M.plastic), (a0 + a1) / 2, ay - 0.05, 0.0);
  armBase.rotation.y = arm.rotation.y;
  const pocket = place(new THREE.Mesh(roundBox(0.13, 0.012, 0.035, 0.008), M.vent), lerp(a0, a1, 0.38), ay + 0.024, 0.032);
  pocket.rotation.y = arm.rotation.y;
  const swx = front ? a1 - 0.08 : a1 - 0.05;
  const swPanel = place(new THREE.Mesh(roundBox(isDriver ? 0.13 : 0.065, 0.012, 0.045, 0.006), M.piano), swx, ay + 0.03, 0.035);
  swPanel.rotation.y = arm.rotation.y;
  const nSw = isDriver ? 4 : 1;
  for (let i = 0; i < nSw; i++) {
    const sx = swx + (i % 2 ? 0.024 : -0.012) - (isDriver ? 0.025 : 0) + (i > 1 ? 0.045 : 0) - (nSw === 1 ? -0.012 : 0);
    const sz = isDriver ? (i % 2 ? 0.018 : 0.042) : 0.035;
    const s = place(new THREE.Mesh(roundBox(0.022, 0.012, 0.016, 0.004), M.plastic), sx, ay + 0.037, sz);
    s.rotation.y = arm.rotation.y;
  }
  // inner handle: dark recess with a chrome lever, in the leather above the suede near the front
  const hx = front ? 0.44 : -0.52, hy = front ? 0.845 : 0.87;
  const rec = place(new THREE.Mesh(roundBox(0.13, 0.05, 0.03, 0.02), M.vent), hx, hy, -0.012);
  rec.rotation.y = yawTo(hx - 0.06, hx + 0.06, hy);
  const lever = place(new THREE.Mesh(roundBox(0.085, 0.016, 0.014, 0.006), M.chrome), hx + 0.005, hy, 0.002);
  lever.rotation.y = rec.rotation.y;
  // door pocket in the lower front
  const p0 = front ? 0.0 : -0.78, p1 = front ? 0.6 : -0.43;
  const py = 0.47;
  const bin = place(new THREE.Mesh(roundBox(p1 - p0, 0.12, 0.06, 0.02), M.plastic), (p0 + p1) / 2, py, 0.0);
  bin.rotation.y = yawTo(p0, p1, py);
  const binTop = place(new THREE.Mesh(new THREE.BoxGeometry(p1 - p0 - 0.04, 0.004, 0.024), M.vent), (p0 + p1) / 2, py + 0.059, 0.008);
  binTop.rotation.y = bin.rotation.y;
  return g;
}

const lerp = (a, b, t) => a + (b - a) * t;
function gridOf(rows, uvs) {
  const Rn = rows.length, Cn = rows[0].length, pos = [], uv = [], idx = [];
  for (let i = 0; i < Rn; i++) for (let j = 0; j < Cn; j++) {
    const p = rows[i][j];
    pos.push(p.x, p.y, p.z);
    uv.push(...(uvs ? uvs[i][j] : [j / (Cn - 1), i / (Rn - 1)]));
  }
  for (let i = 0; i < Rn - 1; i++) for (let j = 0; j < Cn - 1; j++) {
    const a = i * Cn + j, b = a + 1, c = a + Cn, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------------------------------------
// Trunk: ribbed rubber mat and the gooseneck hinges (these ride on the lid)
// ---------------------------------------------------------------------------------------------
export function trunkMatMaterial() {
  const t = canvas(512, 512, (c, W, H) => {
    c.fillStyle = '#16171a';
    c.fillRect(0, 0, W, H);
    // raised ribs across the car with a border, as on the owner's tray-type mat
    // (u runs along the car, so the ribs are drawn as columns = across the car)
    for (let i = 0; i < 22; i++) {
      const x = 40 + i * 20;
      c.fillStyle = '#25272b';
      c.fillRect(x, 40, 9, H - 80);
      c.fillStyle = '#0c0d0f';
      c.fillRect(x + 9, 40, 3, H - 80);
    }
    c.strokeStyle = '#2c2e33';
    c.lineWidth = 14;
    c.strokeRect(14, 14, W - 28, H - 28);
  });
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.9 });
}
export function gooseneckHinges(hingeX, hingeY, M) {
  const g = new THREE.Group();
  for (const z of [0.5, -0.5]) {
    const pts = [V(hingeX + 0.02, hingeY - 0.02, z), V(hingeX - 0.03, hingeY - 0.12, z), V(hingeX - 0.13, hingeY - 0.17, z), V(hingeX - 0.24, hingeY - 0.12, z), V(hingeX - 0.3, hingeY - 0.05, z)];
    g.add(new THREE.Mesh(tubeGeo(pts, 0.011, 8), M.plastic));
  }
  return g;
}
