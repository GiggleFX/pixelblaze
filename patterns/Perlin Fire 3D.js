/*
  Perlin Fire 3D

  Ben Hencke's (wizard) "Perlin fire" example, made 3D for the cube: the
  noise is sampled at each LED's position, so flames rise up all four sides,
  join up across the corners, and curl over the top edges towards the centre
  of the top panel.

  Modes (as in the original):
    1  Perlin noise (default)
    2  fractal ridge: fire tendrils
    3  fractal Brownian motion: a fair approximation of fire
    4  fractal turbulence: a blackened, rolling fireball

  Needs a cube map (pixelmaps/cube*.js): sides are z 0..1 bottom to top,
  the top panel is z = 1. On a 2D map it behaves like the original.
*/

var rgbGradient = [
  0,    0, 0, 0,
  0.2,  1, 0, 0,
  0.8,  1, 1, 0,
  1,    1, 1, 1
]
setPalette(rgbGradient)

modes = [
  (x, y, z) => (perlin(x, y, z, 0) + 1) / 2,           // perlin returns -1..1
  (x, y, z) => perlinRidge(x, y, z, 2, .5, 1.1, 3),
  (x, y, z) => (perlinFbm(x, y, z, 2, .5, 3) + 1) / 2,
  (x, y, z) => perlinTurbulence(x, y, z, 2, .5, 3),
]

// Defaults: the slider positions chosen on Lightcube 2 (Mode 0, Scale 0.574,
// Rising Speed 0.374, Morph Speed 0.783), until a slider is saved.
export var mode = 0, fireScale = 6.74, risingSpeed = 2.16, morphSpeed = 0.44

function clamp01(v) { return v > 0 ? (v < 1 ? v : 1) : 0 }   // junk values from unsaved sliders
export function sliderMode(v) { mode = round(clamp01(v) * (modes.length - 1)) }
export function showNumberMode() { return mode + 1 }
export function sliderScale(v) { fireScale = 1 + clamp01(v) * 10 }
export function sliderRisingSpeed(v) { v = 1 - clamp01(v); risingSpeed = 0.2 + v * v * 5 }
export function sliderMorphSpeed(v) { v = 1 - clamp01(v); morphSpeed = 0.2 + v * v * 5 }

var TOP_REACH = 0.5     // how far past the top edge flames can reach (0.5: the centre)
var HEAT = 1.6          // overall heat; the original's centre column peaked at 2
var modeFn, riseT, driftT

export function beforeRender(delta) {
  // Perlin noise repeats every 256, so moving 0..256 with time() loops seamlessly.
  riseT = time(1.3 * risingSpeed) * 256       // flames move up
  driftT = time(24 * morphSpeed) * 256        // the shapes slowly shift sideways
  modeFn = modes[mode]
}

export function render3D(index, x, y, z) {
  // Height along the fire: the sides go 0..1 bottom to top; on the top panel the
  // fire carries on from each edge towards the centre, up to 1 + TOP_REACH.
  var h = z
  if (z > 0.99) h = 1 + (0.5 - max(abs(x - 0.5), abs(y - 0.5))) * (TOP_REACH / 0.5)
  var v = modeFn(x * fireScale + driftT, y * fireScale - driftT, h * fireScale - riseT)
  v = v * HEAT * (1 - h / (1 + TOP_REACH))    // hot at the bottom, out by the top's centre
  v = clamp01(v)
  paint(v, v)
}

// 2D maps: the original pattern's look.
export function render2D(index, x, y) {
  var v = modeFn((x - 0.5) * fireScale, y * fireScale + riseT, driftT)
  v = v * 2 * (1 - abs(x - 0.5) * 1.8) * y
  v = clamp01(v)
  paint(v, v)
}
