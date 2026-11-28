// Three composes the rig into its parentless XR camera's matrixWorld. Calling
// that camera's getWorld* methods would recompute it and discard the rig.
export function worldPose(camera, xr) {
  let active = camera;
  if (xr?.isPresenting) { xr.updateCamera(camera); active = xr.getCamera(); }
  else camera.updateWorldMatrix(true, false);
  const position = active.position.clone(), quaternion = active.quaternion.clone(), scale = active.scale.clone();
  active.matrixWorld.decompose(position, quaternion, scale);
  const direction = position.clone().set(0, 0, -1).applyQuaternion(quaternion).normalize();
  return {position, quaternion, direction};
}
