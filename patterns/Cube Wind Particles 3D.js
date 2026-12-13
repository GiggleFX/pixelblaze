/*
  Cube Wind Particles 3D -- the Lightbar's wind particles, blowing round the cube

  A non-sound version of "Sound - Lightbar Wind Particles 2D" for the cube
  (that pattern stays as it is for the Lightbar). Same look and the same
  physics: coloured particles blown like leaves in a gusty, reversing wind,
  chasing the wind velocity with drag (so they coast and bank rather than
  snap), weaving through a perlin flow field, leaving tails that fade over
  a fixed number of seconds. Particles are splatted bilinearly, and the tail
  buffer is decayed lazily in render -- see the original's header for why
  each of those matters.

  THE GRID. The bar is a 160x16 grid whose x wraps; here it is a 64x24 grid:
    - rows 0..15 are the four sides, 64 columns around (16 per side), so the
      wind blows round and round the cube;
    - rows 16..23 are the top panel's concentric square rings, from the edge
      (16) to the centre (23). Each top pixel takes the cells of its ring
      whose column (its direction from the centre, projected out to the
      edge) falls on it. Inner rings have fewer pixels than 64, so several
      cells share one pixel.
  A particle that drifts up past the sides' top row moves onto the lid and
  circles it, and nearer the centre a lap is fewer pixels: wind round the
  sides turns into a swirl on top. A slow updraft cycle sends leaves up onto
  the lid and lets them fall back.

  SOUND, REPLACED:
    - Kicks -> GUSTS on a random timer (the Gusts slider). A gust briefly
      strengthens the wind, jumps the noise field so the flow re-shuffles,
      and throws a cluster of leaves of one colour into the air -- the role
      the bar's red bass bursts played.
    - Loudness (wind strength) -> a slow swell.
    - Spectrum colours -> a rainbow spread (red through violet, as the FFT
      bins mapped), and the per-bin flare -> a per-particle shimmer.
    - The beat glitch effects are gone; they only meant something on a beat.

  Fits the cube's map (pixelmaps/cube-top-last.js or cube.js); the grid
  assumes 16x16 faces.
*/

// ---- UI controls ----
// defaults are the slider positions chosen on the Lightcube, 2026-12-12
var particlesCtrl = 0.712   // how many particles to hold in the air
export function sliderParticles(v) { particlesCtrl = clamp(v, 0, 1) }

var tailCtrl = 0.764        // tail half-life, 0.05s .. 1.2s
export function sliderTail(v) { tailCtrl = clamp(v, 0, 1) }

var windCtrl = 0.223        // gust strength
export function sliderWind(v) { windCtrl = clamp(v, 0, 1) }

var turbCtrl = 0.797        // how much the flow field deflects particles
export function sliderTurbulence(v) { turbCtrl = clamp(v, 0, 1) }

var gustsCtrl = 0.618       // how often gusts come (every ~6s .. ~1.2s)
export function sliderGusts(v) { gustsCtrl = clamp(v, 0, 1) }

// ---- Geometry ----
var gridW = 64              // columns around the four sides
var sideH = 16              // side rows
var gridH = 24              // plus 8 top-panel rings
gridSize = gridW * gridH    // 1536
maxParticles = 80
// The bar's speeds are in pixels/s for a 160-pixel run; at those speeds a
// tail crosses a whole 16-pixel face and reads as a line, not a leaf.
var SPEED = 0.5

// ---- Wind state ----
wclock   = 0    // gust oscillator clock, wraps at 256 on whole periods
nScroll  = 0    // noise field drift
turbSeed = 0    // jumped by each gust to re-shuffle the field
gustEnv  = 0    // extra wind from the current gust, decays
gustTimer = 1
windX    = 0

// ---- Particles ----
px    = array(maxParticles)
py    = array(maxParticles)
pvx   = array(maxParticles)
pvy   = array(maxParticles)
phue  = array(maxParticles)
plife = array(maxParticles)   // remaining seconds; <= 0 means the slot is free
pmax  = array(maxParticles)   // total lifespan, for the fade envelope
pdrag = array(maxParticles)   // per-particle responsiveness multiplier
pph   = array(maxParticles)   // shimmer phase

// ---- Trail framebuffer, indexed by pixel index ----
pixHue = array(pixelCount)
pixVal = array(pixelCount)
idxOf  = array(gridSize)      // grid cell (row * gridW + col) -> pixel index

spawnAccum = 0
decay = 0.5
frames = 0
mapped = 0

for (i = 0; i < maxParticles; i++) plife[i] = 0
for (i = 0; i < gridSize; i++) idxOf[i] = -1

function randRange(a, b) { return a + (b - a) * random(1) }

// Perimeter position 0..4 of a point on (or projected onto) the walls:
// front (y=0) left to right, then right (x=1), back (y=1), left (x=0).
function perim(x, y) {
  if (y < 0.01) return x
  if (x > 0.99) return 1 + y
  if (y > 0.99) return 3 - x
  return 4 - y
}

// Spawn one particle; cx < 0 means anywhere on the sides, otherwise a
// cluster around column cx (a gust's burst).
function spawnOne(cx, hue) {
  for (s = 0; s < maxParticles; s++) {
    if (plife[s] <= 0) {
      if (cx < 0) px[s] = random(gridW)
      else px[s] = (cx + randRange(-3, 3) + gridW) % gridW
      py[s] = random(sideH - 1)
      pvx[s] = windX
      pvy[s] = 0
      phue[s] = hue < 0 ? random(0.72) : hue + randRange(-0.03, 0.03)
      pmax[s] = randRange(3, 8)
      plife[s] = pmax[s]
      // Varied inertia, so neighbours don't move in lockstep (see original).
      pdrag[s] = randRange(0.55, 1.7)
      pph[s] = random(1)
      return 1
    }
  }
  return 0
}

export function beforeRender(delta) {
  dt = delta * 0.001
  if (dt > 0.05) dt = 0.05

  frames++
  if (frames == 2) {
    // The first render pass filled idxOf from the pixels. On the top rings
    // several cells share a pixel and some got none: give each empty cell
    // the pixel of the nearest filled cell before it in its ring.
    for (r = sideH; r < gridH; r++) {
      last = -1
      for (k = 0; k < 2 * gridW; k++) {     // twice round, so the wrap fills
        q = r * gridW + (k % gridW)
        if (idxOf[q] >= 0) last = idxOf[q]
        else if (last >= 0) idxOf[q] = last
      }
    }
    mapped = 1
  }

  // ---- Wind ----
  // Both coefficients are exact binary fractions, so wrapping wclock at 256
  // lands on a whole number of periods for each and the gust never jumps.
  wclock += dt
  if (wclock >= 256) wclock -= 256
  gust = (wave(wclock * 0.0625) - 0.5) + 0.6 * (wave(wclock * 0.09375) - 0.5)
  swell = 0.35 + 0.55 * wave(wclock * 0.03125)          // stands in for loudness
  gustEnv -= gustEnv * 1.2 * dt
  windX = (20 + windCtrl * 70) * gust * (swell + gustEnv) * SPEED
  // updraft cycle: leaves ride up onto the lid, then settle back
  lift = (wave(wclock * 0.046875) - 0.42) * 7 * SPEED

  nScroll += dt * 0.25
  if (nScroll >= 256) nScroll -= 256

  // ---- Population ----
  target = 12 + floor(particlesCtrl * (maxParticles - 12))
  alive = 0
  for (i = 0; i < maxParticles; i++) if (plife[i] > 0) alive++

  // ---- Gusts (in place of kicks) ----
  gustTimer -= dt
  if (gustTimer <= 0) {
    gustTimer = randRange(0.6, 1.4) * (6 - gustsCtrl * 4.8)
    gustEnv += 0.6 + random(0.6)
    turbSeed += 7 + random(40)      // re-shuffle the flow field
    if (turbSeed >= 4096) turbSeed -= 4096
    headroom = target - alive
    // a fixed-size cluster: sized by the free slots (as the bar's bursts
    // were) one colour took over half the swarm
    burst = 4 + floor(random(5))
    if (burst > headroom) burst = headroom
    cx = random(gridW)
    hue = random(0.72)
    for (bq = 0; bq < burst; bq++) {
      if (!spawnOne(cx, hue)) break
      alive++
    }
  }

  // ---- Trickle spawning toward the resting population ----
  restTarget = target * 0.55
  if (alive < restTarget) {
    spawnAccum += (restTarget - alive) * 1.5 * dt
    while (spawnAccum >= 1) {
      spawnAccum -= 1
      if (!spawnOne(-1, -1)) break
      alive++
    }
  } else {
    spawnAccum = 0
  }

  // ---- Integrate + splat ----
  turbAmp = (15 + turbCtrl * 55) * SPEED
  resp = 2.5                     // low, so particles carry momentum
  zc = nScroll + turbSeed
  tailHalfLife = 0.05 + tailCtrl * 1.15
  decay = pow(0.5, dt / tailHalfLife)

  for (i = 0; i < maxParticles; i++) {
    if (plife[i] > 0) {
      plife[i] -= dt
      if (plife[i] > 0) {
        nx = px[i] * 0.035
        ny = py[i] * 0.09
        zp = zc + (i % 8) * 0.37   // 8 offset slices of the field (see original)
        tvx = perlin(nx, ny, zp, 0)
        tvy = perlin(nx + 31.7, ny + 17.3, zp, 0)

        // The cube's band is far less flat than the bar's 160x16, so
        // vertical motion gets more room than the bar's 0.45.
        rp = resp * pdrag[i]
        vx = pvx[i] + (windX + tvx * turbAmp - pvx[i]) * rp * dt
        vy = pvy[i] + (tvy * turbAmp * 0.6 + lift - pvy[i]) * rp * dt
        pvx[i] = vx
        pvy[i] = vy

        nxp = px[i] + vx * dt
        nyp = py[i] + vy * dt
        nxp = nxp % gridW
        if (nxp < 0) nxp += gridW
        if (nyp < 0) { nyp = -nyp; pvy[i] = -pvy[i] * 0.6 }
        else if (nyp > gridH - 1) { nyp = 2 * (gridH - 1) - nyp; pvy[i] = -pvy[i] * 0.6 }
        px[i] = nxp
        py[i] = nyp

        if (mapped) {
          // fast attack, slow release (see original)
          age = pmax[i] - plife[i]
          att = min(age * 6.67, 1)
          rel = min(plife[i], 1)
          pph[i] += dt * (0.4 + (i % 5) * 0.15)
          if (pph[i] >= 1) pph[i] -= 1
          bri = att * rel * (0.45 + 0.55 * wave(pph[i]))
          if (bri > 0.01) {
            hu = phue[i]
            ix = floor(nxp); fx = nxp - ix
            iy = floor(nyp); fy = nyp - iy
            ix1 = ix + 1
            if (ix1 >= gridW) ix1 -= gridW   // x wraps; y does not

            w00 = (1 - fx) * (1 - fy) * bri
            w10 = fx * (1 - fy) * bri
            w01 = (1 - fx) * fy * bri
            w11 = fx * fy * bri

            rb = iy * gridW
            q = idxOf[rb + ix];  if (w00 > pixVal[q]) { pixVal[q] = w00; pixHue[q] = hu }
            q = idxOf[rb + ix1]; if (w10 > pixVal[q]) { pixVal[q] = w10; pixHue[q] = hu }
            if (iy + 1 < gridH) {
              rb = (iy + 1) * gridW
              q = idxOf[rb + ix];  if (w01 > pixVal[q]) { pixVal[q] = w01; pixHue[q] = hu }
              q = idxOf[rb + ix1]; if (w11 > pixVal[q]) { pixVal[q] = w11; pixHue[q] = hu }
            }
          }
        }
      }
    }
  }
}

export function render3D(index, x, y, z) {
  if (!mapped) {
    // First pass: learn which grid cell this pixel is.
    if (x > 0.01 && x < 0.99 && y > 0.01 && y < 0.99) {
      // Top panel: ring from the Chebyshev distance to the centre (pixel
      // centres sit at 0.5, 1.5 .. 7.5 pixels out, of a 16.5-pixel span),
      // column from the direction, projected out to the edge.
      dx = x - 0.5; dy = y - 0.5
      m = max(abs(dx), abs(dy))
      ring = clamp(round(7.5 - m * 16.5), 0, 7)
      if (m < 0.001) { dx = 0.5; m = 0.5 }
      sc = 0.5 / m
      col = floor(perim(0.5 + dx * sc, 0.5 + dy * sc) * gridW / 4) % gridW
      idxOf[(sideH + ring) * gridW + col] = index
    } else {
      col = floor(perim(x, y) * gridW / 4) % gridW
      row = clamp(round(z * 15.75), 0, sideH - 1)   // side rows sit at 0..15 of 15.75
      idxOf[row * gridW + col] = index
    }
    hsv(0, 0, 0)
  } else {
    // Trail decay happens here, so every pixel is touched once per frame.
    v = pixVal[index] * decay
    pixVal[index] = v
    if (v > 0.004) hsv(pixHue[index], 1, v)
    else hsv(0, 0, 0)
  }
}

export function render2D(index, x, y) { render3D(index, x, 0, y) }

export function render(index) {
  // No map: no grid to blow across, so a slow rainbow.
  hsv(index / pixelCount * 0.72 + wclock * 0.01, 1, 0.3)
}
