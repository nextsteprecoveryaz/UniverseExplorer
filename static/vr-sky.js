// Real HiPS pixels on the celestial sphere. No synthetic depth or cutout service.
const RAD = Math.PI / 180;
export const SKY_FACES = Object.freeze([
  {ra: 0, dec: 0}, {ra: 90, dec: 0}, {ra: 180, dec: 0},
  {ra: 270, dec: 0}, {ra: 0, dec: 90}, {ra: 0, dec: -90},
]);
export function equatorialVector(ra, dec, radius = 1) {
  return [radius * Math.cos(dec * RAD) * Math.cos(ra * RAD), radius * Math.sin(dec * RAD), -radius * Math.cos(dec * RAD) * Math.sin(ra * RAD)];
}
const aborted = () => new DOMException('Sky preparation cancelled.', 'AbortError');
const check = signal => { if (signal?.aborted) throw aborted(); };
const boundedSize = value => Math.max(256, Math.min(1024, Math.round(Number(value) || 512)));
const absoluteURL = value => new URL(value, globalThis.location?.href || 'http://localhost/').href.replace(/\/$/, '');

function waitForLibrary(promise, signal) {
  return new Promise((resolve, reject) => {
    check(signal);
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); };
    const cancel = () => { cleanup(); reject(aborted()); };
    const timer = setTimeout(() => { cleanup(); reject(Error('The local sky library took too long to initialize.')); }, 30000);
    signal?.addEventListener('abort', cancel, {once: true});
    Promise.resolve(promise).then(value => { cleanup(); resolve(value); }, error => { cleanup(); reject(error); });
  });
}

// Sample the exact inverse projection used to produce the texture. In particular,
// neither a TAN field nor Aladin's flat AIT overview is an equirectangular image.
export function sampleSkyPatch(sky, {width, height, segments = 40, radius = 100} = {}) {
  [width, height] = width && height ? [width, height] : sky.getSize();
  if (!(width > 0 && height > 0)) throw Error('The sky capture has no usable dimensions.');
  segments = Math.max(4, Math.min(96, Math.round(segments)));
  const positions = [], uv = [], valid = [], indices = [];
  for (let y = 0; y <= segments; y++) for (let x = 0; x <= segments; x++) {
    let world;
    try { world = sky.pix2world(width * x / segments, height * y / segments, 'ICRS'); } catch { world = null; }
    const usable = world && Number.isFinite(world[0]) && Number.isFinite(world[1]) && Math.abs(world[1]) <= 90;
    valid.push(Boolean(usable));
    positions.push(...(usable ? equatorialVector(world[0], world[1], radius) : [0, 0, 0]));
    uv.push(x / segments, 1 - y / segments);
  }
  for (let y = 0; y < segments; y++) for (let x = 0; x < segments; x++) {
    const a = y * (segments + 1) + x, b = a + 1, c = a + segments + 1, d = c + 1;
    if ([a, b, c, d].every(index => valid[index])) indices.push(a, c, b, b, c, d);
  }
  if (!indices.length) throw Error('The sky projection did not return usable celestial coordinates.');
  return {positions: new Float32Array(positions), uv: new Float32Array(uv), indices, width, height};
}

function loadImage(url, signal) {
  return new Promise((resolve, reject) => {
    check(signal);
    const image = new Image();
    const cleanup = () => { signal?.removeEventListener('abort', cancel); image.onload = image.onerror = null; };
    const cancel = () => { cleanup(); image.src = ''; reject(aborted()); };
    image.onload = () => { cleanup(); resolve(image); };
    image.onerror = () => { cleanup(); reject(Error('The captured sky image could not be decoded.')); };
    signal?.addEventListener('abort', cancel, {once: true}); image.src = url;
  });
}

// Aladin 3.9.3 has no public viewer destructor. An isolated same-origin frame gives
// its RAF, listeners, WASM/WebGL context and outstanding requests a bounded life.
export async function createSkyCaptureViewer({host, size, signal, surveyURL}) {
  check(signal);
  const frame = document.createElement('iframe');
  frame.title = 'Background sky texture renderer'; frame.setAttribute('aria-hidden', 'true'); frame.tabIndex = -1;
  Object.assign(frame.style, {position: 'fixed', left: '-20000px', top: '0', width: size + 'px', height: size + 'px', border: '0', pointerEvents: 'none'});
  const base = document.createElement('base'); base.href = new URL('/', location.href).href;
  frame.srcdoc = `<!doctype html><html><head>${base.outerHTML}<style>html,body,#sky{margin:0;width:100%;height:100%;overflow:hidden}#sky{position:absolute;inset:0}</style><script src="/sky-readiness.js"><\/script><script src="/vendor/aladin.js"><\/script></head><body><div id="sky"></div></body></html>`;
  const dispose = () => frame.remove();
  try {
    await new Promise((resolve, reject) => {
      let timer;
      const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); frame.onload = frame.onerror = null; };
      const cancel = () => { cleanup(); dispose(); reject(aborted()); };
      frame.onload = () => { cleanup(); resolve(); };
      frame.onerror = () => { cleanup(); reject(Error('The local sky renderer could not load.')); };
      signal?.addEventListener('abort', cancel, {once: true});
      timer = setTimeout(() => { cleanup(); reject(Error('The local sky renderer took too long to start.')); }, 30000);
      (host || document.body).append(frame);
    });
    check(signal);
    const win = frame.contentWindow;
    if (!win.A) throw Error('The local Aladin library is unavailable.');
    await waitForLibrary(win.A.init, signal); check(signal);
    const sky = win.A.aladin('#sky', {survey: surveyURL, target: '0 0', fov: 90, projection: 'TAN', cooFrame: 'ICRSd',
      showReticle: false, showZoomControl: false, showFullscreenControl: false, showLayersControl: false,
      showGotoControl: false, showShareControl: false, showFrame: false, showCooLocation: false,
      showProjectionControl: false, showFov: false, showCooGrid: false, showStatusBar: false,
      showCooGridControl: false, showSimbadPointerControl: false, showContextMenu: false, backgroundColor: '#000000'});
    win.SkyReadiness.attach(sky);
    return {sky, readiness: win.SkyReadiness, dispose,
      async resize(value) {
        if (sky.getSize().every(dimension => dimension === value)) return;
        frame.style.width = value + 'px'; frame.style.height = value + 'px';
        // ResizeObserver changes Aladin's angular FOV as well as its canvas. Let
        // that finish before assigning the requested detail field and geometry.
        await waitForLibrary(new Promise(resolve => win.requestAnimationFrame(() => {
          win.dispatchEvent(new win.Event('resize'));
          win.requestAnimationFrame(() => win.requestAnimationFrame(resolve));
        })), signal);
      },
    };
  } catch (error) { dispose(); throw error; }
}

export class VRSky {
  constructor({THREE, host, onStatus = () => {}, onDetail = () => {}, resolution = 512, detailResolution = 1024,
    radius = 100, timeout = 12000, viewerFactory = createSkyCaptureViewer, imageLoader = loadImage} = {}) {
    if (!THREE) throw Error('VRSky needs the Three.js renderer.');
    Object.assign(this, {THREE, host, onStatus, onDetail, radius, viewerFactory, imageLoader});
    this.resolution = boundedSize(resolution); this.detailResolution = boundedSize(detailResolution);
    this.timeout = Math.max(1000, Math.min(30000, timeout));
    this.group = new THREE.Group(); this.group.name = 'Observed celestial sky';
    this.group.userData = {coordinateFrame: 'ICRS', radius, projection: 'Inverse-projected HiPS pixels'};
    this.cache = new Map(); this.layers = new Map(); this.version = 0; this.focusVersion = 0;
    this.queue = Promise.resolve(); this.controller = new AbortController(); this.lifetime = new AbortController(); this.prefetchController = null;
    this.disposed = false; this.viewer = null; this.survey = null; this.detailTexture = null; this.detailInfo = null;
  }
  _status(message, detail = {}) { if (!this.disposed) this.onStatus(message, detail); }
  _enqueue(action) { const result = this.queue.catch(() => {}).then(action); this.queue = result.catch(() => {}); return result; }
  async _viewer(size) {
    if (!this.viewer) {
      this.viewer = await this.viewerFactory({host: this.host, size, signal: this.lifetime.signal, surveyURL: this.survey.url});
      if (this.disposed) { this.viewer.dispose(); this.viewer = null; throw aborted(); }
    }
    await this.viewer.resize?.(size);
    return this.viewer;
  }
  _current(version, signal) { check(signal); if (this.disposed || version !== this.version) throw aborted(); }
  _remove(name) {
    const mesh = this.layers.get(name); if (!mesh) return;
    this.group.remove(mesh); mesh.material.dispose(); mesh.userData.asset.users--;
    const asset = mesh.userData.asset;
    if (!asset.users && this.cache.get(asset.key) !== asset) this._disposeAsset(asset);
    this.layers.delete(name);
  }
  _disposeAsset(asset) {
    if (asset.disposed) return; asset.disposed = true;
    asset.texture.dispose(); asset.geometry.dispose(); if (asset.image?.close) asset.image.close();
  }
  _clear() {
    this.detailTexture = this.detailInfo = null; this.onDetail(null);
    for (const name of [...this.layers.keys()]) this._remove(name); this._trim(true);
  }
  _trim(all = false) {
    for (const [key, asset] of this.cache) {
      if (asset.users || !all && this.cache.size <= 10) continue;
      this._disposeAsset(asset);
      this.cache.delete(key);
    }
  }
  _show(name, asset, order) {
    this._remove(name);
    const material = new this.THREE.MeshBasicMaterial({map: asset.texture, side: this.THREE.DoubleSide,
      depthWrite: false, depthTest: false, toneMapped: false});
    const mesh = new this.THREE.Mesh(asset.geometry, material);
    mesh.name = name; mesh.renderOrder = order; mesh.frustumCulled = false;
    mesh.userData = {asset, survey: this.survey.id, ...asset.metadata};
    asset.users++; this.layers.set(name, mesh); this.group.add(mesh); this._trim();
  }
  async _capture(pose, size, radius, version, signal) {
    this._current(version, signal);
    const survey = this.survey, key = JSON.stringify([survey.url, pose.ra, pose.dec, pose.fov, size, radius]);
    const prior = this.cache.get(key);
    if (prior?.metadata.settled && !prior.metadata.missingTiles) {
      this.cache.delete(key); this.cache.set(key, prior); return prior;
    }
    const {sky, readiness} = await this._viewer(size); this._current(version, signal);
    if (!readiness?.wait) throw Error('Sky tile readiness is unavailable.');
    if (absoluteURL(sky.getBaseImageLayer?.()?.url || '/') !== survey.url) sky.setBaseImageLayer(survey.url);
    sky.setProjection('TAN'); sky.setRotation(0); sky.gotoRaDec(pose.ra, pose.dec); sky.setFoV(pose.fov);
    const ready = await readiness.wait(sky, {timeout: this.timeout, signal, quiet: 650});
    this._current(version, signal);
    if (absoluteURL(sky.getBaseImageLayer?.()?.url || '/') !== survey.url) throw Error('The requested survey has not loaded.');
    const grid = sampleSkyPatch(sky, {radius});
    const center = Array.from(sky.getRaDec()), fov = Array.from(sky.getFov());
    const data = await sky.getViewDataURL({format: 'image/png', width: size, height: size, logo: false});
    this._current(version, signal);
    const image = await this.imageLoader(data, signal); this._current(version, signal);
    const texture = new this.THREE.Texture(image);
    texture.colorSpace = this.THREE.SRGBColorSpace; texture.needsUpdate = true;
    texture.minFilter = this.THREE.LinearFilter; texture.magFilter = this.THREE.LinearFilter; texture.generateMipmaps = false;
    const geometry = new this.THREE.BufferGeometry();
    geometry.setAttribute('position', new this.THREE.BufferAttribute(grid.positions, 3));
    geometry.setAttribute('uv', new this.THREE.BufferAttribute(grid.uv, 2)); geometry.setIndex(grid.indices);
    const asset = {key, geometry, texture, image, users: 0, metadata: {center, fov, width: size, height: size,
      settled: ready.ready, missingTiles: ready.errors || 0, survey: survey.id, source_url: survey.source_url || survey.url}};
    if (prior && !prior.users) this._disposeAsset(prior);
    this.cache.set(key, asset); this._trim(); return asset;
  }
  setSurvey(survey) {
    if (this.disposed) return Promise.reject(aborted());
    if (!survey || !survey.id) return Promise.reject(Error('Choose a real sky survey.'));
    this.cancel(); this._clear(); this.survey = {...survey, url: absoluteURL(survey.vr_url || survey.tile_url || '/api/atlas/surveys/' + encodeURIComponent(survey.id))};
    const version = this.version, signal = this.controller.signal;
    return this._enqueue(async () => {
      const result = {survey: survey.id, faces: 0, errors: [], partial: false};
      for (let index = 0; index < SKY_FACES.length; index++) {
        this._current(version, signal);
        this._status(`Preparing surrounding sky ${index + 1} of 6…`, {phase: 'base', index, total: 6});
        try {
          const asset = await this._capture({...SKY_FACES[index], fov: 90}, this.resolution, this.radius, version, signal);
          this._current(version, signal); this._show('sky-face-' + index, asset, 0); result.faces++;
          result.partial ||= !asset.metadata.settled || asset.metadata.missingTiles > 0;
        } catch (error) { if (error.name === 'AbortError') throw error; result.errors.push(error.message); }
      }
      this._current(version, signal);
      this._status(result.faces ? `${survey.name || survey.id} · surrounding sky ready. Unobserved regions remain dark.` : 'The sky source could not load. Try preparing the survey again.', {phase: 'ready', ...result});
      return result;
    });
  }
  focus(ra, dec, fov = .5) {
    this._abortPrefetch();
    if (!this.survey) return Promise.reject(Error('Choose a sky survey before focusing.'));
    if (![ra, dec, fov].every(Number.isFinite) || Math.abs(dec) > 90 || fov <= 0) return Promise.reject(Error('Choose valid celestial coordinates and a positive field size.'));
    const version = this.version, focusVersion = ++this.focusVersion, signal = this.controller.signal;
    const pose = {ra: ((ra % 360) + 360) % 360, dec, fov: Math.max(.001, Math.min(90, fov))};
    return this._enqueue(async () => {
      this._current(version, signal); if (focusVersion !== this.focusVersion) throw aborted();
      this._status('Refining the selected sky field…', {phase: 'focus', ...pose});
      const asset = await this._capture(pose, this.detailResolution, this.radius - .1, version, signal);
      this._current(version, signal); if (focusVersion !== this.focusVersion) throw aborted();
      this.detailTexture = asset.texture;
      this.detailInfo = {...asset.metadata, ra: asset.metadata.center[0], dec: asset.metadata.center[1]};
      this.onDetail({texture: asset.texture, ...this.detailInfo});
      this._show('sky-detail', asset, 1);
      this._status(asset.metadata.settled && !asset.metadata.missingTiles ? 'Selected field refined from the survey.' : 'Selected field shown; some source tiles are still unavailable.', {phase: 'focused', ...asset.metadata});
      return {...asset.metadata};
    });
  }
  prefetch(ra, dec, fov = .5) {
    this._abortPrefetch();
    if (!this.survey) return Promise.reject(Error('Choose a sky survey before preparing another field.'));
    if (![ra, dec, fov].every(Number.isFinite) || Math.abs(dec) > 90 || fov <= 0) return Promise.reject(Error('Choose valid celestial coordinates and a positive field size.'));
    const controller = new AbortController(), version = this.version;
    this.prefetchController = controller;
    const pose = {ra: ((ra % 360) + 360) % 360, dec, fov: Math.max(.001, Math.min(90, fov))};
    return this._enqueue(async () => {
      try {
        this._current(version, controller.signal);
        const asset = await this._capture(pose, this.detailResolution, this.radius - .1, version, controller.signal);
        this._current(version, controller.signal);
        // Warm only the bounded cache: the current dome, window and narration
        // retain their visible field until a foreground focus explicitly moves.
        return {...asset.metadata};
      } finally { if (this.prefetchController === controller) this.prefetchController = null; }
    });
  }
  _abortPrefetch() { this.prefetchController?.abort(); this.prefetchController = null; }
  cancel() { this._abortPrefetch(); this.controller.abort(); this.controller = new AbortController(); this.version++; this.focusVersion++; }
  dispose() {
    if (this.disposed) return;
    this.disposed = true; this.cancel(); this.lifetime.abort(); this._clear();
    this.viewer?.dispose(); this.viewer = null; this.group.removeFromParent?.();
  }
}
