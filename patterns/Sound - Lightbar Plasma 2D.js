/*
  Sound - Lightbar Plasma 2D

  For the DJ Booth Lightbar (pixelmaps/halfcuboid-bar.js): a slow perlin colour
  field drifting along the 160x16 banner, with its drift speed, palette and
  brightness driven by the music.

  The interesting problem here is cost. A true 2D noise field means a perlin call
  per pixel, and 2560 of those a frame is far beyond what this controller can do
  at 10-20 fps. Sampling a coarse grid and interpolating is the usual answer, but
  bilinear interpolation is still ~10 operations on every pixel.

  Instead the field is built from two 1D noise strips:

    colF[col]          -- noise along the bar
    diagF[col + row]   -- noise along the DIAGONAL

  and a pixel is just their sum. Two array reads and an add. The diagonal term is
  what stops this being a separable field: a purely per-column plus per-row
  construction reads as plaid, whereas indexing the second strip by col+row tilts
  its bands across the bar and the two interfere into something that genuinely
  looks like plasma. Total cost is 336 perlin calls a frame in beforeRender
  instead of 2560, and render stays a lookup.

  perlin(x, y, z, seed) measured -0.82..0.83 with mean ~0 on this controller, so
  the two strips sum to roughly -1.7..1.7 and are mapped from there.

  Audio drives three things: sustained loudness sets the drift speed and overall
  brightness, the spectral centroid slides the base hue, and each kick gives the
  field a brightness lift that decays away.

  Works against either variant of the map: render3D uses x and z, and render2D
  reconstructs z from the flattened 160x16 plane.
*/

// ---- UI controls ----
// Pixelblaze builds sliders from exported `slider*` FUNCTIONS, not vars.
var sensitivityCtrl = 0.5   // beat detector threshold
export function sliderSensitivity(v) { sensitivityCtrl = clamp(v, 0, 1) }

var scaleCtrl = 0.5         // how tight the noise structure is
export function sliderScale(v) { scaleCtrl = clamp(v, 0, 1) }

var driftCtrl = 0.45        // base drift speed
export function sliderDrift(v) { driftCtrl = clamp(v, 0, 1) }

var spreadCtrl = 0.5        // how far hue ranges across the field
export function sliderHueSpread(v) { spreadCtrl = clamp(v, 0, 1) }

// ---- Sensor board inputs ----
export var light         = -1
export var frequencyData = array(32)
export var energyAverage = 0

// ---- Diagnostics ----
export var detectedBpm = 120
export var bassSpike   = 0
export var beatCount   = 0
export var energyNorm  = 0
export var centroid    = 0.5

// ---- Beat detection state ----
bassAvg      = 0
bassPeak     = 0
lastBassBeat = -10
elapsed      = 0
beatPhase    = 0
totAvg       = 0
totPeak      = 0

// ---- Geometry ----
barW = 160
barH = 16
gridSize = barW * barH
diagN = barW + barH        // col + row spans 0 .. 174

colF  = array(barW)
diagF = array(diagN)
colOf = array(gridSize)
rowOf = array(gridSize)

driftA = 0
driftB = 0
hueBase = 0
beatLift = 0
frames = 0
mapped = 0

export function beforeRender(delta) {
  dt = delta * 0.001
  if (dt > 0.05) dt = 0.05
  elapsed += dt

  frames++
  if (frames >= 2) mapped = 1

  dw = delta / 2000

  // ---- Loudness and spectral centroid ----
  totalNow = 0
  wsum = 0
  for (i = 0; i < 32; i++) {
    e = frequencyData[i]
    totalNow += e
    wsum += e * i
  }
  cNow = totalNow > 0.00002 ? (wsum / totalNow) / 31 : 0.5
  centroid = centroid * 0.96 + cNow * 0.04
  totalNow /= 32

  totAvg = totAvg * (1 - dw) + totalNow * dw
  totPeak = totPeak * 0.997
  if (totalNow > totPeak) totPeak = totalNow
  energyNorm = min(totalNow / max(totPeak, 0.00005), 1)

  // ---- Bass beat detection (from Sound - Fast Pulse 3D) ----
  bassNow = 0
  for (i = 0; i < 4; i++) bassNow += frequencyData[i]
  bassNow *= 0.25

  bassAvg = bassAvg * (1 - dw) + bassNow * dw
  bassPeak = bassPeak * 0.997
  if (bassNow > bassPeak) bassPeak = bassNow

  bassDyn = max(max(bassPeak - bassAvg, bassPeak * 0.2), 0.00005)
  bassSpike = max(0, bassNow - bassAvg) / bassDyn

  threshold = 0.75 - sensitivityCtrl * 0.6
  onset = 0
  if (bassSpike > threshold && elapsed - lastBassBeat > 60 / 220) {
    onset = 1
    if (lastBassBeat > 0) {
      interval = elapsed - lastBassBeat
      if (interval > 0.27 && interval < 1.5) {
        newBpm = 60 / interval
        ratio = newBpm / detectedBpm
        if      (ratio > 1.6 && ratio < 2.5)  newBpm = newBpm * 0.5
        else if (ratio > 0.4 && ratio < 0.62) newBpm = newBpm * 2
        if (abs(newBpm - detectedBpm) / detectedBpm < 0.25) {
          detectedBpm = detectedBpm * 0.8 + newBpm * 0.2
        }
      }
    }
    lastBassBeat = elapsed
  }

  beatPhase += dt * detectedBpm / 60
  if (onset) { beatPhase = 0; beatCount++; beatLift = 1 }
  else if (beatPhase >= 1) { beatPhase -= 1; beatCount++; beatLift = 1 }

  // Beat lift decays over roughly half a beat.
  beatLift -= dt / (60 / detectedBpm * 0.5)
  if (beatLift < 0) beatLift = 0

  // ---- Advance the two noise strips ----
  // Louder music drifts faster. The two run at different rates so their
  // interference keeps evolving rather than sliding as one rigid picture.
  spd = (0.15 + driftCtrl * 0.85) * (0.4 + energyNorm * 1.6)
  driftA += dt * spd * 0.6
  driftB += dt * spd * 0.37
  if (driftA >= 256) driftA -= 256
  if (driftB >= 256) driftB -= 256

  sc = 0.012 + scaleCtrl * 0.045
  for (c = 0; c < barW; c++) colF[c] = perlin(c * sc, 0, driftA, 0)
  for (d = 0; d < diagN; d++) diagF[d] = perlin(0, d * sc * 1.35, driftB, 0)

  // Base hue slides with the spectral centroid: bassy music sits red, bright
  // music slides toward blue.
  hueBase = hueBase * 0.97 + (centroid * 0.6) * 0.03
}

export function render3D(index, x, y, z) {
  if (!mapped) {
    // First pass: learn this pixel's cell. Rounding to the nearest of the known
    // positions rather than binning -- the mapper places pixels at exactly
    // col/159 and (15-row)/15, and floor(x * 160) would drop the last column
    // into a 161st bin at x = 1.
    colOf[index] = round(x * (barW - 1))
    rowOf[index] = round((1 - z) * (barH - 1))
    hsv(0, 0, 0)
  } else {
    c = colOf[index]
    n = colF[c] + diagF[c + rowOf[index]]     // about -1.7 .. 1.7

    h = hueBase + n * (0.08 + spreadCtrl * 0.35)
    h = h - floor(h)

    v = 0.5 + n * 0.32                        // arithmetic only, no wave() call
    if (v < 0) v = 0
    else if (v > 1) v = 1
    v = v * (0.35 + energyNorm * 0.5 + beatLift * 0.3)

    hsv(h, 1, v)
  }
}

export function render2D(index, x, y) {
  // On the flattened map y is height across the unrolled banner.
  render3D(index, x, 0, y)
}

export function render(index) {
  // No map: fall back to the column strip alone over the raw index.
  c = floor(index / pixelCount * barW)
  n = colF[c]
  h = hueBase + n * 0.3
  hsv(h - floor(h), 1, 0.5 + n * 0.4)
}
