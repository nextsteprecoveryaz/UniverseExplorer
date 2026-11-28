const DEAD_ZONE = .18;
const MAX_STEP = .05;
const PAN_SPEED = 35 * Math.PI / 180;
const MOVE_SPEED = .8;
const VERTICAL_SPEED = .5;
const SNAP_ANGLE = Math.PI / 6;

function axis(value) {
  return Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
}

function continuous(value) {
  const magnitude = Math.abs(value);
  return magnitude <= DEAD_ZONE ? 0 : Math.sign(value) * (magnitude - DEAD_ZONE) / (1 - DEAD_ZONE);
}

function fieldWidth(value) {
  return Number.isFinite(value) ? Math.max(.01, Math.min(90, value)) : .5;
}

/**
 * Pure, frame-rate-independent thumbstick navigation. Axes are [right, down].
 * panX/panY are right/down angular deltas in radians; negate them for camera
 * yaw/pitch. Translation is in local floor meters (+X right, -Z forward),
 * moveY is upward, and turn is a signed yaw rotation ready for rotateY().
 * Keep the returned turnArmed for the next frame. A held stick never repeats
 * snap turns until it returns to the center hysteresis region.
 */
export function navigationStep({left = [], right = [], mode = 'sky', dt = 0, field = .5, turnArmed = true} = {}) {
  const initialField = fieldWidth(field);
  const result = {panX: 0, panY: 0, moveX: 0, moveY: 0, moveZ: 0, zoomFactor: 1,
    field: initialField, turn: 0, turnArmed: Boolean(turnArmed), active: false};
  if (!Number.isFinite(dt) || dt <= 0 || !['sky', 'stars', 'gaia'].includes(mode)) return result;
  const step = Math.min(MAX_STEP, dt);
  let x = continuous(axis(left?.[0])), y = continuous(axis(left?.[1]));
  // A diagonal push travels at the same speed as a full cardinal push.
  const length = Math.hypot(x, y);
  if (length > 1) { x /= length; y /= length; }
  const horizontal = axis(right?.[0]), vertical = continuous(axis(right?.[1]));
  if (Math.abs(horizontal) <= .25) result.turnArmed = true;
  if (Math.abs(horizontal) >= .65 && result.turnArmed) {
    result.turn = -Math.sign(horizontal) * SNAP_ANGLE;
    result.turnArmed = false;
  }
  if (mode === 'sky') {
    result.panX = x * PAN_SPEED * step;
    result.panY = y * PAN_SPEED * step;
    result.field = fieldWidth(initialField * 2 ** (vertical * step));
    result.zoomFactor = result.field / initialField;
  } else {
    result.moveX = x * MOVE_SPEED * step;
    result.moveZ = y * MOVE_SPEED * step;
    result.moveY = -vertical * VERTICAL_SPEED * step;
  }
  result.active = Boolean(result.panX || result.panY || result.moveX || result.moveY || result.moveZ || result.turn || result.zoomFactor !== 1);
  return result;
}
