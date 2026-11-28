const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const local = name => import(pathToFileURL(path.resolve(__dirname, '../static', name)).href);
const modules = Promise.all([local('vendor/three/three.module.js'), local('vr-input.js'), local('vr-pose.js'), local('vr-math.js')]);

class Session extends EventTarget {
  constructor(sources = []) { super(); this.inputSources = sources; this.visibilityState = 'visible'; }
  emit(type, values = {}) { this.dispatchEvent(Object.assign(new Event(type), values)); }
}
function source(hand, axes = [0, 0, 0, 0], mapping = 'xr-standard') {
  return {handedness: hand, targetRayMode: 'tracked-pointer', targetRaySpace: {}, gamepad: {axes, mapping}};
}
async function harness(sources = [source('left'), source('right')]) {
  const [THREE, {XRControllerInput}] = await modules;
  const rig = new THREE.Group(); rig.position.set(5, 0, 0); rig.updateMatrixWorld(true);
  const selected = [], squeezed = [], session = new Session(sources), reference = {};
  const bridge = new XRControllerInput({THREE, rig,
    onSelect: (control, event) => selected.push({control, event, position: control.controller.getWorldPosition(new THREE.Vector3()).toArray()}),
    onSqueeze: (control, event) => squeezed.push({control, event})});
  function frame(position = [1, 1.5, -2], current = session) {
    return {session: current, getPose(space, ref) {
      assert.equal(ref, reference);
      if (!current.inputSources.some(item => item.targetRaySpace === space)) return null;
      return {transform: {matrix: new THREE.Matrix4().makeTranslation(...position).toArray()}};
    }};
  }
  return {THREE, rig, bridge, session, reference, frame, selected, squeezed};
}

test('pre-existing native sources work without any Three connected event', async () => {
  const h = await harness(); h.bridge.bind(h.session, h.reference);
  assert.deepEqual(h.bridge.sources, h.session.inputSources);
  assert.deepEqual(h.bridge.controls.map(c => c.source.handedness), ['left', 'right']);
  assert.ok(h.bridge.controls.every(c => !c.controller.visible));
  h.bridge.update(h.session, h.frame(), h.reference);
  for (const {controller, line, source} of h.bridge.controls) {
    assert.equal(controller.visible, true); assert.equal(controller.userData.source, source);
    assert.deepEqual(controller.getWorldPosition(new h.THREE.Vector3()).toArray(), [6, 1.5, -2]);
    assert.equal(line.material.depthTest, false); assert.equal(line.material.depthWrite, false); assert.equal(line.renderOrder, 30);
  }
});

test('disconnect events and native snapshot changes hide stale rays and reject stale selections', async () => {
  const h = await harness(); h.bridge.update(h.session, h.frame(), h.reference);
  const left = h.session.inputSources[0], leftControl = h.bridge.controls[0];
  h.session.inputSources = [h.session.inputSources[1]]; h.session.emit('inputsourceschange');
  assert.equal(leftControl.controller.visible, false); assert.equal(leftControl.source, null);
  h.session.emit('select', {inputSource: left, frame: h.frame()}); assert.equal(h.selected.length, 0);
  h.session.inputSources = []; h.bridge.update(h.session, h.frame(), h.reference);
  assert.equal(h.bridge.sources.length, 0); assert.ok(h.bridge.controls.every(c => !c.controller.visible));
});

test('select and squeeze use the event current pose before calling the application', async () => {
  const h = await harness(); h.bridge.update(h.session, h.frame(), h.reference);
  const inputSource = h.session.inputSources[1], eventFrame = h.frame([3, 1, -4]);
  h.session.emit('select', {inputSource, frame: eventFrame});
  assert.equal(h.selected.length, 1); assert.equal(h.selected[0].control.source, inputSource);
  assert.deepEqual(h.selected[0].position, [8, 1, -4]);
  h.session.emit('squeezestart', {inputSource, frame: eventFrame});
  assert.equal(h.squeezed.length, 1); assert.equal(h.squeezed[0].event.frame, eventFrame);
});

test('hidden and blurred sessions suppress interaction and stale tracking poses', async () => {
  const h = await harness(); h.bridge.update(h.session, h.frame(), h.reference);
  for (const visibility of ['hidden', 'visible-blurred']) {
    h.session.visibilityState = visibility; h.session.emit('visibilitychange');
    assert.ok(h.bridge.controls.every(c => !c.controller.visible));
    h.session.emit('select', {inputSource: h.session.inputSources[0], frame: h.frame()});
    h.session.emit('squeezestart', {inputSource: h.session.inputSources[0], frame: h.frame()});
    h.bridge.update(h.session, h.frame(), h.reference);
    assert.equal(h.selected.length, 0); assert.equal(h.squeezed.length, 0);
    assert.ok(h.bridge.controls.every(c => !c.controller.visible));
  }
  h.session.visibilityState = 'visible'; h.bridge.update(h.session, h.frame(), h.reference);
  assert.ok(h.bridge.controls.every(c => c.controller.visible));
});

test('foreign, missing, and nonfinite poses never cause a selection', async () => {
  const h = await harness(); h.bridge.bind(h.session, h.reference);
  const badFrames = [h.frame([1, 2, 3], new Session(h.session.inputSources)),
    {session: h.session, getPose: () => null},
    {session: h.session, getPose: () => ({transform: {matrix: Array(16).fill(NaN)}})},
    {session: h.session, getPose: () => { throw Error('Frame expired'); }}];
  for (const frame of badFrames) {
    h.session.emit('select', {inputSource: h.session.inputSources[0], frame});
    h.bridge.update(h.session, frame, h.reference);
    assert.ok(h.bridge.controls.every(c => !c.controller.visible));
  }
  assert.equal(h.selected.length, 0);
});

test('rebinding removes old events, session end clears input, and disposal frees only bridge objects', async () => {
  const h = await harness(); h.bridge.bind(h.session, h.reference);
  const newer = new Session([source('left')]); h.bridge.bind(newer, h.reference);
  h.session.emit('end'); assert.equal(h.bridge.session, newer);
  h.session.emit('select', {inputSource: h.session.inputSources[0], frame: h.frame()}); assert.equal(h.selected.length, 0);
  newer.emit('end'); assert.equal(h.bridge.session, null); assert.equal(h.bridge.sources.length, 0);
  const unrelated = new h.THREE.Group(); h.rig.add(unrelated); let freed = 0;
  for (const {line} of h.bridge.controls) { line.geometry.addEventListener('dispose', () => freed++); line.material.addEventListener('dispose', () => freed++); }
  h.bridge.dispose(); h.bridge.dispose(); h.bridge.bind(newer, h.reference);
  assert.equal(freed, 4); assert.deepEqual(h.rig.children, [unrelated]); assert.equal(h.bridge.session, null);
});

test('axes respect xr-standard and support sanitized nonstandard PC stick pairs', async () => {
  const [,,, {controlAxes}] = await modules;
  assert.deepEqual(controlAxes(source('left', [.8, -.7, 0, 0])), [0, 0], 'standard touchpad axes must not become thumbstick input');
  assert.deepEqual(controlAxes(source('right', [0, 0, .3, -.9])), [.3, -.9]);
  assert.deepEqual(controlAxes(source('right', [.8, -.7, 0, 0], '')), [.8, -.7]);
  assert.deepEqual(controlAxes(source('right', [.8, -.7, .6, .5], '')), [.6, .5]);
  assert.deepEqual(controlAxes(source('right', [3, -2], '')), [1, -1]);
  assert.deepEqual(controlAxes(source('right', [NaN, Infinity, undefined, -Infinity], '')), [0, 0]);
  assert.deepEqual(controlAxes(null), [0, 0]);
});

test('worldPose preserves virtual rig translation and rotation in the parentless XR camera', async () => {
  const [THREE,, {worldPose}] = await modules;
  const rig = new THREE.Group(), camera = new THREE.PerspectiveCamera(), xrCamera = new THREE.ArrayCamera();
  rig.position.set(10, 2, -3); rig.rotation.y = Math.PI / 2; rig.add(camera); rig.updateMatrixWorld(true);
  xrCamera.position.set(0, 1.6, 0); xrCamera.updateMatrix(); let updates = 0;
  const xr = {isPresenting: true, getCamera: () => xrCamera, updateCamera(value) {
    assert.equal(value, camera); updates++; xrCamera.matrixWorld.multiplyMatrices(rig.matrixWorld, xrCamera.matrix);
  }};
  for (let i = 0; i < 3; i++) {
    const pose = worldPose(camera, xr);
    assert.ok(pose.position.distanceTo(new THREE.Vector3(10, 3.6, -3)) < 1e-10);
    assert.ok(pose.direction.distanceTo(new THREE.Vector3(-1, 0, 0)) < 1e-10);
    assert.ok(new THREE.Vector3(0, 0, -1).applyQuaternion(pose.quaternion).distanceTo(pose.direction) < 1e-10);
    assert.ok(new THREE.Vector3().setFromMatrixPosition(xrCamera.matrixWorld).distanceTo(pose.position) < 1e-10);
  }
  assert.equal(updates, 3);
  // This is the prior bug: Three's world getter overwrites its composed XR matrix.
  assert.notDeepEqual(xrCamera.getWorldPosition(new THREE.Vector3()).toArray(), [10, 3.6, -3]);
});

test('worldPose still updates normal parented desktop cameras', async () => {
  const [THREE,, {worldPose}] = await modules, parent = new THREE.Group(), camera = new THREE.PerspectiveCamera();
  parent.position.set(2, 3, 4); parent.rotation.y = Math.PI; camera.position.set(0, 1, -2); parent.add(camera);
  const pose = worldPose(camera, {isPresenting: false});
  assert.ok(pose.position.distanceTo(new THREE.Vector3(2, 4, 6)) < 1e-10);
  assert.ok(pose.direction.distanceTo(new THREE.Vector3(0, 0, 1)) < 1e-10);
});
