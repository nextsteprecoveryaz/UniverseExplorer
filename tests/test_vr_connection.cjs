const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../static/vr.js'), 'utf8');
const connectionSource = source.slice(source.indexOf('const xrConnection='), source.indexOf('function frame('));
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return {promise, resolve, reject};
}
class Session extends EventTarget {
  ended = 0;
  visibilityState = 'visible';
  async requestReferenceSpace() { return {}; }
  async end() { this.ended++; this.dispatchEvent(new Event('end')); }
}
function pose(value) {
  return {value, y: 1.6, clone() { return pose(this.value); }, copy(other) { this.value = other.value; return this; }};
}
function harness({supported = async () => true, request = async () => new Session()} = {}) {
  const nodes = new Map(), el = id => {
    if (!nodes.has(id)) nodes.set(id, {textContent: '', disabled: false, open: true, value: 'balanced'});
    return nodes.get(id);
  };
  const calls = {support: 0, request: 0, setup: 0, restored: 0, errors: []};
  const xr = new EventTarget();
  xr.isSessionSupported = (...args) => { calls.support++; return supported(...args); };
  xr.requestSession = (...args) => { calls.request++; return request(...args); };
  const document = new EventTarget(); document.hidden = false;
  const window = new EventTarget(), timers = new Map(); let nextTimer = 0;
  const app = {session: null, disposed: false, mode: 'sky'};
  const camera = {position: pose('desktop-camera'), quaternion: pose('desktop-rotation')};
  const rig = {position: pose('desktop-rig'), quaternion: pose('desktop-rig-rotation')};
  const renderer = {xr: {setReferenceSpaceType() {}, setFramebufferScaleFactor() {}, setFoveation() {}, async setSession() { calls.setup++; }}, setAnimationLoop() {}};
  const context = vm.createContext({$, app, camera, rig, renderer, input: {bind() {}, unbind() {}}, navigator: {xr}, document, window,
    isSecureContext: true, quality: {balanced: {scale: 1}}, turnArmed: true, zoomArmed: true, previousFrame: 0,
    queueMicrotask, pauseAudio() {}, resize() { calls.restored++; }, anchorUI() {}, drawPanel() {}, frame() {},
    error(e) { calls.errors.push(e.message); },
    setTimeout(fn, delay) { const id = ++nextTimer; timers.set(id, {fn, delay}); return id; },
    clearTimeout(id) { timers.delete(id); }
  });
  function $(id) { return el(id); }
  vm.runInContext(connectionSource, context);
  const state = vm.runInContext('xrConnection', context);
  return {el, calls, xr, document, window, timers, state, app, camera, rig, renderer, context,
    check: context.checkXR, enter: context.enterVR, refresh: context.refreshXRConnection,
    bind: context.bindXRConnection, dispose: context.disposeXRConnection, visibility: context.updateVRVisibility};
}

// Exercise the actual bundled Three scheduling implementation. In r180,
// setAnimationLoop starts window RAF; the sessionstart event stops that owner.
const threeSource = fs.readFileSync(path.join(__dirname, '../static/vendor/three/three.module.js'), 'utf8');
const animationSource = threeSource.slice(threeSource.indexOf('function WebGLAnimation()'), threeSource.indexOf('function WebGLAttributes('));
const rendererLoopStart = threeSource.lastIndexOf('let onAnimationFrameCallback = null;');
const rendererLoopSource = threeSource.slice(rendererLoopStart, threeSource.indexOf('// Rendering', rendererLoopStart));
function animationQueue() {
  let id = 0; const pending = new Map();
  return {requestAnimationFrame(fn) { const key = ++id; pending.set(key, fn); return key; },
    cancelAnimationFrame(key) { pending.delete(key); }, get count() { return pending.size; },
    tick(time, frame) { const callbacks = [...pending.values()]; pending.clear(); for (const fn of callbacks) fn(time, frame); }};
}
function useThreeScheduling(h, setup = Promise.resolve()) {
  const desktop = animationQueue(), headset = animationQueue(), frames = [], events = new Map();
  const xr = h.renderer.xr; let xrCallback = null;
  xr.isPresenting = false;
  xr.addEventListener = (name, listener) => { if (!events.has(name)) events.set(name, []); events.get(name).push(listener); };
  const dispatch = name => { for (const listener of events.get(name) || []) listener(); };
  xr.setAnimationLoop = callback => { xrCallback = callback; };
  h.context.self = desktop; h.context.xr = xr;
  vm.runInContext(animationSource, h.context);
  const animation = vm.runInContext('new WebGLAnimation()', h.context);
  animation.setContext(headset); animation.setAnimationLoop((time, frame) => { if (xrCallback) xrCallback(time, frame); });
  vm.runInContext('(function(){' + rendererLoopSource + '})', h.context).call(h.renderer);
  xr.setSession = async session => {
    h.calls.setup++; await setup;
    session.addEventListener('end', () => { animation.stop(); xr.isPresenting = false; dispatch('sessionend'); });
    animation.start(); xr.isPresenting = true; dispatch('sessionstart');
  };
  h.context.frame = (time, frame) => frames.push({time, owner: frame ? 'headset' : 'desktop'});
  h.renderer.setAnimationLoop(h.context.frame);
  h.document.addEventListener('visibilitychange', h.visibility);
  return {desktop, headset, frames};
}

test('support checks are serialized and a connection change invalidates the old result', async () => {
  const first = deferred(), next = deferred(); let active = 0, peak = 0, count = 0;
  const h = harness({supported: () => {
    active++; peak = Math.max(peak, active);
    return (++count === 1 ? first.promise : next.promise).finally(() => active--);
  }});
  const checking = h.check(); assert.equal(h.check(), checking);
  await tick(); assert.equal(h.calls.support, 1);
  h.refresh(); h.refresh(); first.resolve(false); await checking; await tick();
  assert.equal(h.calls.support, 2); assert.equal(peak, 1);
  assert.equal(h.state.supported, null, 'stale unavailable result must not reach the UI');
  assert.doesNotMatch(h.el('xr-status').textContent, /No headset/);
  next.resolve(true); await h.state.check;
  assert.equal(h.el('enter-vr').disabled, false); assert.equal(h.calls.request, 0);
});

test('focus, visibility and device changes refresh detection without requesting a session', async () => {
  let available = false;
  const h = harness({supported: async () => available}); h.bind(); h.bind();
  await h.check(); assert.equal(h.el('enter-vr').disabled, true);
  available = true; h.window.dispatchEvent(new Event('focus')); await h.state.check;
  assert.equal(h.el('enter-vr').disabled, false);
  h.document.hidden = true; h.document.dispatchEvent(new Event('visibilitychange'));
  h.xr.dispatchEvent(new Event('devicechange')); assert.equal(h.calls.support, 2);
  h.document.hidden = false; h.document.dispatchEvent(new Event('visibilitychange')); await h.state.check;
  h.xr.dispatchEvent(new Event('devicechange')); await h.state.check;
  assert.equal(h.calls.support, 4); assert.equal(h.calls.request, 0);
  h.dispose(); h.window.dispatchEvent(new Event('focus')); assert.equal(h.calls.support, 4);
});

test('native startup stays pending with guidance and blocks double entry and support probes', async () => {
  const pending = deferred(), session = new Session();
  const h = harness({request: () => pending.promise}); h.bind(); await h.check();
  const entering = h.enter();
  assert.equal(h.calls.request, 1, 'requestSession must run synchronously from the click');
  assert.equal(h.el('enter-vr').textContent, 'Starting VR…'); assert.equal(h.el('enter-vr').disabled, true);
  assert.equal(h.el('check-vr').disabled, true); assert.equal(h.el('vr-quality').disabled, true);
  await h.enter(); await h.check(); h.window.dispatchEvent(new Event('focus')); h.xr.dispatchEvent(new Event('devicechange'));
  h.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(h.calls.request, 1); assert.equal(h.calls.support, 1);
  const slow = [...h.timers.values()].find(t => t.delay === 10000); assert.ok(slow); slow.fn();
  assert.match(h.el('xr-status').textContent, /Still starting VR/);
  assert.match(h.el('xr-status').textContent, /Quest Link/);
  assert.equal(h.state.supported, true); assert.equal(h.state.pending, true); assert.equal(session.ended, 0);
  pending.resolve(session); await entering;
  assert.equal(h.app.session, session); assert.equal(h.el('enter-vr').textContent, 'Exit VR');
  assert.equal(h.el('enter-vr').disabled, false); assert.equal(h.state.pending, false);
  assert.equal(h.state.slowTimer, null); assert.match(h.el('xr-status').textContent, /VR connected/);
  await h.check(); h.refresh(); assert.equal(h.calls.support, 1); assert.equal(h.el('enter-vr').disabled, false);
});

test('an entry attempt during detection cannot overlap the support probe', async () => {
  const pending = deferred(), h = harness({supported: () => pending.promise});
  const checking = h.check(); await h.enter(); await tick();
  assert.equal(h.calls.support, 1); assert.equal(h.calls.request, 0);
  pending.resolve(true); await checking;
  await h.enter(); assert.equal(h.calls.request, 1);
});

test('a rejected native request enables explicit retry and preserves the actual error', async () => {
  const pending = deferred(), h = harness({request: () => pending.promise}); await h.check();
  const entering = h.enter(); pending.reject(new Error('Permission denied')); await entering;
  assert.equal(h.state.pending, false); assert.equal(h.state.slowTimer, null);
  assert.equal(h.el('enter-vr').textContent, 'Enter VR'); assert.equal(h.el('enter-vr').disabled, false);
  assert.equal(h.el('check-vr').disabled, false); assert.equal(h.el('vr-quality').disabled, false);
  assert.match(h.el('xr-status').textContent, /Permission denied/); assert.equal(h.calls.request, 1);
});

test('leaving the page during startup closes a late session without opening the renderer', async () => {
  const pending = deferred(), session = new Session(), h = harness({request: () => pending.promise});
  await h.check(); const entering = h.enter(); h.app.disposed = true; h.dispose(); pending.resolve(session); await entering;
  assert.equal(session.ended, 1); assert.equal(h.calls.setup, 0); assert.equal(h.app.session, null);
  assert.equal(h.timers.size, 0); assert.equal(h.state.pending, false);
});

test('session exit restores desktop pose and permits another explicit entry', async () => {
  const first = new Session(), second = new Session(); let count = 0;
  const h = harness({request: async () => ++count === 1 ? first : second}); await h.check(); await h.enter();
  h.camera.position.value = 'headset-camera'; h.rig.position.value = 'headset-rig';
  await h.enter(); await tick();
  assert.equal(first.ended, 1); assert.equal(h.app.session, null);
  assert.equal(h.camera.position.value, 'desktop-camera'); assert.equal(h.rig.position.value, 'desktop-rig');
  assert.equal(h.calls.restored, 1); assert.equal(h.el('enter-vr').textContent, 'Enter VR');
  assert.equal(h.el('vr-quality').disabled, false);
  await h.enter(); assert.equal(h.app.session, second); assert.equal(h.calls.request, 2);
});

test('a session ending during renderer initialization cannot leave an Exit VR button', async () => {
  const session = new Session(), h = harness({request: async () => session});
  h.renderer.xr.setSession = async () => { await session.end(); };
  await h.check(); await h.enter(); await tick();
  assert.equal(h.app.session, null); assert.equal(h.el('enter-vr').textContent, 'Enter VR');
  assert.equal(h.el('enter-vr').disabled, false); assert.doesNotMatch(h.el('xr-status').textContent, /VR connected/);
});

test('Three sessionstart hands all rendering to headset RAF without restarting desktop RAF', async () => {
  const h = harness(), loops = useThreeScheduling(h); await h.check();
  loops.desktop.tick(1); assert.equal(loops.frames.at(-1).owner, 'desktop');
  await h.enter(); assert.equal(loops.desktop.count, 0); assert.equal(loops.headset.count, 1);
  loops.frames.length = 0;
  for (let time = 10; time <= 30; time += 10) {
    loops.desktop.tick(time); loops.headset.tick(time, {session: h.app.session});
  }
  assert.deepEqual(loops.frames.map(frame => frame.owner), ['headset', 'headset', 'headset']);
  assert.equal(loops.desktop.count, 0); assert.equal(loops.headset.count, 1);
});

test('tab visibility changes cannot restart desktop RAF or clear the active XR callback', async () => {
  const h = harness(), loops = useThreeScheduling(h); await h.check(); await h.enter();
  for (const hidden of [true, false, true, false]) {
    h.document.hidden = hidden; h.document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(loops.desktop.count, 0); assert.equal(loops.headset.count, 1);
    loops.headset.tick(50, {session: h.app.session});
  }
  assert.equal(loops.frames.length, 4); assert.ok(loops.frames.every(frame => frame.owner === 'headset'));
});

test('pending native and renderer setup retain the callback through visibility changes', async () => {
  const native = deferred(), setup = deferred(), session = new Session();
  const h = harness({request: () => native.promise}), loops = useThreeScheduling(h, setup.promise); await h.check();
  const entering = h.enter(); h.document.hidden = true; h.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(loops.desktop.count, 1, 'pending native startup must not remove the callback');
  native.resolve(session); await tick(); assert.equal(h.app.session, session); assert.equal(h.renderer.xr.isPresenting, false);
  h.document.hidden = false; h.document.dispatchEvent(new Event('visibilitychange'));
  setup.resolve(); await entering;
  assert.equal(loops.desktop.count, 0); assert.equal(loops.headset.count, 1);
  loops.headset.tick(20, {session}); assert.equal(loops.frames.at(-1).owner, 'headset');
});

test('exiting XR restores one desktop loop and respects hidden-tab pause', async () => {
  const h = harness(), loops = useThreeScheduling(h); await h.check(); await h.enter();
  await h.enter(); await tick(); assert.equal(loops.desktop.count, 1); assert.equal(loops.headset.count, 0);
  loops.desktop.tick(20); assert.equal(loops.frames.at(-1).owner, 'desktop');
  await h.enter(); h.document.hidden = true; h.document.dispatchEvent(new Event('visibilitychange'));
  await h.enter(); await tick(); assert.equal(loops.desktop.count, 0); assert.equal(loops.headset.count, 0);
  h.document.hidden = false; h.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(loops.desktop.count, 1); assert.equal(loops.headset.count, 0);
});
