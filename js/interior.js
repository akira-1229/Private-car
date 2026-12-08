// Interior of the Insight (EX BLACK STYLE), modelled from photos of the owner's car:
// - seats: grey suede centre panels with light stitch lines, black leather side bolsters, shoulders
//   and headrests; front headrests on two chrome posts, map pocket on the front seat backs; rear
//   bench with leather centre (armrest) panel, black belts and red buckle buttons
// - dashboard: suede wing across the passenger side (stitched, flowing down into the console),
//   centre vents over the navigation screen, climate panel with two dials, side vents
// - leather steering wheel with the H emblem and spoke switches, TFT meter under a brow
// - centre console: push-button shift column with the parking brake / BRAKE HOLD, open phone
//   tray with USB / 12 V sockets and ECON / SPORT / EV keys, leather armrest and rear vents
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

/**
 * small key-top label (shift buttons, climate keys): light grey lettering on transparent ground.
 * `glow` = the emissive version (white on black) used when the key is lit.
 */
function keyLabel(text, { w = 128, h = 96, size = 46, weight = 700, glow = false, sub = null, color = '#e9ebee', icon = null } = {}) {
  return canvas(w, h, (c) => {
    if (glow) { c.fillStyle = '#000'; c.fillRect(0, 0, w, h); }
    c.fillStyle = c.strokeStyle = glow ? '#ffffff' : color;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    if (icon) { icon(c, w, h); return; }
    c.font = `${weight} ${size}px Arial, Helvetica, sans-serif`;
    if (sub) {
      c.fillText(text, w / 2, h * 0.38);
      c.font = `${weight} ${Math.round(size * 0.55)}px Arial, sans-serif`;
      c.fillText(sub, w / 2, h * 0.74);
    } else c.fillText(text, w / 2, h / 2 + 2);
  });
}

/** climate key tops (A/C, fan, MODE, seat heaters, recirculation, defrosters) on one transparent sheet */
function climateKeysTexture(keys, Z0, Z1, Y0, Y1) {
  const W = 1024, H = 160;
  return canvas(W, H, (c) => {
    c.clearRect(0, 0, W, H);
    const px = (z) => ((z - Z0) / (Z1 - Z0)) * W, py = (y) => ((Y1 - y) / (Y1 - Y0)) * H;
    c.fillStyle = c.strokeStyle = '#e6e8ea';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.lineCap = 'round'; c.lineJoin = 'round';
    const fan = (x, y, r) => {
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + 0.4;
        c.beginPath(); c.ellipse(x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55, r * 0.55, r * 0.28, a, 0, Math.PI * 2); c.fill();
      }
    };
    const seat = (x, y, r) => {
      c.lineWidth = 3;
      c.beginPath(); c.moveTo(x - r * 0.6, y - r); c.lineTo(x - r * 0.3, y + r * 0.2); c.lineTo(x + r * 0.7, y + r * 0.2); c.stroke();
      for (let i = 0; i < 3; i++) { c.beginPath(); c.moveTo(x - r * 0.1 + i * r * 0.3, y - r * 0.1); c.bezierCurveTo(x + i * r * 0.3, y - r * 0.5, x - r * 0.2 + i * r * 0.3, y - r * 0.7, x + i * r * 0.3, y - r * 1.05); c.stroke(); }
    };
    const defrost = (x, y, r, rear) => {
      c.lineWidth = 2.5;
      if (rear) c.strokeRect(x - r, y - r * 0.6, r * 2, r * 1.2);
      else { c.beginPath(); c.moveTo(x - r, y + r * 0.6); c.quadraticCurveTo(x, y - r * 1.1, x + r, y + r * 0.6); c.closePath(); c.stroke(); }
      for (let i = -1; i <= 1; i++) { c.beginPath(); c.moveTo(x + i * r * 0.45, y + r * 0.45); c.bezierCurveTo(x + i * r * 0.45 + 4, y, x + i * r * 0.45 - 4, y - r * 0.2, x + i * r * 0.45, y - r * 0.55); c.stroke(); }
    };
    for (const k of keys) {
      const x = px(k.z), y = py(k.y);
      if (k.id === 'ac') { c.font = '700 34px Arial, sans-serif'; c.fillText('A/C', x, y + 2); }
      if (k.id === 'fan') {
        fan(x, y, 13);
        c.beginPath(); c.moveTo(x - 62, y - 9); c.lineTo(x - 46, y - 9); c.lineTo(x - 54, y + 8); c.closePath(); c.fill();
        c.beginPath(); c.moveTo(x + 46, y + 8); c.lineTo(x + 62, y + 8); c.lineTo(x + 54, y - 9); c.closePath(); c.fill();
      }
      if (k.id === 'mode') {
        c.font = '700 20px Arial, sans-serif'; c.fillText('MODE', x, y - 13);
        c.lineWidth = 3; c.beginPath(); c.moveTo(x - 14, y + 16); c.lineTo(x - 4, y + 4); c.lineTo(x + 6, y + 14); c.lineTo(x + 16, y + 2); c.stroke();
      }
      if (k.id === 'seatL' || k.id === 'seatR') seat(x, y + 8, 15);
      if (k.id === 'recirc') {
        c.lineWidth = 3;
        c.beginPath(); c.moveTo(x - 26, y + 8); c.lineTo(x - 20, y - 4); c.lineTo(x - 8, y - 9); c.lineTo(x + 12, y - 9); c.lineTo(x + 24, y + 2); c.lineTo(x + 26, y + 8); c.closePath(); c.stroke();
        c.beginPath(); c.arc(x + 2, y + 2, 8, Math.PI * 0.2, Math.PI * 1.6); c.stroke();
      }
      if (k.id === 'front') { c.font = '700 17px Arial, sans-serif'; c.fillText('FRONT', x, y - 14); defrost(x, y + 10, 13, false); }
      if (k.id === 'rear') { c.font = '700 17px Arial, sans-serif'; c.fillText('REAR', x - 8, y - 14); defrost(x - 4, y + 9, 13, true); }
    }
  });
}

/** climate dial face: "PUSH SYNC" / "PUSH AUTO" inside a blue -> red arc */
function dialFaceTexture(word) {
  return canvas(192, 192, (c, W) => {
    const g = c.createRadialGradient(W * 0.4, W * 0.35, 4, W / 2, W / 2, W / 2);
    g.addColorStop(0, '#2a2d31'); g.addColorStop(1, '#0a0b0d');
    c.fillStyle = g; c.fillRect(0, 0, W, W);
    c.lineWidth = 6; c.lineCap = 'round';
    c.strokeStyle = '#e8eaec';
    c.beginPath(); c.arc(W / 2, W / 2, W * 0.38, Math.PI * 0.8, Math.PI * 2.2); c.stroke();
    c.strokeStyle = '#2f6dff'; c.beginPath(); c.arc(W / 2, W / 2, W * 0.38, Math.PI * 0.72, Math.PI * 0.8); c.stroke();
    c.strokeStyle = '#ff2b2b'; c.beginPath(); c.arc(W / 2, W / 2, W * 0.38, Math.PI * 2.2, Math.PI * 2.28); c.stroke();
    c.fillStyle = '#e8eaec'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = '700 22px Arial, sans-serif'; c.fillText('PUSH', W / 2, W * 0.45);
    c.font = '700 34px Arial, sans-serif'; c.fillText(word, W / 2, W * 0.62);
  });
}

/** navigation screen (drawn again with the current time when the power comes on) */
function drawNav(c, W, H, now = new Date(), mode = 'map') {
  if (mode === 'carplay') { drawCarPlay(c, W, H, now); return; }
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

/**
 * Apple CarPlay (as on the owner's car): dashboard with a route / assistant widget and the music
 * widget on the left, Google Maps in the middle, the dock with the clock and app icons on the right.
 */
function drawCarPlay(c, W, H, now = new Date()) {
  const rr = (x, y, w, h, r, fill) => { c.fillStyle = fill; c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); };
  c.fillStyle = '#05070a'; c.fillRect(0, 0, W, H);
  // wallpaper behind the widgets
  const wp = c.createLinearGradient(0, 0, W, H);
  wp.addColorStop(0, '#1d2733'); wp.addColorStop(1, '#0c1118');
  c.fillStyle = wp; c.fillRect(0, 0, W, H);
  c.textAlign = 'center'; c.textBaseline = 'middle';
  // ---- left: route + assistant widget ----
  rr(22, 22, 372, 150, 26, 'rgba(120,130,145,0.38)');
  const bubble = (x, y, col, draw, label) => {
    c.fillStyle = col; c.beginPath(); c.arc(x, y, 34, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#ffffff'; draw(x, y);
    c.font = '600 26px "Hiragino Sans", "Noto Sans JP", Arial, sans-serif'; c.fillStyle = '#f2f4f7'; c.fillText(label, x, y + 60);
  };
  bubble(118, 72, '#1fb4d8', (x, y) => { c.save(); c.translate(x, y); c.rotate(Math.PI / 4); c.fillRect(-14, -14, 28, 28); c.restore(); c.fillStyle = '#1fb4d8'; c.fillRect(x - 3, y - 8, 10, 6); }, '経路');
  bubble(298, 72, '#1c2b4a', (x, y) => {
    c.fillStyle = '#5fd0ff';
    c.beginPath(); c.moveTo(x, y - 20); c.quadraticCurveTo(x + 3, y - 3, x + 20, y); c.quadraticCurveTo(x + 3, y + 3, x, y + 20); c.quadraticCurveTo(x - 3, y + 3, x - 20, y); c.quadraticCurveTo(x - 3, y - 3, x, y - 20); c.fill();
  }, 'Gemini');
  // ---- left: music widget ----
  rr(22, 186, 372, 392, 26, 'rgba(120,130,145,0.38)');
  const art = c.createLinearGradient(160, 210, 260, 310);
  art.addColorStop(0, '#2f8fb0'); art.addColorStop(0.5, '#7cc9d6'); art.addColorStop(1, '#3a5d3a');
  c.fillStyle = art; c.fillRect(158, 208, 100, 100);
  c.fillStyle = '#18323a'; c.fillRect(175, 240, 14, 50); c.fillRect(196, 226, 12, 64); c.fillRect(214, 250, 12, 40);
  c.fillStyle = '#ffffff'; c.font = '700 32px "Hiragino Sans", "Noto Sans JP", Arial, sans-serif'; c.fillText('巣立ち', 208, 360);
  c.fillStyle = '#c3c8cf'; c.font = '500 24px "Hiragino Sans", "Noto Sans JP", Arial, sans-serif'; c.fillText('鴉', 208, 398);
  rr(52, 432, 312, 8, 4, 'rgba(255,255,255,0.3)'); rr(52, 432, 268, 8, 4, '#f4f6f8');
  c.fillStyle = '#ffffff';
  const tri = (x, y, s, dir) => { c.beginPath(); c.moveTo(x - dir * s * 0.5, y - s * 0.6); c.lineTo(x + dir * s * 0.6, y); c.lineTo(x - dir * s * 0.5, y + s * 0.6); c.closePath(); c.fill(); };
  tri(92, 510, 26, -1); tri(114, 510, 26, -1);
  tri(212, 510, 34, 1);
  tri(306, 510, 26, 1); tri(328, 510, 26, 1);
  // ---- middle: Google Maps (dark, blue streets) ----
  c.save();
  c.beginPath(); c.roundRect(408, 22, 410, 556, 26); c.clip();
  c.fillStyle = '#1b2a6b'; c.fillRect(408, 22, 410, 556);
  const r = rng(11);
  c.fillStyle = '#22347f';
  for (let i = 0; i < 90; i++) c.fillRect(408 + r() * 410, 22 + r() * 556, 18 + r() * 40, 14 + r() * 36);
  c.fillStyle = '#1f6f78'; c.beginPath(); c.moveTo(408, 400); c.lineTo(470, 360); c.lineTo(520, 420); c.lineTo(480, 578); c.lineTo(408, 578); c.fill();
  c.strokeStyle = '#d9e1ff'; c.lineWidth = 7;
  for (const [x0, y0, x1, y1] of [[408, 160, 818, 120], [560, 22, 548, 578], [680, 22, 700, 578], [408, 300, 818, 330], [770, 22, 790, 578], [470, 22, 450, 578]]) {
    c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
  }
  c.strokeStyle = 'rgba(217,225,255,0.55)'; c.lineWidth = 3;
  for (let i = 0; i < 16; i++) { c.beginPath(); const x = 408 + r() * 410, y = 22 + r() * 556; c.moveTo(x, y); c.lineTo(x + (r() - 0.5) * 160, y + (r() - 0.5) * 160); c.stroke(); }
  c.fillStyle = '#ffffff'; c.font = '600 20px Arial, sans-serif';
  c.fillText('4丁目', 610, 250); c.fillText('5丁目', 740, 200); c.fillText('6丁目', 520, 70);
  // own car (red car seen from above)
  c.fillStyle = '#d3313b'; c.beginPath(); c.roundRect(556, 470, 30, 54, 10); c.fill();
  c.fillStyle = '#20252c'; c.fillRect(561, 480, 20, 12);
  c.fillStyle = '#ffffff'; c.font = '600 26px Arial, sans-serif'; c.textAlign = 'left'; c.fillText('Google Maps', 422, 552);
  // speed bubble
  c.textAlign = 'center';
  c.fillStyle = 'rgba(20,24,30,0.92)'; c.beginPath(); c.arc(752, 88, 46, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#ffffff'; c.font = '700 24px Arial, sans-serif'; c.fillText('--', 752, 74); c.font = '600 20px Arial, sans-serif'; c.fillText('km/h', 752, 102);
  c.restore();
  // ---- right: dock (clock, signal, apps) ----
  rr(832, 22, 170, 556, 30, 'rgba(60,66,76,0.75)');
  rr(852, 40, 130, 50, 25, '#f2c94c');
  c.fillStyle = '#1a1a1a'; c.font = '700 30px Arial, sans-serif';
  c.fillText(`${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`, 917, 66);
  c.fillStyle = '#ffffff';
  for (let i = 0; i < 4; i++) c.fillRect(876 + i * 12, 128 - i * 7, 8, 10 + i * 7);
  c.strokeStyle = '#ffffff'; c.lineWidth = 4;
  for (let i = 1; i <= 3; i++) { c.beginPath(); c.arc(952, 136, i * 9, Math.PI * 1.25, Math.PI * 1.75); c.stroke(); }
  c.fillStyle = '#3ddc6a'; c.beginPath(); c.arc(917, 160, 5, 0, Math.PI * 2); c.fill();
  const app = (y, bg, draw) => { rr(882, y - 35, 70, 70, 18, bg); draw(917, y); };
  app(230, '#ffffff', (x, y) => {
    c.fillStyle = '#34a853'; c.beginPath(); c.arc(x, y - 6, 18, Math.PI, 0); c.fill();
    c.fillStyle = '#ea4335'; c.beginPath(); c.moveTo(x - 18, y - 6); c.lineTo(x, y + 24); c.lineTo(x + 18, y - 6); c.fill();
    c.fillStyle = '#fbbc04'; c.beginPath(); c.arc(x, y - 6, 7, 0, Math.PI * 2); c.fill();
  });
  app(318, '#fa2d55', (x, y) => {
    c.fillStyle = '#ffffff'; c.fillRect(x + 4, y - 22, 5, 34); c.fillRect(x + 4, y - 22, 16, 6);
    c.beginPath(); c.ellipse(x - 2, y + 12, 10, 8, -0.4, 0, Math.PI * 2); c.fill();
  });
  app(406, '#e8743b', (x, y) => {
    c.strokeStyle = '#ffffff'; c.lineWidth = 5; c.lineCap = 'round';
    for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; c.beginPath(); c.moveTo(x + Math.cos(a) * 6, y + Math.sin(a) * 6); c.lineTo(x + Math.cos(a) * 22, y + Math.sin(a) * 22); c.stroke(); }
  });
  app(494, 'rgba(255,255,255,0.12)', (x, y) => {
    c.fillStyle = '#ffffff';
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) c.fillRect(x - 20 + i * 15, y - 20 + j * 15, 10, 10);
  });
  // brand label in the corner of the screen
  c.textAlign = 'left'; c.fillStyle = 'rgba(255,255,255,0.55)'; c.font = 'italic 600 18px Arial, sans-serif'; c.fillText('Gathers', 26, 12);
}

/** TFT meter: power gauge, speed, READY, battery / fuel */
function drawMeter(c, W, H, gear = 'P', epb = true) {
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
  // shift position: P R N D, the selected one large and lit (R in amber, as a warning)
  c.textAlign = 'center';
  ['P', 'R', 'N', 'D'].forEach((g, i) => {
    const x = W / 2 - 66 + i * 44, sel = g === gear;
    c.font = sel ? '800 38px Arial, sans-serif' : '600 24px Arial, sans-serif';
    c.fillStyle = sel ? (g === 'R' ? '#ffb02e' : '#ffffff') : '#4a5560';
    c.fillText(g, x, 292);
  });
  // parking brake applied: red (P) warning lamp left of the shift position
  if (epb) {
    const x = W / 2 - 150, y = 290;
    c.strokeStyle = c.fillStyle = '#ff2a2a'; c.lineWidth = 4;
    c.beginPath(); c.arc(x, y, 17, 0, Math.PI * 2); c.stroke();
    for (const a of [0, Math.PI]) { c.beginPath(); c.arc(x, y, 25, a - 0.8, a + 0.8); c.stroke(); }
    c.font = '800 22px Arial, sans-serif'; c.fillText('P', x, y + 1);
  }
}

function drawClimate(c, W, H, ac = true) {
  c.fillStyle = '#04070a';
  c.fillRect(0, 0, W, H);
  c.textBaseline = 'middle';
  if (!ac) {
    // climate switched off: only a small OFF in the middle of the strip
    c.textAlign = 'center'; c.font = '600 40px Arial, sans-serif'; c.fillStyle = '#8b97a3';
    c.fillText('OFF', W / 2, H / 2);
    return;
  }
  c.fillStyle = '#e8f3ff';
  c.font = '600 60px Arial, sans-serif';
  c.textAlign = 'left'; c.fillText('22.0', 18, H / 2);
  c.textAlign = 'right'; c.fillText('22.0', W - 18, H / 2);
  // fan speed bars and AUTO between the two temperatures
  for (let i = 0; i < 6; i++) { c.fillStyle = i < 4 ? '#e8f3ff' : '#2a3440'; c.fillRect(W * 0.29 + i * 14, H / 2 + 20 - i * 6, 9, 10 + i * 6); }
  c.textAlign = 'center'; c.font = '700 36px Arial, sans-serif'; c.fillStyle = '#7fc4ff';
  c.fillText('AUTO', W * 0.6, H / 2);
}

// rubber mat of the console tray: fine dimples, a smooth border band
function trayMatTexture() {
  return canvas(448, 256, (c, w, h) => {
    c.fillStyle = '#16171a'; c.fillRect(0, 0, w, h);
    const r = rng(7);
    for (let y = 22; y < h - 22; y += 6) for (let x = 22 + ((y / 6) % 2) * 3; x < w - 22; x += 6) {
      c.fillStyle = r() < 0.5 ? '#0c0d0f' : '#1f2024';
      c.fillRect(x, y, 3, 3);
    }
    c.strokeStyle = '#25272b'; c.lineWidth = 10;
    c.strokeRect(9, 9, w - 18, h - 18);
  });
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
    keyGrey: std({ color: 0x2a2c30, roughness: 0.55, metalness: 0.05 }),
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
  // climate panel (from the photo): PUSH SYNC dial | display strip | PUSH AUTO dial over a row of
  // A/C, ON/OFF, fan down / up and MODE keys, and a lower row with the seat heaters, recirculation
  // and the front / rear defrosters. Built facing -x in its own frame (+z = right, +y = up).
  const cp = new THREE.Group();
  cp.position.set(0.395, 0.778, 0);
  cp.rotation.z = -0.08;
  cabin.add(cp);
  add(roundBox(0.02, 0.09, 0.272, 0.008), M.piano, 0.01, 0.006, 0, 0, 0, 0, cp);
  add(roundBox(0.004, 0.022, 0.126, 0.003), M.vent, -0.001, 0.026, 0, 0, 0, 0, cp); // display window
  const KEYS = [
    { id: 'ac', z: -0.066, y: 0, w: 0.026, h: 0.017 }, { id: 'onoff', z: -0.037, y: 0, w: 0.026, h: 0.017 },
    { id: 'fan', z: 0.0, y: 0, w: 0.043, h: 0.017 }, { id: 'mode', z: 0.05, y: 0, w: 0.044, h: 0.017 },
    { id: 'seatL', z: -0.098, y: -0.021, w: 0.05, h: 0.016 }, { id: 'recirc', z: -0.047, y: -0.021, w: 0.044, h: 0.016 },
    { id: 'front', z: 0.0, y: -0.021, w: 0.044, h: 0.016 }, { id: 'rear', z: 0.047, y: -0.021, w: 0.044, h: 0.016 },
    { id: 'seatR', z: 0.098, y: -0.021, w: 0.05, h: 0.016 },
  ];
  add(roundBox(0.006, 0.02, 0.25, 0.004), M.vent, -0.001, -0.021, 0, 0, 0, 0, cp); // dark strip behind the lower row
  for (const k of KEYS) if (k.id !== 'onoff') add(roundBox(0.008, k.h, k.w, 0.003), M.keyGrey, -0.004, k.y, k.z, 0, 0, 0, cp);
  {
    const Z0 = -0.13, Z1 = 0.13, Y0 = -0.032, Y1 = 0.01;
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(Z1 - Z0, Y1 - Y0), new THREE.MeshStandardMaterial({
      map: climateKeysTexture(KEYS, Z0, Z1, Y0, Y1), transparent: true, alphaTest: 0.3, roughness: 0.6, depthWrite: false,
    }));
    sheet.rotation.y = -Math.PI / 2;
    sheet.position.set(-0.0082, (Y0 + Y1) / 2, 0);
    cp.add(sheet);
  }
  // A/C indicator (small LED bar in the top of the key): lights with the climate
  const acLed = new THREE.Mesh(new THREE.BoxGeometry(0.001, 0.0018, 0.008), new THREE.MeshStandardMaterial({ color: 0x1a2a1a, emissive: 0x7dff6a, emissiveIntensity: 0 }));
  acLed.position.set(-0.0085, 0.0058, -0.066);
  acLed.name = 'acLed';
  cp.add(acLed);
  // dials: knurled silver ring and a black face with "PUSH SYNC" / "PUSH AUTO"
  for (const [z, word] of [[-0.105, 'SYNC'], [0.105, 'AUTO']]) {
    add(new THREE.CylinderGeometry(0.021, 0.022, 0.016, 36), M.silver, -0.008, 0.014, z, 0, 0, Math.PI / 2, cp);
    add(new THREE.CylinderGeometry(0.0225, 0.0225, 0.006, 36), M.plastic, -0.002, 0.014, z, 0, 0, Math.PI / 2, cp);
    const face = new THREE.Mesh(new THREE.CircleGeometry(0.0172, 36), new THREE.MeshPhysicalMaterial({ map: dialFaceTexture(word), roughness: 0.3, clearcoat: 0.6 }));
    face.rotation.y = -Math.PI / 2;
    face.position.set(-0.0162, 0.014, z);
    cp.add(face);
  }
  // ON/OFF key: its own moving cap (tap target 'ctl-ac' in driver mode)
  const acKey = new THREE.Group();
  acKey.name = 'acKey';
  acKey.position.set(0, 0, -0.037);
  cp.add(acKey);
  const acCap = new THREE.Group();
  acKey.add(acCap);
  add(roundBox(0.008, 0.017, 0.026, 0.003), M.keyGrey, -0.004, 0, 0, 0, 0, 0, acCap);
  const acLabelMat = new THREE.MeshStandardMaterial({
    map: keyLabel('ON/', { w: 128, h: 80, size: 30, icon: (c, w, h) => {
      for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 2 + 0.4; c.beginPath(); c.ellipse(30 + Math.cos(a) * 8, 40 + Math.sin(a) * 8, 8, 4, a, 0, Math.PI * 2); c.fill(); }
      c.font = '700 26px Arial, sans-serif'; c.fillText('ON/', 82, 27); c.fillText('OFF', 82, 55);
    } }),
    transparent: true, alphaTest: 0.3, roughness: 0.6, emissive: 0x9fe0ff, emissiveIntensity: 0,
    emissiveMap: keyLabel('', { w: 128, h: 80, glow: true, icon: (c) => {
      c.fillStyle = '#000'; c.fillRect(0, 0, 128, 80); c.fillStyle = '#fff';
      for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 2 + 0.4; c.beginPath(); c.ellipse(30 + Math.cos(a) * 8, 40 + Math.sin(a) * 8, 8, 4, a, 0, Math.PI * 2); c.fill(); }
      c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '700 26px Arial, sans-serif'; c.fillText('ON/', 82, 27); c.fillText('OFF', 82, 55);
    } }),
  });
  const acLabel = new THREE.Mesh(new THREE.PlaneGeometry(0.024, 0.015), acLabelMat);
  acLabel.rotation.y = -Math.PI / 2;
  acLabel.position.set(-0.0083, 0, 0);
  acLabel.name = 'acLabel';
  acCap.add(acLabel);
  const acHit = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.02, 0.029), new THREE.MeshBasicMaterial({ visible: false }));
  acHit.position.set(-0.006, 0, 0);
  acHit.userData.noGlow = true;
  acKey.add(acHit);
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

  // ---------------- centre console (shift column, phone tray, armrest, rear vents) ----------------
  // From the photo of the real console (seen from above, front at the top):
  //  right (driver side): a gloss-black column with the shift keys P / R / N / D one behind the
  //    other (P at the front), then the electric parking brake switch (pull up) and BRAKE HOLD;
  //  left: an open tray under the climate panel (slightly sunk, rubber mat with three ribs along
  //    the car) — a phone lies there; USB / 12 V sockets in the wall in front of it, and the
  //    ECON / SPORT / EV keys behind it.
  // The top is built in its own frame `sh`: x = towards the front (the top falls ~0.2 rad to the
  // rear), y = up from the top surface, z = across the car (+z = driver side).
  // The gear keys and the parking brake switch are tap targets in driver mode.
  const gearKeys = {};
  let epb = null;
  const sh = new THREE.Group();
  sh.position.set(0.235, 0.676, 0);
  sh.rotation.z = 0.2;
  cabin.add(sh);
  {
    const add2 = (geo, mat, x, y, z, parent = sh) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
    const label = (text, opts) => new THREE.MeshStandardMaterial({ map: keyLabel(text, opts), transparent: true, alphaTest: 0.3, roughness: 0.5, depthWrite: false });
    const top = (mat, w, d, x, z, y, parent = sh) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
      m.rotation.set(-Math.PI / 2, 0, -Math.PI / 2); // texture up = front of the car
      m.position.set(x, y, z);
      parent.add(m);
      return m;
    };
    const ZC = 0.058; // centre line of the shift column
    // body under the top (closed down to the tunnel), the deck round the tray and the column
    add2(roundBox(0.31, 0.24, 0.256, 0.012), M.plastic, 0.003, -0.147, 0);
    add2(roundBox(0.31, 0.02, 0.11, 0.008), M.softTop, 0.003, -0.01, 0.073); // under the column (driver side)
    add2(roundBox(0.11, 0.02, 0.15, 0.008), M.softTop, -0.095, -0.01, -0.053); // behind the tray
    // ---- tray: sunk floor, rim on the passenger side, rubber mat with three raised ribs ----
    add2(roundBox(0.205, 0.012, 0.15, 0.004), M.plastic, 0.055, -0.026, -0.053);
    add2(roundBox(0.205, 0.022, 0.01, 0.004), M.softTop, 0.055, -0.011, -0.123); // outer rim
    const trayMat = add2(roundBox(0.188, 0.003, 0.108, 0.008), new THREE.MeshStandardMaterial({ map: trayMatTexture(), roughness: 0.95, side: THREE.DoubleSide }), 0.058, -0.0185, -0.057);
    trayMat.name = 'trayMat';
    for (const z of [-0.08, -0.057, -0.034]) add2(roundBox(0.1, 0.0035, 0.0055, 0.0015), M.mat, 0.085, -0.0165, z); // ribs
    // ---- ECON / SPORT / EV behind the tray ----
    for (const [txt, z, col] of [['ECON', -0.099, '#39d96a'], ['SPORT', -0.059, '#e9ebee'], ['EV', -0.019, '#e9ebee']]) {
      add2(roundBox(0.034, 0.007, 0.036, 0.003), M.keyGrey, -0.068, 0.0025, z);
      top(label(txt, txt === 'ECON'
        ? { icon: (c, w, h) => {
          // leaf (green) over the word
          c.beginPath(); c.ellipse(w / 2 - 9, h * 0.3, 9, 5, -0.6, 0, Math.PI * 2); c.fill();
          c.beginPath(); c.ellipse(w / 2 + 9, h * 0.3, 9, 5, 0.6, 0, Math.PI * 2); c.fill();
          c.fillRect(w / 2 - 2, h * 0.3, 4, 16);
          c.font = '700 28px Arial, sans-serif'; c.fillText('ECON', w / 2, h * 0.72);
        }, color: col }
        : txt === 'EV' ? { icon: (c, w, h) => {
          c.lineWidth = 4; c.beginPath(); c.moveTo(w / 2 - 26, h * 0.78); c.lineTo(w / 2 - 22, h * 0.32); c.quadraticCurveTo(w / 2, h * 0.12, w / 2 + 22, h * 0.32); c.lineTo(w / 2 + 26, h * 0.78); c.stroke();
          c.font = 'italic 700 26px Arial, sans-serif'; c.fillText('EV', w / 2, h * 0.56);
        }, color: col } : { size: 26, color: col }), 0.03, 0.032, -0.068, z, 0.0064);
    }
    // ---- shift column: gloss black with a thin bright edge, standing a little proud of the deck ----
    add2(roundBox(0.302, 0.016, 0.08, 0.007), M.piano, 0.003, 0.006, ZC);
    add2(roundBox(0.306, 0.004, 0.084, 0.002), M.satinSilver, 0.003, 0.0, ZC);
    add2(roundBox(0.05, 0.004, 0.062, 0.003), M.vent, -0.022, 0.0135, ZC); // smoked recess between D and the brake switch
    // gear keys: [gear, x, length (x), width (z), indicator colour] — P at the front
    for (const [gear, x, len, wid, col] of [['P', 0.131, 0.018, 0.046, 0xff2020], ['R', 0.106, 0.024, 0.046, 0xffffff], ['N', 0.075, 0.019, 0.046, 0xffffff], ['D', 0.04, 0.027, 0.048, 0xffffff]]) {
      const key = new THREE.Group();
      key.name = `gear${gear}`;
      key.position.set(x, 0.014, ZC);
      sh.add(key);
      if (gear === 'D') add2(roundBox(len + 0.008, 0.004, wid + 0.008, 0.004), M.chrome, 0, 0.0, 0, key); // chrome ring round D
      const cap = new THREE.Group();
      key.add(cap);
      add2(roundBox(len, 0.008, wid, 0.003), M.keyGrey, 0, 0.002, 0, cap);
      // letter: grey when idle, glowing (red for P, blue-white for R / N / D) when selected
      const lab = top(new THREE.MeshStandardMaterial({
        map: keyLabel(gear, { size: 54, color: '#aeb3b9' }), transparent: true, alphaTest: 0.3, roughness: 0.5, depthWrite: false,
        emissive: gear === 'P' ? 0xff4a3a : 0x9fd8ff, emissiveMap: keyLabel(gear, { size: 54, glow: true }), emissiveIntensity: 0,
      }), len * 0.9, wid * 0.7, 0, 0, 0.0063, cap);
      lab.name = 'gearLabel';
      // indicator lamps either side of the key (lit for the selected gear; red for P)
      const lampMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: col, emissiveIntensity: 0 });
      const lamps = [];
      for (const s of [1, -1]) {
        const l = add2(new THREE.BoxGeometry(len * 0.6, 0.003, 0.0035), lampMat, 0, 0.001, s * (wid / 2 + (gear === 'D' ? 0.008 : 0.0055)), key);
        l.name = 'gearLamp';
        lamps.push(l);
      }
      const hit = add2(new THREE.BoxGeometry(len + 0.003, 0.01, wid + 0.006), new THREE.MeshBasicMaterial({ visible: false }), 0, 0.003, 0, key); // no taller than the cap: it must not cover the key in front
      hit.userData.noGlow = true;
      gearKeys[gear] = { key, cap, label: lab, lamps, axis: V(0, 1, 0), depth: 0.003 };
    }
    // R is a pull-back tab: small arrow under the letter
    top(label('', { icon: (c, w, h) => { c.beginPath(); c.moveTo(w / 2 - 10, 0); c.lineTo(w / 2 + 10, 0); c.lineTo(w / 2, 14); c.fill(); } }), 0.008, 0.012, 0.0935, ZC, 0.0208);
    // ---- electric parking brake: a switch in a recess, pulled up at its front edge (tap target) ----
    add2(roundBox(0.052, 0.004, 0.062, 0.004), M.vent, -0.066, 0.0135, ZC);
    {
      const key = new THREE.Group();
      key.name = 'epbKey';
      key.position.set(-0.066, 0.014, ZC);
      sh.add(key);
      const cap = new THREE.Group();
      cap.position.set(-0.022, 0, 0); // pivot at the rear edge: the front edge comes up when pulled
      key.add(cap);
      add2(roundBox(0.046, 0.009, 0.054, 0.003), M.keyGrey, 0.022, 0.0025, 0, cap);
      top(label('', { icon: (c, w, h) => {
        c.lineWidth = 5; c.beginPath(); c.arc(w / 2, h / 2, 26, 0, Math.PI * 2); c.stroke();
        for (const s of [-1, 1]) { c.beginPath(); c.arc(w / 2, h / 2, 38, s > 0 ? -0.75 : Math.PI - 0.75, s > 0 ? 0.75 : Math.PI + 0.75); c.stroke(); }
        c.font = '700 30px Arial, sans-serif'; c.fillText('P', w / 2, h / 2 + 2);
      } }), 0.02, 0.026, 0.016, 0, 0.0072, cap);
      // indicator (orange line in the front half of the switch): lit while the brake is applied
      const lamp = add2(new THREE.BoxGeometry(0.0022, 0.0012, 0.014), new THREE.MeshStandardMaterial({ color: 0x2a1a10, emissive: 0xff7a1a, emissiveIntensity: 0 }), 0.037, 0.0072, 0, cap);
      lamp.name = 'epbLamp';
      const hit = add2(new THREE.BoxGeometry(0.05, 0.012, 0.06), new THREE.MeshBasicMaterial({ visible: false }), 0, 0.004, 0, key);
      hit.userData.noGlow = true;
      epb = { key, cap, lamps: [lamp], axis: V(0, 1, 0), depth: -0.0022, tilt: 0.16 };
    }
    // ---- BRAKE HOLD (looks only) ----
    add2(roundBox(0.024, 0.008, 0.052, 0.003), M.keyGrey, -0.118, 0.0165, ZC);
    top(label('BRAKE', { sub: 'HOLD', size: 34, color: '#d7dade' }), 0.02, 0.03, -0.118, ZC, 0.0207);
  }
  // wall in front of the tray (under the climate panel) with the 12 V socket and two USB ports
  add(roundBox(0.012, 0.302, 0.256, 0.004), M.plastic, 0.398, 0.591, 0);
  {
    const sock = new THREE.Group();
    sock.position.set(0.392, 0.713, -0.082);
    cabin.add(sock);
    const cyl = (r, l, mat, x) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, 24), mat); m.rotation.z = Math.PI / 2; m.position.x = x; sock.add(m); return m; };
    cyl(0.0125, 0.004, M.satinSilver, -0.001); // rim
    cyl(0.0105, 0.005, M.vent, -0.0015); // socket hole
    const lid = new THREE.Mesh(roundBox(0.005, 0.01, 0.03, 0.002), M.keyGrey); // hinged lid flipped up
    lid.position.set(-0.003, 0.02, 0);
    sock.add(lid);
    const usb = new THREE.Group();
    usb.position.set(0.392, 0.714, -0.04);
    cabin.add(usb);
    const bz = new THREE.Mesh(roundBox(0.004, 0.04, 0.024, 0.003), M.keyGrey);
    usb.add(bz);
    for (const y of [0.009, -0.009]) {
      const s = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.0045, 0.012), M.vent);
      s.position.set(-0.0015, y, 0);
      usb.add(s);
    }
  }
  // console walls behind it (round the cup holders / storage box)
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
  const climTex = liveTexture(512, 90, drawClimate);
  const clim = new THREE.Mesh(new THREE.PlaneGeometry(0.118, 0.019), screenMat(climTex));
  clim.rotation.y = -Math.PI / 2;
  clim.position.set(-0.0035, 0.026, 0);
  cp.add(clim); // in the climate panel's display window
  clim.name = 'climateScreen';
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
  // cockpit state drawn on the screens: navigation / CarPlay, gear on the meter, climate on / off
  const view = { nav: 'map', gear: 'P', ac: true, epb: true };
  power.refresh = () => { navTex.userData.redraw(new Date(), view.nav); };
  const redraw = {
    nav: (mode) => { view.nav = mode; navTex.userData.redraw(new Date(), mode); },
    gear: (g) => { view.gear = g; meterTex.userData.redraw(g, view.epb); },
    epb: (on) => { view.epb = on; meterTex.userData.redraw(view.gear, on); },
    climate: (on) => { view.ac = on; climTex.userData.redraw(on); },
  };
  // the moving controls leave the (baked) cabin: they keep their place in car coordinates
  cabin.updateMatrixWorld(true);
  const loose = new THREE.Group();
  for (const s of screens) loose.attach(s.mesh);
  loose.attach(acKey);
  for (const g of Object.values(gearKeys)) loose.attach(g.key);
  loose.attach(epb.key);
  const controls = {
    ac: { group: acKey, cap: acCap, label: acLabel, led: acLed, axis: V(-1, 0, 0), depth: 0.003 },
    gears: gearKeys,
    epb,
    nav,
  };
  // the A/C LED stays on the (baked) panel face, but it has to light up: keep it as its own mesh
  loose.attach(acLed);
  return { cabin, screens, power, controls, redraw };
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
