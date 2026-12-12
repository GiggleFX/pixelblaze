/*
  Cube Snowfall 3D

  Snowflakes fall down the four sides of the cube and settle into drifts at
  the bottom. The top panel is a layer of slowly drifting, undulating
  clouds that grow brighter as the snow deepens. Once the
  snow reaches the Depth slider it melts away and the cycle starts again
  (otherwise the cube would sit full and static forever).

  Geometry: written for the 5-sided 16x16 cube maps (pixelmaps/cube*.js),
  z = height, top panel at z = 1. The four sides are unrolled into one
  64-column x 16-row strip that wraps around the cube, so flakes drift
  across corners seamlessly and drifts slump around them too. Each pixel's
  strip position is worked out once on the first frame and then looked up
  (see CLAUDE.md, Performance).

  Sliders:
    Snowfall  how many flakes fall
    Speed     how fast they fall
    Depth     how deep the snow gets before it melts
    Wind      sideways drift (middle = still air); also steers the clouds
    Color     hue of the snow, clouds and night sky
    Tint      how strongly that hue shows (0 = pure white snow)
    Gusts     random gusts of wind (0 = none); more = more often, harder
    Multicolor  switch: the hue cycles around the colour wheel, once every
              CYCLE seconds, starting from Color. Tint still sets how
              strongly it shows -- raise it to see the colours on the snow.

  Gusts: each gust ramps up over ~0.5s, holds 1-2.5s, and dies away over
  ~1.2s, in a random direction around the cube. While it blows it sweeps
  falling flakes sideways and lifts snow off the drifts: each lift takes
  one flake's worth (DEPOSIT) off a column and launches it as an airborne
  flake that rises, is carried downwind and falls back, landing through
  the normal landing rule. Snow is conserved, so the drifts are reshaped,
  not emptied, and everything is back on the ground a couple of seconds
  after the gust. Flakes therefore carry a vertical velocity: snowfall
  starts at terminal speed, blown snow starts rising and falls under
  gravity. Fast flakes are drawn with a half-step streak so they don't
  dot at ~17 fps.

  Performance (measured on Lightcube 2, firmware 3.48, same-session A/B
  with fps timed inside the pattern -- getFPS() readings were stale):
  - Clouds are two octaves of perlin noise on a coarse 9x9 lattice (every
    other pixel), bilinearly filled into the top panel's 16x16 grid. One
    lattice snapshot is taken per second, built a few points per frame,
    and render blends between the last two -- the clouds move so slowly
    that this looks identical. Sampling every frame cost ~4 fps (16 vs
    20); sampling all 256 pixels directly ran at ~10.
  - Colours are converted to rgb once per frame, not with hsv() per pixel
    (~1-1.5 fps).
*/

// ---- sliders ----
ctlSnow  = 0.4
ctlSpeed = 0.4
ctlDepth = 0.6
ctlWind  = 0.5
ctlHue   = 0.58       // icy blue
ctlTint  = 0.15       // a hint of it: reads as white snow with a cool cast
ctlGust  = 0.3
// Clamped because a pattern saved over the API can start its sliders at
// garbage values (seen: 1.96, 5.6e-45); Tint > 1 would drive rgb negative.
export function sliderSnowfall(v) { ctlSnow = clamp(v, 0, 1) }
export function sliderSpeed(v)    { ctlSpeed = clamp(v, 0, 1) }
export function sliderDepth(v)    { ctlDepth = clamp(v, 0, 1) }
export function sliderWind(v)     { ctlWind = clamp(v, 0, 1) }
export function sliderColor(v)    { ctlHue = clamp(v, 0, 1) }
export function sliderTint(v)     { ctlTint = clamp(v, 0, 1) }
export function sliderGusts(v)    { ctlGust = clamp(v, 0, 1) }
// A toggle: compare rather than test truthiness, since a control saved over
// the API can start at a garbage value.
multi = 0
export function toggleMulticolor(on) { multi = on >= 0.5 ? 1 : 0 }
var CYCLE = 30          // seconds per trip around the colour wheel
hueShift = 0            // how far round the wheel the cycle has got, 0..1

// ---- strip geometry ----
var COLS = 64          // 4 sides x 16 around the cube
var ROWS = 16
var CELLS = COLS * ROWS

// Per-pixel lookup, filled on the first pass. Row -1 marks the top panel;
// for those pixels pCol holds the top-grid cell (gx * 16 + gy) instead.
pCol = array(pixelCount)
pRow = array(pixelCount)
frames = 0
mapped = 0

// ---- snow state ----
var MAXF = 250         // room for blown snow on top of snowfall
var BLOWN_RESERVE = 40 // lifting stops this short of MAXF so snowfall goes on
fx = array(MAXF)       // column, float, wraps 0..64
fy = array(MAXF)       // height in rows, float; spawns just above row 15
fv = array(MAXF)       // brightness
fs = array(MAXF)       // speed multiplier
fp = array(MAXF)       // sway phase
fvy = array(MAXF)      // vertical velocity, rows/s, + is up
fBlown = array(MAXF)   // 1 = snow blown off a drift (airborne)
nFlakes = 0
spawnAcc = 0

h = array(COLS)        // snow depth per column, in rows
flakeBuf = array(CELLS)

export var fill = 0        // average depth / target depth, 0..1
export var melting = 0
export var flakeCount = 0
export var gust = 0        // current gust speed, columns/s, signed
export var blownCount = 0  // blown snow currently in the air

var GRAVITY = 9            // rows/s^2 pulling blown snow back down
var GUST_RISE = 0.5        // seconds
var GUST_FALL = 1.2        // seconds
gustOn = 0
gustAge = 0
gustHold = 0
gustPeak = 0
liftAcc = 0

var DEPOSIT = 0.4          // rows of snow one flake adds to its column
var SLOPE = 1.2            // steepest step between neighbours before it slides
var MELT_SECONDS = 6

t = 0
topLevel = 0
cloud = array(256)     // top panel cloud density 0..1, 16x16
var LAT = 9            // lattice points per side, one every 2 pixels
var NLAT = LAT * LAT
var CLOUD_STEP = 1     // seconds between lattice snapshots
var PER_FRAME = 12     // lattice points sampled per frame: next snapshot is
                       // ready in 7 frames, inside 1s even at 10 fps
lattFrom = array(NLAT) // blending from this snapshot...
lattTo = array(NLAT)   // ...to this one
lattNext = array(NLAT) // being built for the interval after
latt = array(NLAT)     // blended result for this frame
nextIdx = 0
cloudU = 0
cloudInit = 0
// Where the next snapshot is sampled; stepped once per snapshot.
sX = 0
sY = 0
sChurn = 0

// Snow (tinted) and night-sky (saturated) colours as rgb, set per frame.
sR = 1; sG = 1; sB = 1
kR = 0; kG = 0; kB = 1

function sampleLatt(dst, idx) {
  var nx = floor(idx / LAT) * 0.32 + sX
  var ny = (idx % LAT) * 0.32 + sY
  dst[idx] = perlin(nx, ny, sChurn, 0)
           + 0.5 * perlin(nx * 2.3, ny * 2.3, sChurn * 1.7, 1)
}

// Clouds drift with the wind slider plus a slow wander of their own, and
// churn in place through the noise's third axis. The wrap at 1000 changes
// the clouds, but the snapshot blend turns that into a 1s morph, not a jump.
function advanceSample(wind) {
  sX += (wind * 0.04 + 0.05) * CLOUD_STEP
  sY += 0.03 * sin(sChurn * 0.6) * CLOUD_STEP
  sChurn += 0.12 * CLOUD_STEP
  if (sX > 1000) sX -= 1000
  if (sX < 0) sX += 1000
  if (sChurn > 1000) sChurn -= 1000
}

// hsv -> rgb into the globals cr, cg, cb (value 1).
function hueSat(hh, ss) {
  hh = (hh - floor(hh)) * 6
  var sector = floor(hh), f = hh - sector
  var p = 1 - ss, q = 1 - f * ss, u = 1 - (1 - f) * ss
  if (sector == 0)      { cr = 1; cg = u; cb = p }
  else if (sector == 1) { cr = q; cg = 1; cb = p }
  else if (sector == 2) { cr = p; cg = 1; cb = u }
  else if (sector == 3) { cr = p; cg = q; cb = 1 }
  else if (sector == 4) { cr = u; cg = p; cb = 1 }
  else                  { cr = 1; cg = p; cb = q }
}

function spawn() {
  if (nFlakes >= MAXF) return
  var i = nFlakes
  fx[i] = random(COLS)
  fy[i] = ROWS + random(0.5)
  fv[i] = 0.45 + random(0.55)
  fs[i] = 0.7 + random(0.6)
  fp[i] = random(PI2)
  fvy[i] = -9999           // clamped to terminal speed on the first move
  fBlown[i] = 0
  nFlakes++
}

// Lift one flake's worth of snow off column c and launch it upward.
function lift(c, env) {
  var i = nFlakes
  h[c] -= DEPOSIT
  fx[i] = c + random(1) - 0.5
  fy[i] = h[c] + 0.2
  fv[i] = 0.6 + random(0.4)
  fs[i] = 0.7 + random(0.6)
  fp[i] = random(PI2)
  fvy[i] = 1.5 + random(4) * env
  fBlown[i] = 1
  nFlakes++
}

function kill(i) {
  nFlakes--
  fx[i] = fx[nFlakes]; fy[i] = fy[nFlakes]; fv[i] = fv[nFlakes]
  fs[i] = fs[nFlakes]; fp[i] = fp[nFlakes]
  fvy[i] = fvy[nFlakes]; fBlown[i] = fBlown[nFlakes]
}

function wrapCol(c) {
  c = c % COLS
  if (c < 0) c += COLS
  return c
}

// Add a flake's brightness to the strip with bilinear weights, so motion is
// smooth between pixels rather than stepping a whole pixel at a time.
function splat(x, y, v) {
  var c0 = floor(x), r0 = floor(y)
  var ax = x - c0, ay = y - r0
  var c1 = wrapCol(c0 + 1)
  c0 = wrapCol(c0)
  if (r0 >= 0 && r0 < ROWS) {
    flakeBuf[c0 * ROWS + r0] += v * (1 - ax) * (1 - ay)
    flakeBuf[c1 * ROWS + r0] += v * ax * (1 - ay)
  }
  var r1 = r0 + 1
  if (r1 >= 0 && r1 < ROWS) {
    flakeBuf[c0 * ROWS + r1] += v * (1 - ax) * ay
    flakeBuf[c1 * ROWS + r1] += v * ax * ay
  }
}

export function beforeRender(delta) {
  dt = min(delta * 0.001, 0.1)   // cap so a stall doesn't teleport flakes
  t += dt
  frames++
  if (frames >= 2) mapped = 1

  var target = 3 + ctlDepth * 11          // 3..14 rows
  var rate = 3 + ctlSnow * 37             // flakes per second
  var fall = 1.5 + ctlSpeed * 6           // rows per second
  var wind = (ctlWind - 0.5) * 6          // columns per second

  // Spawn on accumulated time so the flake count doesn't depend on fps.
  spawnAcc += rate * dt
  while (spawnAcc >= 1) { spawn(); spawnAcc -= 1 }

  for (var k = 0; k < CELLS; k++) flakeBuf[k] = 0

  // Gusts: start at random, then rise / hold / die away.
  var env = 0
  if (gustOn) {
    gustAge += dt
    if (gustAge < GUST_RISE) {
      env = gustAge / GUST_RISE
    } else if (gustAge < GUST_RISE + gustHold) {
      env = 1
    } else {
      env = 1 - (gustAge - GUST_RISE - gustHold) / GUST_FALL
      if (env <= 0) { env = 0; gustOn = 0 }
    }
    env = env * env * (3 - 2 * env)     // smooth the corners
  } else if (ctlGust > 0 && random(1) < (0.04 + 0.26 * ctlGust) * dt) {
    gustOn = 1
    gustAge = 0
    gustHold = 1 + random(1.5)
    gustPeak = (8 + 14 * ctlGust) * (0.6 + random(0.4))
    if (random(1) < 0.5) gustPeak = -gustPeak
  }
  gust = gustPeak * env

  // Lift snow off the drifts while the gust blows.
  liftAcc += env * (30 + 60 * ctlGust) * dt
  while (liftAcc >= 1) {
    liftAcc -= 1
    if (nFlakes >= MAXF - BLOWN_RESERVE) { liftAcc = 0; break }
    var lcol = floor(random(COLS))
    if (h[lcol] >= DEPOSIT + 0.05) lift(lcol, env)
  }

  // Move flakes, land them on the snow surface.
  var nBlown = 0
  var i = 0
  while (i < nFlakes) {
    fp[i] += dt * 1.7
    var term = -fall * fs[i]
    fvy[i] = max(fvy[i] - GRAVITY * dt, term)
    fy[i] += fvy[i] * dt
    var vx = wind + gust + 1.2 * sin(fp[i])
    var stepX = vx * dt
    fx[i] = wrapCol(fx[i] + stepX)
    var lc = wrapCol(floor(fx[i] + 0.5))
    if (fvy[i] < 0 && fy[i] < h[lc] - 0.5) {
      h[lc] = min(h[lc] + DEPOSIT, ROWS)
      kill(i)
      continue
    }
    if (fBlown[i]) nBlown++
    if (abs(stepX) > 0.7) {
      // Streak: split between here and half a step back.
      splat(fx[i], fy[i], fv[i] * 0.6)
      splat(wrapCol(fx[i] - stepX * 0.5), fy[i] - fvy[i] * dt * 0.5, fv[i] * 0.4)
    } else {
      splat(fx[i], fy[i], fv[i])
    }
    i++
  }
  flakeCount = nFlakes
  blownCount = nBlown

  // Let steep steps slump sideways so snow forms drifts, not spikes.
  // Rate-limited by dt so it settles at the same speed at any fps.
  var maxMove = 4 * dt
  for (var a = 0; a < COLS; a++) {
    var n = (a + 1) % COLS
    var d = h[a] - h[n]
    if (abs(d) > SLOPE) {
      var m = min((abs(d) - SLOPE) / 2, maxMove)
      if (d > 0) { h[a] -= m; h[n] += m } else { h[a] += m; h[n] -= m }
    }
  }

  var sum = 0
  for (var b = 0; b < COLS; b++) sum += h[b]
  fill = clamp(sum / COLS / target, 0, 1)

  // Full: melt it all away, then start accumulating again.
  if (!melting && fill >= 1) melting = 1
  if (melting) {
    var melt = target / MELT_SECONDS * dt
    for (var e = 0; e < COLS; e++) h[e] = max(h[e] - melt, 0)
    if (sum / COLS < 0.2) melting = 0
  }

  // Clouds: blend between two snapshots while building the next one.
  if (!cloudInit) {
    for (var j = 0; j < NLAT; j++) sampleLatt(lattFrom, j)
    advanceSample(wind)
    for (var j = 0; j < NLAT; j++) sampleLatt(lattTo, j)
    advanceSample(wind)
    nextIdx = 0
    cloudInit = 1
  }
  for (var j = 0; j < PER_FRAME && nextIdx < NLAT; j++) {
    sampleLatt(lattNext, nextIdx)
    nextIdx++
  }
  cloudU += dt / CLOUD_STEP
  if (cloudU >= 1) {
    if (nextIdx >= NLAT) {
      // Rotate: to -> from, next -> to, recycle the old from as next.
      var old = lattFrom
      lattFrom = lattTo
      lattTo = lattNext
      lattNext = old
      advanceSample(wind + gust * 0.3)   // gusts nudge the clouds too
      nextIdx = 0
      cloudU = min(cloudU - 1, 1)
    } else {
      cloudU = 1   // next snapshot not ready (very low fps): hold
    }
  }
  for (var j = 0; j < NLAT; j++) {
    latt[j] = lattFrom[j] + (lattTo[j] - lattFrom[j]) * cloudU
  }
  for (var q = 0; q < 256; q++) {
    var gx = floor(q / 16), gy = q % 16
    var ia = floor(gx / 2), ib = floor(gy / 2)
    var fa = (gx % 2) * 0.5, fb = (gy % 2) * 0.5
    var p0 = ia * LAT + ib
    var n = (latt[p0] * (1 - fb) + latt[p0 + 1] * fb) * (1 - fa)
          + (latt[p0 + LAT] * (1 - fb) + latt[p0 + LAT + 1] * fb) * fa
    var cv = clamp((n + 0.25) / 0.9, 0, 1)
    cloud[q] = cv * cv * (3 - 2 * cv)    // smoothstep: soft edges, clear gaps
  }

  // Cloud brightness tracks fill: dim at the start, brighter as snow piles up.
  topLevel = 0.08 + 0.32 * fill

  // Multicolor: advance round the wheel by dt, so the speed doesn't
  // depend on frame rate. Turning it off returns to the Color hue.
  if (multi) {
    hueShift += dt / CYCLE
    if (hueShift >= 1) hueShift -= 1
  } else {
    hueShift = 0
  }
  var hue = ctlHue + hueShift
  hueSat(hue, ctlTint); sR = cr; sG = cg; sB = cb
  hueSat(hue, 1);       kR = cr; kG = cg; kB = cb
}

// Snow and clouds take ctlHue at ctlTint saturation; the dim night sky
// behind them is the same hue fully saturated. v and bg are brightnesses.
function shade(v, bg) {
  rgb(v * sR + bg * kR, v * sG + bg * kG, v * sB + bg * kB)
}

function drawCell(col, row) {
  if (row < 0) {
    // Top panel: clouds over a dark sky.
    var c = cloud[col]
    shade(topLevel * (0.15 + 0.85 * c), topLevel * 0.25 * (1 - c))
    return
  }
  var snow = clamp(h[col] - row, 0, 1) * 0.75
  var flake = clamp(flakeBuf[col * ROWS + row], 0, 1)
  var v = max(snow, flake)
  // Night sky shows only where there's no snow or flake.
  shade(v, 0.035 * (1 - v))
}

export function render3D(index, x, y, z) {
  if (!mapped) {
    if (z > 0.99) {
      pCol[index] = clamp(round(x * 16.5 - 0.75), 0, 15) * 16
                  + clamp(round(y * 16.5 - 0.75), 0, 15)
      pRow[index] = -1
    } else {
      // Undo the map's per-axis normalisation: sides sit at -0.75 and 15.75
      // in x/y, pixels at 0..15; z runs 0..15 with the top panel at 15.75.
      pRow[index] = clamp(round(z * 15.75), 0, 15)
      var gx = clamp(round(x * 16.5 - 0.75), 0, 15)
      var gy = clamp(round(y * 16.5 - 0.75), 0, 15)
      // Walk the four sides in order so columns are continuous at corners.
      if (y < 0.01)      pCol[index] = gx
      else if (x > 0.99) pCol[index] = 16 + gy
      else if (y > 0.99) pCol[index] = 32 + 15 - gx
      else               pCol[index] = 48 + 15 - gy
    }
  }
  drawCell(pCol[index], pRow[index])
}

// Fallbacks for other devices: lay the strip flat.
export function render2D(index, x, y) {
  drawCell(clamp(round(x * 63), 0, 63), clamp(round((1 - y) * 15), 0, 15))
}
export function render(index) {
  drawCell(index % COLS, floor(index / COLS) % ROWS)
}
