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
  const context = vm.createContext({$, app, camera, rig, renderer, navigator: {xr}, document, window,
    isSecureContext: true, quality: {balanced: {scale: 1}}, turnArmed: true, zoomArmed: true,
    queueMicrotask, pauseAudio() {}, resize() { calls.restored++; }, anchorUI() {}, drawPanel() {}, frame() {},
    error(e) { calls.errors.push(e.message); },
    setTimeout(fn, delay) { const id = ++nextTimer; timers.set(id, {fn, delay}); return id; },
    clearTimeout(id) { timers.delete(id); }
  });
  function $(id) { return el(id); }
  vm.runInContext(connectionSource, context);
  const state = vm.runInContext('xrConnection', context);
  return {el, calls, xr, document, window, timers, state, app, camera, rig, renderer,
    check: context.checkXR, enter: context.enterVR, refresh: context.refreshXRConnection,
    bind: context.bindXRConnection, dispose: context.disposeXRConnection};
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
