const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const modulePromise = import('data:text/javascript;base64,' + Buffer.from(
  fs.readFileSync(path.join(__dirname, '../static/vr-navigation.js'), 'utf8')).toString('base64'));

function close(actual, expected, tolerance = 1e-10) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} should equal ${expected}`);
}

test('sky pan and logarithmic zoom have equal one-second travel at 30, 72, and 120 FPS', async () => {
  const {navigationStep} = await modulePromise;
  for (const fps of [30, 72, 120]) {
    let field = 1, pan = 0;
    for (let i = 0; i < fps; i++) {
      const next = navigationStep({left: [1, 0], right: [0, -1], dt: 1 / fps, field});
      close(next.zoomFactor, next.field / field);
      pan += next.panX; field = next.field;
      assert.equal(next.moveX, 0);
    }
    close(pan, 35 * Math.PI / 180); close(field, .5);
    const zoomOut = navigationStep({right: [0, 1], dt: 1 / fps, field});
    assert.ok(zoomOut.field > field);
  }
});

test('Gaia navigation is floor-relative, diagonal-limited, and independent of FPS', async () => {
  const {navigationStep} = await modulePromise;
  for (const fps of [30, 72, 120]) {
    let x = 0, z = 0, y = 0;
    for (let i = 0; i < fps; i++) {
      const next = navigationStep({mode: 'stars', left: [1, -1], right: [0, -1], dt: 1 / fps, field: 2});
      x += next.moveX; z += next.moveZ; y += next.moveY;
      assert.equal(next.panX, 0); assert.equal(next.field, 2); assert.equal(next.zoomFactor, 1);
    }
    close(Math.hypot(x, z), .8); close(y, .5);
    assert.ok(x > 0 && z < 0);
  }
});

test('dead zones suppress drift and continuous movement starts smoothly at the edge', async () => {
  const {navigationStep} = await modulePromise;
  for (const value of [-.18, -.05, 0, .05, .18]) {
    assert.equal(navigationStep({left: [value, value], right: [0, value], dt: .01}).active, false);
  }
  const edge = navigationStep({left: [.18001, 0], dt: .01});
  const full = navigationStep({left: [1, 0], dt: .01});
  assert.ok(edge.panX > 0 && edge.panX < full.panX / 10000);
  const half = navigationStep({left: [.59, 0], dt: .01});
  close(half.panX, full.panX / 2);
});

test('snap turns require recentering even if held, reversed, or partially released', async () => {
  const {navigationStep} = await modulePromise;
  let state = navigationStep({right: [1, 0], dt: .01});
  close(state.turn, -Math.PI / 6); assert.equal(state.turnArmed, false);
  for (const x of [1, 1, -.9, .3, .64, .9]) {
    state = navigationStep({right: [x, 0], dt: .01, turnArmed: state.turnArmed});
    assert.equal(state.turn, 0); assert.equal(state.turnArmed, false);
  }
  state = navigationStep({right: [.25, 0], dt: .01, turnArmed: state.turnArmed});
  assert.equal(state.turnArmed, true); assert.equal(state.turn, 0);
  state = navigationStep({right: [-.65, 0], dt: .01, turnArmed: state.turnArmed});
  close(state.turn, Math.PI / 6); assert.equal(state.turnArmed, false);
});

test('zoom clamps to the supported sky field and reports only effective change', async () => {
  const {navigationStep} = await modulePromise;
  const near = navigationStep({right: [0, -1], field: .01001, dt: .05});
  assert.equal(near.field, .01); close(near.zoomFactor, .01 / .01001);
  const far = navigationStep({right: [0, 1], field: 89.99, dt: .05});
  assert.equal(far.field, 90); close(far.zoomFactor, 90 / 89.99);
  for (const [field, axis] of [[.01, -1], [90, 1]]) {
    const state = navigationStep({right: [0, axis], field, dt: .05});
    assert.equal(state.field, field); assert.equal(state.zoomFactor, 1); assert.equal(state.active, false);
  }
});

test('invalid or zero frame times never move or trigger snap turns; long stalls are capped', async () => {
  const {navigationStep} = await modulePromise;
  for (const dt of [0, -1, NaN, Infinity, -Infinity, undefined]) {
    const state = navigationStep({left: [1, 1], right: [1, 1], dt, turnArmed: true});
    assert.equal(state.active, false); assert.equal(state.turnArmed, true); assert.equal(state.turn, 0);
  }
  for (const mode of ['sky', 'stars']) {
    const options = {mode, left: [1, -1], right: [-1, 1], field: 1};
    assert.deepEqual(navigationStep({...options, dt: 30}), navigationStep({...options, dt: .05}));
  }
});

test('malformed input and unrecognized modes are safe; out-of-range axes saturate', async () => {
  const {navigationStep} = await modulePromise;
  for (const field of [NaN, Infinity, undefined]) {
    const state = navigationStep({left: [NaN, Infinity], right: [-Infinity, NaN], dt: .01, field});
    assert.equal(state.active, false); assert.equal(state.field, .5);
  }
  assert.equal(navigationStep({dt: .01, field: 0}).field, .01);
  assert.equal(navigationStep({dt: .01, field: 100}).field, 90);
  assert.equal(navigationStep({left: null, right: null, dt: .01}).active, false);
  assert.equal(navigationStep({mode: 'unknown', left: [1, 1], right: [1, 1], dt: .01}).active, false);
  assert.deepEqual(navigationStep({left: [4, -4], right: [4, -4], dt: .01}),
    navigationStep({left: [1, -1], right: [1, -1], dt: .01}));
});
