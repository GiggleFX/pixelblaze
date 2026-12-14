/*
  Nebula Drift 3D -- an ambient night light for the cube

  Soft clouds of colour drifting slowly through the cube: a 3D noise field
  moves through the cube's volume and every panel shows the slice of it at
  its own surface, so clouds flow continuously over edges and corners. One
  noise channel sets how dense the cloud is, another which of the
  palette's three colours it takes. Palettes: Ember (amber and rose, the
  warmest, and the default), Deep Space (violet, indigo, magenta), Lagoon
  (teal and blue), Aurora (green and violet).

  Made to leave on at night: everything is slow and soft-edged (a pixel's
  brightness changes by well under half of full scale per second, checked
  in simulation), and density has a floor so the cube never goes black in
  patches. Contrast sets how much the clouds stand out from that floor.
  A Sleep Minutes timer fades the cube to dark.

  How: noise per pixel is out of reach (CLAUDE.md), so each frame samples
  it on a coarse 8x8 grid per face -- 320 points, at their true 3D
  positions, so faces sharing an edge share samples there and the seams
  are continuous -- and each pixel interpolates bilinearly between its four
  nearest samples, with cell and fractions precomputed in the first frame
  (frame 1 is black). The clouds are much larger than the grid spacing, so
  nothing is lost.

  Runs at ~8.5 fps on the cube (3.71). That is plenty here -- a pixel
  changes by at most ~0.02 a frame at that rate -- and it is the per-pixel
  blend, not the noise: refreshing half the samples per frame gained 0.2
  fps, and a lookup table for the contrast curve 0.3 fps while its 64
  steps showed up as small brightness jumps.

  Needs the cube map (pixelmaps/cube-top-last.js or cube.js).
*/

// ---- controls ----
ctlSpeed    = 0.442  // drift speed
ctlScale    = 0.808  // cloud size: 0 huge .. 1 small
ctlPalette  = 0.454  // Ember, Deep Space, Lagoon, Aurora (0.454 -> Deep Space)
ctlContrast = 1      // how strongly clouds stand out from the glow
export function sliderSpeed(v)    { ctlSpeed    = clamp(v, 0, 1) }
export function sliderScale(v)    { ctlScale    = clamp(v, 0, 1) }
export function sliderPalette(v)  { ctlPalette  = clamp(v, 0, 1) }
export function sliderContrast(v) { ctlContrast = clamp(v, 0, 1) }

// ---- Sleep timer (same block in each ambient pattern) ----
// Sleep Minutes is a number box, so the setting is plain to see: type the
// minutes, 0 for off (the default), up to 240. Full brightness for the
// first half, then a cosine ease to dark, then dark until the pattern
// restarts; a new number starts the timer again. Minutes Left counts down
// (live in the Pixelblaze web UI). Whenever the setting changes -- and at
// startup if a timer is set -- the top panel shows it for a few seconds
// (see sleepCue), so the cube going dark is never a mystery.
sleepMin = 0
sleepT = 0
sleepMul = 1
cueT = 0                 // seconds of the top-panel readout left
var CUE_SECS = 3
cueCh = array(3)         // glyphs to show: digits 0-9, 10 = F ("OFF" = 0 F F)
cueLen = 0
export function inputNumberSleepMinutes(v) {
  // An unsaved control is called with leftover memory at startup, so
  // anything but a whole number of minutes in range means off -- never a
  // timer nobody set.
  m = round(v)
  if (m != v || m < 0 || m > 240) m = 0
  if (m != sleepMin) {
    sleepMin = m
    sleepT = 0
    if (m == 0) { cueCh[0] = 0; cueCh[1] = 10; cueCh[2] = 10; cueLen = 3 }
    else if (m >= 100) { cueCh[0] = floor(m / 100); cueCh[1] = floor(m / 10) % 10; cueCh[2] = m % 10; cueLen = 3 }
    else if (m >= 10) { cueCh[0] = floor(m / 10); cueCh[1] = m % 10; cueLen = 2 }
    else { cueCh[0] = m; cueLen = 1 }
    cueT = CUE_SECS
  }
}
export function showNumberMinutesLeft() {
  if (sleepMin <= 0) return 0
  return ceil(max(sleepMin * 60 - sleepT, 0) / 60)
}
function sleepStep(rdt) {
  if (cueT > 0) cueT = max(cueT - rdt, 0)
  if (sleepMin <= 0) { sleepMul = 1; return }
  if (sleepT < sleepMin * 60) sleepT += rdt
  f = sleepT / (sleepMin * 60)
  if (f < 0.5) sleepMul = 1
  else if (f >= 1) sleepMul = 0
  else sleepMul = 0.5 + 0.5 * cos((f - 0.5) * 2 * PI)
}

// Sleep timer readout on the top panel: 3x5 glyphs, one row of bits per
// entry (4 = left, 2 = middle, 1 = right), top row first: digits 0-9, F.
// The text sits in a dark box one pixel wider all round, so it reads over
// any pattern; it fades in over 0.4s and out over 0.6s. CUE_MIRROR and
// CUE_FLIP fix the reading direction if the panel shows it backwards or
// upside down from the front of the cube.
var CUE_MIRROR = 0
var CUE_FLIP = 0
cueFont = [7,5,5,5,7, 2,6,2,2,7, 7,1,7,4,7, 7,1,3,1,7, 5,5,7,1,1,
           7,4,7,1,7, 7,4,7,5,7, 7,1,1,1,1, 7,5,7,5,7, 7,5,7,1,7, 7,4,6,4,4]
cueDiv = [4, 2, 1]
// Draws this top-panel pixel if the readout covers it; returns 1 if so.
function sleepCue(x, y) {
  tc = round(x * 16.5 - 0.75); tr = round(y * 16.5 - 0.75)
  if (CUE_MIRROR) tc = 15 - tc
  if (CUE_FLIP) tr = 15 - tr
  w = cueLen * 4 - 1
  gx = tc - floor((16 - w) / 2)
  gy = 10 - tr                    // text rows: y cells 10 (top) .. 6
  if (gx < -1 || gx > w || gy < -1 || gy > 5) return 0
  lit = 0
  if (gx >= 0 && gx < w && gy >= 0 && gy < 5) {
    k = floor(gx / 4); cc = gx - k * 4
    if (cc < 3) lit = floor(cueFont[cueCh[k] * 5 + gy] / cueDiv[cc]) % 2
  }
  a = clamp((CUE_SECS - cueT) / 0.4, 0, 1) * clamp(cueT / 0.6, 0, 1) * 0.4
  if (lit) rgb(a, a * 0.9, a * 0.75)
  else rgb(0, 0, 0)
  return 1
}

// ---- coarse sample grid: 5 faces x 8x8 ----
var NS = 320
sx = array(NS); sy = array(NS); sz = array(NS)   // 3D positions, 0..1
den = array(NS)   // density channel
hu = array(NS)    // colour channel
// faces: 0 front (y=0), 1 right (x=1), 2 back (y=1), 3 left (x=0), 4 top
for (f = 0; f < 5; f++) {
  for (v = 0; v < 8; v++) {
    for (u = 0; u < 8; u++) {
      s = f * 64 + v * 8 + u
      a = u / 7; b = v / 7
      if (f == 0)      { sx[s] = a; sy[s] = 0; sz[s] = b }
      else if (f == 1) { sx[s] = 1; sy[s] = a; sz[s] = b }
      else if (f == 2) { sx[s] = a; sy[s] = 1; sz[s] = b }
      else if (f == 3) { sx[s] = 0; sy[s] = a; sz[s] = b }
      else             { sx[s] = a; sy[s] = b; sz[s] = 1 }
    }
  }
}

// ---- per-pixel tables ----
pBase = array(pixelCount)   // sample index of the cell's lower corner
pFu = array(pixelCount)     // fractions across the cell
pFv = array(pixelCount)
frames = 0
mapped = 0

// ---- palettes: 4 palettes x 3 stops x RGB ----
// (an array literal, not a setStop() helper: setup code avoids function
// calls, which stopped patterns with vmerr 7 on 3.48 -- see memory notes)
pal = [
  0.95, 0.30, 0.03,   0.90, 0.55, 0.08,   0.75, 0.12, 0.28,   // Ember
  0.40, 0.10, 0.85,   0.10, 0.15, 0.70,   0.75, 0.10, 0.55,   // Deep Space
  0.00, 0.55, 0.55,   0.05, 0.25, 0.75,   0.10, 0.65, 0.40,   // Lagoon
  0.10, 0.80, 0.30,   0.40, 0.15, 0.75,   0.05, 0.55, 0.50    // Aurora
]

ox = 0; oy = 0; oz = 0; oh = 0
palIdx = 0
gam = 2

export function beforeRender(delta) {
  dt = delta * 0.001
  if (dt > 0.1) dt = 0.1
  frames++
  if (frames >= 2) mapped = 1
  sleepStep(delta * 0.001)   // real time: dt above is capped for the physics

  // drift; perlin repeats every 256, so wrapping there is seamless
  sp = 0.01 + ctlSpeed * 0.08
  ox += dt * sp * 0.7; if (ox >= 256) ox -= 256
  oy += dt * sp * 0.45; if (oy >= 256) oy -= 256
  oz += dt * sp; if (oz >= 256) oz -= 256
  oh += dt * sp * 0.6; if (oh >= 256) oh -= 256

  sc = 0.8 + ctlScale * 2.2
  palIdx = floor(ctlPalette * 3.99) * 9
  gam = 1 + ctlContrast * 2

  for (s = 0; s < NS; s++) {
    x = sx[s] * sc; y = sy[s] * sc; z = sz[s] * sc
    den[s] = perlinFbm(x + ox, y + oy, z + oz, 2, 0.5, 2)
    hu[s] = perlin(x * 0.7 + oh, y * 0.7 - oh * 0.5, z * 0.7 + 50, 0)
  }
}

export function render3D(index, x, y, z) {
  if (!mapped) {
    if (x > 0.01 && x < 0.99 && y > 0.01 && y < 0.99) { f = 4; a = x; b = y }
    else {
      if (y < 0.01) { f = 0; a = x }
      else if (x > 0.99) { f = 1; a = y }
      else if (y > 0.99) { f = 2; a = x }
      else { f = 3; a = y }
      b = z
    }
    gu = clamp(a * 7, 0, 6.999); gv = clamp(b * 7, 0, 6.999)
    i0 = floor(gu); j0 = floor(gv)
    pBase[index] = f * 64 + j0 * 8 + i0
    pFu[index] = gu - i0
    pFv[index] = gv - j0
    rgb(0, 0, 0)
    return
  }
  // sleep timer readout on the top panel (nested ifs: sleepCue must only
  // ever run for top-panel pixels, whatever && does)
  if (cueT > 0) {
    if (x > 0.01 && x < 0.99 && y > 0.01 && y < 0.99) {
      if (sleepCue(x, y)) return
    }
  }
  s = pBase[index]
  fu = pFu[index]; fv = pFv[index]
  d0 = den[s] + (den[s + 1] - den[s]) * fu
  d1 = den[s + 8] + (den[s + 9] - den[s + 8]) * fu
  d = d0 + (d1 - d0) * fv
  h0 = hu[s] + (hu[s + 1] - hu[s]) * fu
  h1 = hu[s + 8] + (hu[s + 9] - hu[s + 8]) * fu
  h = h0 + (h1 - h0) * fv

  // density -> brightness: a floor glow, clouds rising out of it
  // (noise sits mostly near 0, so it is stretched: a gentler mapping left
  // every pixel mid-grey-brown in simulation)
  dn = clamp(d * 1.2 + 0.5, 0, 1)
  v = 0.05 + 0.75 * pow(dn, gam)
  v *= sleepMul
  // colour channel -> position across the palette's three stops
  hp = clamp(h * 1.4 + 0.5, 0, 1)
  if (hp < 0.5) { i = palIdx; t = hp * 2 }
  else { i = palIdx + 3; t = (hp - 0.5) * 2 }
  r = pal[i] + (pal[i + 3] - pal[i]) * t
  g = pal[i + 1] + (pal[i + 4] - pal[i + 1]) * t
  b = pal[i + 2] + (pal[i + 5] - pal[i + 2]) * t
  rgb(r * v, g * v, b * v)
}

export function render2D(index, x, y) { render3D(index, x, 0, y) }
export function render(index) { render3D(index, index / pixelCount, 0, 0.5) }
