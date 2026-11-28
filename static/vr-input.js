// Native input sources are authoritative, including controllers already present
// before Three attaches its inputsourceschange listener during session startup.
export class XRControllerInput {
  constructor({THREE, rig, onSelect = () => {}, onSqueeze = () => {}}) {
    Object.assign(this, {rig, onSelect, onSqueeze});
    this.session = null; this.referenceSpace = null; this.sources = []; this.disposed = false;
    this.controls = Array.from({length: 2}, () => {
      const controller = new THREE.Group();
      controller.matrixAutoUpdate = false; controller.visible = false;
      const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
      const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({color: 0x95e3cf, depthTest: false, depthWrite: false}));
      line.scale.z = 8; line.renderOrder = 30; controller.add(line); rig.add(controller);
      return {controller, line, source: null};
    });
    this.handlers = {
      inputsourceschange: () => this.syncSources(),
      visibilitychange: () => { if (!this.visible()) this.hide(); },
      select: event => this.dispatch(event, this.onSelect),
      squeezestart: event => this.dispatch(event, this.onSqueeze),
      end: () => this.unbind(),
    };
  }

  visible() { return this.session?.visibilityState === 'visible'; }

  bind(session, referenceSpace = null) {
    if (this.disposed) return;
    if (this.session === session) { if (referenceSpace) this.referenceSpace = referenceSpace; this.syncSources(); return; }
    this.unbind(); this.session = session; this.referenceSpace = referenceSpace;
    if (!session) return;
    for (const [type, handler] of Object.entries(this.handlers)) session.addEventListener(type, handler);
    this.syncSources();
  }

  syncSources() {
    this.sources = Array.from(this.session?.inputSources || []).filter(Boolean);
    const candidates = this.sources.filter(source => source.targetRaySpace);
    const selected = ['left', 'right'].map(hand => candidates.find(source => source.handedness === hand && source.gamepad)
      || candidates.find(source => source.handedness === hand) || null);
    const rest = candidates.filter(source => !selected.includes(source)).sort((a, b) => Number(Boolean(b.gamepad)) - Number(Boolean(a.gamepad)));
    for (let i = 0; i < selected.length; i++) if (!selected[i]) selected[i] = rest.shift() || null;
    this.controls.forEach((control, index) => {
      const source = selected[index];
      if (control.source !== source || !source || !this.visible()) control.controller.visible = false;
      control.source = source; control.controller.userData.source = source;
    });
  }

  applyPose(control, frame) {
    if (!this.visible() || !control.source || !this.referenceSpace || !frame || frame.session !== this.session) {
      control.controller.visible = false; return false;
    }
    let pose;
    try { pose = frame.getPose(control.source.targetRaySpace, this.referenceSpace); } catch { pose = null; }
    const matrix = pose?.transform?.matrix;
    if (!matrix || matrix.length !== 16 || !Array.from(matrix).every(Number.isFinite)) {
      control.controller.visible = false; return false;
    }
    const controller = control.controller;
    controller.matrix.fromArray(matrix); controller.matrix.decompose(controller.position, controller.quaternion, controller.scale);
    controller.matrixWorldNeedsUpdate = true; controller.visible = true; controller.updateWorldMatrix(true, false);
    return true;
  }

  update(session, frame, referenceSpace) {
    if (this.disposed) return;
    if (this.session !== session) this.bind(session, referenceSpace);
    else this.referenceSpace = referenceSpace;
    this.syncSources();
    for (const control of this.controls) this.applyPose(control, frame);
  }

  dispatch(event, callback) {
    if (this.disposed || !this.visible()) return;
    this.syncSources();
    const control = this.controls.find(item => item.source === event.inputSource);
    if (control && this.applyPose(control, event.frame)) callback(control, event);
  }

  hide() { for (const {controller} of this.controls) controller.visible = false; }

  unbind() {
    if (this.session) for (const [type, handler] of Object.entries(this.handlers)) this.session.removeEventListener(type, handler);
    this.session = null; this.referenceSpace = null; this.sources = [];
    for (const control of this.controls) { control.source = null; control.controller.userData.source = null; }
    this.hide();
  }

  dispose() {
    if (this.disposed) return;
    this.unbind(); this.disposed = true;
    for (const {controller, line} of this.controls) {
      controller.removeFromParent(); line.geometry.dispose(); line.material.dispose();
    }
  }
}
