/*
  Cube Snow Globe 3D

  The cube is a snow globe with a gold sphere floating in the middle.
  Snow swirls, sinks, and settles on the floor and on top of the sphere.
  Once everything has settled it rests for a while, then the globe is
  "shaken": all the snow is thrown back up into a swirling current that
  dies away, and the snow drifts down again.

  How the cube shows a 3D scene: the snow and sphere live in a real 3D
  volume (world units = pixels, x and y -0.5..15.5, z = height). Each
  side panel shows the view looking straight in from that side (an
  orthographic projection), and the top panel the view looking down. So
  each side shows the gold sphere as a shaded disc, the flakes, the floor
  snow as a band along the bottom (the highest pile along each line of
  sight), and the cap of snow on the sphere. Flakes behind the sphere are
  hidden on that face but visible on the opposite one.

  Physics:
  - Flakes relax towards the water's velocity plus a slow sink. The water
    is a mix of six convection rolls that fit the box: three big ones
    (turning in the x-z and y-z planes, and swirling in x-y) and three
    smaller ones. Each comes from a stream function that is zero on the
    walls, so the flow is divergence-free and runs along the walls, floor
    and ceiling, never into them. Each roll's strength swings at its own
    rate, which makes the mixing chaotic; overall strength jumps on a
    shake and decays. Near the sphere the flow's inward part is faded out.
    (An ABC flow was tried first. It pushes into the walls, so flakes got
    pinned there and slid into the corners; fading its wall-normal part
    made the flow converge near the walls, which collected flakes even
    faster -- one corner held a 32-deep pile.)
  - While the water churns nothing settles: flakes touching the floor or
    the cap bounce back up. Each flake gets its own calmness threshold
    (CALM_LO..CALM_HI) and can settle once the swirl drops below it, so
    landings spread over a couple of seconds as the water calms. Then a
    flake settles wherever it touches down: it stops there and fades out
    over MELD seconds while its snow is added to the pile bit by bit, over
    a 3x3 patch. Merged snow goes into a pending store per cell, and the
    visible pile grows from it at no more than FILL_RATE rows/s, so
    however bunched the landings are (flakes still arrive near the walls
    in clusters of 15+) the drifts build up smoothly. (A single swirl
    threshold and instant deposits made nearly all the snow land in one
    quarter-second, and the pile jumped by over a pixel per flake: it
    popped into place.)
  - A flake landing on a heap rolls to the lowest of its neighbours (up
    to three steps) before settling, as snow slides off a heap. Without
    it, flakes swept along the floor collected in the corners -- the
    rolls' dead spots -- faster than slumping could spread them, and one
    corner pile reached the ceiling.
    (Settling only slow flakes was tried first: the corners, where the
    current stalls, were the only calm spots while the water churned, so
    all the snow piled there. A fixed 2.5s churn still let the strong
    downflow along the walls dump snow there.)
  - Settled snow lives in two 16x16 height fields: the floor, and the cap
    on the sphere's gentle upper part (where the surface is within ~45
    degrees of level). Landing spreads a flake over a 3x3 patch; piles
    steeper than the angle of repose slump to neighbours (rate-limited by
    dt). Snow piling up on the cap's edge spills off as new flakes. On
    the steep sides of the sphere flakes just slide off.
  - Everything settled -> rest for Pause seconds -> shake: settled snow
    fades over 0.5s while the same number of flakes are thrown up from
    the snow surface into a strong swirl.

  Water: everything is dimmed by the water between it and the panel you
  look through, as exp(-k * distance), fading to the dark water colour:
  ~18% across the full 16 pixels, ~70% at the front of the sphere. So
  from the top the floor snow is faint and the sphere's top is bright;
  on a side, a drift against the near wall is brighter than one against
  the far wall, and each flake's brightness tracks its depth. The side
  views show the nearest pile along each line of sight (scanned near to
  far per column), not just the tallest. (First version drew the floor
  nearly full brightness from the top, which read as wrong: you are
  looking down through a cube of water.)

  All motion uses dt and pow(k, dt), so it plays the same at any frame
  rate. Per-pixel lookups are built on the first frame; the sphere's
  shading is precomputed.

  Sliders:
    Snow    number of flakes (40 to 120)
    Shake   how violently the globe is shaken; moving it shakes it now
    Sink    how fast flakes sink in still water
    Pause   how long it rests, settled, before the next shake (2 to 30 s)
*/

ctlSnow  = 0.5
ctlShake = 0.6
ctlSink  = 0.4
ctlPause = 0.25
// Clamped: a pattern saved over the API can start sliders at garbage values.
export function sliderSnow(v)  { ctlSnow = clamp(v, 0, 1) }
// Moving Shake also shakes the globe right away. The handler only sets a
// flag; beforeRender does the shake (calling functions outside the
// render path misbehaved on firmware 3.48). Only a real change counts, so
// the device re-sending the stored value doesn't shake.
shakeAsked = 0
export function sliderShake(v) {
  v = clamp(v, 0, 1)
  if (abs(v - ctlShake) > 0.001) shakeAsked = 1
  ctlShake = v
}
export function sliderSink(v)  { ctlSink = clamp(v, 0, 1) }
export function sliderPause(v) { ctlPause = clamp(v, 0, 1) }

// ---- world ----
var N = 16
var LO = -0.5           // walls and floor
var HI = 15.5           // walls and ceiling
var CX = 7.5            // sphere centre
var CY = 7.5
var CZ = 7.5
var R = 4.5             // sphere radius
var CAP_NZ = 0.7        // cap where the surface normal's z exceeds this
var CAP_MAX = 2.5       // thickest the cap gets before landing flakes slide
var EDGE_HOLD = 0.6     // cap edge cells hold this much before spilling
var DEPOSIT = 3         // snow volume one flake adds when it settles
var REPOSE = 0.8        // steepest step between floor cells
var CAP_REPOSE = 1.0    // steepest step between cap cells
var CALM_LO = 0.4       // flakes settle once the swirl drops below their own
var CALM_HI = 1.4       //   threshold, picked between these -- below the
                        //   ~1.6 sink, so the current no longer herds them
var MELD = 1.0          // seconds a landed flake takes to merge into the pile
var FILL_RATE = 1.2     // fastest a cell's visible pile grows, rows/s
var WALL_BAND = 2.5     // the water turns parallel to the sphere within this
var SWIRL_REST = 0.25   // gentle drift left in still water

// ---- water attenuation ----
var FAR_ATT = 0.18      // brightness left after the full 16 pixels of water
var NATT = 24
attTab = array(NATT)    // attTab[d] = FAR_ATT ^ (d / 16)
for (var ai = 0; ai < NATT; ai++) attTab[ai] = pow(FAR_ATT, ai / 16)
function att(dist) { return attTab[clamp(round(dist), 0, NATT - 1)] }

// ---- flakes ----
var MAXP = 120
px = array(MAXP); py = array(MAXP); pz = array(MAXP)
vx = array(MAXP); vy = array(MAXP); vz = array(MAXP)
pSink = array(MAXP)     // per-flake sink speed multiplier
pBri = array(MAXP)      // brightness
pCalm = array(MAXP)     // swirl below which this flake may settle
pMeld = array(MAXP)     // 0 = flying; else share of its snow still to merge
pMeldCell = array(MAXP) // where it landed
pMeldCap = array(MAXP)  // 1 = landed on the cap
nP = 0

// ---- settled snow ----
H = array(N * N)        // floor snow depth, index x * 16 + y
capH = array(N * N)     // cap snow depth on the sphere
pendH = array(N * N)    // snow landed on the floor, not yet shown
pendCap = array(N * N)  // ... on the cap
capOK = array(N * N)    // 1 where the cap can hold snow
capEdge = array(N * N)  // 1 for cap cells next to a non-cap cell
sTop = array(N * N)     // sphere's top surface height over the cell
spillAcc = 0
spillCell = -1

// ---- per-frame views ----
sideSnow = array(4 * 256)  // floor snow seen on each side face, attenuated
capLX = array(N)        // cap top seen from the x faces (-99 = none)
capLY = array(N)
silTop = array(N)       // top of the sphere's silhouette per column (-99)
flakeBuf = array(5 * 256)  // projected flakes per face: f*256 + u*16 + v

// ---- precomputed sphere shading ----
sideR = array(256); sideG = array(256); sideB = array(256); sideA = array(256)
topR = array(256);  topG = array(256);  topB = array(256);  topA = array(256)

// ---- per-pixel lookup: face * 256 + u * 16 + v ----
// faces: 0 x-, 1 x+, 2 y-, 3 y+ (u = the horizontal world axis, v = z),
// 4 top (u = x, v = y).
pCell = array(pixelCount)
mapped = 0
frames = 0

// ---- cycle ----
export var state = 0     // 0 settling, 1 resting, 2 being shaken
export var airborne = 0
export var swirl = 0     // current water swirl strength, units/s
export var pending = 0   // landed snow not yet shown in the piles
stateT = 0
flowT = 0               // clock for the rolls' strength swings
a1 = 0; a2 = 0; a3 = 0; a4 = 0; a5 = 0; a6 = 0
var SPAN = 16           // world size, LO..HI

// Gold sphere shading. View axes: a = horizontal, b = up (side) or the
// other horizontal (top), n toward the viewer. Light from upper-left front.
// Results go to gR, gG, gB and gA (edge coverage).
gR = 0; gG = 0; gB = 0; gA = 0
function goldShade(a, b, lx, ly, lz) {
  var d = sqrt(a * a + b * b)
  gA = clamp((1 - d) * R + 0.5, 0, 1)    // anti-aliased edge
  var nz = sqrt(1 - min(1, a * a + b * b))
  var na = a, nb = b
  var diff = max(0, na * lx + nb * ly + nz * lz)
  // Half-vector between light and viewer (0, 0, 1).
  var hx = lx, hy = ly, hz = lz + 1
  var hl = sqrt(hx * hx + hy * hy + hz * hz)
  var spec = pow(max(0, (na * hx + nb * hy + nz * hz) / hl), 24)
  var k = 0.12 + 0.88 * diff
  gR = min(1, 1 * k + spec * 0.8)
  gG = min(1, 0.55 * k + spec * 0.72)
  gB = min(1, 0.08 * k + spec * 0.45)
}

for (var iu = 0; iu < N; iu++) {
  var du = iu - CY
  silTop[iu] = abs(du) < R ? CZ + sqrt(R * R - du * du) : -99
  for (var iv = 0; iv < N; iv++) {
    var ii = iu * N + iv
    // Side view: u horizontal, v height.
    goldShade((iu - CY) / R, (iv - CZ) / R, -0.35, 0.55, 0.76)
    // Front of the sphere is this far behind a side face.
    var sa = (iu - CY) / R, sb = (iv - CZ) / R
    var fz = sqrt(1 - min(1, sa * sa + sb * sb))
    // pow() directly: calling att() here, during setup, stopped the
    // pattern with a VM error on firmware 3.48 (fine at render time).
    var k1 = pow(FAR_ATT, (CX - R * fz - LO) / 16)
    sideR[ii] = gR * k1; sideG[ii] = gG * k1; sideB[ii] = gB * k1; sideA[ii] = gA
    // Top view: u = x, v = y.
    goldShade((iu - CX) / R, (iv - CY) / R, -0.4, -0.3, 0.87)
    var ta = (iu - CX) / R, tb = (iv - CY) / R
    var tz = sqrt(1 - min(1, ta * ta + tb * tb))
    var k2 = pow(FAR_ATT, (HI - (CZ + R * tz)) / 16)
    topR[ii] = gR * k2; topG[ii] = gG * k2; topB[ii] = gB * k2; topA[ii] = gA
    var ddx = iu - CX, ddy = iv - CY
    var rr = ddx * ddx + ddy * ddy
    sTop[ii] = rr < R * R ? CZ + sqrt(R * R - rr) : -99
    // Surface normal z = sqrt(1 - rr/R^2) > CAP_NZ  <=>  rr < R^2 (1 - CAP_NZ^2)
    capOK[ii] = rr < R * R * (1 - CAP_NZ * CAP_NZ) ? 1 : 0
  }
}
for (var ju = 0; ju < N; ju++) {
  for (var jv = 0; jv < N; jv++) {
    var jj = ju * N + jv
    var edge = 0
    if (capOK[jj]) {
      if (ju == 0 || !capOK[jj - N]) edge = 1
      if (ju == N - 1 || !capOK[jj + N]) edge = 1
      if (jv == 0 || !capOK[jj - 1]) edge = 1
      if (jv == N - 1 || !capOK[jj + 1]) edge = 1
    }
    capEdge[jj] = edge
  }
}

function cellOf(x, y) {
  return clamp(round(x), 0, N - 1) * N + clamp(round(y), 0, N - 1)
}

function addFlake(x, y, z, vx0, vy0, vz0) {
  if (nP >= MAXP) return
  var i = nP
  px[i] = x; py[i] = y; pz[i] = z
  vx[i] = vx0; vy[i] = vy0; vz[i] = vz0
  pSink[i] = 0.7 + random(0.6)
  pCalm[i] = CALM_LO + random(CALM_HI - CALM_LO)
  pMeld[i] = 0
  pBri[i] = 0.55 + random(0.45)
  nP++
}

function killFlake(i) {
  nP--
  px[i] = px[nP]; py[i] = py[nP]; pz[i] = pz[nP]
  vx[i] = vx[nP]; vy[i] = vy[nP]; vz[i] = vz[nP]
  pSink[i] = pSink[nP]; pBri[i] = pBri[nP]
  pCalm[i] = pCalm[nP]; pMeld[i] = pMeld[nP]
  pMeldCell[i] = pMeldCell[nP]; pMeldCap[i] = pMeldCap[nP]
}

// Add share `amt` of one flake's snow to a height field over a 3x3 patch
// (centre 0.28, sides 0.12, corners 0.06). onCap = 1 keeps it on cap
// cells; any share that can't spread stays on the centre cell.
function depositInto(field, onCap, cell, amt) {
  var cx = floor(cell / N), cy = cell % N
  var v = DEPOSIT * amt
  var kept = 0
  for (var ox = -1; ox <= 1; ox++) {
    for (var oy = -1; oy <= 1; oy++) {
      if (ox != 0 || oy != 0) {
        var wgt = (ox == 0 || oy == 0) ? 0.12 : 0.06
        var nx2 = cx + ox, ny2 = cy + oy
        var nc = nx2 * N + ny2
        if (nx2 >= 0 && nx2 < N && ny2 >= 0 && ny2 < N && (onCap == 0 || capOK[nc])) {
          field[nc] += v * wgt
        } else {
          kept += wgt
        }
      }
    }
  }
  field[cell] += v * (0.28 + kept)
}

// Lowest floor cell among c and its 8 neighbours.
function lowestAround(c) {
  var cx = floor(c / N), cy = c % N
  var best = c
  for (var ox = -1; ox <= 1; ox++) {
    for (var oy = -1; oy <= 1; oy++) {
      var nx3 = cx + ox, ny3 = cy + oy
      if (nx3 >= 0 && nx3 < N && ny3 >= 0 && ny3 < N) {
        var nc3 = nx3 * N + ny3
        if (H[nc3] < H[best] - 0.15) best = nc3
      }
    }
  }
  return best
}

function shake() {
  state = 2
  stateT = 0
  swirl = 6 + ctlShake * 22
  // A shake can come mid-settle: flakes still merging into the pile go
  // back into the water, and everyone gets a fresh settling threshold.
  for (var sk = 0; sk < nP; sk++) {
    if (pMeld[sk] > 0) {
      pMeld[sk] = 0
      vz[sk] = 3 + random(5)
    }
    pCalm[sk] = CALM_LO + random(CALM_HI - CALM_LO)
  }
}

// Start mid-shake, snow already spread through the water.
var startCount = floor(40 + ctlSnow * 80)
for (var sc0 = 0; sc0 < startCount; sc0++) {
  addFlake(random(15), random(15), random(15), random(4) - 2, random(4) - 2, random(4) - 2)
}
// Start with a shake, done by the first frame: calling shake() here at
// setup stopped the pattern with a VM error on firmware 3.48.
shakeAsked = 1
stateT = 1     // skip the resuspension phase on the very first shake

// Project one flake onto a face buffer with bilinear weights.
function splatFace(base, u, v, w) {
  var u0 = floor(u), v0 = floor(v)
  var au = u - u0, av = v - v0
  if (u0 >= 0 && u0 < N) {
    if (v0 >= 0 && v0 < N) flakeBuf[base + u0 * N + v0] += w * (1 - au) * (1 - av)
    if (v0 + 1 >= 0 && v0 + 1 < N) flakeBuf[base + u0 * N + v0 + 1] += w * (1 - au) * av
  }
  if (u0 + 1 >= 0 && u0 + 1 < N) {
    if (v0 >= 0 && v0 < N) flakeBuf[base + (u0 + 1) * N + v0] += w * au * (1 - av)
    if (v0 + 1 >= 0 && v0 + 1 < N) flakeBuf[base + (u0 + 1) * N + v0 + 1] += w * au * av
  }
}

function inDisc(a, b) {
  var da = a - CY, db = b - CZ
  return da * da + db * db < R * R
}

export function beforeRender(delta) {
  var dt = min(delta * 0.001, 0.1)
  frames++
  if (frames >= 2) mapped = 1
  stateT += dt
  if (shakeAsked) { shakeAsked = 0; shake() }

  var nTarget = floor(40 + ctlSnow * 80)
  var sink = 0.6 + ctlSink * 2.4

  // ---- shake: fade settled snow out while throwing flakes up ----
  if (state == 2 && stateT < 0.5) {
    var fadeKeep = pow(0.002, dt / 0.5)
    var toAdd = ceil((nTarget - nP) * min(1, dt / max(0.5 - stateT + dt, dt)))
    for (var ad = 0; ad < toAdd; ad++) {
      // Launch from a snowy spot if there is one, else anywhere low.
      var sx = random(15), sy = random(15)
      var sc = cellOf(sx, sy)
      var sz = LO + H[sc] + 0.3
      if (capOK[sc] && random(1) < 0.5) sz = sTop[sc] + capH[sc] + 0.3
      addFlake(sx, sy, sz, random(8) - 4, random(8) - 4, 3 + random(6))
    }
    for (var c1 = 0; c1 < N * N; c1++) {
      H[c1] *= fadeKeep; capH[c1] *= fadeKeep
      pendH[c1] *= fadeKeep; pendCap[c1] *= fadeKeep
    }
  } else if (state == 2) {
    for (var c2 = 0; c2 < N * N; c2++) { H[c2] = 0; capH[c2] = 0; pendH[c2] = 0; pendCap[c2] = 0 }
    spillAcc = 0
    state = 0
    stateT = 0
  }

  // Swirl decays (~2s time constant) to a gentle residual drift.
  swirl = SWIRL_REST + (swirl - SWIRL_REST) * pow(0.6, dt)
  // Roll strengths: each swings at its own rate, together scaled by swirl.
  flowT += dt
  if (flowT > 600) flowT -= 600
  a1 = swirl * sin(flowT * 0.83)
  a2 = swirl * sin(flowT * 0.61 + 1.7)
  a3 = swirl * sin(flowT * 0.47 + 3.1) * 1.2
  a4 = swirl * sin(flowT * 1.13 + 0.6) * 0.6
  a5 = swirl * sin(flowT * 0.97 + 2.4) * 0.6
  a6 = swirl * sin(flowT * 0.71 + 4.2) * 0.5

  var keepV = pow(0.05, dt / 0.3)      // velocity relaxes in ~0.3s
  // Slumping speed, rows/s per neighbour pair. At 3 it visibly slid: a
  // cell with several higher neighbours filled a pixel in under 0.1s.
  var maxMove = 1 * dt

  for (var q = 0; q < 5 * 256; q++) flakeBuf[q] = 0

  var i = 0
  while (i < nP) {
    var x = px[i], y = py[i], z = pz[i]

    // Landed: merge into the pile a little each frame while fading out.
    if (pMeld[i] > 0) {
      var part = min(pMeld[i], dt / MELD)
      if (pMeldCap[i]) depositInto(pendCap, 1, pMeldCell[i], part)
      else depositInto(pendH, 0, pMeldCell[i], part)
      pMeld[i] -= part
      if (pMeld[i] <= 0.0001) {
        // Done: drop it. Don't advance i -- the last flake was swapped in.
        // (No `continue` here: on firmware 3.48 it didn't skip the rest of
        // the loop, so a landed flake fell through into the physics below
        // with the next flake, which then landed too, over and over.)
        killFlake(i)
      } else {
        // Ride the surface as it builds up beneath the flake.
        pz[i] = pMeldCap[i] ? max(z, sTop[pMeldCell[i]] + capH[pMeldCell[i]])
                            : max(z, LO + H[pMeldCell[i]])
        z = pz[i]
        var mw = pBri[i] * pMeld[i]
        var mcell = cellOf(x, y)
        var mYZ = inDisc(y, z), mXZ = inDisc(x, z)
        if (!(mYZ && x > CX)) splatFace(0, y, z, mw * att(x - LO))
        if (!(mYZ && x < CX)) splatFace(256, y, z, mw * att(HI - x))
        if (!(mXZ && y > CY)) splatFace(512, x, z, mw * att(y - LO))
        if (!(mXZ && y < CY)) splatFace(768, x, z, mw * att(HI - y))
        if (!(sTop[mcell] > -50 && z < CZ)) splatFace(1024, x, y, mw * att(HI - z))
        i++
      }
    } else {

      // Water velocity: six box rolls. X, Y, Z run 0..1 across the box;
      // sin(pi X) is zero on both walls, so each term is tangent to them.
      var ax = PI * (x - LO) / SPAN, ay = PI * (y - LO) / SPAN, az = PI * (z - LO) / SPAN
      var sX = sin(ax), cX = cos(ax), sY = sin(ay), cY = cos(ay), sZ = sin(az), cZ = cos(az)
      var sX2 = 2 * sX * cX, cX2 = cX * cX - sX * sX
      var sY2 = 2 * sY * cY, cY2 = cY * cY - sY * sY
      var sZ2 = 2 * sZ * cZ, cZ2 = cZ * cZ - sZ * sZ
      var wx = a1 * sX * cZ + a3 * sX * cY + a4 * sX2 * cZ + a6 * sX2 * cY2
      var wy = a2 * sY * cZ - a3 * cX * sY + 2 * a5 * sY * cZ2 - a6 * cX2 * sY2
      var wz = -a1 * cX * sZ - a2 * cY * sZ - 2 * a4 * cX2 * sZ - a5 * cY * sZ2
      // No flow into the sphere: fade the inward part near it.
      var sx0 = x - CX, sy0 = y - CY, sz0 = z - CZ
      var sd0 = sqrt(sx0 * sx0 + sy0 * sy0 + sz0 * sz0)
      if (sd0 < R + WALL_BAND && sd0 > 0.01) {
        var wn = (wx * sx0 + wy * sy0 + wz * sz0) / sd0
        if (wn < 0) {
          var cut = wn * (1 - clamp((sd0 - R) / WALL_BAND, 0, 1)) / sd0
          wx -= cut * sx0; wy -= cut * sy0; wz -= cut * sz0
        }
      }
      wz -= sink * pSink[i]
      vx[i] = wx + (vx[i] - wx) * keepV
      vy[i] = wy + (vy[i] - wy) * keepV
      vz[i] = wz + (vz[i] - wz) * keepV
      x += vx[i] * dt; y += vy[i] * dt; z += vz[i] * dt

      // Walls and ceiling: reflect.
      if (x < LO) { x = LO; vx[i] = abs(vx[i]) }
      if (x > HI) { x = HI; vx[i] = -abs(vx[i]) }
      if (y < LO) { y = LO; vy[i] = abs(vy[i]) }
      if (y > HI) { y = HI; vy[i] = -abs(vy[i]) }
      if (z > HI) { z = HI; vz[i] = -abs(vz[i]) }

      var canSettle = state == 1 || (state == 0 && swirl < pCalm[i])
      var cell = cellOf(x, y)
      var settled = 0

      // Sphere and its cap.
      var dx = x - CX, dy = y - CY, dz = z - CZ
      var dd = sqrt(dx * dx + dy * dy + dz * dz)
      if (capOK[cell] && z > CZ) {
        // True sphere height under the flake (sTop is per cell centre).
        var rr2 = dx * dx + dy * dy
        var surf = (rr2 < R * R ? CZ + sqrt(R * R - rr2) : CZ) + capH[cell]
        if (z <= surf) {
          if (canSettle && capH[cell] < CAP_MAX) {
            z = surf
            pMeldCap[i] = 1
            settled = 1
          } else {
            // Sit on the surface and drift outward so it slides off.
            z = surf
            if (vz[i] < 0) vz[i] = 0
            if (dd > 0.01) { vx[i] += dx / dd * 3 * dt; vy[i] += dy / dd * 3 * dt }
          }
        }
      } else if (dd < R) {
        // Steep part of the sphere: push out, drop the inward velocity.
        var nx = dx / dd, ny = dy / dd, nz = dz / dd
        x = CX + nx * R; y = CY + ny * R; z = CZ + nz * R
        var vn = vx[i] * nx + vy[i] * ny + vz[i] * nz
        if (vn < 0) { vx[i] -= vn * nx; vy[i] -= vn * ny; vz[i] -= vn * nz }
      }

      // Floor.
      if (!settled) {
        var floorZ = LO + H[cell]
        if (z <= floorZ) {
          if (canSettle) {
            // Roll down off any heap first.
            for (var roll = 0; roll < 3; roll++) cell = lowestAround(cell)
            x = floor(cell / N) + random(0.6) - 0.3
            y = cell % N + random(0.6) - 0.3
            z = LO + H[cell]
            pMeldCap[i] = 0
            settled = 1
          } else {
            // Kick it back up into the current, so churned flakes don't
            // skim along the floor into the corners and then all land there
            // together when the water calms.
            z = floorZ
            vz[i] = abs(vz[i]) + 0.5 * swirl
          }
        }
      }

      px[i] = x; py[i] = y; pz[i] = z
      if (settled) {
        // Start merging next frame; stop moving.
        pMeld[i] = 1
        pMeldCell[i] = cell
        vx[i] = 0; vy[i] = 0; vz[i] = 0
      }

      // Draw onto each face unless the sphere hides it from that side.
      var w = pBri[i]
      var behindYZ = inDisc(y, z)
      var behindXZ = inDisc(x, z)
      if (!(behindYZ && x > CX)) splatFace(0, y, z, w * att(x - LO))
      if (!(behindYZ && x < CX)) splatFace(256, y, z, w * att(HI - x))
      if (!(behindXZ && y > CY)) splatFace(512, x, z, w * att(y - LO))
      if (!(behindXZ && y < CY)) splatFace(768, x, z, w * att(HI - y))
      if (!(sTop[cell] > -50 && z < CZ)) splatFace(1024, x, y, w * att(HI - z))
      i++
    }
  }
  airborne = nP

  // ---- landed snow appears gradually ----
  var fillMax = FILL_RATE * dt
  var pendLeft = 0
  for (var pc = 0; pc < N * N; pc++) {
    if (pendH[pc] > 0) {
      var fm = min(pendH[pc], fillMax)
      H[pc] += fm; pendH[pc] -= fm; pendLeft += pendH[pc]
    }
    if (pendCap[pc] > 0) {
      var fcm = min(pendCap[pc], fillMax)
      capH[pc] += fcm; pendCap[pc] -= fcm; pendLeft += pendCap[pc]
    }
  }

  // ---- slump the floor ----
  for (var c = 0; c < N * N; c++) {
    var cxx = floor(c / N), cyy = c % N
    if (cxx < N - 1) {
      var d1 = H[c] - H[c + N]
      if (abs(d1) > REPOSE) {
        var m1 = min((abs(d1) - REPOSE) / 2, maxMove)
        if (d1 > 0) { H[c] -= m1; H[c + N] += m1 } else { H[c] += m1; H[c + N] -= m1 }
      }
    }
    if (cyy < N - 1) {
      var d2 = H[c] - H[c + 1]
      if (abs(d2) > REPOSE) {
        var m2 = min((abs(d2) - REPOSE) / 2, maxMove)
        if (d2 > 0) { H[c] -= m2; H[c + 1] += m2 } else { H[c] += m2; H[c + 1] -= m2 }
      }
    }
  }

  // ---- slump and spill the cap ----
  for (var k = 0; k < N * N; k++) {
    if (capOK[k]) {
    if (k + N < N * N && capOK[k + N]) {
      var e1 = (sTop[k] + capH[k]) - (sTop[k + N] + capH[k + N])
      if (abs(e1) > CAP_REPOSE) {
        var n1 = min((abs(e1) - CAP_REPOSE) / 2, maxMove)
        if (e1 > 0) {
          n1 = min(n1, capH[k]); capH[k] -= n1; capH[k + N] += n1
        } else {
          n1 = min(n1, capH[k + N]); capH[k] += n1; capH[k + N] -= n1
        }
      }
    }
    if ((k % N) < N - 1 && capOK[k + 1]) {
      var e2 = (sTop[k] + capH[k]) - (sTop[k + 1] + capH[k + 1])
      if (abs(e2) > CAP_REPOSE) {
        var n2 = min((abs(e2) - CAP_REPOSE) / 2, maxMove)
        if (e2 > 0) {
          n2 = min(n2, capH[k]); capH[k] -= n2; capH[k + 1] += n2
        } else {
          n2 = min(n2, capH[k + 1]); capH[k] += n2; capH[k + 1] -= n2
        }
      }
    }
    if (capEdge[k] && capH[k] > EDGE_HOLD) {
      var sp = min(capH[k] - EDGE_HOLD, maxMove)
      capH[k] -= sp
      spillAcc += sp
      spillCell = k
    }
    }
  }
  // Spilled snow leaves the cap edge as a flake, sliding outward.
  if (spillAcc >= DEPOSIT && spillCell >= 0) {
    spillAcc -= DEPOSIT
    var ex = floor(spillCell / N), ey = spillCell % N
    var odx = ex - CX, ody = ey - CY
    var ol = max(0.5, sqrt(odx * odx + ody * ody))
    addFlake(ex, ey, sTop[spillCell] + capH[spillCell] + 0.3, odx / ol * 2, ody / ol * 2, 0)
  }

  // ---- side views of the snow ----
  // Floor snow: per face and column, walk from the near wall to the far
  // wall. Each pile taller than everything nearer shows the part of each
  // row the nearer piles leave uncovered, at its own (attenuated)
  // brightness. Partial rows are shared, so nothing jumps when a nearer
  // pile's top crosses a row.
  for (var q2 = 0; q2 < 4 * 256; q2++) sideSnow[q2] = 0
  for (var fc = 0; fc < 4; fc++) {
    for (var u = 0; u < N; u++) {
      var covered = LO
      for (var d = 0; d < N; d++) {
        // Depth index d counts from this face's wall.
        var dd2 = fc == 0 || fc == 2 ? d : N - 1 - d
        var hc = fc < 2 ? dd2 * N + u : u * N + dd2
        var top = LO + H[hc]
        if (top > covered) {
          var k3 = att(d + 0.5)
          var row = max(0, floor(covered + 0.5) - 1)
          while (row < N && row - 0.5 < top) {
            var cov = clamp(top - (row - 0.5), 0, 1)
            var hid = clamp(covered - (row - 0.5), 0, 1)
            if (cov > hid) sideSnow[fc * 256 + u * N + row] += (cov - hid) * k3
            row++
          }
          covered = top
        }
      }
    }
  }
  // Cap: its outline per column (the cap sits ~5 px behind a side face).
  for (var u2 = 0; u2 < N; u2++) {
    var cx2 = -99, cy2 = -99
    for (var d2 = 0; d2 < N; d2++) {
      var cA = d2 * N + u2      // x = d2, y = u2: seen from the x faces
      var cB = u2 * N + d2      // x = u2, y = d2: seen from the y faces
      if (capH[cA] > 0.03) cx2 = max(cx2, sTop[cA] + capH[cA])
      if (capH[cB] > 0.03) cy2 = max(cy2, sTop[cB] + capH[cB])
    }
    capLX[u2] = cx2
    capLY[u2] = cy2
  }

  // ---- cycle ----
  pending = pendLeft
  if (state == 0 && nP == 0 && pendLeft < 0.01) { state = 1; stateT = 0 }
  if (state == 1 && stateT >= 2 + ctlPause * 28) shake()
}

var BG_R = 0, BG_G = 0.008, BG_B = 0.03
var SNOW = 0.7
capSideAtt = pow(FAR_ATT, (CX - sqrt(R * R * (1 - CAP_NZ * CAP_NZ)) - LO) / 16)

function drawCell(cell) {
  var f = floor(cell / 256)
  var uv = cell % 256
  var u = floor(uv / N), v = uv % N
  var r = BG_R, g = BG_G, b = BG_B, a, s

  if (f < 4) {
    // Gold disc.
    a = sideA[uv]
    if (a > 0) {
      r += (sideR[uv] - r) * a; g += (sideG[uv] - g) * a; b += (sideB[uv] - b) * a
    }
    // Cap: a band from just inside the disc's top edge up to the cap top.
    var cl = f < 2 ? capLX[u] : capLY[u]
    if (cl > -50) {
      var bottom = silTop[u] - (cl - silTop[u]) - 0.3
      if (v + 0.5 > bottom) {
        s = clamp(cl - (v - 0.5), 0, 1) * capSideAtt
        r += (SNOW - r) * s; g += (SNOW - g) * s; b += (SNOW * 1.05 - b) * s
      }
    }
    // Floor snow (already attenuated by depth), in front of the sphere.
    s = sideSnow[cell]
    if (s > 0) {
      r += (SNOW - r) * s; g += (SNOW - g) * s; b += (SNOW * 1.05 - b) * s
    }
  } else {
    a = topA[uv]
    if (a > 0) {
      r += (topR[uv] - r) * a; g += (topG[uv] - g) * a; b += (topB[uv] - b) * a
      // Cap snow, just under the top panel.
      s = clamp(capH[uv] * 1.5, 0, 1) * a * att(HI - sTop[uv] - capH[uv])
      r += (SNOW - r) * s; g += (SNOW - g) * s; b += (SNOW * 1.05 - b) * s
    } else {
      // Floor snow, seen through the whole depth of water: faint.
      s = clamp(H[uv], 0, 1) * att(HI - LO - H[uv])
      r += (SNOW - r) * s; g += (SNOW - g) * s; b += (SNOW * 1.05 - b) * s
    }
  }

  // Flakes on top.
  var fv = clamp(flakeBuf[cell], 0, 1)
  r = max(r, fv); g = max(g, fv); b = max(b, min(1, fv * 1.05))
  rgb(r, g, b)
}

export function render3D(index, x, y, z) {
  if (!mapped) {
    var gx = clamp(round(x * 16.5 - 0.75), 0, 15)
    var gy = clamp(round(y * 16.5 - 0.75), 0, 15)
    if (z > 0.99) {
      pCell[index] = 4 * 256 + gx * N + gy
    } else {
      var row = clamp(round(z * 15.75), 0, 15)
      if (x < 0.01)      pCell[index] = 0 * 256 + gy * N + row
      else if (x > 0.99) pCell[index] = 1 * 256 + gy * N + row
      else if (y < 0.01) pCell[index] = 2 * 256 + gx * N + row
      else               pCell[index] = 3 * 256 + gx * N + row
    }
  }
  drawCell(pCell[index])
}

// Fallbacks for other devices: show the side view.
export function render2D(index, x, y) {
  drawCell(clamp(round(x * 15), 0, 15) * N + clamp(round((1 - y) * 15), 0, 15))
}
export function render(index) { drawCell(index % 256) }
