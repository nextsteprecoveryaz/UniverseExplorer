const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {create} = require('../static/atlas-preloader.js');
const source = fs.readFileSync(path.join(__dirname, '../static/atlas.js'), 'utf8');
function deferred() { let resolve; const promise = new Promise(yes => { resolve = yes; }); return {promise, resolve}; }
async function flush() { for (let i = 0; i < 6; i++) await Promise.resolve(); }

function harness() {
  const nodes = new Map(), frames = [], timers = new Map(), get = [], post = [];
  let now = 10000, sequence = 0, pending = 0;
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, {checked: true, clientWidth: 1920, clientHeight: 1080});
    return nodes.get(id);
  };
  const document = {hidden: false, body: {append(frame) { frames.push(frame); }}, createElement(tag) {
    assert.equal(tag, 'iframe');
    const events = new Map(), messages = [];
    return {tag, style: {}, messages, events, removed: false, setAttribute() {},
      addEventListener: (name, fn) => events.set(name, fn), remove() { this.removed = true; },
      contentWindow: {postMessage: (data, origin) => messages.push({data, origin})}};
  }};
  const context = vm.createContext({$, console, document, URLSearchParams, Date: {now: () => now},
    location: {origin: 'http://127.0.0.1:8765'}, setTimeout: (fn, ms) => { timers.set(++sequence, {fn, ms}); return sequence; },
    clearTimeout: id => timers.delete(id),
    state: {page: 'explore', survey: 'optical', sky: {getFov: () => [1, .6]}, config: {surveys: [{id: 'optical'}, {id: 'rubin-2026'}]}},
    flight: {active: true, camera: {}, velocity: [1, 0, 0, 0]},
    FlightMath: {turn: () => ({}), orientation: () => ({ra: 10, dec: 20, roll: 30}), zoom: () => .4},
    SkyReadiness: {status: () => ({pending, busy: true, settling: true}), busy: () => false},
    tourSurveyActive: () => false, tourSkySurvey: () => 'optical', tourSurveyView: stop => ({...stop, survey: 'optical'}),
    api: async url => { get.push(url); return {state: 'complete', result: {url: '/view'}}; },
    jsonPost: async (url, body) => { post.push({url, body}); return {id: 'job', state: 'queued'}; },
    A: {aladin() { throw Error('No second renderer may live in the main document'); }}});
  vm.runInContext(source, context);
  const run = text => vm.runInContext(text, context); run('atlasUI.detailPriority = false');
  return {context, $, frames, timers, get, post, run, setPending: value => { pending = value; }, advance: ms => { now += ms; }};
}

test('optional flight warming uses an isolated native-size viewer and never creates a main-document renderer', () => {
  const h = harness(); h.run('atlasWarmFlight()');
  assert.equal(h.frames.length, 1); const frame = h.frames[0];
  assert.equal(frame.src, '/atlas-preloader.html'); assert.equal(frame.style.width, '1920px'); assert.equal(frame.style.height, '1080px');
  assert.equal(frame.inert, true); assert.equal(frame.messages.length, 0);
  frame.events.get('load')();
  assert.equal(frame.messages.length, 1); assert.equal(frame.messages[0].origin, 'http://127.0.0.1:8765');
  assert.equal(frame.messages[0].data.survey, 'optical'); assert.equal(frame.messages[0].data.fov, .4);
  h.run('atlasWarmFlight()'); assert.equal(frame.messages.length, 1, 'Warm steering remains throttled');
});

test('visible downloads block warming but motion settling alone does not disable the flight option', () => {
  const h = harness(); h.setPending(4); h.run('atlasWarmFlight()'); assert.equal(h.frames.length, 0);
  h.setPending(0); h.run('atlasWarmFlight()'); assert.equal(h.frames.length, 1);
  h.setPending(2); h.advance(2200); h.run('atlasWarmFlight()'); assert.equal(h.frames[0].messages.length, 0);
  assert.equal(h.frames[0].removed, true, 'A running warmer also yields when visible tiles start downloading');
  assert.equal(h.run('atlasUI.warm'), null);
});

test('inactive pages, hidden documents, priority mode and cached-only mode dispose optional renderer contexts', () => {
  for (const change of ["state.page='library'", 'document.hidden=true', 'atlasUI.detailPriority=true',
    'atlasUI.cachedOnly=true', 'flight.active=false', "$('#atlas-prefetch').checked=false"]) {
    const h = harness(); h.run('atlasWarmFlight()'); const frame = h.frames[0];
    h.run(change + '; atlasWarmFlight()'); assert.equal(frame.removed, true, change);
    assert.equal(h.run('atlasUI.warm'), null); assert.equal(h.timers.size, 0);
    frame.events.get('load')(); assert.equal(frame.messages.length, 0, 'Late load cannot revive a retired renderer');
  }
});

test('idle warmers expire and survey replacement retires the old browsing context', () => {
  const h = harness(); h.run('atlasWarmFlight()'); const first = h.frames[0], oldTimer = [...h.timers.values()][0];
  assert.equal(oldTimer.ms, 3500);
  h.advance(2200); h.run("state.survey='rubin-2026';atlasWarmFlight()");
  assert.equal(first.removed, true); assert.equal(h.frames.length, 2);
  oldTimer.fn(); assert.equal(h.frames[1].removed, false, 'An old timeout must not remove its replacement');
  [...h.timers.values()][0].fn(); assert.equal(h.frames[1].removed, true); assert.equal(h.run('atlasUI.warm'), null);
});

test('background job polling checks ownership again after waiting and stops on route or page changes', async () => {
  for (const change of ["state.page='library'", 'document.hidden=true', 'routePlayer.route={}', 'atlasPauseBackground()']) {
    const h = harness(); h.context.route = {kind: 'waypoints', stops: [{}, {ra: 1, dec: 2, fov: 3}]};
    h.context.routePlayer = {route: h.context.route, index: 0};
    h.run('atlasPrefetch(route,0)'); await flush();
    assert.equal(h.post.length, 1); const sleep = [...h.timers.values()].find(timer => timer.ms === 900); assert.ok(sleep);
    h.run(change); sleep.fn(); await flush();
    assert.equal(h.get.length, 0, change); assert.equal(h.run('atlasUI.prefetched.size'), 0, 'Cancelled preparation remains retryable');
  }
});

test('background route preparation does not start in a hidden or inactive workspace and yields to pending visible tiles in flight mode', () => {
  const h = harness(); h.context.route = {kind: 'waypoints', stops: [{}, {ra: 1, dec: 2, fov: 3}]};
  h.context.routePlayer = {route: h.context.route, index: 0};
  h.context.document.hidden = true; h.run('atlasPrefetch(route,0)'); assert.equal(h.post.length, 0);
  h.context.document.hidden = false; h.context.state.page = 'library'; h.run('atlasPrefetch(route,0)'); assert.equal(h.post.length, 0);
  h.context.state.page = 'explore'; h.setPending(1); h.run('atlasPrefetch(route,0)'); assert.equal(h.post.length, 0);
  assert.ok([...h.timers.values()].some(timer => timer.ms === 500));
});

test('child preloader trusts only its same-origin parent and retains publisher-native quality settings', async () => {
  const parent = {}, calls = [], layers = [], origin = 'http://local.test';
  const sky = {setImageSurvey: url => layers.push(url), gotoRaDec: (...values) => calls.push(['position', ...values]),
    setFoV: value => calls.push(['fov', value]), setRotation: value => calls.push(['roll', value])};
  let initial;
  const loader = create({parent, origin, A: {init: Promise.resolve(), aladin: (selector, options) => { initial = options; return sky; }}});
  const data = {type: 'universe-atlas-warm', survey: 'optical', ra: 10, dec: 20, fov: .4, roll: 30};
  for (const event of [{source: {}, origin, data}, {source: parent, origin: 'https://elsewhere.invalid', data},
    {source: parent, origin, data: {...data, survey: '../../other'}}, {source: parent, origin, data: {...data, fov: NaN}}]) {
    assert.equal(await loader.receive(event), false);
  }
  assert.equal(initial, undefined);
  await loader.receive({source: parent, origin, data});
  assert.equal(initial.survey, origin + '/api/atlas/surveys/optical'); assert.equal(initial.fov, .4);
  for (const key of ['maxOrder', 'minOrder', 'tileSize', 'pixelRatio', 'imgFormat']) assert.equal(key in initial, false);
  await loader.receive({source: parent, origin, data: {...data, ra: 11}}); assert.equal(layers.length, 0);
  await loader.receive({source: parent, origin, data: {...data, survey: 'rubin-2026'}});
  assert.deepEqual(layers, [origin + '/api/atlas/surveys/rubin-2026']);
});

test('child initialization applies only the latest steering request after WASM is ready', async () => {
  const ready = deferred(), parent = {}, origin = 'http://local.test', starts = [];
  const loader = create({parent, origin, A: {init: ready.promise, aladin: (host, options) => { starts.push(options); return {setRotation() {}}; }}});
  const request = ra => ({source: parent, origin, data: {type: 'universe-atlas-warm', survey: 'optical', ra, dec: 0, fov: 1, roll: 0}});
  const first = loader.receive(request(1)), second = loader.receive(request(2)); ready.resolve();
  assert.equal(await first, false); assert.equal(await second, true); assert.equal(starts.length, 1); assert.equal(starts[0].target, '2 0');
});
