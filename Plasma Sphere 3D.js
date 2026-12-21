/*
  Plasma Sphere 3D

  A pulsing interference field fills the cube volume. Colour and brightness flow
  continuously across the 5 faces because everything is computed from the 3D map
  coordinates, so panel seams disappear.

  Performance: no per-pixel perlin (1280 calls/frame is out of reach). Instead the
  field is the sum of a few moving plane waves plus one radial sphere wave, all via
  the LUT-based wave() — a handful of table reads per pixel. Every time phase,
  frequency and the breathing envelope are advanced once per frame in beforeRender;
  render3D just reads them.

  Degrades to render2D / render (1D) on non-cube devices.
*/

export var sliderScale      = 0.5   // spatial frequency of the plasma
export var sliderSpeed      = 0.5   // overall flow speed
export var sliderHueDrift   = 0.5   // how fast the palette rotates
export var sliderBrightness = 0.8

// Time phases, each advanced at its own rate so the field never repeats cleanly.
t1 = 0; t2 = 0; t3 = 0; t4 = 0; t5 = 0
hueBase = 0

// Per-frame scalars captured for render3D.
fx = 3; fy = 3; fz = 3; fd = 3; fr = 6
breath = 1
briScale = 1

export function beforeRender(delta) {
  dt = delta * 0.001

  // Spatial frequencies: 2..6 cycles across the unit cube. The radial term runs
  // roughly double so the sphere shells are finer than the plane waves.
  base = 2 + sliderScale * 4
  fx = base
  fy = base * 1.13        // slightly detuned axes keep the interference lively
  fz = base * 0.87
  fd = base * 0.6         // the (x+y+z) diagonal term reads as flow, not plaid
  fr = base * 1.7

  speed = 0.15 + sliderSpeed * 1.2
  t1 += dt * speed * 0.90
  t2 += dt * speed * 1.20
  t3 += dt * speed * 0.70
  t4 += dt * speed * 1.05
  t5 += dt * speed * 0.55   // radial pulse, slower so the sphere breathes outward

  hueBase = mod(hueBase + dt * (0.01 + sliderHueDrift * 0.12), 1)

  // Whole-cube breathing envelope, 0.55 .. 1.0.
  breath = 0.55 + 0.45 * wave(t5 * 0.5)
  briScale = sliderBrightness * breath
}

export function render3D(index, x, y, z) {
  // Distance-squared from the cube centre drives the spherical shells (no sqrt).
  dx = x - 0.5
  dy = y - 0.5
  dz = z - 0.5
  d2 = dx * dx + dy * dy + dz * dz

  a = wave(x * fx + t1)
  b = wave(y * fy + t2)
  c = wave(z * fz + t3)
  e = wave((x + y + z) * fd + t4)
  r = wave(d2 * fr - t5)

  // Hue from one set of terms, brightness from another, so colour flows
  // independently of the bright/dark veins — the hallmark plasma look.
  h = mod(hueBase + (a + c + r) * 0.28, 1)

  g = (a + b + e + r) * 0.25          // 0..1 brightness field
  v = g * g * 1.6                     // gamma + contrast: bright veins, dark troughs
  hsv(h, 1, clamp(v, 0, 1) * briScale)
}

export function render2D(index, x, y) {
  render3D(index, x, y, 0.5)
}

export function render(index) {
  render3D(index, index / pixelCount, 0.5, 0.5)
}
