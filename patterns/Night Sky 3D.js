/*
  Night Sky 3D -- an ambient night light for the cube

  A star field spread evenly over every face of the cube, slowly wheeling:
  the stars on the sides drift around the cube, and those on the top
  panel turn about its centre the same way round, so the whole sky turns
  together. One turn takes 3 to 30 minutes (Speed). A soft moon with a
  faint glow travels around the sides at a third of the stars' pace,
  slowly rising and sinking, so stars pass behind it. A faint navy sky
  glow, lighter toward the bottom, keeps the cube from being only
  pinpoints.

  Made to leave on at night: stars scintillate by only +-15% over several
  seconds (no twinkle flashes) and move sub-pixel (each is splatted
  bilinearly over the four cells around its exact position), so they
  glide instead of hopping from pixel to pixel. A Sleep Minutes timer
  fades the cube to dark.

  How: stars have fixed places on the cube's surface -- a 64x16 band round
  the sides, and a disc over the top panel -- from an even low-discrepancy
  sequence. (An earlier version put them on a sphere seen in perspective
  from the floor, which crowded them onto the sides.) Each frame they are
  added into an RGB buffer at their rotated positions; render reads and
  clears it. The face grid (5 faces x 16x16 cells, each exactly one pixel)
  and each pixel's sky glow are learned in the first frame, so frame 1 is
  black.

  Needs the cube map (pixelmaps/cube-top-last.js or cube.js).
*/

var EZ = -0.06   // sky glow's eye height: just below the floor, so the horizon is lighter

// ---- controls ----
ctlSpeed = 1      // one turn of the sky every 30 .. 3 minutes
ctlStars = 0.625  // how many stars: 35%..100% of 154
ctlMoon  = 0      // moon brightness; 0 = no moon (the default)
ctlGlow  = 0.771  // sky glow
export function sliderSpeed(v)   { ctlSpeed = clamp(v, 0, 1) }
export function sliderStars(v)   { ctlStars = clamp(v, 0, 1) }
export function sliderMoon(v)    { ctlMoon  = clamp(v, 0, 1) }
export function sliderSkyGlow(v) { ctlGlow  = clamp(v, 0, 1) }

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

// ---- buffers ----
bufR = array(pixelCount); bufG = array(pixelCount); bufB = array(pixelCount)
skyLvl = array(pixelCount)   // per-pixel sky glow shape, 0..1

// ---- stars ----
// Stars live on the cube's own surface, evenly spread, rather than on a
// sphere seen in perspective (which piled them up on the sides and left
// the top bare). Side stars sit on the 64x16 band around the four sides
// and drift around it; top stars sit in a disc over the top panel and turn
// about its centre at the same rate, so the whole sky wheels together. The
// positions come from the R2 low-discrepancy sequence plus a little
// jitter: even, never clumped or gridded, and any count from the Stars
// slider is just as even, because it takes the first n.
var MAXSIDE = 110
var MAXTOP = 44
var TOPR = 11.4            // disc radius in cells: covers the panel's corners
sP = array(MAXSIDE); sRw = array(MAXSIDE)        // side: band column 0..64, row
tRad = array(MAXTOP); tAng = array(MAXTOP)       // top: radius (cells), angle (turns)
var NS = MAXSIDE + MAXTOP
sB = array(NS)    // brightness
sR = array(NS); sG = array(NS); sBl = array(NS)  // tint
sPh = array(NS); sRate = array(NS)               // scintillation

var G1 = 0.7548776662, G2 = 0.5698402910         // R2 sequence steps
u = 0.31; v = 0.67
for (i = 0; i < MAXSIDE; i++) {
  u += G1; if (u >= 1) u -= 1
  v += G2; if (v >= 1) v -= 1
  sP[i] = u * 64 + random(0.6) - 0.3
  if (sP[i] < 0) sP[i] += 64
  sRw[i] = 0.6 + v * 14.4 + random(0.5) - 0.25
}
u = 0.12; v = 0.45
for (i = 0; i < MAXTOP; i++) {
  u += G1; if (u >= 1) u -= 1
  v += G2; if (v >= 1) v -= 1
  tRad[i] = sqrt(u) * TOPR          // sqrt: even over the disc's area
  tAng[i] = v
}
for (i = 0; i < NS; i++) {
  q = random(1)
  sB[i] = 0.15 + 0.85 * q * q * q       // many faint, a few bright
  q = random(1)
  if (q < 0.6)       { sR[i] = 1;    sG[i] = 1;    sBl[i] = 1 }      // white
  else if (q < 0.85) { sR[i] = 1;    sG[i] = 0.82; sBl[i] = 0.6 }    // warm
  else               { sR[i] = 0.72; sG[i] = 0.84; sBl[i] = 1 }      // blue-white
  sPh[i] = random(1)
  sRate[i] = 1 / (3 + random(3))
}

rot = 0       // sky rotation, turns
moonP = 20    // moon's band column
moonT = 0     // its slow rise and fall, turns
nSide = 60; nTop = 24

// Add colour at band column p (0..64, wrapping round the four sides) and
// side row r, or at top cell (c, r).
function addSide(p, r, w, cr, cg, cb) {
  if (r < 0 || r > 15 || w <= 0) return
  if (p >= 64) p -= 64
  if (p < 0) p += 64
  f = floor(p / 16); c = p - f * 16
  if (f >= 2) c = 15 - c            // back and left run the other way
  q = cellPix[f * 256 + r * 16 + c]
  bufR[q] += cr * w; bufG[q] += cg * w; bufB[q] += cb * w
}
function addTop(c, r, w, cr, cg, cb) {
  if (c < 0 || c > 15 || r < 0 || r > 15 || w <= 0) return
  q = cellPix[4 * 256 + r * 16 + c]
  bufR[q] += cr * w; bufG[q] += cg * w; bufB[q] += cb * w
}
// Bilinear splats, so stars glide instead of hopping pixel to pixel.
function splatSide(pu, pv, cr, cg, cb) {
  c0 = floor(pu); r0 = floor(pv); fu = pu - c0; fv = pv - r0
  addSide(c0,     r0,     (1 - fu) * (1 - fv), cr, cg, cb)
  addSide(c0 + 1, r0,     fu * (1 - fv),       cr, cg, cb)
  addSide(c0,     r0 + 1, (1 - fu) * fv,       cr, cg, cb)
  addSide(c0 + 1, r0 + 1, fu * fv,             cr, cg, cb)
}
function splatTop(pu, pv, cr, cg, cb) {
  c0 = floor(pu); r0 = floor(pv); fu = pu - c0; fv = pv - r0
  addTop(c0,     r0,     (1 - fu) * (1 - fv), cr, cg, cb)
  addTop(c0 + 1, r0,     fu * (1 - fv),       cr, cg, cb)
  addTop(c0,     r0 + 1, (1 - fu) * fv,       cr, cg, cb)
  addTop(c0 + 1, r0 + 1, fu * fv,             cr, cg, cb)
}

export function beforeRender(delta) {
  dt = delta * 0.001
  if (dt > 0.1) dt = 0.1
  frames++
  if (frames >= 2) mapped = 1
  sleepStep(delta * 0.001)   // real time: dt above is capped for the physics

  period = 1800 - ctlSpeed * 1620          // seconds per turn
  rot += dt / period
  if (rot >= 1) rot -= 1
  nSide = floor(MAXSIDE * (0.35 + 0.65 * ctlStars))
  nTop = floor(MAXTOP * (0.35 + 0.65 * ctlStars))
  if (!mapped) return

  for (i = 0; i < NS; i++) {
    sPh[i] += dt * sRate[i]
    if (sPh[i] >= 1) sPh[i] -= 1
  }
  // side stars drift round the band: one lap per turn of the sky
  sh = rot * 64
  for (i = 0; i < nSide; i++) {
    b = sB[i] * (0.85 + 0.3 * wave(sPh[i])) * sleepMul
    pu = sP[i] + sh
    if (pu >= 64) pu -= 64
    splatSide(pu, sRw[i], sR[i] * b, sG[i] * b, sBl[i] * b)
  }
  // top stars turn about the panel's centre, the same way round
  for (i = 0; i < nTop; i++) {
    k = MAXSIDE + i
    b = sB[k] * (0.85 + 0.3 * wave(sPh[k])) * sleepMul
    a = (tAng[i] + rot) * PI2
    pu = 7.5 + tRad[i] * cos(a); pv = 7.5 + tRad[i] * sin(a)
    if (pu > -1 && pu < 16 && pv > -1 && pv < 16) splatTop(pu, pv, sR[k] * b, sG[k] * b, sBl[k] * b)
  }

  // ---- moon: a soft disc with a glow, travelling round the sides ----
  // It goes round at a third of the stars' pace (so stars pass behind
  // it), slowly rising and sinking between rows 8 and 12.
  moonP += dt / period * 64 * 0.33
  if (moonP >= 64) moonP -= 64
  moonT += dt / (period * 0.5)
  if (moonT >= 1) moonT -= 1
  mb = ctlMoon * sleepMul
  if (mb > 0.01) {
    mv = 10 + 2 * sin(moonT * PI2)
    for (r = floor(mv) - 4; r <= floor(mv) + 5; r++) {
      for (k = floor(moonP) - 4; k <= floor(moonP) + 5; k++) {
        d2 = (k - moonP) * (k - moonP) + (r - mv) * (r - mv)
        // a disc ~3 cells across with a soft rim, then a 4.5-cell glow
        w = 0
        if (d2 < 1.2) w = 0.85
        else if (d2 < 3.2) { e = (3.2 - d2) / 2; w = 0.85 * e * e }
        g = 1 - d2 / 20
        if (g > 0) w += g * g * 0.07
        if (w > 0) addSide(k, r, w * mb, 1, 0.9, 0.72)
      }
    }
  }
}

export function render3D(index, x, y, z) {
  if (!mapped) {
    if (x > 0.01 && x < 0.99 && y > 0.01 && y < 0.99) {
      f = 4; a = x; r = y * 16.5 - 0.75; dz = 1 - EZ
    } else {
      if (y < 0.01) { f = 0; a = x }
      else if (x > 0.99) { f = 1; a = y }
      else if (y > 0.99) { f = 2; a = x }
      else { f = 3; a = y }
      r = z * 15.75; dz = z - EZ
    }
    cellPix[f * 256 + clamp(round(r), 0, 15) * 16 + clamp(round(a * 16.5 - 0.75), 0, 15)] = index
    // sky glow: lighter toward the horizon (low sine of elevation)
    se = dz / sqrt((x - 0.5) * (x - 0.5) + (y - 0.5) * (y - 0.5) + dz * dz)
    k = 1 - se
    skyLvl[index] = 0.3 + 0.7 * k * k
    rgb(0, 0, 0)
    return
  }
  g = skyLvl[index] * ctlGlow * 0.045 * sleepMul
  r = bufR[index] + g * 0.25
  gg = bufG[index] + g * 0.4
  b = bufB[index] + g
  bufR[index] = 0; bufG[index] = 0; bufB[index] = 0
  // sleep timer readout on the top panel (nested ifs: sleepCue must only
  // ever run for top-panel pixels, whatever && does)
  if (cueT > 0) {
    if (x > 0.01 && x < 0.99 && y > 0.01 && y < 0.99) {
      if (sleepCue(x, y)) return
    }
  }
  rgb(min(r, 1), min(gg, 1), min(b, 1))
}

export function render2D(index, x, y) { render3D(index, x, 0, y) }
export function render(index) { render3D(index, index / pixelCount, 0, 0.5) }
