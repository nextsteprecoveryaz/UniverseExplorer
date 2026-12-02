const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, '../static', name), 'utf8');

function harness(imageLocations = false) {
  const nodes = new Map(), created = [], added = [], removed = [], calls = [], errors = [];
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, {hidden: false, checked: false, value: '', textContent: '', innerHTML: '', style: {}, dataset: {},
      classList: {toggle() {}}, setAttribute() {}, removeAttribute() {}});
    return nodes.get(id);
  };
  const sky = {addOverlay: layer => added.push(layer), removeOverlay: layer => removed.push(layer),
    gotoRaDec: (...values) => calls.push(['position', ...values]), setFoV: value => calls.push(['fov', value]),
    setRotation: value => calls.push(['roll', value]), setProjection: value => calls.push(['projection', value])};
  const narration = {playing: true, position: 42, text: 'The saved object story.'};
  const context = vm.createContext({$, $$: () => [], console, structuredClone, URLSearchParams,
    state: {sky, page: 'explore', survey: 'optical', config: {surveys: [{id: 'optical', name: 'Visible sky'}]}},
    flight: {active: false}, mapUI: {enabled: false, selected: null}, narration,
    A: {graphicOverlay: options => { const layer = {options, addFootprints(value) { this.region = value; }}; created.push(layer); return layer; }, footprintsFromSTCS: value => value},
    clearTimeout() {}, esc: String, failure: error => errors.push(error),
    interruptTour: reason => calls.push(['inspect-pause', reason]), pauseFlight: () => calls.push(['pause-flight']),
    toggleMapping: () => { throw Error('Inspecting an object must not change map visibility'); },
    showObjectDetail: object => { context.mapUI.selected = object; $('#object-detail').innerHTML = object.description; },
    flyTo: destination => calls.push(['visit', destination]),
    syncImageMapFootprints: () => calls.push(['sync-footprints']),
    tourSkySurvey: () => 'optical', tourSurveyView: view => view, chooseSurvey: survey => calls.push(['survey', survey]),
    atlasPrefetch() {}, atlasShowPackView() {}, FlightMath: {separation: () => 0}, window: {},
    renderTourStory: media => { $('#narrated-story').textContent = media.narration; }});
  if (imageLocations !== undefined) context.journeys = {mapEnabled: imageLocations};
  vm.runInContext(read('navigation.js'), context);
  return {context, $, created, added, removed, calls, errors, narration, run: code => vm.runInContext(code, context)};
}

test('inspecting a curated or notebook source opens its card without enabling object markers', async () => {
  for (const kind of ['curated', 'notebook']) for (const enabled of [false, true]) {
    const h = harness(); h.context.mapUI.enabled = enabled;
    const media = {id: 'target', kind, available: true, title: 'Object', description: 'Approved research.', narration: 'Approved spoken story.'};
    await h.context.inspectNavigationMedia(media);
    assert.equal(h.context.mapUI.enabled, enabled); assert.equal(h.context.mapUI.selected, media);
    assert.equal(h.$('#object-detail').innerHTML, media.description); assert.deepEqual(h.errors, []);
    assert.equal(h.calls.filter(call => call[0] === 'inspect-pause').length, 1, 'Explicit source inspection keeps its existing tour pause');
    assert.deepEqual(h.narration, {playing: true, position: 42, text: 'The saved object story.'});
  }
});

test('an OFF image-location toggle removes an old guided footprint and prevents the next outline', () => {
  const h = harness(false), old = {id: 'old-outline'}; h.context.old = old;
  h.run('navigationUI.footprint = old; drawNavigationFootprint("POLYGON ICRS 1 2 3 4 5 6")');
  assert.deepEqual(h.removed, [old]); assert.equal(h.created.length, 0); assert.equal(h.added.length, 0);
  assert.equal(h.run('navigationUI.footprint'), null);
  assert.deepEqual(h.narration, {playing: true, position: 42, text: 'The saved object story.'});
});

test('enabled guided outlines use the real footprint and synchronize visibility after assignment', () => {
  const h = harness(true), region = 'POLYGON ICRS 1 2 3 4 5 6';
  h.context.region = region; h.run('drawNavigationFootprint(region)');
  assert.equal(h.added.length, 1); assert.equal(h.added[0].region, region);
  assert.equal(h.run('navigationUI.footprint'), h.added[0]); assert.deepEqual(h.calls, [['sync-footprints']]);
  h.run('drawNavigationFootprint(null)'); assert.deepEqual(h.removed, h.added); assert.equal(h.run('navigationUI.footprint'), null);
});

test('the optional image-locations module is not required for existing navigation integrations', () => {
  const h = harness(); delete h.context.journeys;
  h.run('drawNavigationFootprint("POLYGON ICRS 1 2 3 4 5 6")'); assert.equal(h.added.length, 1);
});

test('visiting a source keeps camera navigation unchanged when outlines are OFF', () => {
  const h = harness(false), media = {title: 'Destination', ra: 10, dec: 20, fov: .3, survey: 'rubin-2026',
    mission: 'Rubin', description: 'Saved source story.', footprint: 'POLYGON ICRS 1 2 3 4 5 6'};
  h.context.visitNavigationMedia(media);
  assert.equal(h.created.length, 0); assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0][0], 'visit');
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls[0][1])), {name: 'Destination', ra: 10, dec: 20, fov: .3,
    survey: 'rubin-2026', type: 'Rubin', description: 'Saved source story.'});
});

test('actual tour frame updates keep moving and retain the story with guided outlines OFF', () => {
  const h = harness(false);
  vm.runInContext(read('route-player.js'), h.context);
  h.run(`saveRouteProgress = () => {}; var stop = {title:'Stop',ra:10,dec:20,fov:.3,roll:0,survey:'optical',projection:'AIT'};
    var media = {available:true,kind:'curated',description:'Approved research.',narration:'Approved spoken story.',footprint:'POLYGON ICRS 1 2 3 4 5 6'};
    routePlayer.route={kind:'waypoints',stops:[stop],media:[media]};routePlayer.timeline={total:30};routePlayer.elapsed=1;routePlayer.playing=true;
    applyRouteFrame({view:stop,index:0,phase:'travel'});`);
  assert.equal(h.created.length, 0); assert.equal(h.run('routePlayer.playing'), true);
  assert.equal(h.$('#route-stop-description').textContent, 'Approved research.');
  assert.equal(h.$('#narrated-story').textContent, 'Approved spoken story.');
  assert.ok(h.calls.some(call => call[0] === 'position' && call[1] === 10 && call[2] === 20));
  h.run('applyRouteFrame({view:{...stop,ra:11},index:0,phase:"travel"})');
  assert.ok(h.calls.some(call => call[0] === 'position' && call[1] === 11));
  assert.equal(h.run('routePlayer.playing'), true); assert.equal(h.$('#narrated-story').textContent, 'Approved spoken story.');
  assert.deepEqual(h.narration, {playing: true, position: 42, text: 'The saved object story.'});
});
