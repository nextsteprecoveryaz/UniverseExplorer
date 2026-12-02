const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../static/journeys.js'), 'utf8');
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return {promise, resolve, reject}; }
async function flush() { for (let n = 0; n < 5; n++) await Promise.resolve(); }
function harness(saved = 'false') {
  const nodes = new Map(), requests = [], cancelled = [], errors = [], settings = new Map([['universe-image-map', saved]]);
  let created = 0;
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, {id, value: id === '#image-map-source' ? 'both' : '', checked: true,
      disabled: false, hidden: false, innerHTML: '', textContent: '', children: [], append(child) { this.children.push(child); },
      replaceChildren(...children) { this.children = children; this.innerHTML = ''; },
      setAttribute() {}, getBoundingClientRect: () => ({width: 1000, height: 700})});
    return nodes.get(id);
  };
  const forbidden = () => { throw Error('Marker controls must not navigate or interrupt narration'); };
  const state = {page: 'explore', survey: 'rubin-2026', ra: 150.11736, dec: 3.1991, fov: .8,
    sky: {getFov: () => [.8, .5], world2pix: () => [400, 300], setImageSurvey: forbidden, setFoV: forbidden, gotoRaDec: forbidden}};
  const card = $('#object-card'); card.innerHTML = 'Saved object research'; card.hidden = false;
  const narration = {playing: true, currentTime: 42, story: 'The same saved story.'};
  const context = vm.createContext({$, $$: () => [], esc, console, URLSearchParams, state,
    narration, flight: {active: false}, currentField: () => ({ra: state.ra, dec: state.dec, fov: state.fov}),
    localStorage: {getItem: key => settings.get(key) ?? null, setItem: (key, value) => settings.set(key, value)},
    api: url => { const pending = deferred(); requests.push({url, ...pending}); return pending.promise; },
    failure: error => errors.push(error), document: {hidden: false, createElement: () => $('created-' + ++created)},
    window: {addEventListener() {}}, setInterval() {}, setTimeout: () => 99, clearTimeout: id => cancelled.push(id),
    chooseSurvey: forbidden, showPage: forbidden, flyTo: forbidden, pauseTourNarration: forbidden,
    cancelDestinationVisit: forbidden, stopObjectNarration: forbidden});
  vm.runInContext(source, context);
  // Collection status polling is independent of map-filter interactions.
  vm.runInContext('refreshImageStatus = async () => {}; initImageJourneys();', context);
  return {context, $, requests, cancelled, errors, settings, state, card, narration,
    run: code => vm.runInContext(code, context),
    choose(value) { $('#image-map-source').value = value; return $('#image-map-source').onchange(); },
    toggle(value) { return $('#image-map-toggle').onchange({target: {checked: value}}); }};
}
const marker = (id, telescope) => ({id, ra: 150, dec: 3, count: 1, webb: telescope === 'webb' ? 1 : 0, hubble: telescope === 'hubble' ? 1 : 0});

test('saved OFF stays off on initialization while the source picker remains usable', async () => {
  const h = harness(); await flush();
  assert.equal(h.run('journeys.mapEnabled'), false);
  assert.equal(h.$('#image-map-toggle').checked, false);
  assert.equal(h.$('#image-markers').hidden, true); assert.equal(h.$('#image-index-card').hidden, true);
  assert.equal(h.$('#image-map-source').disabled, false);
  assert.equal(h.settings.get('universe-image-map'), 'false'); assert.equal(h.requests.length, 0);
});

test('choosing a telescope while OFF stays off until the switch is explicitly enabled', async () => {
  const h = harness(); h.choose('webb');
  assert.equal(h.run('journeys.mapEnabled'), false); assert.equal(h.$('#image-map-toggle').checked, false);
  assert.equal(h.$('#image-markers').hidden, true); assert.equal(h.requests.length, 0);
  assert.equal(h.settings.get('universe-image-map'), 'false');
  h.toggle(true);
  assert.equal(h.run('journeys.mapEnabled'), true); assert.equal(h.$('#image-map-toggle').checked, true);
  assert.equal(h.$('#image-markers').hidden, false); assert.equal(h.$('#image-index-card').hidden, false);
  assert.equal(h.$('#image-map-source').disabled, false); assert.equal(h.settings.get('universe-image-map'), 'true');
  assert.equal(h.requests.length, 1);
  const url = new URL(h.requests[0].url, 'http://local.test');
  assert.equal(url.pathname, '/api/recent/map'); assert.equal(url.searchParams.get('mission'), 'webb');
  assert.equal(url.searchParams.get('ra'), String(h.state.ra));
  h.requests[0].resolve({rows: [marker('webb-result', 'webb')]}); await flush();
  assert.equal(h.run('journeys.markers[0].id'), 'webb-result'); assert.match(h.$('#image-markers').innerHTML, /image-sky-marker webb/);
});

test('turning OFF cancels scheduled refresh and rejects a pending marker response', async () => {
  const h = harness(); h.choose('webb'); h.toggle(true); h.run('journeys.mapTimer = 77'); h.toggle(false);
  assert.ok(h.cancelled.includes(77)); assert.equal(h.run('journeys.mapTimer'), null);
  h.requests[0].resolve({rows: [marker('too-late', 'webb')]}); await flush();
  assert.equal(h.run('journeys.markers.length'), 0); assert.equal(h.$('#image-markers').hidden, true);
  assert.equal(h.$('#image-map-source').disabled, false); assert.equal(h.settings.get('universe-image-map'), 'false');
});

test('rapid filter changes clear old markers and only render the latest response', async () => {
  const h = harness();
  h.toggle(true); h.requests[0].resolve({rows: []}); await flush(); h.requests.length=0;
  h.run('journeys.markers = [{id:"old-hubble",ra:150,dec:3,count:1,webb:0,hubble:1}]');
  h.$('#image-markers').innerHTML = 'stale Hubble marker';
  h.choose('webb'); assert.equal(h.run('journeys.markers.length'), 0);
  assert.doesNotMatch(h.$('#image-markers').innerHTML, /stale Hubble/);
  h.choose('hubble'); assert.equal(h.requests.length, 2);
  h.requests[1].resolve({rows: [marker('current-hubble', 'hubble')]}); await flush();
  h.requests[0].resolve({rows: [marker('stale-webb', 'webb')]}); await flush();
  assert.equal(h.run('journeys.markers[0].id'), 'current-hubble');
  assert.match(h.$('#image-markers').innerHTML, /image-sky-marker hubble/);
  assert.doesNotMatch(h.$('#image-markers').innerHTML, /image-sky-marker webb/);
});

test('Flickr selection while enabled uses cached markers without old archive markers', async () => {
  const h = harness();
  h.run('journeys.galleryMarkers = [{id:"gallery-one",title:"NASA target",ra:150,dec:3}]');
  h.choose('webb'); h.toggle(true); h.choose('flickr');
  assert.equal(h.requests.length, 1, 'Flickr selection must not issue a recent-map query');
  assert.match(h.$('#image-markers').innerHTML, /image-sky-marker flickr/);
  h.requests[0].resolve({rows: [marker('stale-webb', 'webb')]}); await flush();
  assert.equal(h.run('journeys.markers.length'), 0);
  assert.match(h.$('#image-markers').innerHTML, /NASA target/); assert.doesNotMatch(h.$('#image-markers').innerHTML, /image-sky-marker webb/);
});

test('changing marker sources preserves the base survey, view, research card and active narration', async () => {
  const h = harness(), sky = h.state.sky;
  const before = JSON.stringify({page: h.state.page, survey: h.state.survey, ra: h.state.ra, dec: h.state.dec, fov: h.state.fov,
    card: {html: h.card.innerHTML, hidden: h.card.hidden}, narration: h.narration});
  h.choose('hubble'); h.toggle(true); h.requests[0].resolve({rows: []}); await flush(); h.toggle(false); h.choose('flickr');
  assert.equal(h.state.sky, sky);
  assert.equal(JSON.stringify({page: h.state.page, survey: h.state.survey, ra: h.state.ra, dec: h.state.dec, fov: h.state.fov,
    card: {html: h.card.innerHTML, hidden: h.card.hidden}, narration: h.narration}), before);
  assert.deepEqual(h.errors, []);
});

test('a pending gallery response uses the currently selected filter', async () => {
  const h = harness();
  const gallery = h.context.loadGalleryMarkers(); assert.equal(h.requests[0].url, '/api/gallery/map');
  h.choose('hubble'); h.toggle(true);
  h.requests[0].resolve({rows: [{id: 'gallery-one', title: 'NASA target', ra: 150, dec: 3}]}); await gallery;
  assert.doesNotMatch(h.$('#image-markers').innerHTML, /image-sky-marker flickr/);
  h.requests[1].resolve({rows: [marker('hubble-current', 'hubble')]}); await flush();
  h.choose('flickr'); assert.match(h.$('#image-markers').innerHTML, /image-sky-marker flickr/);
  assert.doesNotMatch(h.$('#image-markers').innerHTML, /image-sky-marker hubble/);
});

test('OFF clears existing buttons and remains authoritative after late gallery data and source changes', async () => {
  const h = harness(); h.choose('flickr');
  h.run('journeys.galleryMarkers = [{id:"gallery-one",title:"NASA target",ra:150,dec:3}]');
  h.toggle(true); assert.match(h.$('#image-markers').innerHTML, /NASA target/);
  const gallery = h.context.loadGalleryMarkers();
  h.toggle(false); assert.equal(h.$('#image-markers').innerHTML, '');
  h.requests[0].resolve({rows:[{id:'late',title:'Late gallery',ra:150,dec:3}]}); await gallery;
  for(const source of ['both','webb','hubble','flickr']) {
    h.choose(source); h.run('renderImageMarkers(); onImageSkyChanged(); positionImageMarkers();');
    assert.equal(h.$('#image-markers').hidden,true); assert.equal(h.$('#image-markers').innerHTML,'');
    assert.equal(h.$('#image-map-toggle').checked,false); assert.equal(h.run('journeys.mapEnabled'),false);
  }
  assert.equal(h.requests.length,1); assert.equal(h.settings.get('universe-image-map'),'false');
});

test('image locations switch also hides both selected and tour footprints without altering narration', () => {
  const h=harness();
  h.run('journeys.footprint={visible:true,show(){this.visible=true},hide(){this.visible=false}}; const navigationUI={footprint:{visible:true,show(){this.visible=true},hide(){this.visible=false}}};');
  h.toggle(false);
  assert.equal(h.run('journeys.footprint.visible'),false); assert.equal(h.run('navigationUI.footprint.visible'),false);
  assert.equal(h.narration.playing,true); assert.equal(h.narration.currentTime,42);
  h.choose('flickr'); assert.equal(h.run('journeys.footprint.visible'),false);
  h.toggle(true);
  assert.equal(h.run('journeys.footprint.visible'),true); assert.equal(h.run('navigationUI.footprint.visible'),true);
});
