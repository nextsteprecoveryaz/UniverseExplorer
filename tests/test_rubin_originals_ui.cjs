const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../static/rubin-originals.js'), 'utf8');
const atlas = fs.readFileSync(path.join(__dirname, '../static/atlas.js'), 'utf8');
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return {promise, resolve, reject}; }
const original = overrides => ({id: 'noirlab2618a', title: 'Rubin COSMOS', bytes: 10093474380,
  width: 55536, height: 30291, downloaded_bytes: 10093474380, complete: true,
  download_url: '/api/rubin-originals/noirlab2618a/download',
  source_url: 'https://rubinobservatory.org/gallery/image-releases/rubins-cosmos', ...overrides});
function harness(fetchStatus = async () => ({originals: []})) {
  const nodes = new Map(), requests = [];
  class Node {
    constructor() { this.children = []; this.innerHTML = ''; this.attributes = {}; }
    set id(value) { this._id = value; nodes.set(value, this); }
    get id() { return this._id; }
    setAttribute(key, value) { this.attributes[key] = value; }
    querySelector(selector) { return this.children.find(node => '#' + node.id === selector) || null; }
    append(child) { this.children.push(child); child.parent = this; }
    before(child) { this.parent.children.splice(this.parent.children.indexOf(this), 0, child); child.parent = this.parent; }
  }
  const page = new Node(); page.id = 'downloads-page';
  const packs = new Node(); packs.id = 'atlas-downloads'; page.append(packs);
  const document = {createElement: () => new Node(), getElementById: id => nodes.get(id) || null,
    querySelector: selector => nodes.get(selector.replace(/^#/, '')) || null};
  const context = vm.createContext({document, URL, console, api: async (url, options) => {
    requests.push({url, options}); return fetchStatus(url, options);
  }});
  vm.runInContext(source, context);
  return {ui: context.RubinOriginalsUI, context, document, nodes, page, packs, requests,
    render(rows, options = {}) { const host = {innerHTML: ''}; context.RubinOriginalsUI.render({directory: 'C:\\UniverseExplorer\\data\\release-originals\\rubin', originals: rows, ...options}, host); return host.innerHTML; }};
}

test('verified originals show exact native dimensions, storage location and optional local copy', () => {
  const h = harness(), html = h.render([original()]);
  assert.match(html, /55,536 × 30,291 pixels/);
  assert.match(html, /10\.09 GB \(10,093,474,380 bytes\)/);
  assert.match(html, /C:\\UniverseExplorer\\data\\release-originals\\rubin/);
  assert.match(html, /Saved on this PC/);
  assert.match(html, /href="\/api\/rubin-originals\/noirlab2618a\/download" download>Save a copy/);
  assert.match(html, /additional copy of a file already stored here/);
  assert.match(html, /not removed by cache eviction/);
  assert.doesNotMatch(html, /<img|<iframe|<video|<audio/);
  assert.equal(h.requests.length, 0);
});

test('partial downloads never become complete from file size alone', () => {
  const h = harness();
  for (const bytes of [5000000000, 10093474380, 20000000000]) {
    const html = h.render([original({complete: false, local: true, state: 'complete', downloaded_bytes: bytes})]);
    assert.match(html, /Incomplete download/);
    assert.doesNotMatch(html, />Save a copy<|Saved on this PC|Verified original · ready/);
    assert.match(html, /<progress max="1" value="(?:0\.[0-9]+|1)"/);
    if (bytes >= 10093474380) assert.match(html, /100\.0% · awaiting verification/);
  }
});

test('empty and failed downloads retain source links without offering a local copy', () => {
  const h = harness();
  const empty = h.render([original({complete: false, downloaded_bytes: 0})]);
  assert.match(empty, /Not downloaded/); assert.match(empty, /Publisher source/);
  assert.doesNotMatch(empty, /href="\/api\/rubin-originals/);
  const failed = h.render([original({complete: false, downloaded_bytes: 1024, download_state: 'failed', error: 'Connection interrupted.'})]);
  assert.match(failed, /Download needs attention/); assert.match(failed, /Connection interrupted/);
  assert.doesNotMatch(failed, />Save a copy</);
});

test('status text is escaped and unsafe source or copy URLs are never linked', () => {
  const h = harness(), html = h.render([original({title: '<img src=x onerror=bad>',
    download_url: '//evil.example/download', source_url: 'javascript:alert(1)'})], {directory: '"><script>bad</script>'});
  assert.match(html, /&lt;img src=x onerror=bad&gt;/); assert.match(html, /&lt;script&gt;bad&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<img|<script|href=|javascript:/);
  const error = h.render([original({complete: false, error: '<iframe src=bad>'})]);
  assert.match(error, /&lt;iframe src=bad&gt;/); assert.doesNotMatch(error, /<iframe/);
  for (const source_url of ['http://example.com', 'https://user:password@example.com', 'data:text/html,bad']) {
    assert.doesNotMatch(h.render([original({source_url})]), /Publisher source/);
  }
});

test('malformed or missing dimensions and byte counts remain unavailable', () => {
  const html = harness().render([original({width: null, height: Infinity, bytes: '1000', downloaded_bytes: NaN, complete: false})]);
  assert.match(html, /Dimensions unavailable · Size unavailable/);
  assert.doesNotMatch(html, /NaN|Infinity|0 × 0|<progress/);
});

test('install is idempotent, stays inside Downloads and performs no request', () => {
  const h = harness(), first = h.ui.install(h.page);
  assert.equal(first, h.ui.install(h.page)); assert.equal(h.page.children.length, 2);
  assert.equal(h.page.children[0], first); assert.equal(h.page.children[1], h.packs);
  assert.equal(first.attributes['aria-labelledby'], 'rubin-originals-heading');
  assert.equal(h.requests.length, 0);
});

test('opening and refreshing read only the status endpoint and coalesce overlapping calls', async () => {
  const response = deferred(), h = harness(() => response.promise);
  const one = h.ui.load(), two = h.ui.load(); assert.equal(one, two);
  await Promise.resolve(); assert.deepEqual(h.requests, [{url: '/api/rubin-originals/status', options: undefined}]);
  response.resolve({directory: 'C:\\Rubin', originals: [original()]}); await one;
  assert.match(h.nodes.get('rubin-originals-downloads').innerHTML, /Saved on this PC/);
  await h.ui.load(); assert.equal(h.requests.length, 2);
  assert.ok(h.requests.every(request => request.url === '/api/rubin-originals/status' && request.options === undefined));
});

test('status failures are contained and the next refresh can succeed', async () => {
  let failed = true;
  const h = harness(async () => { if (failed) throw Error('API unavailable'); return {originals: [original()]}; });
  await assert.doesNotReject(h.ui.load());
  assert.match(h.nodes.get('rubin-originals-downloads').innerHTML, /Could not check saved Rubin originals/);
  failed = false; await h.ui.load(); assert.match(h.nodes.get('rubin-originals-downloads').innerHTML, /Saved on this PC/);
});

test('the initial API contract remains readable while the backend changes field names', () => {
  const host = {innerHTML: ''}, h = harness();
  h.ui.render({storage_path: 'C:\\Rubin', releases: [original({complete: undefined, local: true, state: 'complete'})]}, host);
  assert.match(host.innerHTML, /C:\\Rubin/); assert.match(host.innerHTML, />Save a copy</);
});

test('the actual atlas refresh renders cached downloads while Rubin status is still pending', async () => {
  const response = deferred(), h = harness(url => {
    if (url === '/api/rubin-originals/status') return response.promise;
    if (url === '/api/navigation/routes') return {rows: []};
    if (url === '/api/atlas/status') return {cached_only: false, bytes: 0, limit_bytes: 1073741824,
      pinned_bytes: 0, disk_free_bytes: 10737418240, coverage: {indexed: 4}, packs: [], jobs: []};
    throw Error('Unexpected request: ' + url);
  });
  const fields = new Map();
  Object.assign(h.context, {$: selector => {
    if (!fields.has(selector)) fields.set(selector, {value: '', textContent: '', innerHTML: '', options: []});
    return fields.get(selector);
  }, $$: () => [], fmt: n => String(n)});
  vm.runInContext(atlas, h.context);
  await h.context.loadAtlasDownloads();
  assert.match(fields.get('#atlas-cache-summary').textContent, /4 pointings indexed/);
  assert.match(fields.get('#atlas-downloads').innerHTML, /Choose a saved waypoint tour/);
  assert.ok(h.requests.some(request => request.url === '/api/rubin-originals/status'));
  response.resolve({originals: []}); await h.ui.load();
});
