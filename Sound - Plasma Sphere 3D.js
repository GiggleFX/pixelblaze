/*
  Sound - Plasma Sphere 3D

  Sound-reactive variant of "Plasma Sphere 3D" for a 5-panel LED cube driven by
  a Pixelblaze with the SB 1.0 sensor expansion board.

  The plasma is still the sum of a few moving plane waves plus a radial sphere
  wave (cheap LUT-based wave(), no per-pixel perlin), but the music now drives it:

    - KICK  -> the whole cube flashes brighter and a shell surges outward from the
              centre (a shockwave through the radial term).
    - BASS  -> sustained body: sets the brightness floor and breathing depth.
    - MID   -> widens the hue spread, so busier mids = more colour range.
    - TREBLE-> fine shimmer added to the radial frequency, so hats/cymbals sparkle.
    - TEMPO -> plasma flow speed follows the running BPM estimate.

  Beat detection is copied verbatim from Sound - Fast Pulse 3D (sub-bass bins 0-3,
  octave correction, outlier rejection). Per-band levels use the School-A AGC from
  Sound - Cube Frequency Bands 3D (rolling mean, 0.997-decay peak, floored dynamic
  range) because raw frequencyData on this board runs ~0.0003-0.003 and no fixed
  gain is correct.

  If no sensor board is present (light == -1) a 120 BPM simulator keeps it moving.

  Original ambient pattern: Plasma Sphere 3D. Degrades to render2D / render (1D).
*/

// ---- UI sliders (exported slider* FUNCTIONS create real UI sliders; exported
// vars only appear in Vars Watch). Each stores into a control var with a sane
// default so the pattern looks right before any slider is touched. ----
var audioMix    = 1.0    // 0 = pure ambient plasma, 1 = fully audio-driven
var scaleCtrl   = 0.5    // base spatial frequency
var speedCtrl   = 0.5    // flow-speed multiplier (BPM modulates on top)
var flashCtrl   = 0.6    // kick brightness flash + shockwave strength
var shimmerCtrl = 0.5    // treble -> fine radial shimmer
var bassSens    = 0.6    // beat-detection sensitivity
var contrastCtrl = 0.6   // negative space: how much of the field is forced dark
var glitchCtrl  = 0.3    // density of glitch pixels (sparks + dropouts)
var briCtrl     = 0.85   // master brightness

export function sliderAudioReactivity(v)  { audioMix    = v }
export function sliderScale(v)            { scaleCtrl   = v }
export function sliderSpeed(v)            { speedCtrl   = v }
export function sliderBeatFlash(v)        { flashCtrl   = v }
export function sliderTrebleShimmer(v)    { shimmerCtrl = v }
export function sliderBassSensitivity(v)  { bassSens    = v }
export function sliderContrast(v)         { contrastCtrl = v }
export function sliderGlitch(v)           { glitchCtrl  = v }
export function sliderBrightness(v)       { briCtrl     = v }

// ---- Sensor board inputs ----
export var light         = -1
export var frequencyData = array(32)
export var energyAverage = 0

// ---- Diagnostics (readable over the websocket to confirm audio) ----
export var detectedBpm = 120
export var bassSpike   = 0
export var lowLevel    = 0
export var midLevel    = 0
export var trebleLevel = 0
export var kickEnv     = 0

// ---- Beat-detector state (verbatim idiom from Sound - Fast Pulse 3D) ----
bassAvg      = 0
bassPeak     = 0
lastBassBeat = -10
elapsed      = 0

// ---- AGC state for the continuous level meters ----
lowAvg = 0;  lowPeak = 0
midAvg = 0;  midPeak = 0
trebAvg = 0; trebPeak = 0

// ---- Plasma phases + per-frame scalars captured for render3D ----
t1 = 0; t2 = 0; t3 = 0; t4 = 0; t5 = 0
hueBase = 0
fx = 3; fy = 3; fz = 3; fd = 3; fr = 6
briScale  = 1
hueSpread = 0.28
radialKick = 0        // extra outward push on the radial term, decays each frame
gThresh  = 0.5        // brightness-field values below this are forced to black
invGSpan = 2          // 1 / (1 - gThresh), remaps survivors back to 0..1
gGamma   = 3          // contrast curve applied to survivors

// ---- Glitch layer ----
// A small set of pixels is overridden each frame: bright white-hot sparks (cut
// through dark areas) and black dropouts (punch holes in lit areas). Picked
// fresh every frame so they flicker like digital corruption. A full-size flag
// array gives O(1) lookup in render3D; it is cleared LAZILY (only last frame's
// picks) so beforeRender never sweeps all 1280.
maxGlitch  = 200
glitchBri  = array(pixelCount)   // 0 = none, >0 = spark value, <0 = dropout
glitchHue  = array(pixelCount)
glitchList = array(maxGlitch)    // indices set this frame, for the lazy clear
glitchCount = 0
for (i = 0; i < pixelCount; i++) glitchBri[i] = 0

// ---- Fallback audio simulator for when no SB is present ----
simMeasure = 4 * 60 / 120 / 65.536
function simulateAudio() {
  tM = time(simMeasure)
  for (i = 0; i < 32; i++) frequencyData[i] = 0
  beat = (-4 * tM + 5) % 1
  beat = 0.02 * pow(beat, 4)
  for (i = 0; i < 8; i++) frequencyData[i] += beat * (8 - i) / 8
  hh = 0.012 * square(4 * tM - 0.5, 0.05)
  for (i = 22; i < 30; i++) frequencyData[i] += hh * (0.8 + 0.4 * wave(tM * 7 + i))
  energyAverage = beat * 0.5 + hh * 0.5
}

export function beforeRender(delta) {
  dt = delta * 0.001
  elapsed += dt

  if (light == -1) simulateAudio()

  dw = delta / 2000

  // ---- Bass beat detection (bins 0-3) — drives BPM + kick envelope ----
  // Verbatim from Sound - Fast Pulse 3D: sub-bass only, so kicks fire it while
  // snares/claps (content in bins 4+) do not.
  bassNow = 0
  for (i = 0; i < 4; i++) bassNow += frequencyData[i]
  bassNow *= 0.25

  bassAvg  = bassAvg  * (1 - dw) + bassNow * dw
  bassPeak = bassPeak * 0.997
  if (bassNow > bassPeak) bassPeak = bassNow

  bassDyn   = max(max(bassPeak - bassAvg, bassPeak * 0.2), 0.00005)
  bassSpike = max(0, bassNow - bassAvg) / bassDyn

  // Sensitivity slider lowers the trigger threshold from 0.65 down to 0.25.
  beatThresh = 0.65 - bassSens * 0.40

  if (bassSpike > beatThresh && elapsed - lastBassBeat > 60 / 220) {
    // Kick! Fast-attack the envelope (wave() is zero at birth, so set directly).
    kickEnv = 1
    radialKick += 0.6

    if (lastBassBeat > 0) {
      interval = elapsed - lastBassBeat
      if (interval > 0.27 && interval < 1.5) {
        newBpm = 60 / interval
        // Octave correction: fold a 2x / 0.5x spurious detection back.
        ratio = newBpm / detectedBpm
        if      (ratio > 1.6 && ratio < 2.5)  newBpm = newBpm * 0.5
        else if (ratio > 0.4 && ratio < 0.62) newBpm = newBpm * 2
        // Outlier rejection: only blend candidates within 25%.
        if (abs(newBpm - detectedBpm) / detectedBpm < 0.25) {
          detectedBpm = detectedBpm * 0.8 + newBpm * 0.2
        }
      }
    }
    lastBassBeat = elapsed
  }

  // Kick / shock envelopes decay (framerate-independent pow(x, dt)).
  kickEnv    *= pow(0.03, dt)   // snappy: ~3% remaining after 1s
  radialKick *= pow(0.05, dt)

  // ---- Continuous AGC level meters (School-A) for low / mid / treble ----
  lowNow = 0
  for (i = 0; i < 6; i++) lowNow += frequencyData[i]
  lowNow *= 1 / 6
  midNow = 0
  for (i = 6; i < 18; i++) midNow += frequencyData[i]
  midNow *= 1 / 12
  trebNow = 0
  for (i = 18; i < 32; i++) trebNow += frequencyData[i]
  trebNow *= 1 / 14

  lowAvg  = lowAvg  * (1 - dw) + lowNow  * dw
  midAvg  = midAvg  * (1 - dw) + midNow  * dw
  trebAvg = trebAvg * (1 - dw) + trebNow * dw
  lowPeak  *= 0.997; if (lowNow  > lowPeak)  lowPeak  = lowNow
  midPeak  *= 0.997; if (midNow  > midPeak)  midPeak  = midNow
  trebPeak *= 0.997; if (trebNow > trebPeak) trebPeak = trebNow

  lowLevel    = clamp(lowNow  / max(lowPeak,  0.00005), 0, 1)
  midLevel    = clamp(midNow  / max(midPeak,  0.00005), 0, 1)
  trebleLevel = clamp(trebNow / max(trebPeak, 0.00005), 0, 1)

  // ---- Spatial frequencies (treble adds fine shimmer to the radial term) ----
  base = 2 + scaleCtrl * 4
  fx = base
  fy = base * 1.13
  fz = base * 0.87
  fd = base * 0.6
  fr = base * 1.7 * (1 + trebleLevel * shimmerCtrl * audioMix * 1.2)

  // ---- Flow speed: manual multiplier, BPM-locked, energy-pushed ----
  bpmScale = detectedBpm / 120
  speed = (0.15 + speedCtrl * 1.2) * (0.5 + 0.5 * bpmScale)
  speed *= 1 + lowLevel * audioMix * 0.6
  t1 += dt * speed * 0.90
  t2 += dt * speed * 1.20
  t3 += dt * speed * 0.70
  t4 += dt * speed * 1.05
  t5 += dt * speed * 0.55 + radialKick * audioMix * dt * 6   // kick surges shells out

  // ---- Hue: auto drift, widened by mids ----
  hueBase = mod(hueBase + dt * (0.02 + midLevel * audioMix * 0.10), 1)
  hueSpread = 0.28 * (1 + midLevel * audioMix * 0.8)

  // ---- Brightness: ambient breath vs audio body, plus kick flash ----
  breath = 0.55 + 0.45 * wave(t5 * 0.5)          // ambient envelope
  body   = 0.25 + 0.75 * lowLevel                 // audio-driven body (lower floor)
  base2  = breath * (1 - audioMix) + body * audioMix
  base2 += kickEnv * flashCtrl * audioMix * 0.8   // kick flash
  briScale = briCtrl * clamp(base2, 0, 1.25)

  // ---- Contrast / negative space: threshold + gamma on the brightness field.
  // Higher contrast slider -> higher threshold (more black) and steeper gamma
  // (only the peaks survive), so veins glow on true darkness.
  gThresh  = 0.30 + contrastCtrl * 0.50           // 0.30 .. 0.80
  invGSpan = 1 / max(1 - gThresh, 0.05)
  gGamma   = 1.4 + contrastCtrl * 3.2             // 1.4 .. 4.6

  // ---- Glitch layer ----
  // Lazily clear last frame's picks, then scatter this frame's. Count is
  // quadratic in the slider (low slider = very sparse) with a burst on each
  // kick. Density on screen is constant per frame => framerate-independent;
  // the per-frame refresh is what gives it the flicker.
  for (i = 0; i < glitchCount; i++) glitchBri[glitchList[i]] = 0
  glitchCount = 0

  glitchN = glitchCtrl * glitchCtrl * maxGlitch * 0.6
  glitchN += kickEnv * glitchCtrl * audioMix * maxGlitch * 0.5   // beat burst
  glitchN = min(floor(glitchN), maxGlitch)

  for (i = 0; i < glitchN; i++) {
    idx = floor(random(pixelCount))
    if (idx >= pixelCount) idx = pixelCount - 1
    glitchList[glitchCount] = idx
    glitchCount++
    // ~35% dropouts (black), rest bright sparks (near-white, faintly tinted).
    if (random(1) < 0.35) {
      glitchBri[idx] = -1
    } else {
      glitchBri[idx] = 0.75 + random(0.25)
      glitchHue[idx] = random(1)
    }
  }
}

export function render3D(index, x, y, z) {
  // ---- Glitch override (skips the plasma math entirely for these pixels) ----
  gb = glitchBri[index]
  if (gb > 0) { hsv(glitchHue[index], 0.15, gb * briCtrl); return }  // white-hot spark
  if (gb < 0) { hsv(0, 0, 0); return }                              // black dropout

  dx = x - 0.5
  dy = y - 0.5
  dz = z - 0.5
  d2 = dx * dx + dy * dy + dz * dz

  a = wave(x * fx + t1)
  b = wave(y * fy + t2)
  c = wave(z * fz + t3)
  e = wave((x + y + z) * fd + t4)
  r = wave(d2 * fr - t5)

  h = mod(hueBase + (a + c + r) * hueSpread, 1)

  // Brightness field, then threshold into negative space and apply the gamma
  // curve. Everything below gThresh is exactly 0 (true black), carving voids.
  g = (a + b + e + r) * 0.25
  g = (g - gThresh) * invGSpan
  if (g <= 0) { hsv(0, 0, 0) } else {
    hsv(h, 1, pow(clamp(g, 0, 1), gGamma) * briScale)
  }
}

export function render2D(index, x, y) {
  render3D(index, x, y, 0.5)
}

export function render(index) {
  render3D(index, index / pixelCount, 0.5, 0.5)
}
