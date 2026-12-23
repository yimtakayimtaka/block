'use strict';
// Minimal three.js stand-in used by tools/test-charrig.js and the headless UI tests (no WebGL needed).
// It implements real transform maths (position / Euler XYZ / scale -> world matrices) so rigs can be compared numerically.
(function (root) {
  let uid = 1;
  class Vector3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(o) { return this.set(o.x, o.y, o.z); } clone() { return new Vector3(this.x, this.y, this.z); }
    add(o) { this.x += o.x; this.y += o.y; this.z += o.z; return this; } sub(o) { this.x -= o.x; this.y -= o.y; this.z -= o.z; return this; }
    multiplyScalar(k) { this.x *= k; this.y *= k; this.z *= k; return this; }
    length() { return Math.hypot(this.x, this.y, this.z); } normalize() { const l = this.length() || 1; return this.multiplyScalar(1 / l); }
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
    dot(o) { return this.x * o.x + this.y * o.y + this.z * o.z; }
    setFromMatrixPosition(m) { return this.set(m.e[12], m.e[13], m.e[14]); }
  }
  class Euler { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; this.order = 'XYZ'; } set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } copy(o) { return this.set(o.x, o.y, o.z); } }
  class Color { constructor(c) { this.set(c); } set(c) { this.value = c === undefined ? 0xffffff : c; return this; } getHexString() { return String(this.value); } clone() { return new Color(this.value); } }
  class Matrix4 {
    constructor() { this.e = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
    static mul(a, b) { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; }
    compose(p, eu, s) {
      const cx = Math.cos(eu.x), sx = Math.sin(eu.x), cy = Math.cos(eu.y), sy = Math.sin(eu.y), cz = Math.cos(eu.z), sz = Math.sin(eu.z);
      const Rx = [1, 0, 0, 0, 0, cx, sx, 0, 0, -sx, cx, 0, 0, 0, 0, 1], Ry = [cy, 0, -sy, 0, 0, 1, 0, 0, sy, 0, cy, 0, 0, 0, 0, 1], Rz = [cz, sz, 0, 0, -sz, cz, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      const R = Matrix4.mul(Matrix4.mul(Rx, Ry), Rz); // XYZ order: Rx * Ry * Rz
      const S = [s.x, 0, 0, 0, 0, s.y, 0, 0, 0, 0, s.z, 0, 0, 0, 0, 1], T = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, p.x, p.y, p.z, 1];
      this.e = Matrix4.mul(T, Matrix4.mul(R, S)); return this;
    }
  }
  class Object3D {
    constructor() { this.uuid = 'o' + (uid++); this.name = ''; this.children = []; this.parent = null; this.position = new Vector3(); this.rotation = new Euler(); this.scale = new Vector3(1, 1, 1); this.visible = true; this.userData = {}; this.matrixWorld = new Matrix4(); this.castShadow = false; this.receiveShadow = false; }
    add(...os) { for (const o of os) { if (o.parent) o.parent.remove(o); o.parent = this; this.children.push(o); } return this; }
    remove(...os) { for (const o of os) { const i = this.children.indexOf(o); if (i >= 0) { this.children.splice(i, 1); o.parent = null; } } return this; }
    traverse(fn) { fn(this); for (const c of this.children.slice()) c.traverse(fn); }
    updateMatrixWorld() { const local = new Matrix4().compose(this.position, this.rotation, this.scale).e; this.matrixWorld.e = this.parent ? Matrix4.mul(this.parent.matrixWorld.e, local) : local; for (const c of this.children) c.updateMatrixWorld(); }
    getWorldPosition(t) { let top = this; while (top.parent) top = top.parent; top.updateMatrixWorld(); return (t || new Vector3()).setFromMatrixPosition(this.matrixWorld); }
    lookAt() { } clone() { const o = Object.assign(Object.create(Object.getPrototypeOf(this)), this); o.uuid = 'o' + (uid++); o.position = this.position.clone(); o.rotation = new Euler().copy(this.rotation); o.scale = this.scale.clone(); o.children = []; o.parent = null; o.userData = Object.assign({}, this.userData); o.matrixWorld = new Matrix4(); for (const c of this.children) o.add(c.clone()); return o; }
  }
  class Group extends Object3D { constructor() { super(); this.isGroup = true; } }
  class Scene extends Group { }
  class Mesh extends Object3D { constructor(g, m) { super(); this.isMesh = true; this.geometry = g; this.material = m; } }
  class Line extends Object3D { constructor(g, m) { super(); this.isLine = true; this.geometry = g; this.material = m; } }
  class LineSegments extends Line { }
  class Points extends Object3D { constructor(g, m) { super(); this.geometry = g; this.material = m; } }
  class Camera extends Object3D { constructor() { super(); this.up = new Vector3(0, 1, 0); this.aspect = 1; this.fov = 50; } updateProjectionMatrix() { } }
  class OrthographicCamera extends Camera { constructor(l, r, t, b, n, f) { super(); this.left = l; this.right = r; this.top = t; this.bottom = b; this.near = n; this.far = f; } }
  class PerspectiveCamera extends Camera { constructor(fov, aspect, near, far) { super(); this.fov = fov; this.aspect = aspect; this.near = near; this.far = far; } }
  class Light extends Object3D { constructor(a, b, c) { super(); this.color = a; this.intensity = c; this.shadow = { mapSize: { set() { } }, camera: {}, dispose() { } }; } }
  class Geo { constructor(type, ...params) { this.type = type; this.parameters = params; this.userData = {}; } dispose() { this.disposed = true; } rotateX() { return this; } translate() { return this; } }
  class BufferAttribute { constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; this.count = array.length / itemSize; } setXYZ(i, x, y, z) { this.array[i * 3] = x; this.array[i * 3 + 1] = y; this.array[i * 3 + 2] = z; } }
  class BufferGeometry extends Geo { constructor() { super('BufferGeometry'); this.attributes = {}; this.index = null; } setAttribute(n, a) { this.attributes[n] = a; return this; } setIndex(i) { this.index = { array: Array.isArray(i) ? i : i.array }; return this; } computeVertexNormals() { } computeBoundingSphere() { } }
  const geos = {};
  for (const n of ['Box', 'Sphere', 'Cylinder', 'Cone', 'Plane', 'Circle', 'Ring', 'Torus', 'Dodecahedron', 'Shape', 'Edges', 'Wireframe']) geos[n + 'Geometry'] = class extends Geo { constructor(...p) { super(n + 'Geometry', ...p); } };
  class Mat { constructor(o = {}) { Object.assign(this, o); this.uuid = 'm' + (uid++); this.userData = {}; } dispose() { this.disposed = true; } clone() { return new this.constructor(this); } }
  class MeshLambertMaterial extends Mat { } class MeshBasicMaterial extends Mat { } class LineBasicMaterial extends Mat { } class PointsMaterial extends Mat { } class MeshStandardMaterial extends Mat { }
  class CanvasTexture { constructor(c) { this.image = c; this.uuid = 't' + (uid++); this.needsUpdate = false; } dispose() { } }
  class ShapePath { moveTo() { return this; } lineTo() { return this; } closePath() { return this; } }
  class Raycaster { constructor() { this.ray = { origin: new Vector3(), direction: new Vector3() }; } setFromCamera() { } intersectObjects() { return []; } intersectObject() { return []; } }
  class Vector2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } set(x, y) { this.x = x; this.y = y; return this; } }
  class WebGLRenderer {
    constructor(o = {}) { this.domElement = o.canvas || (typeof document !== 'undefined' ? document.createElement('canvas') : {}); this.shadowMap = { enabled: false }; this.renders = 0; }
    setSize() { } setPixelRatio() { } setClearColor() { } setViewport() { } setScissor() { } setScissorTest() { } render() { this.renders++; } dispose() { }
  }
  // --- additions used by particles.js (update 13)
  Vector3.prototype.addScaledVector = function (o, k) { this.x += o.x * k; this.y += o.y * k; this.z += o.z * k; return this; };
  Vector3.prototype.crossVectors = function (a, b) { return this.set(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); };
  Vector3.prototype.applyQuaternion = function () { return this; };
  Vector3.prototype.applyMatrix4 = function (m) { const e = m.e; return this.set(this.x + e[12], this.y + e[13], this.z + e[14]); };
  class Quaternion { constructor() { this.x = 0; this.y = 0; this.z = 0; this.w = 1; } setFromUnitVectors() { return this; } copy() { return this; } invert() { return this; } multiply() { return this; } }
  Color.prototype.copy = function (o) { this.value = o.value; return this; };
  Color.prototype.lerp = function () { return this; };
  const prevCtor = Object3D.prototype;
  Vector3.prototype.setScalar = function (k) { return this.set(k, k, k); };
  Object.defineProperty(Object3D.prototype, 'quaternion', { get() { return this._q || (this._q = new Quaternion()); }, configurable: true });
  const origAdd = Object3D.prototype.add;
  Object3D.prototype.getWorldQuaternion = function () { return new Quaternion(); };
  Object3D.prototype.rotateZ = function () { return this; };
  Object3D.prototype.updateMatrixWorld = Object3D.prototype.updateMatrixWorld;
  root.THREE = Object.assign({
    Vector3, Vector2, Euler, Color, Matrix4, Object3D, Group, Scene, Mesh, Line, LineSegments, Points, Camera, PerspectiveCamera, OrthographicCamera, BufferGeometry, BufferAttribute,
    Float32BufferAttribute: BufferAttribute, MeshLambertMaterial, MeshBasicMaterial, MeshStandardMaterial, LineBasicMaterial, PointsMaterial, CanvasTexture, Shape: ShapePath, Raycaster, WebGLRenderer,
    HemisphereLight: Light, DirectionalLight: Light, AmbientLight: Light, PointLight: Light,
    Quaternion, AdditiveBlending: 2, NormalBlending: 1, DoubleSide: 2, FrontSide: 0, NearestFilter: 1003, LinearFilter: 1006,
  }, geos);
})(typeof window !== 'undefined' ? window : globalThis);
