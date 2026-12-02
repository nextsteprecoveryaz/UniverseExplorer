const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../static/workspace-ui.js'), 'utf8');
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return {promise, resolve, reject}; }

function harness(href = 'http://127.0.0.1:8765/') {
  const nodes = new Map(), calls = {fullscreen: 0, replace: [], show: 0, close: 0, created: []};
  let document;
  class Node {
    constructor(tag) { this.tagName = tag; this.children = []; this.listeners = new Map(); this.attributes = {}; this.open = false; this.disabled = false; this.textContent = ''; }
    set id(value) { this._id = value; nodes.set('#' + value, this); }
    get id() { return this._id; }
    setAttribute(key, value) { this.attributes[key] = value; }
    append(child) { if (child.parent) child.parent.children = child.parent.children.filter(value => value !== child); this.children.push(child); child.parent = this; }
    set innerHTML(value) {
      this.html = value; this.parts = new Map();
      for (const match of value.matchAll(/data-vr-desktop="([^"]+)"/g)) this.parts.set(`[data-vr-desktop="${match[1]}"]`, new Node('part'));
    }
    get innerHTML() { return this.html || ''; }
    querySelector(selector) { return this.parts?.get(selector) || null; }
    addEventListener(name, handler) { this.listeners.set(name, handler); }
    showModal() { this.open = true; calls.show++; document.activeElement = this; }
    close() { this.open = false; calls.close++; this.listeners.get('close')?.(); }
    focus(options) { document.activeElement = this; this.focusOptions = options; }
  }
  document = {body: new Node('body'), documentElement: new Node('html'), fullscreenElement: null,
    createElement(tag) { calls.created.push(tag); assert.notEqual(tag, 'canvas', 'Big screen mode must not recreate the app as a canvas'); return new Node(tag); },
    querySelector: selector => nodes.get(selector) || null};
  document.documentElement.requestFullscreen = async () => { calls.fullscreen++; document.fullscreenElement = document.documentElement; };
  const host = new Node('section'); host.id = 'workspace-tools-explore'; document.body.append(host);
  const normalModal = new Node('dialog'); normalModal.id = 'modal';
  const state = {page: 'explore', survey: 'optical', ra: 90, dec: 10, fov: .3, destination: {id: 'm16'},
    card: {object: 'm16', open: true}, narration: {playing: true, time: 42}, video: {playing: true, time: 15}};
  const before = structuredClone(state), location = {href}, history = {state: {retained: true}, replaceState(value, title, url) {
    calls.replace.push({value, title, url}); location.href = new URL(url, location.href).href;
  }};
  const forbidden = () => { throw Error('The desktop guide must not replace the view, pause media, or launch immersive rendering'); };
  const context = vm.createContext({document, location, history, URL, state, console,
    window: {open: forbidden}, navigator: {xr: {requestSession: forbidden}},
    currentField: forbidden, pauseTourNarration: forbidden, stopObjectVideo: forbidden, showPage: forbidden, modal: forbidden,
    LibraryUI: {pauseAudio: forbidden}});
  vm.runInContext(source, context); const ui = context.WorkspaceUI;
  return {ui, context, document, nodes, calls, state, before, location, history, host, normalModal,
    part(name) { return nodes.get('#vr-desktop-guide')?.querySelector(`[data-vr-desktop="${name}"]`); }};
}

test('the VR button opens guidance in the same app without changing map, cards or playback', () => {
  const h = harness(); h.ui.installVRDesktopGuide();
  assert.equal(h.nodes.has('#vr-desktop-guide'), false, 'Normal startup remains unchanged');
  const button = h.nodes.get('#open-vr'); assert.match(button.textContent, /VR big screen/);
  button.onclick(); const guide = h.nodes.get('#vr-desktop-guide');
  assert.equal(guide.open, true); assert.equal(h.normalModal.open, false, 'The tour-interrupting generic modal stays closed');
  assert.deepEqual(h.state, h.before); assert.equal(h.calls.fullscreen, 0); assert.equal(h.calls.replace.length, 0);
  assert.match(guide.innerHTML, /SteamVR dashboard/); assert.match(guide.innerHTML, /Theater Screen/);
  assert.match(guide.innerHTML, /sidebar, map, object cards, videos, and tours/);
  assert.match(guide.innerHTML, /https:\/\/steamcommunity\.com\/games\/250820\/announcements\/detail\/3814047346171316603/);
  h.part('done').onclick(); assert.equal(guide.open, false); assert.equal(h.document.activeElement, button);
  assert.equal(button.focusOptions.preventScroll, true); assert.deepEqual(h.state, h.before);
});

test('the desktop launcher parameter opens guidance once and preserves other URL state', () => {
  const h = harness('http://127.0.0.1:8765/?survey=2mass&vr=desktop&tag=one&tag=two#object-42');
  h.ui.installVRDesktopGuide(); const url = new URL(h.location.href);
  assert.equal(h.nodes.get('#vr-desktop-guide').open, true); assert.equal(url.searchParams.has('vr'), false);
  assert.equal(url.searchParams.get('survey'), '2mass'); assert.deepEqual(url.searchParams.getAll('tag'), ['one', 'two']);
  assert.equal(url.hash, '#object-42'); assert.equal(h.calls.replace.length, 1); assert.equal(h.calls.replace[0].value, h.history.state);
  h.ui.installVRDesktopGuide(); assert.equal(h.calls.show, 1); assert.equal(h.calls.replace.length, 1);
  assert.equal(h.host.children.length, 1); assert.deepEqual(h.state, h.before);
});

test('other query values never opt into VR or fullscreen', () => {
  for (const url of ['http://127.0.0.1:8765/?survey=optical', 'http://127.0.0.1:8765/?vr=other#keep']) {
    const h = harness(url); h.ui.installVRDesktopGuide();
    assert.equal(h.nodes.has('#vr-desktop-guide'), false); assert.equal(h.calls.fullscreen, 0);
    assert.equal(h.location.href, url); assert.deepEqual(h.state, h.before);
  }
});

test('fullscreen is requested only on an explicit click and targets the entire document', async () => {
  const h = harness(); h.ui.installVRDesktopGuide(); h.nodes.get('#open-vr').onclick();
  const pending = deferred(); h.document.documentElement.requestFullscreen = () => { h.calls.fullscreen++; return pending.promise; };
  const click = h.part('fullscreen').onclick(); assert.equal(h.calls.fullscreen, 1, 'Request runs in the click gesture');
  assert.equal(h.part('fullscreen').disabled, true); await h.part('fullscreen').onclick(); assert.equal(h.calls.fullscreen, 1);
  pending.resolve(); await click; assert.equal(h.nodes.get('#vr-desktop-guide').open, false);
  assert.equal(h.part('fullscreen').disabled, false); assert.deepEqual(h.state, h.before);
});

test('fullscreen denial leaves usable guidance without changing app state', async () => {
  const h = harness(); h.ui.installVRDesktopGuide(); h.nodes.get('#open-vr').onclick();
  h.document.documentElement.requestFullscreen = async () => { throw Error('Denied'); };
  await h.part('fullscreen').onclick(); assert.equal(h.nodes.get('#vr-desktop-guide').open, true);
  assert.match(h.part('status').textContent, /F11/); assert.equal(h.part('fullscreen').disabled, false); assert.deepEqual(h.state, h.before);
  delete h.document.documentElement.requestFullscreen; await h.part('fullscreen').onclick(); assert.match(h.part('status').textContent, /F11/);
});

test('already-fullscreen keeps the whole document and guide keys do not reach map shortcuts', async () => {
  const h = harness(); h.ui.installVRDesktopGuide(); h.nodes.get('#open-vr').onclick();
  const guide = h.nodes.get('#vr-desktop-guide'); let stopped = 0;
  guide.listeners.get('keydown')({code: 'Escape', stopPropagation() { stopped++; }}); assert.equal(stopped, 1);
  h.document.fullscreenElement = h.document.documentElement; await h.part('fullscreen').onclick();
  assert.equal(h.calls.fullscreen, 0); assert.equal(guide.open, false); assert.deepEqual(h.state, h.before);
});

test('the Gaia original-image link is available without changing or pausing the current workspace', () => {
  const h = harness(); h.ui.installGaiaReleaseLink(); h.ui.installGaiaReleaseLink();
  const link = h.nodes.get('#open-gaia-release');
  assert.equal(link.tagName, 'a'); assert.equal(link.className, 'nav-item');
  assert.equal(link.href, '/release-image.html?id=gaia-dr4'); assert.equal(link.target, '_blank');
  assert.equal(link.rel, 'noopener noreferrer'); assert.equal(link.textContent, 'Gaia DR4 · full image ↗');
  assert.equal(link.onclick, undefined); assert.equal(h.host.children.length, 1);
  assert.deepEqual(h.state, h.before); assert.equal(h.calls.replace.length, 0);
});
