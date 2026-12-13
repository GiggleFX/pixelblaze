/*
  Test - Cube Orientation 3D

  Checks a 5-sided 16x16 cube map (pixelmaps/cube*.js) by eye after wiring
  or a map change. Drive `stage` over the websocket:
    pb.setActiveVariables({"stage": n})

  stage 0  Sides red (bottom) -> blue (top); top panel solid white.
           - Sides reversed but top white: the side panels are mounted
             the other way up from GiggleFX cubes (cube-top-last.js puts
             each side's first pixel at the bottom).
           - Top panel shows a gradient, or every face is reversed: the
             panel order or flipVertical is wrong.
  stage 1  Hue by angle around the vertical axis. Colours should flow
           smoothly around all four sides and across every corner, and the
           top panel's edges should match the side below each one. A jump
           at a corner means a panel is mirrored left-right or out of order.

  Uses hue, not brightness, so it reads clearly on any panel.
*/
export var stage = 0

export function render3D(index, x, y, z) {
  if (stage == 0) {
    if (z > 0.99) { hsv(0, 0, 0.6); return }   // top panel
    hsv(z * 0.66, 1, 0.6)
  } else {
    hsv(atan2(y - 0.5, x - 0.5) / PI2 + 0.5, 1, z > 0.99 ? 0.3 : 0.6)
  }
}
export function render2D(index, x, y) { render3D(index, x, y, 0) }
export function render(index) { hsv(index / pixelCount, 1, 0.5) }
