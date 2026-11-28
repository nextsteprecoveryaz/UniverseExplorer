const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {pathToFileURL} = require('node:url');

const source = fs.readFileSync(path.join(__dirname, '../static/vr.js'), 'utf8');
const local = name => import(pathToFileURL(path.resolve(__dirname, '../static', name)).href);
const modules = Promise.all([local('vendor/three/three.module.js'), local('vr-pose.js'), local('vr-math.js'), local('vr-navigation.js')]);
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return {promise, resolve, reject}; }
function close(actual, expected, tolerance = 1e-9) { assert.ok(Math.abs(actual - expected) < tolerance, `${actual} should equal ${expected}`); }
function vectorClose(actual, expected) { actual.toArray().forEach((value, index) => close(value, expected[index])); }
function section(start, end) {
  const first = source.indexOf(start), last = source.indexOf(end, first + start.length);
  assert.ok(first >= 0 && last > first, `Application section ${start} exists`);
  return source.slice(first, last);
}

async function harness() {
  const [THREE, pose, math, navigation] = await modules;
  const nodes = new Map(), $ = id => {
    if (!nodes.has(id)) nodes.set(id, {value: '', textContent: '', hidden: false});
    return nodes.get(id);
  };
  $('vr-field').value = 10; $('vr-quality').value = 'balanced'; $('vr-survey').value = 'optical';
  const rig = new THREE.Group(), camera = new THREE.PerspectiveCamera(), ui = new THREE.Group();
  camera.position.set(0, 1.6, 0); rig.add(camera);
  const xrCamera = new THREE.ArrayCamera(), localPose = new THREE.Object3D();
  localPose.position.set(.3, 1.7, -.4); localPose.updateMatrix();
  const renderer = {xr: {isPresenting: true, getCamera: () => xrCamera, updateCamera() {
    rig.updateMatrixWorld(true); localPose.updateMatrix();
    xrCamera.matrixWorld.multiplyMatrices(rig.matrixWorld, localPose.matrix);
  }}};
  const app = {mode: 'sky', session: {visibilityState: 'visible'}, serial: 1, disposed: false,
    transition: false, fieldTarget: {ra: 90, dec: 10}, config: {surveys: [{id: 'optical', name: 'DSS'}, {id: 'infrared', name: '2MASS'}]}, survey: 'optical'};
  const left = {handedness: 'left', gamepad: {mapping: 'xr-standard', axes: [0, 0, 0, 0]}};
  const right = {handedness: 'right', gamepad: {mapping: 'xr-standard', axes: [0, 0, 0, 0]}};
  const calls = {focus: [], surveys: [], errors: [], panels: 0}, timers = new Map();
  let now = 0, nextTimer = 0, callbacks;
  const sky = {detailInfo: {ra: 90, dec: 10, fov: [10, 10]}, detailTexture: new THREE.Texture(), resolution: 640,
    focus(ra, dec, fov) {
      const gate = deferred(), record = {ra, dec, fov, gate}; calls.focus.push(record);
      return gate.promise.then(() => {
        sky.detailInfo = {ra, dec, fov: [fov, fov]}; sky.detailTexture = new THREE.Texture();
        callbacks.onDetail({texture: sky.detailTexture, ...sky.detailInfo});
        return {settled: true, missingTiles: 0};
      });
    },
    async setSurvey(survey) {
      calls.surveys.push(survey); sky.detailInfo = sky.detailTexture = null; callbacks.onDetail(null);
      for (const call of calls.focus) call.gate.reject(Object.assign(new Error('Survey changed'), {name: 'AbortError'}));
    }};
  const context = vm.createContext({THREE, ...pose, ...math, ...navigation, $, app, rig, camera, renderer, ui,
    input: {sources: [left, right]}, turnArmed: true, lastNavigationPanel: 0,
    imageMaterial: new THREE.MeshBasicMaterial(), windowTexture: sky.detailTexture.clone(),
    fade: {material: {opacity: 0}}, quality: {balanced: {size: 640}},
    performance: {now: () => now}, refreshDestinations() {},
    drawPanel() { calls.panels++; }, status() {}, error(e) { if (e.name !== 'AbortError') calls.errors.push(e); },
    setTimeout(fn, delay) { const id = ++nextTimer; timers.set(id, {fn, at: now + delay}); return id; },
    clearTimeout(id) { timers.delete(id); },
    VRSky: function(options) { callbacks = options; return sky; },
  });
  // Use the production texture callback too: a completed focus must preserve
  // any more recent zoom preview rather than resetting its visible crop.
  vm.runInContext(section('const sky=new VRSky(', 'scene.add(sky.group);'), context);
  vm.runInContext([
    section('function headPose()', 'function resize()'),
    section('function beginNavigation()', 'async function moveInStars('),
    section('async function selectSurvey(', 'async function visit('),
    section('async function inspect()', 'async function reloadSky('),
    section('function placeHeadAt(', 'function approachStar('),
    section('function handleSticks(', 'function updateControllerStatus('),
  ].join('\n'), context);
  async function advance(milliseconds) {
    now += milliseconds;
    const due = [...timers].filter(([, timer]) => timer.at <= now);
    for (const [id, timer] of due) { timers.delete(id); timer.fn(); }
    await flush();
  }
  return {THREE, context, app, sky, calls, timers, $, rig, camera, ui, renderer, localPose, left, right, advance};
}

test('zoom controls retain the selected object while the headset looks at the panel', async () => {
  const h = await harness(); h.localPose.rotation.set(.2, 1.4, 0); h.localPose.updateMatrix();
  h.context.changeZoom(.5); await h.advance(221);
  assert.equal(h.calls.focus.length, 1); const call = h.calls.focus[0];
  assert.equal(call.ra, 90); assert.equal(call.dec, 10); assert.equal(call.fov, 5);
  assert.equal(h.app.fieldTarget.ra, 90); assert.equal(h.app.fieldTarget.dec, 10);
  close(h.context.windowTexture.repeat.x, Math.tan(5 * Math.PI / 360) / Math.tan(10 * Math.PI / 360));
  call.gate.resolve(); await flush(); assert.equal(h.calls.errors.length, 0);
});

test('held zoom coalesces into one latest request, including changes during refinement', async () => {
  const h = await harness();
  for (let i = 0; i < 50; i++) { h.context.changeZoom(.99); await h.advance(10); }
  assert.equal(h.calls.focus.length, 0); await h.advance(221); assert.equal(h.calls.focus.length, 1);
  const first = h.calls.focus[0];
  for (let i = 0; i < 40; i++) { h.context.changeZoom(.99); await h.advance(10); }
  await h.advance(221); assert.equal(h.calls.focus.length, 1, 'Only one focus may be running');
  const latestField = Number(h.$('vr-field').value);
  first.gate.resolve(); await flush();
  close(h.context.windowTexture.repeat.x, Math.tan(latestField * Math.PI / 360) / Math.tan(first.fov * Math.PI / 360));
  await h.advance(221);
  assert.equal(h.calls.focus.length, 2); assert.equal(h.calls.focus[1].fov, latestField);
  h.calls.focus[1].gate.resolve(); await flush(); await h.advance(1000);
  assert.equal(h.calls.focus.length, 2); assert.equal(h.app.pendingField, null); assert.equal(h.app.refiningField, false);
});

test('Look here cancels queued refinement for the previous object', async () => {
  const h = await harness(); h.context.changeZoom(.5);
  h.localPose.rotation.y = 1; h.localPose.updateMatrix();
  const inspecting = h.context.inspect(); assert.equal(h.calls.focus.length, 1);
  const nextTarget = {...h.app.fieldTarget}; assert.notEqual(nextTarget.ra, 90);
  await h.advance(250);
  assert.equal(h.calls.focus.length, 1, 'An old queued zoom must not replace the explicit Look here request');
  assert.equal(h.calls.focus[0].ra, nextTarget.ra);
  h.calls.focus[0].gate.resolve(); await inspecting;
});

test('switching surveys discards a queued old target and permits new refinement', async () => {
  const h = await harness(); h.context.changeZoom(.5); await h.advance(221);
  h.context.changeZoom(.5); h.context.beginNavigation();
  await h.context.selectSurvey('infrared'); await flush(); await h.advance(500);
  assert.equal(h.calls.focus.length, 1); assert.equal(h.app.refiningField, false); assert.equal(h.app.pendingField, null);
  h.app.fieldTarget = {ra: 12, dec: -30}; h.context.changeZoom(.5); await h.advance(221);
  assert.equal(h.calls.focus.length, 2); assert.equal(h.calls.focus[1].ra, 12); assert.equal(h.calls.surveys[0].id, 'infrared');
  h.calls.focus[1].gate.resolve(); await flush(); assert.equal(h.calls.errors.length, 0);
});

test('Gaia motion follows headset floor heading and snap turns pivot around the head', async () => {
  const h = await harness(); h.app.mode = 'stars'; h.localPose.rotation.set(.4, Math.PI / 2, 0, 'YXZ');
  h.rig.position.set(4, .2, -3); const before = h.context.headPose().position;
  h.left.gamepad.axes[3] = -1; h.context.handleSticks(.05);
  const after = h.context.headPose().position; vectorClose(after.clone().sub(before), [-.04, 0, 0]);
  h.left.gamepad.axes[3] = 0; h.right.gamepad.axes[2] = 1;
  const beforeTurn = h.context.headPose(); h.context.handleSticks(.05); const afterTurn = h.context.headPose();
  vectorClose(afterTurn.position, beforeTurn.position.toArray());
  const expected = beforeTurn.direction.clone().applyAxisAngle(new h.THREE.Vector3(0, 1, 0), -Math.PI / 6);
  vectorClose(afterTurn.direction, expected.toArray());
  const held = afterTurn.direction.clone(); h.context.handleSticks(.05); vectorClose(h.context.headPose().direction, held.toArray());
  h.right.gamepad.axes[2] = 0; h.right.gamepad.axes[3] = -1; h.context.handleSticks(.05);
  close(h.context.headPose().position.y, afterTurn.position.y + .025);
  assert.equal(h.calls.focus.length, 0);
});

test('sky steering moves its selected target and view together without moving the physical head', async () => {
  const h = await harness(); const before = h.context.headPose();
  const target = new h.THREE.Vector3(...(await modules)[2].skyVector(h.app.fieldTarget.ra, h.app.fieldTarget.dec));
  h.left.gamepad.axes[2] = 1; h.context.handleSticks(.05);
  const after = h.context.headPose(), angle = -35 * Math.PI / 180 * .05 * (10 / 30);
  vectorClose(after.position, before.position.toArray());
  vectorClose(after.direction, before.direction.clone().applyAxisAngle(new h.THREE.Vector3(0, 1, 0), angle).toArray());
  const actualTarget = new h.THREE.Vector3(...(await modules)[2].skyVector(h.app.fieldTarget.ra, h.app.fieldTarget.dec));
  vectorClose(actualTarget, target.applyAxisAngle(new h.THREE.Vector3(0, 1, 0), angle).toArray());
  assert.equal(h.app.pendingField.ra, h.app.fieldTarget.ra);
});

test('snap-turning while steering does not jump the selected telescope target thirty degrees', async () => {
  const panOnly = await harness(), withTurn = await harness();
  panOnly.left.gamepad.axes[2] = withTurn.left.gamepad.axes[2] = 1;
  withTurn.right.gamepad.axes[2] = 1;
  panOnly.context.handleSticks(.05); withTurn.context.handleSticks(.05);
  close(withTurn.app.fieldTarget.ra, panOnly.app.fieldTarget.ra);
  close(withTurn.app.fieldTarget.dec, panOnly.app.fieldTarget.dec);
  const direction = panOnly.context.headPose().direction.clone().applyAxisAngle(new panOnly.THREE.Vector3(0, 1, 0), -Math.PI / 6);
  vectorClose(withTurn.context.headPose().direction, direction.toArray());
});

test('native hand sources cannot shadow the thumbsticks on connected controllers', async () => {
  const h = await harness(); h.app.mode = 'stars';
  h.context.input.sources.unshift({handedness: 'left', hand: {}}, {handedness: 'right', hand: {}});
  h.left.gamepad.axes[3] = -1; h.right.gamepad.axes[3] = -1;
  const before = h.context.headPose().position; h.context.handleSticks(.05);
  vectorClose(h.context.headPose().position.sub(before), [0, .025, -.04]);
});

test('background headset sessions and transitions suppress controller motion and zoom', async () => {
  const h = await harness(); h.left.gamepad.axes[2] = 1; h.right.gamepad.axes[3] = -1;
  const before = h.context.headPose();
  for (const visibilityState of ['hidden', 'visible-blurred']) {
    h.app.session.visibilityState = visibilityState; h.context.handleSticks(.05);
  }
  h.app.session.visibilityState = 'visible'; h.app.transition = true; h.context.handleSticks(.05);
  vectorClose(h.context.headPose().position, before.position.toArray()); vectorClose(h.context.headPose().direction, before.direction.toArray());
  assert.equal(Number(h.$('vr-field').value), 10); assert.equal(h.timers.size, 0);
});

test('leaving the sky cancels pending zoom without starting a hidden capture', async () => {
  const h = await harness(); h.context.changeZoom(.5);
  h.context.beginNavigation(); h.app.mode = 'stars';
  await h.advance(500); assert.equal(h.calls.focus.length, 0); assert.equal(h.app.pendingField, null);
  h.app.mode = 'sky'; h.context.changeZoom(.5); h.app.disposed = true;
  await h.advance(500); assert.equal(h.calls.focus.length, 0);
});

test('rendered panel buttons match real Three ray hits after controls are repositioned', async () => {
  const h = await harness(), THREE = h.THREE;
  const ctx = {clearRect() {}, fillRect() {}, fillText() {}, measureText(text) { return {width: text.length * 12}; }};
  const panelCanvas = {width: 1024, height: 1220, getContext: () => ctx};
  const imageWindow = new THREE.Mesh(new THREE.PlaneGeometry(1.35, 1.35), new THREE.MeshBasicMaterial());
  imageWindow.position.set(-.72, 0, 0); h.ui.add(imageWindow);
  const markers = new THREE.Group(), starsGroup = new THREE.Group(); markers.visible = starsGroup.visible = false;
  Object.assign(h.context, {panelCanvas, panelContext: ctx, panelTexture: {}, titleCanvas: {getContext: () => ctx}, titleTexture: {},
    imageWindow, imageTitle: {}, audio: {paused: true}, buttons: [], markers, starsGroup, raycaster: new THREE.Raycaster()});
  Object.assign(h.app, {story: [], page: 0, stops: [], index: 0, window: true});
  vm.runInContext(section('const panel=new THREE.Mesh(', 'const imageMaterial='), h.context);
  vm.runInContext(section('function wrap(', 'function pauseAudio('), h.context);
  vm.runInContext(section('function intersect(', 'function pick('), h.context);
  h.context.drawPanel(); const panel = vm.runInContext('panel', h.context);
  h.ui.position.set(.1, 1.4, -2.8); h.ui.rotation.set(-.1, .2, .03); h.ui.updateMatrixWorld(true);
  const origin = new THREE.Vector3(0, 1.7, 0);
  function rayForPixel(x, y) {
    const target = panel.localToWorld(new THREE.Vector3((x / 1024 - .5) * 1.35, (.5 - y / 1220) * 1.608, 0));
    return new THREE.Ray(origin.clone(), target.sub(origin).normalize());
  }
  assert.equal(h.context.buttons.length, 12);
  for (const button of h.context.buttons) {
    const hit = h.context.intersect(rayForPixel(button.x + button.width / 2, button.y + button.height / 2));
    assert.equal(hit?.action, button.action, `The ${button.action} canvas button must match its hit region`);
  }
  const blankRay = rayForPixel(400, 350), marker = new THREE.Mesh(new THREE.SphereGeometry(.4), new THREE.MeshBasicMaterial());
  marker.position.copy(blankRay.at(8, new THREE.Vector3())); marker.userData.destination = 'behind-panel';
  markers.add(marker); markers.visible = true; markers.updateMatrixWorld(true);
  assert.equal(h.context.intersect(blankRay), null, 'Text and blank panel space block sky selection');
});
