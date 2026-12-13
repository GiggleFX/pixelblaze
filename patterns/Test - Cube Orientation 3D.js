/*
  Test - Cube Orientation 3D

  Checks a 5-sided 16x16 cube map (pixelmaps/cube*.js) by eye after wiring
  or a map change. Drive `stage` over the websocket:
    pb.setActiveVariables({"stage": n})

  stage 0  Sides red (bottom) -> blue (top); top panel solid white.
           - Sides reversed but top white: set flipSides in the map (the
             side panels are mounted the other way up from GiggleFX cubes).
           - Top panel shows a gradient, or every face is reversed: the
             panel order or flipVertical is wrong.
  stage 1  Hue by angle around the vertical axis. Colours should flow
           smoothly around all four sides and across every corner, and the
           top panel's edges should match the side below each one. A jump
           at a corner means a panel is mirrored left-right or out of order.

  Uses hue, not brightness, so it reads clearly on any panel.

  spin = 1 adds a spinner to stage 0's top panel: a bright comet circling
  it, which moves one step round the colour wheel (30 degrees) each time it
  completes a turn. The white panel dims behind it so the colour stands
  out. The GiggleFX Control app sets it while setup installs patterns, and
  `progress` (0..1) as each install finishes: a ring fills in behind the
  comet, in the comet's colour.
*/
export var stage = 0
export var spin = 0
export var progress = 0

// Spinner on the top panel: a ring around the panel's centre.
var INNER = 0.22, OUTER = 0.5   // ring, as a distance from the panel's centre
var TAIL = 0.4                  // comet length, as a fraction of a turn
var LAP = 0.02                  // time() interval: about 1.3 s a turn
var STEP = 1 / 12               // hue change per turn (30 degrees)
var t = 0, lastT = 0, lap = 0, hue = 0

export function beforeRender(delta) {
  t = time(LAP)
  if (t < lastT) lap++          // time() wrapped: one more turn
  lastT = t
  hue = frac(lap * STEP)
}

function spinner(x, y) {
  var dx = x - 0.5, dy = y - 0.5
  var r = sqrt(dx * dx + dy * dy)
  if (r < INNER || r > OUTER) return 0
  var a = atan2(dy, dx) / PI2 + 0.5               // 0..1 around the ring
  var behind = frac(t - a + 1)                    // 0 at the head
  var v = behind < TAIL ? 1 - behind / TAIL : 0
  if (a <= progress) v = max(v, 0.4)
  return v
}

export function render3D(index, x, y, z) {
  if (stage == 0) {
    if (z > 0.99) {                             // top panel
      if (!spin) { hsv(0, 0, 0.6); return }       // plain white
      var v = spinner(x, y)
      if (v > 0) hsv(hue, min(1, v * 1.5), 0.25 + 0.75 * v)
      else hsv(0, 0, 0.25)                        // dimmed white behind it
      return
    }
    hsv(z * 0.66, 1, 0.6)
  } else {
    hsv(atan2(y - 0.5, x - 0.5) / PI2 + 0.5, 1, z > 0.99 ? 0.3 : 0.6)
  }
}
export function render2D(index, x, y) { render3D(index, x, y, 0) }
export function render(index) { hsv(index / pixelCount, 1, 0.5) }
