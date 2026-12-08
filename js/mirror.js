// Planar mirror (the rear-view mirror): a real reflection for a seated viewer.
//
// The scene is rendered from the viewer's eye mirrored in the glass, through an off-axis frustum
// whose near plane is the glass itself and whose edges pass through the glass outline. The image
// is then laid onto the glass by plane coordinates, so every point of the glass shows exactly what
// the mirrored eye sees through it — a correct flat-mirror reflection for that eye. In seated mode
// the eye is a fixed point (only the view direction turns), so the mapping only changes when the
// seat does; the reflection itself is re-rendered as the scene changes (doors, lamps, screens).
// Outside seated mode the glass shows a plain dark mirror material instead (no extra render).
import * as THREE from 'three';

const _E = new THREE.Vector3(), _Ep = new THREE.Vector3(), _C = new THREE.Vector3(), _N = new THREE.Vector3();
const _A = new THREE.Vector3(), _B = new THREE.Vector3(), _P = new THREE.Vector3(), _R = new THREE.Vector3();
const _vr = new THREE.Vector3(), _vu = new THREE.Vector3(), _vn = new THREE.Vector3(), _M = new THREE.Matrix4();

export class PlanarMirror {
  /**
   * @param {THREE.BufferGeometry} geo  glass shape in its local x-y plane, facing +z
   * @param {object} opts  { idleMaterial, width (px of the reflection image), tint }
   */
  constructor(geo, { idleMaterial, width = 512, tint = 0xd9dde0 } = {}) {
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    const aspect = (bb.max.x - bb.min.x) / (bb.max.y - bb.min.y);
    this.rt = new THREE.WebGLRenderTarget(width, Math.max(16, Math.round(width / aspect)), {
      type: THREE.HalfFloatType, // keeps the bright garage lights (tone mapped once, on screen)
      depthBuffer: true,
    });
    this.rt.texture.generateMipmaps = false;
    this.rt.texture.minFilter = THREE.LinearFilter;
    // the glass reflects ~90 % with a faint cool tint; tone mapping as the rest of the scene
    this.liveMaterial = new THREE.MeshBasicMaterial({ map: this.rt.texture, color: tint });
    this.idleMaterial = idleMaterial || new THREE.MeshStandardMaterial({ color: 0x9aa3ad, metalness: 1, roughness: 0.05 });
    this.mesh = new THREE.Mesh(geo, this.idleMaterial);
    this.mesh.name = 'rearViewMirrorGlass';
    this.camera = new THREE.PerspectiveCamera();
    this.camera.matrixAutoUpdate = false;
    this.live = false;
    this.renders = 0;
    this._eyeKey = '';
    this._local = []; // corners of the glass (local)
    for (const x of [bb.min.x, bb.max.x]) for (const y of [bb.min.y, bb.max.y]) this._local.push(new THREE.Vector3(x, y, 0));
  }

  /** switches between the live reflection and the plain (idle) mirror material */
  setLive(on) {
    if (this.live === on) return;
    this.live = on;
    this.mesh.material = on ? this.liveMaterial : this.idleMaterial;
    if (!on) this._eyeKey = '';
  }

  /** true when `eye` (world) is in front of the glass */
  faces(eye) {
    this.mesh.updateWorldMatrix(true, false);
    const e = this.mesh.matrixWorld.elements;
    _C.setFromMatrixPosition(this.mesh.matrixWorld);
    _N.set(e[8], e[9], e[10]).normalize();
    return _E.copy(eye).sub(_C).dot(_N) > 0.02;
  }

  /** renders the reflection seen from `eye` (world) */
  update(renderer, scene, eye, far = 60) {
    const m = this.mesh;
    m.updateWorldMatrix(true, false);
    const e = m.matrixWorld.elements;
    _C.setFromMatrixPosition(m.matrixWorld);
    _A.set(e[0], e[1], e[2]).normalize(); // glass right
    _B.set(e[4], e[5], e[6]).normalize(); // glass up
    _N.set(e[8], e[9], e[10]).normalize(); // glass front (towards the viewer)
    _E.copy(eye);
    const h = _E.clone().sub(_C).dot(_N);
    if (h <= 0.001) return false;
    _Ep.copy(_E).addScaledVector(_N, -2 * h); // eye mirrored in the glass
    // camera basis: looking from the mirrored eye through the glass (camera -z = +N)
    _vn.copy(_N).negate();
    _vu.copy(_B);
    _vr.crossVectors(_vu, _vn).normalize();
    const cam = this.camera;
    cam.position.copy(_Ep);
    cam.quaternion.setFromRotationMatrix(_M.makeBasis(_vr, _vu, _vn));
    cam.updateMatrix();
    cam.updateMatrixWorld(true);
    // frustum through the glass outline; near plane = the glass (nothing behind it is reflected)
    const near = h;
    let l = Infinity, r = -Infinity, b = Infinity, t = -Infinity;
    for (const c of this._local) {
      _R.copy(c).applyMatrix4(m.matrixWorld).sub(_Ep);
      const x = _R.dot(_vr), y = _R.dot(_vu);
      l = Math.min(l, x); r = Math.max(r, x); b = Math.min(b, y); t = Math.max(t, y);
    }
    cam.projectionMatrix.makePerspective(l, r, t, b, near, far);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    // lay the image onto the glass by plane coordinates (only when the eye has moved)
    const key = `${_E.x.toFixed(4)},${_E.y.toFixed(4)},${_E.z.toFixed(4)}`;
    if (key !== this._eyeKey) {
      this._eyeKey = key;
      const pos = m.geometry.attributes.position;
      let uv = m.geometry.attributes.uv;
      if (!uv) { uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2); m.geometry.setAttribute('uv', uv); }
      for (let i = 0; i < pos.count; i++) {
        _P.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).sub(_Ep);
        uv.setXY(i, (_P.dot(_vr) - l) / (r - l), (_P.dot(_vu) - b) / (t - b));
      }
      uv.needsUpdate = true;
    }
    // render (the glass itself hidden; the renderer's own target restored afterwards)
    const prevTarget = renderer.getRenderTarget(), prevXr = renderer.xr.enabled, prevShadow = renderer.shadowMap.autoUpdate;
    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;
    m.visible = false;
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(scene, cam);
    renderer.setRenderTarget(prevTarget);
    m.visible = true;
    renderer.xr.enabled = prevXr;
    renderer.shadowMap.autoUpdate = prevShadow;
    this.renders++;
    return true;
  }

  dispose() { this.rt.dispose(); this.liveMaterial.dispose(); }
}
