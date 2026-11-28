const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {pathToFileURL} = require('node:url');

const root = path.resolve(__dirname, '../static/vendor/three');
const modules = Promise.all(['three.module.js', 'three.core.js'].map(name => import(pathToFileURL(path.join(root, name)).href)));
const source = fs.readFileSync(path.join(root, 'three.module.js'), 'utf8');
const animationSource = source.slice(source.indexOf('function WebGLAnimation()'), source.indexOf('function WebGLAttributes('));
const managerSource = source.slice(source.indexOf('class WebXRDepthSensing '), source.indexOf('const _e1 =', source.indexOf('class WebXRManager ')));

async function harness({binding = 'projection'} = {}) {
  const [THREE, core] = await modules, calls = {binding: 0, projection: 0, base: 0, renderStates: []};
  class XRWebGLLayer {
    constructor(session, gl, init) {
      calls.base++; calls.baseInit = init;
      Object.assign(this, {framebufferWidth: 1000, framebufferHeight: 500, framebuffer: {}, fixedFoveation: 0});
    }
  }
  class XRWebGLBinding {
    constructor() { calls.binding++; }
    createProjectionLayer(init) {
      calls.projection++; calls.projectionInit = init;
      return {textureWidth: 1000, textureHeight: 500, fixedFoveation: 0, kind: 'projection'};
    }
  }
  class BindingWithoutProjection {}
  const selectedBinding = binding === 'projection' ? XRWebGLBinding : binding === 'other' ? BindingWithoutProjection : undefined;
  const context = vm.createContext({...THREE, ...core, XRWebGLLayer, XRWebGLBinding: selectedBinding, console});
  vm.runInContext(animationSource + managerSource, context);
  const Manager = vm.runInContext('WebXRManager', context);
  function instance() {
    const renderer = {getRenderTarget: () => null, getPixelRatio: () => 1, getSize: value => value.set(640, 640),
      setRenderTarget() {}, setSize() {}, setPixelRatio() {}};
    const gl = {getContextAttributes: () => ({xrCompatible: true, antialias: true, depth: true, stencil: false}), RGBA8: 0x8058, DEPTH_COMPONENT24: 0x81a6};
    return new Manager(renderer, gl);
  }
  function session() {
    const value = new EventTarget();
    // Projection layers are allowed without the optional multi-layer feature.
    value.enabledFeatures = ['viewer', 'local'];
    value.updateRenderState = state => calls.renderStates.push(state);
    value.requestReferenceSpace = async () => ({});
    value.requestAnimationFrame = () => 1; value.cancelAnimationFrame = () => {};
    value.end = async () => value.dispatchEvent(new Event('end'));
    return value;
  }
  return {calls, context, selectedBinding, instance, session};
}

test('the compatibility option selects standard WebGL layers despite exposed projection support', async () => {
  const h = await harness(), manager = h.instance();
  assert.equal(manager.preferWebGLLayer, false);
  manager.preferWebGLLayer = true; manager.setFramebufferScaleFactor(1.25);
  await manager.setSession(h.session());
  assert.equal(h.calls.base, 1); assert.equal(h.calls.projection, 0); assert.equal(h.calls.binding, 0);
  assert.equal(h.calls.baseInit.framebufferScaleFactor, 1.25);
  assert.equal(h.calls.baseInit.antialias, true, 'compatibility must retain the selected rendering quality');
  assert.equal(h.calls.renderStates[0].baseLayer, manager.getBaseLayer());
  assert.equal(h.context.XRWebGLBinding, h.selectedBinding, 'the browser API remains intact');
  assert.equal(manager.isPresenting, true);
});

test('opting in on one renderer does not change another renderer default or browser APIs', async () => {
  const h = await harness(), compatible = h.instance(), normal = h.instance();
  compatible.preferWebGLLayer = true;
  await compatible.setSession(h.session()); await normal.setSession(h.session());
  assert.equal(h.calls.base, 1); assert.equal(h.calls.projection, 1); assert.equal(h.calls.binding, 1);
  assert.equal(normal.preferWebGLLayer, false); assert.equal(normal.getBaseLayer().kind, 'projection');
  assert.equal(h.context.XRWebGLBinding, h.selectedBinding);
});

test('browsers without projection layers retain Three standard fallback', async () => {
  for (const binding of ['absent', 'other']) {
    const h = await harness({binding}), manager = h.instance(); await manager.setSession(h.session());
    assert.equal(h.calls.base, 1); assert.equal(h.calls.projection, 0); assert.equal(manager.isPresenting, true);
  }
});

test('layer preference can change for a subsequent session after normal cleanup', async () => {
  const h = await harness(), manager = h.instance(), first = h.session();
  manager.preferWebGLLayer = true; await manager.setSession(first); await first.end();
  assert.equal(manager.isPresenting, false); assert.equal(manager.getBaseLayer(), null);
  manager.preferWebGLLayer = false; await manager.setSession(h.session());
  assert.equal(h.calls.base, 1); assert.equal(h.calls.projection, 1);
  assert.equal(manager.getBaseLayer().kind, 'projection');
});
