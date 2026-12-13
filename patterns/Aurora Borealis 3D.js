/*
  Aurora Borealis 3D -- the Lightbar's aurora, wrapped around the cube

  A non-sound version of "Sound - Aurora Borealis 2D" for the cube (that
  pattern stays as it is for the Lightbar). Same look: a field of coloured
  waves, each with a centre, width, lifetime and drift direction, alpha-
  blended where they overlap, so the whole surface is lit and the curtains
  morph into each other. The original is "1D Aurora Borealis" from the
  ElectroMage pattern library, a port of Mazn1191's Arduino-Borealis.

  On the cube: the bar's 160 columns become a 64-column band running around
  the four sides (16 per side), and it wraps, so a wave drifts round the
  cube instead of dying off an end. As on the bar, curtains are brightest at
  the top and fall away downward. The top panel continues them: each top
  pixel takes the colour of the side column below it (out from the centre
  through the pixel to the edge), so curtains run up the sides and over the
  top edge toward the middle.

  Without sound there are no kicks to bring curtains in, so empty slots
  refill on a timer, and the Colors slider sets the palette weighting the
  spectral centroid used to choose (0: greens and turquoise, 1: pinks and
  purples). The original's per-frame 3% chance to reverse is now per
  second, so it doesn't depend on framerate.

  Speed: the wave field is built once per frame into 64 columns, and each
  pixel's column and brightness are learned in the first frame (the repo's
  mapped-table idiom; frame 1 is black), so render is a few array reads.
  Also runs on the cuboid (no top panel).
*/

// ---- UI controls ----
// defaults are the slider positions chosen on the Lightcube, 2026-12-12
var speedCtrl = 0.784       // drift speed
export function sliderSpeed(v) { speedCtrl = clamp(v, 0, 1) }

var widthCtrl = 0.836       // how broad each curtain is
export function sliderWidth(v) { widthCtrl = clamp(v, 0, 1) }

var countCtrl = 0.343       // how many curtains at once (0.343 -> 4)
export function sliderNumWaves(v) { countCtrl = clamp(v, 0, 1) }

var colorsCtrl = 0.515      // 0 greens/turquoise .. 1 pinks/purples
export function sliderColors(v) { colorsCtrl = clamp(v, 0, 1) }

// ---- Geometry ----
var P = 64                  // columns around the four sides
var SPEED_SCALE = 0.4       // the bar's columns/s on 160, kept in proportion
var WIDTH_SCALE = 0.6       // narrower than the loop's share: you see ~2 faces
                            // (32 columns) at once, the bar's whole 160, so at
                            // full width a face was often a single colour

// ---- Palette (the original's five colours, 0..1) ----
palR = array(5); palG = array(5); palB = array(5)
palR[0] = 0.067; palG[0] = 0.694; palB[0] = 0.051   // greenish
palR[1] = 0.580; palG[1] = 0.949; palB[1] = 0.020   // greenish
palR[2] = 0.098; palG[2] = 0.678; palB[2] = 0.475   // turquoise
palR[3] = 0.980; palG[3] = 0.302; palB[3] = 0.498   // pink
palR[4] = 0.671; palG[4] = 0.396; palB[4] = 0.867   // purple

// ---- Waves ----
maxWaves = 10
wAge   = array(maxWaves)
wTtl   = array(maxWaves)
wCol   = array(maxWaves)
wAlpha = array(maxWaves)
wWidth = array(maxWaves)
wCent  = array(maxWaves)
wDir   = array(maxWaves)
wSpeed = array(maxWaves)

// Column colour field, and the per-pixel lookups.
colR = array(P); colG = array(P); colB = array(P)
colOf = array(pixelCount)
lvlOf = array(pixelCount)   // brightness: 1 at the top, falling away down

frames = 0
mapped = 0
numWaves = 4

for (initIdx = 0; initIdx < maxWaves; initIdx++) wTtl[initIdx] = -1

// Palette weighting from the original, with Colors in place of the music's
// spectral centroid.
function pickColor() {
  pinkBias = colorsCtrl
  greenBias = 1 - colorsCtrl
  w0 = 6 + greenBias * 26
  w1 = 6 + greenBias * 26
  w2 = 6 + greenBias * 14
  w3 = 2 + pinkBias * 30
  w4 = 1 + pinkBias * 30
  tot = w0 + w1 + w2 + w3 + w4
  r = random(tot)
  if (r < w0) return 0
  r -= w0; if (r < w1) return 1
  r -= w1; if (r < w2) return 2
  r -= w2; if (r < w3) return 3
  return 4
}

function spawn(s) {
  wAge[s] = 0
  wTtl[s] = 6 + random(12)                    // seconds
  wCol[s] = pickColor()
  wAlpha[s] = 0.5 + random(0.5)
  wWidth[s] = (0.06 + random(widthCtrl)) * P * WIDTH_SCALE
  wCent[s] = random(P)
  wDir[s] = random(1) >= 0.5 ? 1 : -1
  wSpeed[s] = (4 + random(14)) * (0.4 + speedCtrl * 1.6) * SPEED_SCALE  // columns/s
}

// Perimeter position 0..4 of a point on (or projected onto) the walls:
// front (y=0) left to right, then right (x=1), back (y=1), left (x=0).
function perim(x, y) {
  if (y < 0.01) return x
  if (x > 0.99) return 1 + y
  if (y > 0.99) return 3 - x
  return 4 - y
}

export function beforeRender(delta) {
  dt = delta * 0.001
  if (dt > 0.1) dt = 0.1

  frames++
  if (frames >= 2) mapped = 1

  numWaves = 2 + floor(countCtrl * (maxWaves - 2))

  // ---- Move, retire and spawn ----
  for (s = 0; s < maxWaves; s++) {
    if (s >= numWaves) wTtl[s] = -1
    if (wTtl[s] >= 0) {
      // Real aurorae wander, so waves occasionally reverse.
      if (random(1) < dt * 0.6) wDir[s] = -wDir[s]
      wCent[s] += wSpeed[s] * wDir[s] * dt
      if (wCent[s] >= P) wCent[s] -= P   // the band is a loop
      if (wCent[s] < 0) wCent[s] += P
      wAge[s] += dt
      if (wAge[s] > wTtl[s]) wTtl[s] = -1
    }
  }
  // Keep the sky populated (the bar's version also spawned on kicks).
  for (s = 0; s < numWaves; s++) {
    if (wTtl[s] < 0 && random(1) < 1.2 * dt) spawn(s)
  }

  // ---- Build the column field ----
  for (c = 0; c < P; c++) { colR[c] = 0; colG[c] = 0; colB[c] = 0 }

  for (s = 0; s < numWaves; s++) {
    if (wTtl[s] >= 0) {
      // Brightest at half the wave's life, as in the original.
      ageF = triangle(sqrt(wAge[s] / wTtl[s]))
      ctr = wCent[s]
      wid = min(wWidth[s], P / 2 - 1)    // never laps itself
      lo = floor(ctr - wid); hi = floor(ctr + wid)
      tr = palR[wCol[s]]; tg = palG[wCol[s]]; tb = palB[wCol[s]]
      i = lo
      while (i <= hi) {
        off = abs(i - ctr)
        if (off < wid) {
          c = i
          if (c < 0) c += P
          if (c >= P) c -= P
          a = (1 - sqrt(off / wid)) * ageF * wAlpha[s]
          colR[c] = tr * a + colR[c] * (1 - a)
          colG[c] = tg * a + colG[c] * (1 - a)
          colB[c] = tb * a + colB[c] * (1 - a)
        }
        i++
      }
    }
  }
}

export function render3D(index, x, y, z) {
  if (!mapped) {
    // First pass: learn this pixel's column and brightness.
    if (x > 0.01 && x < 0.99 && y > 0.01 && y < 0.99) {
      // Top panel: push the pixel out from the centre to the edge and take
      // that column; full brightness at the edge, easing off toward the
      // middle so the curtains fade as they reach over.
      dx = x - 0.5; dy = y - 0.5
      m = max(abs(dx), abs(dy))
      if (m < 0.001) { dx = 0.5; m = 0.5 }
      sc = 0.5 / m
      colOf[index] = floor(perim(0.5 + dx * sc, 0.5 + dy * sc) * P / 4) % P
      lvlOf[index] = 0.55 + 0.45 * m * 2
    } else {
      colOf[index] = floor(perim(x, y) * P / 4) % P
      // as on the bar: 0.45 at the bottom row to 1 at the top
      lvlOf[index] = 0.45 + 0.55 * clamp(z / 0.9, 0, 1)
    }
    rgb(0, 0, 0)
  } else {
    c = colOf[index]
    m = lvlOf[index]
    rgb(colR[c] * m, colG[c] * m, colB[c] * m)
  }
}

export function render2D(index, x, y) { render3D(index, x, 0, y) }

export function render(index) {
  c = floor(index / pixelCount * P)
  rgb(colR[c], colG[c], colB[c])
}
