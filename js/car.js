// 3D car viewer (front of the car points to +X, right side is +Z).
// Shows the built-in Insight model (js/model.js); doors, hood and trunk open on a double tap.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { RoomEnvironment } from '../vendor/RoomEnvironment.js';
import { buildGarage } from './garage.js';
import { buildModel } from './model.js';
import { cloneMaterial, isClipped } from './detail.js';

const GLASS_PARTS = new Set(['side_window', 'windshield', 'rear_window']);
// tap targets that are pushed / touched instead of opening the record panel (driver mode only)
const isControl = (id) => id === 'power-switch' || (typeof id === 'string' && id.startsWith('ctl-'));
// the four seats one can get into (right-hand drive, +Z = right side), car space (metres):
// eye point, the door on that side, a point just outside it (the camera path goes through it),
// the first look direction (yaw > 0 turns left) and the look-around limits (wider towards the own door,
// so the open door and the ground beyond it can be seen to get out)
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const SEATS = {
  driver: { label: '運転席', door: 'door_fr', eye: V3(-0.27, 1.13, 0.37), exit: V3(-0.2, 1.2, 1.95), yaw: 0.12, pitch: -0.36, yawMin: -1.75, yawMax: 1.45,
    box: { x: [-0.5, 0.13], z: [0.14, 0.62] } },
  passenger: { label: '助手席', door: 'door_fl', eye: V3(-0.27, 1.13, -0.37), exit: V3(-0.2, 1.2, -1.95), yaw: -0.15, pitch: -0.24, yawMin: -1.45, yawMax: 1.75,
    box: { x: [-0.5, 0.13], z: [-0.62, -0.14] } },
  rear_right: { label: '後部座席（右）', door: 'door_rr', eye: V3(-1.2, 1.07, 0.37), exit: V3(-1.0, 1.15, 1.95), yaw: 0.2, pitch: -0.1, yawMin: -1.75, yawMax: 1.2,
    box: { x: [-1.62, -0.8], z: [0.14, 0.68] } },
  rear_left: { label: '後部座席（左）', door: 'door_rl', eye: V3(-1.2, 1.07, -0.37), exit: V3(-1.0, 1.15, -1.95), yaw: -0.2, pitch: -0.1, yawMin: -1.2, yawMax: 1.75,
    box: { x: [-1.62, -0.8], z: [-0.68, -0.14] } },
};
const LEVEL_COLORS = { bad: '#ff5a5f', warn: '#f5b83d', ok: '#34c77b' };

export class CarViewer {
  constructor(container, { bodyColor = '#05070b', plate, onSelect } = {}) {
    this.container = container;
    this.onSelect = onSelect || (() => {});
    this.parts = new Map(); // partId -> { meshes: [], anchor: Vector3, marker }
    this.selected = null;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    // slightly under 1 so the dark paint reads as black, not grey, in the bright garage
    renderer.toneMappingExposure = 0.92;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = this.envTex;
    // note: with scene.environment, three.js replaces each material's envMapIntensity by this value;
    // the paint gets its own envMap (see tunePaint) so its reflections can be weaker than the trims'
    scene.environmentIntensity = 0.9;
    this.scene = scene;

    // studio lighting tuned for a deep black paint: the key and rim lights put crisp highlights
    // on the clear coat (press lines, shoulder), the fill stays low so the flat panels stay black
    const key = new THREE.DirectionalLight(0xffffff, 1.9);
    key.position.set(4, 8, 3);
    const rimL = new THREE.DirectionalLight(0xa9c4ff, 1.3);
    rimL.position.set(-6, 3, -5);
    const rimR = new THREE.DirectionalLight(0xffffff, 0.9);
    rimR.position.set(-3, 4, 6);
    scene.add(key, rimL, rimR, new THREE.HemisphereLight(0xcfe0ff, 0x1a1f28, 0.3));

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
    this.controls = new OrbitControls(this.camera, renderer.domElement);
    Object.assign(this.controls, {
      enableDamping: true,
      dampingFactor: 0.08,
      enablePan: false,
      // the camera stays inside the garage (half size 10m x 8m, ceiling 5.5m)
      minDistance: 3.2,
      maxDistance: 7.4,
      minPolarAngle: Math.PI * 0.2,
      maxPolarAngle: Math.PI * 0.49,
      autoRotate: true,
      autoRotateSpeed: 0.8,
      rotateSpeed: 0.9,
    });
    this.controls.target.set(0, 0.65, 0);
    this.controls.addEventListener('start', () => {
      this.controls.autoRotate = false;
      this._camGoal = null; // the user takes over from any automatic camera move
      this.onInteract?.();
    });

    this.car = new THREE.Group();
    scene.add(this.car);
    this.#buildCar(bodyColor);
    this.#buildShadow();
    this.setPlate(plate || {});
    // glowing copy of parts whose material has no emissive colour (e.g. invisible hit areas)
    this.hlGroup = new THREE.Group();
    this.scene.add(this.hlGroup);
    this.hlMat = new THREE.MeshBasicMaterial({
      color: 0x5b95ff, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending,
      // back faces are culled so the far side of the car does not glow through
      depthWrite: false, depthTest: false, side: THREE.FrontSide,
    });

    this.raycaster = new THREE.Raycaster();
    this.#bindTap();

    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.clock = new THREE.Clock();
    renderer.setAnimationLoop(() => this.#tick());
  }

  // ---------- model ----------
  #part(id, mesh, anchor, parent = this.car) {
    if (!this.parts.has(id)) this.parts.set(id, { meshes: [], anchor: null, marker: null });
    const p = this.parts.get(id);
    mesh.traverse((o) => {
      if (o.isMesh) {
        o.userData.partId = id;
        o.material = cloneMaterial(o.material);
        o.userData.baseEmissive = o.material.emissive ? o.material.emissive.clone() : null;
        o.userData.baseEmissiveIntensity = o.material.emissiveIntensity ?? 1;
        p.meshes.push(o);
      }
    });
    if (anchor) p.anchor = new THREE.Vector3(...anchor);
    parent.add(mesh);
    return mesh;
  }

  // Body is a smooth loft traced from a side-view photo of the Insight ZE4 (js/body.js),
  // detailed in js/model.js (slatted grille, LED lamps, trims, wheels, interior, opening panels).
  #buildCar(bodyColor) {
    // number plates (texture drawn in setPlate)
    this.plateTex = new THREE.CanvasTexture(document.createElement('canvas'));
    this.plateTex.colorSpace = THREE.SRGBColorSpace;
    this.plateTex.anisotropy = 8;
    const { panels, wheels, power, rearMirror } = buildModel({
      car: this.car,
      bodyColor,
      plateTex: this.plateTex,
      envMap: this.envTex,
      part: (id, obj, anchor, parent) => this.#part(id, obj, anchor || null, parent),
    });
    this.panels = panels;
    this.wheels = wheels;
    // rear-view mirror: live planar reflection while seated (see #tickMirror)
    this.rearMirror = rearMirror || null;
    this.mirrorEvery = 2; // re-render the reflection every n-th frame (the eye is fixed while seated)
    this._mirrorFrame = 0;
    // POWER switch: press animation + screens that light up (see pressPower)
    this.power = power ? { ...power, on: false, level: 0, pressT: 1, rest: power.cap.position.clone() } : null;
    // cockpit state (driver mode controls): climate on / off, selected gear, CarPlay on the navigation
    this.cockpit = { ac: true, gear: 'P', carplay: false, epb: true };
    this.presses = []; // running press animations of the cockpit keys
    // seated mode (any of the four seats; the cockpit controls only work from the driver's seat)
    this.driver = { active: false, seat: null, anim: null, yaw: 0.12, pitch: -0.36 };
    this.#collectLamps();
    this.setBodyColor(bodyColor);

    // ---- markers (status dots shown over parts) ----
    for (const [id, p] of this.parts) {
      if (!p.anchor) continue;
      const mat = new THREE.SpriteMaterial({ map: dotTexture('#ffffff'), depthTest: false, transparent: true });
      const sp = new THREE.Sprite(mat);
      sp.scale.setScalar(0.2);
      sp.position.copy(p.anchor);
      sp.renderOrder = 10;
      sp.visible = false;
      sp.userData.partId = id;
      this.car.add(sp);
      p.marker = sp;
    }
  }

  #buildShadow() {
    // the car sits in a clean private garage
    this.garage = buildGarage();
    this.scene.add(this.garage);

    const cv = document.createElement('canvas');
    cv.width = cv.height = 256;
    const ctx = cv.getContext('2d');
    const grd = ctx.createRadialGradient(128, 128, 10, 128, 128, 128);
    grd.addColorStop(0, 'rgba(0,0,0,0.8)');
    grd.addColorStop(0.55, 'rgba(0,0,0,0.4)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, 256, 256);
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(6.0, 2.9),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false }),
    );
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.002;
    this.scene.add(m);
    // light thrown on the floor by the headlights / tail lamps (power ON); cheap additive decals
    // instead of real spot lights, so the materials need no extra light in their shaders
    const pool = (w, h, x, rgb, stretch) => {
      const c2 = document.createElement('canvas');
      c2.width = c2.height = 256;
      const g2 = c2.getContext('2d');
      const rg = g2.createRadialGradient(stretch ? 40 : 128, 128, 4, stretch ? 80 : 128, 128, stretch ? 200 : 128);
      rg.addColorStop(0, `rgba(${rgb},1)`);
      rg.addColorStop(0.35, `rgba(${rgb},0.55)`);
      rg.addColorStop(1, `rgba(${rgb},0)`);
      g2.fillStyle = rg;
      g2.fillRect(0, 0, 256, 256);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({
        map: new THREE.CanvasTexture(c2), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
      }));
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, 0.004, 0);
      mesh.renderOrder = 1;
      mesh.visible = false;
      this.scene.add(mesh);
      return mesh;
    };
    this.lightPools = [
      { mesh: pool(4.2, 2.8, 4.35, '235,242,255', true), max: 0.55 },
      { mesh: pool(1.6, 2.2, -2.95, '255,20,30', false), max: 0.35 },
    ];
    this.lightPools[1].mesh.rotation.z = Math.PI;

  }

  // ---------- interaction ----------
  #bindTap() {
    const el = this.renderer.domElement;
    let down = null;
    el.addEventListener('pointerdown', (e) => {
      if (e.isPrimary) down = { x: e.clientX, y: e.clientY, t: performance.now(), lx: e.clientX, ly: e.clientY };
    });
    // driver mode: dragging turns the head (the orbit controls are off while seated)
    el.addEventListener('pointermove', (e) => {
      if (!down || !e.isPrimary || !this.driver.active || this.driver.anim) return;
      const dx = e.clientX - down.lx, dy = e.clientY - down.ly;
      down.lx = e.clientX; down.ly = e.clientY;
      const k = 0.0045, st = SEATS[this.driver.seat];
      this.driver.yaw = THREE.MathUtils.clamp(this.driver.yaw + dx * k, st.yawMin, st.yawMax);
      this.driver.pitch = THREE.MathUtils.clamp(this.driver.pitch + dy * k, -1.05, 0.45);
      this.onInteract?.();
    });
    el.addEventListener('pointerup', (e) => {
      if (!down || !e.isPrimary) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const dt = performance.now() - down.t;
      down = null;
      if (moved >= 10 || dt >= 500) return;
      const now = performance.now(), x = e.clientX, y = e.clientY;
      if (this.driver.active) {
        if (this.driver.anim) return;
        // seated: a tap on a control works at once (no wait for a double tap) — from the driver's seat only
        const ctl = this.#controlAt(x, y);
        if (ctl) {
          last = null; clearTimeout(pending);
          if (this.driver.seat === 'driver') this.pressControl(ctl);
          else this.onHint?.('機器は運転席に座っているときだけ操作できます');
          return;
        }
        // double tap: outside the car gets out (own door open); on a door it opens / closes it as usual;
        // on a seat nothing happens (a double tap on a seat only gets in)
        if (last && now - last.t < 320 && Math.hypot(x - last.x, y - last.y) < 40) {
          last = null;
          if (this.#seatAt(x, y)) return;
          if (this.#outsideAt(x, y)) {
            const st = SEATS[this.driver.seat];
            if (this.panels?.get(st.door)?.target > 0.5) this.exitDriver();
            else this.onHint?.('ドアを開けてから車外をダブルタップで降りられます');
            return;
          }
          this.#toggleAt(x, y);
          return;
        }
        last = { t: now, x, y };
        return; // no record panel while seated
      }
      // double tap opens/closes a door, the hood or the trunk; a single tap shows the part's records
      if (this.panels && last && now - last.t < 320 && Math.hypot(x - last.x, y - last.y) < 40) {
        clearTimeout(pending);
        last = null;
        const seat = this.#seatAt(x, y);
        if (seat) {
          // the seat's own door open: get in; seen with its door shut (through another door): open that door
          if (this.panels.get(SEATS[seat].door)?.target > 0.5) this.enterDriver(seat);
          else this.togglePanel(SEATS[seat].door, true);
          return;
        }
        if (!this.#toggleAt(x, y)) this.#pick(x, y);
        return;
      }
      last = { t: now, x, y };
      clearTimeout(pending);
      if (this.panels) pending = setTimeout(() => this.#pick(x, y), 300);
      else this.#pick(x, y);
    });
    let last = null, pending = 0;
  }

  // first thing the ray really hits (sprites and the clipped-away paint skipped); glass counts
  #firstHit(cx, cy, { throughGlass = false } = {}) {
    this.#rayFrom(cx, cy);
    return this.#hits().find((h) => !h.object.isSprite && !(throughGlass && GLASS_PARTS.has(h.object.userData.partId))) || null;
  }

  // id of the cockpit control under the finger (POWER, climate ON/OFF, gear keys, navigation screen)
  #controlAt(cx, cy) {
    const h = this.#firstHit(cx, cy, { throughGlass: true });
    const id = h?.object.userData.partId;
    return isControl(id) ? id : null;
  }

  /** which seat (key of SEATS) a point (car space) lies on: cushion, backrest or headrest; null if none */
  static seatOf(p) {
    if (p.y < 0.4 || p.y > 1.32) return null;
    for (const [k, st] of Object.entries(SEATS)) {
      if (p.x > st.box.x[0] && p.x < st.box.x[1] && p.z > st.box.z[0] && p.z < st.box.z[1]) return k;
    }
    return null;
  }

  // the seat seen directly (an open door, or from inside) — not through a window
  #seatAt(cx, cy) {
    const h = this.#firstHit(cx, cy);
    if (!h || h.object.userData.partId !== 'interior') return null;
    const p = this.car.worldToLocal(h.point.clone());
    return CarViewer.seatOf(p);
  }

  // only see-through glass of the car under the finger (ground, garage, sky beyond) — "outside the car".
  // The windscreen, the rear window, fixed side glass and the window of an open door are looked through;
  // the window of a closed door is not (a double tap there opens / closes that door, as before).
  #outsideAt(cx, cy) {
    this.#rayFrom(cx, cy);
    for (const h of this.#hits()) {
      const id = h.object.userData.partId;
      if (id === 'windshield' || id === 'rear_window') continue;
      if (id !== 'side_window') return false;
      let door = null;
      for (let o = h.object; o && !door; o = o.parent) door = o.userData.panelId || null;
      if (door && !(this.panels?.get(door)?.target > 0.5)) return false;
    }
    return true;
  }

  #rayFrom(cx, cy) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
  }

  // which opening panel a point on the car belongs to (car space, metres)
  static panelAt(p) {
    const az = Math.abs(p.z), side = p.z > 0 ? 'r' : 'l';
    if (p.x > 0.8 && p.y > 0.72 && az < 0.8) return 'hood';
    if (p.x < -1.88 && p.y > 0.58 && az < 0.7) return 'trunk';
    if (az > 0.55 && p.y > 0.24 && p.y < 1.42) {
      const aFront = p.y < 0.95 ? 0.7 : 0.7 - (p.y - 0.95) * 1.6;
      if (p.x > -0.36 && p.x < aFront) return `door_f${side}`;
      if (p.x < -0.36 && p.x > -1.2 && Math.hypot(p.x + 1.35, p.y - 0.32) > 0.48) return `door_r${side}`;
    }
    return null;
  }

  #toggleAt(cx, cy) {
    this.#rayFrom(cx, cy);
    if (this.#controlAt(cx, cy)) return false; // a double tap on a cockpit control is not the door (#pick shows the hint)
    this.#rayFrom(cx, cy);
    const hit = this.#hits().find((h) => !h.object.isSprite);
    let id = null;
    for (let o = hit?.object; o && !id; o = o.parent) id = o.userData.panelId || null;
    if (!id && hit) id = CarViewer.panelAt(hit.point);
    if (!id || !this.panels.has(id)) return false;
    this.togglePanel(id);
    return true;
  }

  togglePanel(id, open) {
    const p = this.panels?.get(id);
    if (!p) return;
    p.target = open === undefined ? (p.target > 0.5 ? 0 : 1) : (open ? 1 : 0);
    this.controls.autoRotate = false;
    this.onPanel?.(id, p.target > 0.5, p.label);
  }

  #pick(cx, cy) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    // markers first (they are drawn on top)
    const markers = [...this.parts.values()].map((p) => p.marker).filter((m) => m && m.visible);
    let hit = this.raycaster.intersectObjects(markers, false)[0];
    // cockpit controls (POWER, climate, gears, navigation) only work from the driver's seat:
    // from outside a tap on them only shows how to get in, and the record panel stays closed
    if (!hit) {
      const ctl = this.#controlAt(cx, cy);
      if (ctl) { this.onHint?.('運転席に座ると操作できます（運転席をダブルタップ）'); return; }
      this.#rayFrom(cx, cy);
    }
    if (!hit) hit = this.#hits()[0];
    let id = hit?.object.userData.partId || null;
    // the engine bay is only shown once the hood has been opened (double tap); a single tap on the closed hood is the body
    // seats and the rest of the cabin have no record panel (their records are under 点検整備): a tap there closes it
    if (id === 'interior' && !hit?.object.isSprite) id = null;
    if (id === 'engine' && this.panels?.has('hood') && this.panels.get('hood').target < 0.5 && !hit?.object.isSprite) id = 'body';
    this.select(id);
    this.onSelect(id);
  }

  /** Presses the POWER switch: the button dips in and springs back, and the power toggles ON / OFF. */
  pressPower() {
    const pw = this.power;
    if (!pw) return;
    pw.pressT = 0;
    pw.on = !pw.on;
    if (pw.on) pw.refresh?.(); // navigation clock shows the current time
    else if (this.cockpit.gear !== 'P') { this.cockpit.gear = 'P'; pw.redraw?.gear('P'); } // parks when switched off
    this.controls.autoRotate = false;
    this._cockpitDirty = true;
    this.onPower?.(pw.on);
  }

  /**
   * Operates a cockpit control (driver mode): 'power-switch', 'ctl-ac' (climate ON/OFF),
   * 'ctl-gear-P|R|N|D', 'ctl-epb' (electric parking brake: the switch is pulled up a little and
   * the brake toggles ON / OFF) and 'ctl-nav' (CarPlay <-> map). Keys dip in even with the power off,
   * but only switch something while the power is on (as in the real car).
   */
  pressControl(id) {
    const pw = this.power;
    if (!pw || !isControl(id)) return;
    if (id === 'power-switch') { this.pressPower(); return; }
    const cp = this.cockpit, ctl = pw.controls;
    const dip = (k) => {
      if (!k.rest) k.rest = k.cap.position.clone();
      this.presses = this.presses.filter((q) => q.k !== k);
      this.presses.push({ k, t: 0 });
    };
    let what = null, value = null;
    if (id === 'ctl-ac') {
      dip(ctl.ac);
      what = 'ac';
      if (pw.on) { cp.ac = !cp.ac; pw.redraw.climate(cp.ac); value = cp.ac; }
    } else if (id.startsWith('ctl-gear-')) {
      const g = id.slice(-1);
      dip(ctl.gears[g]);
      what = 'gear';
      if (pw.on) { cp.gear = g; pw.redraw.gear(g); value = g; }
    } else if (id === 'ctl-epb') {
      dip(ctl.epb);
      what = 'epb';
      if (pw.on) { cp.epb = !cp.epb; pw.redraw.epb(cp.epb); value = cp.epb; }
    } else if (id === 'ctl-nav') {
      what = 'nav';
      if (pw.on) { cp.carplay = !cp.carplay; pw.redraw.nav(cp.carplay ? 'carplay' : 'map'); value = cp.carplay; }
    }
    this._cockpitDirty = true;
    this.onControl?.(what, value, pw.on);
  }

  // ---------- seated mode ----------
  /**
   * Gets in: the camera glides through the seat's door to its eye point. `seat` is one of
   * 'driver' | 'passenger' | 'rear_right' | 'rear_left'.
   */
  enterDriver(seat = 'driver') {
    const d = this.driver, st = SEATS[seat];
    if (d.active || !st) return;
    d.active = true;
    d.seat = seat;
    d.yaw = st.yaw; d.pitch = st.pitch; // driver: wheel and meter ahead, navigation and POWER switch either side
    d.saved = {
      pos: this.camera.position.clone(), target: this.controls.target.clone(),
      autoRotate: this.controls.autoRotate,
    };
    this.controls.autoRotate = false;
    this.controls.enabled = false;
    this._camGoal = null;
    this.select(null);
    this.onSelect(null);
    d.anim = { t: 0, dir: 1, from: d.saved.pos.clone(), fromTarget: d.saved.target.clone(), fromFov: this.camera.fov };
    this.onDriver?.(true, seat, st.label);
  }

  /** Gets out: back along the same path to where the camera was, the orbit controls take over again. */
  exitDriver() {
    const d = this.driver;
    if (!d.active || (d.anim && d.anim.dir < 0)) return;
    d.anim = {
      t: 0, dir: -1, from: this.camera.position.clone(), fromTarget: this.#lookPoint(), fromFov: this.camera.fov,
    };
    this.onDriver?.(false, d.seat, SEATS[d.seat].label);
  }

  #driverFov() {
    // about 75 degrees across, but no more than 95 degrees up-down on a tall phone screen
    const v = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(37.5)) / this.camera.aspect);
    return THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(v), 45, 95);
  }

  // point the seated driver looks at (car space == world space; the car group is not moved)
  #lookPoint() {
    const { yaw, pitch, seat } = this.driver;
    const dir = new THREE.Vector3(Math.cos(pitch) * Math.cos(yaw), Math.sin(pitch), -Math.cos(pitch) * Math.sin(yaw));
    return SEATS[seat].eye.clone().add(dir);
  }

  #tickDriver(dt) {
    const d = this.driver;
    if (!d.active) return false;
    this.controls.enabled = false; // seated: the orbit controls must not collect drags meanwhile
    const cam = this.camera;
    if (d.anim) {
      const a = d.anim;
      a.t = Math.min(1, a.t + dt / 1.1);
      const e = a.t * a.t * (3 - 2 * a.t);
      // quadratic path through the point outside the seat's door
      const st = SEATS[d.seat];
      const P0 = a.from, P1 = st.exit, P2 = a.dir > 0 ? st.eye : d.saved.pos;
      const u = 1 - e;
      cam.position.set(0, 0, 0).addScaledVector(P0, u * u).addScaledVector(P1, 2 * u * e).addScaledVector(P2, e * e);
      const look = a.fromTarget.clone().lerp(a.dir > 0 ? this.#lookPoint() : d.saved.target, e);
      cam.near = a.dir > 0 ? THREE.MathUtils.lerp(0.1, 0.02, e) : THREE.MathUtils.lerp(0.02, 0.1, e);
      const fovGoal = a.dir > 0 ? this.#driverFov() : this.#orbitFov();
      cam.fov = THREE.MathUtils.lerp(a.fromFov, fovGoal, e);
      cam.updateProjectionMatrix();
      cam.lookAt(look);
      if (a.t >= 1) {
        d.anim = null;
        if (a.dir < 0) {
          // back outside: hand the camera to the orbit controls again
          d.active = false;
          d.seat = null;
          cam.position.copy(d.saved.pos);
          this.controls.target.copy(d.saved.target);
          this.controls.enabled = true;
          cam.near = 0.1;
          cam.updateProjectionMatrix();
          this.controls.update();
          return false;
        }
      }
      return true;
    }
    cam.position.copy(SEATS[d.seat].eye);
    cam.lookAt(this.#lookPoint());
    return true;
  }

  #orbitFov() {
    const hfov = THREE.MathUtils.degToRad(38);
    const vfov = 2 * Math.atan(Math.tan(hfov / 2) / this.camera.aspect);
    return THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(vfov), 40, 72);
  }

  // ray hits on the car, skipping the openings cut into the paint by the shader (grille, lamps,
  // an open door's hole) so a tap there reaches whatever is behind
  #hits() {
    const local = new THREE.Vector3();
    return this.raycaster.intersectObjects(this.car.children, true).filter((h) => {
      const o = h.object;
      if (!o.isMesh || !o.visible || o.isSprite) return false;
      if (!o.material?.userData?.clip) return true;
      // clip regions are defined in the geometry's own (car-space) coordinates
      local.copy(h.point);
      o.worldToLocal(local);
      return !isClipped(o.material, local);
    });
  }

  select(id) {
    this.selected = id;
    if (id) this.controls.autoRotate = false;
    // reset the previous highlight
    for (const p of this.parts.values()) {
      for (const m of p.meshes) {
        if (!m.material.emissive) continue;
        m.material.emissive.copy(m.userData.baseEmissive);
        m.material.emissiveIntensity = m.userData.baseEmissiveIntensity;
      }
    }
    this.hlGroup.clear();
    this.hlMeshes = [];
    const part = id && this.parts.get(id);
    if (!part) return;
    // the body glow also covers the hood and the roof, which are separate tap areas
    const extra = id === 'body' ? ['engine', 'interior'].flatMap((k) => this.parts.get(k)?.meshes || []) : [];
    const meshes = [...part.meshes, ...extra];
    // glow the part itself (and overlay parts that have no emissive colour)
    const overlay = meshes.filter((m) => !m.material.emissive && !m.userData.noGlow);
    if (overlay.length) {
      this.car.updateMatrixWorld(true);
      for (const m of overlay) {
        const o = new THREE.Mesh(m.geometry, this.hlMat);
        o.matrixAutoUpdate = false;
        o.matrix.copy(m.matrixWorld);
        o.renderOrder = 1000;
        this.hlGroup.add(o);
      }
    }
    this.hlMeshes = meshes.filter((m) => m.material.emissive && !m.userData.noGlow);
    for (const m of this.hlMeshes) m.material.emissive.set(0x3d7bff);
  }

  /** Closes every door / the hood / the trunk at once (used when the app comes back to the front). */
  closeAllPanels() {
    if (!this.panels) return;
    for (const p of this.panels.values()) {
      p.t = p.target = 0;
      p.pivot.quaternion.identity();
    }
  }

  setLevels(levels) {
    for (const [id, p] of this.parts) {
      if (!p.marker) continue;
      const lv = levels[id];
      if (lv === 'bad' || lv === 'warn') {
        p.marker.material.map = dotTexture(LEVEL_COLORS[lv]);
        p.marker.material.needsUpdate = true;
        p.marker.visible = true;
        p.marker.userData.level = lv;
      } else {
        p.marker.visible = false;
      }
    }
  }

  // Japanese private-car plate: white with green characters.
  setPlate({ region = '', kana = '', number = '' }) {
    const cv = document.createElement('canvas');
    cv.width = 660; cv.height = 330;
    const ctx = cv.getContext('2d');
    const green = '#0d5c35';
    ctx.fillStyle = '#f7f8f4';
    ctx.fillRect(0, 0, 660, 330);
    ctx.strokeStyle = green;
    ctx.lineWidth = 10;
    ctx.strokeRect(12, 12, 636, 306);
    ctx.fillStyle = green;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const font = (w, px) => `${w} ${px}px "Hiragino Sans", "Noto Sans JP", sans-serif`;
    ctx.font = font(700, 84);
    ctx.fillText(region, 330, 82, 420);
    if (kana) {
      ctx.font = font(700, 70);
      ctx.fillText(kana, 78, 222);
    }
    ctx.font = font(800, 172);
    ctx.fillText(number, kana ? 372 : 330, 222, kana ? 520 : 600);
    this.plateTex.image = cv;
    this.plateTex.needsUpdate = true;
  }

  setBodyColor(color) {
    for (const p of this.parts.values()) {
      for (const m of p.meshes) if (m.material.name === 'paint') CarViewer.tunePaint(m.material, color, this.envTex);
    }
  }

  /**
   * Paint colour + reflection balance. The room environment is bright white, so at full strength
   * a black clear coat mirrors it as silver-grey (hood and roof). Dark colours get a weaker,
   * own envMap; the clear-coat highlights from the lights still trace the panel shapes.
   */
  static tunePaint(mat, color, envTex) {
    mat.color.set(color);
    const c = mat.color; // linear
    const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    const dark = 1 - Math.min(1, Math.max(0, (lum - 0.004) / 0.12)); // 1 = black ... 0 = mid tones
    if (mat.envMap !== envTex) { mat.envMap = envTex; mat.needsUpdate = true; }
    mat.envMapIntensity = 0.95 - 0.6 * dark; // ~0.35 for black
    mat.clearcoat = 1;
    mat.clearcoatRoughness = 0.03;
    mat.roughness = 0.42 - 0.1 * (1 - dark);
    // the base layer's broad specular lobe is what turns black grey under the ceiling lights
    mat.specularIntensity = 0.2 + 0.5 * (1 - dark);
    mat.metalness = 0.08 + 0.2 * (1 - dark);
  }

  /** Smoothly moves the camera to look at a part of the car. */
  focusOn(what) {
    const views = {
      hood: { target: [1.0, 0.75, 0], pos: [5.2, 3.3, 2.4] }, // front three-quarter, looking down into the engine bay
      body: { target: [0, 0.65, 0], pos: [4.6, 2.6, 4.8] },
    };
    const v = views[what];
    if (!v) return;
    this.controls.autoRotate = false;
    this._camGoal = { target: new THREE.Vector3(...v.target), pos: new THREE.Vector3(...v.pos) };
  }

  /** Appearance settings from the 設定 tab. */
  setPrefs({ brightness = 1, autoRotate = true, rotateSpeed = 0.8, garage = true } = {}) {
    // a CSS filter brightens the whole 3D view
    this.renderer.domElement.style.filter = Math.abs(brightness - 1) > 0.01 ? `brightness(${brightness})` : '';
    this.controls.autoRotateSpeed = rotateSpeed;
    if (this.prefAutoRotate !== autoRotate) this.controls.autoRotate = autoRotate && !this.selected;
    this.prefAutoRotate = autoRotate;
    if (this.garage) this.garage.visible = garage;
  }

  // Shift the rendered image up so the car stays visible above the bottom sheet.
  setBottomInset(px) { this._insetTarget = px; }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = w + 'px';
    this.renderer.domElement.style.height = h + 'px';
    this.camera.aspect = w / h;
    // the camera has to stay inside the garage, so widen the lens on narrow (portrait) screens
    // until about 38 degrees of horizontal view fit the car at the start distance
    if (!this.driver?.active) this.camera.fov = this.#orbitFov();
    else if (!this.driver.anim) this.camera.fov = this.#driverFov();
    this.camera.updateProjectionMatrix();
    const dist = 6.6;
    if (!this._placed) {
      const dir = new THREE.Vector3(1, 0.42, 1.05).normalize();
      this.camera.position.copy(this.controls.target).addScaledVector(dir, dist);
      this._placed = true;
    }
  }

  #tick() {
    const t = this.clock.getElapsedTime();
    const dt = Math.min(0.1, t - (this._lastT ?? t));
    this._lastT = t;
    this.#tickPower(dt);
    this.#tickPresses(dt);
    const seated = this.#tickDriver(dt);
    if (!seated) this.#tickPeek();
    for (const p of this.parts.values()) {
      if (p.marker?.visible) {
        const k = p.marker.userData.level === 'bad' ? 3.2 : 2;
        p.marker.scale.setScalar(0.17 + Math.sin(t * k) * 0.035);
      }
    }
    if (this.panels) {
      for (const p of this.panels.values()) {
        if (Math.abs(p.target - p.t) < 0.001) continue;
        p.t += (p.target - p.t) * 0.09;
        if (Math.abs(p.target - p.t) < 0.002) p.t = p.target;
        const e = p.t * p.t * (3 - 2 * p.t);
        p.pivot.quaternion.setFromAxisAngle(p.axis, p.angle * e);
      }
    }
    // slow pulse of the selected part
    const pulse = 0.5 - 0.5 * Math.cos(t * 2.6);
    this.hlMat.opacity = 0.08 + 0.38 * pulse;
    for (const m of this.hlMeshes || []) m.material.emissiveIntensity = 0.08 + 0.7 * pulse;
    const tgt = this._insetTarget || 0;
    this._inset = (this._inset || 0) + (tgt - (this._inset || 0)) * 0.15;
    if (Math.abs(this._inset - tgt) < 0.5) this._inset = tgt;
    const { width: w, height: h } = this.renderer.domElement;
    if (this._inset > 0) {
      const pr = this.renderer.getPixelRatio();
      this.camera.setViewOffset(w / pr, h / pr, 0, this._inset * 0.45, w / pr, h / pr);
    } else if (this.camera.view) this.camera.clearViewOffset();
    if (this._camGoal && !seated) {
      const g = this._camGoal;
      this.controls.target.lerp(g.target, 0.07);
      this.camera.position.lerp(g.pos, 0.07);
      if (this.camera.position.distanceTo(g.pos) < 0.01 && this.controls.target.distanceTo(g.target) < 0.01) this._camGoal = null;
    }
    if (!seated) this.controls.update();
    this.garage?.userData.update(this.camera);
    this.#tickMirror();
    this.renderer.render(this.scene, this.camera);
  }

  // The rear-view mirror reflects for real only while seated (camera at rest at the seat's eye
  // point, in front of the glass); otherwise it shows a plain mirror material and costs nothing.
  #tickMirror() {
    const m = this.rearMirror;
    if (!m) return;
    const d = this.driver;
    const live = !!(d?.active && !d.anim && m.faces(this.camera.position));
    m.setLive(live);
    if (!live) return;
    const fresh = !m._eyeKey; // just switched on: render now
    this._mirrorFrame++;
    if (!fresh && this._mirrorFrame % Math.max(1, this.mirrorEvery) !== 0) return;
    m.update(this.renderer, this.scene, this.camera.position);
  }

  // POWER switch: dip of the button (about 0.3 s) and the screens fading in / out
  #tickPower(dt) {
    const pw = this.power;
    if (!pw) return;
    if (pw.pressT < 1) {
      pw.pressT = Math.min(1, pw.pressT + dt / 0.32);
      // in quickly, hold, spring back
      const k = pw.pressT < 0.3 ? pw.pressT / 0.3 : pw.pressT < 0.55 ? 1 : 1 - (pw.pressT - 0.55) / 0.45;
      pw.cap.position.copy(pw.rest).addScaledVector(pw.axis, -pw.depth * Math.max(0, k));
    }
    const goal = pw.on ? 1 : 0;
    if (pw.level === goal && pw.applied === goal && !this._cockpitDirty) return;
    this._cockpitDirty = false;
    // switching on waits until the button has bottomed out; the screens come up over ~0.5 s
    if (!pw.on || pw.pressT > 0.3) pw.level += (goal - pw.level) * Math.min(1, dt * (pw.on ? 6 : 9));
    if (Math.abs(goal - pw.level) < 0.003) pw.level = goal;
    const set = (mesh, v) => {
      mesh.material.emissiveIntensity = v;
      mesh.userData.baseEmissiveIntensity = v; // keeps the level when a part highlight is reset
    };
    for (const sc of pw.screens) set(sc.mesh, sc.max * pw.level);
    set(pw.face, 2.2 * pw.level); // blue light in the POWER lettering and round the face
    // head lamps (DRL + low beam), tail lamps and plate lights follow the power
    for (const m of this.lamps) {
      const L = m.material.userData.lamp;
      set(m, L.off + (L.on - L.off) * pw.level);
      if (L.onColor !== L.offColor) {
        m.material.emissive.setHex(L.offColor).lerp(new THREE.Color(L.onColor), pw.level);
        m.userData.baseEmissive?.copy(m.material.emissive);
      }
      if (L.onBase !== L.offBase) m.material.color.setHex(L.offBase).lerp(new THREE.Color(L.onBase), pw.level);
    }
    for (const p of this.lightPools) {
      p.mesh.material.opacity = p.max * pw.level;
      p.mesh.visible = pw.level > 0.002;
    }
    // cockpit keys: the selected gear key and its lamps, the climate ON/OFF key and the A/C LED
    const cp = this.cockpit, ctl = pw.controls;
    if (ctl) {
      for (const [g, k] of Object.entries(ctl.gears)) {
        const sel = g === cp.gear;
        set(k.label, pw.level * (sel ? 2.2 : 0));
        for (const l of k.lamps) set(l, pw.level * (sel ? 3 : 0));
      }
      set(ctl.ac.label, pw.level * (cp.ac ? 0.55 : 0.08));
      set(ctl.ac.led, pw.level * (cp.ac ? 2.4 : 0));
      if (ctl.epb) for (const l of ctl.epb.lamps) set(l, pw.level * (cp.epb ? 2.6 : 0));
    }
    pw.applied = pw.level;
  }

  // dip of the cockpit keys (climate ON/OFF, gear keys): in, hold, spring back in ~0.3 s;
  // the parking brake switch instead comes up (negative depth) and tips at its front edge (tilt)
  #tickPresses(dt) {
    if (!this.presses.length) return;
    for (const q of this.presses) {
      q.t = Math.min(1, q.t + dt / 0.3);
      const k = q.t < 0.3 ? q.t / 0.3 : q.t < 0.55 ? 1 : 1 - (q.t - 0.55) / 0.45;
      q.k.cap.position.copy(q.k.rest).addScaledVector(q.k.axis, -q.k.depth * Math.max(0, k));
      if (q.k.tilt) q.k.cap.rotation.z = q.k.tilt * Math.max(0, k);
    }
    this.presses = this.presses.filter((q) => q.t < 1);
  }

  // meshes whose material is a lamp tagged in model.js (userData.lamp = { off, on, ... })
  #collectLamps() {
    this.lamps = [];
    this.car.traverse((o) => { if (o.isMesh && o.material?.userData?.lamp && o.material.emissive) this.lamps.push(o); });
  }

  // With a door open the camera may come closer (down to ~1.7 m from the centre) to look into the
  // cabin, as long as it stays outside the body; once every door is shut it eases back out.
  #tickPeek() {
    if (!this.panels || this.camLimits === false) return;
    let open = false;
    for (const [id, p] of this.panels) if (id.startsWith('door') && p.target > 0.5) open = true;
    let goal = 3.2;
    if (open) {
      const o = this.controls.target, d = this.camera.position.clone().sub(o).normalize();
      // distance along d to leave a box around the body (+ a little room)
      const lo = [-2.5, -1, -1.0], hi = [2.4, 1.55, 1.0], O = [o.x, o.y, o.z], D = [d.x, d.y, d.z];
      let tExit = Infinity;
      for (let k = 0; k < 3; k++) {
        if (Math.abs(D[k]) < 1e-6) continue;
        tExit = Math.min(tExit, ((D[k] > 0 ? hi[k] : lo[k]) - O[k]) / D[k]);
      }
      goal = THREE.MathUtils.clamp(tExit + 0.45, 1.7, 3.2);
    }
    const c = this.controls;
    if (goal < c.minDistance) c.minDistance = goal;
    else if (goal > c.minDistance) c.minDistance = Math.min(goal, c.minDistance + Math.max(0.01, (goal - c.minDistance) * 0.08));
  }
}

const texCache = new Map();
function dotTexture(color) {
  if (texCache.has(color)) return texCache.get(color);
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 10, 64, 64, 64);
  g.addColorStop(0, color);
  g.addColorStop(0.45, color);
  g.addColorStop(0.5, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.6, hexA(color, 0.45));
  g.addColorStop(1, hexA(color, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(64, 64, 64, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  texCache.set(color, tex);
  return tex;
}
function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
