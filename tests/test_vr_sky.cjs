const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../static/vr-sky.js'), 'utf8');
const modulePromise = import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const near = (a, b, epsilon = 1e-5) => assert.ok(Math.abs(a - b) < epsilon, `${a} is not near ${b}`);

function harness() {
  const resources = [], captures = [], statuses = [], callbacks = [];
  class Resource { constructor() { this.disposed = false; resources.push(this); } dispose() { this.disposed = true; } }
  class Group { constructor() { this.children = []; } add(mesh) { this.children.push(mesh); } remove(mesh) { this.children = this.children.filter(m => m !== mesh); } }
  class Geometry extends Resource { setAttribute(name, value) { this[name] = value; } setIndex(value) { this.index = value; } }
  class Material extends Resource { constructor(options) { super(); Object.assign(this, options); } }
  class Texture extends Resource { constructor(image) { super(); this.image = image; } }
  class Mesh { constructor(geometry, material) { this.geometry = geometry; this.material = material; } }
  const THREE = {Group, BufferGeometry: Geometry, BufferAttribute: class {constructor(array, itemSize) {Object.assign(this, {array, itemSize});}}, MeshBasicMaterial: Material, Texture, Mesh, DoubleSide: 2, LinearFilter: 1, SRGBColorSpace: 'srgb'};
  let size = 512, url = '', center = [0, 0], fov = 90, disposed = 0, initialized;
  const sky = {
    getSize: () => [size, size], getRaDec: () => center, getFov: () => [fov, fov],
    setBaseImageLayer: value => { url = value; }, getBaseImageLayer: () => ({url}),
    setProjection: value => assert.equal(value, 'TAN'), setRotation: value => assert.equal(value, 0),
    gotoRaDec: (ra, dec) => { center = [ra, dec]; }, setFoV: value => { fov = value; },
    // Independent tangent-plane inverse projection, including both polar views.
    pix2world(x, y) {
      const d = Math.PI / 180, ra = center[0] * d, dec = center[1] * d;
      const a = (1 - 2 * x / size) * Math.tan(fov * d / 2), b = (1 - 2 * y / size) * Math.tan(fov * d / 2);
      const v = [Math.cos(dec) * Math.cos(ra) - a * Math.sin(ra) - b * Math.sin(dec) * Math.cos(ra),
        Math.cos(dec) * Math.sin(ra) + a * Math.cos(ra) - b * Math.sin(dec) * Math.sin(ra), Math.sin(dec) + b * Math.cos(dec)];
      return [(Math.atan2(v[1], v[0]) / d + 360) % 360, Math.asin(v[2] / Math.hypot(...v)) / d];
    },
    async getViewDataURL(options) { captures.push({url, center: [...center], fov, options}); return 'captured-pixels'; },
  };
  const readiness = {wait: async () => ({ready: true, errors: 0})};
  const options = {THREE, onStatus: (...args) => statuses.push(args), onDetail: detail => callbacks.push(detail),
    viewerFactory: async ({size: value, surveyURL}) => { size = value; url = initialized = surveyURL; return {sky, readiness, resize: value => {size = value;}, dispose: () => {disposed++;}}; },
    imageLoader: async () => ({width: size, height: size})};
  return {options, sky, readiness, captures, resources, statuses, callbacks, disposed: () => disposed, initialized: () => initialized};
}

test('ICRS sky vectors retain RA handedness, wrap and the celestial poles', async () => {
  const {equatorialVector} = await modulePromise;
  for (const [ra, dec, expected] of [[0,0,[1,0,0]],[90,0,[0,0,-1]],[180,0,[-1,0,0]],[270,0,[0,0,1]],[0,90,[0,1,0]],[140,-90,[0,-1,0]],[360,0,[1,0,0]]])
    equatorialVector(ra, dec).forEach((value, index) => near(value, expected[index]));
});

test('sphere mesh uses actual inverse-projection coordinates and correct image UV orientation', async () => {
  const {sampleSkyPatch, equatorialVector} = await modulePromise, h = harness();
  for (const center of [[359.9, 1], [0,90], [0,-90]]) {
    h.sky.gotoRaDec(...center); const mesh = sampleSkyPatch(h.sky, {segments: 4, radius: 100});
    for (let y = 0; y <= 4; y++) for (let x = 0; x <= 4; x++) {
      const index = y * 5 + x, world = h.sky.pix2world(x * 128, y * 128);
      equatorialVector(...world, 100).forEach((value, axis) => near(mesh.positions[index * 3 + axis], value));
      near(mesh.uv[index * 2], x / 4); near(mesh.uv[index * 2 + 1], 1 - y / 4);
    }
    assert.equal(mesh.indices.length, 4 * 4 * 6);
  }
});

test('invalid projected cells stay empty instead of drawing invented sky triangles', async () => {
  const {sampleSkyPatch} = await modulePromise;
  const mesh = sampleSkyPatch({getSize: () => [400,400], pix2world: (x,y) => x < 200 ? null : [x / 10,y / 10]}, {segments: 4});
  assert.equal(mesh.indices.length, 8 * 6);
  assert.ok(mesh.indices.every(index => index % 5 >= 2));
});

test('six surrounding fields and detail use only the selected real survey with bounded dimensions', async () => {
  const {VRSky, SKY_FACES} = await modulePromise, h = harness(), vr = new VRSky({...h.options, resolution: 512, detailResolution: 9999});
  const result = await vr.setSurvey({id: 'rubin-2026', name: 'Rubin', url: 'https://publisher.invalid/hips'});
  assert.equal(result.faces, 6); assert.equal(vr.group.children.length, 6);
  assert.deepEqual(h.captures.map(c => c.center), SKY_FACES.map(face => [face.ra,face.dec]));
  assert.ok(h.captures.every(c => c.url === 'http://localhost/api/atlas/surveys/rubin-2026' && c.fov === 90));
  assert.equal(h.initialized(), 'http://localhost/api/atlas/surveys/rubin-2026');
  const info = await vr.focus(361, -20, .5);
  assert.deepEqual(info.center, [1,-20]); assert.equal(info.width,1024); assert.equal(vr.group.children.length,7);
  assert.equal(vr.detailTexture, h.callbacks.at(-1).texture); assert.equal(vr.detailInfo.ra,1);
  assert.ok(h.captures.every(c => c.options.logo === false));
  const count = h.captures.length; await vr.focus(361,-20,.5); assert.equal(h.captures.length,count);
  vr.dispose(); assert.equal(h.disposed(),1); assert.equal(vr.group.children.length,0);
  assert.ok(h.resources.every(resource => resource.disposed)); assert.equal(h.callbacks.at(-1),null);
});

test('sparse or timed-out tiles retain their coverage and never substitute another survey', async () => {
  const {VRSky} = await modulePromise, h = harness(); h.readiness.wait = async () => ({ready:false,errors:12});
  const vr = new VRSky(h.options), result = await vr.setSurvey({id:'webb-200'});
  assert.equal(result.partial,true); assert.equal(result.faces,6);
  assert.ok(h.captures.every(c => c.url.endsWith('/webb-200')));
  assert.ok(vr.group.children.every(mesh => mesh.userData.missingTiles === 12)); vr.dispose();
});

test('changing survey aborts an old capture before it can publish stale pixels', async () => {
  const {VRSky} = await modulePromise, h = harness(); let release, started;
  const waiting = new Promise(resolve => {started = resolve;}); let first = true;
  h.readiness.wait = () => first ? (first = false, started(), new Promise(resolve => {release = resolve;})) : Promise.resolve({ready:true});
  const vr = new VRSky(h.options), old = vr.setSurvey({id:'optical'}).catch(error => error);
  await waiting; const current = vr.setSurvey({id:'rubin-2026'}); release({ready:true});
  assert.equal((await old).name,'AbortError'); await current;
  assert.ok(h.captures.every(c => c.url.endsWith('/rubin-2026')));
  assert.ok(vr.group.children.every(mesh => mesh.userData.survey === 'rubin-2026')); vr.dispose();
});

test('repeated detail visits evict unused textures but preserve all active base faces', async () => {
  const {VRSky} = await modulePromise, h = harness(), vr = new VRSky(h.options);
  await vr.setSurvey({id:'optical'});
  for (let index = 0; index < 18; index++) await vr.focus(index,15,.5);
  assert.ok(vr.cache.size <= 10); assert.equal(vr.group.children.length,7);
  assert.ok(vr.group.children.every(mesh => !mesh.material.map.disposed && !mesh.geometry.disposed));
  assert.ok(h.resources.some(resource => resource.disposed)); vr.dispose();
});

test('capture waits for asynchronous canvas resizing before setting the requested angular field', async () => {
  const {VRSky} = await modulePromise, h = harness(), factory = h.options.viewerFactory;
  h.options.viewerFactory = async args => {
    const viewer = await factory(args), resize = viewer.resize;
    viewer.resize = async size => { await Promise.resolve(); resize(size); viewer.sky.setFoV(150); };
    return viewer;
  };
  const vr = new VRSky(h.options); await vr.setSurvey({id:'optical'}); await vr.focus(83.8,-5.4,.8);
  assert.ok(h.captures.slice(0,6).every(capture => capture.fov === 90));
  assert.equal(h.captures.at(-1).fov,.8); vr.dispose();
});

test('an incomplete detail capture can be retried without retaining stale textures', async () => {
  const {VRSky} = await modulePromise, h = harness(), vr = new VRSky(h.options);
  await vr.setSurvey({id:'optical'});
  h.readiness.wait = async () => ({ready:true,errors:4});
  await vr.focus(83.8,-5.4,.8); const original = vr.detailTexture, count = h.captures.length;
  assert.match(h.statuses.at(-1)[0],/unavailable/);
  h.readiness.wait = async () => ({ready:true,errors:0});
  await vr.focus(83.8,-5.4,.8);
  assert.equal(h.captures.length,count+1); assert.notEqual(vr.detailTexture,original);
  assert.equal(original.disposed,true); assert.equal(vr.detailInfo.missingTiles,0); vr.dispose();
  assert.ok(h.resources.every(resource=>resource.disposed));
});

test('prefetch warms the next field without changing the current dome, detail or status', async () => {
  const {VRSky} = await modulePromise, h = harness(), vr = new VRSky(h.options);
  await vr.setSurvey({id:'optical'}); await vr.focus(83.8,-5.4,.8);
  const texture = vr.detailTexture, layers = [...vr.group.children], callbacks = h.callbacks.length, statuses = h.statuses.length;
  await vr.prefetch(10,20,1);
  assert.equal(vr.detailTexture,texture); assert.deepEqual(vr.group.children,layers);
  assert.equal(h.callbacks.length,callbacks); assert.equal(h.statuses.length,statuses);
  assert.equal(texture.disposed,false);
  const captures = h.captures.length; await vr.focus(10,20,1);
  assert.equal(h.captures.length,captures); assert.deepEqual(vr.detailInfo.center,[10,20]); vr.dispose();
});

test('foreground focus aborts a waiting preload immediately and preserves the active texture', async () => {
  const {VRSky} = await modulePromise, h = harness(), vr = new VRSky(h.options);
  await vr.setSurvey({id:'optical'}); await vr.focus(83.8,-5.4,.8);
  const texture = vr.detailTexture; let started, preloadSignal, first = true;
  const waiting = new Promise(resolve => {started = resolve;});
  h.readiness.wait = (sky,{signal}) => {
    if (!first) return Promise.resolve({ready:true,errors:0}); first = false; preloadSignal = signal;
    return new Promise((resolve,reject) => { signal.addEventListener('abort',()=>reject(new DOMException('Cancelled','AbortError')),{once:true}); started(); });
  };
  const preload = vr.prefetch(10,20,1).catch(error=>error); await waiting;
  const foreground = vr.focus(30,40,.3);
  assert.equal(preloadSignal.aborted,true); assert.equal(vr.detailTexture,texture); assert.equal(texture.disposed,false);
  assert.equal((await preload).name,'AbortError'); await foreground;
  assert.deepEqual(vr.detailInfo.center,[30,40]);
  assert.ok(!h.captures.some(capture=>capture.center[0]===10)); vr.dispose();
});

test('queued preloads are cancelled by a survey change before they can publish or evict active imagery', async () => {
  const {VRSky} = await modulePromise, h = harness(), vr = new VRSky(h.options);
  await vr.setSurvey({id:'optical'}); await vr.focus(83.8,-5.4,.8);
  const preload = vr.prefetch(10,20,1).catch(error=>error);
  const next = vr.setSurvey({id:'rubin-2026'});
  assert.equal((await preload).name,'AbortError'); await next;
  assert.ok(!h.captures.some(capture=>capture.center[0]===10));
  assert.equal(vr.group.children.length,6); assert.ok(vr.group.children.every(mesh=>!mesh.material.map.disposed)); vr.dispose();
});
