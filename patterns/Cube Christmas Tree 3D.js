/*
  Cube Christmas Tree 3D

  The whole cube is the tree: a dark green background on all five faces,
  strung with classic red, yellow, green and blue bulbs that twinkle
  gently, like an old incandescent string.

  Layout: every face carries the same even 4x4 grid of solid 2x2-pixel
  bulbs, at pixels 1-2, 5-6, 9-10 and 13-14 in each direction. The 1-pixel
  margin at each edge means the gap between bulbs is the same across a
  corner as within a face, so the grid reads as uniform all the way round.
  (A first version used single-pixel bulbs with a soft glow, staggered;
  on the cube that read as a random smattering of colour, not lights.)

  Colours: the four sides are unrolled into one 64x16 strip, so each row
  of bulbs is one strand around the cube (16 bulbs). Colours repeat R, Y,
  G, B along a strand and shift by one per row. The top panel uses the
  same rule on its own grid.

  Each pixel's bulb is worked out once on the first frame; render is just
  a couple of array reads.

  Twinkle applies in every mode, on top of steady, march or chase. Each
  bulb eases towards its own brightness target and picks a new one at
  random moments, mostly near full with occasional dips. The Twinkle
  slider sets how much of that shows (0 = steady bulbs) and how often
  bulbs change. (It first only worked in its own mode, so in march or
  chase the slider seemed dead.) Retargeting is a per-second probability
  and the easing uses pow(k, dt), so it looks the same at any frame rate.

  March mode: the colours step one bulb along every strand at a time, so
  the R-Y-G-B sequence travels around the cube like a traditional chasing
  string; the top panel's strands march too. Each step crossfades over
  ~80ms, like an incandescent bulb warming up, instead of snapping. Bulbs
  hold steady brightness in this mode.

  Chase mode: theatre-style. Bulbs keep their own colours; one in every
  four is lit and the lit ones step along the strand. One in four rather
  than the marquee's one in three because strands are 16 bulbs (4 on the
  top) -- with three there'd be a stutter where each strand wraps. With a
  four-colour string this lights one colour per row at a time, which is
  what a real R-Y-G-B string does on a four-channel chaser. Lit bulbs warm
  up in ~80ms and cool in ~150ms; off bulbs keep a faint glow so the
  string stays visible.

  Random mode: each bulb keeps its colour and switches on or off at its
  own random moments, ~60% on at any time so the tree stays lit while it
  sparkles. Same warm-up / cool-down as chase, as exponential easing so it
  is frame-rate independent. Speed sets how often bulbs change.

  Per-bulb colours are worked out in beforeRender (80 bulbs), so render
  stays a lookup whatever the mode.

  Sliders:
    Mode        quarters: steady, march, chase, random
    Speed       march / chase steps per second (1 to 8); in random, how
                often each bulb visibly switches (~0.2 to 1.6 a second)
    Twinkle     how much the bulbs twinkle, in any mode (0 = none)
    Background  brightness of the green
*/

ctlMode = 0.375       // march
ctlSpeed = 0.3
ctlTwinkle = 0.4
ctlBg = 0.5
// Clamped: a pattern saved over the API can start sliders at garbage values.
export function sliderMode(v)       { ctlMode = clamp(v, 0, 1) }
export function sliderSpeed(v)      { ctlSpeed = clamp(v, 0, 1) }
export function sliderTwinkle(v)    { ctlTwinkle = clamp(v, 0, 1) }
export function sliderBackground(v) { ctlBg = clamp(v, 0, 1) }

var STEP = 4           // grid pitch in pixels; bulbs fill offsets 1 and 2
var PER_ROW = 16       // bulbs per strand around the sides (64 / 4)
var ROWS_B = 4         // strands up the sides
var SIDE_BULBS = PER_ROW * ROWS_B          // 64
var NBULBS = SIDE_BULBS + 16               // + 4x4 on the top panel

// Classic bulb colours: red, amber-yellow, green, blue.
colR = [1, 1, 0.05, 0]
colG = [0.03, 0.5, 1, 0.12]
colB = [0, 0, 0.08, 1]

bulbColor = array(NBULBS)    // home colour 0..3 (R, Y, G, B)
bulbR = array(NBULBS)        // final colour this frame
bulbG = array(NBULBS)
bulbB = array(NBULBS)
bulbV = array(NBULBS)        // twinkle state, 0..1
bulbM = array(NBULBS)        // brightness multiplier from twinkle this frame
bulbT = array(NBULBS)        // brightness it is easing towards
bulbE = array(NBULBS)        // per-bulb easing speed multiplier
bulbK = array(NBULBS)        // position along its strand
bulbOn = array(NBULBS)       // random mode: 1 = switched on
bulbL = array(NBULBS)        // random mode: current level

pBulb = array(pixelCount)    // bulb id this pixel belongs to, or -1
mapped = 0
frames = 0

export var avgLevel = 0      // mean bulb brightness, for checking twinkle
export var marchStep = 0     // whole steps marched, wraps at 4

var FADE = 0.08              // seconds a step takes to crossfade
var COOL = 0.15              // seconds a chase bulb takes to go dark
var OFF_LEVEL = 0.06         // unlit chase bulbs keep this much colour
var ON_SHARE = 0.6           // random mode: chance a bulb picks "on"
marchPos = 0                 // steps marched, fractional

bgR = 0; bgG = 0.07; bgB = 0.013   // set from the Background slider each frame

for (var i = 0; i < NBULBS; i++) {
  bulbV[i] = 0.8 + random(0.2)
  bulbT[i] = bulbV[i]
  bulbE[i] = 0.6 + random(0.8)
  bulbOn[i] = random(1) < ON_SHARE ? 1 : 0
  bulbL[i] = bulbOn[i] ? 1 : OFF_LEVEL
}
for (var r = 0; r < ROWS_B; r++) {
  for (var k = 0; k < PER_ROW; k++) bulbColor[r * PER_ROW + k] = (k + r) % 4
  for (var k = 0; k < 4; k++) bulbColor[SIDE_BULBS + r * 4 + k] = (k + r) % 4
}
for (var i = 0; i < NBULBS; i++) {
  bulbK[i] = i < SIDE_BULBS ? i % PER_ROW : (i - SIDE_BULBS) % 4
}

// True if a pixel offset 0..15 on a face falls inside a bulb.
function onBulb(p) {
  var m = p % STEP
  return m == 1 || m == 2
}

function classify(index, x, y, z) {
  pBulb[index] = -1
  // Undo per-axis normalisation: sides at -0.75 / 15.75, pixels 0..15.
  var gx = clamp(round(x * 16.5 - 0.75), 0, 15)
  var gy = clamp(round(y * 16.5 - 0.75), 0, 15)
  if (z > 0.99) {
    if (onBulb(gx) && onBulb(gy)) {
      pBulb[index] = SIDE_BULBS + floor(gy / STEP) * 4 + floor(gx / STEP)
    }
    return
  }
  var row = clamp(round(z * 15.75), 0, 15)
  var col
  if (y < 0.01)      col = gx
  else if (x > 0.99) col = 16 + gy
  else if (y > 0.99) col = 32 + 15 - gx
  else               col = 48 + 15 - gy
  // The bulb offsets {1,2} mod 4 are symmetric under 15 - p, so reversed
  // faces line up the same way.
  if (onBulb(col % 16) && onBulb(row)) {
    pBulb[index] = floor(row / STEP) * PER_ROW + floor(col / STEP)
  }
}

export function beforeRender(delta) {
  var dt = min(delta * 0.001, 0.1)
  frames++
  if (frames >= 2) mapped = 1

  // Twinkle: retarget ~0.3 to 1.5 times a second per bulb; ease ~0.3s.
  var amt = ctlTwinkle
  var retarget = (0.3 + amt * 1.2) * dt
  var ease = pow(0.05, dt)
  var sum = 0
  for (var i = 0; i < NBULBS; i++) {
    if (random(1) < retarget) {
      // Mostly near full, sometimes a real dip.
      bulbT[i] = random(1) < 0.25 ? 0.1 + random(0.3) : 0.75 + random(0.25)
    }
    var keep = pow(ease, bulbE[i])
    bulbV[i] = bulbT[i] + (bulbV[i] - bulbT[i]) * keep
    bulbM[i] = 1 - amt * (1 - bulbV[i])
    sum += bulbM[i]
  }
  avgLevel = sum / NBULBS

  // Step clock shared by march and chase; both repeat every 4 steps.
  var rate = 1 + ctlSpeed * 7
  marchPos += rate * dt
  if (marchPos >= 4) marchPos -= 4
  var whole = floor(marchPos)
  marchStep = whole
  var into = marchPos - whole                       // fraction of this step
  var fade = clamp(into / (FADE * rate), 0, 1)      // warming up
  var cool = clamp(into / (COOL * rate), 0, 1)      // going dark

  if (ctlMode >= 0.75) {
    // Random: re-pick on/off at random moments, then ease towards it.
    // pow(0.05, dt / tau) leaves 5% of the gap after tau seconds.
    var pick = rate * 0.4 * dt
    var warm = pow(0.05, dt / FADE)
    var chill = pow(0.05, dt / COOL)
    for (var g = 0; g < NBULBS; g++) {
      if (random(1) < pick) bulbOn[g] = random(1) < ON_SHARE ? 1 : 0
      var goal = bulbOn[g] ? 1 : OFF_LEVEL
      bulbL[g] = goal + (bulbL[g] - goal) * (bulbOn[g] ? warm : chill)
      var gl = bulbL[g] * bulbM[g], gc = bulbColor[g]
      bulbR[g] = colR[gc] * gl
      bulbG[g] = colG[gc] * gl
      bulbB[g] = colB[gc] * gl
    }
  } else if (ctlMode >= 0.5) {
    // Chase: bulb lit when its strand position lines up with the step.
    for (var h = 0; h < NBULBS; h++) {
      var ph = (bulbK[h] + 4 - whole) % 4
      var lvl = OFF_LEVEL
      if (ph == 0) lvl = OFF_LEVEL + (1 - OFF_LEVEL) * fade
      else if (ph == 3) lvl = OFF_LEVEL + (1 - OFF_LEVEL) * (1 - cool)  // lit last step
      var hc = bulbColor[h]
      lvl *= bulbM[h]
      bulbR[h] = colR[hc] * lvl
      bulbG[h] = colG[hc] * lvl
      bulbB[h] = colB[hc] * lvl
    }
  } else if (ctlMode >= 0.25) {
    // March: shift every bulb's colour by the step count, crossfading
    // from the previous colour for the first FADE seconds of each step.
    for (var b = 0; b < NBULBS; b++) {
      // Subtracting the step moves colours forward along the strand.
      var cNew = (bulbColor[b] + 4 - whole) % 4
      var cOld = (cNew + 1) % 4
      var m = bulbM[b]
      bulbR[b] = (colR[cOld] + (colR[cNew] - colR[cOld]) * fade) * m
      bulbG[b] = (colG[cOld] + (colG[cNew] - colG[cOld]) * fade) * m
      bulbB[b] = (colB[cOld] + (colB[cNew] - colB[cOld]) * fade) * m
    }
  } else {
    for (var t = 0; t < NBULBS; t++) {
      var c = bulbColor[t], v = bulbM[t]
      bulbR[t] = colR[c] * v
      bulbG[t] = colG[c] * v
      bulbB[t] = colB[c] * v
    }
  }

  bgG = 0.02 + ctlBg * 0.1
  bgR = 0
  bgB = bgG * 0.18
}

function drawBulb(b) {
  if (b < 0) { rgb(bgR, bgG, bgB); return }
  rgb(bulbR[b], bulbG[b], bulbB[b])
}

export function render3D(index, x, y, z) {
  if (!mapped) classify(index, x, y, z)
  drawBulb(pBulb[index])
}

// Fallbacks for other devices: a bulb on every fourth pixel.
export function render2D(index, x, y) { render(index) }
export function render(index) {
  drawBulb(index % STEP == 1 ? floor(index / STEP) % NBULBS : -1)
}
