/*
  Firefly Meadow 3D -- an ambient night light for the cube

  A few fireflies drift slowly through the cube's volume, each glowing up
  over a couple of seconds, holding, fading out, and resting dark before
  the next glow. They are seen through the glass from every side at their
  true position (like Lava Lamp 3D), dimmer when seen from the far side,
  over a faint deep-green meadow glow along the bottom.

  Made to leave on at night: nothing flashes (a pixel's brightness changes
  by well under half of full scale per second -- checked in simulation),
  fireflies move sub-pixel so they glide rather than hop, and the meadow
  glow is a floor so the cube is never a few lone pixels toggling at the
  bottom of the brightness range. Warm yellow-green by default; the Colour
  slider runs to amber and soft white. A Sleep Minutes timer fades the cube to dark.

  Render is scatter, not gather: each lit firefly splats a small soft
  kernel into a pixel buffer on each of the five faces, at its projected
  position; render reads the buffer and decays it (a faint trail, set by
  Trail). Cost is fireflies x 5 faces x ~16 cells, whatever the pixel
  count. The face grid -- 5 faces x 16x16 cells, each exactly one pixel --
  is learned in the first frame, so frame 1 is black.

  Needs the cube map (pixelmaps/cube-top-last.js or cube.js).
*/

var MAXF = 14

// ---- controls ----
ctlCount = 0.655  // fireflies, 6..14 (0.655 -> 11)
ctlSpeed = 0.4    // how fast they wander
ctlColor = 0.309  // 0 yellow-green .. 0.5 amber .. 1 soft white
ctlTrail = 0.072  // afterglow half-life 0.1s .. 1.2s
export function sliderFireflies(v) { ctlCount = clamp(v, 0, 1) }
export function sliderSpeed(v)     { ctlSpeed = clamp(v, 0, 1) }
export function sliderColour(v)    { ctlColor = clamp(v, 0, 1) }
export function sliderTrail(v)     { ctlTrail = clamp(v, 0, 1) }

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

// ---- Face grid (same block in each grid pattern) ----
// Faces: 0 front (y=0), 1 right (x=1), 2 back (y=1), 3 left (x=0), 4 top.
// Cell coordinates are in pixels: across a face, a*16.5 - 0.75 (pixel
// centres sit at (i + 0.75)/16.5 of the 16.5-pixel x/y span); side rows,
// z*15.75 (rows sit at r/15.75); top rows, y*16.5 - 0.75.
cellPix = array(5 * 256)
frames = 0
mapped = 0

// ---- fireflies ----
fx = array(MAXF); fy = array(MAXF); fz = array(MAXF)     // position, 0..1
fvx = array(MAXF); fvy = array(MAXF); fvz = array(MAXF)  // velocity
tx = array(MAXF); ty = array(MAXF); tz = array(MAXF)     // wander target
tTime = array(MAXF)   // seconds until a new target
fState = array(MAXF)  // 0 dark, 1 glowing up, 2 holding, 3 fading
fTime = array(MAXF)   // seconds left in the state
fLvl = array(MAXF)    // current glow 0..1
fPeak = array(MAXF)   // this glow's peak
fHue = array(MAXF)    // small per-firefly hue offset

// ---- pixel buffer ----
pixVal = array(pixelCount)
pixHue = array(pixelCount)
bg = array(pixelCount)       // meadow glow per pixel

var GLOW_UP = 2.5     // seconds; long enough that brightness never jumps
var FADE = 3.5
var R = 1.4           // kernel radius, in cells
var IR2 = 1 / (R * R)

function newTarget(i) {
  tx[i] = 0.08 + random(0.84)
  ty[i] = 0.08 + random(0.84)
  // mostly low over the meadow, sometimes up into the air
  tz[i] = random(1) < 0.8 ? 0.08 + random(0.5) : 0.5 + random(0.4)
  tTime[i] = 3 + random(6)
}

for (i = 0; i < MAXF; i++) {
  fx[i] = 0.1 + random(0.8); fy[i] = 0.1 + random(0.8); fz[i] = 0.1 + random(0.5)
  fvx[i] = 0; fvy[i] = 0; fvz[i] = 0
  // newTarget(i), inlined: setup code avoids function calls, which stopped
  // patterns with vmerr 7 on 3.48
  tx[i] = 0.08 + random(0.84); ty[i] = 0.08 + random(0.84)
  tz[i] = 0.08 + random(0.5); tTime[i] = random(6)
  // staggered start: some begin mid-glow so the meadow isn't empty
  fState[i] = random(1) < 0.4 ? 2 : 0
  fTime[i] = random(4)
  fPeak[i] = 0.55 + random(0.45)
  fLvl[i] = fState[i] == 2 ? fPeak[i] : 0
  fHue[i] = random(0.04) - 0.02
}

baseHue = 0.2
baseSat = 1
nF = 10

// Splat firefly i onto face f at cell (cu, cv), scaled by att.
function splat(f, cu, cv, lv, hue) {
  r0 = max(0, floor(cv - R) + 1); r1 = min(15, floor(cv + R))
  c0 = max(0, floor(cu - R) + 1); c1 = min(15, floor(cu + R))
  for (r = r0; r <= r1; r++) {
    dv = r - cv
    for (c = c0; c <= c1; c++) {
      du = c - cu
      w = 1 - (du * du + dv * dv) * IR2
      if (w > 0) {
        v = w * w * lv
        q = cellPix[f * 256 + r * 16 + c]
        if (v > pixVal[q]) { pixVal[q] = v; pixHue[q] = hue }
      }
    }
  }
}

export function beforeRender(delta) {
  dt = delta * 0.001
  if (dt > 0.1) dt = 0.1
  frames++
  if (frames >= 2) mapped = 1
  sleepStep(delta * 0.001)   // real time: dt above is capped for the physics

  nF = floor(6 + ctlCount * 8.99)
  sp = 0.3 + ctlSpeed * 1.4
  decay = pow(0.5, dt / (0.1 + ctlTrail * 1.1))

  // colour: yellow-green -> amber -> soft white
  if (ctlColor < 0.5) { baseHue = 0.23 - ctlColor * 0.28; baseSat = 1 }
  else { baseHue = 0.09 + (ctlColor - 0.5) * 0.04; baseSat = 1 - (ctlColor - 0.5) * 1.3 }

  for (i = 0; i < MAXF; i++) {
    // ---- glow cycle ----
    fTime[i] -= dt
    st = fState[i]
    if (i >= nF) {
      // retired by the slider: fade out gently, don't vanish
      if (st == 1 || st == 2) { fState[i] = 3; fTime[i] = FADE }
    } else if (fTime[i] <= 0) {
      if (st == 0)      { fState[i] = 1; fTime[i] = GLOW_UP; fPeak[i] = 0.55 + random(0.45) }
      else if (st == 1) { fState[i] = 2; fTime[i] = 1 + random(2.5) }
      else if (st == 2) { fState[i] = 3; fTime[i] = FADE }
      else              { fState[i] = 0; fTime[i] = 3 + random(7) }
    }
    st = fState[i]
    if (st == 1) { s = 1 - max(fTime[i], 0) / GLOW_UP; fLvl[i] = fPeak[i] * s * s * (3 - 2 * s) }
    else if (st == 2) fLvl[i] = fPeak[i]
    else if (st == 3) { s = max(fTime[i], 0) / FADE; fLvl[i] = fPeak[i] * s * s * (3 - 2 * s) }
    else fLvl[i] = 0
    if (st == 3 && fTime[i] <= 0) { fState[i] = 0; fTime[i] = 3 + random(7); fLvl[i] = 0 }

    // ---- wander: steer toward a target, with drag (a slow glide) ----
    tTime[i] -= dt * sp
    if (tTime[i] <= 0) newTarget(i)
    k = 0.06 * sp * sp
    fvx[i] += ((tx[i] - fx[i]) * k - fvx[i] * 0.6 * sp) * dt
    fvy[i] += ((ty[i] - fy[i]) * k - fvy[i] * 0.6 * sp) * dt
    fvz[i] += ((tz[i] - fz[i]) * k - fvz[i] * 0.6 * sp) * dt
    fx[i] = clamp(fx[i] + fvx[i] * dt, 0.06, 0.94)
    fy[i] = clamp(fy[i] + fvy[i] * dt, 0.06, 0.94)
    fz[i] = clamp(fz[i] + fvz[i] * dt, 0.04, 0.95)

    // ---- splat onto all five faces ----
    if (mapped && fLvl[i] > 0.005) {
      lv = fLvl[i] * sleepMul
      hue = baseHue + fHue[i]
      ax = fx[i] * 16.5 - 0.75
      ay = fy[i] * 16.5 - 0.75
      az = fz[i] * 15.75
      // dimmer seen through more of the tank
      splat(0, ax, az, lv * (1 - fy[i] * 0.55), hue)        // front
      splat(1, ay, az, lv * (1 - (1 - fx[i]) * 0.55), hue)  // right
      splat(2, ax, az, lv * (1 - (1 - fy[i]) * 0.55), hue)  // back
      splat(3, ay, az, lv * (1 - fx[i] * 0.55), hue)        // left
      splat(4, ax, ay, lv * (1 - (1 - fz[i]) * 0.55), hue)  // top
    }
  }
}

export function render3D(index, x, y, z) {
  if (!mapped) {
    if (x > 0.01 && x < 0.99 && y > 0.01 && y < 0.99) {
      f = 4; a = x; r = y * 16.5 - 0.75
      bg[index] = 0
    } else {
      if (y < 0.01) { f = 0; a = x }
      else if (x > 0.99) { f = 1; a = y }
      else if (y > 0.99) { f = 2; a = x }
      else { f = 3; a = y }
      r = z * 15.75
      // meadow: a faint glow in the bottom rows
      g = clamp(1 - z * 3.2, 0, 1)
      bg[index] = g * g * 0.06
    }
    cellPix[f * 256 + clamp(round(r), 0, 15) * 16 + clamp(round(a * 16.5 - 0.75), 0, 15)] = index
    rgb(0, 0, 0)
    return
  }
  v = pixVal[index] * decay
  pixVal[index] = v
  // sleep timer readout on the top panel (nested ifs: sleepCue must only
  // ever run for top-panel pixels, whatever && does)
  if (cueT > 0) {
    if (x > 0.01 && x < 0.99 && y > 0.01 && y < 0.99) {
      if (sleepCue(x, y)) return
    }
  }
  b = bg[index] * sleepMul
  if (v > b) hsv(pixHue[index], baseSat, v)
  else hsv(0.36, 0.9, b)
}

export function render2D(index, x, y) { render3D(index, x, 0, y) }
export function render(index) { render3D(index, index / pixelCount, 0, 0.5) }
