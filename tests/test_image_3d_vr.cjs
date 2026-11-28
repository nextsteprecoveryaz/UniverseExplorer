const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {pathToFileURL} = require('node:url');
const source = fs.readFileSync(path.join(__dirname, '../static/image-3d.js'), 'utf8')
  .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '').split('\nlet workspace;')[0];
const THREE = import(pathToFileURL(path.join(__dirname, '../static/vendor/three/three.module.js')).href);
const tick = () => new Promise(resolve => setImmediate(resolve));
function harness(extra = {}) {
  const context = vm.createContext({queueMicrotask, console, setTimeout, clearTimeout, ...extra});
  vm.runInContext(source, context);
  return {context, Session: vm.runInContext('Image3DVRSession', context), prototype: vm.runInContext('Image3DWorkspace.prototype', context), reference: vm.runInContext('image3DReferenceSpace', context)};
}
class Session extends EventTarget {
  ended = 0;
  async end() { this.ended++; this.dispatchEvent(new Event('end')); }
  async requestReferenceSpace() { return {}; }
}
test('VR is requested synchronously from start, deduplicated, and never requests a new model', async () => {
  const {Session: VR} = harness(), requests = []; let resolve;
  const session = new Session();
  const vr = new VR({xr: {requestSession: (...args) => { requests.push(args); return new Promise(done => resolve = done); }}, canStart: () => true, start: async () => {}, finish: () => {}});
  const first = vr.start(), second = vr.start();
  assert.equal(requests.length, 1); assert.equal(first, second);
  assert.equal(requests[0][0], 'immersive-vr'); assert.deepEqual(Array.from(requests[0][1].optionalFeatures), ['local-floor']);
  resolve(session); await first; assert.equal(vr.session, session);
  await vr.end(); assert.equal(vr.session, null); assert.equal(session.ended, 1);
});
test('closing during the permission prompt ends a late session without opening a viewer', async () => {
  const {Session: VR} = harness(); let resolve, setups = 0;
  const session = new Session();
  const vr = new VR({xr: {requestSession: () => new Promise(done => resolve = done)}, canStart: () => true, start: async () => { setups++; }, finish: () => {}});
  const start = vr.start(), end = vr.end(); resolve(session); await Promise.all([start, end]);
  assert.equal(setups, 0); assert.equal(session.ended, 1); assert.equal(vr.session, null);
});
test('floor reference falls back to local without another immersive-session request', async () => {
  const {reference} = harness(), calls = [];
  assert.equal(await reference({requestReferenceSpace: async name => { calls.push(name); if (name === 'local-floor') throw Error('unsupported'); return {}; }}), 'local');
  assert.deepEqual(calls, ['local-floor', 'local']);
});
test('setup failures end the session and restore once after the renderer end event', async () => {
  const {Session: VR} = harness(), events = [], session = new Session();
  const vr = new VR({xr: {requestSession: async () => session}, canStart: () => true,
    start: async () => { session.addEventListener('end', () => events.push('renderer')); throw Error('device unavailable'); }, finish: () => events.push('restore')});
  await assert.rejects(vr.start(), /device unavailable/); await tick();
  assert.deepEqual(events, ['renderer', 'restore']); assert.equal(session.ended, 1); assert.equal(vr.pending, null);
});
test('headset exit restores exactly once and permits another explicit session', async () => {
  const {Session: VR} = harness(), first = new Session(), second = new Session(); let calls = 0, restores = 0;
  const vr = new VR({xr: {requestSession: async () => ++calls === 1 ? first : second}, canStart: () => true, start: async () => {}, finish: () => restores++});
  await vr.start(); await first.end(); await tick(); assert.equal(restores, 1); assert.equal(vr.session, null);
  await vr.start(); assert.equal(vr.session, second); await vr.end(); await tick(); assert.equal(restores, 2);
});
async function viewerHarness() {
  const three = await THREE;
  const context2d = {fillRect() {}, strokeRect() {}, fillText() {}};
  const document = {hidden: false, createElement: () => ({getContext: () => context2d})};
  const {prototype} = harness({THREE: three, document});
  const model = new three.Mesh(new three.BoxGeometry(20, 10, 4), new three.MeshBasicMaterial());
  model.position.set(3, 2, 1); model.rotation.set(.1, .2, .3);
  const scene = new three.Scene(); scene.add(model);
  const camera = new three.PerspectiveCamera(40, 1.6, .01, 120); camera.position.set(0, 2, 35); camera.rotation.set(.01, .02, 0);
  const controllers = [new three.Group(), new three.Group()], grips = [new three.Group(), new three.Group()];
  const renderer = {xr: {isPresenting: false, getController: i => controllers[i], getControllerGrip: i => grips[i], setReferenceSpaceType(value) { this.reference = value; },
    setSession: async () => {}, getReferenceSpace: () => ({})}, setAnimationLoop() {}, render() {}};
  const elements = new Map(); const el = selector => { if (!elements.has(selector)) elements.set(selector, {}); return elements.get(selector); };
  const viewer = Object.assign(Object.create(prototype), {renderer, camera, scene, model, controls: {enabled: true}, asset: {mode: 'trellis'}, visible: true, el,
    startRendering() {}, resize() {}, updateVRControls() {}, vr: {end: async () => {}}});
  return {viewer, three, renderer, model, camera, scene, controllers, grips};
}
test('VR presents a metre-scale model from tracked head pose and exactly restores desktop transforms', async () => {
  const {viewer, three, model, camera, scene} = await viewerHarness(); const session = new Session();
  const original = {model: model.matrix.clone(), position: model.position.toArray(), rotation: model.quaternion.toArray(), scale: model.scale.toArray(), camera: camera.position.toArray(), cameraRotation: camera.quaternion.toArray(), fov: camera.fov, aspect: camera.aspect, near: camera.near, far: camera.far};
  await viewer.prepareVR(session, () => true);
  assert.equal(viewer.controls.enabled, false); assert.equal(viewer.renderer.xr.reference, 'local-floor');
  const size = new three.Box3().setFromObject(viewer.vrState.content).getSize(new three.Vector3());
  assert.ok(Math.abs(Math.max(size.x, size.y, size.z) - 1.4) < 1e-8);
  viewer.updateVR({getViewerPose: () => ({transform: {position: {x: 1, y: 1.5, z: 2}, orientation: {x: 0, y: 0, z: 0, w: 1}}})});
  assert.deepEqual(viewer.vrState.stage.position.toArray().map(v => Math.round(v * 100)), [100, 145, 20]);
  viewer.vrState.content.rotation.y = .8; viewer.vrState.content.position.x = 9;
  // Three writes tracked pose and projection into the desktop camera during XR.
  camera.position.set(8, 8, 8); camera.fov = 85; camera.near = .02;
  viewer.finishVR(session);
  assert.equal(model.parent, scene); assert.equal(viewer.vrState, null); assert.equal(viewer.controls.enabled, true);
  assert.deepEqual(model.position.toArray(), original.position); assert.deepEqual(model.quaternion.toArray(), original.rotation); assert.deepEqual(model.scale.toArray(), original.scale);
  assert.deepEqual(camera.position.toArray(), original.camera); assert.deepEqual(camera.quaternion.toArray(), original.cameraRotation);
  for (const key of ['fov', 'aspect', 'near', 'far']) assert.equal(camera[key], original[key]);
});
test('controller squeeze moves only the VR wrapper; release and recenter recover its saved placement', async () => {
  const {viewer, controllers, grips, model} = await viewerHarness(); const session = new Session();
  const original = model.position.toArray(); await viewer.prepareVR(session, () => true);
  const frame = {getViewerPose: () => ({transform: {position: {x: 0, y: 1.6, z: 0}, orientation: {x: 0, y: 0, z: 0, w: 1}}})};
  viewer.updateVR(frame); const vr = viewer.vrState;
  vr.raycaster.intersectObjects = () => [{object: model, distance: 1}];
  controllers[0].dispatchEvent({type: 'squeezestart'}); assert.equal(vr.content.parent, grips[0]);
  grips[0].position.x = .4; controllers[0].dispatchEvent({type: 'squeezeend'}); assert.equal(vr.content.parent, vr.stage); assert.equal(vr.grabbed, null);
  vr.recenter = true; viewer.updateVR(frame); assert.deepEqual(vr.content.position.toArray(), vr.home.position.toArray());
  assert.deepEqual(model.position.toArray(), original);
  viewer.finishVR(session);
  assert.ok(!controllers[0].hasEventListener('squeezestart', vr.controllers[0].squeeze));
});
test('VR disposal waits for session shutdown and cannot dispose a reopened viewer', async () => {
  const {prototype} = harness(), calls = []; let ended;
  const ending = new Promise(resolve => ended = resolve);
  const renderer = {setAnimationLoop: value => calls.push(['loop', value]), domElement: {remove: () => calls.push('detach')}, dispose: () => calls.push('old dispose'), forceContextLoss: () => calls.push('old context')};
  const viewer = Object.assign(Object.create(prototype), {renderer, controls: {dispose: () => calls.push('controls')}, model: null, loadGeneration: 0,
    vr: {end: () => { calls.push('end'); return ending; }}, el: () => ({}), updateVRControls() {}});
  viewer.disposeViewer(); assert.equal(calls.includes('old dispose'), false);
  viewer.renderer = {dispose: () => calls.push('new dispose')}; ended(); await tick();
  assert.ok(calls.indexOf('old dispose') > calls.indexOf('end')); assert.equal(calls.includes('new dispose'), false);
});
