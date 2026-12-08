// The built-in Honda Insight (ZE4, EX Black Style) model.
// The body shell comes from js/body.js (a loft traced from a side photo); everything else is
// placed on that shell with surface probes (js/detail.js) so the details sit exactly on it.
// Coordinates: +X = front, +Y = up, +Z = right side, metres, ground at y = 0.
import * as THREE from 'three';
import { buildBody, dloOutline, GLASS, WHEELS, beltAt, topAt, creaseY } from './body.js';
import {
  Probe, sweep, gridGeo, bake, mirrored, polyRegion, bandRegion, exprRegion, glslLookup, clipMaterial,
  spline2, treadBump, sidewallTexture, labelTexture,
  boundaryChains, subsetGeo,
} from './detail.js';
import { mergeGeometries } from '../vendor/utils/BufferGeometryUtils.js';
import { PlanarMirror } from './mirror.js';
import {
  hEmblem, chromeLettering, chromeMaterial, badgeBlackMaterial, hybridBadge, hybridBlueMaterial, smokedChromeMaterial,
} from './emblem.js';
import {
  interiorMaterials, buildCabin, buildDoorTrim, trunkMatMaterial, gooseneckHinges, roundBox,
} from './interior.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

// ---------------------------------------------------------------------------------------------
// Openings and cut lines (right side; the shader works on |z| so they apply to both sides)
// ---------------------------------------------------------------------------------------------
const R = {
  // nose (angle around x = 1.45, degrees)
  // one large grille between the headlights (6 horizontal slats); the plate sits on its lower middle
  grille: polyRegion('f', [[0, 0.4], [18.5, 0.403], [21.5, 0.5], [21.6, 0.585], [19.5, 0.628], [0, 0.645]]),
  // narrow dark opening under the plate
  slot: polyRegion('f', [[0, 0.35], [23, 0.352], [24.5, 0.377], [0, 0.377]]),
  // corner intakes; the top edge slopes down towards the centre (FOG_TOP). The outer end runs out
  // onto the flared bumper corner, as on the real car (the housing reaches almost to the corner)
  fog: polyRegion('f', [[31.5, 0.362], [43.8, 0.366], [46.2, 0.425], [45.5, 0.49], [32, 0.43]]),
  head: bandRegion('f', [[21.5, 0.604, 0.638], [27, 0.606, 0.66], [34, 0.613, 0.681], [42, 0.628, 0.7], [49, 0.648, 0.716], [55, 0.668, 0.728], [59, 0.688, 0.733]]),
  // tail (angle around x = -1.55)
  // tail lamps: wedge from a pointed inner tip on the lid (top edge almost level, bottom edge
  // dropping outwards) to the rounded outer end on the body corner
  tail: bandRegion('r', [[16, 0.979, 0.984], [19, 0.963, 0.987], [24, 0.937, 0.99], [30, 0.906, 0.992], [35.5, 0.878, 0.994], [42, 0.872, 0.996], [50, 0.876, 0.998], [56, 0.89, 0.998], [60, 0.92, 0.995]]),
  rearPlate: polyRegion('r', [[0, 0.565], [13.6, 0.568], [14.2, 0.752], [0, 0.756]]),
};
const FOG_TOP = [[32, 0.43], [45.5, 0.49]]; // inner -> outer
const BELT_GLSL = glslLookup(beltAt, -1.4, 0.95, 14);
const doorTest = (front, sd, withY) => (p) => {
  if (p.z * sd < 0.45) return false;
  if (front ? (p.x < -0.36 || p.x > 0.7) : (p.x < -1.1 || p.x > -0.36)) return false;
  if (!front && (p.x + 1.35) ** 2 + (p.y - 0.32) ** 2 < 0.2304) return false;
  return !withY || p.y < beltAt(p.x) + 0.03;
};
const doorGlsl = (front, sd, withY) => [
  `P.z*(${sd}.0) > 0.45`,
  front ? 'P.x > -0.36 && P.x < 0.7' : 'P.x > -1.1 && P.x < -0.36 && ((P.x+1.35)*(P.x+1.35)+(P.y-0.32)*(P.y-0.32) > 0.2304)',
  withY ? `P.y < ${BELT_GLSL} + 0.03` : 'true',
].join(' && ');
const DOORS = {
  door_fr: { front: true, sd: 1, label: '右前ドア', hinge: [0.69, 0, 0.87], angle: 68 },
  door_rr: { front: false, sd: 1, label: '右後ドア', hinge: [-0.37, 0, 0.88], angle: 62 },
  door_fl: { front: true, sd: -1, label: '左前ドア', hinge: [0.69, 0, -0.87], angle: -68 },
  door_rl: { front: false, sd: -1, label: '左後ドア', hinge: [-0.37, 0, -0.88], angle: -62 },
};
for (const d of Object.values(DOORS)) {
  d.paint = exprRegion(doorGlsl(d.front, d.sd, true), doorTest(d.front, d.sd, true));
  d.glass = exprRegion(doorGlsl(d.front, d.sd, false), doorTest(d.front, d.sd, false));
}
const TRUNK = exprRegion('P.x < -1.9 && az < 0.6 && P.y > 0.8', (p) => p.x < -1.9 && Math.abs(p.z) < 0.6 && p.y > 0.8);

/**
 * Builds the car. `part(id, object, anchor, parent)` registers a tappable part (see CarViewer).
 * Returns { panels } — the doors, hood and trunk that open on a double tap.
 */
export function buildModel({ part, car, bodyColor, plateTex, envMap = null }) {
  // ---------------- materials ----------------
  // deep pearl black: an almost non-metallic, slightly rough base under a mirror-like clear coat.
  // The clear coat carries the sharp highlights that draw the press lines; the base adds only a
  // faint pearl sheen, so the paint stays black instead of turning silver-grey in a bright room.
  // (CarViewer.tunePaint sets the environment strength per colour.)
  const paint = new THREE.MeshPhysicalMaterial({
    color: bodyColor, metalness: 0.08, roughness: 0.42, specularIntensity: 0.2,
    clearcoat: 1, clearcoatRoughness: 0.03,
  });
  paint.name = 'paint';
  const piano = new THREE.MeshPhysicalMaterial({ color: 0x050608, metalness: 0.2, roughness: 0.14, clearcoat: 1, clearcoatRoughness: 0.05 });
  const satin = new THREE.MeshStandardMaterial({ color: 0x0d0e10, roughness: 0.62, metalness: 0.15 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.85, metalness: 0.1, side: THREE.DoubleSide });
  const gapMat = new THREE.MeshBasicMaterial({ color: 0x020203 });
  const voidMat = new THREE.MeshBasicMaterial({ color: 0x010101, side: THREE.DoubleSide });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xeef1f4, metalness: 1, roughness: 0.06 });
  // badges: polished chrome with its own, stronger reflections (the scene-wide environment is kept
  // weak for the black paint), on gloss piano black
  const badgeChrome = chromeMaterial(envMap);
  const badgeBlack = badgeBlackMaterial(envMap);
  const hybridMats = {
    chrome: badgeChrome, field: smokedChromeMaterial(envMap),
    blue: hybridBlueMaterial(envMap), blueLight: hybridBlueMaterial(envMap, { light: true }),
  };
  const darkChrome = new THREE.MeshStandardMaterial({ color: 0x30353b, metalness: 1, roughness: 0.22 });
  const lining = new THREE.MeshStandardMaterial({ color: 0x16171a, roughness: 0.95, side: THREE.BackSide });
  const headliner = new THREE.MeshStandardMaterial({ color: 0x3b3c3f, roughness: 0.95, side: THREE.BackSide });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0a0f14, metalness: 0.1, roughness: 0.06, side: THREE.DoubleSide, envMapIntensity: 0.7,
    transparent: true, opacity: 0.8, depthWrite: false,
  });
  const housing = new THREE.MeshStandardMaterial({ color: 0x15181c, metalness: 0.85, roughness: 0.32, side: THREE.DoubleSide });
  const drl = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xe8f1ff, emissiveIntensity: 2.2, roughness: 0.2 });
  const ledWhite = new THREE.MeshStandardMaterial({ color: 0xf4f7ff, emissive: 0xcfe0ff, emissiveIntensity: 0.55, roughness: 0.1, metalness: 0.2 });
  const projLens = new THREE.MeshPhysicalMaterial({ color: 0x0c1018, metalness: 0.3, roughness: 0.05, clearcoat: 1, emissive: 0x2a4a78, emissiveIntensity: 0.35 });
  const amber = new THREE.MeshStandardMaterial({ color: 0xffa33a, emissive: 0xff7a00, emissiveIntensity: 0.3, roughness: 0.25, metalness: 0.3 });
  const headLens = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, metalness: 0, roughness: 0.02, clearcoat: 1, transparent: true, opacity: 0.16, depthWrite: false,
  });
  const redLed = new THREE.MeshStandardMaterial({ color: 0xff2030, emissive: 0xff0018, emissiveIntensity: 1.5, roughness: 0.2 });
  const redDim = new THREE.MeshStandardMaterial({ color: 0x6a0710, emissive: 0x7a0010, emissiveIntensity: 0.5, roughness: 0.25, metalness: 0.4 });
  const tailHousing = new THREE.MeshStandardMaterial({ color: 0x1a0406, metalness: 0.7, roughness: 0.3, side: THREE.DoubleSide });
  const tailLens = new THREE.MeshPhysicalMaterial({
    color: 0xb0101c, metalness: 0, roughness: 0.03, clearcoat: 1, transparent: true, opacity: 0.38, depthWrite: false,
  });
  const reverseMat = new THREE.MeshStandardMaterial({ color: 0xe9eef5, metalness: 0.9, roughness: 0.15 });
  const plateMat = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.6 });
  const plateFace = new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.5 });
  const plateLight = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff6e0, emissiveIntensity: 1.2 });
  const mirrorGlass = new THREE.MeshStandardMaterial({ color: 0x9aa3ad, metalness: 1, roughness: 0.04 });
  // lamps that follow the POWER switch: userData.lamp = { off, on } emissive intensities (and an
  // optional on-colour); CarViewer collects them after the build and fades them with the power
  // `offBase` = base colour of the unlit lens (a white light guide would still read as lit)
  const lamp = (mat, off, on, onColor = null, offBase = null) => {
    mat.userData.lamp = {
      off, on, offColor: mat.emissive.getHex(), onColor: onColor ?? mat.emissive.getHex(),
      onBase: mat.color.getHex(), offBase: offBase ?? mat.color.getHex(),
    };
    mat.emissiveIntensity = off;
    if (offBase !== null) mat.color.setHex(offBase);
    return mat;
  };
  lamp(drl, 0.02, 2.6, null, 0x5a6068); // DRL light guides + projector rings
  lamp(plateLight, 0, 1.2, null, 0x8a8a86);
  lamp(projLens, 0.3, 3.2, 0xf2f6ff); // low beam: the projector lenses light up white
  const IM = interiorMaterials(envMap); // cabin materials (js/interior.js)

  // ---------------- shell ----------------
  const g = buildBody();
  const probe = new Probe([g.paint, g.hood, g.roof, g.windshield, g.rear, g.side]);
  const paintPlain = paint.clone(); // unclipped (recesses, press lines, fuel lid)
  const paintWall = paint.clone();
  paintWall.side = THREE.DoubleSide;
  // walls of the grille / intake recesses: dead black so the openings read as deep shadow
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
  const doorPaintCuts = Object.values(DOORS).map((d) => d.paint);
  const doorGlassCuts = Object.values(DOORS).map((d) => d.glass);
  const holes = [R.grille, R.slot, R.fog, R.head, R.tail, R.rearPlate];
  clipMaterial(paint, { cut: [...holes, ...doorPaintCuts, TRUNK] });

  const body = new THREE.Group();
  const shell = new THREE.Mesh(g.paint, paint);
  shell.userData.shell = true;
  body.add(shell);
  // inner face of the shell: cut at the doors and the trunk lid like the paint — each door / the lid
  // carries its own piece (door `trim`, lid lining). Uncut, the piece left behind stood as a dark
  // wall in the door opening when seen from inside with the door open.
  const liningMesh = new THREE.Mesh(g.paint, clipMaterial(lining.clone(), { cut: [...doorPaintCuts, TRUNK] }));
  liningMesh.userData.noGlow = true;
  liningMesh.userData.shell = true;
  body.add(liningMesh);
  // the underside loft humps up over the rear axle into the cabin (y ~0.6 under the rear seat):
  // cut it away inside the cabin so it does not cover the seats (the floor is the interior carpet)
  const CABIN = exprRegion('P.x > -1.75 && P.x < 0.62 && P.y > 0.36 && az < 0.6',
    (p) => p.x > -1.75 && p.x < 0.62 && p.y > 0.36 && Math.abs(p.z) < 0.6);
  const underMesh = new THREE.Mesh(g.under, clipMaterial(darkMat.clone(), { cut: [CABIN] }));
  underMesh.userData.noGlow = true;
  underMesh.userData.shell = true;
  body.add(underMesh);
  const floor = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.12, 1.3), darkMat);
  floor.position.set(-0.05, 0.27, 0);
  floor.userData.noGlow = true;
  floor.userData.shell = true;
  body.add(floor);

  // ---------------- helpers on the shell ----------------
  const pts = (list) => list.filter(Boolean);
  const tube = (points, r, mat, closed = false, seg) => new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, closed, 'centripetal'), seg || Math.max(16, points.length * 3), r, 6, closed), mat);
  const nose = (a, y, off) => probe.nose(a, y, off);
  const tailP = (a, y, off) => probe.tail(a, y, off);
  const at = (coord) => (coord === 'f' ? nose : tailP);

  // fill a convex (angle, y) polygon with a conforming grid at `off` from the surface
  function polyRows(reg, off, rows = 10, cols = 24, coordFn) {
    const P = reg.pts;
    const ys = P.map((p) => p[1]);
    const y0 = Math.min(...ys), y1 = Math.max(...ys);
    const out = [], uvs = [];
    for (let i = 0; i <= rows; i++) {
      const y = y0 + 0.001 + (y1 - y0 - 0.002) * (i / rows);
      let lo = Infinity, hi = -Infinity;
      for (let k = 0; k < P.length; k++) {
        const [ax, ay] = P[k], [bx, by] = P[(k + 1) % P.length];
        if ((y - ay) * (y - by) > 0 || ay === by) continue;
        const a = ax + ((bx - ax) * (y - ay)) / (by - ay);
        lo = Math.min(lo, a); hi = Math.max(hi, a);
      }
      if (!Number.isFinite(lo)) { lo = 0; hi = 0.01; }
      const row = [], urow = [];
      for (let j = 0; j <= cols; j++) {
        const a = lo + (hi - lo) * (j / cols);
        const h = (coordFn || at(reg.coord))(a, y, off);
        const p = h ? h.p : (row[j - 1] || V(0, y, 0)).clone();
        row.push(p);
        urow.push([p.z, p.y]);
      }
      out.push(row); uvs.push(urow);
    }
    return { rows: out, uvs };
  }
  function bandRows(reg, off, a0, a1, rows = 6, cols = 40, t0 = 0, t1 = 1) {
    const out = [], uvs = [];
    for (let i = 0; i <= rows; i++) {
      const t = t0 + (t1 - t0) * (i / rows);
      const row = [], urow = [];
      for (let j = 0; j <= cols; j++) {
        const a = a0 + (a1 - a0) * (j / cols);
        const y = reg.ylo(a) + (reg.yhi(a) - reg.ylo(a)) * t;
        const h = at(reg.coord)(a, y, off);
        const p = h ? h.p : (row[j - 1] || V(0, y, 0)).clone();
        row.push(p); urow.push([j / cols, t]);
      }
      out.push(row); uvs.push(urow);
    }
    return { rows: out, uvs };
  }
  // closed outline of a region in (angle, y)
  function outline(reg, n = 60) {
    if (reg.pts) {
      const P = reg.pts, out = [];
      for (let k = 0; k < P.length; k++) {
        const [ax, ay] = P[k], [bx, by] = P[(k + 1) % P.length];
        const len = Math.max(2, Math.round(n / P.length));
        for (let i = 0; i < len; i++) out.push([ax + ((bx - ax) * i) / len, ay + ((by - ay) * i) / len]);
      }
      return out;
    }
    const a0 = reg.stops[0][0], a1 = reg.stops[reg.stops.length - 1][0];
    const lo = [], hi = [];
    for (let i = 0; i <= n / 2; i++) {
      const a = a0 + ((a1 - a0) * i) / (n / 2);
      lo.push([a, reg.ylo(a)]); hi.push([a, reg.yhi(a)]);
    }
    return [...lo, ...hi.reverse()];
  }
  const ring = (reg, list, off) => list.map(([a, y]) => at(reg.coord)(a, y, off)?.p).filter(Boolean);
  // recess walls from the surface down to `depth`
  // (centred openings: only the outer half, the mirror copy does the rest; bands: optional angle span)
  function walls(reg, depth, mat, n = 80, span = null) {
    let o, closed = true;
    if (span) {
      const [a0, a1] = span, lo = [], hi = [];
      for (let i = 0; i <= n / 2; i++) { const a = a0 + ((a1 - a0) * i) / (n / 2); lo.push([a, reg.ylo(a)]); hi.push([a, reg.yhi(a)]); }
      // the ends at a0 = 0 (centre line) and at the split stay open
      o = span[2] ? [...lo, ...hi.reverse()] : null;
      if (!o) {
        const outerEnd = [];
        for (let i = 0; i <= 4; i++) outerEnd.push([a1, reg.ylo(a1) + (reg.yhi(a1) - reg.ylo(a1)) * (i / 4)]);
        const parts = [lo, hi];
        const mk = (list) => {
          const outer = [], inner = [];
          for (const [a, y] of list) {
            const h0 = at(reg.coord)(a, y, 0.002), h1 = at(reg.coord)(a, y, -depth);
            if (h0 && h1) { outer.push(h0.p); inner.push(h1.p); }
          }
          return outer.length > 1 ? new THREE.Mesh(gridGeo([outer, inner]), mat) : null;
        };
        const grp = new THREE.Group();
        for (const l of span[3] ? [...parts, outerEnd] : parts) { const m = mk(l); if (m) grp.add(m); }
        return grp;
      }
    } else if (centred(reg)) { o = halfOutline(reg, n); closed = false; } else o = outline(reg, n);
    const outer = [], inner = [];
    for (const [a, y] of o) {
      const h0 = at(reg.coord)(a, y, 0.002), h1 = at(reg.coord)(a, y, -depth);
      if (h0 && h1) { outer.push(h0.p); inner.push(h1.p); }
    }
    if (closed) { outer.push(outer[0]); inner.push(inner[0]); }
    const geo = gridGeo([outer, inner]);
    return new THREE.Mesh(geo, mat);
  }
  // only the right half of a centred opening (angle >= 0); the left half is a mirror copy
  const centred = (reg) => reg.pts && reg.pts.some((p) => p[0] === 0);
  function halfOutline(reg, n = 60) {
    // open polyline: from the centre bottom, round the outer side, back to the centre top
    const o = outline(reg, n);
    const startIdx = o.findIndex((p, i) => p[0] === 0 && o[(i + 1) % o.length][0] > 0);
    const rot = [...o.slice(startIdx), ...o.slice(0, startIdx)];
    const end = rot.findIndex((p, i) => i > 0 && p[0] === 0);
    return rot.slice(0, end + 1);
  }

  /**
   * Bends a flat badge (local frame: x right, y up, z out) onto the curved paint so it sits flush
   * along its whole length, like the real stick-on badges. hitAt(u) returns the surface point and
   * outward normal at the badge's local x = u. Vertices and normals are moved into that frame;
   * the result is in the coordinates of the caller's group (= car coordinates).
   */
  function conform(badge, hitAt, lift = 0.0004) {
    badge.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(badge);
    const N = 16, u0 = box.min.x - 0.005, u1 = box.max.x + 0.005;
    const st = [];
    for (let i = 0; i <= N; i++) {
      const h = hitAt(u0 + ((u1 - u0) * i) / N);
      if (!h) return null;
      st.push(h);
    }
    // probe normals are per triangle: average neighbours for a smooth bend
    const nrm = st.map((_, i) => {
      const n = new THREE.Vector3();
      for (let k = Math.max(0, i - 2); k <= Math.min(N, i + 2); k++) n.add(st[k].n);
      return n.normalize();
    });
    const up = V(0, 1, 0), P = V(0, 0, 0), n = V(0, 0, 0), ey = V(0, 0, 0), ex = V(0, 0, 0), v = V(0, 0, 0);
    const frame = (u) => {
      const f = THREE.MathUtils.clamp(((u - u0) / (u1 - u0)) * N, 0, N - 1e-6), i = Math.floor(f), t = f - i;
      P.lerpVectors(st[i].p, st[i + 1].p, t);
      n.lerpVectors(nrm[i], nrm[i + 1], t).normalize();
      ey.copy(up).addScaledVector(n, -n.dot(up)).normalize();
      ex.crossVectors(ey, n);
    };
    const out = new THREE.Group();
    out.name = badge.name;
    badge.traverse((o) => {
      if (!o.isMesh) return;
      const geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
      const pos = geo.attributes.position, nor = geo.attributes.normal;
      for (let i = 0; i < pos.count; i++) {
        frame(pos.getX(i));
        const y = pos.getY(i), z = pos.getZ(i) + lift;
        v.copy(P).addScaledVector(ey, y).addScaledVector(n, z);
        const nx = nor.getX(i), ny = nor.getY(i), nz = nor.getZ(i);
        pos.setXYZ(i, v.x, v.y, v.z);
        v.set(0, 0, 0).addScaledVector(ex, nx).addScaledVector(ey, ny).addScaledVector(n, nz).normalize();
        nor.setXYZ(i, v.x, v.y, v.z);
      }
      pos.needsUpdate = true; nor.needsUpdate = true;
      geo.computeBoundingBox(); geo.computeBoundingSphere();
      out.add(new THREE.Mesh(geo, o.material));
    });
    return out;
  }

  // =============================================================================================
  // FRONT
  // =============================================================================================
  const front = new THREE.Group();
  const frontR = new THREE.Group(); // right half, mirrored afterwards
  {
    // ---- grille: stacked horizontal slats (solid bars with depth), as on the real ZE4 ----
    // left/right limit (angle) of a convex (angle, y) polygon at height y
    const spanAt = (reg, y) => {
      const P = reg.pts;
      let lo = Infinity, hi = -Infinity;
      for (let k = 0; k < P.length; k++) {
        const [ax, ay] = P[k], [bx, by] = P[(k + 1) % P.length];
        if ((y - ay) * (y - by) > 0 || ay === by) continue;
        const a = ax + ((bx - ax) * (y - ay)) / (by - ay);
        lo = Math.min(lo, a); hi = Math.max(hi, a);
      }
      return Number.isFinite(lo) ? [lo, hi] : null;
    };
    // one slat: a bar swept along the surface line [a, y(a)], set back by `inset`.
    // profile [u (outwards), v (up)]: the top face rises towards the back, so each bar leans back
    // slightly, catches the light on top and throws a shadow on the bar below.
    const slat = (line, inset, profile, mat) => {
      const f = line.map(([a, y]) => nose(a, y, -inset)).filter(Boolean);
      if (f.length < 3) return null;
      // average normal of the whole line keeps the bar straight (no twist from single triangles)
      return new THREE.Mesh(sweep(f, profile, { closedProfile: true, smoothN: 8 }), mat);
    };
    const slatLine = (a0, a1, y0, y1 = y0, n = 26) => Array.from({ length: n }, (_, i) => {
      const t = i / (n - 1);
      return [a0 + (a1 - a0) * t, y0 + (y1 - y0) * t];
    });
    // main bar (gloss black with a dark-chrome front lip), thinner black bar set further back
    const barMain = [[0.0015, -0.0062], [0.0015, 0.0052], [-0.004, 0.0072], [-0.04, 0.0135], [-0.04, 0.0015], [-0.006, -0.0062]];
    const barLip = [[0.0028, -0.0016], [0.0028, 0.0042], [0.0002, 0.006], [0.0002, -0.0016]];
    const barBack = [[0, -0.0035], [0, 0.0035], [-0.03, 0.0095], [-0.03, 0.002]];
    // bars: gloss black that does not mirror the bright room (low metalness, some roughness);
    // only a thin dark-metal front lip catches a grey line, as on the real grille
    const slatEdge = new THREE.MeshStandardMaterial({ color: 0x3c4148, metalness: 0.9, roughness: 0.32 });
    const slatMat = new THREE.MeshStandardMaterial({ color: 0x0a0b0d, metalness: 0.05, roughness: 0.48 });
    const slatBack = new THREE.MeshStandardMaterial({ color: 0x040405, metalness: 0, roughness: 0.85 });

    const G = R.grille, gDepth = 0.075;
    const [gy0, gy1] = [Math.min(...G.pts.map((p) => p[1])), Math.max(...G.pts.map((p) => p[1]))];
    // 6 main bars over the full height (the photo shows 6 bright bar edges; the plate covers the
    // lower middle) and a thin black bar half way between each pair
    const NB = 6, pitch = (gy1 - gy0) / NB;
    for (let i = 0; i < NB; i++) {
      const y = gy0 + pitch * (i + 0.42);
      const s = spanAt(G, y);
      if (!s) continue;
      const line = slatLine(0, s[1] + 0.4, y);
      const m = slat(line, 0.007, barMain, slatMat);
      if (m) frontR.add(m);
      const lip = slat(line, 0.007, barLip, slatEdge);
      if (lip) frontR.add(lip);
      const yb = y + pitch * 0.5;
      const sb = spanAt(G, yb);
      if (sb && yb < gy1 - 0.008) {
        const b = slat(slatLine(0, sb[1] + 0.4, yb), 0.026, barBack, slatBack);
        if (b) frontR.add(b);
      }
    }
    // vertical carriers behind the bars
    for (const a of [6, 13]) {
      const v = pts([gy0 + 0.004, (gy0 + gy1) / 2, gy1 - 0.004].map((y) => nose(a, y, -0.05)?.p));
      if (v.length === 3) frontR.add(tube(v, 0.004, slatBack));
    }
    // dark back wall (in shadow) and the recess walls
    const { rows: gb } = polyRows(G, -gDepth, 4, 12);
    frontR.add(new THREE.Mesh(gridGeo(gb), voidMat));
    frontR.add(walls(G, gDepth, wallMat));
    frontR.add(tube(ring(G, halfOutline(G, 70), 0.003), 0.0065, piano));

    // dark, narrow horizontal opening under the plate (fine black slats deep inside)
    const S = R.slot, sDepth = 0.05;
    const { rows: sb } = polyRows(S, -sDepth, 3, 10);
    frontR.add(new THREE.Mesh(gridGeo(sb), voidMat));
    frontR.add(walls(S, sDepth, wallMat));
    frontR.add(tube(ring(S, halfOutline(S, 40), 0.002), 0.0045, piano));
    {
      const [sy0, sy1] = [Math.min(...S.pts.map((p) => p[1])), Math.max(...S.pts.map((p) => p[1]))];
      for (let i = 1; i <= 3; i++) {
        const y = sy0 + ((sy1 - sy0) * i) / 4;
        const s = spanAt(S, y);
        if (s) { const m = slat(slatLine(0, s[1] + 0.3, y), 0.02, barBack, slatMat); if (m) frontR.add(m); }
      }
    }

    // chrome wing bar over the grille, running out under the headlights
    // the bar dips under the inner end of each headlight and follows its lower edge outwards
    const H = R.head;
    const wing = spline2([[0, 0.657], [9, 0.655], [15, 0.651], [19, 0.636], [21, H.ylo(21.5) - 0.006], [27, H.ylo(27) - 0.007], [34, H.ylo(34) - 0.008]], 48);
    const wf = wing.map(([a, y]) => nose(a, y, 0.004)).filter(Boolean);
    frontR.add(new THREE.Mesh(sweep(wf, [[-0.004, -0.008], [0.006, -0.0075], [0.0095, 0], [0.006, 0.0075], [-0.004, 0.008]], { closedProfile: true, smoothN: 6 }), chrome));

    // corner intakes: satin-black surround, 4 slats parallel to the sloping top edge,
    // LED fog lamp (4 small square lenses) on the top slat
    const F = R.fog, fDepth = 0.045;
    const { rows: fb } = polyRows(F, -fDepth, 4, 10);
    frontR.add(new THREE.Mesh(gridGeo(fb), voidMat));
    frontR.add(walls(F, fDepth, wallMat));
    frontR.add(tube(ring(F, outline(F, 60), 0.003), 0.0065, satin, true));
    {
      // top edge of the intake runs from fogTop[0] (inner) to fogTop[1] (outer)
      const [[ia, iy], [oa, oy]] = FOG_TOP;
      const yTop = (a) => iy + ((oy - iy) * (a - ia)) / (oa - ia);
      const fy0 = Math.min(...F.pts.map((p) => p[1]));
      for (let i = 0; i < 4; i++) {
        const drop = 0.014 + i * 0.022;
        // slat line parallel to the top edge, clipped to the opening. The ends stop just inside the
        // satin surround (no overrun into the wall): the outer end sits on the flared bumper corner,
        // which wraps back, so any overrun there pokes out of the paint.
        const line = [];
        for (let k = 0; k <= 48; k++) {
          const a = ia - 1 + ((oa - ia + 2) * k) / 48;
          const y = yTop(a) - drop;
          if (y < fy0 + 0.008) continue;
          const s = spanAt(F, y);
          if (s && a >= s[0] + 0.35 && a <= s[1] - 0.45) line.push([a, y]);
        }
        if (line.length < 6) continue;
        // the bar follows the curving corner instead of running straight past it (a long normal
        // average keeps the inner-end direction and lets the outer end stick out). Normals come
        // from the path itself (plan tangent x up), which is smooth, rather than from single
        // triangles, which would make the bar wobble.
        const f = line.map(([a, y]) => nose(a, y, -0.01)).filter(Boolean);
        if (f.length < 6) continue;
        const ny = f.reduce((acc, h) => acc + h.n.y, 0) / f.length;
        const up = V(0, 1, 0);
        const frames = f.map((h, k) => {
          const t = f[Math.min(f.length - 1, k + 2)].p.clone().sub(f[Math.max(0, k - 2)].p).setY(0);
          const n = new THREE.Vector3().crossVectors(t, up).normalize();
          if (n.dot(h.n) < 0) n.negate();
          return { p: h.p, n: n.addScaledVector(up, ny).normalize() };
        });
        frontR.add(new THREE.Mesh(sweep(frames, barMain.map(([u, v]) => [u * 0.8, v * 0.75]), { closedProfile: true, smoothN: 1 }), slatMat));
        if (i === 0) {
          // 4 LED fog lamps sitting on the top slat, inner half
          for (const t of [0.34, 0.45, 0.56, 0.67]) {
            const a = oa + (ia - oa) * t;
            const h = nose(a, yTop(a) - drop + 0.009, -0.006);
            const h2 = nose(a + 0.5, yTop(a + 0.5) - drop + 0.009, -0.006);
            if (!h || !h2) continue;
            const led = new THREE.Group();
            const lens = new THREE.Mesh(new THREE.BoxGeometry(0.019, 0.0085, 0.005), ledWhite);
            const bez = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.011, 0.004), darkChrome);
            bez.position.z = -0.002;
            led.add(bez, lens);
            // local x along the slat, local z out of the surface
            const ex = h2.p.clone().sub(h.p).normalize();
            const ez = h.n.clone().addScaledVector(ex, -h.n.dot(ex)).normalize();
            led.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(ex, new THREE.Vector3().crossVectors(ez, ex), ez));
            led.position.copy(h.p);
            led.userData.lamp = true;
            frontR.add(led);
          }
        }
      }
    }
    // lower lip spoiler (piano black) under the bumper
    const lip = spline2([[0, 0.305], [15, 0.307], [28, 0.312], [38, 0.33], [46, 0.35]], 40)
      .map(([a, y]) => nose(a, y, -0.004)).filter(Boolean);
    if (lip.length > 4) {
      frontR.add(new THREE.Mesh(sweep(lip, [[0, 0.004], [0.028, 0.0], [0.034, -0.01], [0.022, -0.026], [-0.004, -0.028]], { closedProfile: true }), piano));
    }
    // bumper corner air-curtain groove is on the paint (see below); the hood ridges are in the loft
  }
  const frontBaked = bake(frontR);
  front.add(frontBaked, mirrored(frontBaked));

  // centre H emblem on the top of the grille: solid chrome frame + H with chamfered edges on a
  // recessed piano-black field, mounted on a black base that reaches back into the slats
  {
    const c = probe.front(0.588, 0, 0.0);
    const badge = hEmblem(0.106, { chrome: badgeChrome, black: badgeBlack, baseDepth: 0.024 });
    badge.position.copy(c.p).add(V(0.012, 0, 0));
    badge.lookAt(badge.position.clone().add(V(1, 0, 0)));
    front.add(badge);
  }
  // front plate on a piano-black holder over the lower middle of the grille
  {
    const PLATE_Y = 0.447; // plate centre (its lower edge overlaps the slot as on the real car)
    const c = probe.front(PLATE_Y, 0, 0.0);
    const holder = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.185, 0.355), piano);
    holder.position.set(c.p.x - 0.004, PLATE_Y, 0);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.167, 0.333), plateMat);
    back.position.set(c.p.x + 0.013, PLATE_Y, 0);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.33, 0.165), plateFace);
    face.rotation.y = Math.PI / 2;
    face.position.set(c.p.x + 0.0175, PLATE_Y, 0);
    front.add(holder, back, face);
  }
  body.add(front);

  // =============================================================================================
  // HEADLIGHTS (slim LED: DRL light guide, three projector modules, amber turn signal)
  // =============================================================================================
  const headR = new THREE.Group();
  {
    const H = R.head;
    const depth = 0.03;
    const { rows } = bandRows(H, -depth, 21.5, 59, 6, 44);
    headR.add(new THREE.Mesh(gridGeo(rows), housing));
    headR.add(walls(H, depth, housing, 100));
    // inner chrome reflector sweep in the lower half
    const { rows: refl } = bandRows(H, -depth + 0.006, 22, 47, 3, 30, 0.05, 0.42);
    headR.add(new THREE.Mesh(gridGeo(refl), darkChrome));
    // DRL light guide along the top edge, wrapping round the corner
    const drlLine = [];
    for (let a = 22; a <= 58.5; a += 1.5) {
      const h = nose(a, H.yhi(a) - 0.009, -0.01);
      if (h) drlLine.push(h.p);
    }
    headR.add(tube(drlLine, 0.0048, drl, false, 120));
    // a thin second guide under the projectors (signature "underline")
    const under = [];
    for (let a = 23; a <= 44; a += 1.5) {
      const h = nose(a, H.ylo(a) + 0.006, -0.012);
      if (h) under.push(h.p);
    }
    headR.add(tube(under, 0.0022, drl, false, 60));
    // three projector modules
    for (const a of [26.5, 32, 37.5]) {
      const y = (H.ylo(a) + H.yhi(a)) / 2 - 0.004;
      const h = nose(a, y, -0.016);
      if (!h) continue;
      const m = new THREE.Group();
      const cup = new THREE.Mesh(new THREE.LatheGeometry([[0.004, -0.012], [0.012, -0.009], [0.017, -0.004], [0.019, 0.002]].map(([r, z]) => new THREE.Vector2(r, z)), 28), chrome);
      cup.rotation.x = Math.PI / 2;
      m.add(cup);
      const lens = new THREE.Mesh(new THREE.SphereGeometry(0.0115, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), projLens);
      lens.rotation.x = Math.PI / 2;
      m.add(lens);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0175, 0.0022, 8, 32), drl);
      ring.position.z = 0.004;
      m.add(ring);
      const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.0205, 0.0018, 6, 32), darkChrome);
      bezel.position.z = 0.003;
      m.add(bezel);
      m.position.copy(h.p);
      m.lookAt(h.p.clone().add(h.n));
      headR.add(m);
    }
    // amber turn signal in the outer, lower part (with LED segments)
    const { rows: tr } = bandRows(H, -depth + 0.01, 45, 57.5, 2, 16, 0.08, 0.52);
    headR.add(new THREE.Mesh(gridGeo(tr), amber));
    for (let a = 45.8; a < 57.5; a += 1.6) {
      const p0 = nose(a, H.ylo(a) + (H.yhi(a) - H.ylo(a)) * 0.12, -depth + 0.012);
      const p1 = nose(a, H.ylo(a) + (H.yhi(a) - H.ylo(a)) * 0.48, -depth + 0.012);
      if (p0 && p1) headR.add(tube([p0.p, p1.p], 0.0012, darkChrome, false, 2));
    }
    // clear outer lens and its bezel
    const { rows: lens } = bandRows(H, 0.004, 21.5, 59, 6, 44);
    const lensMesh = new THREE.Mesh(gridGeo(lens), headLens);
    lensMesh.renderOrder = 3;
    lensMesh.userData.keep = true;
    headR.add(lensMesh);
    headR.add(tube(ring(H, outline(H, 100), 0.002), 0.0035, piano, true, 200));
  }
  const heads = new THREE.Group();
  const headBaked = bake(headR);
  heads.add(headBaked, mirrored(headBaked));
  part('headlight', heads, [2.28, 0.74, 0.58]);

  // =============================================================================================
  // HOOD (opens on its rear hinge); its two soft ridges are in the body loft
  // =============================================================================================
  const panels = new Map();
  const pivotAt = (hinge) => {
    const pivot = new THREE.Group();
    pivot.position.set(...hinge);
    const inner = new THREE.Group();
    inner.position.set(-hinge[0], -hinge[1], -hinge[2]);
    pivot.add(inner);
    car.add(pivot);
    return { pivot, inner };
  };
  {
    const hinge = [0.78, topAt(0.78) + 0.005, 0];
    const { pivot, inner } = pivotAt(hinge);
    const hood = new THREE.Group();
    hood.add(new THREE.Mesh(g.hood, paint));
    const hl = new THREE.Mesh(g.hood, lining);
    hl.userData.noGlow = true;
    hood.add(hl);
    // the two soft hood ridges are part of the loft surface itself (body.js hoodRelief), so they
    // belong to this panel and swing up with it
    part('engine', hood, [1.5, 0.98, 0], inner);
    panels.set('hood', { pivot, label: 'ボンネット', t: 0, target: 0, axis: V(0, 0, 1), angle: THREE.MathUtils.degToRad(40) });
    pivot.userData.panelId = 'hood';
  }
  // engine bay (visible when the hood is open)
  {
    const bay = new THREE.Group();
    const box = (w, h, d, mat, x, y, z) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      bay.add(m);
      return m;
    };
    const cyl = (r, h, mat, x, y, z, seg = 20) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), mat);
      m.position.set(x, y, z);
      bay.add(m);
      return m;
    };
    const black = new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.7, metalness: 0.2 });
    const alu = new THREE.MeshStandardMaterial({ color: 0x8d939a, roughness: 0.4, metalness: 0.8 });
    const white = new THREE.MeshStandardMaterial({ color: 0xd9dcd6, roughness: 0.5, transparent: true, opacity: 0.85 });
    const yellow = new THREE.MeshStandardMaterial({ color: 0xf2c012, roughness: 0.45 });
    const blue = new THREE.MeshStandardMaterial({ color: 0x2a62c9, roughness: 0.45 });
    const red = new THREE.MeshStandardMaterial({ color: 0xc8202a, roughness: 0.5 });
    const orange = new THREE.MeshStandardMaterial({ color: 0xff6a00, roughness: 0.5 });
    box(1.2, 0.02, 1.25, black, 1.45, 0.5, 0); // bay floor / undertray
    box(0.55, 0.3, 0.6, alu, 1.45, 0.62, 0.05); // engine block
    box(0.56, 0.06, 0.62, black, 1.45, 0.8, 0.05); // engine cover
    const label = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.1), new THREE.MeshStandardMaterial({ map: labelTexture('HYBRID'), roughness: 0.5, metalness: 0.4 }));
    label.rotation.set(-Math.PI / 2, 0, Math.PI / 2);
    label.position.set(1.45, 0.832, 0.05);
    bay.add(label);
    box(0.32, 0.16, 0.42, alu, 1.5, 0.76, -0.5); // power control unit
    for (const z of [-0.36, -0.44, -0.52, -0.6]) cyl(0.012, 0.3, orange, 1.32, 0.78, z, 8).rotation.z = Math.PI / 2; // HV cables
    box(0.24, 0.19, 0.17, black, 1.05, 0.72, -0.6); // 12V battery
    cyl(0.012, 0.02, red, 1.1, 0.82, -0.56);
    cyl(0.012, 0.02, black, 1.0, 0.82, -0.56);
    box(0.12, 0.12, 0.1, white, 1.92, 0.72, 0.52); // coolant reservoir
    cyl(0.025, 0.02, blue, 1.92, 0.79, 0.52);
    cyl(0.03, 0.03, blue, 1.95, 0.74, -0.62); // washer
    cyl(0.028, 0.025, yellow, 0.98, 0.82, 0.52); // brake fluid
    cyl(0.025, 0.02, yellow, 1.35, 0.84, 0.22); // oil filler
    const dip = cyl(0.008, 0.06, yellow, 1.6, 0.83, 0.32); // dipstick handle
    dip.rotation.z = 0.3;
    box(0.05, 0.05, 1.15, black, 2.05, 0.68, 0); // radiator support
    box(0.1, 0.05, 1.45, black, 0.86, 0.86, 0); // cowl
    for (const sd of [1, -1]) cyl(0.07, 0.08, black, 1.22, 0.76, sd * 0.66, 24); // strut tops
    box(0.3, 0.14, 0.24, black, 1.85, 0.72, -0.2); // air box
    part('engine', bake(bay));
  }

  // =============================================================================================
  // DOORS (cut from the shell along the shut lines; glass, handles and mirrors ride along)
  // =============================================================================================
  const mirrorGroups = [];
  const doorInners = {}; // door id -> group that swings with the door (window trims are added in SIDES)
  for (const [id, d] of Object.entries(DOORS)) {
    const { pivot, inner } = pivotAt(d.hinge);
    const door = new THREE.Group();
    const geo = subsetGeo(g.paint, (p) => d.paint.js(p));
    const m = new THREE.Mesh(geo, clipMaterial(paint.clone(), { keep: d.paint }));
    door.add(m);
    const trim = new THREE.Mesh(geo, clipMaterial(new THREE.MeshStandardMaterial({ color: 0x1d1f23, roughness: 0.8, side: THREE.BackSide }), { keep: d.paint }));
    trim.userData.noGlow = true;
    door.add(trim);
    // door handle: chrome pull with a dark recess under it
    const hx = d.front ? -0.14 : -0.93;
    const hy = creaseY(hx) + 0.038;
    const hp = probe.side(hx, hy, 0.0, d.sd);
    if (hp) {
      const handle = new THREE.Mesh(new THREE.CapsuleGeometry(0.014, 0.17, 4, 12), chrome);
      handle.rotation.z = Math.PI / 2;
      handle.scale.set(1, 1, 0.55);
      handle.position.copy(hp.p).addScaledVector(hp.n, 0.008);
      const recess = new THREE.Mesh(new THREE.CircleGeometry(0.03, 24), satin);
      recess.scale.set(2.9, 0.75, 1);
      recess.position.copy(hp.p).addScaledVector(hp.n, 0.0015);
      recess.position.y -= 0.006;
      recess.lookAt(recess.position.clone().add(hp.n));
      door.add(recess, handle);
      if (d.front) {
        // key-less entry button / key cylinder cover on the driver-side front handle
        const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.004, 12), satin);
        btn.rotation.x = Math.PI / 2;
        btn.position.copy(handle.position).add(V(0.075, 0, 0.004 * d.sd));
        door.add(btn);
      }
    }
    part('body', door, null, inner);
    // inner door trim (leather / stitched suede / armrest with switches / handle / pocket), swings with the door
    part('interior', bake(buildDoorTrim(d, probe, IM, beltAt, id === 'door_fr')), null, inner);
    // window glass moves with the door
    const gm = new THREE.Mesh(subsetGeo(g.side, (p) => d.glass.js(p)), clipMaterial(glassMat.clone(), { keep: d.glass }));
    gm.renderOrder = 2;
    part('side_window', gm, null, inner);
    panels.set(id, { pivot, label: d.label, t: 0, target: 0, axis: V(0, 1, 0), angle: THREE.MathUtils.degToRad(d.angle) });
    pivot.userData.panelId = id;
    if (d.front) mirrorGroups.push([inner, d.sd]);
    doorInners[id] = inner;
  }

  // =============================================================================================
  // TRUNK LID (with the gloss-black lip spoiler and the centre section of the tail lamp)
  // =============================================================================================
  const trunkHinge = [-1.9, topAt(-1.9), 0];
  const trunk = pivotAt(trunkHinge);
  {
    const lid = new THREE.Group();
    const geo = subsetGeo(g.paint, (p) => TRUNK.js(p));
    lid.add(new THREE.Mesh(geo, clipMaterial(paint.clone(), { keep: TRUNK, cut: [R.tail] })));
    const tl = new THREE.Mesh(geo, clipMaterial(lining.clone(), { keep: TRUNK }));
    tl.userData.noGlow = true;
    lid.add(tl);
    // duck-tail lip spoiler along the rear edge of the deck
    const sp = [];
    for (let z = -0.585; z <= 0.586; z += 0.039) {
      const h = probe.back(topAt(-2.33) - 0.012, z, 0) || probe.top(-2.33, z, 0);
      if (h) sp.push({ p: h.p, n: h.n });
    }
    // fixed axes: u = backwards, v = up
    lid.add(new THREE.Mesh(sweep(sp, [[-0.004, -0.004], [0.012, -0.004], [0.026, 0.008], [0.02, 0.016], [-0.03, 0.012]], { axes: [V(-1, 0, 0), V(0, 1, 0)] }), piano));
    // chrome garnish bar + H emblem + raised model lettering
    // The garnish is a low, rounded chrome strip clipped flat onto the lid: its back sits 1 mm into
    // the paint (no gap at the edges) and the crown stands 4 mm proud. Along this path (a rising =
    // +z) the sweep's v axis points down, so the profile runs bottom -> crown -> top to keep the
    // triangles facing outwards; the reverse order culled the outer faces and left only the flat
    // back face showing, which z-fought with the paint (the broken white streak under the badge).
    const gar = [];
    for (let a = -27; a <= 27; a += 3) { const h = tailP(a, 0.835, 0); if (h) gar.push(h); }
    const garProfile = [
      [-0.001, 0.0072], [0.0015, 0.0068], [0.003, 0.0055], [0.0038, 0.003], [0.004, 0],
      [0.0038, -0.003], [0.003, -0.0055], [0.0015, -0.0068], [-0.001, -0.0072],
    ];
    const garGeo = sweep(gar, garProfile);
    // close both ends of the strip with flat caps (otherwise the hollow section shows at an angle)
    {
      const M = garProfile.length, P = garGeo.attributes.position, N = P.count / M;
      const ring = (i) => Array.from({ length: M }, (_, j) => new THREE.Vector3().fromBufferAttribute(P, i * M + j));
      const mid = (r) => r.reduce((s, v) => s.add(v), new THREE.Vector3()).divideScalar(r.length);
      const pos = [], idx = [];
      for (const [i, inner] of [[0, 1], [N - 1, N - 2]]) {
        const r = ring(i), out = mid(r).sub(mid(ring(inner))), base = pos.length / 3;
        r.forEach((v) => pos.push(v.x, v.y, v.z));
        for (let j = 1; j < M - 1; j++) {
          const nrm = new THREE.Vector3().subVectors(r[j], r[0]).cross(new THREE.Vector3().subVectors(r[j + 1], r[0]));
          idx.push(...(nrm.dot(out) > 0 ? [base, base + j, base + j + 1] : [base, base + j + 1, base + j]));
        }
      }
      const caps = new THREE.BufferGeometry();
      caps.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      caps.setIndex(idx);
      caps.computeVertexNormals();
      lid.add(new THREE.Mesh(mergeGeometries([garGeo, caps]), chrome));
    }
    const bc = probe.back(0.885, 0, 0.0);
    if (bc) {
      const badge = hEmblem(0.088, { chrome: badgeChrome, black: badgeBlack, baseDepth: 0.006 });
      badge.position.copy(bc.p).addScaledVector(bc.n, 0.005);
      badge.lookAt(badge.position.clone().add(bc.n));
      lid.add(badge);
    }
    // Badges under the tail lamps, on the lid (they swing up with it), placed from photos of the
    // real car: "INSIGHT" under the LEFT lamp (z < 0), the HYBRID badge under the RIGHT lamp.
    // Both sit about one letter height under the lamp, with their outer end ~4-5 cm inside the
    // lid's side cut, and follow the curve of the lid.
    const BADGE_Y = 0.878;
    const lidHit = (zc) => (u) => probe.back(BADGE_Y, zc + u, 0);
    {
      // raised chrome letters, wide and slightly italic as on the real badge (about 165 x 21 mm)
      const name = chromeLettering('INSIGHT', 0.021, { chrome: badgeChrome, depth: 0.0022, stroke: 0.2, gap: 0.34, slant: 0.1, fit: 0.165 });
      const m = conform(name, lidHit(-0.472));
      if (m) { m.name = 'insightLettering'; lid.add(m); }
    }
    {
      // smaller than the fender badge (115 mm vs 135 mm)
      const hb = conform(hybridBadge(0.115, hybridMats), lidHit(0.49));
      if (hb) { hb.name = 'hybridBadgeRear'; lid.add(hb); }
    }
    // gooseneck hinges under the lid (they swing up with it, as in the photo of the open trunk)
    lid.add(gooseneckHinges(trunkHinge[0], trunkHinge[1], IM));
    part('body', lid, null, trunk.inner);
    panels.set('trunk', { pivot: trunk.pivot, label: 'トランク', t: 0, target: 0, axis: V(0, 0, 1), angle: THREE.MathUtils.degToRad(-72) });
    trunk.pivot.userData.panelId = 'trunk';
    // boot floor
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.03, 1.2), trunkMatMaterial()); // ribbed tray mat
    boot.position.set(-2.1, 0.62, 0);
    body.add(boot);
  }

  // =============================================================================================
  // TAIL LAMPS (from close-up photos of the real car): each side is one wedge-shaped unit split at
  // the trunk cut into a lid part and a body (corner) part. The top edge runs almost level, the
  // bottom edge climbs towards a pointed inner tip on the lid. Inside: a thick red light band along
  // the top and a double red band along the bottom over a dark smoked ground; a clear reverse lamp
  // in the middle of the lid part; in the corner part the bands join at the outer end (C shape)
  // round a red reflector, with the clear / amber turn signal above the upper band.
  // =============================================================================================
  {
    const T = R.tail;
    const A_TIP = T.stops[0][0], A_END = T.stops[T.stops.length - 1][0];
    const depth = 0.026;
    // angle where the lamp crosses the trunk cut (|z| = 0.6)
    let split = 35;
    for (let a = 25; a < 50; a += 0.1) { const h = tailP(a, (T.ylo(a) + T.yhi(a)) / 2, 0); if (h && Math.abs(h.p.z) >= 0.6) { split = a; break; } }
    const GAP = 0.25; // each part stops ~3 mm short of the cut, so nothing crosses it
    const lerp = (a, b, t) => a + (b - a) * THREE.MathUtils.clamp(t, 0, 1);
    const span = (a, a0, a1) => THREE.MathUtils.clamp((a - a0) / (a1 - a0), 0, 1);
    // strip between two height curves y0(a) .. y1(a); the middle row bulges forward by `bulge`
    // (a rounded light guide), `off` is the distance from the paint (negative = inside the lamp)
    const strip = (a0, a1, y0, y1, off, mat, bulge = 0, cols) => {
      const n = cols || Math.max(8, Math.round((a1 - a0) * 2.5));
      const rows = [];
      for (const [t, o] of [[0, off], [0.5, off + bulge], [1, off]]) {
        const row = [];
        for (let j = 0; j <= n; j++) {
          const a = a0 + ((a1 - a0) * j) / n;
          const lo = y0(a), hi = Math.max(lo + 0.0004, y1(a));
          const h = tailP(a, lo + (hi - lo) * t, o);
          row.push(h ? h.p : (row[j - 1] || V(0, lo, 0)).clone());
        }
        rows.push(row);
      }
      return new THREE.Mesh(gridGeo(rows), mat);
    };
    const tailBand = new THREE.MeshStandardMaterial({ color: 0x8a0610, emissive: 0xff0010, emissiveIntensity: 0.72, roughness: 0.5, envMapIntensity: 0.3 });
    const tailBand2 = new THREE.MeshStandardMaterial({ color: 0x600409, emissive: 0xd0000c, emissiveIntensity: 0.6, roughness: 0.5, envMapIntensity: 0.3 });
    lamp(tailBand, 0.12, 1.9);
    lamp(tailBand2, 0.1, 1.5);
    const smoke = new THREE.MeshStandardMaterial({ color: 0x050102, metalness: 0, roughness: 0.7, side: THREE.DoubleSide });
    const reflector = new THREE.MeshStandardMaterial({ color: 0x3c0509, emissive: 0x3a0008, emissiveIntensity: 0.5, metalness: 0.5, roughness: 0.25 });
    const clearLens = new THREE.MeshPhysicalMaterial({
      color: 0xffffff, metalness: 0, roughness: 0.03, clearcoat: 1, transparent: true, opacity: 0.1, depthWrite: false,
    });
    const reverseLamp = new THREE.MeshStandardMaterial({ color: 0xdfe3ea, emissive: 0x5a5e66, emissiveIntensity: 0.2, metalness: 0.9, roughness: 0.1 });
    const turnClear = new THREE.MeshStandardMaterial({ color: 0xd8d6d2, emissive: 0x3a3632, emissiveIntensity: 0.3, metalness: 0.8, roughness: 0.16 });
    const turnAmber = new THREE.MeshStandardMaterial({ color: 0xffa040, emissive: 0xff7000, emissiveIntensity: 0.55, roughness: 0.25, metalness: 0.35 });

    // band layout (heights in metres measured from the unit's top / bottom edge)
    const upperTop = (a) => T.yhi(a) - 0.004 - turnH(a);
    const upperW = (a) => lerp(0.009, 0.025, span(a, A_TIP, split)); // thick, thinning towards the tip
    const upperBot = (a) => Math.max(T.ylo(a) + 0.004, upperTop(a) - upperW(a));
    const lowA0 = (a) => T.ylo(a) + 0.004;
    const lowA1 = (a) => Math.min(upperBot(a) - 0.002, lowA0(a) + lerp(0.006, 0.017, span(a, A_TIP, split)));
    const lowB0 = (a) => lowA1(a) + 0.0035;
    const lowB1 = (a) => Math.min(upperBot(a) - 0.004, lowB0(a) + 0.008);
    // turn signal: a wedge above the upper band, growing towards the outer end of the corner part
    const turnH = (a) => (a <= split ? 0 : 0.034 * span(a, split + 0.5, 50) ** 0.8);

    const unit = (a0, a1, lid) => {
      const grp = new THREE.Group();
      // smoked back of the housing and the side walls (closed all round, also at the trunk cut)
      grp.add(strip(a0, a1, T.ylo, T.yhi, -depth, smoke));
      grp.add(walls(T, depth, smoke, 80, [a0, a1, true]));
      // clear outer lens
      const lens = strip(a0, a1, T.ylo, T.yhi, 0.003, clearLens);
      lens.renderOrder = 3;
      lens.userData.keep = true;
      grp.add(lens);
      const front = -depth + 0.008;
      if (lid) {
        // upper band right into the tip; the double lower band stops a little short of it
        grp.add(strip(a0, a1, upperBot, upperTop, front, tailBand, 0.005));
        grp.add(strip(a0 + 0.6, a1, lowA0, lowA1, front, tailBand, 0.004));
        grp.add(strip(a0 + 3.5, a1, lowB0, lowB1, front - 0.002, tailBand2, 0.003));
        // clear reverse lamp in the middle, pointed at its inner end
        const r0 = lerp(A_TIP, split, 0.42), r1 = a1 - 0.8;
        const rc = (a) => (lowB1(a) + upperBot(a)) / 2;
        const rh = (a) => Math.max(0, (upperBot(a) - lowB1(a)) / 2 - 0.004) * span(a, r0, r0 + 4) ** 0.7;
        grp.add(strip(r0, r1, (a) => rc(a) - rh(a), (a) => rc(a) + rh(a), front - 0.004, reverseLamp, 0.002));
        // dark red ground between the bands, outside the reverse lamp
        grp.add(strip(a0 + 0.3, a1, lowB1, upperBot, -depth + 0.003, reflector));
      } else {
        // C: upper and lower bands joined by a vertical band at the outer end
        const aC = a1 - 1.6;
        grp.add(strip(a0, aC + 0.4, upperBot, upperTop, front, tailBand, 0.005));
        grp.add(strip(a0, aC + 0.4, lowA0, lowA1, front, tailBand, 0.004));
        grp.add(strip(a0, aC - 0.8, lowB0, lowB1, front - 0.002, tailBand2, 0.003));
        grp.add(strip(aC, a1 - 0.25, lowA0, upperTop, front, tailBand, 0.004, 4));
        // faceted red reflector inside the C
        grp.add(strip(a0, aC, (a) => lowB1(a) - 0.001, (a) => upperBot(a) + 0.001, -depth + 0.011, reflector, 0, Math.round((aC - a0) * 5)));
        // turn signal above the upper band: clear, with the amber bulb area in its outer half
        const tLo = (a) => upperTop(a) + 0.002, tHi = (a) => T.yhi(a) - 0.003;
        const t0 = split + 1.2;
        grp.add(strip(t0, a1 - 0.3, tLo, tHi, front - 0.006, turnClear, 0.002));
        const am0 = lerp(t0, a1, 0.45), am1 = a1 - 2.5;
        const amc = (a) => (tLo(a) + tHi(a)) / 2, amh = (a) => Math.max(0, (tHi(a) - tLo(a)) / 2 - 0.006);
        grp.add(strip(am0, am1, (a) => amc(a) - amh(a), (a) => amc(a) + amh(a), front - 0.005, turnAmber, 0.002));
      }
      return grp;
    };
    // lid part: swings up with the trunk lid
    const lidBaked = bake(unit(A_TIP, split - GAP, true));
    const lidLamps = new THREE.Group();
    lidLamps.add(lidBaked, mirrored(lidBaked));
    part('taillight', lidLamps, null, trunk.inner);
    // body part: stays on the car
    const cornerBaked = bake(unit(split + GAP, A_END, false));
    const tails = new THREE.Group();
    tails.add(cornerBaked, mirrored(cornerBaked));
    // reflectors low on the bumper corners
    for (const sd of [1, -1]) {
      const h = probe.back(0.5, 0.64, 0.002);
      if (!h) continue;
      const r = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.022, 0.11), redDim);
      r.position.set(h.p.x, h.p.y, h.p.z * sd);
      r.rotation.y = -sd * Math.atan2(h.n.z, -h.n.x);
      tails.add(r);
    }
    part('taillight', tails, [-2.46, 1.0, 0.55]);
  }

  // =============================================================================================
  // REAR BUMPER: plate recess with plate lights, diffuser with fins, chrome lower garnish
  // =============================================================================================
  const rear = new THREE.Group();
  {
    const depth = 0.03;
    const rp = new THREE.Group();
    const { rows } = polyRows(R.rearPlate, -depth, 4, 8);
    rp.add(new THREE.Mesh(gridGeo(rows), paintPlain));
    rp.add(walls(R.rearPlate, depth, paintWall));
    rp.add(tube(ring(R.rearPlate, halfOutline(R.rearPlate), 0.0), 0.003, gapMat));
    const rpb = bake(rp);
    rear.add(rpb, mirrored(rpb));
    const c = probe.back(0.66, 0, -depth);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.167, 0.333), plateMat);
    back.position.set(c.p.x - 0.006, 0.66, 0);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.33, 0.165), plateFace);
    face.rotation.y = -Math.PI / 2;
    face.position.set(c.p.x - 0.0105, 0.66, 0);
    rear.add(back, face);
    // plate lights in the top of the recess
    const lights = new THREE.Group();
    for (const z of [-0.09, 0.09]) {
      const h = probe.back(0.745, z, -0.012);
      const l = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.006, 0.045), plateLight);
      l.position.set(h ? h.p.x : c.p.x, 0.75, z);
      lights.add(l);
    }
    part('taillight', lights);
    // diffuser: textured black valance across the bottom of the bumper, a flat undertray and fins
    const dif = new THREE.Group();
    const val = [];
    for (let a = 0; a <= 46; a += 2) { const h = tailP(a, 0.425, 0); if (h) val.push(h); }
    dif.add(new THREE.Mesh(sweep(val, [[-0.004, -0.03], [0.006, -0.03], [0.008, 0.028], [-0.004, 0.03]]), satin));
    const tray = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.012, 0.62), satin);
    tray.position.set(-2.2, 0.305, 0.31);
    dif.add(tray);
    for (const z of [0.06, 0.18, 0.3, 0.42]) {
      const h = probe.back(0.4, z, 0);
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.075, 0.006), piano);
      fin.position.set((h ? h.p.x : -2.37) + 0.1, 0.35, z);
      dif.add(fin);
    }
    // chrome lower garnish line across the bumper
    const gl = [];
    for (let a = -40; a <= 40; a += 2.5) { const h = tailP(a, 0.452, 0.002); if (h) gl.push(h); }
    rear.add(new THREE.Mesh(sweep(gl, [[-0.002, -0.0045], [0.0035, -0.004], [0.0045, 0], [0.0035, 0.004], [-0.002, 0.0045]]), chrome));
  }
  body.add(rear);

  // =============================================================================================
  // SIDES: sills, window trims, B/C pillar appliques, shut lines, side markers
  // =============================================================================================
  const sideR = new THREE.Group();
  {
    // gloss-black side sill garnish along the bottom of the doors
    const sill = [];
    for (let x = -0.96; x <= 0.97; x += 0.06) { const h = probe.side(x, 0.335, 0); if (h) sill.push(h); }
    sideR.add(new THREE.Mesh(sweep(sill, [[-0.004, -0.045], [0.01, -0.044], [0.016, -0.03], [0.012, 0.0], [-0.004, 0.006]], { axes: [V(0, 0, 1), V(0, 1, 0)] }), piano));
    // window surround: chrome lower beltline, chrome upper frame, black inner seal, and the
    // gloss-black B pillar / quarter-glass appliques. The surround is cut at the door shut lines
    // (x = -0.36 front|rear, x = -1.1 rear|quarter): each door carries its own piece of the frame,
    // moulding and pillar applique, so they swing open with the door glass; only the part round
    // the fixed quarter glass stays on the body.
    const dlo = dloOutline(56);
    const fix = (arr, off) => arr.map((p) => V(p.x, p.y, p.z + off));
    const GAP = 0.004; // each piece stops 4 mm short of the shut line
    const SEGS = { door_f: [-0.36 + GAP, 9], door_r: [-1.1 + GAP, -0.36 - GAP], body: [-9, -1.1 - GAP] };
    // part of a polyline (ordered by x) between x = a and x = b, with exact end points
    const clipX = (pts, a, b) => {
      const out = [];
      const at = (p, q, x) => p.clone().lerp(q, (x - p.x) / (q.x - p.x));
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i], q = pts[i + 1];
        // drop samples right next to a cut (an uneven spacing would kink the spline)
        if (p.x >= a + 0.006 && p.x <= b - 0.006) out.push(p.clone());
        else if (p.x >= a && p.x <= b && (i === 0 || i === pts.length - 1)) out.push(p.clone());
        if (q) for (const x of [a, b]) if ((p.x - x) * (q.x - x) < 0) out.push(at(p, q, x));
      }
      return out.sort((u, v) => u.x - v.x);
    };
    // open tube with rounded end caps (the cut ends are visible at the shut gaps)
    const trimTube = (pts, r, mat) => {
      const grp = new THREE.Group();
      if (pts.length < 2) return grp;
      grp.add(tube(pts, r, mat, false, Math.max(8, pts.length * 3)));
      for (const p of [pts[0], pts[pts.length - 1]]) {
        const cap = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 6), mat);
        cap.position.copy(p);
        cap.scale.set(0.45, 1, 1);
        grp.add(cap);
      }
      return grp;
    };
    // gloss-black applique over the pillar between x = a and x = b, following the glass curvature
    const applique = (a, b) => {
      const rows = [];
      for (let i = 0; i <= 8; i++) {
        const row = [];
        for (const x of [a, (a + b) / 2, b]) {
          const lo = dlo.lower.reduce((p, q) => (Math.abs(q.x - x) < Math.abs(p.x - x) ? q : p));
          const hi = dlo.upper.reduce((p, q) => (Math.abs(q.x - x) < Math.abs(p.x - x) ? q : p));
          const y = lo.y + (hi.y - lo.y) * (i / 8);
          const h = probe.side(x, y, 0.004);
          row.push(h ? h.p : V(x, y, lo.z));
        }
        rows.push(row);
      }
      return new THREE.Mesh(gridGeo(rows), piano);
    };
    const surround = {};
    for (const [k, [a, b]] of Object.entries(SEGS)) {
      const grp = new THREE.Group();
      grp.add(trimTube(clipX(fix(dlo.lower, 0.012), a, b), 0.0085, chrome));
      grp.add(trimTube(clipX(fix(dlo.upper, 0.009), a, b), 0.0068, chrome));
      const seal = clipX(fix(dlo.upper, -0.002).map((p) => V(p.x, p.y - 0.012, p.z)), a, b);
      if (seal.length > 1) grp.add(tube(seal, 0.004, gapMat, false, Math.max(8, seal.length * 3)));
      surround[k] = grp;
    }
    // B pillar applique [-0.42, -0.25]: the front door sash carries the part behind the front glass,
    // the rear door the part in front of the rear glass. The quarter-glass divider stays on the body.
    const [[bA, bB], [qA, qB]] = GLASS.pillars;
    surround.door_f.add(applique(-0.36 + GAP, bB + 0.004));
    surround.door_r.add(applique(bA - 0.004, -0.36 - GAP));
    surround.body.add(applique(qA - 0.004, qB + 0.004));
    sideR.add(surround.body);
    for (const [k, sfx] of [['door_f', 'f'], ['door_r', 'r']]) {
      const baked = bake(surround[k]);
      part('body', baked, null, doorInners[`door_${sfx}r`]);
      part('body', mirrored(baked), null, doorInners[`door_${sfx}l`]);
    }
    // shut lines of the doors (thin dark gaps)
    const vline = (x, y0, y1) => {
      const l = [];
      for (let y = y0; y <= y1 + 1e-6; y += 0.03) { const h = probe.side(x, y, 0.0004); if (h) l.push(h.p); }
      return l;
    };
    const gap = (l) => { if (l.length > 1) sideR.add(tube(l, 0.0022, gapMat, false, l.length * 2)); };
    gap(vline(0.7, 0.33, beltAt(0.7) + 0.03));
    gap(vline(-0.36, 0.33, beltAt(-0.36) + 0.03));
    const yArc = 0.32 + Math.sqrt(0.2304 - 0.25 ** 2);
    const rl = vline(-1.1, yArc, beltAt(-1.1) + 0.03).reverse();
    for (let t = Math.atan2(yArc - 0.32, 0.25); t > -0.02; t -= 0.06) {
      const h = probe.side(-1.35 + 0.48 * Math.cos(t), 0.32 + 0.48 * Math.sin(t), 0.0004);
      if (h) rl.push(h.p);
    }
    gap(rl);
    // side turn-signal repeater is in the mirror; small black marker at the front fender vent
  }
  const sideBaked = bake(sideR);
  body.add(sideBaked, mirrored(sideBaked));

  // trunk and hood shut lines
  {
    const lines = new THREE.Group();
    const gapTube = (l) => { if (l.length > 1) lines.add(tube(l, 0.0022, gapMat, false, l.length * 2)); };
    for (const sd of [1, -1]) {
      const l = [];
      for (let x = -1.905; x >= -2.3; x -= 0.03) { const h = probe.top(x, sd * 0.6, 0.0004); if (h) l.push(h.p); }
      for (let y = topAt(-2.33) - 0.03; y >= 0.8; y -= 0.02) { const h = probe.back(y, sd * 0.6, 0.0004); if (h) l.push(h.p); }
      gapTube(l);
    }
    const across = [];
    for (let z = -0.6; z <= 0.601; z += 0.04) { const h = probe.back(0.8, z, 0.0004); if (h) across.push(h.p); }
    gapTube(across);
    const deck = [];
    for (let z = -0.6; z <= 0.601; z += 0.04) { const h = probe.top(-1.905, z, 0.0004); if (h) deck.push(h.p); }
    gapTube(deck);
    for (const chain of boundaryChains(g.hood)) {
      const l = chain.filter((_, i) => i % 2 === 0);
      // skip the edge hidden under the cowl at the base of the windshield
      if (l.every((p) => p.x < 0.8)) continue;
      gapTube(l.map((p) => p.clone().add(V(0, 0.0005, 0))));
    }
    body.add(lines);
  }

  // =============================================================================================
  // ROOF: shark-fin antenna and roof drip mouldings
  // =============================================================================================
  {
    const roof = new THREE.Group();
    const fin = new THREE.Shape();
    fin.moveTo(0, 0); fin.lineTo(0.17, 0); fin.quadraticCurveTo(0.03, 0.02, 0.012, 0.062); fin.quadraticCurveTo(0.0, 0.065, -0.005, 0.05); fin.closePath();
    const fg = new THREE.ExtrudeGeometry(fin, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.008, bevelSegments: 4, curveSegments: 12 });
    fg.translate(0, 0, -0.015);
    const fm = new THREE.Mesh(fg, piano);
    const ft = probe.top(-1.0, 0, 0);
    fm.position.set(ft.p.x, ft.p.y - 0.004, 0);
    // shape runs from the tall rear end (x = 0) to the low front tip (x = 0.17)
    fm.position.x -= 0.06;
    roof.add(fm);
    for (const sd of [1, -1]) {
      const l = [];
      for (let x = -0.95; x <= 0.2; x += 0.05) {
        const h = probe.top(x, sd * 0.56, 0.0015);
        if (h) l.push(h.p);
      }
      roof.add(tube(l, 0.0032, gapMat, false, 60));
    }
    body.add(roof);
  }

  // fuel lid on the left rear quarter (conforming disc with its shut line)
  {
    const fuel = new THREE.Group();
    const cx = -1.72, cy = 0.86, rx = 0.098, ry = 0.085;
    const rows = [];
    for (let i = 0; i <= 6; i++) {
      const row = [];
      for (let j = 0; j <= 24; j++) {
        const t = (j / 24) * Math.PI * 2, r = i / 6;
        const h = probe.side(cx + Math.cos(t) * rx * r, cy + Math.sin(t) * ry * r, 0.0012, -1);
        row.push(h.p);
      }
      rows.push(row);
    }
    fuel.add(new THREE.Mesh(gridGeo(rows), paintPlain));
    fuel.add(tube(rows[6].slice(0, 24), 0.0018, gapMat, true, 72));
    const hit = new THREE.Mesh(new THREE.CircleGeometry(0.16, 32), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
    const c = probe.side(cx, cy, 0.008, -1);
    hit.scale.x = 1.2;
    hit.position.copy(c.p);
    hit.lookAt(c.p.clone().add(c.n));
    fuel.add(hit);
    part('fuel', fuel, [c.p.x, c.p.y + 0.05, c.p.z - 0.12]);
  }

  // merge all trims of the body into one mesh per material (keeps the draw calls low on phones)
  {
    const extras = new THREE.Group();
    for (const c of [...body.children]) if (!c.userData.shell) extras.add(c);
    body.add(bake(extras));
  }
  // HYBRID badge on the LEFT front fender only (as on the owner's car): between the wheel arch
  // and the front door shut line (x = 0.7), its rear end ~9 cm ahead of the door, about 6.5 cm
  // under the fender character line. Measured from a side photo of the real car.
  {
    const xc = 0.858, yc = creaseY(0.858) - 0.065;
    // badge local +x = towards the rear on the left side
    const hb = conform(hybridBadge(0.135, hybridMats), (u) => probe.side(xc - u, yc, 0, -1));
    if (hb) { hb.name = 'hybridBadgeSide'; body.add(hb); }
  }
  part('body', body, [-0.4, 0.62, 1.0]);

  // ---- glass & panels that can be tapped ----
  part('interior', new THREE.Mesh(g.roof, paint), [-0.5, 1.48, 0]);
  const hd = new THREE.Mesh(g.roof, headliner);
  hd.userData.noGlow = true;
  part('interior', hd);
  const ws = new THREE.Mesh(g.windshield, glassMat);
  ws.renderOrder = 2;
  part('windshield', ws, [0.47, 1.2, 0]);
  const rw = new THREE.Mesh(g.rear, glassMat);
  rw.renderOrder = 2;
  part('rear_window', rw, [-1.4, 1.3, 0]);
  const sw = new THREE.Mesh(g.side, clipMaterial(glassMat.clone(), { cut: doorGlassCuts }));
  sw.renderOrder = 2;
  part('side_window', sw, [-0.4, 1.12, 0.86]);
  // ---- wipers (resting at the base of the windshield) ----
  {
    const wipers = new THREE.Group();
    for (const [z, len] of [[0.36, 0.62], [-0.22, 0.5]]) {
      const base = probe.top(0.79, z, 0.012);
      if (!base) continue;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, len), satin);
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.014, len * 0.95), satin);
      const grp = new THREE.Group();
      arm.position.set(0.0, 0.006, -len / 2);
      blade.position.set(-0.016, 0.0, -len / 2 + 0.02);
      const pivotCap = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.022, 16), satin);
      grp.add(arm, blade, pivotCap);
      grp.position.copy(base.p);
      grp.rotation.set(0, 0.12, -0.12);
      wipers.add(grp);
    }
    // cowl top panel
    const cowl = [];
    for (let z = -0.8; z <= 0.801; z += 0.08) { const h = probe.top(0.775, z, 0.002); if (h) cowl.push(h); }
    wipers.add(new THREE.Mesh(sweep(cowl, [[0, -0.035], [0.006, -0.03], [0.008, 0.02], [0, 0.03]], { axes: [V(0, 1, 0), V(1, 0, 0)] }), satin));
    part('windshield', wipers);
  }

  // ---- rear-view mirror and dash cam at the top of the windshield ----
  // The mirror hangs on a short stem from a base bonded to the glass just under the roof edge
  // (centre of the car), its glass turned to the driver so that it shows the rear window; the
  // glass is a real planar mirror in seated mode (js/mirror.js). The dash cam is bonded to the
  // glass above the mirror's driver-side end (as marked in the owner's screenshot), lens forward.
  let rearMirror = null;
  {
    const glassAt = (x, z) => probe.top(x, z, 0); // windshield surface { p, n } (n: outward / up)
    const onGlass = (obj, x, z, drop = 0) => {
      // places obj on the inside of the glass: local y = glass normal, local x = up the slope
      const h = glassAt(x, z);
      const n = h.n.clone().normalize();
      const up = V(-1, 0, 0).addScaledVector(n, -V(-1, 0, 0).dot(n)).normalize(); // towards the roof
      obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(up, n, up.clone().cross(n)));
      obj.position.copy(h.p).addScaledVector(n, -drop);
      return h;
    };
    const black = new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.55, metalness: 0.1 });
    const at = (m, x, y, z) => { m.position.set(x, y, z); return m; };
    const rvm = new THREE.Group();
    rvm.name = 'rearViewMirror';
    // mount on the glass (centre, just under the roof edge)
    const mount = new THREE.Group();
    const mh = onGlass(mount, 0.205, 0, 0.004);
    mount.add(new THREE.Mesh(roundBox(0.05, 0.008, 0.032, 0.004), black));
    rvm.add(mount);
    // mirror head: centre below / behind the mount, glass facing the driver's eye and the rear window
    const C = V(0.16, 1.262, 0);
    const eye = V(-0.27, 1.13, 0.37), rear = V(-1.9, 1.2, 0); // aimed at the middle of the rear window
    const N = eye.clone().sub(C).normalize().add(rear.clone().sub(C).normalize()).normalize();
    const B = V(0, 1, 0).addScaledVector(N, -N.y).normalize();
    const A = B.clone().cross(N).normalize();
    const head = new THREE.Group();
    head.position.copy(C);
    head.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(A, B, N));
    rvm.add(head);
    const W = 0.255, H = 0.068, R = 0.021;
    // housing: rounded slab with a domed back, slightly larger than the glass
    head.add(at(new THREE.Mesh(roundBox(W + 0.012, H + 0.012, 0.022, 0.009), black), 0, 0, -0.011));
    head.add(at(new THREE.Mesh(roundBox(W - 0.05, H - 0.012, 0.03, 0.012), black), 0, 0.002, -0.02));
    // glass (rounded rectangle) — the live reflection
    const sh2 = new THREE.Shape();
    sh2.moveTo(-W / 2 + R, -H / 2); sh2.lineTo(W / 2 - R, -H / 2); sh2.quadraticCurveTo(W / 2, -H / 2, W / 2, -H / 2 + R);
    sh2.lineTo(W / 2, H / 2 - R); sh2.quadraticCurveTo(W / 2, H / 2, W / 2 - R, H / 2);
    sh2.lineTo(-W / 2 + R, H / 2); sh2.quadraticCurveTo(-W / 2, H / 2, -W / 2, H / 2 - R);
    sh2.lineTo(-W / 2, -H / 2 + R); sh2.quadraticCurveTo(-W / 2, -H / 2, -W / 2 + R, -H / 2);
    rearMirror = new PlanarMirror(new THREE.ShapeGeometry(sh2, 6), { idleMaterial: mirrorGlass, width: 640 });
    rearMirror.mesh.position.z = 0.0012;
    rearMirror.mesh.userData.noGlow = true;
    head.add(rearMirror.mesh);
    // stem: from the mount down to the back of the housing (ball joint at its end)
    head.updateMatrix();
    const back = V(0, 0.006, -0.03).applyMatrix4(head.matrix);
    const top = mh.p.clone().addScaledVector(mh.n, -0.008);
    const stemLen = top.distanceTo(back);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.008, stemLen, 12), black);
    stem.position.copy(top).add(back).multiplyScalar(0.5);
    stem.quaternion.setFromUnitVectors(V(0, 1, 0), top.clone().sub(back).normalize());
    rvm.add(stem);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.011, 14, 10), black);
    ball.position.copy(back);
    rvm.add(ball);
    part('interior', rvm);

    // dash cam: bracket on the glass, small body hanging under it, lens through the glass
    const cam = new THREE.Group();
    cam.name = 'dashCam';
    onGlass(cam, 0.2, 0.112, 0.003);
    // in cam space: x = up the glass, y = glass normal (outward), z = across
    cam.add(at(new THREE.Mesh(roundBox(0.036, 0.006, 0.03, 0.003), black), 0, -0.003, 0)); // bonded bracket
    const body = new THREE.Group();
    body.position.set(-0.026, -0.018, 0);
    cam.add(body);
    // body: ~6 cm wide, 4.5 cm tall, 3 cm deep (local box in cam space, leaning with the glass)
    body.add(new THREE.Mesh(roundBox(0.046, 0.03, 0.062, 0.008), black));
    // lens on the face towards the glass: barrel, glass and a thin silver ring
    const lens = new THREE.Group();
    lens.position.set(-0.004, 0.0145, 0.012);
    body.add(lens);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0095, 0.011, 0.006, 24), black);
    barrel.position.y = 0.002;
    lens.add(barrel);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0085, 0.0012, 8, 28), new THREE.MeshStandardMaterial({ color: 0xb8bec6, metalness: 1, roughness: 0.25 }));
    ring.rotation.x = Math.PI / 2; ring.position.y = 0.0052;
    lens.add(ring);
    const lensGlass = new THREE.Mesh(new THREE.CircleGeometry(0.0072, 24), new THREE.MeshPhysicalMaterial({ color: 0x0a1424, roughness: 0.05, metalness: 0.3, clearcoat: 1 }));
    lensGlass.rotation.x = -Math.PI / 2; lensGlass.position.y = 0.0054;
    lens.add(lensGlass);
    // back (cabin side): small screen and a red recording LED
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.03, 0.04), new THREE.MeshStandardMaterial({ color: 0x05070a, roughness: 0.15, metalness: 0.2 }));
    scr.rotation.x = Math.PI / 2; scr.position.set(0, -0.0152, 0.0);
    body.add(scr);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.0016, 8, 6), new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff2020, emissiveIntensity: 1.2 }));
    led.position.set(0.017, -0.0152, -0.025);
    body.add(led);
    part('dashcam', cam);
    // generous invisible tap area round the camera
    cam.updateMatrixWorld(true);
    const hitC = body.getWorldPosition(V(0, 0, 0));
    const camHit = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
    camHit.position.copy(hitC);
    camHit.userData.noGlow = true;
    part('dashcam', camHit, [hitC.x - 0.02, hitC.y + 0.03, hitC.z]);
  }

  // =============================================================================================
  // DOOR MIRRORS (gloss-black caps with LED turn-signal strip) — ride on the front doors
  // =============================================================================================
  for (const [inner, sd] of mirrorGroups) {
    const m = new THREE.Group();
    const bx = 0.47, by = beltAt(0.47) + 0.012;
    const base = probe.side(bx, by, 0, 1);
    const z0 = base.p.z;
    // sail mount on the door
    const sail = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.05, 0.05), piano);
    sail.position.set(bx - 0.01, by + 0.015, z0 + 0.012);
    m.add(sail);
    const armM = new THREE.Mesh(new THREE.CapsuleGeometry(0.018, 0.07, 4, 10), piano);
    armM.rotation.x = Math.PI / 2;
    armM.position.set(bx - 0.02, by + 0.045, z0 + 0.06);
    m.add(armM);
    // housing: half ellipsoid facing forward, flat glass face backward
    const hc = V(bx - 0.035, by + 0.1, z0 + 0.15);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(1, 36, 20, 0, Math.PI), piano);
    cap.rotation.y = Math.PI / 2; // dome towards +X
    cap.scale.set(0.125, 0.07, 0.085);
    cap.position.copy(hc);
    m.add(cap);
    const rimGeo = new THREE.TorusGeometry(1, 0.06, 8, 48);
    const rim = new THREE.Mesh(rimGeo, piano);
    rim.rotation.y = Math.PI / 2;
    rim.scale.set(0.125, 0.07, 0.125);
    rim.position.copy(hc);
    m.add(rim);
    const glass = new THREE.Mesh(new THREE.CircleGeometry(1, 40), mirrorGlass);
    glass.rotation.y = -Math.PI / 2;
    glass.scale.set(0.118, 0.064, 1);
    glass.position.copy(hc).add(V(-0.004, 0, 0));
    m.add(glass);
    // LED repeater along the lower front edge of the cap
    const led = [];
    const el = -0.5;
    for (let az = -0.75; az <= 1.45; az += 0.1) {
      led.push(V(hc.x + Math.cos(el) * Math.cos(az) * 0.086, hc.y + Math.sin(el) * 0.071, hc.z + Math.cos(el) * Math.sin(az) * 0.126));
    }
    m.add(tube(led, 0.0035, amber, false, 40));
    const mm = bake(m);
    const placed = sd > 0 ? mm : mirrored(mm);
    part('mirror', placed, null, inner);
  }
  // marker for the mirror part (anchor only)
  part('mirror', new THREE.Group(), [0.48, 1.17, 1.07]);

  // =============================================================================================
  // INTERIOR (seen through the glass and the open doors) — js/interior.js, from photos of the car
  // =============================================================================================
  let power = null;
  {
    const { cabin, screens, power: pw, controls, redraw } = buildCabin(IM, { envMap });
    part('interior', bake(cabin));
    // the screens stay separate meshes: they light up when the POWER switch is pressed.
    // The navigation screen is also a control (tap: CarPlay <-> map, in driver mode)
    for (const s of screens) part(s.mesh === controls.nav ? 'ctl-nav' : 'interior', s.mesh);
    // the POWER switch and the cockpit controls have their own tap targets (no record panel);
    // they only work from the driver's seat (CarViewer driver mode)
    part('power-switch', pw.switchGroup);
    part('ctl-ac', controls.ac.group);
    part('interior', controls.ac.led);
    for (const [g, k] of Object.entries(controls.gears)) part(`ctl-gear-${g}`, k.key);
    part('ctl-epb', controls.epb.key);
    power = { ...pw, screens, controls, redraw };
  }

  // =============================================================================================
  // WHEELS: 235/45R18 tyre with tread and sidewall lettering, 10 Y-spoke alloy, disc and caliper
  // =============================================================================================
  // wheel-arch liners so the arches do not look into the body
  {
    const liners = new THREE.Group();
    const geo = new THREE.CylinderGeometry(0.4, 0.4, 0.27, 40, 1, true, -Math.PI * 0.5, Math.PI);
    for (const x of [WHEELS.x, -WHEELS.x]) {
      for (const sd of [1, -1]) {
        const l = new THREE.Mesh(geo, darkMat);
        l.rotation.x = -Math.PI / 2; // open half-cylinder over the wheel
        l.position.set(x, 0.29, sd * 0.7);
        l.userData.noGlow = true;
        liners.add(l);
      }
    }
    part('body', liners);
  }
  const wheelProto = bake(buildWheel());
  const wheelDefs = [['tire_fl', WHEELS.x, -1], ['tire_fr', WHEELS.x, 1], ['tire_rl', -WHEELS.x, -1], ['tire_rr', -WHEELS.x, 1]];
  const wheels = [];
  for (const [id, x, sd] of wheelDefs) {
    const w = wheelProto.clone();
    if (sd < 0) w.scale.z = -1;
    w.position.set(x, WHEELS.r, sd * 0.79);
    wheels.push(w);
    part(id, w, [x, WHEELS.r + 0.05, sd * 1.04]);
  }

  return { panels, wheels, paint, power, rearMirror };
}

// 18-inch wheel: face on +Z (mirrored for the left side)
function buildWheel() {
  const g = new THREE.Group();
  const rimR = 0.2286, outerR = 0.3344, hw = 0.1175;
  // ---- tyre: lathe of the cross-section (radius, axial) ----
  const prof = [];
  prof.push([rimR + 0.004, -hw * 0.86], [rimR + 0.018, -hw * 0.99], [rimR + (outerR - rimR) * 0.5, -hw * 1.04], [outerR - 0.022, -hw * 0.98], [outerR - 0.006, -hw * 0.86]);
  for (let i = 0; i <= 24; i++) prof.push([outerR, -hw * 0.8 + (hw * 1.6 * i) / 24]);
  prof.push([outerR - 0.006, hw * 0.86], [outerR - 0.022, hw * 0.98], [rimR + (outerR - rimR) * 0.5, hw * 1.04], [rimR + 0.018, hw * 0.99], [rimR + 0.004, hw * 0.86]);
  const tyreGeo = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 96);
  const bump = treadBump();
  bump.repeat.set(3, 1);
  // lathe uv: u around, v along the profile; the tread occupies the middle of v
  const tyreMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.9, bumpMap: bump, bumpScale: 4 });
  const tyre = new THREE.Mesh(tyreGeo, tyreMat);
  tyre.rotation.x = Math.PI / 2; // lathe axis Y -> Z
  g.add(tyre);
  // tyre UVs: rotate so the bump texture's long axis runs around the tyre
  {
    const uv = tyreGeo.attributes.uv;
    for (let i = 0; i < uv.count; i++) { const u = uv.getX(i), v = uv.getY(i); uv.setXY(i, u, (v - 5 / 34) / (24 / 34)); }
  }
  // sidewall lettering (outer face)
  const lettering = new THREE.Mesh(
    new THREE.RingGeometry(rimR + 0.022, outerR - 0.024, 96, 1),
    new THREE.MeshStandardMaterial({
      map: sidewallTexture([['235/45R18  94W', -Math.PI * 0.62, 54], ['RADIAL  TUBELESS', Math.PI * 0.35, 40]]),
      transparent: true, roughness: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    }),
  );
  lettering.position.z = hw * 1.045;
  g.add(lettering);

  // ---- alloy ----
  const face = new THREE.MeshStandardMaterial({ color: 0xc9ced4, metalness: 1, roughness: 0.2 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1d2024, metalness: 0.7, roughness: 0.38 });
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(rimR - 0.004, rimR - 0.004, hw * 1.75, 64, 1, true), dark);
  barrel.material.side = THREE.DoubleSide;
  barrel.rotation.x = Math.PI / 2;
  g.add(barrel);
  const inner = new THREE.Mesh(new THREE.CircleGeometry(rimR, 48), dark);
  inner.position.z = -hw * 0.8;
  g.add(inner);
  const lip = new THREE.Mesh(new THREE.TorusGeometry(rimR - 0.002, 0.008, 8, 72), face);
  lip.position.z = hw * 0.88;
  g.add(lip);
  // 10 Y-spokes as one extruded shape: machined faces (bright) and dark sides
  const shapes = [];
  const pol = (r, a) => new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r);
  for (let i = 0; i < 10; i++) {
    const b = (i / 10) * Math.PI * 2;
    const s = new THREE.Shape();
    const rh = 0.062, rs = 0.118, rr = rimR - 0.008;
    const pts = [
      pol(rh, b - 0.13), pol(rs, b - 0.075), pol(rr, b - 0.135), pol(rr, b - 0.075), pol(rs + 0.022, b - 0.012),
      pol(rs + 0.022, b + 0.012), pol(rr, b + 0.075), pol(rr, b + 0.135), pol(rs, b + 0.075), pol(rh, b + 0.13),
    ];
    s.moveTo(pts[0].x, pts[0].y);
    for (const p of pts.slice(1)) s.lineTo(p.x, p.y);
    s.closePath();
    shapes.push(s);
  }
  const spokeGeo = new THREE.ExtrudeGeometry(shapes, { depth: 0.024, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.003, bevelSegments: 1, curveSegments: 1 });
  // dish the spokes: push the outer ends back slightly
  {
    const p = spokeGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const r = Math.hypot(p.getX(i), p.getY(i));
      p.setZ(i, p.getZ(i) - 0.03 * Math.max(0, (r - 0.06) / 0.17) ** 1.4);
    }
    spokeGeo.computeVertexNormals();
  }
  // ExtrudeGeometry makes a lid group (0) and a side group (1) per shape: split by material index
  for (const [i, mat] of [[0, face], [1, dark]]) {
    const sub = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'uv']) {
      const a = spokeGeo.attributes[k];
      const parts = spokeGeo.groups.filter((gr) => gr.materialIndex === i)
        .map((gr) => a.array.slice(gr.start * a.itemSize, (gr.start + gr.count) * a.itemSize));
      const arr = new Float32Array(parts.reduce((n, q) => n + q.length, 0));
      let o = 0;
      for (const q of parts) { arr.set(q, o); o += q.length; }
      sub.setAttribute(k, new THREE.BufferAttribute(arr, a.itemSize));
    }
    const m = new THREE.Mesh(sub, mat);
    m.position.z = hw * 0.72;
    g.add(m);
  }
  // hub, centre cap and lug nuts
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.074, 0.03, 40), dark);
  hub.rotation.x = Math.PI / 2;
  hub.position.z = hw * 0.78;
  g.add(hub);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.032, 0.012, 32), face);
  cap.rotation.x = Math.PI / 2;
  cap.position.z = hw * 0.78 + 0.02;
  g.add(cap);
  const nutGeo = new THREE.CylinderGeometry(0.0095, 0.0095, 0.02, 6);
  const nuts = new THREE.InstancedMesh(nutGeo, face, 5);
  const mm = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + Math.PI / 10;
    nuts.setMatrixAt(i, mm.compose(V(Math.cos(a) * 0.05, Math.sin(a) * 0.05, hw * 0.78 + 0.018), q, V(1, 1, 1)));
  }
  g.add(nuts);
  // brake disc (ventilated look), hat, and a caliper visible between the spokes
  const discMat = new THREE.MeshStandardMaterial({ color: 0x6d7177, metalness: 0.9, roughness: 0.45 });
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.155, 0.024, 48), discMat);
  disc.rotation.x = Math.PI / 2;
  disc.position.z = 0.01;
  g.add(disc);
  const slots = new THREE.Mesh(new THREE.RingGeometry(0.1, 0.152, 48, 1), new THREE.MeshStandardMaterial({ color: 0x55595e, metalness: 0.9, roughness: 0.25 }));
  slots.position.z = 0.0225;
  g.add(slots);
  const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.05, 32), dark);
  hat.rotation.x = Math.PI / 2;
  hat.position.z = 0.03;
  g.add(hat);
  const cal = new THREE.Shape();
  const a0 = Math.PI * 0.62, a1 = Math.PI * 0.95;
  cal.absarc(0, 0, 0.178, a0, a1, false);
  cal.absarc(0, 0, 0.118, a1, a0, true);
  cal.closePath();
  const calGeo = new THREE.ExtrudeGeometry(cal, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2, curveSegments: 10 });
  calGeo.translate(0, 0, -0.012);
  const caliper = new THREE.Mesh(calGeo, new THREE.MeshStandardMaterial({ color: 0x3a3d42, metalness: 0.6, roughness: 0.45 }));
  g.add(caliper);
  return g;
}
