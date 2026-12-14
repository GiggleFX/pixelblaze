/*
  Underwater Caustics 3D -- an ambient night light for the cube

  Lying on the sea floor looking up. The top panel is the surface: a net of
  rippling caustic light, the bright lines sunlight makes through waves. The
  sides are the water around you: a depth gradient from soft teal near the
  surface to deep blue at the bottom, dappled with the same caustic light
  near the top (fading with depth), and crossed by a few slow light shafts
  that sway around the cube and fade downward.

  Made to leave on at night: the water itself is the floor glow, so the
  cube is never mostly black, and every change is slow -- the caustics
  drift rather than shimmer, and the shafts sway over tens of seconds (a
  pixel's brightness changes by under half of full scale per second,
  checked in simulation). Colour runs teal -> sea green -> a warmer
  lagoon. A Sleep Minutes timer fades the cube to dark.

  How: caustics are ridged noise, (1 - 1.5|n|)^4 -- thin bright lines where
  the noise crosses zero. The top panel samples perlin once per pixel
  (256 calls). The sides avoid per-pixel noise (CLAUDE.md: Plasma's trick):
  one 64-entry strip indexed by column and one indexed by column + row,
  summed, so the dapple runs diagonal rather than in plaid columns. Both
  strips sample noise around a circle, so they wrap seamlessly around the
  cube. Shafts are a 64-entry column field. Per-pixel constants are learned
  in the first frame (frame 1 is black).

  Needs the cube map (pixelmaps/cube-top-last.js or cube.js).
*/

// ---- controls ----
ctlSpeed  = 0.814  // how fast the water moves
ctlScale  = 0.730  // ripple size: 0 broad swells .. 1 fine ripples
ctlShafts = 0.489  // light shaft strength
ctlColor  = 0      // 0 teal .. 0.5 sea green .. 1 warm lagoon
export function sliderSpeed(v)       { ctlSpeed  = clamp(v, 0, 1) }
export function sliderRippleScale(v) { ctlScale  = clamp(v, 0, 1) }
export function sliderShafts(v)      { ctlShafts = clamp(v, 0, 1) }
export function sliderColour(v)      { ctlColor  = clamp(v, 0, 1) }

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

var P = 64   // columns around the four sides

// light levels over the water: caustic lines on top and on the sides, and
// the shafts' peak (at Shafts 1)
var LT_TOP = 1
var RIDGE_K = 3.5
var LT_SIDE = 0.85
var LT_SHAFT = 1

// ---- per-pixel tables ----
pTop = array(pixelCount)   // 1 on the top panel
pA = array(pixelCount)     // top: cell x; sides: column 0..63
pB = array(pixelCount)     // top: cell y; sides: row 0..15
pZ = array(pixelCount)     // sides: height 0..1
frames = 0
mapped = 0

// ---- per-frame fields ----
stripA = array(P)   // noise by column
stripB = array(P)   // noise by (column + row)
shaft = array(P)    // light shafts by column
cosT = array(P); sinT = array(P)   // the band's columns around a circle
for (c = 0; c < P; c++) { cosT[c] = cos(c / P * PI2); sinT[c] = sin(c / P * PI2) }

t = 0
// three shafts: home column, sway amount and rate, width, phase
shC = array(3); shA = array(3); shR = array(3); shW = array(3); shP = array(3); shPos = array(3); shQ = array(3)
for (j = 0; j < 3; j++) {
  shC[j] = j * P / 3 + random(8)
  shA[j] = 3 + random(4)
  shR[j] = 1 / (30 + random(30))   // one sway per 30..60 s
  shW[j] = 3 + random(3)
  shP[j] = random(1)   // sway phase, turns
  shQ[j] = random(1)   // strength phase, turns
}

// palette: surface water, deep water, light
wtR = 0; wtG = 0; wtB = 0; wbR = 0; wbG = 0; wbB = 0; lR = 0; lG = 0; lB = 0
function mix3(a, b, c, s) { return s < 0.5 ? a + (b - a) * s * 2 : b + (c - b) * (s - 0.5) * 2 }

// (1 - |n| * 1.5)^4, clamped: a bright line where n crosses zero. Fourth
// power, not eighth: thinner lines are steeper, and the eighth power swept
// lines across pixels at up to 1.4 brightness/s in simulation.
function ridge(n) {
  r = 1 - abs(n) * RIDGE_K
  if (r <= 0) return 0
  return r * r * r
}

export function beforeRender(delta) {
  dt = delta * 0.001
  if (dt > 0.1) dt = 0.1
  frames++
  if (frames >= 2) mapped = 1
  sleepStep(delta * 0.001)   // real time: dt above is capped for the physics

  // perlin repeats every 256, so wrapping there is seamless
  t += dt * (0.007 + ctlSpeed * 0.032) * (1 - 0.45 * ctlScale)   // finer ripples, slower clock: same pace across a pixel
  if (t >= 256) t -= 256

  s = ctlColor
  wtR = mix3(0.0, 0.004, 0.014, s);  wtG = mix3(0.026, 0.03, 0.026, s); wtB = mix3(0.04, 0.02, 0.018, s)
  wbR = mix3(0.0, 0.0, 0.003, s);    wbG = mix3(0.005, 0.008, 0.01, s);  wbB = mix3(0.022, 0.01, 0.012, s)
  lR  = mix3(0.50, 0.55, 0.95, s); lG  = mix3(0.90, 0.95, 0.88, s); lB  = mix3(0.85, 0.55, 0.55, s)

  // side strips: noise around a circle, so they wrap with the band
  rad = 1.2 + ctlScale * 2.4
  for (c = 0; c < P; c++) {
    stripA[c] = perlin(cosT[c] * rad, sinT[c] * rad, t, 0)
    stripB[c] = perlin(cosT[c] * rad * 1.3 + 7.1, sinT[c] * rad * 1.3, t * 1.2, 0)
  }

  // light shafts: soft bumps that sway about their home columns
  for (c = 0; c < P; c++) shaft[c] = 0
  for (j = 0; j < 3; j++) {
    // phases kept per shaft and wrapped at whole turns, so they never jump
    shP[j] += dt * shR[j]
    if (shP[j] >= 1) shP[j] -= 1
    shQ[j] += dt * shR[j] * 0.7
    if (shQ[j] >= 1) shQ[j] -= 1
    shPos[j] = shC[j] + shA[j] * (wave(shP[j]) - 0.5) * 2
    str = ctlShafts * (0.7 + 0.3 * wave(shQ[j]))
    w = shW[j]
    lo = floor(shPos[j] - w); hi = floor(shPos[j] + w) + 1
    for (k = lo; k <= hi; k++) {
      d = (k - shPos[j]) / w
      b = 1 - d * d
      if (b > 0) {
        c = k
        if (c < 0) c += P
        if (c >= P) c -= P
        shaft[c] += b * b * str
      }
    }
  }
}

export function render3D(index, x, y, z) {
  if (!mapped) {
    if (x > 0.01 && x < 0.99 && y > 0.01 && y < 0.99) {
      pTop[index] = 1
      pA[index] = x * 16.5 - 0.75
      pB[index] = y * 16.5 - 0.75
    } else {
      pTop[index] = 0
      if (y < 0.01) pe = x
      else if (x > 0.99) pe = 1 + y
      else if (y > 0.99) pe = 3 - x
      else pe = 4 - y
      pA[index] = floor(pe * P / 4) % P
      pB[index] = clamp(round(z * 15.75), 0, 15)
      pZ[index] = clamp(z / 0.952, 0, 1)
    }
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
  if (pTop[index]) {
    sc = 0.16 + ctlScale * 0.3
    c8 = ridge(perlin(pA[index] * sc, pB[index] * sc, t, 0))
    lt = c8 * LT_TOP
    r = wtR * 1.3 + lR * lt
    g = wtG * 1.3 + lG * lt
    b = wtB * 1.3 + lB * lt
  } else {
    c = pA[index]
    zz = pZ[index]
    k = c + pB[index]
    if (k >= P) k -= P
    c8 = ridge(stripA[c] + stripB[k] * 0.7)
    z4 = zz * zz; z4 = z4 * z4
    lt = c8 * z4 * LT_SIDE + shaft[c] * (0.3 + 0.7 * zz) * LT_SHAFT
    d = zz * zz
    r = wbR + (wtR - wbR) * d + lR * lt
    g = wbG + (wtG - wbG) * d + lG * lt
    b = wbB + (wtB - wbB) * d + lB * lt
  }
  m = sleepMul
  rgb(min(r, 1) * m, min(g, 1) * m, min(b, 1) * m)
}

export function render2D(index, x, y) { render3D(index, x, 0, y) }
export function render(index) { render3D(index, index / pixelCount, 0, 0.5) }
